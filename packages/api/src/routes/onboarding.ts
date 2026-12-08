import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { suggestPlan } from "@resovia/core";
import { schema } from "@resovia/db";
import { eq, sql } from "drizzle-orm";
import { ApiError } from "../lib/errors";
import { guard } from "../middleware";
import type { AppEnv } from "../types";
import {
  PlanCodeSchema,
  PropertySchema,
  PropertyTypeSchema,
  errorResponses,
  toProperty,
} from "./schemas";

const Params = z.object({
  propertyId: z.uuid().openapi({ param: { name: "propertyId", in: "path" } }),
});

const StepBody = z
  .discriminatedUnion("step", [
    z.object({ step: z.literal("type"), type: PropertyTypeSchema }),
    z.object({
      step: z.literal("details"),
      name: z.string().trim().min(2).max(120),
      address: z.string().trim().max(300).optional(),
      city: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(30).optional(),
      email: z.email().optional().or(z.literal("")),
      roomCount: z.number().int().min(0).max(5000),
    }),
    z.object({
      step: z.literal("settings"),
      timezone: z.string().min(3).max(64),
      currency: z.string().length(3),
      vatBps: z.number().int().min(0).max(5000),
      serviceChargeBps: z.number().int().min(0).max(5000),
    }),
  ])
  .openapi("OnboardingStep");

const StepResult = z
  .object({ property: PropertySchema, suggestedPlan: PlanCodeSchema, nextStep: z.string() })
  .openapi("OnboardingStepResult");

const NEXT: Record<string, string> = { type: "details", details: "settings", settings: "invite" };

const saveStep = createRoute({
  method: "patch",
  path: "/properties/{propertyId}/onboarding",
  tags: ["Onboarding"],
  summary: "Save one onboarding step (type, details or settings)",
  request: {
    params: Params,
    body: { content: { "application/json": { schema: StepBody } }, required: true },
  },
  responses: {
    200: { content: { "application/json": { schema: StepResult } }, description: "Saved" },
    ...errorResponses,
  },
});

const complete = createRoute({
  method: "post",
  path: "/properties/{propertyId}/onboarding/complete",
  tags: ["Onboarding"],
  summary: "Finish onboarding",
  request: { params: Params },
  responses: {
    200: { content: { "application/json": { schema: StepResult } }, description: "Done" },
    ...errorResponses,
  },
});

export const onboarding = new OpenAPIHono<AppEnv>();
onboarding.use("/properties/:propertyId/onboarding/*", ...guard({ roles: ["owner", "manager"] }));
onboarding.use("/properties/:propertyId/onboarding", ...guard({ roles: ["owner", "manager"] }));

onboarding.openapi(saveStep, async (c) => {
  const { propertyId } = c.req.valid("param");
  const body = c.req.valid("json");
  const result = await c.var.tx(async (tx) => {
    const [before] = await tx
      .select()
      .from(schema.properties)
      .where(eq(schema.properties.id, propertyId));
    if (!before) throw new ApiError(404, "property_not_found", "Property not found.");
    const patch =
      body.step === "type"
        ? { type: body.type }
        : body.step === "details"
          ? {
              name: body.name,
              address: body.address || null,
              city: body.city || null,
              phone: body.phone || null,
              email: body.email || null,
              roomCount: body.roomCount,
            }
          : {
              timezone: body.timezone,
              currency: body.currency.toUpperCase(),
              vatBps: body.vatBps,
              serviceChargeBps: body.serviceChargeBps,
            };
    const nextStep = NEXT[body.step]!;
    const [after] = await tx
      .update(schema.properties)
      .set({
        ...patch,
        onboardingStep: before.onboardingCompletedAt ? before.onboardingStep : nextStep,
        updatedAt: sql`now()`,
      })
      .where(eq(schema.properties.id, propertyId))
      .returning();
    const suggested = suggestPlan(after!.type);
    // While still on trial, follow the suggestion so the sidebar unlocks the right modules.
    if (body.step === "type") {
      await tx
        .update(schema.subscriptions)
        .set({ planCode: suggested, updatedAt: sql`now()` })
        .where(eq(schema.subscriptions.status, "trial"));
    }
    if (body.step === "details") {
      await tx
        .update(schema.subscriptions)
        .set({ roomCount: body.roomCount, updatedAt: sql`now()` });
    }
    c.set("audit", {
      action: `onboarding.${body.step}`,
      entity: "property",
      entityId: propertyId,
      before: patchOf(before, patch),
      after: patch,
    });
    return { property: toProperty(after!), suggestedPlan: suggested, nextStep };
  });
  return c.json(result, 200);
});

onboarding.openapi(complete, async (c) => {
  const { propertyId } = c.req.valid("param");
  const result = await c.var.tx(async (tx) => {
    const [after] = await tx
      .update(schema.properties)
      .set({ onboardingStep: "done", onboardingCompletedAt: new Date(), updatedAt: sql`now()` })
      .where(eq(schema.properties.id, propertyId))
      .returning();
    if (!after) throw new ApiError(404, "property_not_found", "Property not found.");
    return {
      property: toProperty(after),
      suggestedPlan: suggestPlan(after.type),
      nextStep: "done",
    };
  });
  c.set("audit", { action: "onboarding.completed", entity: "property", entityId: propertyId });
  return c.json(result, 200);
});

function patchOf(row: Record<string, unknown>, patch: Record<string, unknown>) {
  return Object.fromEntries(Object.keys(patch).map((k) => [k, row[k]]));
}

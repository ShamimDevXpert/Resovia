import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  createMealPlan,
  getMealCount,
  listMealPlans,
  schema,
  setBookingMealPlan,
  updateMealPlan,
} from "@resovia/db";
import { and, eq } from "drizzle-orm";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import {
  actorOf,
  body,
  IsoDate,
  ok,
  Paisa,
  pathParam,
  PropertyParams,
  runOps,
  Version,
  View,
} from "../lib/ops";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

const PlanParams = PropertyParams.extend({ planId: pathParam("planId") });
const BookingParams = PropertyParams.extend({ bookingId: pathParam("bookingId") });
const Price = Paisa.min(0).max(100_000_000);
const PlanInput = z.object({
  code: z
    .string()
    .regex(/^[A-Z0-9]{1,6}$/)
    .optional(),
  name: z.string().trim().min(1).max(60).optional(),
  nameBn: z.string().trim().max(60).nullish(),
  breakfast: z.boolean().optional(),
  lunch: z.boolean().optional(),
  dinner: z.boolean().optional(),
  priceAdultPaisa: Price.optional(),
  priceChildPaisa: Price.optional(),
  isActive: z.boolean().optional(),
});

export const meals = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/meals";
// Reading plans and counts needs meals:read; plan prices are pricing (rates:write).
for (const path of [`${P}/plans`, `${P}/plans/:planId`])
  meals.use(path, ...moduleGuard({ read: "meals:read", write: "rates:write", feature: "meals" }));
for (const path of [`${P}/count`, `${P}/bookings/:bookingId`])
  meals.use(path, ...moduleGuard({ read: "meals:read", write: "meals:write", feature: "meals" }));

const tags = ["Meals"];

meals.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/meals/plans",
    tags,
    summary: "Meal plans (room only, B&B, half and full board are added on first look)",
    request: { params: PropertyParams },
    responses: { 200: ok(View("MealPlans")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(
      await runOps(() => c.var.tx((tx) => listMealPlans(tx, actorOf(c), propertyId))),
      200,
    );
  },
);

meals.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/meals/plans",
    tags,
    summary: "Add a meal plan",
    request: {
      params: PropertyParams,
      ...body(
        PlanInput.extend({
          code: z.string().regex(/^[A-Z0-9]{1,6}$/),
          name: z.string().trim().min(1).max(60),
        }).openapi("NewMealPlan"),
      ),
    },
    responses: { 201: ok(View("MealPlan"), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const p = await runOps(() =>
      c.var.tx((tx) => createMealPlan(tx, actorOf(c), { ...input, propertyId })),
    );
    c.set("audit", {
      action: "meals.plan_create",
      entity: "meal_plan",
      entityId: p.id,
      after: input,
    });
    return c.json(p, 201);
  },
);

meals.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/meals/plans/{planId}",
    tags,
    summary: "Edit, re-price or archive a plan (charges already posted keep their price)",
    request: {
      params: PlanParams,
      ...body(PlanInput.extend({ expectedVersion: Version }).openapi("MealPlanUpdate")),
    },
    responses: { 200: ok(View("MealPlan")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, planId } = c.req.valid("param");
    const input = c.req.valid("json");
    const p = await runOps(() =>
      c.var.tx((tx) => updateMealPlan(tx, { ...input, propertyId, planId })),
    );
    c.set("audit", {
      action: "meals.plan_update",
      entity: "meal_plan",
      entityId: planId,
      after: input,
    });
    return c.json(p, 200);
  },
);

meals.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/meals/count",
    tags,
    summary: "The kitchen's meal count for a date (default the business date) and the next days",
    request: {
      params: PropertyParams,
      query: z.object({
        date: IsoDate.optional(),
        days: z.coerce.number().int().min(1).max(14).optional(),
      }),
    },
    responses: { 200: ok(View("MealCount")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(
      await runOps(() => c.var.tx((tx) => getMealCount(tx, actorOf(c), { propertyId, ...q }))),
      200,
    );
  },
);

meals.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/meals/bookings/{bookingId}",
    tags,
    summary: "A booking's meal plan and the plans it can switch to",
    request: { params: BookingParams },
    responses: { 200: ok(View("BookingMealPlan")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const data = await runOps(() =>
      c.var.tx(async (tx) => {
        const [b] = await tx
          .select({
            id: schema.bookings.id,
            status: schema.bookings.status,
            mealPlanId: schema.bookings.mealPlanId,
            version: schema.bookings.version,
          })
          .from(schema.bookings)
          .where(
            and(eq(schema.bookings.id, bookingId), eq(schema.bookings.propertyId, propertyId)),
          );
        if (!b) throw new ApiError(404, "not_found", "Booking not found.");
        const plans = await listMealPlans(tx, actorOf(c), propertyId);
        return { booking: b, plans: plans.filter((p) => p.isActive || p.id === b.mealPlanId) };
      }),
    );
    return c.json(data, 200);
  },
);

meals.openapi(
  createRoute({
    method: "put",
    path: "/properties/{propertyId}/meals/bookings/{bookingId}",
    tags,
    summary:
      "Set or clear a booking's meal plan. In house, the old plan's charge is reversed and the new one posted for the stay.",
    request: {
      params: BookingParams,
      ...body(
        z
          .object({ mealPlanId: z.uuid().nullable(), expectedVersion: Version })
          .openapi("SetBookingMealPlan"),
      ),
    },
    responses: {
      200: ok(
        z.object({
          bookingId: z.uuid(),
          mealPlanId: z.uuid().nullable(),
          postedPaisa: Paisa,
          version: z.number().int(),
        }),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await runOps(() =>
      c.var.tx((tx) => setBookingMealPlan(tx, actorOf(c), { ...input, propertyId, bookingId })),
    );
    c.set("audit", {
      action: "meals.booking_plan",
      entity: "booking",
      entityId: bookingId,
      after: { ...input, ...res },
    });
    return c.json(res, 200);
  },
);

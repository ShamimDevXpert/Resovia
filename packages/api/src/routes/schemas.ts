import { z } from "@hono/zod-openapi";
import { PLAN_CODES, PROPERTY_TYPES, ROLE_KEYS } from "@resovia/core";

export const ErrorSchema = z
  .object({
    error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
  })
  .openapi("Error");

export const errorResponses = {
  400: { content: { "application/json": { schema: ErrorSchema } }, description: "Bad request" },
  401: { content: { "application/json": { schema: ErrorSchema } }, description: "Not signed in" },
  402: {
    content: { "application/json": { schema: ErrorSchema } },
    description: "Module not in plan",
  },
  403: { content: { "application/json": { schema: ErrorSchema } }, description: "Forbidden" },
  404: { content: { "application/json": { schema: ErrorSchema } }, description: "Not found" },
  409: { content: { "application/json": { schema: ErrorSchema } }, description: "Conflict" },
  422: { content: { "application/json": { schema: ErrorSchema } }, description: "Unprocessable" },
} as const;

export const PlanCodeSchema = z.enum(PLAN_CODES);
export const PropertyTypeSchema = z.enum(PROPERTY_TYPES);
export const RoleKeySchema = z.enum(ROLE_KEYS);
export const UuidSchema = z.uuid();

export const PropertySchema = z
  .object({
    id: z.uuid(),
    type: PropertyTypeSchema,
    name: z.string(),
    slug: z.string(),
    address: z.string().nullable(),
    city: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    timezone: z.string(),
    currency: z.string(),
    vatBps: z.number().int(),
    serviceChargeBps: z.number().int(),
    roomCount: z.number().int(),
    onboardingStep: z.string(),
    onboardingCompletedAt: z.string().nullable(),
  })
  .openapi("Property");

export const SubscriptionSchema = z
  .object({ planCode: PlanCodeSchema, status: z.string(), customFeatures: z.array(z.string()) })
  .openapi("Subscription");

type PropertyRow = {
  id: string;
  type: z.infer<typeof PropertyTypeSchema>;
  name: string;
  slug: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  timezone: string;
  currency: string;
  vatBps: number;
  serviceChargeBps: number;
  roomCount: number;
  onboardingStep: string;
  onboardingCompletedAt: Date | null;
};

export function toProperty(p: PropertyRow): z.infer<typeof PropertySchema> {
  return {
    id: p.id,
    type: p.type,
    name: p.name,
    slug: p.slug,
    address: p.address,
    city: p.city,
    phone: p.phone,
    email: p.email,
    timezone: p.timezone,
    currency: p.currency,
    vatBps: p.vatBps,
    serviceChargeBps: p.serviceChargeBps,
    roomCount: p.roomCount,
    onboardingStep: p.onboardingStep,
    onboardingCompletedAt: p.onboardingCompletedAt?.toISOString() ?? null,
  };
}

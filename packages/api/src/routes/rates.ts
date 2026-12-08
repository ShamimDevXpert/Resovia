import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  AvailabilityRangeError,
  MAX_AVAILABILITY_NIGHTS,
  bestDiscount,
  checkPromoCode,
  createGetAvailability,
  dayOfWeek,
  diffDays,
  eachDate,
  type DiscountInput,
  type PromoCodeInput,
} from "@resovia/core/rates";
import { availabilityLoader, schema } from "@resovia/db";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { mapConstraintErrors } from "../lib/pg-errors";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/* ---------- schemas ---------- */

const pathId = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathId("propertyId") });
const IsoDate = z.iso.date();
const Paisa = z.number().int().min(0).max(1_000_000_000);
const Range = z
  .object({ from: IsoDate, to: IsoDate })
  .refine((r) => r.to > r.from, { message: "to must be after from", path: ["to"] });
const MAX_BULK_NIGHTS = 366;

const json = <T extends z.ZodType>(s: T) => ({ content: { "application/json": { schema: s } } });
const ok = <T extends z.ZodType>(s: T, description = "OK") => ({ ...json(s), description });
const body = <T extends z.ZodType>(s: T) => ({ body: { ...json(s), required: true } });
const Deleted = z.object({ id: z.uuid(), deleted: z.literal(true) }).openapi("RatesDeleted");

const AvailabilityDaySchema = z.object({
  date: IsoDate,
  total: z.number().int(),
  blocked: z.number().int(),
  booked: z.number().int(),
  free: z.number().int(),
  oversold: z.number().int(),
  price: z.number().int(),
  priceSource: z.enum(["override", "seasonal", "weekend", "base"]),
  closed: z.boolean(),
  minStay: z.number().int(),
});
const AvailabilitySchema = z
  .array(
    z.object({
      roomTypeId: z.uuid(),
      roomTypeName: z.string(),
      days: z.array(AvailabilityDaySchema),
    }),
  )
  .openapi("Availability");

const AdjustmentModeSchema = z.enum(["fixed", "amount", "percent"]);
const RatePlanSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(["seasonal", "weekend"]),
    name: z.string(),
    roomTypeId: z.uuid().nullable(),
    startDate: IsoDate.nullable(),
    endDate: IsoDate.nullable(),
    daysOfWeek: z.array(z.number().int()),
    adjustmentMode: AdjustmentModeSchema,
    adjustmentValue: z.number().int(),
    priority: z.number().int(),
    isActive: z.boolean(),
  })
  .openapi("RatePlan");
const RatePlanFields = z.object({
  kind: z.enum(["seasonal", "weekend"]),
  name: z.string().trim().min(2).max(80),
  roomTypeId: z.uuid().nullable().optional(),
  startDate: IsoDate.nullable().optional(),
  /** Exclusive. */
  endDate: IsoDate.nullable().optional(),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  adjustmentMode: AdjustmentModeSchema,
  /** Paisa for fixed and amount, basis points for percent. */
  adjustmentValue: z.number().int().min(-1_000_000_000).max(1_000_000_000),
  priority: z.number().int().min(0).max(1000).optional(),
  isActive: z.boolean().optional(),
});
type RatePlanBody = Partial<z.infer<typeof RatePlanFields>>;
const ratePlanOk = (p: RatePlanBody) =>
  (p.kind !== "seasonal" || Boolean(p.startDate)) &&
  (!p.startDate || !p.endDate || p.endDate > p.startDate) &&
  (p.adjustmentMode !== "fixed" || (p.adjustmentValue ?? 0) >= 0) &&
  (p.adjustmentMode !== "percent" || (p.adjustmentValue ?? 0) >= -10_000);
const RATE_PLAN_MESSAGE =
  "Seasonal rules need a start date, the end must be after the start, fixed prices cannot be negative and a discount cannot exceed 100%.";
const RatePlanCreate = RatePlanFields.refine(ratePlanOk, { message: RATE_PLAN_MESSAGE }).openapi(
  "RatePlanCreate",
);
const RatePlanUpdate = RatePlanFields.partial()
  .refine(ratePlanOk, { message: RATE_PLAN_MESSAGE })
  .openapi("RatePlanUpdate");

const RateOverrideSchema = z
  .object({
    roomTypeId: z.uuid(),
    date: IsoDate,
    pricePaisa: z.number().int().nullable(),
    closed: z.boolean(),
    minStay: z.number().int().nullable(),
  })
  .openapi("RateOverride");
const BulkOverride = z
  .object({
    roomTypeIds: z.array(z.uuid()).min(1).max(100),
    from: IsoDate,
    /** Exclusive. */
    to: IsoDate,
    /** Only these weekdays in the range (0 = Sunday). Empty or missing = every day. */
    daysOfWeek: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    /** A price sets it; null clears it back to the computed price; missing leaves it. */
    pricePaisa: Paisa.nullable().optional(),
    closed: z.boolean().optional(),
    minStay: z.number().int().min(1).max(60).nullable().optional(),
  })
  .refine((b) => b.to > b.from && diffDays(b.from, b.to) <= MAX_BULK_NIGHTS, {
    message: `to must be after from, at most ${MAX_BULK_NIGHTS} nights`,
    path: ["to"],
  })
  .refine((b) => b.pricePaisa !== undefined || b.closed !== undefined || b.minStay !== undefined, {
    message: "Nothing to change",
  })
  .openapi("RateOverrideBulk");

const DiscountSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    type: z.enum(["percent", "fixed"]),
    value: z.number().int(),
    roomTypeIds: z.array(z.uuid()),
    validFrom: IsoDate.nullable(),
    validTo: IsoDate.nullable(),
    minNights: z.number().int(),
    maxDiscountPaisa: z.number().int().nullable(),
    autoApply: z.boolean(),
    isActive: z.boolean(),
    promoCodeCount: z.number().int(),
  })
  .openapi("Discount");
const DiscountFields = z.object({
  name: z.string().trim().min(2).max(80),
  type: z.enum(["percent", "fixed"]),
  /** Basis points for percent (1000 = 10%), paisa for fixed. */
  value: z.number().int().min(1).max(1_000_000_000),
  roomTypeIds: z.array(z.uuid()).max(100).optional(),
  validFrom: IsoDate.nullable().optional(),
  validTo: IsoDate.nullable().optional(),
  minNights: z.number().int().min(1).max(365).optional(),
  maxDiscountPaisa: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
  autoApply: z.boolean().optional(),
  isActive: z.boolean().optional(),
});
type DiscountBody = Partial<z.infer<typeof DiscountFields>>;
const discountOk = (d: DiscountBody) =>
  (d.type !== "percent" || (d.value ?? 0) <= 10_000) &&
  (!d.validFrom || !d.validTo || d.validTo > d.validFrom);
const DISCOUNT_MESSAGE = "A percentage is at most 100% and the end date must be after the start.";
const DiscountCreate = DiscountFields.refine(discountOk, { message: DISCOUNT_MESSAGE }).openapi(
  "DiscountCreate",
);
const DiscountUpdate = DiscountFields.partial()
  .refine(discountOk, { message: DISCOUNT_MESSAGE })
  .openapi("DiscountUpdate");

const PromoCodeSchema = z
  .object({
    id: z.uuid(),
    discountId: z.uuid(),
    code: z.string(),
    maxUses: z.number().int().nullable(),
    usedCount: z.number().int(),
    perGuestLimit: z.number().int().nullable(),
    validFrom: IsoDate.nullable(),
    validTo: IsoDate.nullable(),
    isActive: z.boolean(),
  })
  .openapi("PromoCode");
const CodeText = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{3,32}$/, "3 to 32 letters, digits, - or _");
const PromoCodeFields = z.object({
  discountId: z.uuid(),
  /** Leave out to generate one. */
  code: CodeText.optional(),
  maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
  perGuestLimit: z.number().int().min(1).max(100).nullable().optional(),
  validFrom: IsoDate.nullable().optional(),
  validTo: IsoDate.nullable().optional(),
  isActive: z.boolean().optional(),
});
const PromoCodeCreate = PromoCodeFields.openapi("PromoCodeCreate");
const PromoCodeUpdate = PromoCodeFields.omit({ discountId: true, code: true })
  .partial()
  .openapi("PromoCodeUpdate");

const PromoValidate = z
  .object({
    code: z.string().trim().min(1).max(32),
    roomTypeId: z.uuid(),
    checkIn: IsoDate,
    checkOut: IsoDate,
    subtotalPaisa: Paisa,
  })
  .refine((b) => b.checkOut > b.checkIn, { message: "checkOut must be after checkIn" })
  .openapi("PromoValidate");
const PromoValidateResult = z
  .object({
    valid: z.boolean(),
    reason: z.string().nullable(),
    /** The discount the stay gets, promo or automatic, whichever is larger. */
    applied: z
      .object({
        discountId: z.uuid(),
        name: z.string(),
        amountPaisa: z.number().int(),
        source: z.enum(["auto", "promo"]),
        code: z.string().nullable(),
      })
      .nullable(),
  })
  .openapi("PromoValidateResult");

const PLAN_ERRORS = {
  rate_plans_room_type_fk: [422, "unknown_room_type", "Room type not found."],
  rate_plans_season_ck: [422, "bad_rule", RATE_PLAN_MESSAGE],
  rate_plans_range_ck: [422, "bad_rule", RATE_PLAN_MESSAGE],
} as const satisfies Record<string, [409 | 422, string, string]>;
const DISCOUNT_ERRORS = {
  discounts_value_ck: [422, "bad_discount", DISCOUNT_MESSAGE],
  discounts_range_ck: [422, "bad_discount", DISCOUNT_MESSAGE],
} as const satisfies Record<string, [409 | 422, string, string]>;
const PROMO_ERRORS = {
  promo_codes_tenant_code_uq: [409, "code_taken", "That promo code already exists."],
  promo_codes_discount_fk: [422, "unknown_discount", "Discount not found."],
  promo_codes_range_ck: [422, "bad_range", "The end date must be after the start."],
} as const satisfies Record<string, [409 | 422, string, string]>;

/* ---------- router ---------- */

export const rates = new OpenAPIHono<AppEnv>();
const rateGuard = moduleGuard({ read: "rates:read", write: "rates:write", feature: "rates" });
for (const prefix of ["availability", "rate*", "discounts*", "promo-codes*"]) {
  rates.use(`/properties/:propertyId/${prefix}`, ...rateGuard);
}

/* Availability */

rates.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/availability",
    tags: ["Rates"],
    summary: "Per room type per night: total, blocked, booked, free, price, closed, min stay",
    request: { params: PropertyParams, query: Range },
    responses: { 200: ok(AvailabilitySchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { from, to } = c.req.valid("query");
    try {
      const grid = await c.var.tx((tx) =>
        createGetAvailability(availabilityLoader(tx))(propertyId, from, to),
      );
      return c.json(grid, 200);
    } catch (err) {
      if (err instanceof AvailabilityRangeError) {
        throw new ApiError(422, "bad_range", err.message, { max: MAX_AVAILABILITY_NIGHTS });
      }
      throw err;
    }
  },
);

/* Rate plans (seasonal and weekend rules) */

rates.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/rate-plans",
    tags: ["Rates"],
    summary: "Seasonal and weekend pricing rules",
    request: { params: PropertyParams },
    responses: { 200: ok(z.array(RatePlanSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const rows = await c.var.tx((tx) =>
      tx
        .select()
        .from(schema.ratePlans)
        .where(eq(schema.ratePlans.propertyId, propertyId))
        .orderBy(
          asc(schema.ratePlans.kind),
          desc(schema.ratePlans.priority),
          asc(schema.ratePlans.startDate),
        ),
    );
    return c.json(rows.map(toRatePlan), 200);
  },
);

rates.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/rate-plans",
    tags: ["Rates"],
    summary: "Create a seasonal or weekend rule",
    request: { params: PropertyParams, ...body(RatePlanCreate) },
    responses: { 201: ok(RatePlanSchema, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await c.var.tx((tx) =>
      mapConstraintErrors(async () => {
        const [r] = await tx
          .insert(schema.ratePlans)
          .values({ ...input, tenantId: c.var.tenant.tenantId, propertyId })
          .returning();
        return r!;
      }, PLAN_ERRORS),
    );
    c.set("audit", { entity: "rate_plan", entityId: row.id, after: row });
    return c.json(toRatePlan(row), 201);
  },
);

rates.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/rate-plans/{ratePlanId}",
    tags: ["Rates"],
    summary: "Update a pricing rule",
    request: {
      params: PropertyParams.extend({ ratePlanId: pathId("ratePlanId") }),
      ...body(RatePlanUpdate),
    },
    responses: { 200: ok(RatePlanSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, ratePlanId } = c.req.valid("param");
    const input = c.req.valid("json");
    const where = and(
      eq(schema.ratePlans.id, ratePlanId),
      eq(schema.ratePlans.propertyId, propertyId),
    );
    const { before, after } = await c.var.tx(async (tx) => {
      const [before] = await tx.select().from(schema.ratePlans).where(where);
      if (!before) throw new ApiError(404, "rate_plan_not_found", "Pricing rule not found.");
      const after = await mapConstraintErrors(async () => {
        const [r] = await tx
          .update(schema.ratePlans)
          .set({ ...input, updatedAt: new Date() })
          .where(where)
          .returning();
        return r!;
      }, PLAN_ERRORS);
      return { before, after };
    });
    c.set("audit", { entity: "rate_plan", entityId: ratePlanId, before, after });
    return c.json(toRatePlan(after), 200);
  },
);

rates.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/rate-plans/{ratePlanId}",
    tags: ["Rates"],
    summary: "Delete a pricing rule",
    request: { params: PropertyParams.extend({ ratePlanId: pathId("ratePlanId") }) },
    responses: { 200: ok(Deleted), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, ratePlanId } = c.req.valid("param");
    const before = await c.var.tx(async (tx) => {
      const [row] = await tx
        .delete(schema.ratePlans)
        .where(
          and(eq(schema.ratePlans.id, ratePlanId), eq(schema.ratePlans.propertyId, propertyId)),
        )
        .returning();
      if (!row) throw new ApiError(404, "rate_plan_not_found", "Pricing rule not found.");
      return row;
    });
    c.set("audit", { action: "delete", entity: "rate_plan", entityId: ratePlanId, before });
    return c.json({ id: ratePlanId, deleted: true as const }, 200);
  },
);

/* Rate overrides (calendar) */

rates.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/rate-overrides",
    tags: ["Rates"],
    summary: "Per-night overrides in a range",
    request: { params: PropertyParams, query: Range },
    responses: { 200: ok(z.array(RateOverrideSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { from, to } = c.req.valid("query");
    const rows = await c.var.tx((tx) =>
      tx
        .select()
        .from(schema.rateOverrides)
        .where(
          and(
            eq(schema.rateOverrides.propertyId, propertyId),
            gte(schema.rateOverrides.date, from),
            lt(schema.rateOverrides.date, to),
          ),
        )
        .orderBy(asc(schema.rateOverrides.date)),
    );
    return c.json(rows.map(toOverride), 200);
  },
);

rates.openapi(
  createRoute({
    method: "put",
    path: "/properties/{propertyId}/rate-overrides",
    tags: ["Rates"],
    summary: "Bulk set price, close or open, or min stay over a date range",
    request: { params: PropertyParams, ...body(BulkOverride) },
    responses: {
      200: ok(z.object({ nights: z.number().int(), changed: z.number().int() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const weekdays = input.daysOfWeek?.length ? new Set(input.daysOfWeek) : null;
    const dates = eachDate(input.from, input.to).filter(
      (d) => !weekdays || weekdays.has(dayOfWeek(d)),
    );
    const changed = await c.var.tx(async (tx) => {
      const types = await tx
        .select({ id: schema.roomTypes.id })
        .from(schema.roomTypes)
        .where(
          and(
            eq(schema.roomTypes.propertyId, propertyId),
            inArray(schema.roomTypes.id, input.roomTypeIds),
          ),
        );
      if (types.length !== new Set(input.roomTypeIds).size) {
        throw new ApiError(422, "unknown_room_type", "Room type not found.");
      }
      if (dates.length === 0) return 0;

      const rows = types.flatMap((t) =>
        dates.map((date) => ({
          tenantId: c.var.tenant.tenantId,
          propertyId,
          roomTypeId: t.id,
          date,
          pricePaisa: input.pricePaisa ?? null,
          closed: input.closed ?? false,
          minStay: input.minStay ?? null,
        })),
      );
      // Only the fields the request names are written on conflict; the rest keep their value.
      const set: Record<string, unknown> = { updatedAt: new Date() };
      if (input.pricePaisa !== undefined) set.pricePaisa = sql`excluded.price_paisa`;
      if (input.closed !== undefined) set.closed = sql`excluded.closed`;
      if (input.minStay !== undefined) set.minStay = sql`excluded.min_stay`;
      for (let i = 0; i < rows.length; i += 1000) {
        await tx
          .insert(schema.rateOverrides)
          .values(rows.slice(i, i + 1000))
          .onConflictDoUpdate({
            target: [schema.rateOverrides.roomTypeId, schema.rateOverrides.date],
            set,
          });
      }
      // A row that overrides nothing is noise: remove it.
      await tx
        .delete(schema.rateOverrides)
        .where(
          and(
            eq(schema.rateOverrides.propertyId, propertyId),
            inArray(schema.rateOverrides.roomTypeId, input.roomTypeIds),
            gte(schema.rateOverrides.date, input.from),
            lt(schema.rateOverrides.date, input.to),
            isNull(schema.rateOverrides.pricePaisa),
            eq(schema.rateOverrides.closed, false),
            isNull(schema.rateOverrides.minStay),
          ),
        );
      return rows.length;
    });
    c.set("audit", { action: "bulk_set", entity: "rate_override", after: input });
    return c.json({ nights: dates.length, changed }, 200);
  },
);

/* Discounts */

rates.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/discounts",
    tags: ["Rates"],
    summary: "Discounts with their promo code counts",
    request: { params: PropertyParams },
    responses: { 200: ok(z.array(DiscountSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const rows = await c.var.tx(async (tx) => {
      const discounts = await tx
        .select()
        .from(schema.discounts)
        .where(eq(schema.discounts.propertyId, propertyId))
        .orderBy(asc(schema.discounts.name));
      const counts = await tx
        .select({ discountId: schema.promoCodes.discountId, n: sql<number>`count(*)::int` })
        .from(schema.promoCodes)
        .where(eq(schema.promoCodes.propertyId, propertyId))
        .groupBy(schema.promoCodes.discountId);
      const byId = new Map(counts.map((r) => [r.discountId, r.n]));
      return discounts.map((d) => toDiscount(d, byId.get(d.id) ?? 0));
    });
    return c.json(rows, 200);
  },
);

rates.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/discounts",
    tags: ["Rates"],
    summary: "Create a discount",
    request: { params: PropertyParams, ...body(DiscountCreate) },
    responses: { 201: ok(DiscountSchema, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await c.var.tx(async (tx) => {
      await assertRoomTypes(tx, propertyId, input.roomTypeIds ?? []);
      return mapConstraintErrors(async () => {
        const [r] = await tx
          .insert(schema.discounts)
          .values({ ...input, tenantId: c.var.tenant.tenantId, propertyId })
          .returning();
        return r!;
      }, DISCOUNT_ERRORS);
    });
    c.set("audit", { entity: "discount", entityId: row.id, after: row });
    return c.json(toDiscount(row, 0), 201);
  },
);

rates.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/discounts/{discountId}",
    tags: ["Rates"],
    summary: "Update a discount",
    request: {
      params: PropertyParams.extend({ discountId: pathId("discountId") }),
      ...body(DiscountUpdate),
    },
    responses: { 200: ok(DiscountSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, discountId } = c.req.valid("param");
    const input = c.req.valid("json");
    const where = and(
      eq(schema.discounts.id, discountId),
      eq(schema.discounts.propertyId, propertyId),
    );
    const { before, after, codes } = await c.var.tx(async (tx) => {
      const [before] = await tx.select().from(schema.discounts).where(where);
      if (!before) throw new ApiError(404, "discount_not_found", "Discount not found.");
      if (input.roomTypeIds) await assertRoomTypes(tx, propertyId, input.roomTypeIds);
      const after = await mapConstraintErrors(async () => {
        const [r] = await tx
          .update(schema.discounts)
          .set({ ...input, updatedAt: new Date() })
          .where(where)
          .returning();
        return r!;
      }, DISCOUNT_ERRORS);
      const [n] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.promoCodes)
        .where(eq(schema.promoCodes.discountId, discountId));
      return { before, after, codes: n?.n ?? 0 };
    });
    c.set("audit", { entity: "discount", entityId: discountId, before, after });
    return c.json(toDiscount(after, codes), 200);
  },
);

rates.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/discounts/{discountId}",
    tags: ["Rates"],
    summary: "Delete a discount and its promo codes",
    request: { params: PropertyParams.extend({ discountId: pathId("discountId") }) },
    responses: { 200: ok(Deleted), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, discountId } = c.req.valid("param");
    const before = await c.var.tx(async (tx) => {
      const [row] = await tx
        .delete(schema.discounts)
        .where(
          and(eq(schema.discounts.id, discountId), eq(schema.discounts.propertyId, propertyId)),
        )
        .returning();
      if (!row) throw new ApiError(404, "discount_not_found", "Discount not found.");
      return row;
    });
    c.set("audit", { action: "delete", entity: "discount", entityId: discountId, before });
    return c.json({ id: discountId, deleted: true as const }, 200);
  },
);

/* Promo codes */

rates.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/promo-codes",
    tags: ["Rates"],
    summary: "Promo codes",
    request: { params: PropertyParams, query: z.object({ discountId: z.uuid().optional() }) },
    responses: { 200: ok(z.array(PromoCodeSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { discountId } = c.req.valid("query");
    const rows = await c.var.tx((tx) =>
      tx
        .select()
        .from(schema.promoCodes)
        .where(
          and(
            eq(schema.promoCodes.propertyId, propertyId),
            discountId ? eq(schema.promoCodes.discountId, discountId) : undefined,
          ),
        )
        .orderBy(asc(schema.promoCodes.code)),
    );
    return c.json(rows.map(toPromo), 200);
  },
);

rates.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/promo-codes",
    tags: ["Rates"],
    summary: "Create a promo code for a discount (generated when code is left out)",
    request: { params: PropertyParams, ...body(PromoCodeCreate) },
    responses: { 201: ok(PromoCodeSchema, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await c.var.tx(async (tx) => {
      const [d] = await tx
        .select({ id: schema.discounts.id })
        .from(schema.discounts)
        .where(
          and(
            eq(schema.discounts.id, input.discountId),
            eq(schema.discounts.propertyId, propertyId),
          ),
        );
      if (!d) throw new ApiError(422, "unknown_discount", "Discount not found.");
      return mapConstraintErrors(async () => {
        const [r] = await tx
          .insert(schema.promoCodes)
          .values({
            ...input,
            code: (input.code ?? generateCode()).toUpperCase(),
            tenantId: c.var.tenant.tenantId,
            propertyId,
          })
          .returning();
        return r!;
      }, PROMO_ERRORS);
    });
    c.set("audit", { entity: "promo_code", entityId: row.id, after: row });
    return c.json(toPromo(row), 201);
  },
);

rates.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/promo-codes/{promoCodeId}",
    tags: ["Rates"],
    summary: "Update a promo code's limits, dates or active flag",
    request: {
      params: PropertyParams.extend({ promoCodeId: pathId("promoCodeId") }),
      ...body(PromoCodeUpdate),
    },
    responses: { 200: ok(PromoCodeSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, promoCodeId } = c.req.valid("param");
    const input = c.req.valid("json");
    const where = and(
      eq(schema.promoCodes.id, promoCodeId),
      eq(schema.promoCodes.propertyId, propertyId),
    );
    const { before, after } = await c.var.tx(async (tx) => {
      const [before] = await tx.select().from(schema.promoCodes).where(where);
      if (!before) throw new ApiError(404, "promo_code_not_found", "Promo code not found.");
      const after = await mapConstraintErrors(async () => {
        const [r] = await tx
          .update(schema.promoCodes)
          .set({ ...input, updatedAt: new Date() })
          .where(where)
          .returning();
        return r!;
      }, PROMO_ERRORS);
      return { before, after };
    });
    c.set("audit", { entity: "promo_code", entityId: promoCodeId, before, after });
    return c.json(toPromo(after), 200);
  },
);

rates.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/promo-codes/{promoCodeId}",
    tags: ["Rates"],
    summary: "Delete a promo code",
    request: { params: PropertyParams.extend({ promoCodeId: pathId("promoCodeId") }) },
    responses: { 200: ok(Deleted), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, promoCodeId } = c.req.valid("param");
    const before = await c.var.tx(async (tx) => {
      const [row] = await tx
        .delete(schema.promoCodes)
        .where(
          and(eq(schema.promoCodes.id, promoCodeId), eq(schema.promoCodes.propertyId, propertyId)),
        )
        .returning();
      if (!row) throw new ApiError(404, "promo_code_not_found", "Promo code not found.");
      return row;
    });
    c.set("audit", { action: "delete", entity: "promo_code", entityId: promoCodeId, before });
    return c.json({ id: promoCodeId, deleted: true as const }, 200);
  },
);

rates.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/promo-codes/validate",
    tags: ["Rates"],
    summary: "Check a code for a stay and return the discount it gets (no usage is recorded)",
    request: { params: PropertyParams, ...body(PromoValidate) },
    responses: { 200: ok(PromoValidateResult), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const stay = {
      roomTypeId: input.roomTypeId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      subtotal: input.subtotalPaisa,
    };
    const { discounts, promos } = await c.var.tx(async (tx) => ({
      discounts: await tx
        .select()
        .from(schema.discounts)
        .where(eq(schema.discounts.propertyId, propertyId)),
      promos: await tx
        .select()
        .from(schema.promoCodes)
        .where(
          and(
            eq(schema.promoCodes.propertyId, propertyId),
            sql`lower(${schema.promoCodes.code}) = lower(${input.code})`,
          ),
        ),
    }));
    const discountInputs = discounts.map(toDiscountInput);
    const check = checkPromoCode(input.code, stay, promos.map(toPromoInput), discountInputs);
    const applied = bestDiscount(stay, discountInputs, check);
    return c.json(
      {
        valid: check.ok,
        reason: check.ok ? null : check.reason,
        applied: applied && {
          discountId: applied.discountId,
          name: applied.name,
          amountPaisa: applied.amount,
          source: applied.source,
          code: applied.code ?? null,
        },
      },
      200,
    );
  },
);

/* ---------- helpers ---------- */

type Tx = Parameters<Parameters<AppEnv["Variables"]["tx"]>[0]>[0];
type RatePlanRow = typeof schema.ratePlans.$inferSelect;
type OverrideRow = typeof schema.rateOverrides.$inferSelect;
type DiscountRow = typeof schema.discounts.$inferSelect;
type PromoRow = typeof schema.promoCodes.$inferSelect;

async function assertRoomTypes(tx: Tx, propertyId: string, ids: string[]) {
  if (ids.length === 0) return;
  const found = await tx
    .select({ id: schema.roomTypes.id })
    .from(schema.roomTypes)
    .where(and(eq(schema.roomTypes.propertyId, propertyId), inArray(schema.roomTypes.id, ids)));
  if (found.length !== new Set(ids).size) {
    throw new ApiError(422, "unknown_room_type", "Room type not found.");
  }
}

/** 8 characters from an alphabet without look-alikes (no 0/O, 1/I/L). */
function generateCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

function toRatePlan(r: RatePlanRow): z.infer<typeof RatePlanSchema> {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    roomTypeId: r.roomTypeId,
    startDate: r.startDate,
    endDate: r.endDate,
    daysOfWeek: r.daysOfWeek,
    adjustmentMode: r.adjustmentMode,
    adjustmentValue: r.adjustmentValue,
    priority: r.priority,
    isActive: r.isActive,
  };
}

function toOverride(o: OverrideRow): z.infer<typeof RateOverrideSchema> {
  return {
    roomTypeId: o.roomTypeId,
    date: o.date,
    pricePaisa: o.pricePaisa,
    closed: o.closed,
    minStay: o.minStay,
  };
}

function toDiscount(d: DiscountRow, promoCodeCount: number): z.infer<typeof DiscountSchema> {
  return {
    id: d.id,
    name: d.name,
    type: d.type,
    value: d.value,
    roomTypeIds: d.roomTypeIds,
    validFrom: d.validFrom,
    validTo: d.validTo,
    minNights: d.minNights,
    maxDiscountPaisa: d.maxDiscountPaisa,
    autoApply: d.autoApply,
    isActive: d.isActive,
    promoCodeCount,
  };
}

function toPromo(p: PromoRow): z.infer<typeof PromoCodeSchema> {
  return {
    id: p.id,
    discountId: p.discountId,
    code: p.code,
    maxUses: p.maxUses,
    usedCount: p.usedCount,
    perGuestLimit: p.perGuestLimit,
    validFrom: p.validFrom,
    validTo: p.validTo,
    isActive: p.isActive,
  };
}

function toDiscountInput(d: DiscountRow): DiscountInput {
  return { ...toDiscount(d, 0), maxDiscount: d.maxDiscountPaisa };
}

function toPromoInput(p: PromoRow): PromoCodeInput {
  return toPromo(p);
}

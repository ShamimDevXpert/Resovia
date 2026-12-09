import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  CASH_CATEGORIES,
  CASH_DIRECTIONS,
  CASHBOX_KINDS,
  DENOMINATIONS,
  type DenominationCount,
} from "@resovia/core/cashbox";
import { isIsoDate } from "@resovia/core/rates";
import {
  CashboxError,
  closeCashboxSession,
  getCashboxToday,
  handoverToFrontDesk,
  listCashApprovers,
  listCashMovements,
  listClosedDays,
  openCashboxSession,
  recordCashMovement,
  reverseCashboxEntry,
  setApprovalPin,
  setupCashboxes,
  verifyApprovalPin,
} from "@resovia/db";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/* ---------- schemas ---------- */

const IsoDate = z
  .string()
  .refine(isIsoDate, "Use a YYYY-MM-DD date")
  .openapi({ example: "2026-11-10" });
const Paisa = z.number().int().openapi({ description: "Integer paisa (100 = ৳1)" });
const Category = z.enum(CASH_CATEGORIES);
const Direction = z.enum(CASH_DIRECTIONS);
const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
const CashboxParams = PropertyParams.extend({ cashboxId: pathParam("cashboxId") });
const EntryParams = PropertyParams.extend({ entryId: pathParam("entryId") });

const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});

const Person = z.object({ id: z.string(), name: z.string() });
const CashboxSummarySchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(CASHBOX_KINDS),
    name: z.string(),
    outletId: z.uuid().nullable(),
    isActive: z.boolean(),
    session: z
      .object({
        id: z.uuid(),
        businessDate: IsoDate,
        openedAt: z.string(),
        openedBy: Person,
        floatPaisa: Paisa,
        expectedPaisa: Paisa,
      })
      .nullable(),
  })
  .openapi("CashboxSummary");

const CategoryTotal = z.object({ category: Category, amountPaisa: Paisa });
const EntrySchema = z
  .object({
    id: z.uuid(),
    cashboxId: z.uuid(),
    cashboxName: z.string(),
    cashboxKind: z.enum(CASHBOX_KINDS),
    sessionId: z.uuid(),
    businessDate: IsoDate,
    direction: Direction,
    category: Category,
    amountPaisa: Paisa,
    note: z.string().nullable(),
    createdAt: z.string(),
    createdBy: Person,
    reversesId: z.uuid().nullable(),
    reversedBy: z.uuid().nullable(),
    handoverId: z.uuid().nullable(),
    sourceType: z.string().nullable(),
    sourceId: z.uuid().nullable(),
  })
  .openapi("CashEntry");

const TodaySchema = z
  .object({
    businessDate: IsoDate,
    varianceLimitPaisa: Paisa,
    cashboxes: z.array(CashboxSummarySchema),
    cashbox: CashboxSummarySchema.nullable(),
    totals: z
      .object({
        floatPaisa: Paisa,
        cashInPaisa: Paisa,
        cashOutPaisa: Paisa,
        expectedPaisa: Paisa,
        cameFrom: z.array(CategoryTotal),
        went: z.array(CategoryTotal),
      })
      .nullable(),
    cashOnPropertyPaisa: Paisa,
    movements: z.array(EntrySchema),
    lastCountedPaisa: Paisa.nullable(),
    categories: z.object({ in: z.array(Category), out: z.array(Category) }),
  })
  .openapi("CashboxToday");

const MovementsSchema = z
  .object({
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
    netPaisa: Paisa,
    items: z.array(EntrySchema),
  })
  .openapi("CashMovements");

const DenominationsSchema = z
  .object(
    Object.fromEntries(
      DENOMINATIONS.map((d) => [String(d), z.number().int().min(0).max(1_000_000).optional()]),
    ) as Record<`${(typeof DENOMINATIONS)[number]}`, z.ZodOptional<z.ZodNumber>>,
  )
  .strict()
  .openapi("DenominationCount", {
    description: "Notes and coins counted, keyed by Taka value",
    example: { "1000": 20, "500": 7, "100": 8, "50": 1 },
  });

const ClosedDaySchema = z.object({
  id: z.uuid(),
  cashboxId: z.uuid(),
  cashboxName: z.string(),
  cashboxKind: z.enum(CASHBOX_KINDS),
  businessDate: IsoDate,
  openedAt: z.string(),
  openedBy: z.string(),
  closedAt: z.string(),
  closedBy: z.string(),
  floatPaisa: Paisa,
  expectedPaisa: Paisa,
  countedPaisa: Paisa,
  variancePaisa: Paisa,
  denominations: z.record(z.string(), z.number()),
  note: z.string().nullable(),
  approvedBy: z.string().nullable(),
});
const ClosedDaysSchema = z
  .object({
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
    totalVariancePaisa: Paisa,
    items: z.array(ClosedDaySchema),
  })
  .openapi("CashboxClosedDays");

const SessionSchema = z
  .object({
    id: z.uuid(),
    cashboxId: z.uuid(),
    businessDate: IsoDate,
    status: z.enum(["open", "closed"]),
    openingFloatPaisa: Paisa,
    expectedPaisa: Paisa.nullable(),
    countedPaisa: Paisa.nullable(),
    variancePaisa: Paisa.nullable(),
  })
  .openapi("CashboxSession");

/* ---------- errors ---------- */

const STATUS_FOR: Record<CashboxError["code"], 403 | 404 | 409 | 422 | 423> = {
  not_found: 404,
  cashbox_not_open: 409,
  already_open: 409,
  session_closed: 409,
  invalid_request: 422,
  insufficient_cash: 409,
  already_reversed: 409,
  not_reversible: 422,
  approval_required: 422,
  pin_invalid: 403,
  pin_locked: 423,
  not_approver: 403,
};

const toApiError = (err: CashboxError) =>
  new ApiError(STATUS_FOR[err.code], err.code, err.message, err.details);

const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof CashboxError) throw toApiError(err);
    throw err;
  }
};

const sessionView = (s: {
  id: string;
  cashboxId: string;
  businessDate: string;
  status: "open" | "closed";
  openingFloatPaisa: number;
  expectedPaisa: number | null;
  countedPaisa: number | null;
  variancePaisa: number | null;
}) => ({
  id: s.id,
  cashboxId: s.cashboxId,
  businessDate: s.businessDate,
  status: s.status,
  openingFloatPaisa: s.openingFloatPaisa,
  expectedPaisa: s.expectedPaisa,
  countedPaisa: s.countedPaisa,
  variancePaisa: s.variancePaisa,
});

/* ---------- router ---------- */

export const cashbox = new OpenAPIHono<AppEnv>();

const standard = moduleGuard({ read: "cashbox:read", write: "cashbox:write", feature: "cashbox" });
for (const path of [
  "/properties/:propertyId/cashbox/today",
  "/properties/:propertyId/cashbox/movements",
  "/properties/:propertyId/cashbox/closed-days",
  "/properties/:propertyId/cashbox/approvers",
  "/properties/:propertyId/cashbox/setup",
  "/properties/:propertyId/cashbox/:cashboxId/open",
  "/properties/:propertyId/cashbox/:cashboxId/entries",
  "/properties/:propertyId/cashbox/:cashboxId/handover",
  "/properties/:propertyId/cashbox-entries/:entryId/reverse",
]) {
  cashbox.use(path, ...standard);
}
// Closing a day and setting an approval PIN need their own permissions in the chain.
cashbox.use(
  "/properties/:propertyId/cashbox/:cashboxId/close",
  ...moduleGuard({ read: "cashbox:read", write: "cashbox:close", feature: "cashbox" }),
);
cashbox.use(
  "/properties/:propertyId/cashbox/approval-pin",
  ...moduleGuard({ read: "cashbox:read", write: "cashbox:approve", feature: "cashbox" }),
);

const actorOf = (c: { get: (k: "tenant") => { tenantId: string; userId: string } }) => {
  const t = c.get("tenant");
  return { tenantId: t.tenantId, userId: t.userId };
};

cashbox.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/cashbox/today",
    tags: ["Cashbox"],
    summary:
      "Today tab: open drawer, expected cash, where cash came from and went, outlet drawers, today's movements",
    request: {
      params: PropertyParams,
      query: z.object({ cashboxId: z.uuid().optional() }),
    },
    responses: { 200: ok(TodaySchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { cashboxId } = c.req.valid("query");
    const today = await run(() => c.var.tx((tx) => getCashboxToday(tx, propertyId, cashboxId)));
    return c.json(today, 200);
  },
);

cashbox.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/cashbox/movements",
    tags: ["Cashbox"],
    summary: "Every cash movement, filtered by drawer, business date, direction and category",
    request: {
      params: PropertyParams,
      query: z.object({
        cashboxId: z.uuid().optional(),
        from: IsoDate.optional(),
        to: IsoDate.optional(),
        direction: Direction.optional(),
        category: Category.optional(),
        q: z.string().max(100).optional(),
        page: z.coerce.number().int().min(1).optional(),
        pageSize: z.coerce.number().int().min(1).max(200).optional(),
      }),
    },
    responses: { 200: ok(MovementsSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    const list = await c.var.tx((tx) => listCashMovements(tx, propertyId, query));
    return c.json(list, 200);
  },
);

cashbox.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/cashbox/closed-days",
    tags: ["Cashbox"],
    summary: "Closed days: counted vs expected and the variance",
    request: {
      params: PropertyParams,
      query: z.object({
        cashboxId: z.uuid().optional(),
        from: IsoDate.optional(),
        to: IsoDate.optional(),
        page: z.coerce.number().int().min(1).optional(),
        pageSize: z.coerce.number().int().min(1).max(100).optional(),
      }),
    },
    responses: { 200: ok(ClosedDaysSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    const list = await c.var.tx((tx) => listClosedDays(tx, propertyId, query));
    return c.json(list, 200);
  },
);

cashbox.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/cashbox/approvers",
    tags: ["Cashbox"],
    summary: "Managers who can approve a cash difference, and whether they have set a PIN",
    request: { params: PropertyParams },
    responses: {
      200: ok(
        z.array(
          z.object({ userId: z.string(), name: z.string(), role: z.string(), hasPin: z.boolean() }),
        ),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(await c.var.tx((tx) => listCashApprovers(tx, propertyId)), 200);
  },
);

cashbox.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/cashbox/setup",
    tags: ["Cashbox"],
    summary: "Create the front desk drawer and one drawer per outlet (safe to repeat)",
    request: { params: PropertyParams },
    responses: { 200: ok(z.object({ created: z.array(z.uuid()) })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const res = await run(() => c.var.tx((tx) => setupCashboxes(tx, propertyId, actorOf(c))));
    c.set("audit", { action: "cashbox.setup", entity: "cashbox", after: res });
    return c.json(res, 200);
  },
);

cashbox.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/cashbox/{cashboxId}/open",
    tags: ["Cashbox"],
    summary: "Open the drawer for the day with a counted float",
    request: {
      params: CashboxParams,
      ...body(z.object({ floatPaisa: Paisa.min(0) }).openapi("OpenCashbox")),
    },
    responses: { 201: ok(SessionSchema, "Opened"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, cashboxId } = c.req.valid("param");
    const { floatPaisa } = c.req.valid("json");
    const session = await run(() =>
      c.var.tx((tx) => openCashboxSession(tx, { propertyId, cashboxId, floatPaisa }, actorOf(c))),
    );
    c.set("audit", {
      action: "cashbox.open",
      entity: "cashbox_session",
      entityId: session.id,
      after: { cashboxId, floatPaisa },
    });
    return c.json(sessionView(session), 201);
  },
);

cashbox.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/cashbox/{cashboxId}/entries",
    tags: ["Cashbox"],
    summary: "Cash in or cash out by category",
    request: {
      params: CashboxParams,
      ...body(
        z
          .object({
            direction: Direction,
            category: Category,
            amountPaisa: Paisa.min(1),
            note: z.string().trim().max(300).nullish(),
          })
          .openapi("CashMovement"),
      ),
    },
    responses: { 201: ok(z.object({ entryId: z.uuid() }), "Recorded"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, cashboxId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => recordCashMovement(tx, { propertyId, cashboxId, ...input }, actorOf(c))),
    );
    c.set("audit", {
      action: `cashbox.cash_${input.direction}`,
      entity: "cashbox_entry",
      entityId: res.entryId,
      after: { cashboxId, ...input },
    });
    return c.json(res, 201);
  },
);

cashbox.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/cashbox/{cashboxId}/handover",
    tags: ["Cashbox"],
    summary: "Hand restaurant cash to the front desk: two linked entries in one transaction",
    request: {
      params: CashboxParams,
      ...body(
        z
          .object({ amountPaisa: Paisa.min(1), note: z.string().trim().max(300).nullish() })
          .openapi("CashHandover"),
      ),
    },
    responses: {
      201: ok(
        z.object({ handoverId: z.uuid(), outEntryId: z.uuid(), inEntryId: z.uuid() }),
        "Handed over",
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, cashboxId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => handoverToFrontDesk(tx, { propertyId, cashboxId, ...input }, actorOf(c))),
    );
    c.set("audit", {
      action: "cashbox.handover",
      entity: "cashbox_entry",
      entityId: res.outEntryId,
      after: { cashboxId, ...input, ...res },
    });
    return c.json(res, 201);
  },
);

cashbox.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/cashbox-entries/{entryId}/reverse",
    tags: ["Cashbox"],
    summary: "Reverse an entry while its day is open (entries are never edited or deleted)",
    request: {
      params: EntryParams,
      ...body(z.object({ note: z.string().trim().min(1).max(300) }).openapi("ReverseCashEntry")),
    },
    responses: {
      201: ok(z.object({ reversalIds: z.array(z.uuid()) }), "Reversed"),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, entryId } = c.req.valid("param");
    const { note } = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => reverseCashboxEntry(tx, { propertyId, entryId, note }, actorOf(c))),
    );
    c.set("audit", {
      action: "cashbox.reverse",
      entity: "cashbox_entry",
      entityId: entryId,
      after: { note, ...res },
    });
    return c.json(res, 201);
  },
);

cashbox.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/cashbox/{cashboxId}/close",
    tags: ["Cashbox"],
    summary:
      "Close the day with cash counted by denomination. Over the property limit, a manager approves with a PIN and a note.",
    request: {
      params: CashboxParams,
      ...body(
        z
          .object({
            denominations: DenominationsSchema,
            note: z.string().trim().max(500).nullish(),
            approval: z
              .object({ approverUserId: z.string().min(1), pin: z.string().min(1).max(12) })
              .nullish(),
          })
          .openapi("CloseCashbox"),
      ),
    },
    responses: {
      200: ok(
        z.object({
          session: SessionSchema,
          check: z.object({
            countedPaisa: Paisa,
            expectedPaisa: Paisa,
            variancePaisa: Paisa,
            needsApproval: z.boolean(),
          }),
        }),
        "Closed",
      ),
      423: ok(
        z.object({ error: z.object({ code: z.string(), message: z.string() }) }),
        "PIN locked",
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, cashboxId } = c.req.valid("param");
    const { denominations, note, approval } = c.req.valid("json");
    let approvedBy: string | null = null;
    if (approval) {
      // Own transaction: a wrong PIN still counts towards the lockout.
      const refused = await c.var.tx((tx) =>
        verifyApprovalPin(tx, {
          propertyId,
          approverUserId: approval.approverUserId,
          pin: approval.pin,
        }),
      );
      if (refused) throw toApiError(refused);
      approvedBy = approval.approverUserId;
    }
    const res = await run(() =>
      c.var.tx((tx) =>
        closeCashboxSession(
          tx,
          {
            propertyId,
            cashboxId,
            denominations: denominations as DenominationCount,
            note,
            approvedBy,
          },
          actorOf(c),
        ),
      ),
    );
    c.set("audit", {
      action: "cashbox.close",
      entity: "cashbox_session",
      entityId: res.session.id,
      after: { ...res.check, approvedBy, note: note ?? null },
    });
    return c.json({ session: sessionView(res.session), check: res.check }, 200);
  },
);

cashbox.openapi(
  createRoute({
    method: "put",
    path: "/properties/{propertyId}/cashbox/approval-pin",
    tags: ["Cashbox"],
    summary: "Set your own 4 to 6 digit PIN for approving cash differences",
    request: {
      params: PropertyParams,
      ...body(z.object({ pin: z.string().regex(/^[0-9]{4,6}$/) }).openapi("ApprovalPin")),
    },
    responses: { 200: ok(z.object({ ok: z.literal(true) })), ...errorResponses },
  }),
  async (c) => {
    const { pin } = c.req.valid("json");
    await run(() => c.var.tx((tx) => setApprovalPin(tx, pin, actorOf(c))));
    // Never write the PIN into the audit log.
    c.set("audit", { action: "cashbox.approval_pin.set", entity: "approval_pin" });
    return c.json({ ok: true as const }, 200);
  },
);

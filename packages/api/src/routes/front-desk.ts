import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { roleHasPermission, type Permission } from "@resovia/core";
import { isIsoDate } from "@resovia/core/rates";
import {
  addFolioCharge,
  checkIn,
  checkOut,
  getFolio,
  getInvoice,
  getReceipt,
  listDue,
  listPayments,
  previewCheckOut,
  recordFolioPayment,
  refundFolioPayment,
  reverseFolioLine,
  setBillTo,
  openCashboxSession,
  setupCashboxes,
  requireOpenCashboxSession,
  schema,
} from "@resovia/db";
import { and, eq } from "drizzle-orm";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { sendEmail } from "../lib/email";
import { sendSms } from "../lib/sms";
import type { AppEnv } from "../types";
import { run } from "./bookings";
import { errorResponses } from "./schemas";

/*
 * Front desk: check-in, check-out, folio, invoice, and the Payments page.
 * Routes under /bookings/* run behind the Bookings guard (bookings:read/write,
 * registered in routes/bookings.ts); the Payments routes have their own.
 * Manager overrides need bookings:override, refunds need payments:refund.
 */

const Paisa = z.number().int().openapi({ description: "Integer paisa (100 = ৳1)" });
const IsoDate = z.string().refine(isIsoDate, "Use a YYYY-MM-DD date");
const ALL_METHODS = ["cash", "card", "bkash", "nagad", "rocket", "bank", "other"] as const;
const DeskMethod = z.enum(["cash", "card", "bkash", "nagad", "bank"]);
const ID_KINDS = ["nid", "passport", "visa", "driving_licence", "other"] as const;

const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
const BookingParams = PropertyParams.extend({ bookingId: pathParam("bookingId") });
const LineParams = BookingParams.extend({ lineId: pathParam("lineId") });
const PaymentParams = PropertyParams.extend({ paymentId: pathParam("paymentId") });

const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
const Json = z.any();

const can = (c: { var: AppEnv["Variables"] }, permission: Permission) =>
  roleHasPermission(c.var.tenant.role, permission);
const must = (c: { var: AppEnv["Variables"] }, permission: Permission) => {
  if (!can(c, permission)) {
    throw new ApiError(403, "forbidden_permission", "Your role cannot do this.", {
      required: permission,
    });
  }
};
const ctxOf = (c: { var: AppEnv["Variables"] }) => ({
  tenantId: c.var.tenant.tenantId,
  userId: c.var.tenant.userId,
});

const FeeChoice = z
  .object({ apply: z.boolean().optional(), amount: Paisa.min(0).nullish() })
  .optional();
const Company = z.object({
  name: z.string().trim().min(1).max(200),
  address: z.string().max(500).nullish(),
  taxId: z.string().max(50).nullish(),
});
const TakePayment = z.object({
  method: DeskMethod,
  amount: Paisa.positive(),
  reference: z.string().max(100).nullish(),
});

export const frontDesk = new OpenAPIHono<AppEnv>();

const paymentsGuard = moduleGuard({
  read: "payments:read",
  write: "payments:write",
  feature: "payments",
});
frontDesk.use("/properties/:propertyId/payments/*", ...paymentsGuard);

/* ---------- folio ---------- */

frontDesk.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/bookings/{bookingId}/folio",
    tags: ["Front desk"],
    summary: "Folio: lines, payments, totals (room bill, extras, paid, balance) and stay policy",
    request: { params: BookingParams },
    responses: { 200: ok(Json), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const folio = await run(() => c.var.tx((tx) => getFolio(tx, propertyId, bookingId)));
    const preview = await run(() =>
      c.var.tx((tx) => previewCheckOut(tx, { propertyId, bookingId }, ctxOf(c))),
    );
    const { open } = await c.var.tx(async (tx) => ({
      open: await requireOpenCashboxSession(tx, { propertyId }).then(
        () => true,
        () => false,
      ),
    }));
    return c.json(
      {
        ...folio,
        lateCheckOut: preview.late,
        cashboxOpen: open,
        canOverride: can(c, "bookings:override"),
        canRefund: can(c, "payments:refund"),
      },
      200,
    );
  },
);

frontDesk.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/bookings/{bookingId}/check-in",
    tags: ["Front desk"],
    summary: "Check in: rooms, guest ID, room nights and early fee on the folio, optional payment",
    request: {
      params: BookingParams,
      ...body(
        z
          .object({
            expectedVersion: z.number().int(),
            rooms: z
              .array(z.object({ lineId: z.uuid(), roomId: z.uuid() }))
              .max(20)
              .optional(),
            managerOverride: z.boolean().optional(),
            idDocument: z.object({
              kind: z.enum(ID_KINDS),
              number: z.string().trim().min(4).max(30),
            }),
            earlyFee: FeeChoice,
            payment: TakePayment.nullish(),
          })
          .openapi("CheckIn"),
      ),
    },
    responses: { 200: ok(Json), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const input = c.req.valid("json");
    const overriding =
      input.managerOverride || input.earlyFee?.apply === false || input.earlyFee?.amount != null;
    if (overriding) must(c, "bookings:override");
    if (input.payment) must(c, "payments:write");
    const result = await run(() =>
      c.var.tx((tx) =>
        checkIn(
          tx,
          { ...input, propertyId, bookingId, managerOverride: overriding ? true : false },
          ctxOf(c),
        ),
      ),
    );
    c.set("audit", {
      action: "booking.checked_in",
      entity: "booking",
      entityId: bookingId,
      after: {
        rooms: input.rooms ?? [],
        idKind: input.idDocument.kind,
        managerOverride: overriding ?? false,
        earlyFee: result.earlyFee,
        paymentId: result.paymentId,
      },
    });
    return c.json(result, 200);
  },
);

frontDesk.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/bookings/{bookingId}/check-out",
    tags: ["Front desk"],
    summary: "Check out: late fee, settle or bill to company, invoice, rooms to housekeeping",
    request: {
      params: BookingParams,
      ...body(
        z
          .object({
            expectedVersion: z.number().int(),
            lateFee: FeeChoice,
            billToCompany: Company.nullish(),
            sendReceipt: z.object({ sms: z.boolean(), email: z.boolean() }).optional(),
          })
          .openapi("CheckOut"),
      ),
    },
    responses: { 200: ok(Json), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const input = c.req.valid("json");
    const overriding = input.lateFee?.apply === false || input.lateFee?.amount != null;
    if (overriding) must(c, "bookings:override");
    const result = await run(() =>
      c.var.tx((tx) =>
        checkOut(tx, { ...input, propertyId, bookingId, managerOverride: overriding }, ctxOf(c)),
      ),
    );
    const sent = await sendInvoiceReceipt(c, propertyId, bookingId, input.sendReceipt);
    c.set("audit", {
      action: "booking.checked_out",
      entity: "booking",
      entityId: bookingId,
      after: { ...result, sent },
    });
    return c.json({ ...result, sent }, 200);
  },
);

/** SMS and email are stubs in Phase 0: they log to the server console. */
const sendInvoiceReceipt = async (
  c: { var: AppEnv["Variables"] },
  propertyId: string,
  bookingId: string,
  channels: { sms: boolean; email: boolean } | undefined,
) => {
  if (!channels || (!channels.sms && !channels.email)) return { sms: false, email: false };
  const invoice = await c.var.tx((tx) => getInvoice(tx, propertyId, bookingId));
  const v = invoice.view;
  const amount = (v.totals.total / 100).toFixed(2);
  const text = `${v.property.name}: invoice ${invoice.number ?? ""} for ${v.booking.code}, total Tk ${amount}, paid Tk ${(v.totals.paid / 100).toFixed(2)}. Thank you for staying with us.`;
  const sent = { sms: false, email: false };
  if (channels.sms && v.guest.phone) {
    await sendSms({ to: v.guest.phone, text });
    sent.sms = true;
  }
  if (channels.email && v.guest.email) {
    await sendEmail({
      to: v.guest.email,
      subject: `Invoice ${invoice.number ?? v.booking.code}`,
      text,
    });
    sent.email = true;
  }
  return sent;
};

frontDesk.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/bookings/{bookingId}/folio/charges",
    tags: ["Front desk"],
    summary: "Post an extra (taxed) or an adjustment (manager) to the folio",
    request: {
      params: BookingParams,
      ...body(
        z
          .object({
            kind: z.enum(["extra", "adjustment"]),
            description: z.string().trim().min(2).max(200),
            amount: Paisa.refine((v) => v !== 0, "Enter an amount"),
            serviceCharge: z.boolean().optional(),
            vat: z.boolean().optional(),
          })
          .openapi("FolioCharge"),
      ),
    },
    responses: { 201: ok(Json, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const input = c.req.valid("json");
    if (input.kind === "adjustment") must(c, "bookings:override");
    const line = await run(() =>
      c.var.tx((tx) => addFolioCharge(tx, { ...input, propertyId, bookingId }, ctxOf(c))),
    );
    c.set("audit", {
      action: "folio.charge",
      entity: "booking",
      entityId: bookingId,
      after: {
        lineId: line.id,
        kind: line.kind,
        description: line.description,
        total: line.totalPaisa,
      },
    });
    return c.json({ id: line.id, total: line.totalPaisa }, 201);
  },
);

frontDesk.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/bookings/{bookingId}/folio/lines/{lineId}/reverse",
    tags: ["Front desk"],
    summary: "Reverse a folio line (manager): a new negative line, nothing is edited",
    request: {
      params: LineParams,
      ...body(z.object({ reason: z.string().trim().min(3).max(300) }).openapi("ReverseLine")),
    },
    responses: { 201: ok(Json, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId, lineId } = c.req.valid("param");
    const { reason } = c.req.valid("json");
    must(c, "bookings:override");
    const line = await run(() =>
      c.var.tx((tx) => reverseFolioLine(tx, { propertyId, bookingId, lineId, reason }, ctxOf(c))),
    );
    c.set("audit", {
      action: "folio.reverse",
      entity: "booking",
      entityId: bookingId,
      after: { lineId: line.id, reverses: lineId, reason, total: line.totalPaisa },
    });
    return c.json({ id: line.id, total: line.totalPaisa }, 201);
  },
);

frontDesk.openapi(
  createRoute({
    method: "put",
    path: "/properties/{propertyId}/bookings/{bookingId}/folio/bill-to",
    tags: ["Front desk"],
    summary: "Bill the folio to a company (or clear it with null)",
    request: {
      params: BookingParams,
      ...body(z.object({ company: Company.nullable() }).openapi("BillTo")),
    },
    responses: { 200: ok(Json), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const { company } = c.req.valid("json");
    await run(() => c.var.tx((tx) => setBillTo(tx, { propertyId, bookingId, company }, ctxOf(c))));
    c.set("audit", {
      action: "folio.bill_to",
      entity: "booking",
      entityId: bookingId,
      after: { company },
    });
    return c.json({ ok: true }, 200);
  },
);

frontDesk.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/bookings/{bookingId}/invoice",
    tags: ["Front desk"],
    summary: "The issued invoice (frozen at check-out) or a live pro-forma",
    request: { params: BookingParams },
    responses: { 200: ok(Json), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const invoice = await run(() => c.var.tx((tx) => getInvoice(tx, propertyId, bookingId)));
    return c.json(invoice, 200);
  },
);

frontDesk.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/bookings/{bookingId}/folio/payments",
    tags: ["Front desk"],
    summary: "Take a payment on the folio (cash needs an open cashbox); returns the receipt id",
    request: {
      params: BookingParams,
      ...body(
        TakePayment.extend({
          sendReceipt: z.object({ sms: z.boolean(), email: z.boolean() }).optional(),
        }).openapi("TakePayment"),
      ),
    },
    responses: { 201: ok(Json, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const input = c.req.valid("json");
    must(c, "payments:write");
    const payment = await run(() =>
      c.var.tx((tx) =>
        recordFolioPayment(
          tx,
          {
            propertyId,
            bookingId,
            method: input.method,
            amount: input.amount,
            reference: input.reference,
          },
          ctxOf(c),
        ),
      ),
    );
    const sent = await sendPaymentReceipt(c, propertyId, payment.id, input.sendReceipt);
    c.set("audit", {
      action: "booking.payment",
      entity: "booking",
      entityId: bookingId,
      after: {
        paymentId: payment.id,
        receiptNo: payment.receiptNo,
        amount: input.amount,
        method: input.method,
        sent,
      },
    });
    return c.json(
      { id: payment.id, receiptNo: payment.receiptNo, version: payment.version, sent },
      201,
    );
  },
);

const sendPaymentReceipt = async (
  c: { var: AppEnv["Variables"] },
  propertyId: string,
  paymentId: string,
  channels: { sms: boolean; email: boolean } | undefined,
) => {
  const sent = { sms: false, email: false };
  if (!channels || (!channels.sms && !channels.email)) return sent;
  const r = await c.var.tx((tx) => getReceipt(tx, propertyId, paymentId));
  const word = r.refund ? "Refund" : "Payment";
  const text = `${r.property.name}: ${word} of Tk ${(Math.abs(r.amount) / 100).toFixed(2)} by ${r.method} on ${r.bookingCode ?? ""}, receipt ${r.receiptNo ?? ""}. Balance Tk ${((r.balanceAfter ?? 0) / 100).toFixed(2)}.`;
  if (channels.sms && r.guest.phone) {
    await sendSms({ to: r.guest.phone, text });
    sent.sms = true;
  }
  if (channels.email && r.guest.email) {
    await sendEmail({ to: r.guest.email, subject: `${word} receipt ${r.receiptNo ?? ""}`, text });
    sent.email = true;
  }
  return sent;
};

/* ---------- payments page ---------- */

const split = <T extends string>(value: string | undefined, allowed: readonly T[]) =>
  value
    ? value
        .split(",")
        .map((v) => v.trim())
        .filter((v): v is T => (allowed as readonly string[]).includes(v))
    : undefined;

frontDesk.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/payments/list",
    tags: ["Payments"],
    summary: "Payments and refunds with filters (dates are property days, to is exclusive)",
    request: {
      params: PropertyParams,
      query: z.object({
        from: IsoDate.optional(),
        to: IsoDate.optional(),
        method: z.string().optional().openapi({ description: "Comma-separated methods" }),
        kind: z.enum(["payment", "refund"]).optional(),
        q: z.string().max(100).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      }),
    },
    responses: { 200: ok(Json), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    const data = await c.var.tx((tx) =>
      listPayments(tx, propertyId, { ...q, methods: split(q.method, ALL_METHODS) }),
    );
    return c.json(data, 200);
  },
);

frontDesk.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/payments/due",
    tags: ["Payments"],
    summary: "In-house and departed stays with a balance still owed",
    request: { params: PropertyParams },
    responses: { 200: ok(Json), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const rows = await c.var.tx((tx) => listDue(tx, propertyId));
    return c.json({ rows }, 200);
  },
);

frontDesk.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/payments/{paymentId}/receipt",
    tags: ["Payments"],
    summary: "One payment or refund as a printable receipt",
    request: { params: PaymentParams },
    responses: { 200: ok(Json), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, paymentId } = c.req.valid("param");
    const receipt = await run(() => c.var.tx((tx) => getReceipt(tx, propertyId, paymentId)));
    return c.json(receipt, 200);
  },
);

frontDesk.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/payments/{paymentId}/refund",
    tags: ["Payments"],
    summary: "Refund all or part of a payment as a reversal (cash refunds need an open cashbox)",
    request: {
      params: PaymentParams,
      ...body(
        z
          .object({
            amount: Paisa.positive().nullish(),
            reason: z.string().trim().min(3).max(300),
            sendReceipt: z.object({ sms: z.boolean(), email: z.boolean() }).optional(),
          })
          .openapi("Refund"),
      ),
    },
    responses: { 201: ok(Json, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, paymentId } = c.req.valid("param");
    const input = c.req.valid("json");
    must(c, "payments:refund");
    const refund = await run(() =>
      c.var.tx((tx) => refundFolioPayment(tx, { ...input, propertyId, paymentId }, ctxOf(c))),
    );
    const sent = await sendPaymentReceipt(c, propertyId, refund.id, input.sendReceipt);
    // Audited on the booking so it shows on the booking timeline.
    c.set("audit", {
      action: "booking.refund",
      entity: refund.bookingId ? "booking" : "payment",
      entityId: refund.bookingId ?? paymentId,
      after: {
        refundId: refund.id,
        paymentId,
        amount: refund.amountPaisa,
        reason: input.reason,
        sent,
      },
    });
    return c.json(
      { id: refund.id, receiptNo: refund.receiptNo, amount: refund.amountPaisa, sent },
      201,
    );
  },
);

/* ---------- cashbox seam (stub until the Cashbox module lands) ---------- */

frontDesk.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/payments/cashbox",
    tags: ["Payments"],
    summary: "Whether the front-desk cashbox is open (cash payments need it)",
    request: { params: PropertyParams },
    responses: { 200: ok(z.object({ open: z.boolean() })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const open = await c.var.tx((tx) =>
      requireOpenCashboxSession(tx, { propertyId }).then(
        () => true,
        () => false,
      ),
    );
    return c.json({ open }, 200);
  },
);

frontDesk.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/payments/cashbox/open",
    tags: ["Payments"],
    summary:
      "Open the front-desk cashbox with a float (shortcut for the Payments page; the Cashbox module owns the full flow)",
    request: {
      params: PropertyParams,
      ...body(z.object({ floatPaisa: Paisa.min(0).default(0) }).openapi("OpenFrontDeskCashbox")),
    },
    responses: { 200: ok(z.object({ open: z.boolean() })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { floatPaisa } = c.req.valid("json");
    must(c, "cashbox:write");
    await c.var.tx(async (tx) => {
      const already = await requireOpenCashboxSession(tx, { propertyId }).then(
        () => true,
        () => false,
      );
      if (already) return;
      await setupCashboxes(tx, propertyId, ctxOf(c));
      const [box] = await tx
        .select({ id: schema.cashboxes.id })
        .from(schema.cashboxes)
        .where(
          and(eq(schema.cashboxes.propertyId, propertyId), eq(schema.cashboxes.kind, "front_desk")),
        );
      if (!box)
        throw new ApiError(
          422,
          "no_front_desk_cashbox",
          "This property has no front-desk cashbox.",
        );
      await openCashboxSession(tx, { propertyId, cashboxId: box.id, floatPaisa }, ctxOf(c));
    });
    c.set("audit", {
      action: "cashbox.open",
      entity: "property",
      entityId: propertyId,
      after: { floatPaisa },
    });
    return c.json({ open: true }, 200);
  },
);

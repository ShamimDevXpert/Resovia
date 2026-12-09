import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { isIsoDate } from "@resovia/core/rates";
import {
  autoAssign,
  BookingError,
  changeBookingStatus,
  createBooking,
  getBoard,
  getBookingDetail,
  listBookings,
  moveBookingLine,
  propertyToday,
  quoteStay,
  recordFolioPayment,
  searchGuests,
} from "@resovia/db";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/* ---------- shared schemas ---------- */

const IsoDate = z
  .string()
  .refine(isIsoDate, "Use a YYYY-MM-DD date")
  .openapi({ example: "2027-01-04" });
const Paisa = z.number().int().openapi({ description: "Integer paisa (100 = ৳1)" });
const BOOKING_STATUSES = [
  "tentative",
  "confirmed",
  "checked_in",
  "checked_out",
  "cancelled",
  "no_show",
] as const;
const BOOKING_SOURCES = [
  "direct",
  "walk_in",
  "phone",
  "website",
  "ota",
  "agent",
  "corporate",
  // 0015: made by guests on the marketplace; staff cannot create these by hand.
  "marketplace",
] as const;
const PAYMENT_METHODS = [
  "cash",
  "card",
  "bkash",
  "nagad",
  "rocket",
  "bank",
  "other",
  "online",
] as const;
const CHIP_TONES = [
  "booked",
  "in_house",
  "payment_due",
  "needs_cleaning",
  "deal_price",
  "tentative",
] as const;
const ROOM_STATUSES = ["vacant_clean", "vacant_dirty", "occupied", "out_of_order"] as const;
const Status = z.enum(BOOKING_STATUSES);
const Source = z.enum(BOOKING_SOURCES);
const Method = z.enum(PAYMENT_METHODS);

const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
const BookingParams = PropertyParams.extend({ bookingId: pathParam("bookingId") });
const LineParams = PropertyParams.extend({ lineId: pathParam("lineId") });

const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});

const BoardSchema = z
  .object({
    from: IsoDate,
    to: IsoDate,
    today: IsoDate,
    roomTypes: z.array(
      z.object({
        id: z.uuid(),
        code: z.string(),
        name: z.string(),
        maxAdults: z.number(),
        maxChildren: z.number(),
        rooms: z.array(
          z.object({
            id: z.uuid(),
            number: z.string(),
            floor: z.number().nullable(),
            status: z.enum(ROOM_STATUSES),
            housekeepingStatus: z.string(),
            features: z.array(z.string()),
          }),
        ),
        days: z.array(
          z.object({
            date: IsoDate,
            price: Paisa,
            free: z.number(),
            total: z.number(),
            closed: z.boolean(),
            minStay: z.number(),
          }),
        ),
      }),
    ),
    blocks: z.array(
      z.object({
        id: z.uuid(),
        roomId: z.uuid(),
        startDate: IsoDate,
        endDate: IsoDate.nullable(),
        reason: z.string(),
      }),
    ),
    chips: z.array(
      z.object({
        lineId: z.uuid(),
        bookingId: z.uuid(),
        code: z.string(),
        guestName: z.string(),
        source: Source,
        status: Status,
        roomTypeId: z.uuid(),
        roomId: z.uuid().nullable(),
        checkIn: IsoDate,
        checkOut: IsoDate,
        priceMode: z.enum(["quoted", "deal"]),
        total: Paisa,
        balance: Paisa,
        version: z.number(),
        tone: z.enum(CHIP_TONES),
      }),
    ),
  })
  .openapi("BookingBoard");

const BookingListSchema = z
  .object({
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
    items: z.array(
      z.object({
        id: z.uuid(),
        code: z.string(),
        status: Status,
        source: Source,
        checkIn: IsoDate,
        checkOut: IsoDate,
        total: Paisa,
        paid: Paisa,
        balance: Paisa,
        version: z.number(),
        guestName: z.string(),
        guestPhone: z.string().nullable(),
        rooms: z.array(z.string()),
      }),
    ),
  })
  .openapi("BookingList");

const GuestInput = z.object({
  fullName: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(20).nullish(),
  email: z.email().nullish(),
  nationality: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .nullish(),
  preferences: z
    .object({
      roomIds: z.array(z.uuid()).optional(),
      floor: z.number().int().optional(),
      features: z.array(z.string()).optional(),
      notes: z.string().max(500).optional(),
    })
    .optional(),
});

const CreateBooking = z
  .object({
    guest: z.union([z.object({ id: z.uuid() }), GuestInput]),
    source: Source.exclude(["marketplace"]),
    status: z.enum(["tentative", "confirmed", "checked_in"]).optional(),
    adults: z.number().int().min(1).max(50).optional(),
    children: z.number().int().min(0).max(50).optional(),
    notes: z.string().max(2000).nullish(),
    rooms: z
      .array(
        z.object({
          roomTypeId: z.uuid(),
          roomId: z.union([z.uuid(), z.literal("auto"), z.null()]),
          checkIn: IsoDate,
          checkOut: IsoDate,
          adults: z.number().int().min(1).max(20).optional(),
          children: z.number().int().min(0).max(20).optional(),
          nightlyRates: z.array(Paisa.min(0)).optional(),
        }),
      )
      .min(1)
      .max(20),
    promoCode: z.string().trim().max(32).nullish(),
    depositDue: Paisa.min(0).optional(),
    deposit: z
      .object({
        amount: Paisa.min(1),
        method: Method.exclude(["online"]),
        reference: z.string().max(100).nullish(),
      })
      .nullish(),
  })
  .openapi("CreateBooking");

const CreatedBooking = z
  .object({ id: z.uuid(), code: z.string(), version: z.number(), total: Paisa })
  .openapi("CreatedBooking");

const StayPrice = z.object({ nightlyRates: z.array(Paisa), total: Paisa });
const MoveBody = z
  .object({
    roomId: z.uuid().nullable(),
    checkIn: IsoDate,
    checkOut: IsoDate.optional(),
    pricing: z.enum(["keep", "reprice"]).optional(),
    expectedVersion: z.number().int(),
  })
  .openapi("MoveBookingRoom");
const MoveResultSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("unchanged") }),
    z.object({
      kind: z.literal("needs_pricing_decision"),
      fromRoomTypeId: z.uuid(),
      toRoomTypeId: z.uuid(),
      keep: StayPrice,
      reprice: StayPrice,
    }),
    z.object({
      kind: z.literal("ok"),
      version: z.number(),
      previousTotal: Paisa,
      total: Paisa,
      changed: z.object({ room: z.boolean(), dates: z.boolean(), roomType: z.boolean() }),
      line: z.object({
        id: z.string(),
        roomId: z.uuid().nullable(),
        roomTypeId: z.uuid(),
        checkIn: IsoDate,
        checkOut: IsoDate,
        nightlyRates: z.array(Paisa),
        priceMode: z.enum(["quoted", "deal"]),
      }),
    }),
  ])
  .openapi("MoveResult");

const DetailSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    status: Status,
    source: Source,
    version: z.number(),
    checkIn: IsoDate,
    checkOut: IsoDate,
    adults: z.number(),
    children: z.number(),
    notes: z.string().nullable(),
    createdAt: z.string(),
    checkedInAt: z.string().nullable(),
    checkedOutAt: z.string().nullable(),
    today: IsoDate,
    guest: z.object({
      id: z.uuid(),
      fullName: z.string(),
      phone: z.string().nullable(),
      email: z.string().nullable(),
      nationality: z.string().nullable(),
      isVip: z.boolean(),
      preferences: z.record(z.string(), z.unknown()),
    }),
    rooms: z.array(
      z.object({
        lineId: z.uuid(),
        roomTypeId: z.uuid(),
        roomTypeName: z.string(),
        roomId: z.uuid().nullable(),
        roomNumber: z.string().nullable(),
        checkIn: IsoDate,
        checkOut: IsoDate,
        nights: z.number(),
        nightlyRates: z.array(Paisa),
        priceMode: z.enum(["quoted", "deal"]),
        adults: z.number(),
        children: z.number(),
      }),
    ),
    totals: z.object({
      roomTotal: Paisa,
      discount: Paisa,
      total: Paisa,
      paid: Paisa,
      balance: Paisa,
      paymentState: z.enum(["unpaid", "deposit_paid", "partly_paid", "paid", "overpaid"]),
    }),
    depositDue: Paisa,
    payments: z.array(
      z.object({
        id: z.uuid(),
        method: Method,
        amount: Paisa,
        reference: z.string().nullable(),
        isDeposit: z.boolean(),
        receivedAt: z.string(),
      }),
    ),
    documents: z.array(
      z.object({
        id: z.uuid(),
        kind: z.string(),
        numberLast4: z.string().nullable(),
        contentType: z.string(),
        createdAt: z.string(),
      }),
    ),
    timeline: z.array(
      z.object({
        id: z.number(),
        action: z.string(),
        actorUserId: z.string().nullable(),
        actorName: z.string().nullable(),
        before: z.unknown(),
        after: z.unknown(),
        createdAt: z.string(),
      }),
    ),
  })
  .openapi("BookingDetail");

const QuoteSchema = z
  .object({
    today: IsoDate,
    nights: z.number(),
    nightlyRates: z.array(Paisa),
    subtotal: Paisa,
    free: z.number(),
    closedNights: z.array(IsoDate),
    minStay: z.number(),
    soldOutNights: z.array(IsoDate),
    rooms: z.array(
      z.object({
        roomId: z.uuid(),
        number: z.string(),
        score: z.number(),
        reasons: z.array(z.string()),
      }),
    ),
  })
  .openapi("StayQuote");

/* ---------- errors ---------- */

export const STATUS_FOR: Record<BookingError["code"], 403 | 404 | 409 | 422> = {
  room_unavailable: 409,
  no_availability: 409,
  dates_closed: 409,
  min_stay: 422,
  stale_version: 409,
  invalid_request: 422,
  promo_invalid: 422,
  not_found: 404,
  transition_refused: 422,
  room_not_ready: 409,
  balance_due: 409,
  refund_due: 409,
  cashbox_closed: 409,
  insufficient_cash: 409,
  not_refundable: 422,
  already_reversed: 409,
  folio_closed: 409,
  forbidden: 403,
};

/** Runs a repository call and turns a BookingError into the matching API error. */
export const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof BookingError)
      throw new ApiError(STATUS_FOR[err.code], err.code, err.message, err.details);
    throw err;
  }
};

/* ---------- router ---------- */

export const bookings = new OpenAPIHono<AppEnv>();
const bookingGuard = moduleGuard({
  read: "bookings:read",
  write: "bookings:write",
  feature: "bookings",
});
for (const path of [
  "/properties/:propertyId/board",
  // "/bookings/*" also matches "/bookings"; listing both would run the chain twice.
  "/properties/:propertyId/bookings/*",
  "/properties/:propertyId/booking-rooms/*",
  "/properties/:propertyId/assign",
  "/properties/:propertyId/quote",
]) {
  bookings.use(path, ...bookingGuard);
}
bookings.use(
  "/properties/:propertyId/guests",
  ...moduleGuard({ read: "guests:read", write: "guests:write", feature: "guests" }),
);

bookings.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/board",
    tags: ["Bookings"],
    summary: "Calendar and room board: room types, rooms, prices, free rooms and booking chips",
    request: {
      params: PropertyParams,
      query: z.object({
        from: IsoDate.optional(),
        days: z.enum(["7", "14", "30"]).default("14"),
      }),
    },
    responses: { 200: ok(BoardSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { from, days } = c.req.valid("query");
    const board = await c.var.tx(async (tx) => {
      const start = from ?? (await propertyToday(tx, propertyId));
      return getBoard(tx, propertyId, start, Number(days));
    });
    return c.json(board, 200);
  },
);

bookings.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/bookings",
    tags: ["Bookings"],
    summary: "Bookings table: search by code, guest or phone; filter by status, source and dates",
    request: {
      params: PropertyParams,
      query: z.object({
        q: z.string().max(100).optional(),
        status: z.string().optional().openapi({ description: "Comma-separated statuses" }),
        source: z.string().optional().openapi({ description: "Comma-separated sources" }),
        from: IsoDate.optional(),
        to: IsoDate.optional(),
        page: z.coerce.number().int().min(1).optional(),
        pageSize: z.coerce.number().int().min(1).max(100).optional(),
      }),
    },
    responses: { 200: ok(BookingListSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    const split = <T extends string>(value: string | undefined, allowed: readonly T[]) =>
      value
        ?.split(",")
        .map((v) => v.trim())
        .filter((v): v is T => (allowed as readonly string[]).includes(v));
    const list = await c.var.tx((tx) =>
      listBookings(tx, propertyId, {
        ...query,
        status: split(query.status, BOOKING_STATUSES),
        source: split(query.source, BOOKING_SOURCES),
      }),
    );
    return c.json(list, 200);
  },
);

bookings.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/bookings",
    tags: ["Bookings"],
    summary: "Create a booking or walk-in",
    description:
      "Locks inventory per room type, so when two people book the last room at once one gets 409 room_unavailable or no_availability.",
    request: { params: PropertyParams, ...body(CreateBooking) },
    responses: { 201: ok(CreatedBooking, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const tenant = c.var.tenant;
    const created = await run(() =>
      c.var.tx((tx) =>
        createBooking(
          tx,
          { ...input, propertyId },
          { tenantId: tenant.tenantId, userId: tenant.userId },
        ),
      ),
    );
    c.set("audit", {
      action: input.source === "walk_in" ? "booking.walk_in" : "booking.create",
      entity: "booking",
      entityId: created.id,
      after: { code: created.code, total: created.total, rooms: input.rooms, source: input.source },
    });
    return c.json(created, 201);
  },
);

bookings.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/bookings/{bookingId}",
    tags: ["Bookings"],
    summary: "Booking detail with totals, payments, documents and the change timeline",
    request: { params: BookingParams },
    responses: { 200: ok(DetailSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const detail = await c.var.tx((tx) => getBookingDetail(tx, propertyId, bookingId));
    if (!detail) throw new ApiError(404, "not_found", "Booking not found.");
    return c.json(detail, 200);
  },
);

bookings.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/booking-rooms/{lineId}/move",
    tags: ["Bookings"],
    summary: "Move a booked room to another room and/or dates (calendar drag)",
    description:
      "200 with kind ok, unchanged or needs_pricing_decision (send again with pricing keep or reprice). 409 move_refused with the reason, or stale_version.",
    request: { params: LineParams, ...body(MoveBody) },
    responses: { 200: ok(MoveResultSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, lineId } = c.req.valid("param");
    const input = c.req.valid("json");
    const tenant = c.var.tenant;
    const result = await run(() =>
      c.var.tx((tx) =>
        moveBookingLine(
          tx,
          { ...input, propertyId, lineId },
          { tenantId: tenant.tenantId, userId: tenant.userId },
        ),
      ),
    );
    if (result.kind === "refused") {
      throw new ApiError(409, "move_refused", result.message, {
        reason: result.reason,
        conflictLineId: result.conflictLineId,
        nights: result.nights,
      });
    }
    if (result.kind !== "ok") return c.json(result, 200);
    c.set("audit", {
      action: "booking.move",
      entity: "booking",
      entityId: result.line.bookingId,
      before: result.before,
      after: result.after,
    });
    const { before: _before, after: _after, ...rest } = result;
    return c.json(rest, 200);
  },
);

bookings.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/bookings/{bookingId}/status",
    tags: ["Bookings"],
    summary: "Confirm, cancel or mark a no-show (check-in and check-out have their own routes)",
    request: {
      params: BookingParams,
      ...body(
        z
          .object({ status: Status, expectedVersion: z.number().int() })
          .openapi("ChangeBookingStatus"),
      ),
    },
    responses: { 200: ok(z.object({ version: z.number(), status: Status })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const input = c.req.valid("json");
    const tenant = c.var.tenant;
    if (input.status === "checked_in" || input.status === "checked_out") {
      const route = input.status === "checked_in" ? "check-in" : "check-out";
      throw new ApiError(
        422,
        "use_front_desk",
        `Use POST /properties/{propertyId}/bookings/{bookingId}/${route}: it posts the folio, ID and fees.`,
      );
    }
    const result = await run(() =>
      c.var.tx((tx) =>
        changeBookingStatus(
          tx,
          { ...input, propertyId, bookingId },
          { tenantId: tenant.tenantId, userId: tenant.userId },
        ),
      ),
    );
    c.set("audit", {
      action: `booking.${input.status}`,
      entity: "booking",
      entityId: bookingId,
      before: result.before,
      after: result.after,
    });
    return c.json({ version: result.version, status: input.status }, 200);
  },
);

bookings.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/bookings/{bookingId}/payments",
    tags: ["Bookings"],
    summary:
      "Record a deposit or payment on the folio (refunds: POST /payments/{paymentId}/refund)",
    request: {
      params: BookingParams,
      ...body(
        z
          .object({
            amount: Paisa.refine((v) => v > 0, "Enter an amount. Refund from the payment instead."),
            method: Method.exclude(["online"]),
            reference: z.string().max(100).nullish(),
            isDeposit: z.boolean().optional(),
          })
          .openapi("RecordPayment"),
      ),
    },
    responses: { 201: ok(z.object({ id: z.uuid(), amount: Paisa }), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, bookingId } = c.req.valid("param");
    const input = c.req.valid("json");
    const tenant = c.var.tenant;
    const payment = await run(() =>
      c.var.tx((tx) =>
        recordFolioPayment(
          tx,
          { ...input, propertyId, bookingId },
          { tenantId: tenant.tenantId, userId: tenant.userId },
        ),
      ),
    );
    c.set("audit", {
      action: "booking.payment",
      entity: "booking",
      entityId: bookingId,
      after: { amount: input.amount, method: input.method, reference: input.reference ?? null },
    });
    return c.json({ id: payment.id, amount: Number(payment.amountPaisa) }, 201);
  },
);

bookings.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/assign",
    tags: ["Bookings"],
    summary: "Auto-assign one No room line, or every one in a date range",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({ lineId: z.uuid().optional(), from: IsoDate.optional(), to: IsoDate.optional() })
          .openapi("AutoAssign"),
      ),
    },
    responses: {
      200: ok(
        z.object({
          assigned: z.array(z.object({ lineId: z.uuid(), roomId: z.uuid() })),
          unassigned: z.array(z.uuid()),
        }),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const tenant = c.var.tenant;
    const plan = await run(() =>
      c.var.tx((tx) =>
        autoAssign(
          tx,
          { ...input, propertyId },
          { tenantId: tenant.tenantId, userId: tenant.userId },
        ),
      ),
    );
    c.set("audit", { action: "booking.auto_assign", entity: "booking_rooms", after: plan });
    return c.json(plan, 200);
  },
);

bookings.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/quote",
    tags: ["Bookings"],
    summary: "Price, free rooms and suggested rooms for a stay (booking drawers)",
    request: {
      params: PropertyParams,
      query: z.object({
        roomTypeId: z.uuid(),
        checkIn: IsoDate,
        checkOut: IsoDate,
        guestId: z.uuid().optional(),
      }),
    },
    responses: { 200: ok(QuoteSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const query = c.req.valid("query");
    const quote = await run(() =>
      c.var.tx(async (tx) => {
        const preference = query.guestId
          ? (await tx.query.guests.findFirst({ where: (g, { eq }) => eq(g.id, query.guestId!) }))
              ?.preferences
          : undefined;
        return quoteStay(tx, { ...query, propertyId, preference });
      }),
    );
    return c.json(quote, 200);
  },
);

bookings.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/guests",
    tags: ["Bookings"],
    summary: "Find guests by name, phone or email",
    request: { params: PropertyParams, query: z.object({ q: z.string().trim().min(1).max(100) }) },
    responses: {
      200: ok(
        z.array(
          z.object({
            id: z.uuid(),
            fullName: z.string(),
            phone: z.string().nullable(),
            email: z.string().nullable(),
            isVip: z.boolean(),
          }),
        ),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { q } = c.req.valid("query");
    return c.json(await c.var.tx((tx) => searchGuests(tx, q)), 200);
  },
);

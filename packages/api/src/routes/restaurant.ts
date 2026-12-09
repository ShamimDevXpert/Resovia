import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  KDS_STATUSES,
  ORDER_SOURCES,
  ORDER_STATUSES,
  ORDER_TYPES,
  SETTLE_METHODS,
  STATIONS,
  TABLE_STATUSES,
} from "@resovia/core/restaurant";
import { isIsoDate } from "@resovia/core/rates";
import {
  acceptOrder,
  addOrderItems,
  bumpItem,
  CashboxError,
  createCategory,
  createMenuItem,
  createOrder,
  createOutlet,
  createTable,
  deleteCategory,
  deleteTable,
  getKds,
  getMenu,
  getOrder,
  getPosBoard,
  getRestaurantOverview,
  getRestaurantReport,
  listCashApprovers,
  listOrders,
  listOutlets,
  listTables,
  rejectPendingItems,
  RestaurantError,
  rotateTableQr,
  serveReadyItems,
  setOrderDiscount,
  settleOrder,
  updateCategory,
  updateMenuItem,
  updateOutlet,
  updateTable,
  verifyApprovalPin,
  voidItem,
  voidOrder,
  type PosActor,
} from "@resovia/db";
import type { Context } from "hono";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/* ---------- schemas ---------- */

const IsoDate = z
  .string()
  .refine(isIsoDate, "Use a YYYY-MM-DD date")
  .openapi({ example: "2026-12-09" });
const Paisa = z.number().int().openapi({ description: "Integer paisa (100 = ৳1)" });
const Bps = z.number().int().min(0).max(10_000);
const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
const OutletParams = PropertyParams.extend({ outletId: pathParam("outletId") });
const OrderParams = PropertyParams.extend({ orderId: pathParam("orderId") });
const ItemParams = PropertyParams.extend({ itemId: pathParam("itemId") });
const CategoryParams = PropertyParams.extend({ categoryId: pathParam("categoryId") });
const MenuItemParams = PropertyParams.extend({ menuItemId: pathParam("menuItemId") });
const TableParams = PropertyParams.extend({ tableId: pathParam("tableId") });

const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
/** Large read models are described in docs/modules/restaurant.md. */
const View = (name: string) => z.any().openapi(name);

const Approval = z
  .object({ approverUserId: z.string().min(1).max(100), pin: z.string().regex(/^\d{4,6}$/) })
  .openapi("ManagerApproval");

const ItemRequest = z.object({
  menuItemId: z.uuid(),
  quantity: z.number().int().min(1).max(99),
  modifierIds: z.array(z.uuid()).max(20).optional(),
  note: z.string().trim().max(200).nullish(),
});

const OrderItemSchema = z.object({
  id: z.uuid(),
  menuItemId: z.uuid().nullable(),
  name: z.string(),
  nameBn: z.string().nullable(),
  station: z.enum(STATIONS),
  quantity: z.number().int(),
  unitPricePaisa: Paisa,
  modifiers: z.array(z.object({ id: z.string(), name: z.string(), priceDelta: Paisa })),
  lineTotalPaisa: Paisa,
  note: z.string().nullable(),
  kdsStatus: z.enum(KDS_STATUSES),
  awaitingApproval: z.boolean(),
  sentAt: z.string().nullable(),
  readyAt: z.string().nullable(),
  servedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  version: z.number().int(),
});
const Person = z.object({ id: z.string(), name: z.string() });
const OrderSchema = z
  .object({
    id: z.uuid(),
    code: z.string(),
    outletId: z.uuid(),
    type: z.enum(ORDER_TYPES),
    source: z.enum(ORDER_SOURCES),
    status: z.enum(ORDER_STATUSES),
    state: z.enum(["queued", "preparing", "served", "needs_approval"]).nullable(),
    readyCount: z.number().int(),
    pendingCount: z.number().int(),
    table: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    room: z.object({ id: z.uuid(), number: z.string() }).nullable(),
    bookingId: z.uuid().nullable(),
    guestName: z.string().nullable(),
    covers: z.number().int().nullable(),
    note: z.string().nullable(),
    serviceChargeBps: z.number().int(),
    vatBps: z.number().int(),
    subtotalPaisa: Paisa,
    discountPaisa: Paisa,
    discountBps: z.number().int().nullable(),
    discountReason: z.string().nullable(),
    serviceChargePaisa: Paisa,
    vatPaisa: Paisa,
    totalPaisa: Paisa,
    roundingPaisa: Paisa,
    settleMethod: z.enum(SETTLE_METHODS).nullable(),
    paidPaisa: Paisa.nullable(),
    openedAt: z.string(),
    openedBy: Person.nullable(),
    minutesOpen: z.number().int(),
    settledAt: z.string().nullable(),
    settledBy: Person.nullable(),
    voidReason: z.string().nullable(),
    voidedAt: z.string().nullable(),
    version: z.number().int(),
    items: z.array(OrderItemSchema),
  })
  .openapi("PosOrder");

const OrderResult = z.object({
  id: z.uuid(),
  code: z.string(),
  status: z.enum(ORDER_STATUSES),
  totalPaisa: Paisa,
  version: z.number().int(),
});

const OutletSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    kind: z.enum(["restaurant", "bar", "cafe", "room_service"]),
    isActive: z.boolean(),
    serviceChargeBps: z.number().int().nullable(),
    vatBps: z.number().int().nullable(),
    effective: z.object({ serviceChargeBps: z.number().int(), vatBps: z.number().int() }),
    waiterDiscountLimitBps: z.number().int(),
    qrOrdering: z.boolean(),
    kdsSound: z.boolean(),
    version: z.number().int(),
  })
  .openapi("Outlet");

const OutletInput = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  kind: z.enum(["restaurant", "bar", "cafe", "room_service"]).optional(),
  isActive: z.boolean().optional(),
  serviceChargeBps: Bps.nullable().optional(),
  vatBps: Bps.nullable().optional(),
  waiterDiscountLimitBps: Bps.optional(),
  qrOrdering: z.boolean().optional(),
  kdsSound: z.boolean().optional(),
});

const ModifierInput = z.object({
  name: z.string().trim().min(1).max(60),
  nameBn: z.string().trim().max(60).nullish(),
  priceDeltaPaisa: z.number().int().min(-10_000_000).max(10_000_000),
});
const MenuItemInput = z.object({
  categoryId: z.uuid().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  nameBn: z.string().trim().max(80).nullish(),
  description: z.string().trim().max(300).nullish(),
  pricePaisa: z.number().int().min(0).max(100_000_000).optional(),
  station: z.enum(STATIONS).optional(),
  isAvailable: z.boolean().optional(),
  isActive: z.boolean().optional(),
  sort: z.number().int().min(0).max(10_000).optional(),
  modifiers: z.array(ModifierInput).max(20).optional(),
  expectedVersion: z.number().int().min(1).optional(),
});
const TableInput = z.object({
  name: z.string().trim().min(1).max(20).optional(),
  seats: z.number().int().min(1).max(50).optional(),
  area: z.string().trim().max(40).nullish(),
  status: z.enum(TABLE_STATUSES).optional(),
  sort: z.number().int().min(0).max(10_000).optional(),
  expectedVersion: z.number().int().min(1).optional(),
});
const TableSchema = z
  .object({
    id: z.uuid(),
    outletId: z.uuid(),
    name: z.string(),
    seats: z.number().int(),
    area: z.string().nullable(),
    qrToken: z.string(),
    status: z.enum(TABLE_STATUSES),
    sort: z.number().int(),
    version: z.number().int(),
  })
  .openapi("RestaurantTable");

/* ---------- errors ---------- */

const STATUS_FOR: Record<RestaurantError["code"], 403 | 404 | 409 | 422> = {
  not_found: 404,
  invalid_request: 422,
  stale_version: 409,
  transition_refused: 409,
  approval_required: 403,
  table_busy: 409,
  table_closed: 409,
  not_in_house: 422,
  folio_closed: 409,
  item_unavailable: 409,
  awaiting_approval: 409,
  nothing_to_settle: 422,
  qr_disabled: 403,
  too_many_pending: 409,
  in_use: 409,
};

const CASH_STATUS: Partial<Record<CashboxError["code"], 403 | 404 | 409 | 422 | 423>> = {
  cashbox_not_open: 409,
  session_closed: 409,
  invalid_request: 422,
  not_found: 404,
  pin_invalid: 403,
  pin_locked: 423,
  not_approver: 403,
};

export const restaurantApiError = (err: unknown) => {
  if (err instanceof RestaurantError)
    return new ApiError(STATUS_FOR[err.code], err.code, err.message, err.details);
  if (err instanceof CashboxError)
    return new ApiError(CASH_STATUS[err.code] ?? 409, err.code, err.message, err.details);
  return null;
};

const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    throw restaurantApiError(err) ?? err;
  }
};

/* ---------- router ---------- */

export const restaurant = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/restaurant";
const guard = (write: Parameters<typeof moduleGuard>[0]["write"]) =>
  moduleGuard({ read: "restaurant:read", write, feature: "restaurant" });

// One guard per path: GET needs restaurant:read, other methods the named permission.
const GUARDS: [Parameters<typeof guard>[0], string[]][] = [
  [
    "restaurant:write",
    [
      `${P}/approvers`,
      `${P}/outlets/:outletId/pos`,
      `${P}/outlets/:outletId/kds`,
      `${P}/outlets/:outletId/overview`,
      `${P}/outlets/:outletId/reports`,
      `${P}/outlets/:outletId/menu`,
      `${P}/outlets/:outletId/orders`,
      `${P}/orders/:orderId`,
      `${P}/orders/:orderId/items`,
      `${P}/orders/:orderId/accept`,
      `${P}/orders/:orderId/reject`,
      `${P}/orders/:orderId/discount`,
      `${P}/orders/:orderId/void`,
      `${P}/items/:itemId/void`,
    ],
  ],
  ["restaurant:settle", [`${P}/orders/:orderId/settle`]],
  // Kitchen staff and waiters both move items; the handler checks for either.
  ["restaurant:read", [`${P}/items/:itemId/bump`, `${P}/orders/:orderId/serve`]],
  [
    "restaurant:manage",
    [
      `${P}/outlets`,
      `${P}/outlets/:outletId`,
      `${P}/outlets/:outletId/categories`,
      `${P}/outlets/:outletId/tables`,
      `${P}/categories/:categoryId`,
      `${P}/menu-items`,
      `${P}/menu-items/:menuItemId`,
      `${P}/tables/:tableId`,
      `${P}/tables/:tableId/rotate-qr`,
    ],
  ],
];
for (const [write, paths] of GUARDS) {
  for (const path of paths) restaurant.use(path, ...guard(write));
}

const can = (c: Context<AppEnv>, permission: string) => {
  const perms = c.get("tenant").permissions as readonly string[];
  return perms.includes("*") || perms.includes(permission);
};

const actorOf = (c: Context<AppEnv>): PosActor & { userId: string } => {
  const t = c.get("tenant");
  return { tenantId: t.tenantId, userId: t.userId, canApprove: can(c, "restaurant:approve") };
};

/** Checks a manager's PIN in its own transaction (wrong PINs count towards the lockout). */
const approvedBy = async (
  c: Context<AppEnv>,
  propertyId: string,
  approval: z.infer<typeof Approval> | null | undefined,
) => {
  if (!approval) return null;
  const refused = await c.var.tx((tx) =>
    verifyApprovalPin(tx, {
      propertyId,
      approverUserId: approval.approverUserId,
      pin: approval.pin,
      permission: "restaurant:approve",
    }),
  );
  if (refused) throw restaurantApiError(refused)!;
  return approval.approverUserId;
};

const result = (o: {
  id: string;
  code: string;
  status: (typeof ORDER_STATUSES)[number];
  totalPaisa: number;
  version: number;
}) => ({ id: o.id, code: o.code, status: o.status, totalPaisa: o.totalPaisa, version: o.version });

const hasRooms = (c: Context<AppEnv>) => c.get("tenant").features.has("bookings");

/* ----- outlets ----- */

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/outlets",
    tags: ["Restaurant"],
    summary: "The property's outlets (a first one is created for a property that has none)",
    request: { params: PropertyParams },
    responses: { 200: ok(z.array(OutletSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const actor = actorOf(c);
    return c.json(await run(() => c.var.tx((tx) => listOutlets(tx, propertyId, actor))), 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/outlets",
    tags: ["Restaurant"],
    summary: "Add an outlet (restaurant, bar, café) with its own cash drawer",
    request: {
      params: PropertyParams,
      ...body(OutletInput.extend({ name: z.string().trim().min(1).max(60) }).openapi("NewOutlet")),
    },
    responses: { 201: ok(z.object({ id: z.uuid() }), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await run(() => c.var.tx((tx) => createOutlet(tx, actorOf(c), propertyId, input)));
    c.set("audit", {
      action: "restaurant.outlet_create",
      entity: "outlet",
      entityId: row.id,
      after: row,
    });
    return c.json({ id: row.id }, 201);
  },
);

restaurant.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}",
    tags: ["Restaurant"],
    summary: "Outlet settings: name, tax overrides, waiter discount limit, QR ordering, KDS sound",
    request: {
      params: OutletParams,
      ...body(
        OutletInput.extend({ expectedVersion: z.number().int().min(1).optional() }).openapi(
          "OutletSettings",
        ),
      ),
    },
    responses: {
      200: ok(z.object({ id: z.uuid(), version: z.number().int() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() => c.var.tx((tx) => updateOutlet(tx, propertyId, outletId, input)));
    c.set("audit", {
      action: "restaurant.outlet_update",
      entity: "outlet",
      entityId: outletId,
      before: res.before,
      after: res.after,
    });
    return c.json({ id: res.after.id, version: res.after.version }, 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/approvers",
    tags: ["Restaurant"],
    summary: "Managers who can approve voids and big discounts, and whether they have a PIN",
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
    return c.json(
      await c.var.tx((tx) => listCashApprovers(tx, propertyId, "restaurant:approve")),
      200,
    );
  },
);

/* ----- read models ----- */

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/pos",
    tags: ["Restaurant"],
    summary: "POS screen: tables with state, live orders, the orderable menu and in-house rooms",
    request: { params: OutletParams },
    responses: { 200: ok(View("PosBoard")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const board = await run(() =>
      c.var.tx((tx) => getPosBoard(tx, { propertyId, outletId, hasRooms: hasRooms(c) })),
    );
    return c.json(board, 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/kds",
    tags: ["Restaurant"],
    summary: "Kitchen display: Queued, Preparing and Ready tickets, optionally for one station",
    request: {
      params: OutletParams,
      query: z.object({ station: z.enum([...STATIONS, "all"]).optional() }),
    },
    responses: { 200: ok(View("KitchenDisplay")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const { station } = c.req.valid("query");
    const kds = await run(() =>
      c.var.tx((tx) => getKds(tx, { propertyId, outletId, station: station ?? "all" })),
    );
    return c.json(kds, 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/overview",
    tags: ["Restaurant"],
    summary: "Overview: today's sales and what is happening on the floor",
    request: { params: OutletParams },
    responses: { 200: ok(View("RestaurantOverview")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    return c.json(
      await run(() => c.var.tx((tx) => getRestaurantOverview(tx, { propertyId, outletId }))),
      200,
    );
  },
);

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/reports",
    tags: ["Restaurant"],
    summary: "Sales between two business dates: by type, payment method, day, top items, voids",
    request: { params: OutletParams, query: z.object({ from: IsoDate, to: IsoDate }) },
    responses: { 200: ok(View("RestaurantReport")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const { from, to } = c.req.valid("query");
    if (from > to) throw new ApiError(422, "invalid_request", "From must be on or before to.");
    return c.json(
      await run(() =>
        c.var.tx((tx) => getRestaurantReport(tx, { propertyId, outletId, from, to })),
      ),
      200,
    );
  },
);

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/menu",
    tags: ["Restaurant"],
    summary: "The outlet's menu by category; all=true includes hidden and archived items",
    request: {
      params: OutletParams,
      query: z.object({ all: z.enum(["true", "false"]).optional() }),
    },
    responses: { 200: ok(View("Menu")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const { all } = c.req.valid("query");
    return c.json(
      await run(() => c.var.tx((tx) => getMenu(tx, propertyId, outletId, { all: all === "true" }))),
      200,
    );
  },
);

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/orders",
    tags: ["Restaurant"],
    summary: "Orders, newest first, by status, type, business date or search",
    request: {
      params: OutletParams,
      query: z.object({
        status: z.enum([...ORDER_STATUSES, "live"]).optional(),
        type: z.enum(ORDER_TYPES).optional(),
        date: IsoDate.optional(),
        q: z.string().max(60).optional(),
        page: z.coerce.number().int().min(1).optional(),
        pageSize: z.coerce.number().int().min(1).max(100).optional(),
      }),
    },
    responses: {
      200: ok(
        z.object({
          page: z.number(),
          pageSize: z.number(),
          total: z.number(),
          items: z.array(OrderSchema),
        }),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const query = c.req.valid("query");
    return c.json(
      await run(() => c.var.tx((tx) => listOrders(tx, { propertyId, outletId, ...query }))),
      200,
    );
  },
);

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/orders/{orderId}",
    tags: ["Restaurant"],
    summary: "One order with its items",
    request: { params: OrderParams },
    responses: { 200: ok(OrderSchema), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, orderId } = c.req.valid("param");
    const order = await c.var.tx((tx) => getOrder(tx, propertyId, orderId));
    if (!order) throw new ApiError(404, "not_found", "Order not found.");
    return c.json(order, 200);
  },
);

/* ----- orders ----- */

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/orders",
    tags: ["Restaurant"],
    summary: "Open an order and send its items to the kitchen",
    request: {
      params: OutletParams,
      ...body(
        z
          .object({
            type: z.enum(ORDER_TYPES),
            tableId: z.uuid().nullish(),
            bookingId: z.uuid().nullish(),
            roomId: z.uuid().nullish(),
            guestName: z.string().trim().max(80).nullish(),
            covers: z.number().int().min(1).max(99).nullish(),
            note: z.string().trim().max(300).nullish(),
            items: z.array(ItemRequest).min(1).max(50),
          })
          .openapi("NewPosOrder"),
      ),
    },
    responses: { 201: ok(OrderResult, "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const input = c.req.valid("json");
    if (input.type === "room_service" && !hasRooms(c))
      throw new ApiError(422, "room_service_unavailable", "Room service needs the hotel modules.");
    const order = await run(() =>
      c.var.tx((tx) => createOrder(tx, actorOf(c), { propertyId, outletId, ...input })),
    );
    c.set("audit", {
      action: "restaurant.order_create",
      entity: "pos_order",
      entityId: order.id,
      after: order,
    });
    return c.json(result(order), 201);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/orders/{orderId}/items",
    tags: ["Restaurant"],
    summary: "Add items to an open order (they go straight to the kitchen)",
    request: {
      params: OrderParams,
      ...body(z.object({ items: z.array(ItemRequest).min(1).max(50) }).openapi("AddPosItems")),
    },
    responses: { 200: ok(OrderResult), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, orderId } = c.req.valid("param");
    const { items } = c.req.valid("json");
    const order = await run(() =>
      c.var.tx((tx) => addOrderItems(tx, actorOf(c), { propertyId, orderId, items })),
    );
    c.set("audit", {
      action: "restaurant.order_add_items",
      entity: "pos_order",
      entityId: orderId,
      after: { items },
    });
    return c.json(result(order), 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/orders/{orderId}/accept",
    tags: ["Restaurant"],
    summary: "Accept what a guest ordered by QR: the items go to the kitchen",
    request: { params: OrderParams },
    responses: { 200: ok(OrderResult), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, orderId } = c.req.valid("param");
    const res = await run(() =>
      c.var.tx((tx) => acceptOrder(tx, actorOf(c), { propertyId, orderId })),
    );
    c.set("audit", {
      action: "restaurant.qr_accept",
      entity: "pos_order",
      entityId: orderId,
      after: { accepted: res.accepted },
    });
    return c.json(result(res.order), 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/orders/{orderId}/reject",
    tags: ["Restaurant"],
    summary: "Turn down what a guest ordered by QR",
    request: {
      params: OrderParams,
      ...body(z.object({ reason: z.string().trim().max(200).nullish() }).openapi("RejectQrItems")),
    },
    responses: { 200: ok(OrderResult), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, orderId } = c.req.valid("param");
    const { reason } = c.req.valid("json");
    const order = await run(() =>
      c.var.tx((tx) => rejectPendingItems(tx, actorOf(c), { propertyId, orderId, reason })),
    );
    c.set("audit", {
      action: "restaurant.qr_reject",
      entity: "pos_order",
      entityId: orderId,
      after: { reason },
    });
    return c.json(result(order), 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/orders/{orderId}/serve",
    tags: ["Restaurant"],
    summary: "Mark every item waiting at the pass as served",
    request: { params: OrderParams },
    responses: { 200: ok(OrderResult.extend({ served: z.number().int() })), ...errorResponses },
  }),
  async (c) => {
    if (!can(c, "restaurant:write") && !can(c, "kitchen:write"))
      throw new ApiError(403, "forbidden_permission", "Your role cannot do this.");
    const { propertyId, orderId } = c.req.valid("param");
    const res = await run(() =>
      c.var.tx((tx) => serveReadyItems(tx, actorOf(c), { propertyId, orderId })),
    );
    c.set("audit", {
      action: "restaurant.order_serve",
      entity: "pos_order",
      entityId: orderId,
      after: { served: res.served },
    });
    return c.json({ ...result(res.order), served: res.served }, 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/items/{itemId}/bump",
    tags: ["Restaurant"],
    summary: "Move one item on the kitchen display: queued → preparing → ready → served (or back)",
    request: {
      params: ItemParams,
      ...body(
        z
          .object({
            direction: z.enum(["next", "back"]).optional(),
            expectedVersion: z.number().int().min(1).optional(),
          })
          .openapi("BumpPosItem"),
      ),
    },
    responses: {
      200: ok(
        z.object({ id: z.uuid(), kdsStatus: z.enum(KDS_STATUSES), version: z.number().int() }),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    if (!can(c, "restaurant:write") && !can(c, "kitchen:write"))
      throw new ApiError(403, "forbidden_permission", "Your role cannot do this.");
    const { propertyId, itemId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => bumpItem(tx, actorOf(c), { propertyId, itemId, ...input })),
    );
    c.set("audit", {
      action: "restaurant.item_bump",
      entity: "pos_order_item",
      entityId: itemId,
      before: { kdsStatus: res.before.kdsStatus },
      after: { kdsStatus: res.after.kdsStatus },
    });
    return c.json(
      { id: res.after.id, kdsStatus: res.after.kdsStatus, version: res.after.version },
      200,
    );
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/items/{itemId}/void",
    tags: ["Restaurant"],
    summary: "Void one item; anything the kitchen has seen needs a manager (role or PIN)",
    request: {
      params: ItemParams,
      ...body(
        z
          .object({ reason: z.string().trim().min(1).max(200), approval: Approval.nullish() })
          .openapi("VoidPosItem"),
      ),
    },
    responses: { 200: ok(OrderResult), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, itemId } = c.req.valid("param");
    const { reason, approval } = c.req.valid("json");
    const approver = await approvedBy(c, propertyId, approval);
    const res = await run(() =>
      c.var.tx((tx) =>
        voidItem(tx, actorOf(c), { propertyId, itemId, reason, approvedBy: approver }),
      ),
    );
    c.set("audit", {
      action: "restaurant.item_void",
      entity: "pos_order_item",
      entityId: itemId,
      before: { kdsStatus: res.before.kdsStatus },
      after: { kdsStatus: "void", reason, approvedBy: res.after.voidApprovedBy },
    });
    return c.json(result(res.order), 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/orders/{orderId}/discount",
    tags: ["Restaurant"],
    summary: "Set or clear the order discount; above the waiter limit needs a manager",
    request: {
      params: OrderParams,
      ...body(
        z
          .object({
            discount: z
              .discriminatedUnion("kind", [
                z.object({ kind: z.literal("percent"), bps: Bps }),
                z.object({ kind: z.literal("amount"), paisa: z.number().int().min(0) }),
              ])
              .nullable(),
            reason: z.string().trim().max(200).nullish(),
            approval: Approval.nullish(),
          })
          .openapi("PosDiscount"),
      ),
    },
    responses: { 200: ok(OrderResult), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, orderId } = c.req.valid("param");
    const { discount, reason, approval } = c.req.valid("json");
    const approver = await approvedBy(c, propertyId, approval);
    const res = await run(() =>
      c.var.tx((tx) =>
        setOrderDiscount(tx, actorOf(c), {
          propertyId,
          orderId,
          discount,
          reason,
          approvedBy: approver,
        }),
      ),
    );
    c.set("audit", {
      action: "restaurant.order_discount",
      entity: "pos_order",
      entityId: orderId,
      before: { discountPaisa: res.before.discountPaisa },
      after: {
        discountPaisa: res.after.discountPaisa,
        reason: res.after.discountReason,
        approvedBy: res.after.discountApprovedBy,
      },
    });
    return c.json(result(res.after), 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/orders/{orderId}/void",
    tags: ["Restaurant"],
    summary: "Void a whole order; once the kitchen has it, a manager must approve",
    request: {
      params: OrderParams,
      ...body(
        z
          .object({ reason: z.string().trim().min(1).max(200), approval: Approval.nullish() })
          .openapi("VoidPosOrder"),
      ),
    },
    responses: { 200: ok(OrderResult), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, orderId } = c.req.valid("param");
    const { reason, approval } = c.req.valid("json");
    const approver = await approvedBy(c, propertyId, approval);
    const res = await run(() =>
      c.var.tx((tx) =>
        voidOrder(tx, actorOf(c), { propertyId, orderId, reason, approvedBy: approver }),
      ),
    );
    c.set("audit", {
      action: "restaurant.order_void",
      entity: "pos_order",
      entityId: orderId,
      before: { status: res.before.status, totalPaisa: res.before.totalPaisa },
      after: { status: "void", reason, approvedBy: res.after.voidApprovedBy },
    });
    return c.json(result(res.after), 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/orders/{orderId}/settle",
    tags: ["Restaurant"],
    summary:
      "Settle an order: cash into the outlet's cashbox, card or mobile money, or room service to the guest's folio",
    request: {
      params: OrderParams,
      ...body(
        z
          .object({
            method: z.enum(SETTLE_METHODS),
            expectedVersion: z.number().int().min(1).optional(),
          })
          .openapi("SettlePosOrder"),
      ),
    },
    responses: {
      200: ok(
        OrderResult.extend({
          paidPaisa: Paisa,
          roundingPaisa: Paisa,
          settleMethod: z.enum(SETTLE_METHODS),
        }),
      ),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, orderId } = c.req.valid("param");
    const input = c.req.valid("json");
    const order = await run(() =>
      c.var.tx((tx) => settleOrder(tx, actorOf(c), { propertyId, orderId, ...input })),
    );
    c.set("audit", {
      action: "restaurant.order_settle",
      entity: "pos_order",
      entityId: orderId,
      after: {
        method: order.settleMethod,
        paidPaisa: order.paidPaisa,
        cashboxEntryId: order.cashboxEntryId,
        folioLineId: order.folioLineId,
      },
    });
    return c.json(
      {
        ...result(order),
        paidPaisa: order.paidPaisa ?? 0,
        roundingPaisa: order.roundingPaisa,
        settleMethod: order.settleMethod!,
      },
      200,
    );
  },
);

/* ----- menu ----- */

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/categories",
    tags: ["Restaurant"],
    summary: "Add a menu category",
    request: {
      params: OutletParams,
      ...body(
        z
          .object({
            name: z.string().trim().min(1).max(60),
            nameBn: z.string().trim().max(60).nullish(),
            sort: z.number().int().min(0).max(10_000).optional(),
          })
          .openapi("NewMenuCategory"),
      ),
    },
    responses: { 201: ok(z.object({ id: z.uuid() }), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await run(() =>
      c.var.tx((tx) => createCategory(tx, actorOf(c), { propertyId, outletId, ...input })),
    );
    c.set("audit", {
      action: "restaurant.category_create",
      entity: "menu_category",
      entityId: row.id,
      after: row,
    });
    return c.json({ id: row.id }, 201);
  },
);

restaurant.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/restaurant/categories/{categoryId}",
    tags: ["Restaurant"],
    summary: "Rename, reorder, hide or show a category",
    request: {
      params: CategoryParams,
      ...body(
        z
          .object({
            name: z.string().trim().min(1).max(60).optional(),
            nameBn: z.string().trim().max(60).nullish(),
            sort: z.number().int().min(0).max(10_000).optional(),
            isActive: z.boolean().optional(),
          })
          .openapi("MenuCategoryPatch"),
      ),
    },
    responses: { 200: ok(z.object({ id: z.uuid() })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, categoryId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => updateCategory(tx, { propertyId, categoryId, ...input })),
    );
    c.set("audit", {
      action: "restaurant.category_update",
      entity: "menu_category",
      entityId: categoryId,
      before: res.before,
      after: res.after,
    });
    return c.json({ id: categoryId }, 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/restaurant/categories/{categoryId}",
    tags: ["Restaurant"],
    summary: "Delete an empty category",
    request: { params: CategoryParams },
    responses: { 200: ok(z.object({ id: z.uuid() })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, categoryId } = c.req.valid("param");
    const before = await run(() =>
      c.var.tx((tx) => deleteCategory(tx, { propertyId, categoryId })),
    );
    c.set("audit", {
      action: "restaurant.category_delete",
      entity: "menu_category",
      entityId: categoryId,
      before,
    });
    return c.json({ id: categoryId }, 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/menu-items",
    tags: ["Restaurant"],
    summary: "Add a menu item (with add-ons) to a category",
    request: {
      params: PropertyParams,
      ...body(
        MenuItemInput.extend({
          categoryId: z.uuid(),
          name: z.string().trim().min(1).max(80),
          pricePaisa: z.number().int().min(0).max(100_000_000),
        }).openapi("NewMenuItem"),
      ),
    },
    responses: { 201: ok(z.object({ id: z.uuid() }), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await run(() =>
      c.var.tx((tx) => createMenuItem(tx, actorOf(c), { propertyId, ...input })),
    );
    c.set("audit", {
      action: "restaurant.menu_item_create",
      entity: "menu_item",
      entityId: row.id,
      after: input,
    });
    return c.json({ id: row.id }, 201);
  },
);

restaurant.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/restaurant/menu-items/{menuItemId}",
    tags: ["Restaurant"],
    summary: "Edit a menu item: price, station, availability (86 it), archive, add-ons",
    request: { params: MenuItemParams, ...body(MenuItemInput.openapi("MenuItemPatch")) },
    responses: {
      200: ok(z.object({ id: z.uuid(), version: z.number().int() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, menuItemId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) =>
        updateMenuItem(tx, actorOf(c), { propertyId, itemId: menuItemId, ...input }),
      ),
    );
    c.set("audit", {
      action: "restaurant.menu_item_update",
      entity: "menu_item",
      entityId: menuItemId,
      before: res.before,
      after: res.after,
    });
    return c.json({ id: res.after.id, version: res.after.version }, 200);
  },
);

/* ----- tables ----- */

restaurant.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/tables",
    tags: ["Restaurant"],
    summary: "The outlet's tables with their QR tokens",
    request: { params: OutletParams },
    responses: { 200: ok(z.array(TableSchema)), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const rows = await run(() => c.var.tx((tx) => listTables(tx, propertyId, outletId)));
    return c.json(
      rows.map((t) => ({
        id: t.id,
        outletId: t.outletId,
        name: t.name,
        seats: t.seats,
        area: t.area,
        qrToken: t.qrToken,
        status: t.status,
        sort: t.sort,
        version: t.version,
      })),
      200,
    );
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/outlets/{outletId}/tables",
    tags: ["Restaurant"],
    summary: "Add a table (it gets its own QR code)",
    request: {
      params: OutletParams,
      ...body(
        TableInput.extend({ name: z.string().trim().min(1).max(20) }).openapi("NewRestaurantTable"),
      ),
    },
    responses: { 201: ok(z.object({ id: z.uuid() }), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, outletId } = c.req.valid("param");
    const input = c.req.valid("json");
    const row = await run(() =>
      c.var.tx((tx) => createTable(tx, actorOf(c), { propertyId, outletId, ...input })),
    );
    c.set("audit", {
      action: "restaurant.table_create",
      entity: "restaurant_table",
      entityId: row.id,
      after: { name: row.name, seats: row.seats },
    });
    return c.json({ id: row.id }, 201);
  },
);

restaurant.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/restaurant/tables/{tableId}",
    tags: ["Restaurant"],
    summary: "Rename a table, change seats or area, close or reopen it",
    request: { params: TableParams, ...body(TableInput.openapi("RestaurantTablePatch")) },
    responses: {
      200: ok(z.object({ id: z.uuid(), version: z.number().int() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, tableId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await run(() =>
      c.var.tx((tx) => updateTable(tx, { propertyId, tableId, ...input })),
    );
    c.set("audit", {
      action: "restaurant.table_update",
      entity: "restaurant_table",
      entityId: tableId,
      before: { name: res.before.name, seats: res.before.seats, status: res.before.status },
      after: { name: res.after.name, seats: res.after.seats, status: res.after.status },
    });
    return c.json({ id: res.after.id, version: res.after.version }, 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/restaurant/tables/{tableId}/rotate-qr",
    tags: ["Restaurant"],
    summary: "Issue a new QR code for a table; the old printed code stops working",
    request: { params: TableParams },
    responses: { 200: ok(z.object({ id: z.uuid(), qrToken: z.string() })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, tableId } = c.req.valid("param");
    const row = await run(() => c.var.tx((tx) => rotateTableQr(tx, { propertyId, tableId })));
    c.set("audit", {
      action: "restaurant.table_rotate_qr",
      entity: "restaurant_table",
      entityId: tableId,
    });
    return c.json({ id: row.id, qrToken: row.qrToken }, 200);
  },
);

restaurant.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/restaurant/tables/{tableId}",
    tags: ["Restaurant"],
    summary: "Delete a table that never had an order",
    request: { params: TableParams },
    responses: { 200: ok(z.object({ id: z.uuid() })), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, tableId } = c.req.valid("param");
    const before = await run(() => c.var.tx((tx) => deleteTable(tx, { propertyId, tableId })));
    c.set("audit", {
      action: "restaurant.table_delete",
      entity: "restaurant_table",
      entityId: tableId,
      before: { name: before.name },
    });
    return c.json({ id: tableId }, 200);
  },
);

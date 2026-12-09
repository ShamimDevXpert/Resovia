import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  ADJUST_REASONS,
  DEPARTMENTS,
  MAX_QTY_MILLI,
  MOVE_KINDS,
  PO_STATUSES,
  STOCK_UNITS,
} from "@resovia/core/inventory";
import {
  adjustStock,
  cancelPurchaseOrder,
  createPurchaseOrder,
  createStockItem,
  createSupplier,
  getPurchaseOrder,
  getStockItem,
  issueStock,
  listPurchaseOrders,
  listStockItems,
  listStockMoves,
  listSuppliers,
  placePurchaseOrder,
  receivePurchaseOrder,
  reverseStockMove,
  updatePurchaseOrder,
  updateStockItem,
  updateSupplier,
} from "@resovia/db";
import { moduleGuard } from "../lib/module-guard";
import {
  actorOf,
  body,
  IsoDate,
  Milli,
  ok,
  Page,
  Paisa,
  pathParam,
  PropertyParams,
  runOps,
  Version,
  View,
} from "../lib/ops";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

const ItemParams = PropertyParams.extend({ itemId: pathParam("itemId") });
const SupplierParams = PropertyParams.extend({ supplierId: pathParam("supplierId") });
const PoParams = PropertyParams.extend({ poId: pathParam("poId") });
const MoveParams = PropertyParams.extend({ moveId: pathParam("moveId") });

const Qty = Milli.min(1).max(MAX_QTY_MILLI);
const Cost = Paisa.min(0).max(1_000_000_000);
const text = (max: number) => z.string().trim().max(max);

const SupplierInput = z.object({
  name: text(100).min(1).optional(),
  contactName: text(100).nullish(),
  phone: text(30).nullish(),
  email: text(200).nullish(),
  address: text(300).nullish(),
  note: text(500).nullish(),
  isActive: z.boolean().optional(),
});

const ItemInput = z.object({
  name: text(100).min(1).optional(),
  nameBn: text(100).nullish(),
  sku: text(40).nullish(),
  category: text(40).nullish(),
  unit: z.enum(STOCK_UNITS).optional(),
  reorderLevelMilli: Milli.min(0).max(MAX_QTY_MILLI).nullish(),
  defaultSupplierId: z.uuid().nullish(),
  isActive: z.boolean().optional(),
});

const PoLine = z.object({ itemId: z.uuid(), quantityMilli: Qty, unitCostPaisa: Cost });

export const inventory = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/inventory";
for (const path of [
  `${P}/items`,
  `${P}/items/:itemId`,
  `${P}/items/:itemId/adjust`,
  `${P}/issues`,
  `${P}/moves`,
  `${P}/moves/:moveId/reverse`,
  `${P}/suppliers`,
  `${P}/suppliers/:supplierId`,
  `${P}/purchase-orders`,
  `${P}/purchase-orders/:poId`,
  `${P}/purchase-orders/:poId/place`,
  `${P}/purchase-orders/:poId/receive`,
  `${P}/purchase-orders/:poId/cancel`,
])
  inventory.use(
    path,
    ...moduleGuard({ read: "inventory:read", write: "inventory:write", feature: "inventory" }),
  );

const tags = ["Inventory"];

/* ---------- items ---------- */

inventory.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/inventory/items",
    tags,
    summary: "Stock items with level (ok, low, out), value at average cost, and a summary",
    request: {
      params: PropertyParams,
      query: z.object({
        q: z.string().trim().max(100).optional(),
        show: z.enum(["active", "low", "inactive", "all"]).optional(),
        category: z.string().trim().max(40).optional(),
      }),
    },
    responses: { 200: ok(View("StockItemList")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(await runOps(() => c.var.tx((tx) => listStockItems(tx, propertyId, q))), 200);
  },
);

inventory.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/inventory/items",
    tags,
    summary: "Add a stock item, optionally with the stock counted on hand today",
    request: {
      params: PropertyParams,
      ...body(
        ItemInput.extend({
          name: text(100).min(1),
          unit: z.enum(STOCK_UNITS),
          openingMilli: Milli.min(0).max(MAX_QTY_MILLI).optional(),
          openingUnitCostPaisa: Cost.optional(),
        }).openapi("NewStockItem"),
      ),
    },
    responses: { 201: ok(View("StockItem"), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const item = await runOps(() =>
      c.var.tx((tx) => createStockItem(tx, actorOf(c), { ...input, propertyId })),
    );
    c.set("audit", {
      action: "inventory.item_create",
      entity: "stock_item",
      entityId: item.id,
      after: input,
    });
    return c.json(item, 201);
  },
);

inventory.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/inventory/items/{itemId}",
    tags,
    summary: "One stock item",
    request: { params: ItemParams },
    responses: { 200: ok(View("StockItem")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, itemId } = c.req.valid("param");
    return c.json(await runOps(() => c.var.tx((tx) => getStockItem(tx, propertyId, itemId))), 200);
  },
);

inventory.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/inventory/items/{itemId}",
    tags,
    summary: "Edit or archive a stock item (the unit is fixed once stock has moved)",
    request: {
      params: ItemParams,
      ...body(ItemInput.extend({ expectedVersion: Version }).openapi("StockItemUpdate")),
    },
    responses: { 200: ok(View("StockItem")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, itemId } = c.req.valid("param");
    const input = c.req.valid("json");
    const item = await runOps(() =>
      c.var.tx((tx) => updateStockItem(tx, { ...input, propertyId, itemId })),
    );
    c.set("audit", {
      action: "inventory.item_update",
      entity: "stock_item",
      entityId: itemId,
      after: input,
    });
    return c.json(item, 200);
  },
);

inventory.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/inventory/items/{itemId}/adjust",
    tags,
    summary: "Stock count (set the quantity on hand) or waste and breakage (a change)",
    request: {
      params: ItemParams,
      ...body(
        z
          .object({
            mode: z.enum(["set", "delta"]),
            quantityMilli: Milli.min(-MAX_QTY_MILLI).max(MAX_QTY_MILLI),
            reason: z.enum(ADJUST_REASONS),
            note: text(300).nullish(),
          })
          .openapi("StockAdjustment"),
      ),
    },
    responses: {
      201: ok(z.object({ moveId: z.uuid(), deltaMilli: Milli, balanceMilli: Milli }), "Adjusted"),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId, itemId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await runOps(() =>
      c.var.tx((tx) => adjustStock(tx, actorOf(c), { ...input, propertyId, itemId })),
    );
    c.set("audit", {
      action: "inventory.adjust",
      entity: "stock_move",
      entityId: res.moveId,
      after: { itemId, ...input, ...res },
    });
    return c.json(res, 201);
  },
);

/* ---------- issues and moves ---------- */

inventory.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/inventory/issues",
    tags,
    summary: "Issue stock to the kitchen, bar, housekeeping or another department (one slip)",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            department: z.enum(DEPARTMENTS),
            note: text(300).nullish(),
            lines: z
              .array(z.object({ itemId: z.uuid(), quantityMilli: Qty }))
              .min(1)
              .max(50),
          })
          .openapi("StockIssue"),
      ),
    },
    responses: {
      201: ok(z.object({ moveIds: z.array(z.uuid()), valuePaisa: Paisa }), "Issued"),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const res = await runOps(() =>
      c.var.tx((tx) => issueStock(tx, actorOf(c), { ...input, propertyId })),
    );
    c.set("audit", {
      action: "inventory.issue",
      entity: "stock_move",
      entityId: res.moveIds[0] ?? null,
      after: { ...input, ...res },
    });
    return c.json(res, 201);
  },
);

inventory.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/inventory/moves",
    tags,
    summary: "Stock movements (append-only), newest first, 50 a page",
    request: {
      params: PropertyParams,
      query: z.object({
        itemId: z.uuid().optional(),
        kind: z.enum(MOVE_KINDS).optional(),
        department: z.enum(DEPARTMENTS).optional(),
        from: IsoDate.optional(),
        to: IsoDate.optional(),
        page: Page,
      }),
    },
    responses: { 200: ok(View("StockMoves")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(await runOps(() => c.var.tx((tx) => listStockMoves(tx, propertyId, q))), 200);
  },
);

inventory.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/inventory/moves/{moveId}/reverse",
    tags,
    summary: "Reverse a move with an opposite one (a reversed receipt comes off its order line)",
    request: {
      params: MoveParams,
      ...body(z.object({ note: text(300).min(3) }).openapi("ReverseStockMove")),
    },
    responses: { 201: ok(z.object({ reversalId: z.uuid() }), "Reversed"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, moveId } = c.req.valid("param");
    const { note } = c.req.valid("json");
    const res = await runOps(() =>
      c.var.tx((tx) => reverseStockMove(tx, actorOf(c), { propertyId, moveId, note })),
    );
    c.set("audit", {
      action: "inventory.reverse",
      entity: "stock_move",
      entityId: moveId,
      after: { note, ...res },
    });
    return c.json(res, 201);
  },
);

/* ---------- suppliers ---------- */

inventory.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/inventory/suppliers",
    tags,
    summary: "Suppliers (also the payees in Expenses)",
    request: { params: PropertyParams },
    responses: { 200: ok(View("Suppliers")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(await runOps(() => c.var.tx((tx) => listSuppliers(tx, propertyId))), 200);
  },
);

inventory.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/inventory/suppliers",
    tags,
    summary: "Add a supplier",
    request: {
      params: PropertyParams,
      ...body(SupplierInput.extend({ name: text(100).min(1) }).openapi("NewSupplier")),
    },
    responses: { 201: ok(View("Supplier"), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const s = await runOps(() =>
      c.var.tx((tx) => createSupplier(tx, actorOf(c), { ...input, propertyId })),
    );
    c.set("audit", {
      action: "inventory.supplier_create",
      entity: "supplier",
      entityId: s.id,
      after: input,
    });
    return c.json(s, 201);
  },
);

inventory.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/inventory/suppliers/{supplierId}",
    tags,
    summary: "Edit or archive a supplier",
    request: {
      params: SupplierParams,
      ...body(SupplierInput.extend({ expectedVersion: Version }).openapi("SupplierUpdate")),
    },
    responses: { 200: ok(View("Supplier")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, supplierId } = c.req.valid("param");
    const input = c.req.valid("json");
    const s = await runOps(() =>
      c.var.tx((tx) => updateSupplier(tx, { ...input, propertyId, supplierId })),
    );
    c.set("audit", {
      action: "inventory.supplier_update",
      entity: "supplier",
      entityId: supplierId,
      after: input,
    });
    return c.json(s, 200);
  },
);

/* ---------- purchase orders ---------- */

inventory.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/inventory/purchase-orders",
    tags,
    summary: "Purchase orders with received value, paid and due",
    request: {
      params: PropertyParams,
      query: z.object({
        status: z.enum([...PO_STATUSES, "open"]).optional(),
        supplierId: z.uuid().optional(),
      }),
    },
    responses: { 200: ok(View("PurchaseOrders")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(await runOps(() => c.var.tx((tx) => listPurchaseOrders(tx, propertyId, q))), 200);
  },
);

inventory.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/inventory/purchase-orders",
    tags,
    summary: "Create a purchase order as a draft, or place it straight away",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            supplierId: z.uuid(),
            orderDate: IsoDate.optional(),
            expectedDate: IsoDate.nullish(),
            note: text(500).nullish(),
            lines: z.array(PoLine).min(1).max(100),
            place: z.boolean().optional(),
          })
          .openapi("NewPurchaseOrder"),
      ),
    },
    responses: { 201: ok(View("PurchaseOrder"), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const po = await runOps(() =>
      c.var.tx((tx) => createPurchaseOrder(tx, actorOf(c), { ...input, propertyId })),
    );
    c.set("audit", {
      action: "inventory.po_create",
      entity: "purchase_order",
      entityId: po.id,
      after: input,
    });
    return c.json(po, 201);
  },
);

inventory.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/inventory/purchase-orders/{poId}",
    tags,
    summary: "One purchase order with its lines",
    request: { params: PoParams },
    responses: { 200: ok(View("PurchaseOrder")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, poId } = c.req.valid("param");
    return c.json(
      await runOps(() => c.var.tx((tx) => getPurchaseOrder(tx, propertyId, poId))),
      200,
    );
  },
);

inventory.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/inventory/purchase-orders/{poId}",
    tags,
    summary: "Edit a draft purchase order",
    request: {
      params: PoParams,
      ...body(
        z
          .object({
            expectedVersion: Version,
            supplierId: z.uuid().optional(),
            orderDate: IsoDate.optional(),
            expectedDate: IsoDate.nullish(),
            note: text(500).nullish(),
            lines: z.array(PoLine).min(1).max(100).optional(),
          })
          .openapi("PurchaseOrderUpdate"),
      ),
    },
    responses: { 200: ok(View("PurchaseOrder")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, poId } = c.req.valid("param");
    const input = c.req.valid("json");
    const po = await runOps(() =>
      c.var.tx((tx) => updatePurchaseOrder(tx, actorOf(c), { ...input, propertyId, poId })),
    );
    c.set("audit", {
      action: "inventory.po_update",
      entity: "purchase_order",
      entityId: poId,
      after: input,
    });
    return c.json(po, 200);
  },
);

inventory.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/inventory/purchase-orders/{poId}/place",
    tags,
    summary: "Place a draft order with the supplier",
    request: {
      params: PoParams,
      ...body(z.object({ expectedVersion: Version }).openapi("PlacePurchaseOrder")),
    },
    responses: { 200: ok(View("PurchaseOrder")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, poId } = c.req.valid("param");
    const { expectedVersion } = c.req.valid("json");
    const po = await runOps(() =>
      c.var.tx((tx) => placePurchaseOrder(tx, actorOf(c), { propertyId, poId, expectedVersion })),
    );
    c.set("audit", { action: "inventory.po_place", entity: "purchase_order", entityId: poId });
    return c.json(po, 200);
  },
);

inventory.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/inventory/purchase-orders/{poId}/receive",
    tags,
    summary: "Receive goods: quantities go into stock at the order (or delivery note) price",
    request: {
      params: PoParams,
      ...body(
        z
          .object({
            expectedVersion: Version,
            note: text(300).nullish(),
            lines: z
              .array(
                z.object({
                  lineId: z.uuid(),
                  quantityMilli: Milli.min(0).max(MAX_QTY_MILLI),
                  unitCostPaisa: Cost.optional(),
                }),
              )
              .min(1)
              .max(100),
          })
          .openapi("ReceivePurchaseOrder"),
      ),
    },
    responses: { 200: ok(View("PurchaseOrder")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, poId } = c.req.valid("param");
    const input = c.req.valid("json");
    const po = await runOps(() =>
      c.var.tx((tx) => receivePurchaseOrder(tx, actorOf(c), { ...input, propertyId, poId })),
    );
    c.set("audit", {
      action: "inventory.po_receive",
      entity: "purchase_order",
      entityId: poId,
      after: input,
    });
    return c.json(po, 200);
  },
);

inventory.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/inventory/purchase-orders/{poId}/cancel",
    tags,
    summary: "Cancel an order nothing has arrived on",
    request: {
      params: PoParams,
      ...body(
        z
          .object({ reason: text(300).min(3), expectedVersion: Version })
          .openapi("CancelPurchaseOrder"),
      ),
    },
    responses: { 200: ok(View("PurchaseOrder")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, poId } = c.req.valid("param");
    const input = c.req.valid("json");
    const po = await runOps(() =>
      c.var.tx((tx) => cancelPurchaseOrder(tx, actorOf(c), { ...input, propertyId, poId })),
    );
    c.set("audit", {
      action: "inventory.po_cancel",
      entity: "purchase_order",
      entityId: poId,
      after: input,
    });
    return c.json(po, 200);
  },
);

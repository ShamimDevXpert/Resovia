import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  MAX_SERVICE_QTY,
  SERVICE_KINDS,
  SERVICE_SETTLE_METHODS,
  SERVICE_UNITS,
} from "@resovia/core/services";
import {
  createServiceItem,
  getServiceDesk,
  listServiceItems,
  listServiceOrders,
  sellService,
  updateServiceItem,
  voidServiceOrder,
} from "@resovia/db";
import { moduleGuard } from "../lib/module-guard";
import {
  actorOf,
  body,
  IsoDate,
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

const ServiceParams = PropertyParams.extend({ serviceId: pathParam("serviceId") });
const OrderParams = PropertyParams.extend({ orderId: pathParam("orderId") });
const text = (max: number) => z.string().trim().max(max);
const Price = Paisa.min(0).max(1_000_000_000);

const ServiceInput = z.object({
  kind: z.enum(SERVICE_KINDS).optional(),
  name: text(80).min(1).optional(),
  nameBn: text(80).nullish(),
  unit: z.enum(SERVICE_UNITS).optional(),
  pricePaisa: Price.optional(),
  serviceCharge: z.boolean().optional(),
  vat: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export const services = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/services";
for (const path of [
  `${P}/desk`,
  `${P}/items`,
  `${P}/items/:serviceId`,
  `${P}/orders`,
  `${P}/orders/:orderId/void`,
])
  services.use(
    path,
    ...moduleGuard({ read: "services:read", write: "services:write", feature: "services" }),
  );

const tags = ["Other services"];

services.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/services/desk",
    tags,
    summary:
      "For the sale dialog: active services, in-house rooms, tax rates, whether the drawer is open",
    request: { params: PropertyParams },
    responses: { 200: ok(View("ServiceDesk")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(await runOps(() => c.var.tx((tx) => getServiceDesk(tx, propertyId))), 200);
  },
);

services.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/services/items",
    tags,
    summary: "The price list",
    request: { params: PropertyParams },
    responses: { 200: ok(View("ServiceItems")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(await runOps(() => c.var.tx((tx) => listServiceItems(tx, propertyId))), 200);
  },
);

services.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/services/items",
    tags,
    summary: "Add a service to the price list",
    request: {
      params: PropertyParams,
      ...body(
        ServiceInput.extend({
          kind: z.enum(SERVICE_KINDS),
          name: text(80).min(1),
          pricePaisa: Price,
        }).openapi("NewServiceItem"),
      ),
    },
    responses: { 201: ok(View("ServiceItem"), "Created"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const s = await runOps(() =>
      c.var.tx((tx) => createServiceItem(tx, actorOf(c), { ...input, propertyId })),
    );
    c.set("audit", {
      action: "service.item_create",
      entity: "service_item",
      entityId: s.id,
      after: input,
    });
    return c.json(s, 201);
  },
);

services.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/services/items/{serviceId}",
    tags,
    summary: "Edit, re-price or archive a service (past sales keep their price)",
    request: {
      params: ServiceParams,
      ...body(ServiceInput.extend({ expectedVersion: Version }).openapi("ServiceItemUpdate")),
    },
    responses: { 200: ok(View("ServiceItem")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, serviceId } = c.req.valid("param");
    const input = c.req.valid("json");
    const s = await runOps(() =>
      c.var.tx((tx) => updateServiceItem(tx, { ...input, propertyId, serviceId })),
    );
    c.set("audit", {
      action: "service.item_update",
      entity: "service_item",
      entityId: serviceId,
      after: input,
    });
    return c.json(s, 200);
  },
);

services.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/services/orders",
    tags,
    summary: "Service sales in a date range (today by default) with totals by kind",
    request: {
      params: PropertyParams,
      query: z.object({
        from: IsoDate.optional(),
        to: IsoDate.optional(),
        kind: z.enum(SERVICE_KINDS).optional(),
        page: Page,
      }),
    },
    responses: { 200: ok(View("ServiceOrders")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(
      await runOps(() => c.var.tx((tx) => listServiceOrders(tx, actorOf(c), propertyId, q))),
      200,
    );
  },
);

services.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/services/orders",
    tags,
    summary:
      "Sell a service: post it to an in-house guest's folio, or take cash into the front desk drawer",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            serviceId: z.uuid(),
            quantity: z.number().int().min(1).max(MAX_SERVICE_QTY),
            unitPricePaisa: Price.optional(),
            settleMethod: z.enum(SERVICE_SETTLE_METHODS),
            bookingId: z.uuid().nullish(),
            roomId: z.uuid().nullish(),
            guestName: text(100).nullish(),
            note: text(300).nullish(),
          })
          .openapi("NewServiceSale"),
      ),
    },
    responses: { 201: ok(View("ServiceOrder"), "Sold"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const o = await runOps(() =>
      c.var.tx((tx) => sellService(tx, actorOf(c), { ...input, propertyId })),
    );
    c.set("audit", {
      action: "service.sell",
      entity: "service_order",
      entityId: o.id,
      after: input,
    });
    return c.json(o, 201);
  },
);

services.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/services/orders/{orderId}/void",
    tags,
    summary: "Void a sale: the folio line is reversed or the cash goes back out of the drawer",
    request: {
      params: OrderParams,
      ...body(
        z.object({ reason: text(300).min(3), expectedVersion: Version }).openapi("VoidServiceSale"),
      ),
    },
    responses: { 200: ok(View("ServiceOrder")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, orderId } = c.req.valid("param");
    const input = c.req.valid("json");
    const o = await runOps(() =>
      c.var.tx((tx) => voidServiceOrder(tx, actorOf(c), { ...input, propertyId, orderId })),
    );
    c.set("audit", {
      action: "service.void",
      entity: "service_order",
      entityId: orderId,
      after: input,
    });
    return c.json(o, 200);
  },
);

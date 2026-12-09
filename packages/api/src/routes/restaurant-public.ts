import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { featuresFor, type PlanCode } from "@resovia/core";
import {
  loadBillingStatus,
  getQrMenu,
  lookupQrTable,
  placeQrOrder,
  schema,
  withTenant,
  type QrTable,
} from "@resovia/db";
import { ApiError } from "../lib/errors";
import type { AppEnv } from "../types";
import { restaurantApiError } from "./restaurant";
import { errorResponses } from "./schemas";

/**
 * The guest-facing QR menu: no sign-in. The token in the URL names one table;
 * the lookup runs before any tenant is known, then everything runs under RLS
 * for that table's tenant. Orders wait as "Needs approval" for a waiter.
 */
export const restaurantPublic = new OpenAPIHono<AppEnv>();

const TokenParams = z.object({
  token: z
    .string()
    .regex(/^[A-Za-z0-9_-]{24}$/)
    .openapi({ param: { name: "token", in: "path" } }),
});

const notFound = () =>
  new ApiError(404, "not_found", "This QR code is not valid. Please ask a waiter.");

/** The table behind a token, if its business still has Restaurant & bar on its plan. */
const resolve = async (token: string, forWrite = false): Promise<QrTable> => {
  const found = await lookupQrTable(token);
  if (!found) throw notFound();
  const { sub, status } = await withTenant({ tenantId: found.tenantId }, (tx) =>
    loadBillingStatus(tx),
  );
  // A read-only business (unpaid Resovia bill) takes no new guest orders.
  if (forWrite && status?.readOnly) {
    throw new ApiError(
      423,
      "ordering_paused",
      "Ordering from the table is paused right now. Please ask a waiter.",
    );
  }
  const features = featuresFor({
    planCode: (sub?.planCode ?? "starter") as PlanCode,
    status: sub?.status ?? "trial",
    customFeatures: sub?.customFeatures ?? [],
  });
  if (!features.has("restaurant")) throw notFound();
  return found;
};

const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    throw restaurantApiError(err) ?? err;
  }
};

restaurantPublic.openapi(
  createRoute({
    method: "get",
    path: "/public/qr/{token}",
    tags: ["Restaurant (public)"],
    summary: "QR menu for a table: outlet, table, menu and what the table has ordered",
    request: { params: TokenParams },
    responses: {
      200: {
        content: { "application/json": { schema: z.any().openapi("QrMenu") } },
        description: "OK",
      },
      ...errorResponses,
    },
  }),
  async (c) => {
    const { token } = c.req.valid("param");
    const found = await resolve(token);
    c.header("cache-control", "no-store");
    return c.json(
      await run(() => withTenant({ tenantId: found.tenantId }, (tx) => getQrMenu(tx, found))),
      200,
    );
  },
);

restaurantPublic.openapi(
  createRoute({
    method: "post",
    path: "/public/qr/{token}/orders",
    tags: ["Restaurant (public)"],
    summary: "A guest orders from the table; a waiter accepts it before the kitchen sees it",
    request: {
      params: TokenParams,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z
              .object({
                items: z
                  .array(
                    z.object({
                      menuItemId: z.uuid(),
                      quantity: z.number().int().min(1).max(20),
                      modifierIds: z.array(z.uuid()).max(10).optional(),
                      note: z.string().trim().max(120).nullish(),
                    }),
                  )
                  .min(1)
                  .max(20),
                guestName: z.string().trim().max(60).nullish(),
                note: z.string().trim().max(200).nullish(),
              })
              .openapi("QrOrder"),
          },
        },
      },
    },
    responses: {
      201: {
        content: {
          "application/json": {
            schema: z.object({ code: z.string(), status: z.string() }),
          },
        },
        description: "Sent to the waiter",
      },
      ...errorResponses,
    },
  }),
  async (c) => {
    const { token } = c.req.valid("param");
    const input = c.req.valid("json");
    const found = await resolve(token, true);
    const order = await run(() =>
      withTenant({ tenantId: found.tenantId }, async (tx) => {
        const placed = await placeQrOrder(tx, found, input);
        // Same transaction: the guest's order and its audit row commit together.
        await tx.insert(schema.auditLogs).values({
          tenantId: found.tenantId,
          propertyId: found.propertyId,
          actorUserId: null,
          action: "restaurant.qr_order",
          entity: "pos_order",
          entityId: placed.id,
          after: { tableId: found.tableId, items: input.items },
          requestId: c.get("requestId"),
        });
        return placed;
      }),
    );
    return c.json({ code: order.code, status: order.status }, 201);
  },
);

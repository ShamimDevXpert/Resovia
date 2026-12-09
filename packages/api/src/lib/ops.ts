import { z } from "@hono/zod-openapi";
import { isIsoDate } from "@resovia/core/rates";
import { OpsError, type OpsActor } from "@resovia/db";
import type { Context } from "hono";
import type { AppEnv } from "../types";
import { ApiError } from "./errors";

/* Shared bits for the Inventory, Expenses, Other services, Meals and Finance routes. */

const STATUS: Record<OpsError["code"], 403 | 404 | 409 | 422> = {
  not_found: 404,
  invalid_request: 422,
  stale_version: 409,
  transition_refused: 409,
  insufficient_stock: 409,
  duplicate: 409,
  in_use: 409,
  already_void: 409,
  already_reversed: 409,
  session_closed: 409,
  cashbox_not_open: 409,
  insufficient_cash: 409,
  folio_closed: 409,
  not_in_house: 422,
};

export const runOps = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof OpsError)
      throw new ApiError(STATUS[err.code], err.code, err.message, err.details);
    throw err;
  }
};

export const actorOf = (c: Context<AppEnv>): OpsActor => ({
  tenantId: c.var.tenant.tenantId,
  userId: c.var.tenant.userId,
});

export const IsoDate = z
  .string()
  .refine(isIsoDate, "Use a YYYY-MM-DD date")
  .openapi({ example: "2026-12-09" });
export const Paisa = z.number().int().openapi({ description: "Integer paisa (100 = ৳1)" });
export const Milli = z
  .number()
  .int()
  .openapi({ description: "Quantity in thousandths of the item's unit (1.5 kg = 1500)" });
export const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
export const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
export const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
export const body = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});
/** Read models are described in docs/modules/<module>.md. */
export const View = (name: string) => z.any().openapi(name);
export const Version = z.number().int().min(1).optional();
export const Page = z.coerce.number().int().min(1).max(10_000).optional();

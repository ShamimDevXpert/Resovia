import { z } from "@hono/zod-openapi";
import { CommsError } from "@resovia/db";
import type { Context } from "hono";
import { ApiError } from "../lib/errors";
import type { AppEnv } from "../types";

/* Shared bits for the Communication Center, Guests & Chat and Website routes. */

const STATUS: Record<CommsError["code"], 404 | 409 | 422> = {
  not_found: 404,
  invalid_request: 422,
  stale_version: 409,
  template_invalid: 422,
  address_taken: 409,
  address_invalid: 422,
  domain_unverified: 409,
  not_published: 404,
  chat_closed: 409,
  review_closed: 409,
  already_reviewed: 409,
  booking_refused: 409,
};

export const commsApiError = (err: unknown): ApiError | null =>
  err instanceof CommsError
    ? new ApiError(STATUS[err.code], err.code, err.message, err.details)
    : null;

export const run = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    throw commsApiError(err) ?? err;
  }
};

export const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
export const PropertyParams = z.object({ propertyId: pathParam("propertyId") });
export const View = (name: string) => z.any().openapi(name);
export const ok = <T extends z.ZodType>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});
export const jsonBody = <T extends z.ZodType>(schema: T) => ({
  body: { content: { "application/json": { schema } }, required: true },
});

export const actorOf = (c: Context<AppEnv>) => {
  const t = c.get("tenant");
  return { tenantId: t.tenantId, userId: t.userId };
};

export const can = (c: Context<AppEnv>, p: string) => {
  const perms = c.get("tenant").permissions as readonly string[];
  return perms.includes("*") || perms.includes(p);
};

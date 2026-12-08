import { createMiddleware } from "hono/factory";
import { getAuth } from "../auth";
import { ApiError } from "../lib/errors";
import type { AppEnv, AuthUser } from "../types";

/** Loads the Better Auth session. Sets `user` (or null). */
export const loadSession = createMiddleware<AppEnv>(async (c, next) => {
  const result = await getAuth().api.getSession({ headers: c.req.raw.headers });
  c.set("user", (result?.user as AuthUser | undefined) ?? null);
  c.set("sessionId", result?.session.id ?? null);
  await next();
});

/** 401 unless signed in. */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("user")) throw new ApiError(401, "unauthenticated", "Sign in to continue.");
  await next();
});

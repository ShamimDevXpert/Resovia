import { roleHasPermission, type Permission, type RoleKey } from "@resovia/core";
import { createMiddleware } from "hono/factory";
import { ApiError } from "../lib/errors";
import type { AppEnv } from "../types";

/** 403 unless the member's role is one of `roles`. */
export const requireRole = (...roles: RoleKey[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const { role } = c.get("tenant");
    if (!roles.includes(role)) {
      throw new ApiError(403, "forbidden_role", "Your role cannot do this.", {
        required: roles,
        role,
      });
    }
    await next();
  });

/** 403 unless the member's role grants `permission`. Prefer this over requireRole. */
export const requirePermission = (permission: Permission) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const { role } = c.get("tenant");
    if (!roleHasPermission(role, permission)) {
      throw new ApiError(403, "forbidden_permission", "Your role cannot do this.", {
        required: permission,
        role,
      });
    }
    await next();
  });

import { sql } from "drizzle-orm";
import { getDb, type Db, type Tx } from "./client";

export type TenantContext = {
  tenantId: string;
  userId?: string | null;
  propertyId?: string | null;
};

export type UserContext = { userId: string };

async function setLocal(tx: Tx, key: string, value: string | null | undefined) {
  // set_config(..., true) is transaction-local, so it never leaks across pooled connections.
  await tx.execute(sql`select set_config(${key}, ${value ?? ""}, true)`);
}

/**
 * Run `fn` in a transaction where RLS sees `app.tenant_id` (and `app.user_id`,
 * `app.property_id` when given). All tenant data access goes through here.
 */
export async function withTenant<T>(
  ctx: TenantContext,
  fn: (tx: Tx) => Promise<T>,
  db: Db = getDb(),
): Promise<T> {
  if (!ctx.tenantId) throw new Error("withTenant: tenantId is required");
  return db.transaction(async (tx) => {
    await setLocal(tx, "app.tenant_id", ctx.tenantId);
    await setLocal(tx, "app.user_id", ctx.userId);
    await setLocal(tx, "app.property_id", ctx.propertyId);
    return fn(tx);
  });
}

/**
 * Run `fn` with only `app.user_id` set: the user sees their own memberships and
 * the tenants they belong to, nothing else. Used before a tenant is chosen.
 */
export async function withUser<T>(
  ctx: UserContext,
  fn: (tx: Tx) => Promise<T>,
  db: Db = getDb(),
): Promise<T> {
  return db.transaction(async (tx) => {
    await setLocal(tx, "app.user_id", ctx.userId);
    return fn(tx);
  });
}

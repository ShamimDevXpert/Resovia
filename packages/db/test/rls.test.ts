import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import * as s from "../src/schema/index";
import { withTenant, withUser } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const app = createDb(TEST_APP_URL);
const owner = createDb(TEST_OWNER_URL);

const A = randomUUID();
const B = randomUUID();
const userA = `user_a_${A.slice(0, 8)}`;
const userB = `user_b_${B.slice(0, 8)}`;
let roleId = "";
let propertyB = "";

/** Tables that carry tenant_id and must be isolated. */
const TENANT_TABLES = [
  "subscriptions",
  "properties",
  "outlets",
  "memberships",
  "invitations",
  "audit_logs",
  "idempotency_keys",
] as const;

beforeAll(async () => {
  // Fixtures are inserted as the owner (superuser bypasses RLS).
  const db = owner.db;
  await db.insert(s.plans).values({ code: "ultra", name: "Ultra" }).onConflictDoNothing();
  const [role] = await db
    .insert(s.roles)
    .values({ key: "owner", name: "Owner", isSystem: true })
    .onConflictDoNothing()
    .returning();
  roleId = role?.id ?? (await db.select().from(s.roles).where(eq(s.roles.key, "owner")))[0]!.id;

  for (const [tenantId, userId] of [
    [A, userA],
    [B, userB],
  ] as const) {
    await db
      .insert(s.tenants)
      .values({ id: tenantId, name: `T-${tenantId}`, slug: `t-${tenantId}` });
    await db.insert(s.user).values({ id: userId, name: userId, email: `${userId}@example.test` });
    await db.insert(s.subscriptions).values({ tenantId, planCode: "ultra" });
    const [p] = await db
      .insert(s.properties)
      .values({ tenantId, type: "resort", name: `P-${tenantId}`, slug: "main" })
      .returning();
    if (tenantId === B) propertyB = p!.id;
    await db.insert(s.outlets).values({ tenantId, propertyId: p!.id, name: "Outlet" });
    await db.insert(s.memberships).values({ tenantId, userId, roleId });
    await db.insert(s.invitations).values({
      tenantId,
      roleId,
      email: `invite-${tenantId}@example.test`,
      tokenHash: `hash-${tenantId}`,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await db
      .insert(s.auditLogs)
      .values({ tenantId, action: "create", entity: "tenant", entityId: tenantId });
    await db.insert(s.idempotencyKeys).values({
      tenantId,
      key: "k1",
      method: "POST",
      path: "/x",
      requestHash: "h",
    });
    await db.insert(s.roles).values({ tenantId, key: "custom", name: "Custom" });
  }
});

afterAll(async () => {
  await app.close();
  await owner.close();
});

/** Drizzle wraps driver errors; the Postgres message is on `cause`. */
async function pgError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    const e = err as { message: string; cause?: { message?: string } };
    return e.cause?.message ?? e.message;
  }
  throw new Error("expected the query to fail");
}

async function countAs(tenantId: string | null, table: string): Promise<number> {
  const run = async (tx: { execute: typeof app.db.execute }) => {
    const res = await tx.execute(sql.raw(`select count(*)::int as n from ${table}`));
    return (res.rows[0] as { n: number }).n;
  };
  if (tenantId) return withTenant({ tenantId }, (tx) => run(tx), app.db);
  return app.db.transaction((tx) => run(tx));
}

describe("row level security", () => {
  it("connects as a role that cannot bypass RLS", async () => {
    const res = await app.db.execute(
      sql`select rolbypassrls, rolsuper from pg_roles where rolname = current_user`,
    );
    expect(res.rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
  });

  it.each(TENANT_TABLES)("tenant A sees only its own rows in %s", async (table) => {
    expect(await countAs(A, table)).toBe(1);
    const leaked = await withTenant(
      { tenantId: A },
      (tx) =>
        tx.execute(sql.raw(`select count(*)::int as n from ${table} where tenant_id = '${B}'`)),
      app.db,
    );
    expect((leaked.rows[0] as { n: number }).n).toBe(0);
  });

  it.each(TENANT_TABLES)("with no tenant set, %s returns zero rows", async (table) => {
    expect(await countAs(null, table)).toBe(0);
  });

  it("tenant A sees only its own tenant row", async () => {
    const rows = await withTenant({ tenantId: A }, (tx) => tx.select().from(s.tenants), app.db);
    expect(rows.map((r) => r.id)).toEqual([A]);
  });

  it("tenant A cannot insert rows for tenant B", async () => {
    expect(
      await pgError(
        withTenant(
          { tenantId: A },
          (tx) =>
            tx
              .insert(s.properties)
              .values({ tenantId: B, type: "hotel", name: "Sneaky", slug: "sneaky" }),
          app.db,
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it("tenant A cannot update or delete tenant B's rows", async () => {
    const updated = await withTenant(
      { tenantId: A },
      (tx) =>
        tx
          .update(s.properties)
          .set({ name: "Hacked" })
          .where(eq(s.properties.id, propertyB))
          .returning(),
      app.db,
    );
    expect(updated).toHaveLength(0);
    const deleted = await withTenant(
      { tenantId: A },
      (tx) => tx.delete(s.properties).where(eq(s.properties.id, propertyB)).returning(),
      app.db,
    );
    expect(deleted).toHaveLength(0);
    const [still] = await owner.db
      .select()
      .from(s.properties)
      .where(eq(s.properties.id, propertyB));
    expect(still?.name).toBe(`P-${B}`);
  });

  it("system roles are visible to every tenant, custom roles only to their own", async () => {
    const rows = await withTenant({ tenantId: A }, (tx) => tx.select().from(s.roles), app.db);
    expect(rows.some((r) => r.key === "owner" && r.tenantId === null)).toBe(true);
    expect(rows.filter((r) => r.key === "custom").map((r) => r.tenantId)).toEqual([A]);
  });

  it("the app role cannot create system roles", async () => {
    expect(
      await pgError(
        withTenant(
          { tenantId: A },
          (tx) => tx.insert(s.roles).values({ key: "evil", name: "Evil" }),
          app.db,
        ),
      ),
    ).toMatch(/row-level security/);
  });

  it("a user without a tenant sees only their own memberships and tenants", async () => {
    const { memberships, tenants } = await withUser(
      { userId: userA },
      async (tx) => ({
        memberships: await tx.select().from(s.memberships),
        tenants: await tx.select().from(s.tenants),
      }),
      app.db,
    );
    expect(memberships.map((m) => m.tenantId)).toEqual([A]);
    expect(tenants.map((t) => t.id)).toEqual([A]);
  });

  it("settings do not leak between transactions on the same pool", async () => {
    await withTenant({ tenantId: A }, async () => undefined, app.db);
    expect(await countAs(null, "properties")).toBe(0);
  });

  it("find_invitation resolves a token across tenants without exposing others", async () => {
    const res = await app.db.execute(sql`select * from app.find_invitation(${`hash-${B}`})`);
    expect(res.rows).toHaveLength(1);
    expect((res.rows[0] as { tenant_id: string }).tenant_id).toBe(B);
  });
});

describe("audit_logs is append-only", () => {
  it("rejects UPDATE from the app role", async () => {
    expect(
      await pgError(
        withTenant(
          { tenantId: A },
          (tx) => tx.update(s.auditLogs).set({ action: "tampered" }),
          app.db,
        ),
      ),
    ).toMatch(/permission denied/);
  });

  it("rejects DELETE from the app role", async () => {
    expect(
      await pgError(withTenant({ tenantId: A }, (tx) => tx.delete(s.auditLogs), app.db)),
    ).toMatch(/permission denied/);
  });

  it("allows INSERT for the current tenant", async () => {
    await withTenant(
      { tenantId: A },
      (tx) => tx.insert(s.auditLogs).values({ tenantId: A, action: "test", entity: "x" }),
      app.db,
    );
    expect(await countAs(A, "audit_logs")).toBe(2);
  });
});

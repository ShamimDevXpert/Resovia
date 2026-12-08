import { ROLE_KEYS } from "@resovia/core";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "../src/client";
import * as s from "../src/schema/index";
import { DEMO_TENANT_ID, seedDemo } from "../src/seed/index";
import { withTenant } from "../src/with-tenant";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

const owner = createDb(TEST_OWNER_URL);
const app = createDb(TEST_APP_URL);
afterAll(async () => {
  await owner.close();
  await app.close();
});

describe("demo seed", () => {
  it("creates Azure Bay Grand Resort on Ultra with Ocean Table and a user per role, and can run twice", async () => {
    await seedDemo(owner.db);
    const result = await seedDemo(owner.db);
    const data = await withTenant(
      { tenantId: DEMO_TENANT_ID },
      async (tx) => ({
        tenants: await tx.select().from(s.tenants),
        sub: await tx.select().from(s.subscriptions),
        outlets: await tx.select().from(s.outlets),
        roles: await tx
          .select({ key: s.roles.key })
          .from(s.memberships)
          .innerJoin(s.roles, eq(s.roles.id, s.memberships.roleId)),
      }),
      app.db,
    );
    expect(data.tenants.map((t) => t.name)).toEqual(["Azure Bay Grand Resort"]);
    expect(data.sub[0]?.planCode).toBe("ultra");
    expect(data.outlets.map((o) => o.name)).toEqual(["Ocean Table"]);
    expect(new Set(data.roles.map((r) => r.key))).toEqual(new Set(ROLE_KEYS));
    expect(result.users).toBe(ROLE_KEYS.length + 1);
  });
});

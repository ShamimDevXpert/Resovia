import { ROLE_KEYS, type RoleKey } from "@resovia/core";
import { hashPassword } from "better-auth/crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { createDb, type Db } from "../client";
import { migrate } from "../migrate";
import * as s from "../schema/index";
import { withTenant } from "../with-tenant";
import { DEMO_STAFF, DEMO_TENANT } from "./fixtures";
import { seedAi } from "./ai";
import { seedDemoBilling, seedPlatformDemo } from "./billing";
import { seedCashbox } from "./cashbox";
import { seedCommunication } from "./communication";
import { DEMO_EXTRA_HOUSEKEEPERS, seedHousekeeping } from "./housekeeping";
import { seedOperations } from "./operations";
import { seedRestaurant } from "./restaurant";
import { seedRoomsAndRates } from "./rooms";
import { seedStaff } from "./staff";

/** Password for every demo user. Dev and demo databases only. */
export const DEMO_PASSWORD = "resovia-demo-123";
/** Fixed id so links and tests can rely on it. */
export const DEMO_TENANT_ID = "a2b5e1c0-0000-4000-8000-00000000a2b5";
export const PLATFORM_ADMIN = { name: "Resovia Admin", email: "admin@resovia.test" };

/**
 * Seeds the demo tenant "Azure Bay Grand Resort" on Ultra: property, outlet
 * "Ocean Table", 3 room types with 18 rooms and demo rates, one staff user per
 * role (three housekeepers) and a platform admin, cashbox history and an open day (approval
 * PIN 2580), a housekeeping morning with arrivals and maintenance tickets, and Ocean Table's
 * menu, tables and a busy afternoon of orders (paid, live, QR, room service). Re-running
 * replaces the demo tenant and its users.
 */
export async function seedDemo(db: Db) {
  const password = await hashPassword(DEMO_PASSWORD);
  const people = [
    ...DEMO_STAFF,
    ...DEMO_EXTRA_HOUSEKEEPERS,
    { role: "manager" as const, ...PLATFORM_ADMIN, phone: null },
  ];
  const emails = people.map((p) => p.email);

  await db.delete(s.tenants).where(eq(s.tenants.id, DEMO_TENANT_ID));
  await db.delete(s.user).where(inArray(s.user.email, emails));

  const roleIds = new Map<RoleKey, string>();
  for (const r of await db.select().from(s.roles).where(isNull(s.roles.tenantId))) {
    if ((ROLE_KEYS as readonly string[]).includes(r.key)) roleIds.set(r.key as RoleKey, r.id);
  }

  const userIds: { id: string; role: RoleKey }[] = [];
  for (const p of people) {
    const id = `demo_${p.email.split("@")[0]!.replace(/\W/g, "_")}`;
    await db.insert(s.user).values({
      id,
      name: p.name,
      email: p.email,
      emailVerified: true,
      phoneNumber: p.phone,
      phoneNumberVerified: Boolean(p.phone),
      isPlatformAdmin: p.email === PLATFORM_ADMIN.email,
    });
    await db
      .insert(s.account)
      .values({ id: `${id}_cred`, accountId: id, providerId: "credential", userId: id, password });
    userIds.push({ id, role: p.role });
  }
  const ownerId = userIds.find((u) => u.role === "owner")!.id;

  const { propertyId } = await withTenant(
    { tenantId: DEMO_TENANT_ID, userId: ownerId },
    async (tx) => {
      await tx
        .insert(s.tenants)
        .values({ id: DEMO_TENANT_ID, name: DEMO_TENANT.name, slug: DEMO_TENANT.slug });
      const [subRow] = await tx
        .insert(s.subscriptions)
        .values({
          tenantId: DEMO_TENANT_ID,
          planCode: DEMO_TENANT.plan,
          status: "active",
          roomCount: 18,
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
        })
        .returning();
      // Paid history (placeholder prices) and the current period.
      await tx
        .update(s.subscriptions)
        .set(await seedDemoBilling(tx, { tenantId: DEMO_TENANT_ID, ownerUserId: ownerId }))
        .where(eq(s.subscriptions.id, subRow!.id));
      const [property] = await tx
        .insert(s.properties)
        .values({
          tenantId: DEMO_TENANT_ID,
          ...DEMO_TENANT.property,
          roomCount: 18,
          email: "frontdesk@azurebay.test",
          onboardingStep: "done",
          onboardingCompletedAt: new Date(),
        })
        .returning();
      for (const o of DEMO_TENANT.outlets) {
        await tx.insert(s.outlets).values({
          tenantId: DEMO_TENANT_ID,
          propertyId: property!.id,
          name: o.name,
          kind: o.kind,
        });
      }
      await seedRoomsAndRates(tx, { tenantId: DEMO_TENANT_ID, propertyId: property!.id });

      for (const u of userIds) {
        await tx
          .insert(s.memberships)
          .values({ tenantId: DEMO_TENANT_ID, userId: u.id, roleId: roleIds.get(u.role)! });
      }
      const idOf = (role: RoleKey) => userIds.find((u) => u.role === role)!.id;
      await seedCashbox(tx, {
        tenantId: DEMO_TENANT_ID,
        propertyId: property!.id,
        frontDeskUserId: idOf("front_desk"),
        managerUserId: idOf("manager"),
        ownerUserId: ownerId,
        cashierUserId: idOf("cashier"),
      });
      const housekeepers = userIds.filter((u) => u.role === "housekeeping").map((u) => u.id);
      await seedHousekeeping(tx, {
        tenantId: DEMO_TENANT_ID,
        propertyId: property!.id,
        managerUserId: idOf("manager"),
        housekeeperIds: [housekeepers[0]!, housekeepers[1]!, housekeepers[2]!],
        maintenanceUserId: idOf("maintenance"),
      });
      await seedRestaurant(tx, {
        tenantId: DEMO_TENANT_ID,
        propertyId: property!.id,
        waiterUserId: idOf("waiter"),
        managerUserId: idOf("restaurant_manager"),
        kitchenUserId: idOf("kitchen"),
        cashierUserId: idOf("cashier"),
      });
      await seedOperations(tx, {
        tenantId: DEMO_TENANT_ID,
        propertyId: property!.id,
        managerUserId: idOf("manager"),
      });
      await seedStaff(tx, {
        tenantId: DEMO_TENANT_ID,
        propertyId: property!.id,
        hrUserId: idOf("hr"),
        managerUserId: idOf("manager"),
      });
      await seedCommunication(tx, {
        tenantId: DEMO_TENANT_ID,
        propertyId: property!.id,
        ownerUserId: ownerId,
        frontDeskUserId: idOf("front_desk"),
      });
      await seedAi(tx, {
        tenantId: DEMO_TENANT_ID,
        propertyId: property!.id,
        ownerUserId: ownerId,
        housekeepingUserId: idOf("housekeeping"),
      });
      await tx.insert(s.auditLogs).values({
        tenantId: DEMO_TENANT_ID,
        actorUserId: ownerId,
        action: "seed.demo",
        entity: "tenant",
        entityId: DEMO_TENANT_ID,
      });
      return { propertyId: property!.id };
    },
    db,
  );

  await seedPlatformDemo(db);

  const [check] = await withTenant(
    { tenantId: DEMO_TENANT_ID },
    (tx) =>
      tx
        .select({ n: s.memberships.id })
        .from(s.memberships)
        .where(and(eq(s.memberships.tenantId, DEMO_TENANT_ID), eq(s.memberships.userId, ownerId))),
    db,
  );
  if (!check) throw new Error("Seed check failed: owner membership missing");
  return { tenantId: DEMO_TENANT_ID, propertyId, users: userIds.length };
}

const isMain = process.argv[1]?.endsWith("seed/index.ts");
if (isMain) {
  const ownerUrl = process.env.DATABASE_URL_OWNER;
  if (!ownerUrl) throw new Error("DATABASE_URL_OWNER is required to seed");
  await migrate(ownerUrl, process.env.DATABASE_URL);
  const { db, close } = createDb(ownerUrl);
  try {
    const result = await seedDemo(db);
    console.info(
      `Seeded ${DEMO_TENANT.name}: tenant ${result.tenantId}, property ${result.propertyId}, ${result.users} users.`,
    );
    console.info(
      `Sign in as owner@azurebay.test (or any role, see fixtures.ts) with password ${DEMO_PASSWORD}`,
    );
  } finally {
    await close();
  }
}

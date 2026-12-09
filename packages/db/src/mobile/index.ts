import { ROLE_PERMISSIONS, ROLE_KEYS, type Permission } from "@resovia/core";
import type { PushKind, PushLocale, PushParams } from "@resovia/core/mobile";
import { localDateTime } from "@resovia/core/staff";
import { and, asc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Db, Tx } from "../client";
import { pushDevices, pushOutbox, type PushPlatform, type PushStatus } from "../schema/mobile";
import { user } from "../schema/auth";
import { staffProfiles } from "../schema/staff";
import { type hkTasks } from "../schema/housekeeping";
import { rooms } from "../schema/rooms";
import { memberships, properties, roles } from "../schema/tenancy";

/*
 * Push notifications for the Resovia Staff app. Changes write to push_outbox in
 * their own transaction (enqueuePush); a sender in the API claims pending rows
 * and delivers them to the user's registered phones.
 */

export type PushTarget = {
  userId: string;
  propertyId?: string | null;
  kind: PushKind;
  params: PushParams;
  /** Opened by the app when the notification is tapped (e.g. { screen, id }). */
  data?: Record<string, string>;
};

export const enqueuePush = async (tx: Tx, tenantId: string, targets: PushTarget[]) => {
  if (targets.length === 0) return 0;
  await tx.insert(pushOutbox).values(
    targets.map((t) => ({
      tenantId,
      userId: t.userId,
      propertyId: t.propertyId ?? null,
      kind: t.kind,
      params: t.params,
      data: t.data ?? {},
    })),
  );
  return targets.length;
};

/** Active members of the tenant whose role has `permission` and who can see the property. */
export const membersWithPermission = async (
  tx: Tx,
  propertyId: string,
  permission: Permission,
  opts: { except?: string | null } = {},
): Promise<string[]> => {
  const keys = ROLE_KEYS.filter((k) => {
    const perms = ROLE_PERMISSIONS[k] as readonly string[];
    return perms.includes("*") || perms.includes(permission);
  });
  const rows = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .where(
      and(
        eq(memberships.status, "active"),
        inArray(roles.key, keys),
        or(
          isNull(memberships.propertyIds),
          sql`${propertyId}::uuid = any(${memberships.propertyIds})`,
        ),
        opts.except ? ne(memberships.userId, opts.except) : undefined,
      ),
    );
  return [...new Set(rows.map((r) => r.userId))];
};

/* ---------- devices ---------- */

export type DeviceInput = {
  token: string;
  platform: PushPlatform;
  locale: PushLocale;
  appVersion?: string | null;
};

/** Register (or refresh) this phone for the signed-in user. A token moves to whoever signed in last. */
export const registerPushDevice = async (
  tx: Tx,
  who: { tenantId: string; userId: string },
  input: DeviceInput,
) => {
  const now = new Date();
  const set = {
    userId: who.userId,
    platform: input.platform,
    locale: input.locale,
    appVersion: input.appVersion ?? null,
    lastSeenAt: now,
    disabledAt: null,
  };
  const [row] = await tx
    .insert(pushDevices)
    .values({ tenantId: who.tenantId, token: input.token, ...set })
    .onConflictDoUpdate({ target: [pushDevices.tenantId, pushDevices.token], set })
    .returning();
  return row!;
};

/** Sign-out: the phone stops getting this user's notifications. */
export const removePushDevice = async (tx: Tx, userId: string, token: string) => {
  const rows = await tx
    .delete(pushDevices)
    .where(and(eq(pushDevices.userId, userId), eq(pushDevices.token, token)))
    .returning({ id: pushDevices.id });
  return rows.length;
};

/* ---------- delivery ---------- */

export const MAX_PUSH_ATTEMPTS = 5;

/** Tenants with notifications waiting, across all tenants (SECURITY DEFINER lookup). */
export const pushPendingTenants = async (db: Db): Promise<string[]> => {
  const res = (await db.execute(
    sql`select tenant_id from app.push_pending_tenants(${MAX_PUSH_ATTEMPTS})`,
  )) as unknown as { rows: { tenant_id: string }[] };
  return res.rows.map((r) => r.tenant_id);
};

export type PendingPush = typeof pushOutbox.$inferSelect & {
  devices: { id: string; token: string; locale: PushLocale }[];
};

/**
 * Lock up to `limit` pending notifications of the current tenant (skipping
 * rows another sender holds) with the user's live devices.
 */
export const claimPendingPush = async (tx: Tx, limit = 100): Promise<PendingPush[]> => {
  const rows = await tx
    .select()
    .from(pushOutbox)
    .where(and(eq(pushOutbox.status, "pending"), lt(pushOutbox.attempts, MAX_PUSH_ATTEMPTS)))
    .orderBy(asc(pushOutbox.createdAt))
    .limit(limit)
    .for("update", { skipLocked: true });
  if (rows.length === 0) return [];
  const devices = await tx
    .select({
      id: pushDevices.id,
      userId: pushDevices.userId,
      token: pushDevices.token,
      locale: pushDevices.locale,
    })
    .from(pushDevices)
    .where(
      and(
        inArray(pushDevices.userId, [...new Set(rows.map((r) => r.userId))]),
        isNull(pushDevices.disabledAt),
      ),
    );
  return rows.map((r) => ({
    ...r,
    devices: devices
      .filter((d) => d.userId === r.userId)
      .map(({ id, token, locale }) => ({ id, token, locale })),
  }));
};

export const finishPush = async (
  tx: Tx,
  id: string,
  outcome: { status: Exclude<PushStatus, "pending"> } | { status: "pending"; error: string },
) => {
  const now = new Date();
  if (outcome.status === "pending") {
    await tx
      .update(pushOutbox)
      .set({
        attempts: sql`${pushOutbox.attempts} + 1`,
        lastError: outcome.error.slice(0, 500),
        status: sql`case when ${pushOutbox.attempts} + 1 >= ${MAX_PUSH_ATTEMPTS} then 'failed' else 'pending' end`,
      })
      .where(eq(pushOutbox.id, id));
    return;
  }
  await tx
    .update(pushOutbox)
    .set({
      status: outcome.status,
      attempts: sql`${pushOutbox.attempts} + 1`,
      sentAt: outcome.status === "sent" ? now : null,
    })
    .where(eq(pushOutbox.id, id));
};

/** The push service says the app was uninstalled or the token is stale. */
export const disablePushDevices = async (tx: Tx, deviceIds: string[]) => {
  if (deviceIds.length === 0) return;
  await tx
    .update(pushDevices)
    .set({ disabledAt: new Date() })
    .where(inArray(pushDevices.id, deviceIds));
};

/** A staff profile's display name (the login's name when linked). */
export const staffDisplayName = async (tx: Tx, staffId: string): Promise<string> => {
  const [row] = await tx
    .select({ fullName: staffProfiles.fullName, userName: user.name })
    .from(staffProfiles)
    .leftJoin(user, eq(user.id, staffProfiles.userId))
    .where(eq(staffProfiles.id, staffId));
  return row?.userName ?? row?.fullName ?? "";
};

type HkTaskRow = typeof hkTasks.$inferSelect;

/**
 * Notifications a housekeeping change causes: the new assignee hears about a
 * task given to them (not one they took themselves), and the assignee hears
 * when an inspection sends the room back.
 */
export const hkTaskPushTargets = async (
  tx: Tx,
  actorUserId: string,
  before: HkTaskRow | null,
  after: HkTaskRow,
): Promise<PushTarget[]> => {
  const out: Omit<PushTarget, "params">[] = [];
  const assignedNow =
    after.assignedTo !== null &&
    after.assignedTo !== actorUserId &&
    after.assignedTo !== (before?.assignedTo ?? null);
  const failed = before !== null && after.failCount > before.failCount && after.assignedTo !== null;
  if (assignedNow) {
    out.push({ userId: after.assignedTo!, kind: "hk_task_assigned" });
  }
  if (failed && after.assignedTo !== actorUserId) {
    out.push({ userId: after.assignedTo!, kind: "hk_inspection_failed" });
  }
  if (out.length === 0) return [];
  const [where] = await tx
    .select({ number: rooms.number, timeZone: properties.timezone })
    .from(rooms)
    .innerJoin(properties, eq(properties.id, rooms.propertyId))
    .where(eq(rooms.id, after.roomId));
  const room = where?.number ?? "";
  const due = localDateTime(where?.timeZone ?? "Asia/Dhaka", after.dueAt).clock;
  return out.map((t) => ({
    ...t,
    propertyId: after.propertyId,
    params: (t.kind === "hk_task_assigned"
      ? { room, task: after.taskType, due }
      : { room, note: after.inspectionNote ?? "" }) as PushParams,
    data: { screen: "hk_task", id: after.id },
  }));
};

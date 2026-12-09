import {
  isRoleKey,
  manualCategories,
  roleHasPermission,
  type CashboxKind,
  type CashCategory,
  type CashDirection,
  type CategoryTotal,
  type DenominationCount,
  type Permission,
} from "@resovia/core";
import type { IsoDate } from "@resovia/core/rates";
import { alias } from "drizzle-orm/pg-core";
import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import type { Tx } from "../client";
import { propertyToday } from "../bookings/context";
import { user } from "../schema/auth";
import { approvalPins, cashboxEntries, cashboxes, cashboxSessions } from "../schema/cashbox";
import { memberships, properties, roles } from "../schema/tenancy";
import { CashboxError } from "./errors";
import { totalsForSessions } from "./totals";

export type CashboxSummary = {
  id: string;
  kind: CashboxKind;
  name: string;
  outletId: string | null;
  isActive: boolean;
  session: {
    id: string;
    businessDate: IsoDate;
    openedAt: string;
    openedBy: { id: string; name: string };
    floatPaisa: number;
    expectedPaisa: number;
  } | null;
};

export type CashEntryView = {
  id: string;
  cashboxId: string;
  cashboxName: string;
  cashboxKind: CashboxKind;
  sessionId: string;
  businessDate: IsoDate;
  direction: CashDirection;
  category: CashCategory;
  amountPaisa: number;
  note: string | null;
  createdAt: string;
  createdBy: { id: string; name: string };
  reversesId: string | null;
  reversedBy: string | null;
  handoverId: string | null;
  sourceType: string | null;
  sourceId: string | null;
};

const iso = (d: Date | string) => (d instanceof Date ? d.toISOString() : d);

/** Every drawer on the property with its open session and expected cash. Front desk first. */
export const listCashboxes = async (tx: Tx, propertyId: string): Promise<CashboxSummary[]> => {
  const opener = alias(user, "opener");
  const rows = await tx
    .select({
      box: cashboxes,
      session: cashboxSessions,
      openerName: opener.name,
    })
    .from(cashboxes)
    .leftJoin(
      cashboxSessions,
      and(eq(cashboxSessions.cashboxId, cashboxes.id), eq(cashboxSessions.status, "open")),
    )
    .leftJoin(opener, eq(opener.id, cashboxSessions.openedBy))
    .where(eq(cashboxes.propertyId, propertyId))
    .orderBy(asc(cashboxes.kind), asc(cashboxes.name));
  const sessions = rows.flatMap((r) => (r.session ? [r.session] : []));
  const totals = await totalsForSessions(tx, sessions);
  return rows.map(({ box, session, openerName }) => ({
    id: box.id,
    kind: box.kind,
    name: box.name,
    outletId: box.outletId,
    isActive: box.isActive,
    session: session
      ? {
          id: session.id,
          businessDate: session.businessDate,
          openedAt: iso(session.openedAt),
          openedBy: { id: session.openedBy, name: openerName ?? "" },
          floatPaisa: session.openingFloatPaisa,
          expectedPaisa: totals.get(session.id)!.expectedPaisa,
        }
      : null,
  }));
};

type EntryRow = {
  e: typeof cashboxEntries.$inferSelect;
  cashboxName: string;
  cashboxKind: CashboxKind;
  businessDate: string;
  creatorName: string | null;
  reversedBy: string | null;
};

const toEntryView = (r: EntryRow): CashEntryView => ({
  id: r.e.id,
  cashboxId: r.e.cashboxId,
  cashboxName: r.cashboxName,
  cashboxKind: r.cashboxKind,
  sessionId: r.e.sessionId,
  businessDate: r.businessDate,
  direction: r.e.direction,
  category: r.e.category as CashCategory,
  amountPaisa: r.e.amountPaisa,
  note: r.e.note,
  createdAt: iso(r.e.createdAt),
  createdBy: { id: r.e.createdBy, name: r.creatorName ?? "" },
  reversesId: r.e.reversesId,
  reversedBy: r.reversedBy,
  handoverId: r.e.handoverId,
  sourceType: r.e.sourceType,
  sourceId: r.e.sourceId,
});

const entriesQuery = (tx: Tx, where: SQL | undefined) => {
  const creator = alias(user, "creator");
  return tx
    .select({
      e: cashboxEntries,
      cashboxName: cashboxes.name,
      cashboxKind: cashboxes.kind,
      businessDate: cashboxSessions.businessDate,
      creatorName: creator.name,
      reversedBy: sql<
        string | null
      >`(select r.id from cashbox_entries r where r.reverses_id = ${cashboxEntries.id} limit 1)`,
    })
    .from(cashboxEntries)
    .innerJoin(cashboxes, eq(cashboxes.id, cashboxEntries.cashboxId))
    .innerJoin(cashboxSessions, eq(cashboxSessions.id, cashboxEntries.sessionId))
    .leftJoin(creator, eq(creator.id, cashboxEntries.createdBy))
    .where(where);
};

export type CashboxToday = {
  businessDate: IsoDate;
  varianceLimitPaisa: number;
  cashboxes: CashboxSummary[];
  /** The drawer this view is about; null when the property has none yet. */
  cashbox: CashboxSummary | null;
  totals: {
    floatPaisa: number;
    cashInPaisa: number;
    cashOutPaisa: number;
    expectedPaisa: number;
    cameFrom: CategoryTotal[];
    went: CategoryTotal[];
  } | null;
  /** Sum of expected cash in every open drawer on the property. */
  cashOnPropertyPaisa: number;
  movements: CashEntryView[];
  /** Counted cash at the last close: the usual next opening float. */
  lastCountedPaisa: number | null;
  categories: { in: CashCategory[]; out: CashCategory[] };
};

/** Everything the "Today" tab shows for one drawer (front desk by default). */
export const getCashboxToday = async (
  tx: Tx,
  propertyId: string,
  cashboxId?: string,
): Promise<CashboxToday> => {
  const [property] = await tx
    .select({ limit: properties.cashVarianceLimitPaisa })
    .from(properties)
    .where(eq(properties.id, propertyId));
  if (!property) throw new CashboxError("not_found", "Property not found.");
  const businessDate = await propertyToday(tx, propertyId);
  const all = await listCashboxes(tx, propertyId);
  const cashbox = cashboxId
    ? all.find((b) => b.id === cashboxId)
    : (all.find((b) => b.kind === "front_desk") ?? all[0]);
  if (cashboxId && !cashbox) throw new CashboxError("not_found", "Cashbox not found.");

  const cashOnPropertyPaisa = all.reduce((a, b) => a + (b.session?.expectedPaisa ?? 0), 0);
  let totals: CashboxToday["totals"] = null;
  let movements: CashEntryView[] = [];
  if (cashbox?.session) {
    const t = await totalsForSessions(tx, [
      { id: cashbox.session.id, openingFloatPaisa: cashbox.session.floatPaisa },
    ]);
    totals = t.get(cashbox.session.id)!;
    movements = (
      await entriesQuery(tx, eq(cashboxEntries.sessionId, cashbox.session.id)).orderBy(
        desc(cashboxEntries.createdAt),
        desc(cashboxEntries.id),
      )
    ).map(toEntryView);
  }
  let lastCountedPaisa: number | null = null;
  if (cashbox) {
    const [last] = await tx
      .select({ counted: cashboxSessions.countedPaisa })
      .from(cashboxSessions)
      .where(and(eq(cashboxSessions.cashboxId, cashbox.id), eq(cashboxSessions.status, "closed")))
      .orderBy(desc(cashboxSessions.closedAt))
      .limit(1);
    lastCountedPaisa = last?.counted ?? null;
  }
  return {
    businessDate,
    varianceLimitPaisa: property.limit,
    cashboxes: all,
    cashbox: cashbox ?? null,
    totals,
    cashOnPropertyPaisa,
    movements,
    lastCountedPaisa,
    categories: cashbox
      ? { in: manualCategories(cashbox.kind, "in"), out: manualCategories(cashbox.kind, "out") }
      : { in: [], out: [] },
  };
};

export type MovementFilters = {
  cashboxId?: string;
  /** Business dates of the drawer day, inclusive. */
  from?: IsoDate;
  to?: IsoDate;
  direction?: CashDirection;
  category?: CashCategory;
  q?: string;
  page?: number;
  pageSize?: number;
};

export const listCashMovements = async (tx: Tx, propertyId: string, f: MovementFilters = {}) => {
  const page = Math.max(1, f.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, f.pageSize ?? 50));
  const conds: SQL[] = [eq(cashboxEntries.propertyId, propertyId)];
  if (f.cashboxId) conds.push(eq(cashboxEntries.cashboxId, f.cashboxId));
  if (f.from) conds.push(sql`${cashboxSessions.businessDate} >= ${f.from}`);
  if (f.to) conds.push(sql`${cashboxSessions.businessDate} <= ${f.to}`);
  if (f.direction) conds.push(eq(cashboxEntries.direction, f.direction));
  if (f.category) conds.push(eq(cashboxEntries.category, f.category));
  if (f.q?.trim()) conds.push(sql`${cashboxEntries.note} ilike ${`%${f.q.trim()}%`}`);
  const where = and(...conds);
  const rows = await entriesQuery(tx, where)
    .orderBy(desc(cashboxEntries.createdAt), desc(cashboxEntries.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const [count] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      net: sql<number>`coalesce(sum(case when ${cashboxEntries.direction} = 'in' then ${cashboxEntries.amountPaisa} else -${cashboxEntries.amountPaisa} end), 0)::bigint`,
    })
    .from(cashboxEntries)
    .innerJoin(cashboxSessions, eq(cashboxSessions.id, cashboxEntries.sessionId))
    .where(where);
  return {
    page,
    pageSize,
    total: count?.n ?? 0,
    netPaisa: Number(count?.net ?? 0),
    items: rows.map(toEntryView),
  };
};

export type ClosedDay = {
  id: string;
  cashboxId: string;
  cashboxName: string;
  cashboxKind: CashboxKind;
  businessDate: IsoDate;
  openedAt: string;
  openedBy: string;
  closedAt: string;
  closedBy: string;
  floatPaisa: number;
  expectedPaisa: number;
  countedPaisa: number;
  variancePaisa: number;
  denominations: DenominationCount;
  note: string | null;
  approvedBy: string | null;
};

export const listClosedDays = async (
  tx: Tx,
  propertyId: string,
  f: { cashboxId?: string; from?: IsoDate; to?: IsoDate; page?: number; pageSize?: number } = {},
) => {
  const page = Math.max(1, f.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, f.pageSize ?? 30));
  const opener = alias(user, "opener");
  const closer = alias(user, "closer");
  const approver = alias(user, "approver");
  const conds: SQL[] = [
    eq(cashboxSessions.propertyId, propertyId),
    eq(cashboxSessions.status, "closed"),
  ];
  if (f.cashboxId) conds.push(eq(cashboxSessions.cashboxId, f.cashboxId));
  if (f.from) conds.push(sql`${cashboxSessions.businessDate} >= ${f.from}`);
  if (f.to) conds.push(sql`${cashboxSessions.businessDate} <= ${f.to}`);
  const where = and(...conds);
  const rows = await tx
    .select({
      s: cashboxSessions,
      cashboxName: cashboxes.name,
      cashboxKind: cashboxes.kind,
      opener: opener.name,
      closer: closer.name,
      approver: approver.name,
    })
    .from(cashboxSessions)
    .innerJoin(cashboxes, eq(cashboxes.id, cashboxSessions.cashboxId))
    .leftJoin(opener, eq(opener.id, cashboxSessions.openedBy))
    .leftJoin(closer, eq(closer.id, cashboxSessions.closedBy))
    .leftJoin(approver, eq(approver.id, cashboxSessions.approvedBy))
    .where(where)
    .orderBy(desc(cashboxSessions.businessDate), desc(cashboxSessions.closedAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  const [count] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      variance: sql<number>`coalesce(sum(${cashboxSessions.variancePaisa}), 0)::bigint`,
    })
    .from(cashboxSessions)
    .where(where);
  const items: ClosedDay[] = rows.map((r) => ({
    id: r.s.id,
    cashboxId: r.s.cashboxId,
    cashboxName: r.cashboxName,
    cashboxKind: r.cashboxKind,
    businessDate: r.s.businessDate,
    openedAt: iso(r.s.openedAt),
    openedBy: r.opener ?? "",
    closedAt: iso(r.s.closedAt!),
    closedBy: r.closer ?? "",
    floatPaisa: r.s.openingFloatPaisa,
    expectedPaisa: r.s.expectedPaisa!,
    countedPaisa: r.s.countedPaisa!,
    variancePaisa: r.s.variancePaisa!,
    denominations: r.s.denominations ?? {},
    note: r.s.closeNote,
    approvedBy: r.approver,
  }));
  return {
    page,
    pageSize,
    total: count?.n ?? 0,
    totalVariancePaisa: Number(count?.variance ?? 0),
    items,
  };
};

/** People who can approve a cash difference on this property, and whether they have a PIN. */
export const listCashApprovers = async (
  tx: Tx,
  propertyId: string,
  permission: Permission = "cashbox:approve",
) => {
  const rows = await tx
    .select({
      userId: memberships.userId,
      name: user.name,
      roleKey: roles.key,
      propertyIds: memberships.propertyIds,
      hasPin: sql<boolean>`${approvalPins.userId} is not null`,
    })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .innerJoin(user, eq(user.id, memberships.userId))
    .leftJoin(approvalPins, eq(approvalPins.userId, memberships.userId))
    .where(eq(memberships.status, "active"))
    .orderBy(asc(user.name));
  return rows
    .filter(
      (r) =>
        isRoleKey(r.roleKey) &&
        roleHasPermission(r.roleKey, permission) &&
        (!r.propertyIds || r.propertyIds.includes(propertyId)),
    )
    .map((r) => ({ userId: r.userId, name: r.name, role: r.roleKey, hasPin: r.hasPin }));
};

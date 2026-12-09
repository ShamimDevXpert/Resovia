import { effectiveLines } from "@resovia/core/folio";
import {
  auditWindow,
  isAuditTime,
  isNoShow,
  openBusinessDate,
  NIGHT_AUDIT_ACTOR,
  postedKey,
  roomNightsToPost,
  type InHouseLine,
  type NightAuditSummary,
} from "@resovia/core/night-audit";
import { addDays, type IsoDate } from "@resovia/core/rates";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Db, Tx } from "../client";
import { appendEvent } from "../bookings/context";
import { changeBookingStatus } from "../bookings/status";
import { ensureFolio, loadBillingSettings, postCharges, toFolioLine } from "../folios/context";
import { createStayOverTasks } from "../housekeeping/tasks";
import { getDayFigures } from "../reports/index";
import { bookingRooms, bookings, guests } from "../schema/bookings";
import { cashboxes, cashboxSessions } from "../schema/cashbox";
import { folioLines, folios } from "../schema/folios";
import { nightAuditRuns } from "../schema/night-audit";
import { rooms } from "../schema/rooms";
import { auditLogs, memberships, properties, roles } from "../schema/tenancy";
import { user } from "../schema/auth";

export type AuditCtx = { tenantId: string; userId?: string | null; now?: Date };

export class NightAuditError extends Error {
  constructor(
    public code: "not_found" | "not_due" | "in_progress" | "invalid_request",
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** A run still marked running after this long is treated as crashed and may be retried. */
const STALE_RUN_MS = 15 * 60_000;

const rows = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;

/**
 * Properties whose audit is due, across every tenant (the scheduler runs
 * before a tenant is chosen). Uses the SECURITY DEFINER app.night_audit_due,
 * which returns ids and the date to close only.
 */
export const findDueAudits = async (db: Db, now = new Date()) =>
  rows<{ tenant_id: string; property_id: string; business_date: string }>(
    await db.execute(
      sql`select tenant_id, property_id, to_char(business_date, 'YYYY-MM-DD') as business_date from app.night_audit_due(${now.toISOString()}::timestamptz)`,
    ),
  ).map((r) => ({
    tenantId: r.tenant_id,
    propertyId: r.property_id,
    businessDate: r.business_date,
  }));

const loadProperty = async (tx: Tx, propertyId: string) => {
  const [p] = await tx
    .select({
      id: properties.id,
      name: properties.name,
      timezone: properties.timezone,
      businessDate: properties.businessDate,
      nightAuditTime: properties.nightAuditTime,
      dailyReportEmail: properties.dailyReportEmail,
    })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .for("update");
  if (!p) throw new NightAuditError("not_found", "Property not found.");
  return p;
};

/** Where the property stands: open date, the next date to close and when, last runs. */
export const getAuditStatus = async (tx: Tx, propertyId: string, now = new Date()) => {
  const [p] = await tx
    .select({
      timezone: properties.timezone,
      businessDate: properties.businessDate,
      nightAuditTime: properties.nightAuditTime,
      dailyReportEmail: properties.dailyReportEmail,
    })
    .from(properties)
    .where(eq(properties.id, propertyId));
  if (!p) throw new NightAuditError("not_found", "Property not found.");
  const window = auditWindow({
    businessDate: p.businessDate,
    timeZone: p.timezone,
    auditTime: p.nightAuditTime,
    now,
  });
  const runs = await tx
    .select()
    .from(nightAuditRuns)
    .where(eq(nightAuditRuns.propertyId, propertyId))
    .orderBy(desc(nightAuditRuns.businessDate))
    .limit(30);
  return {
    timeZone: p.timezone,
    openBusinessDate: openBusinessDate({ businessDate: p.businessDate, timeZone: p.timezone, now }),
    closing: window.closing,
    due: window.due,
    dueFrom: window.dueFrom,
    auditTime: p.nightAuditTime,
    dailyReportEmail: p.dailyReportEmail,
    runs: runs.map((r) => ({
      id: r.id,
      businessDate: r.businessDate,
      status: r.status,
      trigger: r.trigger,
      triggeredBy: r.triggeredBy,
      attempts: r.attempts,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      summary: r.summary ?? null,
      error: r.error,
      emailedAt: r.emailedAt?.toISOString() ?? null,
    })),
  };
};
export type AuditStatus = Awaited<ReturnType<typeof getAuditStatus>>;

export const updateAuditSettings = async (
  tx: Tx,
  propertyId: string,
  input: { auditTime?: string; dailyReportEmail?: boolean },
) => {
  if (input.auditTime !== undefined && !isAuditTime(input.auditTime)) {
    throw new NightAuditError("invalid_request", "Use a 24-hour time like 02:00.");
  }
  const [row] = await tx
    .update(properties)
    .set({
      ...(input.auditTime !== undefined ? { nightAuditTime: input.auditTime } : {}),
      ...(input.dailyReportEmail !== undefined ? { dailyReportEmail: input.dailyReportEmail } : {}),
      updatedAt: new Date(),
    })
    .where(eq(properties.id, propertyId))
    .returning({
      auditTime: properties.nightAuditTime,
      dailyReportEmail: properties.dailyReportEmail,
    });
  if (!row) throw new NightAuditError("not_found", "Property not found.");
  return row;
};

type RunInput = {
  propertyId: string;
  trigger: "schedule" | "manual";
  /** The date the caller expects to close. A mismatch (already closed) returns the existing run. */
  businessDate?: IsoDate;
};

export type NightAuditResult =
  | { outcome: "completed"; runId: string; summary: NightAuditSummary; emailedAt: string | null }
  | {
      outcome: "already_done";
      runId: string;
      summary: NightAuditSummary;
      emailedAt: string | null;
    };

/**
 * Close one business date for a property, in the caller's transaction (run it
 * inside withTenant). Idempotent per business date: the night_audit_runs row
 * is claimed first, so a second call for a closed date returns the first
 * result and changes nothing.
 *
 * Steps, in order:
 * 1. Room nights: check-in already posts every night of the stay, so this only
 *    posts nights of in-house stays with no effective room charge for the date
 *    (an extension, or a reversed charge). Room revenue in reports always
 *    comes from the stay lines, so it never double counts either way.
 * 2. No-shows: confirmed bookings whose arrival day is the closed date or earlier.
 * 3. Stay-over cleaning tasks for the next business date (Housekeeping seam).
 * 4. Warnings: cashboxes still open on or before the date, guests due out but
 *    still checked in, tentative bookings whose arrival day passed.
 * 5. Day figures, the summary, and the business date rolls to the next day.
 */
export const runNightAudit = async (
  tx: Tx,
  ctx: AuditCtx,
  input: RunInput,
): Promise<NightAuditResult> => {
  const now = ctx.now ?? new Date();
  const actor = ctx.userId ?? NIGHT_AUDIT_ACTOR;
  const p = await loadProperty(tx, input.propertyId); // row lock: one audit per property at a time
  const window = auditWindow({
    businessDate: p.businessDate,
    timeZone: p.timezone,
    auditTime: p.nightAuditTime,
    now,
  });
  const date = window.closing;

  if (input.businessDate && input.businessDate < date) {
    const [done] = await tx
      .select()
      .from(nightAuditRuns)
      .where(
        and(
          eq(nightAuditRuns.propertyId, p.id),
          eq(nightAuditRuns.businessDate, input.businessDate),
        ),
      );
    if (done?.status === "completed" && done.summary) {
      return {
        outcome: "already_done",
        runId: done.id,
        summary: done.summary,
        emailedAt: done.emailedAt?.toISOString() ?? null,
      };
    }
    throw new NightAuditError("invalid_request", `${input.businessDate} is already closed.`);
  }
  if (input.businessDate && input.businessDate > date) {
    throw new NightAuditError("not_due", `The open business date is ${date}.`, { closing: date });
  }
  if (!window.due) {
    throw new NightAuditError(
      "not_due",
      `The night audit for ${date} can run from ${window.dueFrom.time} on ${window.dueFrom.date}.`,
      { closing: date, dueFrom: window.dueFrom },
    );
  }

  // Claim the date. A completed run is returned as is; a failed or crashed run is retried.
  const [existing] = await tx
    .select()
    .from(nightAuditRuns)
    .where(and(eq(nightAuditRuns.propertyId, p.id), eq(nightAuditRuns.businessDate, date)));
  if (existing?.status === "completed" && existing.summary) {
    return {
      outcome: "already_done",
      runId: existing.id,
      summary: existing.summary,
      emailedAt: existing.emailedAt?.toISOString() ?? null,
    };
  }
  if (
    existing?.status === "running" &&
    now.getTime() - existing.startedAt.getTime() < STALE_RUN_MS
  ) {
    throw new NightAuditError("in_progress", `The night audit for ${date} is already running.`);
  }
  let runId: string;
  if (existing) {
    await tx
      .update(nightAuditRuns)
      .set({
        status: "running",
        trigger: input.trigger,
        triggeredBy: actor,
        attempts: sql`${nightAuditRuns.attempts} + 1`,
        startedAt: now,
        finishedAt: null,
        error: null,
      })
      .where(eq(nightAuditRuns.id, existing.id));
    runId = existing.id;
  } else {
    const [created] = await tx
      .insert(nightAuditRuns)
      .values({
        tenantId: ctx.tenantId,
        propertyId: p.id,
        businessDate: date,
        trigger: input.trigger,
        triggeredBy: actor,
        startedAt: now,
      })
      .returning({ id: nightAuditRuns.id });
    runId = created!.id;
  }
  const opCtx = { tenantId: ctx.tenantId, userId: actor, now };

  // 1. Room nights for in-house stays.
  const inHouse = await tx
    .select({
      bookingId: bookings.id,
      bookingRoomId: bookingRooms.id,
      checkIn: bookingRooms.checkIn,
      checkOut: bookingRooms.checkOut,
      nightlyRates: bookingRooms.nightlyRates,
      roomNumber: rooms.number,
    })
    .from(bookingRooms)
    .innerJoin(bookings, eq(bookings.id, bookingRooms.bookingId))
    .leftJoin(rooms, eq(rooms.id, bookingRooms.roomId))
    .where(
      and(
        eq(bookingRooms.propertyId, p.id),
        eq(bookings.status, "checked_in"),
        sql`${bookingRooms.checkIn} <= ${date}::date`,
        sql`${bookingRooms.checkOut} > ${date}::date`,
      ),
    );
  let postedCount = 0;
  let postedAmount = 0;
  if (inHouse.length > 0) {
    const settings = await loadBillingSettings(tx, p.id);
    const bookingIds = [...new Set(inHouse.map((l) => l.bookingId))];
    const lineRows = await tx
      .select({ line: folioLines, bookingId: folios.bookingId })
      .from(folioLines)
      .innerJoin(folios, eq(folios.id, folioLines.folioId))
      .where(inArray(folios.bookingId, bookingIds));
    const effective = new Set(
      effectiveLines(lineRows.map((r) => toFolioLine(r.line))).map((l) => l.id),
    );
    const posted = new Set(
      lineRows
        .filter(
          (r) =>
            r.line.kind === "room" &&
            effective.has(r.line.id) &&
            r.line.bookingRoomId &&
            r.line.serviceDate,
        )
        .map((r) => postedKey(r.line.bookingRoomId!, r.line.serviceDate!)),
    );
    const lines: InHouseLine[] = inHouse.map((l) => ({
      bookingRoomId: l.bookingRoomId,
      checkIn: l.checkIn,
      checkOut: l.checkOut,
      nightlyRates: l.nightlyRates,
    }));
    for (const charge of roomNightsToPost(lines, posted, date)) {
      const line = inHouse.find((l) => l.bookingRoomId === charge.bookingRoomId)!;
      const folio = await ensureFolio(tx, opCtx, p.id, line.bookingId);
      if (folio.status !== "open") continue;
      await postCharges(
        tx,
        opCtx,
        folio,
        [
          {
            kind: "room",
            description: `Room ${line.roomNumber ?? "-"}, night of ${date}`,
            amount: charge.amount,
            serviceDate: date,
            serviceCharge: true,
            vat: true,
            bookingRoomId: charge.bookingRoomId,
            reason: "Posted by night audit",
          },
        ],
        settings.rates,
      );
      postedCount += 1;
      postedAmount += charge.amount;
    }
  }

  // 2. No-shows.
  const arriving = await tx
    .select({
      id: bookings.id,
      code: bookings.code,
      status: bookings.status,
      checkIn: bookings.checkIn,
      version: bookings.version,
    })
    .from(bookings)
    .where(
      and(
        eq(bookings.propertyId, p.id),
        eq(bookings.status, "confirmed"),
        sql`${bookings.checkIn} <= ${date}::date`,
      ),
    );
  const noShows: string[] = [];
  for (const b of arriving.filter((b) => isNoShow(b, date))) {
    await changeBookingStatus(
      tx,
      { propertyId: p.id, bookingId: b.id, status: "no_show", expectedVersion: b.version },
      opCtx,
    );
    noShows.push(b.code);
  }

  // 3. Stay-over tasks for the next business date.
  const next = addDays(date, 1);
  const stayOver = await createStayOverTasks(
    tx,
    { tenantId: ctx.tenantId, userId: actor },
    {
      propertyId: p.id,
      businessDate: next,
    },
  );

  // 4. Warnings.
  const openBoxes = await tx
    .select({
      name: cashboxes.name,
      businessDate: cashboxSessions.businessDate,
      openedBy: user.name,
    })
    .from(cashboxSessions)
    .innerJoin(cashboxes, eq(cashboxes.id, cashboxSessions.cashboxId))
    .leftJoin(user, eq(user.id, cashboxSessions.openedBy))
    .where(
      and(
        eq(cashboxSessions.propertyId, p.id),
        eq(cashboxSessions.status, "open"),
        sql`${cashboxSessions.businessDate} <= ${date}::date`,
      ),
    );
  const guestOf = (status: "checked_in" | "tentative", cond: ReturnType<typeof sql>) =>
    tx
      .select({ code: bookings.code, guest: guests.fullName })
      .from(bookings)
      .innerJoin(guests, eq(guests.id, bookings.guestId))
      .where(and(eq(bookings.propertyId, p.id), eq(bookings.status, status), cond))
      .orderBy(bookings.code)
      .limit(50);
  const dueOut = await guestOf("checked_in", sql`${bookings.checkOut} <= ${date}::date`);
  const unconfirmed = await guestOf("tentative", sql`${bookings.checkIn} <= ${date}::date`);

  // 5. Figures, summary, roll the date.
  const day = await getDayFigures(tx, {
    propertyId: p.id,
    date,
    openDate: date,
    timeZone: p.timezone,
  });
  const summary: NightAuditSummary = {
    businessDate: date,
    nextBusinessDate: next,
    propertyName: p.name,
    timeZone: p.timezone,
    roomCharges: { inHouseLines: inHouse.length, posted: postedCount, amountPaisa: postedAmount },
    noShows: { count: noShows.length, codes: noShows },
    stayOverTasks: { created: stayOver.created.length },
    openCashboxes: openBoxes.map((b) => ({
      name: b.name,
      businessDate: b.businessDate,
      openedBy: b.openedBy ?? "-",
    })),
    warnings: { dueOutNotCheckedOut: dueOut, unconfirmedArrivals: unconfirmed },
    day,
  };

  await tx
    .update(properties)
    .set({ businessDate: next, updatedAt: now })
    .where(eq(properties.id, p.id));
  await tx
    .update(nightAuditRuns)
    .set({ status: "completed", finishedAt: now, summary })
    .where(eq(nightAuditRuns.id, runId));
  await tx.insert(auditLogs).values({
    tenantId: ctx.tenantId,
    propertyId: p.id,
    actorUserId: actor,
    action: "night_audit.completed",
    entity: "night_audit_run",
    entityId: runId,
    before: { businessDate: date },
    after: {
      businessDate: next,
      roomNightsPosted: postedCount,
      noShows: noShows.length,
      stayOverTasks: stayOver.created.length,
      openCashboxes: openBoxes.length,
    },
  });
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    propertyId: p.id,
    topic: "night_audit.completed",
    entityId: runId,
    actorUserId: actor,
  });
  return { outcome: "completed", runId, summary, emailedAt: null };
};

/** Record a failed attempt (in its own transaction, after the audit's rolled back). */
export const recordAuditFailure = async (
  tx: Tx,
  ctx: AuditCtx,
  input: {
    propertyId: string;
    businessDate: IsoDate;
    trigger: "schedule" | "manual";
    error: string;
  },
) => {
  const now = ctx.now ?? new Date();
  await tx
    .insert(nightAuditRuns)
    .values({
      tenantId: ctx.tenantId,
      propertyId: input.propertyId,
      businessDate: input.businessDate,
      status: "failed",
      trigger: input.trigger,
      triggeredBy: ctx.userId ?? NIGHT_AUDIT_ACTOR,
      startedAt: now,
      finishedAt: now,
      error: input.error.slice(0, 2000),
    })
    .onConflictDoUpdate({
      target: [nightAuditRuns.tenantId, nightAuditRuns.propertyId, nightAuditRuns.businessDate],
      set: {
        status: "failed",
        finishedAt: now,
        error: input.error.slice(0, 2000),
        attempts: sql`${nightAuditRuns.attempts} + 1`,
      },
      setWhere: sql`${nightAuditRuns.status} <> 'completed'`,
    });
};

/** Owners (and managers when no owner has an email) who receive the daily report, with their language. */
export const reportRecipients = async (tx: Tx, propertyId: string) => {
  const people = await tx
    .select({
      email: user.email,
      name: user.name,
      locale: user.locale,
      role: roles.key,
      propertyIds: memberships.propertyIds,
    })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .innerJoin(user, eq(user.id, memberships.userId))
    .where(and(eq(memberships.status, "active"), inArray(roles.key, ["owner", "manager"])));
  const here = people.filter(
    (m) => m.email && (m.propertyIds === null || m.propertyIds.includes(propertyId)),
  );
  const owners = here.filter((m) => m.role === "owner");
  return (owners.length ? owners : here).map((m) => ({
    email: m.email,
    name: m.name,
    locale: (m.locale === "bn" ? "bn" : "en") as "en" | "bn",
  }));
};

export const markReportEmailed = async (
  tx: Tx,
  runId: string,
  recipients: string[],
  now = new Date(),
) => {
  await tx
    .update(nightAuditRuns)
    .set({ emailedAt: now, emailRecipients: recipients })
    .where(eq(nightAuditRuns.id, runId));
};

export const getAuditRun = async (tx: Tx, runId: string) => {
  const [run] = await tx.select().from(nightAuditRuns).where(eq(nightAuditRuns.id, runId));
  return run ?? null;
};

/** Open cashbox days before today's business date (dashboard priority). */
export const staleOpenCashboxes = async (tx: Tx, propertyId: string, openDate: IsoDate) =>
  tx
    .select({
      id: cashboxSessions.id,
      name: cashboxes.name,
      businessDate: cashboxSessions.businessDate,
    })
    .from(cashboxSessions)
    .innerJoin(cashboxes, eq(cashboxes.id, cashboxSessions.cashboxId))
    .where(
      and(
        eq(cashboxSessions.propertyId, propertyId),
        eq(cashboxSessions.status, "open"),
        lt(cashboxSessions.businessDate, openDate),
      ),
    );

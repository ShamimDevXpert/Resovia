import { formatTaka } from "@resovia/core";
import {
  checkTemplate,
  dedupeKey,
  DEFAULT_AUTOMATIONS,
  dueAt,
  isSendable,
  localeFor,
  MESSAGE_CHANNELS,
  MESSAGE_EVENTS,
  MESSAGE_LOCALES,
  OFFSET_LIMITS,
  recipientFor,
  renderTemplate,
  STALE_AFTER_HOURS,
  templateFor,
  type AutomationSettings,
  type DeliveryStatus,
  type MessageChannel,
  type MessageEvent,
  type MessageLocale,
  type TemplateVars,
} from "@resovia/core/messaging";
import { addDays, diffDays, todayIn } from "@resovia/core/rates";
import { siteUrl } from "@resovia/core/website";
import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import type { Db, Tx } from "../client";
import { bookingRooms, bookings, guests, payments } from "../schema/bookings";
import {
  communicationSettings,
  messageAutomations,
  messageDeliveries,
  messageTemplates,
  websites,
  type DeliveryKind,
} from "../schema/communication";
import { roomTypes } from "../schema/rooms";
import { properties } from "../schema/tenancy";
import { ensurePortalToken } from "./chat";
import { CommsError, formatStayDate, loadProperty, zonedInstant, type CommsActor } from "./common";
import { ensureReviewRequest } from "./reviews";

/** Where links in messages point. `appUrl` serves /stay and /review pages. */
export type MessageLinks = { appUrl: string; rootDomain: string };

/* ---------- settings ---------- */

export const getDefaultLocale = async (tx: Tx, propertyId: string): Promise<MessageLocale> => {
  const [row] = await tx
    .select()
    .from(communicationSettings)
    .where(eq(communicationSettings.propertyId, propertyId));
  return row?.defaultLocale ?? "en";
};

export const setDefaultLocale = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  locale: MessageLocale,
) => {
  await loadProperty(tx, propertyId);
  await tx
    .insert(communicationSettings)
    .values({
      tenantId: actor.tenantId,
      propertyId,
      defaultLocale: locale,
      updatedBy: actor.userId,
    })
    .onConflictDoUpdate({
      target: [communicationSettings.tenantId, communicationSettings.propertyId],
      set: { defaultLocale: locale, updatedBy: actor.userId, updatedAt: new Date() },
    });
  return { defaultLocale: locale };
};

/* ---------- templates ---------- */

export const listTemplates = async (tx: Tx, propertyId: string) => {
  const saved = await tx
    .select()
    .from(messageTemplates)
    .where(eq(messageTemplates.propertyId, propertyId));
  const out = [];
  for (const event of MESSAGE_EVENTS) {
    for (const channel of MESSAGE_CHANNELS) {
      for (const locale of MESSAGE_LOCALES) {
        const t = templateFor(event, channel, locale, saved);
        const row = saved.find(
          (s) => s.event === event && s.channel === channel && s.locale === locale,
        );
        out.push({
          event,
          channel,
          locale,
          subject: t.subject,
          body: t.body,
          custom: t.custom,
          updatedAt: row?.updatedAt.toISOString() ?? null,
        });
      }
    }
  }
  return out;
};

export const saveTemplate = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  input: {
    event: MessageEvent;
    channel: MessageChannel;
    locale: MessageLocale;
    subject: string | null;
    body: string;
  },
) => {
  await loadProperty(tx, propertyId);
  const subject = input.channel === "email" ? (input.subject?.trim() ?? null) : null;
  const body = input.body.replace(/\r\n/g, "\n").trim();
  const problem = checkTemplate(input.channel, { subject, body });
  if (problem) throw new CommsError("template_invalid", templateProblemText(problem), problem);
  const [row] = await tx
    .insert(messageTemplates)
    .values({
      tenantId: actor.tenantId,
      propertyId,
      event: input.event,
      channel: input.channel,
      locale: input.locale,
      subject,
      body,
      updatedBy: actor.userId,
    })
    .onConflictDoUpdate({
      target: [
        messageTemplates.tenantId,
        messageTemplates.propertyId,
        messageTemplates.event,
        messageTemplates.channel,
        messageTemplates.locale,
      ],
      set: { subject, body, updatedBy: actor.userId, updatedAt: new Date() },
    })
    .returning();
  return { event: row!.event, channel: row!.channel, locale: row!.locale, custom: true };
};

const templateProblemText = (p: NonNullable<ReturnType<typeof checkTemplate>>): string => {
  switch (p.code) {
    case "empty":
      return "Write the message first.";
    case "too_long":
      return `Keep the message under ${p.max} characters.`;
    case "subject_required":
      return "An email needs a subject.";
    case "unknown_placeholder":
      return `Unknown placeholder: ${p.names.map((n) => `{{${n}}}`).join(", ")}.`;
    case "too_many_segments":
      return `This SMS would be ${p.segments} parts; keep it to ${p.max} or fewer.`;
  }
};

export const resetTemplate = async (
  tx: Tx,
  propertyId: string,
  key: { event: MessageEvent; channel: MessageChannel; locale: MessageLocale },
) => {
  await tx
    .delete(messageTemplates)
    .where(
      and(
        eq(messageTemplates.propertyId, propertyId),
        eq(messageTemplates.event, key.event),
        eq(messageTemplates.channel, key.channel),
        eq(messageTemplates.locale, key.locale),
      ),
    );
  return { ...key, custom: false };
};

/* ---------- automations ---------- */

export type AutomationView = AutomationSettings & {
  event: MessageEvent;
  enabledAt: string | null;
  limits: { min: number; max: number };
};

export const listAutomations = async (tx: Tx, propertyId: string): Promise<AutomationView[]> => {
  const rows = await tx
    .select()
    .from(messageAutomations)
    .where(eq(messageAutomations.propertyId, propertyId));
  return MESSAGE_EVENTS.map((event) => {
    const row = rows.find((r) => r.event === event);
    const d = DEFAULT_AUTOMATIONS[event];
    return {
      event,
      enabled: row?.enabled ?? d.enabled,
      channels: row?.channels ?? d.channels,
      offset: row?.offset ?? d.offset,
      sendTime: row?.sendTime ?? d.sendTime,
      enabledAt: row?.enabledAt?.toISOString() ?? null,
      limits: OFFSET_LIMITS[event],
    };
  });
};

export const saveAutomation = async (
  tx: Tx,
  actor: CommsActor,
  propertyId: string,
  event: MessageEvent,
  input: AutomationSettings,
  now = new Date(),
) => {
  await loadProperty(tx, propertyId);
  const limits = OFFSET_LIMITS[event];
  if (input.offset < limits.min || input.offset > limits.max) {
    throw new CommsError(
      "invalid_request",
      `Choose a timing between ${limits.min} and ${limits.max}.`,
    );
  }
  if (input.enabled && input.channels.length === 0) {
    throw new CommsError("invalid_request", "Pick at least one channel.");
  }
  const channels = MESSAGE_CHANNELS.filter((c) => input.channels.includes(c));
  const [current] = await tx
    .select()
    .from(messageAutomations)
    .where(and(eq(messageAutomations.propertyId, propertyId), eq(messageAutomations.event, event)))
    .for("update");
  // Switching on starts a new period: stays from before it are never messaged.
  const enabledAt = input.enabled ? (current?.enabled ? current.enabledAt : now) : null;
  const values = {
    enabled: input.enabled,
    channels,
    offset: input.offset,
    sendTime: input.sendTime,
    enabledAt,
    updatedBy: actor.userId,
    updatedAt: now,
  };
  await tx
    .insert(messageAutomations)
    .values({ tenantId: actor.tenantId, propertyId, event, ...values })
    .onConflictDoUpdate({
      target: [
        messageAutomations.tenantId,
        messageAutomations.propertyId,
        messageAutomations.event,
      ],
      set: values,
    });
  return (await listAutomations(tx, propertyId)).find((a) => a.event === event)!;
};

/* ---------- rendering for one stay ---------- */

const siteLinkFor = async (tx: Tx, propertyId: string, rootDomain: string) => {
  const [w] = await tx.select().from(websites).where(eq(websites.propertyId, propertyId));
  if (!w || !w.isLive) return "";
  return siteUrl(
    {
      subdomain: w.subdomain,
      customDomain: w.customDomain,
      domainVerified: w.domainVerifiedAt !== null,
    },
    rootDomain,
  );
};

/** Values for every placeholder, for one booking in one language. */
export const bookingVars = async (
  tx: Tx,
  propertyId: string,
  bookingId: string,
  locale: MessageLocale,
  links: MessageLinks,
  opts: { review?: boolean } = {},
) => {
  const [row] = await tx
    .select({ booking: bookings, guest: guests, property: properties })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .innerJoin(properties, eq(properties.id, bookings.propertyId))
    .where(and(eq(bookings.id, bookingId), eq(bookings.propertyId, propertyId)));
  if (!row) throw new CommsError("not_found", "Booking not found.");
  const { booking: b, guest: g, property: p } = row;
  const types = await tx
    .selectDistinct({ name: roomTypes.name })
    .from(bookingRooms)
    .innerJoin(roomTypes, eq(roomTypes.id, bookingRooms.roomTypeId))
    .where(eq(bookingRooms.bookingId, b.id));
  const [paid] = await tx
    .select({ sum: sql<string>`coalesce(sum(${payments.amountPaisa}), 0)` })
    .from(payments)
    .where(eq(payments.bookingId, b.id));
  const portal = await ensurePortalToken(tx, b.tenantId, propertyId, b.id);
  const review = opts.review
    ? await ensureReviewRequest(tx, { tenantId: b.tenantId, userId: null }, propertyId, b.id)
    : null;
  const bangla = locale === "bn";
  const total = Number(b.totalPaisa);
  const vars: TemplateVars = {
    guest_name: g.fullName,
    property_name: p.name,
    property_phone: p.phone ?? "",
    booking_code: b.code,
    check_in: formatStayDate(b.checkIn, locale),
    check_out: formatStayDate(b.checkOut, locale),
    check_in_time: p.checkInTime,
    check_out_time: p.checkOutTime,
    nights: String(diffDays(b.checkIn, b.checkOut)),
    room_type: types.map((t) => t.name).join(", "),
    total: formatTaka(total, { bangla }),
    balance_due: formatTaka(Math.max(0, total - Number(paid?.sum ?? 0)), { bangla }),
    portal_link: `${links.appUrl}/stay/${portal}`,
    review_link: review ? `${links.appUrl}/review/${review.token}` : "",
    website_link: await siteLinkFor(tx, propertyId, links.rootDomain),
  };
  return { vars, guest: g, booking: b, property: p };
};

/**
 * Queue one automatic message per channel for a stay. Each row is rendered
 * now (the log shows exactly what went out) and keyed by event, booking and
 * channel, so a repeat call adds nothing. A guest without a phone or email
 * gets a "skipped" row that says why.
 */
export const queueStayMessage = async (
  tx: Tx,
  input: {
    tenantId: string;
    propertyId: string;
    bookingId: string;
    event: MessageEvent;
    channels: MessageChannel[];
    dueAt: Date;
    links: MessageLinks;
    createdBy?: string | null;
  },
) => {
  const fallback = await getDefaultLocale(tx, input.propertyId);
  const [guestRow] = await tx
    .select({ preferences: guests.preferences })
    .from(bookings)
    .innerJoin(guests, eq(guests.id, bookings.guestId))
    .where(eq(bookings.id, input.bookingId));
  const locale = localeFor(guestRow?.preferences as Record<string, unknown> | undefined, fallback);
  const { vars, guest } = await bookingVars(
    tx,
    input.propertyId,
    input.bookingId,
    locale,
    input.links,
    { review: input.event === "review_request" },
  );
  const saved = await tx
    .select()
    .from(messageTemplates)
    .where(
      and(
        eq(messageTemplates.propertyId, input.propertyId),
        eq(messageTemplates.event, input.event),
      ),
    );
  let queued = 0;
  for (const channel of input.channels) {
    const t = templateFor(input.event, channel, locale, saved);
    const to = recipientFor(channel, guest);
    const inserted = await tx
      .insert(messageDeliveries)
      .values({
        tenantId: input.tenantId,
        propertyId: input.propertyId,
        bookingId: input.bookingId,
        guestId: guest.id,
        kind: input.event,
        channel,
        locale,
        toAddress: to.ok ? to.to : null,
        subject: t.subject ? renderTemplate(t.subject, vars) : null,
        body: renderTemplate(t.body, vars),
        status: to.ok ? "queued" : "skipped",
        error: to.ok ? null : to.reason,
        dedupeKey: dedupeKey(input.event, input.bookingId, channel),
        dueAt: input.dueAt,
        createdBy: input.createdBy ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: messageDeliveries.id, status: messageDeliveries.status });
    if (inserted[0]?.status === "queued") queued += 1;
  }
  return { queued };
};

/**
 * Find stays whose automatic messages are due and queue them. Runs for one
 * tenant inside withTenant; the scheduler calls it every few minutes.
 */
export const sweepAutomations = async (tx: Tx, links: MessageLinks, now = new Date()) => {
  const autos = await tx
    .select()
    .from(messageAutomations)
    .where(eq(messageAutomations.enabled, true));
  if (autos.length === 0) return { queued: 0 };
  const staleCutoff = new Date(now.getTime() - STALE_AFTER_HOURS * 3_600_000);
  let queued = 0;
  for (const auto of autos) {
    if (!auto.enabledAt || auto.channels.length === 0) continue;
    const [p] = await tx.select().from(properties).where(eq(properties.id, auto.propertyId));
    if (!p) continue;
    const today = todayIn(p.timezone, now);
    const notYet = sql`not exists (select 1 from message_deliveries d where d.tenant_id = "bookings"."tenant_id" and d.booking_id = "bookings"."id" and d.kind = ${auto.event})`;
    let where: SQL | undefined;
    switch (auto.event) {
      case "booking_confirmed":
        where = and(
          inArray(bookings.status, ["confirmed", "checked_in"]),
          gte(bookings.createdAt, auto.enabledAt > staleCutoff ? auto.enabledAt : staleCutoff),
        );
        break;
      case "pre_arrival":
        where = and(
          eq(bookings.status, "confirmed"),
          gte(bookings.checkIn, today),
          lte(bookings.checkIn, addDays(today, auto.offset)),
        );
        break;
      case "check_out_thank_you":
      case "review_request": {
        const lag = auto.event === "review_request" ? auto.offset * 3_600_000 : 0;
        const from = new Date(staleCutoff.getTime() - lag);
        where = and(
          eq(bookings.status, "checked_out"),
          gte(bookings.checkedOutAt, auto.enabledAt > from ? auto.enabledAt : from),
        );
        break;
      }
    }
    const candidates = await tx
      .select({
        id: bookings.id,
        status: bookings.status,
        createdAt: bookings.createdAt,
        checkIn: bookings.checkIn,
        checkedOutAt: bookings.checkedOutAt,
      })
      .from(bookings)
      .where(and(eq(bookings.propertyId, auto.propertyId), where, notYet))
      .orderBy(asc(bookings.createdAt))
      .limit(200);
    for (const c of candidates) {
      const due = dueAt(
        auto.event,
        c,
        { offset: auto.offset, sendTime: auto.sendTime, enabledAt: auto.enabledAt },
        (date, time) => zonedInstant(date, time, p.timezone),
      );
      if (!due || !isSendable(due, now)) continue;
      const r = await queueStayMessage(tx, {
        tenantId: auto.tenantId,
        propertyId: auto.propertyId,
        bookingId: c.id,
        event: auto.event,
        channels: auto.channels,
        dueAt: due,
        links,
        createdBy: "system:messages",
      });
      queued += r.queued;
    }
  }
  return { queued };
};

/* ---------- one-off messages ---------- */

export const queueManualMessage = async (
  tx: Tx,
  actor: CommsActor,
  input: {
    propertyId: string;
    guestId: string;
    bookingId?: string | null;
    channel: MessageChannel;
    subject?: string | null;
    body: string;
  },
) => {
  await loadProperty(tx, input.propertyId);
  const [guest] = await tx.select().from(guests).where(eq(guests.id, input.guestId));
  if (!guest) throw new CommsError("not_found", "Guest not found.");
  if (input.bookingId) {
    const [b] = await tx
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.id, input.bookingId),
          eq(bookings.guestId, guest.id),
          eq(bookings.propertyId, input.propertyId),
        ),
      );
    if (!b) throw new CommsError("not_found", "Booking not found for this guest.");
  }
  const to = recipientFor(input.channel, guest);
  if (!to.ok) {
    throw new CommsError(
      "invalid_request",
      to.reason === "no_email"
        ? "This guest has no email address on file."
        : "This guest has no valid mobile number on file.",
    );
  }
  const body = input.body.trim();
  if (!body) throw new CommsError("invalid_request", "Write the message first.");
  if (input.channel === "email" && !input.subject?.trim())
    throw new CommsError("invalid_request", "An email needs a subject.");
  const locale = localeFor(
    guest.preferences as Record<string, unknown>,
    await getDefaultLocale(tx, input.propertyId),
  );
  const [row] = await tx
    .insert(messageDeliveries)
    .values({
      tenantId: actor.tenantId,
      propertyId: input.propertyId,
      bookingId: input.bookingId ?? null,
      guestId: guest.id,
      kind: "manual",
      channel: input.channel,
      locale,
      toAddress: to.to,
      subject: input.channel === "email" ? input.subject!.trim() : null,
      body,
      createdBy: actor.userId,
    })
    .returning();
  return { id: row!.id, status: row!.status };
};

/** Queue a failed or skipped message again as a new log row (the old row stays as it was). */
export const retryDelivery = async (tx: Tx, actor: CommsActor, propertyId: string, id: string) => {
  const [d] = await tx
    .select()
    .from(messageDeliveries)
    .where(and(eq(messageDeliveries.id, id), eq(messageDeliveries.propertyId, propertyId)));
  if (!d) throw new CommsError("not_found", "Message not found.");
  if (d.status !== "failed" && d.status !== "skipped") {
    throw new CommsError("invalid_request", "Only failed or skipped messages can be retried.");
  }
  let toAddress = d.toAddress;
  if (d.guestId) {
    const [g] = await tx.select().from(guests).where(eq(guests.id, d.guestId));
    const to = g ? recipientFor(d.channel, g) : null;
    if (!to?.ok)
      throw new CommsError("invalid_request", "The guest still has no address for this channel.");
    toAddress = to.to;
  }
  if (!toAddress) throw new CommsError("invalid_request", "There is no address to send to.");
  const [row] = await tx
    .insert(messageDeliveries)
    .values({
      tenantId: d.tenantId,
      propertyId: d.propertyId,
      bookingId: d.bookingId,
      guestId: d.guestId,
      kind: d.kind,
      channel: d.channel,
      locale: d.locale,
      toAddress,
      subject: d.subject,
      body: d.body,
      createdBy: actor.userId,
    })
    .returning();
  return { id: row!.id, status: row!.status };
};

/* ---------- the delivery log ---------- */

export type DeliveryFilter = {
  status?: DeliveryStatus;
  channel?: MessageChannel;
  kind?: DeliveryKind;
  guestId?: string;
  bookingId?: string;
  q?: string;
  limit?: number;
  offset?: number;
};

export const listDeliveries = async (tx: Tx, propertyId: string, f: DeliveryFilter = {}) => {
  const conds: (SQL | undefined)[] = [eq(messageDeliveries.propertyId, propertyId)];
  if (f.status) conds.push(eq(messageDeliveries.status, f.status));
  if (f.channel) conds.push(eq(messageDeliveries.channel, f.channel));
  if (f.kind) conds.push(eq(messageDeliveries.kind, f.kind));
  if (f.guestId) conds.push(eq(messageDeliveries.guestId, f.guestId));
  if (f.bookingId) conds.push(eq(messageDeliveries.bookingId, f.bookingId));
  if (f.q?.trim()) {
    const q = `%${f.q.trim().toLowerCase()}%`;
    conds.push(
      sql`(lower(coalesce(${messageDeliveries.toAddress}, '')) like ${q} or lower(${guests.fullName}) like ${q} or lower(coalesce(${bookings.code}, '')) like ${q})`,
    );
  }
  const where = and(...conds);
  const rows = await tx
    .select({
      d: messageDeliveries,
      guestName: guests.fullName,
      bookingCode: bookings.code,
    })
    .from(messageDeliveries)
    .leftJoin(guests, eq(guests.id, messageDeliveries.guestId))
    .leftJoin(bookings, eq(bookings.id, messageDeliveries.bookingId))
    .where(where)
    .orderBy(desc(messageDeliveries.createdAt), desc(messageDeliveries.id))
    .limit(Math.min(f.limit ?? 50, 200))
    .offset(f.offset ?? 0);
  const counts = await tx
    .select({ status: messageDeliveries.status, n: sql<number>`count(*)::int` })
    .from(messageDeliveries)
    .where(
      and(
        eq(messageDeliveries.propertyId, propertyId),
        gte(messageDeliveries.createdAt, new Date(Date.now() - 30 * 86_400_000)),
      ),
    )
    .groupBy(messageDeliveries.status);
  return {
    items: rows.map(({ d, guestName, bookingCode }) => ({
      id: d.id,
      kind: d.kind,
      channel: d.channel,
      locale: d.locale,
      to: d.toAddress,
      subject: d.subject,
      body: d.body,
      status: d.status,
      provider: d.provider,
      error: d.error,
      dueAt: d.dueAt.toISOString(),
      sentAt: d.sentAt?.toISOString() ?? null,
      createdAt: d.createdAt.toISOString(),
      attempts: d.attempts,
      guestId: d.guestId,
      guestName,
      bookingId: d.bookingId,
      bookingCode,
    })),
    last30Days: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Partial<
      Record<DeliveryStatus, number>
    >,
  };
};

/* ---------- sending ---------- */

export const MAX_ATTEMPTS = 3;
const LEASE_MS = 10 * 60_000;

/**
 * Claim up to `limit` due messages for sending. Claiming moves due_at forward
 * (a lease) and counts the attempt, then the transaction commits, so a slow
 * provider never holds row locks and a crash mid-send is retried later.
 */
export const claimDueMessages = async (tx: Tx, now = new Date(), limit = 25) => {
  const rows = await tx
    .select()
    .from(messageDeliveries)
    .where(and(eq(messageDeliveries.status, "queued"), lte(messageDeliveries.dueAt, now)))
    .orderBy(asc(messageDeliveries.dueAt))
    .limit(limit)
    .for("update", { skipLocked: true });
  const claimed = [];
  for (const r of rows) {
    if (r.attempts >= MAX_ATTEMPTS) {
      await tx
        .update(messageDeliveries)
        .set({ status: "failed", error: r.error ?? "gave_up", updatedAt: now })
        .where(eq(messageDeliveries.id, r.id));
      continue;
    }
    await tx
      .update(messageDeliveries)
      .set({
        attempts: r.attempts + 1,
        dueAt: new Date(now.getTime() + LEASE_MS),
        updatedAt: now,
      })
      .where(eq(messageDeliveries.id, r.id));
    claimed.push({ ...r, attempts: r.attempts + 1 });
  }
  return claimed;
};

export type SendOutcome =
  | { ok: true; provider: string; providerMessageId: string | null }
  | { ok: false; provider: string; error: string; retry: boolean };

export const recordSendOutcome = async (
  tx: Tx,
  delivery: { id: string; attempts: number },
  outcome: SendOutcome,
  now = new Date(),
) => {
  if (outcome.ok) {
    await tx
      .update(messageDeliveries)
      .set({
        status: "sent",
        provider: outcome.provider,
        providerMessageId: outcome.providerMessageId,
        error: null,
        sentAt: now,
        updatedAt: now,
      })
      .where(and(eq(messageDeliveries.id, delivery.id), eq(messageDeliveries.status, "queued")));
    return;
  }
  const giveUp = !outcome.retry || delivery.attempts >= MAX_ATTEMPTS;
  await tx
    .update(messageDeliveries)
    .set({
      status: giveUp ? "failed" : "queued",
      provider: outcome.provider,
      error: outcome.error.slice(0, 500),
      // Back off: 2, 4, 8 minutes.
      dueAt: giveUp ? undefined : new Date(now.getTime() + 2 ** delivery.attempts * 60_000),
      updatedAt: now,
    })
    .where(and(eq(messageDeliveries.id, delivery.id), eq(messageDeliveries.status, "queued")));
};

/** Businesses the scheduler should visit (SECURITY DEFINER lookup, ids only). */
export const tenantsWithMessages = async (db: Db, now = new Date()): Promise<string[]> => {
  const res = await db.execute(
    sql`select tenant_id from app.messages_due(${now.toISOString()}::timestamptz)`,
  );
  return (res.rows as { tenant_id: string }[]).map((r) => r.tenant_id);
};

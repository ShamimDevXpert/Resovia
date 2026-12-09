import { pushText } from "@resovia/core/mobile";
import {
  claimPendingPush,
  disablePushDevices,
  finishPush,
  getDb,
  pushPendingTenants,
  withTenant,
  type PendingPush,
} from "@resovia/db";

/*
 * Push delivery for the Resovia Staff app. Notifications are written to
 * push_outbox inside the change's transaction; this module delivers them.
 *
 * PUSH_PROVIDER picks the driver:
 *   expo  Expo Push API (https://exp.host). Optional EXPO_ACCESS_TOKEN when
 *         "enhanced push security" is on in the Expo project.
 *   log   (default) prints each notification and marks it sent. Development.
 *   off   leaves rows pending (tests deliver by hand).
 */

export type PushMessage = {
  to: string;
  title: string;
  body: string;
  data: Record<string, string>;
  sound: "default";
  channelId: string;
  priority: "high";
};

/** Result per message, in order. `gone` = the token is no longer valid. */
export type PushTicket = { ok: true } | { ok: false; gone: boolean; error: string };

export type PushDriver = (messages: PushMessage[]) => Promise<PushTicket[]>;

const EXPO_URL = "https://exp.host/--/api/v2/push/send";

export const expoDriver: PushDriver = async (messages) => {
  const out: PushTicket[] = [];
  // Expo takes at most 100 messages per request.
  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    const headers: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/json",
    };
    if (process.env.EXPO_ACCESS_TOKEN)
      headers.authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
    try {
      const res = await fetch(EXPO_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(chunk),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`expo push ${res.status}`);
      const json = (await res.json()) as {
        data?: { status: "ok" | "error"; message?: string; details?: { error?: string } }[];
      };
      for (let j = 0; j < chunk.length; j++) {
        const t = json.data?.[j];
        if (t?.status === "ok") out.push({ ok: true });
        else {
          const code = t?.details?.error ?? "unknown";
          out.push({ ok: false, gone: code === "DeviceNotRegistered", error: t?.message ?? code });
        }
      }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      for (let j = 0; j < chunk.length; j++) out.push({ ok: false, gone: false, error });
    }
  }
  return out;
};

export const logDriver: PushDriver = async (messages) => {
  for (const m of messages) {
    console.info(
      `[push:log] to=${m.to} title=${JSON.stringify(m.title)} body=${JSON.stringify(m.body)}`,
    );
  }
  return messages.map(() => ({ ok: true }));
};

let override: PushDriver | null = null;
/** Tests swap the driver. */
export const setPushDriver = (driver: PushDriver | null) => {
  override = driver;
};

const provider = () => process.env.PUSH_PROVIDER ?? "log";

const driver = (): PushDriver | null => {
  if (override) return override;
  switch (provider()) {
    case "expo":
      return expoDriver;
    case "off":
      return null;
    default:
      return logDriver;
  }
};

/** Android groups our notifications in one channel; the app creates it on start. */
export const PUSH_CHANNEL = "work";

const messagesFor = (row: PendingPush): PushMessage[] =>
  row.devices.map((d) => {
    const text = pushText(row.kind, row.params, d.locale);
    return {
      to: d.token,
      ...text,
      data: {
        ...row.data,
        kind: row.kind,
        ...(row.propertyId ? { propertyId: row.propertyId } : {}),
      },
      sound: "default",
      channelId: PUSH_CHANNEL,
      priority: "high",
    };
  });

/**
 * Deliver the tenant's pending notifications. A row with no registered phone
 * is closed as no_device; a failed send stays pending until 5 attempts.
 */
export const deliverPendingPush = async (tenantId: string, d = driver()) => {
  if (!d) return { sent: 0, failed: 0, noDevice: 0 };
  return withTenant({ tenantId }, async (tx) => {
    const rows = await claimPendingPush(tx);
    const counts = { sent: 0, failed: 0, noDevice: 0 };
    const withDevices = rows.filter((r) => r.devices.length > 0);
    for (const r of rows.filter((r) => r.devices.length === 0)) {
      await finishPush(tx, r.id, { status: "no_device" });
      counts.noDevice += 1;
    }
    const messages = withDevices.flatMap((r) => messagesFor(r).map((m, i) => ({ r, m, i })));
    const tickets = messages.length ? await d(messages.map((x) => x.m)) : [];
    const gone: string[] = [];
    for (const r of withDevices) {
      const mine = messages
        .map((x, idx) => ({ x, t: tickets[idx]! }))
        .filter(({ x }) => x.r.id === r.id);
      for (const { x, t } of mine) if (!t.ok && t.gone) gone.push(r.devices[x.i]!.id);
      const okAny = mine.some(({ t }) => t.ok);
      const allGone = mine.every(({ t }) => !t.ok && t.gone);
      if (okAny) {
        await finishPush(tx, r.id, { status: "sent" });
        counts.sent += 1;
      } else if (allGone) {
        await finishPush(tx, r.id, { status: "no_device" });
        counts.noDevice += 1;
      } else {
        const first = mine.find(({ t }) => !t.ok)?.t;
        await finishPush(tx, r.id, {
          status: "pending",
          error: first && !first.ok ? first.error : "unknown",
        });
        counts.failed += 1;
      }
    }
    await disablePushDevices(tx, gone);
    return counts;
  });
};

/** Every tenant with something waiting (the cron and the Inngest job). */
export const deliverAllPendingPush = async () => {
  const tenants = await pushPendingTenants(getDb());
  const totals = { tenants: tenants.length, sent: 0, failed: 0, noDevice: 0 };
  for (const tenantId of tenants) {
    try {
      const r = await deliverPendingPush(tenantId);
      totals.sent += r.sent;
      totals.failed += r.failed;
      totals.noDevice += r.noDevice;
    } catch (err) {
      console.error(`[push] tenant ${tenantId}`, err);
    }
  }
  return totals;
};

/**
 * After a request that queued notifications has committed: deliver without
 * making the caller wait. The cron picks up anything this misses.
 */
export const deliverPushSoon = (tenantId: string) => {
  if (provider() === "off" && !override) return;
  setTimeout(() => {
    deliverPendingPush(tenantId).catch((err) => console.error("[push] deliver", err));
  }, 0);
};

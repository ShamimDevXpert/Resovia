import {
  claimDueMessages,
  getDb,
  recordSendOutcome,
  sweepAutomations,
  tenantsWithMessages,
  withTenant,
} from "@resovia/db";
import { driverFor } from "../lib/messaging";
import { messageLinks } from "../lib/site-config";

const ACTOR = "system:messages";

/**
 * Send what is due for one business: queue automatic messages whose time has
 * come, then hand every due message to its channel's driver. Each message is
 * claimed in one transaction and its outcome written in another, so a slow
 * provider holds no locks and a crash mid-send is retried after the lease.
 */
export async function deliverForTenant(tenantId: string, now = new Date()) {
  const swept = await withTenant({ tenantId, userId: ACTOR }, (tx) =>
    sweepAutomations(tx, messageLinks(), now),
  );
  let sent = 0;
  let failed = 0;
  for (let round = 0; round < 8; round += 1) {
    const batch = await withTenant({ tenantId, userId: ACTOR }, (tx) => claimDueMessages(tx, now));
    if (batch.length === 0) break;
    for (const m of batch) {
      const outcome = await driverFor(m.channel)
        .send({
          channel: m.channel,
          to: m.toAddress!,
          subject: m.subject,
          body: m.body,
          locale: m.locale,
        })
        .catch((err: unknown) => ({
          ok: false as const,
          provider: driverFor(m.channel).name,
          error: err instanceof Error ? err.message : String(err),
          retry: true,
        }));
      await withTenant({ tenantId, userId: ACTOR }, (tx) => recordSendOutcome(tx, m, outcome));
      if (outcome.ok) sent += 1;
      else failed += 1;
    }
  }
  return { queued: swept.queued, sent, failed };
}

/** Every business with automations on or messages due. */
export async function deliverAll(now = new Date()) {
  const tenants = await tenantsWithMessages(getDb(), now);
  let sent = 0;
  let queued = 0;
  let failed = 0;
  for (const tenantId of tenants) {
    try {
      const r = await deliverForTenant(tenantId, now);
      sent += r.sent;
      queued += r.queued;
      failed += r.failed;
    } catch (err) {
      console.error(`[messages] tenant ${tenantId}`, err);
    }
  }
  return { tenants: tenants.length, queued, sent, failed };
}

/** After a guest-facing event (an online booking), send at once; never fail the request. */
export async function deliverSoon(tenantId: string) {
  try {
    await deliverForTenant(tenantId);
  } catch (err) {
    console.error("[messages] immediate delivery failed", err);
  }
}

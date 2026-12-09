import { featuresFor, type PlanCode } from "@resovia/core";
import { briefsDue, getDb, loadBillingStatus, saveBrief, withTenant } from "@resovia/db";

const ACTOR = "system:ai-brief";

/**
 * Build the daily brief for every property whose open business date has no
 * brief yet, on plans with Resovia AI. Runs after night audit moves the date
 * (Inngest every 15 minutes, or POST /cron/ai-brief). Pure numbers: no model call.
 */
export async function buildDueBriefs(now = new Date()) {
  const due = await briefsDue(getDb());
  let built = 0;
  let skipped = 0;
  let failed = 0;
  for (const d of due) {
    try {
      const ok = await withTenant({ tenantId: d.tenantId, userId: ACTOR }, async (tx) => {
        const { sub } = await loadBillingStatus(tx, now);
        const features = featuresFor({
          planCode: (sub?.planCode ?? "starter") as PlanCode,
          status: sub?.status ?? "trial",
          customFeatures: sub?.customFeatures ?? [],
        });
        if (!features.has("ai")) return false;
        await saveBrief(tx, { ...d, userId: ACTOR, builtBy: "schedule", now });
        return true;
      });
      if (ok) built += 1;
      else skipped += 1;
    } catch (err) {
      failed += 1;
      console.error("[ai-brief] failed", d.propertyId, err);
    }
  }
  return { due: due.length, built, skipped, failed };
}

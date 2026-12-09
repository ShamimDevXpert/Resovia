import { NIGHT_AUDIT_ACTOR, renderDailyReport } from "@resovia/core/night-audit";
import {
  getAuditRun,
  getAuditStatus,
  markReportEmailed,
  NightAuditError,
  recordAuditFailure,
  reportRecipients,
  runNightAudit,
  withTenant,
  type NightAuditResult,
} from "@resovia/db";
import { properties } from "@resovia/db/schema";
import { eq } from "drizzle-orm";
import { sendEmail } from "../lib/email";

export type AuditRequest = {
  tenantId: string;
  propertyId: string;
  trigger: "schedule" | "manual";
  /** The date to close, when the caller knows it (the scheduler does). */
  businessDate?: string;
  /** A person who pressed "Run now"; scheduled runs act as the system. */
  userId?: string | null;
  now?: Date;
};

/**
 * Close one business date (see runNightAudit in @resovia/db). A failure rolls
 * the whole day back and is recorded on the run row in a separate transaction
 * so the next attempt can pick it up. Rule errors (not due, already running)
 * are not failures and are rethrown as they are.
 */
export async function performNightAudit(req: AuditRequest): Promise<NightAuditResult> {
  const ctx = { tenantId: req.tenantId, userId: req.userId ?? null, now: req.now };
  try {
    return await withTenant(
      {
        tenantId: req.tenantId,
        userId: req.userId ?? NIGHT_AUDIT_ACTOR,
        propertyId: req.propertyId,
      },
      (tx) =>
        runNightAudit(tx, ctx, {
          propertyId: req.propertyId,
          trigger: req.trigger,
          businessDate: req.businessDate,
        }),
    );
  } catch (err) {
    if (err instanceof NightAuditError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    await withTenant({ tenantId: req.tenantId, propertyId: req.propertyId }, async (tx) => {
      const date = req.businessDate ?? (await getAuditStatus(tx, req.propertyId, req.now)).closing;
      await recordAuditFailure(tx, ctx, {
        propertyId: req.propertyId,
        businessDate: date,
        trigger: req.trigger,
        error: message,
      });
    }).catch((recordErr: unknown) =>
      console.error("[night-audit] could not record failure", recordErr),
    );
    throw err;
  }
}

/**
 * Email the one-page daily report of a completed run to the property's owners,
 * each in their own language. Sent once per run: emailed_at is checked first.
 */
export async function emailDailyReport(input: {
  tenantId: string;
  propertyId: string;
  runId: string;
}) {
  const scope = { tenantId: input.tenantId, propertyId: input.propertyId };
  const prepared = await withTenant(scope, async (tx) => {
    const run = await getAuditRun(tx, input.runId);
    if (!run || run.status !== "completed" || !run.summary)
      return { skip: "not_completed" as const };
    if (run.emailedAt) return { skip: "already_sent" as const };
    const [p] = await tx
      .select({ enabled: properties.dailyReportEmail })
      .from(properties)
      .where(eq(properties.id, input.propertyId));
    if (!p?.enabled) return { skip: "disabled" as const };
    return { run, recipients: await reportRecipients(tx, input.propertyId) };
  });
  if ("skip" in prepared) return { sent: 0, skipped: prepared.skip };
  for (const person of prepared.recipients) {
    const mail = renderDailyReport(prepared.run.summary!, person.locale);
    await sendEmail({ to: person.email, subject: mail.subject, text: mail.text, html: mail.html });
  }
  const to = prepared.recipients.map((r) => r.email);
  await withTenant(scope, (tx) => markReportEmailed(tx, input.runId, to));
  return { sent: to.length, skipped: null };
}

import { findDueAudits, getAuditStatus, getDb, NightAuditError, withTenant } from "@resovia/db";
import { Inngest, NonRetriableError } from "inngest";
import { deliverAllPendingPush } from "../lib/push";
import { releaseExpiredHolds } from "../routes/marketplace";
import { buildDueBriefs } from "./ai-brief";
import { deliverAll } from "./messages";
import { emailDailyReport, performNightAudit } from "./night-audit";

/*
 * Background jobs. Served by the web app at /api/inngest.
 *
 * Local: run `npx inngest-cli@latest dev -u http://localhost:3000/api/inngest`
 * with INNGEST_DEV=1. Production: set INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY
 * from the Inngest dashboard and sync the app URL there.
 */
export const inngest = new Inngest({ id: "resovia" });

export const NIGHT_AUDIT_DUE = "resovia/night-audit.due";
type DueEvent = { tenantId: string; propertyId: string; businessDate: string };

/**
 * Every 15 minutes: find properties whose local audit time has passed and send
 * one event per property and date. The event id makes a repeat send a no-op.
 */
export const nightAuditScheduler = inngest.createFunction(
  {
    id: "night-audit-scheduler",
    name: "Night audit scheduler",
    triggers: [{ cron: "*/15 * * * *" }],
  },
  async ({ step }) => {
    const due = await step.run("find-due-properties", () => findDueAudits(getDb()));
    if (due.length > 0) {
      await step.sendEvent(
        "fan-out",
        due.map((d) => ({
          name: NIGHT_AUDIT_DUE,
          id: `night-audit-${d.propertyId}-${d.businessDate}`,
          data: d,
        })),
      );
    }
    return { due: due.length };
  },
);

/**
 * One property, one business date. Idempotent three ways: the event id, the
 * function's idempotency key, and the night_audit_runs row in the database.
 * After closing a day it checks for more missed days and queues the next one.
 */
export const nightAudit = inngest.createFunction(
  {
    id: "night-audit",
    name: "Night audit",
    triggers: [{ event: NIGHT_AUDIT_DUE }],
    concurrency: { key: "event.data.propertyId", limit: 1 },
    idempotency: "event.data.propertyId + '-' + event.data.businessDate",
    retries: 3,
  },
  async ({ event, step }) => {
    const data = event.data as DueEvent;
    const result = await step.run("close-business-date", async () => {
      try {
        return await performNightAudit({ ...data, trigger: "schedule" });
      } catch (err) {
        if (err instanceof NightAuditError) throw new NonRetriableError(err.message);
        throw err;
      }
    });
    const email = await step.run("email-daily-report", () =>
      emailDailyReport({
        tenantId: data.tenantId,
        propertyId: data.propertyId,
        runId: result.runId,
      }),
    );
    const next = await step.run("check-missed-days", () =>
      withTenant({ tenantId: data.tenantId, propertyId: data.propertyId }, (tx) =>
        getAuditStatus(tx, data.propertyId),
      ).then((s) => (s.due ? s.closing : null)),
    );
    if (next) {
      await step.sendEvent("catch-up", {
        name: NIGHT_AUDIT_DUE,
        id: `night-audit-${data.propertyId}-${next}`,
        data: { ...data, businessDate: next },
      });
    }
    return { outcome: result.outcome, businessDate: data.businessDate, emailed: email.sent, next };
  },
);

/**
 * Every minute: deliver push notifications the request that queued them did
 * not get out (provider down, function cut short), up to 5 attempts each.
 */
export const pushSender = inngest.createFunction(
  { id: "push-sender", name: "Push notifications", triggers: [{ cron: "* * * * *" }] },
  async ({ step }) => step.run("deliver-pending", () => deliverAllPendingPush()),
);

/**
 * Every 5 minutes: queue guest messages that are due (confirmation, pre-arrival,
 * thank-you, review request) and send everything queued through the drivers.
 */
export const guestMessages = inngest.createFunction(
  { id: "guest-messages", name: "Guest messages", triggers: [{ cron: "*/5 * * * *" }] },
  async ({ step }) => step.run("deliver", () => deliverAll()),
);

/** Every 5 minutes: release marketplace bookings whose 30-minute payment hold ran out. */
export const marketplaceHolds = inngest.createFunction(
  {
    id: "marketplace-holds",
    name: "Marketplace payment holds",
    triggers: [{ cron: "*/5 * * * *" }],
  },
  async ({ step }) => step.run("release", () => releaseExpiredHolds()),
);

/**
 * Every 15 minutes: build the Resovia AI daily brief for properties whose
 * business date moved (after night audit). Numbers only, no model call.
 */
export const aiBriefs = inngest.createFunction(
  { id: "ai-briefs", name: "Resovia AI daily brief", triggers: [{ cron: "*/15 * * * *" }] },
  async ({ step }) => step.run("build", () => buildDueBriefs()),
);

export const functions = [
  nightAuditScheduler,
  nightAudit,
  pushSender,
  guestMessages,
  marketplaceHolds,
  aiBriefs,
];

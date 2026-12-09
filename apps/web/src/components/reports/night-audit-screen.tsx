"use client";
import type { AuditStatus } from "@resovia/db";
import { Banner, Button, Input, StatusChip, toBanglaDigits, type StatusTone } from "@resovia/ui";
import { Moon, Play } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { businessDay, dateTime } from "../cashbox/format";
import { apiSend } from "../rooms-rates/client-api";

const STATUS_TONE: Record<string, StatusTone> = {
  running: "info",
  completed: "success",
  failed: "danger",
};

type RunResult = { outcome: "completed" | "already_done"; summary: { businessDate: string } };

export function NightAuditScreen({
  propertyId,
  status,
  canRun,
}: {
  propertyId: string;
  status: AuditStatus;
  canRun: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: "success" | "danger"; text: string } | null>(
    null,
  );
  const [auditTime, setAuditTime] = React.useState(status.auditTime);
  const [email, setEmail] = React.useState(status.dailyReportEmail);
  const day = (d: string) => businessDay(d, locale);
  const num = (n: number) => (locale === "bn" ? toBanglaDigits(String(n)) : String(n));
  const time = (hhmm: string) => (locale === "bn" ? toBanglaDigits(hhmm) : hhmm);

  const runNow = async () => {
    setBusy(true);
    setMessage(null);
    const res = await apiSend<RunResult>("POST", `/properties/${propertyId}/night-audit/run`, {
      businessDate: status.closing,
    });
    setBusy(false);
    if (res.ok) {
      const date = day(res.data.summary.businessDate);
      setMessage({
        tone: "success",
        text:
          res.data.outcome === "completed"
            ? t("nightAudit.done", { date })
            : t("nightAudit.already", { date }),
      });
      router.refresh();
    } else {
      setMessage({ tone: "danger", text: res.message });
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiSend("PATCH", `/properties/${propertyId}/night-audit/settings`, {
      auditTime,
      dailyReportEmail: email,
    });
    setMessage(
      res.ok
        ? { tone: "success", text: t("nightAudit.saved") }
        : { tone: "danger", text: res.message },
    );
    if (res.ok) router.refresh();
  };

  return (
    <div className="flex flex-col gap-6" data-testid="night-audit">
      <section className="flex flex-col gap-4 rounded-2xl border bg-card p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <Moon className="mt-1 size-5 text-primary" aria-hidden />
          <div className="flex flex-col gap-1">
            <div className="text-sm text-muted-foreground">{t("nightAudit.openDate")}</div>
            <div className="text-xl font-semibold" data-testid="open-business-date">
              {day(status.openBusinessDate)}
            </div>
            <div className="text-sm text-muted-foreground">
              {status.due
                ? t("nightAudit.dueNow", { date: day(status.closing) })
                : t("nightAudit.nextRunValue", {
                    date: day(status.closing),
                    time: time(status.dueFrom.time),
                    due: day(status.dueFrom.date),
                  })}
            </div>
            <p className="max-w-2xl text-xs text-muted-foreground">{t("nightAudit.intro")}</p>
          </div>
        </div>
        {canRun ? (
          <Button onClick={runNow} disabled={busy || !status.due} data-testid="run-audit">
            <Play className="size-4" aria-hidden />{" "}
            {busy ? t("nightAudit.running") : t("nightAudit.runNow")}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">{t("nightAudit.cannotRun")}</p>
        )}
      </section>

      {message && (
        <div data-testid="audit-message">
          <Banner tone={message.tone}>{message.text}</Banner>
        </div>
      )}

      {canRun && (
        <form
          onSubmit={save}
          className="flex flex-wrap items-end gap-4 rounded-2xl border bg-card p-4"
        >
          <h2 className="w-full text-sm font-semibold">{t("nightAudit.settings")}</h2>
          <label className="flex flex-col gap-1 text-sm">
            {t("nightAudit.auditTime")}
            <Input
              type="time"
              value={auditTime}
              onChange={(e) => setAuditTime(e.target.value)}
              required
              className="w-36"
              data-testid="audit-time"
            />
          </label>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={email}
              onChange={(e) => setEmail(e.target.checked)}
              className="size-4"
            />
            {t("nightAudit.emailReport")}
          </label>
          <Button type="submit" variant="outline">
            {t("nightAudit.save")}
          </Button>
        </form>
      )}

      <section className="rounded-2xl border bg-card">
        <h2 className="border-b px-4 py-3 text-sm font-semibold">{t("nightAudit.history")}</h2>
        {status.runs.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">{t("nightAudit.noRuns")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="audit-runs">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">{t("nightAudit.date")}</th>
                  <th className="px-4 py-2 font-medium">{t("nightAudit.status")}</th>
                  <th className="px-4 py-2 font-medium">{t("nightAudit.trigger")}</th>
                  <th className="px-4 py-2 text-right font-medium">{t("nightAudit.posted")}</th>
                  <th className="px-4 py-2 text-right font-medium">{t("nightAudit.noShows")}</th>
                  <th className="px-4 py-2 text-right font-medium">{t("nightAudit.stayOvers")}</th>
                  <th className="px-4 py-2 font-medium">{t("nightAudit.warnings")}</th>
                  <th className="px-4 py-2 font-medium">{t("nightAudit.finished")}</th>
                </tr>
              </thead>
              <tbody>
                {status.runs.map((r) => {
                  const s = r.summary;
                  const warnings = s
                    ? [
                        ...s.openCashboxes.map((c) =>
                          t("nightAudit.openCashbox", { name: c.name, date: day(c.businessDate) }),
                        ),
                        ...s.warnings.dueOutNotCheckedOut.map((w) => t("nightAudit.dueOut", w)),
                        ...s.warnings.unconfirmedArrivals.map((w) =>
                          t("nightAudit.unconfirmed", w),
                        ),
                      ]
                    : [];
                  return (
                    <tr key={r.id} className="border-t align-top">
                      <td className="px-4 py-2 font-medium">{day(r.businessDate)}</td>
                      <td className="px-4 py-2">
                        <StatusChip tone={STATUS_TONE[r.status] ?? "neutral"}>
                          {t(`nightAudit.statusLabel.${r.status}` as MessageKey)}
                        </StatusChip>
                        {r.error && (
                          <div className="mt-1 max-w-xs text-xs text-danger">{r.error}</div>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        {t(`nightAudit.triggerLabel.${r.trigger}` as MessageKey)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {s ? num(s.roomCharges.posted) : "–"}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {s ? num(s.noShows.count) : "–"}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {s ? num(s.stayOverTasks.created) : "–"}
                      </td>
                      <td className="px-4 py-2 text-xs">
                        {warnings.length === 0 ? (
                          "–"
                        ) : (
                          <ul className="list-disc pl-4 text-warning">
                            {warnings.map((w) => (
                              <li key={w}>{w}</li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td className="px-4 py-2 text-xs text-muted-foreground">
                        {r.finishedAt ? dateTime(r.finishedAt, status.timeZone, locale) : "–"}
                        {r.emailedAt && (
                          <div>
                            {t("nightAudit.emailed")}: {t("nightAudit.yes")}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

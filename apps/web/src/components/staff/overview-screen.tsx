"use client";
import { Banner, Button, Card, StatCard } from "@resovia/ui";
import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  ClockIcon,
  InboxIcon,
  MinusCircleIcon,
  UsersIcon,
  XCircleIcon,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useT } from "@/i18n/client";
import { businessDay } from "../cashbox/format";
import { PersonCell } from "./shared";
import type { Overview } from "./types";

export function OverviewScreen({ data }: { data: Overview }) {
  const t = useT();
  const locale = useLocale();
  const s = data.summary;
  const pending = data.pending.corrections + data.pending.leave;
  return (
    <div className="flex flex-col gap-6">
      {data.mode === "easy" && <Banner tone="info">{t("staff.ov.easyHint")}</Banner>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="staff-overview">
        <StatCard
          icon={<UsersIcon />}
          label={t("staff.ov.headcount")}
          value={data.headcount}
          hint={t("staff.ov.headcountHint", { n: data.withLogin })}
        />
        <StatCard
          icon={<CheckCircle2Icon />}
          label={t("staff.ov.presentToday")}
          value={s.present}
          tone="success"
        />
        <StatCard
          icon={<CalendarDaysIcon />}
          label={t("staff.ov.onLeave")}
          value={s.leave}
          tone="info"
        />
        <StatCard
          icon={<XCircleIcon />}
          label={t("staff.ov.absent")}
          value={s.absent}
          tone="danger"
        />
        <StatCard
          icon={<MinusCircleIcon />}
          label={t("staff.ov.notMarked")}
          value={s.notMarked}
          hint={
            s.notMarked > 0 ? (
              <Link href="/staff/attendance" className="text-primary hover:underline">
                {t("staff.ov.openAttendance")}
              </Link>
            ) : undefined
          }
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <h2 className="mb-3 flex items-center gap-2 font-semibold">
            <InboxIcon className="size-4" /> {t("staff.ov.approvals")}
          </h2>
          {pending === 0 ? (
            <p className="text-sm text-muted-foreground">{t("staff.ov.nothingPending")}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {data.pending.corrections > 0 && (
                <Button asChild variant="outline" className="justify-start">
                  <Link href="/staff/attendance?view=corrections">
                    {t("staff.ov.corrections", { n: data.pending.corrections })}
                  </Link>
                </Button>
              )}
              {data.pending.leave > 0 && (
                <Button asChild variant="outline" className="justify-start">
                  <Link href="/staff/leave?status=pending">
                    {t("staff.ov.leaveRequests", { n: data.pending.leave })}
                  </Link>
                </Button>
              )}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 font-semibold">{t("staff.ov.departments")}</h2>
          <ul className="flex flex-col gap-3">
            {data.departments.map((d) => (
              <li key={d.name} className="flex flex-col gap-1">
                <div className="flex justify-between text-sm">
                  <span>{d.name}</span>
                  <span className="tabular text-muted-foreground">
                    {t("staff.ov.presentOf", { present: d.present, total: d.headcount })}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${d.headcount ? (100 * d.present) / d.headcount : 0}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 flex items-center gap-2 font-semibold">
            <ClockIcon className="size-4" /> {t("staff.ov.late")}
          </h2>
          {data.late.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("staff.ov.noLate")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.late.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <PersonCell name={p.name} code={p.employeeCode} />
                  <span className="tabular text-sm font-medium text-warning">
                    {t("staff.remark.late", { minutes: p.minutes })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-5 lg:col-span-1">
          <h2 className="mb-3 font-semibold">{t("staff.ov.leaveToday")}</h2>
          {data.onLeave.length === 0 ? (
            <p className="text-sm text-muted-foreground">—</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {data.onLeave.map((p) => (
                <li key={p.id}>
                  <PersonCell
                    name={p.name}
                    code={p.employeeCode}
                    sub={
                      p.until
                        ? `${p.type ?? ""} ${t("staff.ov.until", { date: businessDay(p.until, locale) })}`
                        : p.type
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </Card>

        {data.mode === "full" && (
          <Card className="p-5 lg:col-span-2">
            <h2 className="mb-3 font-semibold">{t("staff.ov.upcoming")}</h2>
            {data.upcomingLeave.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("staff.ov.noLeave")}</p>
            ) : (
              <ul className="divide-y text-sm">
                {data.upcomingLeave.map((l) => (
                  <li key={`${l.id}-${l.startDate}`} className="flex justify-between gap-2 py-2">
                    <span className="font-medium">{l.name}</span>
                    <span className="text-muted-foreground">
                      {l.type} ·{" "}
                      {t("staff.leave.range", {
                        from: businessDay(l.startDate, locale),
                        to: businessDay(l.endDate, locale),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}

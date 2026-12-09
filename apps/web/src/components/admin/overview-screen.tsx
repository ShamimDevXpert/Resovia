"use client";
import { PLAN_LABELS } from "@resovia/core";
import { Card, StatCard, StatStrip, StatusChip } from "@resovia/ui";
import { AlertTriangleIcon, BanknoteIcon, Building2Icon, TrendingUpIcon } from "lucide-react";
import Link from "next/link";
import { useLocale, useT } from "@/i18n/client";
import { day, monthLabel, num, taka } from "../billing/format";
import { STATE_TONE, type BillingState } from "../billing/types";
import type { Overview } from "./types";

const STATES: BillingState[] = ["active", "trial", "grace", "read_only", "cancelled"];

/**
 * One measure per chart, one hue (primary): thin horizontal bars with the value
 * written at the end, so the table and the chart are the same thing.
 */
function BarList({
  rows,
  empty,
}: {
  rows: { key: string; label: string; value: number; display: string; hint?: string }[];
  empty: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((r) => (
        <li
          key={r.key}
          className="grid grid-cols-[7rem_1fr_auto] items-center gap-3 text-sm"
          title={r.hint ?? `${r.label}: ${r.display}`}
        >
          <span className="truncate text-muted-foreground">{r.label}</span>
          <span className="h-2.5 rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-primary"
              style={{ width: `${Math.max(r.value > 0 ? 2 : 0, (r.value / max) * 100)}%` }}
            />
          </span>
          <span className="tabular text-right font-medium">{r.display}</span>
        </li>
      ))}
    </ul>
  );
}

export function OverviewScreen({ data }: { data: Overview }) {
  const t = useT();
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          size="lg"
          icon={<TrendingUpIcon />}
          label={t("admin.mrr")}
          value={<span data-testid="mrr">{taka(data.mrrPaisa, locale)}</span>}
          hint={`${t("admin.arr")} ${taka(data.arrPaisa, locale)}`}
        />
        <StatCard
          size="lg"
          icon={<Building2Icon />}
          label={t("admin.businesses")}
          value={num(data.tenants, locale)}
        />
        <StatCard
          size="lg"
          icon={<AlertTriangleIcon />}
          label={t("admin.atRisk")}
          value={taka(data.atRiskPaisa, locale)}
          tone="warning"
        />
        <StatCard
          size="lg"
          icon={<BanknoteIcon />}
          label={t("admin.openBalance")}
          value={taka(data.openBalancePaisa, locale)}
        />
      </div>
      <StatStrip
        items={STATES.map((s) => ({
          label: <StatusChip tone={STATE_TONE[s]}>{t(`billing.state.${s}`)}</StatusChip>,
          value: num(data.counts[s] ?? 0, locale),
        }))}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col gap-3 p-5">
          <p className="font-semibold">{t("admin.byPlan")}</p>
          <BarList
            empty="—"
            rows={data.byPlan.map((p) => ({
              key: p.planCode,
              label: PLAN_LABELS[p.planCode][locale],
              value: p.mrrPaisa,
              display: taka(p.mrrPaisa, locale),
              hint: `${PLAN_LABELS[p.planCode][locale]}: ${taka(p.mrrPaisa, locale)} · ${num(p.tenants, locale)}`,
            }))}
          />
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <p className="font-semibold">{t("admin.collected")}</p>
          <BarList
            empty="—"
            rows={data.collected.map((m) => ({
              key: m.month,
              label: monthLabel(m.month, locale),
              value: m.collectedPaisa,
              display: taka(m.collectedPaisa, locale),
            }))}
          />
        </Card>
        <Card className="flex flex-col gap-3 p-5">
          <p className="font-semibold">{t("admin.signups")}</p>
          <BarList
            empty="—"
            rows={data.signups.map((m) => ({
              key: m.month,
              label: monthLabel(m.month, locale),
              value: m.tenants,
              display: num(m.tenants, locale),
            }))}
          />
        </Card>
        <Card className="flex flex-col gap-3 p-5" data-testid="attention">
          <p className="font-semibold">{t("admin.attention")}</p>
          {data.attention.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("admin.noAttention")}</p>
          ) : (
            <ul className="flex flex-col divide-y text-sm">
              {data.attention.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2">
                  <div>
                    <Link href={`/admin/tenants/${r.id}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {r.dueSince ? t("billing.due", { date: day(r.dueSince, locale) }) : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="tabular">{taka(r.openBalancePaisa, locale)}</span>
                    <StatusChip tone={STATE_TONE[r.state]}>
                      {t(`billing.state.${r.state}`)}
                    </StatusChip>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

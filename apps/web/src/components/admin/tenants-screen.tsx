"use client";
import { PLAN_CODES, PLAN_LABELS, type PlanCode } from "@resovia/core";
import { Card, DataTable, Input, NativeSelect, StatusChip, type ColumnDef } from "@resovia/ui";
import Link from "next/link";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { day, num, taka } from "../billing/format";
import { STATE_TONE, type BillingState } from "../billing/types";
import type { TenantRow } from "./types";

const STATES: BillingState[] = ["active", "trial", "grace", "read_only", "cancelled"];

export function TenantsScreen({ rows }: { rows: TenantRow[] }) {
  const t = useT();
  const locale = useLocale();
  const [q, setQ] = React.useState("");
  const [state, setState] = React.useState<BillingState | "">("");
  const [plan, setPlan] = React.useState<PlanCode | "">("");

  const shown = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!state || r.state === state) &&
        (!plan || r.planCode === plan) &&
        (!needle ||
          r.name.toLowerCase().includes(needle) ||
          r.slug.includes(needle) ||
          (r.ownerEmail ?? "").toLowerCase().includes(needle)),
    );
  }, [rows, q, state, plan]);

  const columns = React.useMemo<ColumnDef<TenantRow, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("admin.col.business"),
        cell: ({ row }) => (
          <Link
            href={`/admin/tenants/${row.original.id}`}
            className="flex flex-col hover:underline"
            data-testid="tenant-link"
          >
            <span className="font-medium">{row.original.name}</span>
            <span className="text-xs text-muted-foreground">{row.original.slug}</span>
          </Link>
        ),
      },
      {
        id: "owner",
        header: t("admin.col.owner"),
        accessorFn: (r) => r.ownerEmail ?? "",
        cell: ({ row }) => (
          <div className="flex flex-col text-sm">
            <span>{row.original.ownerName ?? "—"}</span>
            <span className="text-xs text-muted-foreground">{row.original.ownerEmail ?? ""}</span>
          </div>
        ),
      },
      {
        id: "plan",
        header: t("admin.col.plan"),
        accessorFn: (r) => (r.planCode ? PLAN_LABELS[r.planCode][locale] : "—"),
      },
      {
        id: "state",
        header: t("admin.col.state"),
        accessorFn: (r) => r.state,
        cell: ({ row }) => (
          <StatusChip tone={STATE_TONE[row.original.state]}>
            {t(`billing.state.${row.original.state}`)}
          </StatusChip>
        ),
      },
      {
        id: "units",
        header: t("admin.col.units"),
        accessorFn: (r) => r.billedUnits ?? 0,
        cell: ({ getValue }) => (
          <span className="tabular">{num(getValue() as number, locale)}</span>
        ),
      },
      {
        accessorKey: "mrrPaisa",
        header: t("admin.col.mrr"),
        cell: ({ getValue }) => (
          <span className="tabular">{taka(getValue() as number, locale)}</span>
        ),
      },
      {
        accessorKey: "openBalancePaisa",
        header: t("admin.col.balance"),
        cell: ({ getValue }) => {
          const v = getValue() as number;
          return (
            <span className={v > 0 ? "tabular font-medium text-warning" : "tabular"}>
              {taka(v, locale)}
            </span>
          );
        },
      },
      {
        id: "renews",
        header: t("admin.col.renews"),
        accessorFn: (r) => r.currentPeriodEnd ?? r.trialEndsAt ?? "",
        cell: ({ getValue }) => {
          const v = getValue() as string;
          return v ? day(v, locale) : "—";
        },
      },
      {
        accessorKey: "createdAt",
        header: t("admin.col.created"),
        cell: ({ getValue }) => day(getValue() as string, locale),
      },
    ],
    [t, locale],
  );

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap gap-3">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("admin.search")}
          className="max-w-xs"
          data-testid="tenant-search"
        />
        <NativeSelect
          value={state}
          onChange={(e) => setState(e.target.value as BillingState | "")}
          className="w-44"
          aria-label={t("admin.col.state")}
        >
          <option value="">{t("admin.allStates")}</option>
          {STATES.map((s) => (
            <option key={s} value={s}>
              {t(`billing.state.${s}`)}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          value={plan}
          onChange={(e) => setPlan(e.target.value as PlanCode | "")}
          className="w-44"
          aria-label={t("admin.col.plan")}
        >
          <option value="">{t("admin.allPlans")}</option>
          {PLAN_CODES.map((p) => (
            <option key={p} value={p}>
              {PLAN_LABELS[p][locale]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <DataTable
        columns={columns}
        data={shown}
        getRowId={(r) => r.id}
        empty={t("admin.noTenants")}
      />
    </Card>
  );
}

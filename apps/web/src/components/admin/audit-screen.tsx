"use client";
import { Card, DataTable, type ColumnDef } from "@resovia/ui";
import Link from "next/link";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { day } from "../billing/format";
import type { AuditRow } from "./types";

export function auditTime(iso: string, locale: "en" | "bn") {
  const time = new Date(iso).toLocaleTimeString(locale === "bn" ? "bn-BD" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Dhaka",
  });
  return `${day(iso, locale)} ${time}`;
}

export function AuditTable({
  rows,
  showTenant = true,
}: {
  rows: AuditRow[];
  showTenant?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const columns = React.useMemo<ColumnDef<AuditRow, unknown>[]>(
    () => [
      {
        accessorKey: "createdAt",
        header: t("admin.when"),
        cell: ({ getValue }) => (
          <span className="whitespace-nowrap text-sm">
            {auditTime(getValue() as string, locale)}
          </span>
        ),
      },
      {
        id: "actor",
        header: t("admin.actor"),
        accessorFn: (r) => r.actorName ?? r.actorUserId,
      },
      {
        accessorKey: "action",
        header: t("admin.action"),
        cell: ({ getValue }) => <code className="text-xs">{getValue() as string}</code>,
      },
      ...(showTenant
        ? [
            {
              id: "tenant",
              header: t("admin.col.business"),
              accessorFn: (r: AuditRow) => r.tenantName ?? "",
              cell: ({ row }: { row: { original: AuditRow } }) =>
                row.original.tenantId ? (
                  <Link
                    className="hover:underline"
                    href={`/admin/tenants/${row.original.tenantId}`}
                  >
                    {row.original.tenantName ?? row.original.tenantId.slice(0, 8)}
                  </Link>
                ) : (
                  "—"
                ),
            } satisfies ColumnDef<AuditRow, unknown>,
          ]
        : []),
      {
        accessorKey: "reason",
        header: t("admin.reason"),
        enableSorting: false,
        cell: ({ getValue }) => (
          <span className="text-sm">{(getValue() as string | null) ?? "—"}</span>
        ),
      },
    ],
    [t, locale, showTenant],
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      getRowId={(r) => String(r.id)}
      empty={t("admin.auditEmpty")}
    />
  );
}

export function AuditScreen({ rows }: { rows: AuditRow[] }) {
  return (
    <Card className="p-5" data-testid="platform-audit">
      <AuditTable rows={rows} />
    </Card>
  );
}

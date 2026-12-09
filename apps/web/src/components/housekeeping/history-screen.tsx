"use client";
import { Button, Card, EmptyState, StatusChip } from "@resovia/ui";
import { ArrowLeftIcon, HistoryIcon } from "lucide-react";
import Link from "next/link";
import { useLocale, useT } from "@/i18n/client";
import { businessDay, dateTime } from "../cashbox/format";
import { STATUS_TONE } from "./shared";
import type { HkHistory } from "./types";

export function HistoryScreen({ data, timeZone }: { data: HkHistory; timeZone: string }) {
  const t = useT();
  const locale = useLocale();
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t("housekeeping.historyTitle")}</h2>
        <Button variant="outline" asChild>
          <Link href="/housekeeping/tasks">
            <ArrowLeftIcon /> {t("housekeeping.backToTasks")}
          </Link>
        </Button>
      </div>
      {data.items.length === 0 ? (
        <EmptyState icon={<HistoryIcon />} title={t("housekeeping.historyEmpty")} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-testid="history">
            <thead className="border-b text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.date")}</th>
                <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.room")}</th>
                <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.task")}</th>
                <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.status")}</th>
                <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.assignee")}</th>
                <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.inspector")}</th>
                <th className="px-4 py-2.5 font-medium">{t("housekeeping.col.note")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.items.map((task) => (
                <tr key={task.id}>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    {businessDay(task.businessDate, locale)}
                  </td>
                  <td className="px-4 py-2.5 font-semibold">{task.roomNumber}</td>
                  <td className="px-4 py-2.5">{t(`housekeeping.type.${task.type}`)}</td>
                  <td className="px-4 py-2.5">
                    <StatusChip tone={STATUS_TONE[task.status]} variant="plain" dot>
                      {t(`housekeeping.status.${task.status}`)}
                    </StatusChip>
                  </td>
                  <td className="px-4 py-2.5">{task.assignee?.name ?? "—"}</td>
                  <td className="px-4 py-2.5">
                    {task.inspector
                      ? `${task.inspector.name}, ${dateTime(task.inspectedAt!, timeZone, locale)}`
                      : "—"}
                  </td>
                  <td className="max-w-72 truncate px-4 py-2.5 text-muted-foreground">
                    {task.inspectionNote ?? task.note ?? ""}
                    {task.failCount > 0 && ` (×${task.failCount})`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">
            {t("housekeeping.page", { page: data.page, pages })}
          </span>
          <Button variant="outline" size="sm" asChild disabled={data.page <= 1}>
            <Link href={`/housekeeping/tasks?view=history&page=${Math.max(1, data.page - 1)}`}>
              {t("housekeeping.prev")}
            </Link>
          </Button>
          <Button variant="outline" size="sm" asChild disabled={data.page >= pages}>
            <Link href={`/housekeeping/tasks?view=history&page=${Math.min(pages, data.page + 1)}`}>
              {t("housekeeping.next")}
            </Link>
          </Button>
        </div>
      )}
    </div>
  );
}

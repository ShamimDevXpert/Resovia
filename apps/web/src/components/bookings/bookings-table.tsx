"use client";
import {
  Button,
  DataTable,
  EmptyState,
  Input,
  NativeSelect,
  StatusChip,
  type ColumnDef,
} from "@resovia/ui";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useLocale, useT } from "@/i18n/client";
import { api, type BookingList } from "./api";
import { diffDays, formatDate, money } from "./format";
import { SOURCE_ICONS, STATUS_TONE } from "./tone";
import { useLiveEvents } from "./use-live-events";

type Row = BookingList["items"][number];
const STATUSES = [
  "tentative",
  "confirmed",
  "checked_in",
  "checked_out",
  "cancelled",
  "no_show",
] as const;
const SOURCES = ["direct", "walk_in", "phone", "website", "ota", "agent", "corporate"] as const;

export function BookingsTable({
  propertyId,
  initial,
}: {
  propertyId: string;
  initial: BookingList;
}) {
  const t = useT();
  const locale = useLocale();
  const [data, setData] = useState(initial);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0);

  useLiveEvents(propertyId, () => setTick((n) => n + 1));

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: "25" });
    if (q.trim()) params.set("q", q.trim());
    if (status) params.set("status", status);
    if (source) params.set("source", source);
    const timer = setTimeout(() => {
      void api<BookingList>(`/properties/${propertyId}/bookings?${params}`).then(
        (r) => r.ok && setData(r.data),
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [propertyId, q, status, source, page, tick]);

  const columns = useMemo<ColumnDef<Row, unknown>[]>(
    () => [
      {
        accessorKey: "code",
        header: t("bookings.table.code"),
        cell: ({ row }) => (
          <Link
            href={`/bookings/${row.original.id}`}
            className="font-medium text-primary hover:underline"
          >
            {row.original.code}
          </Link>
        ),
      },
      {
        accessorKey: "guestName",
        header: t("bookings.table.guest"),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span>{row.original.guestName}</span>
            {row.original.guestPhone && (
              <span className="text-xs text-muted-foreground">{row.original.guestPhone}</span>
            )}
          </div>
        ),
      },
      {
        id: "rooms",
        header: t("bookings.table.rooms"),
        cell: ({ row }) => row.original.rooms.join(", ") || "—",
      },
      {
        accessorKey: "checkIn",
        header: t("bookings.table.arrival"),
        cell: ({ row }) => formatDate(row.original.checkIn, locale),
      },
      {
        accessorKey: "checkOut",
        header: t("bookings.table.departure"),
        cell: ({ row }) => formatDate(row.original.checkOut, locale),
      },
      {
        id: "nights",
        header: t("bookings.table.nights"),
        cell: ({ row }) => diffDays(row.original.checkIn, row.original.checkOut),
      },
      {
        accessorKey: "source",
        header: t("bookings.table.source"),
        cell: ({ row }) => {
          const Icon = SOURCE_ICONS[row.original.source];
          return (
            <span className="inline-flex items-center gap-1.5">
              {Icon && <Icon className="size-3.5 text-muted-foreground" />}
              {t(`bookings.source.${row.original.source}`)}
            </span>
          );
        },
      },
      {
        accessorKey: "status",
        header: t("bookings.table.status"),
        cell: ({ row }) => (
          <StatusChip tone={STATUS_TONE[row.original.status]}>
            {t(`bookings.status.${row.original.status}`)}
          </StatusChip>
        ),
      },
      {
        accessorKey: "total",
        header: t("bookings.table.total"),
        cell: ({ row }) => (
          <span className="tabular-nums">{money(row.original.total, locale)}</span>
        ),
      },
      {
        accessorKey: "balance",
        header: t("bookings.table.balance"),
        cell: ({ row }) => (
          <span
            className={
              row.original.balance > 0
                ? "font-medium text-danger tabular-nums"
                : "text-muted-foreground tabular-nums"
            }
          >
            {money(row.original.balance, locale)}
          </span>
        ),
      },
    ],
    [t, locale],
  );

  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return (
    <div className="flex flex-col gap-3">
      <DataTable
        columns={columns}
        data={data.items}
        getRowId={(r) => r.id}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="w-64"
              placeholder={t("bookings.table.search")}
              aria-label={t("bookings.table.search")}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
            <NativeSelect
              aria-label={t("bookings.table.status")}
              value={status}
              onChange={(e) => (setStatus(e.target.value), setPage(1))}
            >
              <option value="">{t("bookings.table.allStatuses")}</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(`bookings.status.${s}`)}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label={t("bookings.table.source")}
              value={source}
              onChange={(e) => (setSource(e.target.value), setPage(1))}
            >
              <option value="">{t("bookings.table.allSources")}</option>
              {SOURCES.map((s) => (
                <option key={s} value={s}>
                  {t(`bookings.source.${s}`)}
                </option>
              ))}
            </NativeSelect>
          </div>
        }
        empty={
          <EmptyState
            icon={<CalendarDays />}
            title={t("bookings.table.empty")}
            description={t("bookings.table.emptyDescription")}
          />
        }
      />
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
          {t("bookings.table.page", { page, pages })}
          <Button
            variant="outline"
            size="icon-sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
            aria-label={t("bookings.previous")}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
            aria-label={t("bookings.next")}
          >
            <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  );
}

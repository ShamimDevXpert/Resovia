"use client";
import { ORDER_STATUSES, ORDER_TYPES } from "@resovia/core/restaurant";
import {
  Button,
  EmptyState,
  Input,
  NativeSelect,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@resovia/ui";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@resovia/ui/primitives/dialog";
import { ReceiptTextIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { useT } from "@/i18n/client";
import { clock, dateTime } from "../cashbox/format";
import { OrderDetail, type OrderAbilities } from "./order-detail";
import {
  money,
  ORDER_TONE,
  orderStatusLabel,
  placeOf,
  TABLE_TONE,
  tableLabel,
  typeLabel,
  useL,
  useRestaurantLive,
} from "./shared";
import type { OrderPage } from "./types";

type Props = {
  propertyId: string;
  timeZone: string;
  data: OrderPage;
  filters: { status: string; type: string; date: string; q: string };
  outletQuery: string;
  abilities: OrderAbilities;
};

export function OrdersScreen({
  propertyId,
  timeZone,
  data,
  filters,
  outletQuery,
  abilities,
}: Props) {
  const t = useT();
  const l = useL();
  useRestaurantLive(propertyId);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const open = data.items.find((o) => o.id === openId) ?? null;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const outlet = new URLSearchParams(outletQuery.replace(/^\?/, "")).get("outlet");
  const pageHref = (page: number) => {
    const q = new URLSearchParams();
    if (outlet) q.set("outlet", outlet);
    for (const [k, v] of Object.entries(filters)) if (v) q.set(k, v);
    q.set("page", String(page));
    return `/restaurant/orders?${q.toString()}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-wrap items-end gap-3" action="/restaurant/orders">
        {outlet && <input type="hidden" name="outlet" value={outlet} />}
        <label className="flex flex-col gap-1 text-sm">
          {t("restaurant.orders.status")}
          <NativeSelect name="status" defaultValue={filters.status}>
            <option value="">{t("restaurant.orders.any")}</option>
            <option value="live">{t("restaurant.orders.live")}</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {orderStatusLabel(s, l)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("restaurant.orders.type")}
          <NativeSelect name="type" defaultValue={filters.type}>
            <option value="">{t("restaurant.orders.any")}</option>
            {ORDER_TYPES.map((s) => (
              <option key={s} value={s}>
                {typeLabel(s, l)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("restaurant.orders.date")}
          <Input type="date" name="date" defaultValue={filters.date} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("restaurant.orders.search")}
          <Input
            name="q"
            defaultValue={filters.q}
            placeholder={t("restaurant.orders.searchHint")}
          />
        </label>
        <Button type="submit" variant="outline">
          {t("restaurant.orders.apply")}
        </Button>
      </form>

      {data.items.length === 0 ? (
        <EmptyState icon={<ReceiptTextIcon />} title={t("restaurant.orders.none")} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("restaurant.orders.code")}</TableHead>
                <TableHead>{t("restaurant.orders.where")}</TableHead>
                <TableHead>{t("restaurant.orders.type")}</TableHead>
                <TableHead>{t("restaurant.orders.opened")}</TableHead>
                <TableHead>{t("restaurant.orders.status")}</TableHead>
                <TableHead className="text-right">{t("restaurant.pos.total")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((o) => (
                <TableRow key={o.id} className="cursor-pointer" onClick={() => setOpenId(o.id)}>
                  <TableCell className="font-medium">
                    <button type="button" className="hover:underline">
                      {o.code}
                    </button>
                  </TableCell>
                  <TableCell>
                    {placeOf(o, t, l)}
                    {o.guestName && <span className="text-muted-foreground"> · {o.guestName}</span>}
                  </TableCell>
                  <TableCell>{typeLabel(o.type, l)}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {dateTime(o.openedAt, timeZone, l)}
                  </TableCell>
                  <TableCell>
                    {o.state ? (
                      <StatusChip tone={TABLE_TONE[o.state]}>{tableLabel(o.state, l)}</StatusChip>
                    ) : (
                      <StatusChip tone={ORDER_TONE[o.status]}>
                        {orderStatusLabel(o.status, l)}
                      </StatusChip>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {money(
                      o.status === "settled" ? (o.paidPaisa ?? o.totalPaisa) : o.totalPaisa,
                      l,
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">
            {t("restaurant.orders.pageOf", { page: data.page, pages, total: data.total })}
          </span>
          <div className="flex gap-2">
            {data.page > 1 && (
              <Button asChild variant="outline" size="sm">
                <Link href={pageHref(data.page - 1)}>{t("restaurant.orders.prev")}</Link>
              </Button>
            )}
            {data.page < pages && (
              <Button asChild variant="outline" size="sm">
                <Link href={pageHref(data.page + 1)}>{t("restaurant.orders.next")}</Link>
              </Button>
            )}
          </div>
        </div>
      )}

      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpenId(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {placeOf(open, t, l)} · {typeLabel(open.type, l)}
                </DialogTitle>
                <p className="text-sm text-muted-foreground">
                  {t("restaurant.orders.openedBy", {
                    time: clock(open.openedAt, timeZone, l),
                    name: open.openedBy?.name ?? t("restaurant.orders.guestQr"),
                  })}
                </p>
              </DialogHeader>
              <OrderDetail
                propertyId={propertyId}
                order={open}
                abilities={abilities}
                onDone={(what) => what !== "changed" && setOpenId(null)}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

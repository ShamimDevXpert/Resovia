"use client";
import { CASH_CATEGORIES } from "@resovia/core/cashbox";
import { Button, Card, Input, NativeSelect } from "@resovia/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { ReverseDialog } from "./dialogs";
import { categoryLabel, signedTaka } from "./format";
import { MovementsTable } from "./movements-table";
import type { CashboxSummary, CashEntry, Movements } from "./types";

export type MovementQuery = {
  cashboxId?: string;
  from?: string;
  to?: string;
  direction?: string;
  category?: string;
  q?: string;
  page?: number;
};

export function MovementsScreen({
  propertyId,
  timeZone,
  cashboxes,
  data,
  query,
  canWrite,
}: {
  propertyId: string;
  timeZone: string;
  cashboxes: CashboxSummary[];
  data: Movements;
  query: MovementQuery;
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [reversing, setReversing] = React.useState<CashEntry | null>(null);
  const openSessionIds = React.useMemo(
    () => new Set(cashboxes.flatMap((b) => (b.session ? [b.session.id] : []))),
    [cashboxes],
  );
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const pageHref = (page: number) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...query, page })) if (v) p.set(k, String(v));
    return `/cashbox/movements?${p.toString()}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6" action="/cashbox/movements">
          <NativeSelect
            name="cashboxId"
            defaultValue={query.cashboxId ?? ""}
            aria-label={t("cashbox.drawer")}
          >
            <option value="">{t("cashbox.allDrawers")}</option>
            {cashboxes.map((b) => (
              <option key={b.id} value={b.id}>
                {b.kind === "front_desk" ? t("cashbox.frontDesk") : b.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            name="direction"
            defaultValue={query.direction ?? ""}
            aria-label={t("cashbox.direction")}
          >
            <option value="">{t("cashbox.bothDirections")}</option>
            <option value="in">{t("cashbox.in")}</option>
            <option value="out">{t("cashbox.out")}</option>
          </NativeSelect>
          <NativeSelect
            name="category"
            defaultValue={query.category ?? ""}
            aria-label={t("cashbox.category")}
          >
            <option value="">{t("cashbox.allCategories")}</option>
            {CASH_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c, locale)}
              </option>
            ))}
          </NativeSelect>
          <Input type="date" name="from" defaultValue={query.from} aria-label={t("forms.from")} />
          <Input type="date" name="to" defaultValue={query.to} aria-label={t("forms.to")} />
          <div className="flex gap-2">
            <Input name="q" defaultValue={query.q} placeholder={t("cashbox.search")} />
            <Button type="submit" variant="outline">
              {t("cashbox.apply")}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="flex flex-col gap-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>{t("cashbox.entries", { n: data.total })}</span>
          <span className="tabular font-medium text-foreground">
            {t("cashbox.net", { amount: signedTaka(data.netPaisa, locale) })}
          </span>
        </div>
        <MovementsTable
          entries={data.items}
          timeZone={timeZone}
          openSessionIds={openSessionIds}
          canWrite={canWrite}
          showDrawer
          onReverse={setReversing}
          empty={t("cashbox.noMovements")}
        />
        {pages > 1 && (
          <div className="flex items-center justify-end gap-2">
            <Button asChild variant="outline" size="sm" disabled={data.page <= 1}>
              <Link href={pageHref(Math.max(1, data.page - 1))}>{t("cashbox.previous")}</Link>
            </Button>
            <span className="tabular text-sm text-muted-foreground">
              {data.page} / {pages}
            </span>
            <Button asChild variant="outline" size="sm" disabled={data.page >= pages}>
              <Link href={pageHref(Math.min(pages, data.page + 1))}>{t("cashbox.next")}</Link>
            </Button>
          </div>
        )}
      </Card>
      <ReverseDialog
        base={`/properties/${propertyId}`}
        entry={reversing}
        onOpenChange={(v) => !v && setReversing(null)}
        onDone={() => router.refresh()}
      />
    </div>
  );
}

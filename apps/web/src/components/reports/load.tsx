import "server-only";
import { findModule } from "@resovia/core";
import { EmptyState } from "@resovia/ui";
import { LockIcon } from "lucide-react";
import type { T } from "@/i18n";
import type { ModuleContext } from "../rooms-rates/module-frame";
import { REPORT_TABS, type Range, type ReportTab } from "./range";
import { CashboxView, OccupancyView, PaymentsView, PosItemsView, RevenueView } from "./views";

/** Fetches one report and renders its body (shared by the screen and the print page). */
export async function renderReport(
  tab: ReportTab,
  ctx: ModuleContext,
  range: Range,
  features: readonly string[],
  t: T,
  outletId?: string | null,
) {
  const locale = ctx.locale;
  const needs =
    tab === "restaurant"
      ? "restaurant"
      : tab === "occupancy" || tab === "revenue"
        ? "bookings"
        : null;
  if (needs && !features.includes(needs)) {
    return (
      <EmptyState
        icon={<LockIcon />}
        title={t("placeholder.lockedTitle")}
        description={t("reports.locked", { module: findModule(needs)?.label[locale] ?? needs })}
      />
    );
  }
  const q = `?from=${range.from}&to=${range.to}${outletId ? `&outletId=${outletId}` : ""}`;
  const data = await ctx.load<never>(`/reports/${REPORT_TABS[tab]}${q}`);
  switch (tab) {
    case "occupancy":
      return <OccupancyView data={data} t={t} locale={locale} />;
    case "revenue":
      return <RevenueView data={data} t={t} locale={locale} />;
    case "payments":
      return <PaymentsView data={data} t={t} locale={locale} />;
    case "cashbox":
      return <CashboxView data={data} t={t} locale={locale} />;
    case "restaurant":
      return <PosItemsView data={data} t={t} locale={locale} />;
  }
}

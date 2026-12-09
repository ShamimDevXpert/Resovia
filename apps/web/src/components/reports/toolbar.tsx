import { Button, Input } from "@resovia/ui";
import { Download, Printer } from "lucide-react";
import Link from "next/link";
import type { MessageKey, T } from "@/i18n";
import { presets, type Range } from "./range";

/** Date range form, quick ranges, CSV and print/PDF. A plain GET form: works without JavaScript. */
export function ReportToolbar({
  t,
  tab,
  range,
  timeZone,
  csvHref,
  printHref,
  extra,
}: {
  t: T;
  tab: string;
  range: Range;
  timeZone: string;
  csvHref: string;
  printHref: string;
  extra?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 print:hidden">
      <form
        className="flex flex-wrap items-end gap-3"
        action={`/reports/${tab}`}
        data-testid="report-range"
      >
        <label className="flex flex-col gap-1 text-sm">
          {t("reports.from")}
          <Input type="date" name="from" defaultValue={range.from} required />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {t("reports.to")}
          <Input type="date" name="to" defaultValue={range.to} required />
        </label>
        {extra}
        <Button type="submit" variant="outline">
          {t("reports.apply")}
        </Button>
        <div className="ml-auto flex gap-2">
          <Button asChild variant="outline">
            <a href={csvHref} data-testid="export-csv" download>
              <Download className="size-4" aria-hidden /> {t("reports.csv")}
            </a>
          </Button>
          <Button asChild variant="outline">
            <Link href={printHref} target="_blank" data-testid="export-pdf">
              <Printer className="size-4" aria-hidden /> {t("reports.pdf")}
            </Link>
          </Button>
        </div>
      </form>
      <div className="flex flex-wrap gap-2 text-sm">
        {presets(timeZone).map((p) => {
          const active = p.from === range.from && p.to === range.to;
          return (
            <Link
              key={p.key}
              href={`/reports/${tab}?from=${p.from}&to=${p.to}`}
              className={`rounded-full border px-3 py-1 ${active ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}
            >
              {t(`reports.preset.${p.key}` as MessageKey)}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

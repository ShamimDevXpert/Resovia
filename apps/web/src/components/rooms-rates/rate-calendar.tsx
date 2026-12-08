"use client";
import { formatTaka } from "@resovia/core/money";
import { addDays, dayOfWeek } from "@resovia/core/rates";
import { Banner, Button, Card, cn, Input, Label } from "@resovia/ui";
import { ChevronLeftIcon, ChevronRightIcon, LockIcon } from "lucide-react";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { apiGet, apiSend } from "./client-api";
import { CheckboxPill, takaInput } from "./form";
import { formatDate, type AvailabilityDay, type AvailabilityRow } from "./types";

const SOURCE_DOT: Record<AvailabilityDay["priceSource"], string> = {
  override: "bg-primary",
  seasonal: "bg-accent",
  weekend: "bg-info",
  base: "bg-transparent",
};
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

const monthStart = (date: string) => `${date.slice(0, 7)}-01`;
const nextMonth = (first: string) => {
  const [y, m] = first.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};
const prevMonth = (first: string) => {
  const [y, m] = first.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
};

type TriState = "keep" | "set" | "clear";

export function RateCalendar({
  propertyId,
  today,
  initialMonth,
  initialRows,
  canWrite,
}: {
  propertyId: string;
  today: string;
  initialMonth: string;
  initialRows: AvailabilityRow[];
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const bangla = locale === "bn";
  const [month, setMonth] = React.useState(initialMonth);
  const [rows, setRows] = React.useState(initialRows);
  const [loading, setLoading] = React.useState(false);
  const [anchor, setAnchor] = React.useState<string | null>(null);
  const [range, setRange] = React.useState<{ from: string; to: string } | null>(null);
  const [selectedTypes, setSelectedTypes] = React.useState<Set<string>>(
    () => new Set(initialRows.map((r) => r.roomTypeId)),
  );
  const [message, setMessage] = React.useState<{ tone: "success" | "danger"; text: string } | null>(
    null,
  );
  const base = `/properties/${propertyId}`;

  const load = React.useCallback(
    async (first: string) => {
      setLoading(true);
      try {
        setRows(
          await apiGet<AvailabilityRow[]>(
            `${base}/availability?from=${first}&to=${nextMonth(first)}`,
          ),
        );
      } finally {
        setLoading(false);
      }
    },
    [base],
  );

  const go = (first: string) => {
    setMonth(first);
    setAnchor(null);
    void load(first);
  };

  const dates = rows[0]?.days.map((d) => d.date) ?? [];

  const pick = (date: string, roomTypeId: string) => {
    if (!canWrite) return;
    if (!anchor) {
      setAnchor(date);
      setRange({ from: date, to: date });
      setSelectedTypes(new Set([roomTypeId]));
    } else {
      const [a, b] = anchor <= date ? [anchor, date] : [date, anchor];
      setRange({ from: a, to: b });
      setSelectedTypes((s) => new Set([...s, roomTypeId]));
      setAnchor(null);
    }
  };

  const inRange = (date: string, roomTypeId: string) =>
    range !== null && selectedTypes.has(roomTypeId) && date >= range.from && date <= range.to;

  const apply = async (form: FormData) => {
    if (!range) return;
    const priceMode = form.get("priceMode") as TriState;
    const salesMode = form.get("salesMode") as "keep" | "open" | "close";
    const stayMode = form.get("stayMode") as TriState;
    const priceText = String(form.get("price") ?? "").replace(/[,৳\s]/g, "");
    const body = {
      roomTypeIds: [...selectedTypes],
      from: range.from,
      to: addDays(range.to, 1),
      daysOfWeek: form.getAll("days").map(Number),
      ...(priceMode === "set" ? { pricePaisa: Math.round(Number(priceText) * 100) } : {}),
      ...(priceMode === "clear" ? { pricePaisa: null } : {}),
      ...(salesMode !== "keep" ? { closed: salesMode === "close" } : {}),
      ...(stayMode === "set" ? { minStay: Number(form.get("minStay")) } : {}),
      ...(stayMode === "clear" ? { minStay: null } : {}),
    };
    const res = await apiSend<{ nights: number }>("PUT", `${base}/rate-overrides`, body);
    if (!res.ok) {
      setMessage({ tone: "danger", text: res.message });
      return;
    }
    setMessage({ tone: "success", text: t("rates.applied", { n: res.data.nights }) });
    await load(month);
  };

  const monthLabel = new Intl.DateTimeFormat(bangla ? "bn-BD" : "en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${month}T00:00:00Z`));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("rates.prev")}
            onClick={() => go(prevMonth(month))}
          >
            <ChevronLeftIcon />
          </Button>
          <h2 className="min-w-40 text-center text-lg font-semibold">{monthLabel}</h2>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("rates.next")}
            onClick={() => go(nextMonth(month))}
          >
            <ChevronRightIcon />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => go(monthStart(today))}>
            {t("rates.today")}
          </Button>
        </div>
        <Legend />
      </div>

      <Card className={cn("overflow-x-auto p-0", loading && "opacity-60")}>
        <table className="w-full border-collapse text-xs" aria-label={monthLabel}>
          <thead>
            <tr>
              <th className="sticky left-0 z-10 min-w-40 border-b bg-card px-3 py-2 text-left font-medium">
                {t("rates.roomTypes")}
              </th>
              {dates.map((d) => {
                const dow = dayOfWeek(d);
                return (
                  <th
                    key={d}
                    scope="col"
                    className={cn(
                      "min-w-16 border-b border-l px-1 py-1.5 text-center font-medium",
                      (dow === 5 || dow === 6) && "bg-muted/60",
                      d === today && "text-primary",
                    )}
                  >
                    <div className="text-[10px] uppercase text-muted-foreground">
                      {new Intl.DateTimeFormat(bangla ? "bn-BD" : "en-GB", {
                        weekday: "short",
                        timeZone: "UTC",
                      }).format(new Date(`${d}T00:00:00Z`))}
                    </div>
                    <div className="tabular text-sm">{Number(d.slice(8))}</div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.roomTypeId}>
                <th
                  scope="row"
                  className="sticky left-0 z-10 border-b bg-card px-3 py-2 text-left font-medium"
                >
                  {row.roomTypeName}
                </th>
                {row.days.map((day) => (
                  <td key={day.date} className="border-b border-l p-0">
                    <button
                      type="button"
                      disabled={!canWrite}
                      onClick={() => pick(day.date, row.roomTypeId)}
                      title={`${formatDate(day.date, locale)} · ${t(`rates.sources.${day.priceSource}`)}${day.minStay > 1 ? ` · ${t("rates.minStay")} ${day.minStay}` : ""}`}
                      className={cn(
                        "flex h-14 w-full flex-col items-center justify-center gap-0.5 px-1 transition-colors",
                        canWrite && "hover:bg-muted",
                        day.closed &&
                          "bg-danger/8 text-danger [background-image:repeating-linear-gradient(135deg,transparent,transparent_4px,color-mix(in_oklab,currentColor_8%,transparent)_4px,color-mix(in_oklab,currentColor_8%,transparent)_8px)]",
                        inRange(day.date, row.roomTypeId) &&
                          "bg-primary/15 ring-2 ring-primary ring-inset",
                      )}
                    >
                      <span className="flex items-center gap-1 tabular font-medium">
                        <span
                          aria-hidden
                          className={cn("size-1.5 rounded-full", SOURCE_DOT[day.priceSource])}
                        />
                        {formatTaka(day.price, { bangla, decimals: "never", symbol: false })}
                      </span>
                      <span
                        className={cn(
                          "tabular text-[10px]",
                          day.free === 0 ? "text-danger" : "text-muted-foreground",
                        )}
                      >
                        {day.closed ? (
                          <span className="inline-flex items-center gap-0.5">
                            <LockIcon className="size-2.5" />
                            {t("rates.closed")}
                          </span>
                        ) : (
                          `${day.free}/${day.total}`
                        )}
                        {day.minStay > 1 && !day.closed && ` · ${day.minStay}+`}
                      </span>
                      {day.oversold > 0 && (
                        <span className="text-[10px] font-semibold text-danger">
                          {t("rates.oversold", { n: day.oversold })}
                        </span>
                      )}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {canWrite && rows.length > 0 && (
        <BulkPanel
          key={`${range?.from}-${range?.to}`}
          rows={rows}
          range={range}
          setRange={setRange}
          selectedTypes={selectedTypes}
          setSelectedTypes={setSelectedTypes}
          onApply={apply}
          message={message}
          firstPrice={
            range
              ? rows
                  .find((r) => selectedTypes.has(r.roomTypeId))
                  ?.days.find((d) => d.date === range.from)?.price
              : undefined
          }
          dates={dates}
        />
      )}
    </div>
  );
}

function Legend() {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
      <span>{t("rates.legend")}</span>
      {(["override", "seasonal", "weekend"] as const).map((s) => (
        <span key={s} className="inline-flex items-center gap-1">
          <span className={cn("size-2 rounded-full", SOURCE_DOT[s])} />
          {t(`rates.sources.${s}`)}
        </span>
      ))}
    </div>
  );
}

function BulkPanel({
  rows,
  range,
  setRange,
  selectedTypes,
  setSelectedTypes,
  onApply,
  message,
  firstPrice,
  dates,
}: {
  rows: AvailabilityRow[];
  range: { from: string; to: string } | null;
  setRange: (r: { from: string; to: string } | null) => void;
  selectedTypes: Set<string>;
  setSelectedTypes: (s: Set<string>) => void;
  onApply: (form: FormData) => Promise<void>;
  message: { tone: "success" | "danger"; text: string } | null;
  firstPrice: number | undefined;
  dates: string[];
}) {
  const t = useT();
  const locale = useLocale();
  const [pending, startTransition] = React.useTransition();
  const [priceMode, setPriceMode] = React.useState<TriState>("keep");
  const [stayMode, setStayMode] = React.useState<TriState>("keep");
  const weekday = (d: number) =>
    new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
      weekday: "short",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(2027, 0, 3 + d)));

  return (
    <Card className="p-5">
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          startTransition(() => onApply(data));
        }}
      >
        <div>
          <h3 className="font-semibold">{t("rates.bulkTitle")}</h3>
          <p className="text-sm text-muted-foreground">
            {range ? t("rates.bulkHint") : t("rates.selectRange")}
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-[auto_1fr]">
          <div className="flex gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bulk-from">{t("forms.from")}</Label>
              <Input
                id="bulk-from"
                type="date"
                required
                value={range?.from ?? ""}
                min={dates[0]}
                onChange={(e) =>
                  setRange({
                    from: e.target.value,
                    to: range?.to && range.to >= e.target.value ? range.to : e.target.value,
                  })
                }
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="bulk-to">{t("forms.to")}</Label>
              <Input
                id="bulk-to"
                type="date"
                required
                value={range?.to ?? ""}
                min={range?.from}
                onChange={(e) => range && setRange({ from: range.from, to: e.target.value })}
              />
            </div>
          </div>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">{t("rates.roomTypes")}</legend>
            <div className="flex flex-wrap gap-2">
              {rows.map((r) => (
                <label
                  key={r.roomTypeId}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:text-primary"
                >
                  <input
                    type="checkbox"
                    className="sr-only"
                    checked={selectedTypes.has(r.roomTypeId)}
                    onChange={(e) => {
                      const next = new Set(selectedTypes);
                      if (e.target.checked) next.add(r.roomTypeId);
                      else next.delete(r.roomTypeId);
                      setSelectedTypes(next);
                    }}
                  />
                  {r.roomTypeName}
                </label>
              ))}
            </div>
          </fieldset>
        </div>

        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">{t("rates.weekdays")}</legend>
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map((d) => (
              <CheckboxPill key={d} name="days" value={String(d)}>
                {weekday(d)}
              </CheckboxPill>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-4 md:grid-cols-3">
          <Choice
            legend={t("rates.priceAction")}
            name="priceMode"
            value={priceMode}
            onChange={(v) => setPriceMode(v as TriState)}
            options={[
              ["keep", t("rates.keep")],
              ["set", t("rates.set")],
              ["clear", t("rates.clear")],
            ]}
          >
            {priceMode === "set" && (
              <Input
                name="price"
                inputMode="decimal"
                required
                aria-label={t("rates.price")}
                placeholder={t("rates.price")}
                defaultValue={takaInput(firstPrice)}
              />
            )}
          </Choice>
          <Choice
            legend={t("rates.availability")}
            name="salesMode"
            defaultValue="keep"
            options={[
              ["keep", t("rates.keep")],
              ["open", t("rates.open")],
              ["close", t("rates.close")],
            ]}
          />
          <Choice
            legend={t("rates.minStayAction")}
            name="stayMode"
            value={stayMode}
            onChange={(v) => setStayMode(v as TriState)}
            options={[
              ["keep", t("rates.keep")],
              ["set", t("rates.set")],
              ["clear", t("rates.clearStay")],
            ]}
          >
            {stayMode === "set" && (
              <Input
                name="minStay"
                type="number"
                min={1}
                max={60}
                required
                defaultValue={2}
                aria-label={t("rates.minStay")}
              />
            )}
          </Choice>
        </div>

        {message && (
          <Banner tone={message.tone === "success" ? "success" : "danger"}>{message.text}</Banner>
        )}

        <div className="flex justify-end">
          <Button type="submit" disabled={pending || !range || selectedTypes.size === 0}>
            {pending ? t("forms.saving") : t("rates.apply")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Choice({
  legend,
  name,
  options,
  value,
  defaultValue,
  onChange,
  children,
}: {
  legend: string;
  name: string;
  options: [string, string][];
  value?: string;
  defaultValue?: string;
  onChange?: (v: string) => void;
  children?: React.ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="inline-flex w-fit rounded-lg border bg-muted/40 p-0.5">
        {options.map(([v, label]) => (
          <label
            key={v}
            className="cursor-pointer rounded-md px-3 py-1.5 text-sm text-muted-foreground has-[:checked]:bg-card has-[:checked]:text-foreground has-[:checked]:shadow-xs"
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={v}
              {...(value !== undefined
                ? { checked: value === v, onChange: () => onChange?.(v) }
                : { defaultChecked: defaultValue === v })}
            />
            {label}
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  );
}

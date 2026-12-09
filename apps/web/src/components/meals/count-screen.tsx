"use client";
import { MEAL_LABELS, MEALS, type Meal } from "@resovia/core/meals";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  StatusChip,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@resovia/ui";
import { CoffeeIcon, MoonIcon, SoupIcon, UtensilsIcon } from "lucide-react";
import Link from "next/link";
import { businessDay } from "@/components/cashbox/format";
import { useLocale, useT } from "@/i18n/client";
import { lbl, useFilters } from "../ops/kit";
import type { MealCountData } from "../ops/types";

const ICONS: Record<Meal, React.ReactNode> = {
  breakfast: <CoffeeIcon />,
  lunch: <SoupIcon />,
  dinner: <MoonIcon />,
};

const weekday = (date: string, locale: "en" | "bn") =>
  new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

export function MealCountScreen({ data }: { data: MealCountData }) {
  const t = useT();
  const locale = useLocale();
  const setFilter = useFilters();
  const anyone = data.meals.some((m) => m.total > 0);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          type="date"
          aria-label={t("meals.date")}
          className="w-44"
          defaultValue={data.date}
          onChange={(e) =>
            setFilter({ date: e.target.value === data.today ? null : e.target.value })
          }
        />
        <span className="text-sm text-muted-foreground">
          {data.date === data.today ? t("meals.businessDate") : businessDay(data.date, locale)}
          {" · "}
          {t("meals.guestsStaying", { n: data.guestsStaying })}
        </span>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {data.meals.map((m) => (
          <Card key={m.meal} data-testid={`meal-${m.meal}`}>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base [&_svg]:size-4">
                {ICONS[m.meal]} {lbl(MEAL_LABELS[m.meal], locale)}
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex items-baseline gap-2">
                <span className="tabular text-3xl font-semibold">{m.total}</span>
                <span className="text-sm text-muted-foreground">
                  {t("meals.covers", { adults: m.adults, children: m.children })}
                </span>
              </div>
              {Object.keys(m.byPlan).length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {Object.entries(m.byPlan).map(([plan, n]) => (
                    <StatusChip key={plan} tone="primary">
                      {plan}: {n}
                    </StatusChip>
                  ))}
                </div>
              )}
              {m.bookings.length > 0 && (
                <ul className="divide-y text-sm">
                  {m.bookings.map((b) => (
                    <li
                      key={b.bookingId}
                      className="flex items-center justify-between gap-2 py-1.5"
                    >
                      <Link
                        href={`/bookings/${b.bookingId}`}
                        className="min-w-0 truncate hover:underline"
                      >
                        <span className="font-medium">{b.rooms.join(", ") || "—"}</span>{" "}
                        <span className="text-muted-foreground">{b.guestName}</span>
                      </Link>
                      <span className="tabular shrink-0 text-muted-foreground">
                        {b.adults}+{b.children} · {b.planCode}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
      {!anyone && (
        <EmptyState
          icon={<UtensilsIcon />}
          title={t("meals.noneToday")}
          description={t("meals.noneTodayHint")}
        />
      )}
      <Card className="p-4">
        <h2 className="mb-2 text-sm font-medium">{t("meals.nextDays")}</h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("meals.date")}</TableHead>
              {MEALS.map((m) => (
                <TableHead key={m} className="text-right">
                  {lbl(MEAL_LABELS[m], locale)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.forecast.map((d) => (
              <TableRow key={d.date}>
                <TableCell>
                  <button
                    type="button"
                    className="hover:underline"
                    onClick={() => setFilter({ date: d.date === data.today ? null : d.date })}
                  >
                    {weekday(d.date, locale)} {businessDay(d.date, locale)}
                  </button>
                </TableCell>
                {MEALS.map((m) => (
                  <TableCell key={m} className="tabular text-right">
                    {d[m] || "—"}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

"use client";
import { MEAL_LABELS, MEALS } from "@resovia/core/meals";
import { Button, Card, CardContent, CardHeader, CardTitle, NativeSelect } from "@resovia/ui";
import { UtensilsIcon } from "lucide-react";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { lbl, named, useTaka, useWrite } from "../ops/kit";
import type { BookingMealPlan } from "../ops/types";

/** The booking page card: which meal plan the stay is on, and a switch for staff who may change it. */
export function BookingMealPlanCard({
  propertyId,
  data,
  canWrite,
}: {
  propertyId: string;
  data: BookingMealPlan;
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const formatTaka = useTaka();
  const write = useWrite();
  const { booking, plans } = data;
  const [choice, setChoice] = React.useState(booking.mealPlanId ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  React.useEffect(() => setChoice(booking.mealPlanId ?? ""), [booking.mealPlanId]);
  const current = plans.find((p) => p.id === booking.mealPlanId) ?? null;
  const editable = canWrite && ["tentative", "confirmed", "checked_in"].includes(booking.status);

  const describe = (p: (typeof plans)[number]) => {
    const meals = MEALS.filter((m) => p[m]).map((m) => lbl(MEAL_LABELS[m], locale));
    return `${meals.join(", ") || t("meals.roomOnly")} · ${
      p.included ? t("meals.included") : `${formatTaka(p.priceAdultPaisa)} / ${t("meals.adult")}`
    }`;
  };

  const save = () =>
    startTransition(async () => {
      setError(null);
      const res = await write<{ postedPaisa: number }>(
        "PUT",
        `/properties/${propertyId}/meals/bookings/${booking.id}`,
        { mealPlanId: choice || null, expectedVersion: booking.version },
      );
      if (res.error) setError(res.error);
    });

  return (
    <Card data-testid="booking-meal-plan">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base [&_svg]:size-4">
          <UtensilsIcon /> {t("meals.bookingPlan")}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            <NativeSelect
              aria-label={t("meals.bookingPlan")}
              className="w-auto min-w-56"
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
            >
              <option value="">{t("meals.noPlan")}</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} · {named(p, locale)}
                </option>
              ))}
            </NativeSelect>
            <Button
              size="sm"
              onClick={save}
              disabled={pending || choice === (booking.mealPlanId ?? "")}
            >
              {pending ? t("forms.saving") : t("forms.save")}
            </Button>
          </div>
        ) : (
          <div className="font-medium">
            {current ? `${current.code} · ${named(current, locale)}` : t("meals.noPlan")}
          </div>
        )}
        {(() => {
          const shown = plans.find((p) => p.id === choice);
          return shown ? <p className="text-muted-foreground">{describe(shown)}</p> : null;
        })()}
        {booking.status === "checked_in" && editable && (
          <p className="text-xs text-muted-foreground">{t("meals.changeInHouse")}</p>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

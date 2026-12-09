"use client";
import { Button, Input, NativeSelect } from "@resovia/ui";
import { PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import { Field, FormDialog, text } from "../rooms-rates/form";
import { pct, rbError } from "./shared";
import type { Outlet } from "./types";

const KINDS = ["restaurant", "bar", "cafe", "room_service"] as const;

/** Percent text ("10", "7.5") → basis points; empty → null. */
const bps = (v: string): number | null => (v.trim() === "" ? null : Math.round(Number(v) * 100));
const pctInput = (b: number | null) => (b == null ? "" : String(b / 100));

export function SettingsScreen({
  propertyId,
  outlet,
  canManage,
}: {
  propertyId: string;
  outlet: Outlet;
  canManage: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const [saving, setSaving] = React.useState(false);
  const [adding, setAdding] = React.useState(false);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <form
        className="flex flex-col gap-4 rounded-2xl border bg-card p-5"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const sc = bps(String(f.get("serviceCharge") ?? ""));
          const vat = bps(String(f.get("vat") ?? ""));
          const limit = bps(String(f.get("limit") ?? ""));
          if (
            [sc, vat, limit].some((x) => x !== null && (!Number.isFinite(x) || x < 0 || x > 10_000))
          )
            return toast({ tone: "danger", text: t("restaurant.settings.badPercent") });
          setSaving(true);
          const res = await apiSend(
            "PATCH",
            `/properties/${propertyId}/restaurant/outlets/${outlet.id}`,
            {
              name: text(f, "name"),
              kind: text(f, "kind"),
              serviceChargeBps: sc,
              vatBps: vat,
              waiterDiscountLimitBps: limit ?? 0,
              qrOrdering: f.get("qrOrdering") === "on",
              kdsSound: f.get("kdsSound") === "on",
              isActive: f.get("isActive") === "on",
            },
          );
          setSaving(false);
          if (!res.ok) return toast({ tone: "danger", text: rbError(t, res) });
          toast({ tone: "success", text: t("restaurant.settings.saved") });
          router.refresh();
        }}
      >
        <h2 className="font-semibold">{t("restaurant.settings.outlet")}</h2>
        <fieldset disabled={!canManage} className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("restaurant.settings.name")}>
              <Input name="name" required maxLength={60} defaultValue={outlet.name} />
            </Field>
            <Field label={t("restaurant.settings.kind")}>
              <NativeSelect name="kind" defaultValue={outlet.kind}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`restaurant.settings.kinds.${k}`)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field
              label={t("restaurant.settings.serviceCharge")}
              hint={t("restaurant.settings.propertyDefault", {
                pct: pct(outlet.effective.serviceChargeBps),
              })}
            >
              <Input
                name="serviceCharge"
                inputMode="decimal"
                defaultValue={pctInput(outlet.serviceChargeBps)}
              />
            </Field>
            <Field
              label={t("restaurant.settings.vat")}
              hint={t("restaurant.settings.propertyDefault", { pct: pct(outlet.effective.vatBps) })}
            >
              <Input name="vat" inputMode="decimal" defaultValue={pctInput(outlet.vatBps)} />
            </Field>
            <Field
              label={t("restaurant.settings.waiterLimit")}
              hint={t("restaurant.settings.waiterLimitHint")}
            >
              <Input
                name="limit"
                inputMode="decimal"
                defaultValue={pctInput(outlet.waiterDiscountLimitBps)}
              />
            </Field>
          </div>
          <div className="flex flex-col gap-2 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="qrOrdering" defaultChecked={outlet.qrOrdering} />
              {t("restaurant.settings.qrOrdering")}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="kdsSound" defaultChecked={outlet.kdsSound} />
              {t("restaurant.settings.kdsSound")}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="isActive" defaultChecked={outlet.isActive} />
              {t("restaurant.settings.active")}
            </label>
          </div>
          {canManage && (
            <div>
              <Button type="submit" disabled={saving}>
                {saving ? t("forms.saving") : t("forms.save")}
              </Button>
            </div>
          )}
        </fieldset>
      </form>
      <aside className="flex flex-col gap-3 rounded-2xl border bg-card p-5 text-sm">
        <h2 className="font-semibold">{t("restaurant.settings.approvals")}</h2>
        <p className="text-muted-foreground">{t("restaurant.settings.approvalsHint")}</p>
        {canManage && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <PlusIcon /> {t("restaurant.settings.addOutlet")}
          </Button>
        )}
      </aside>
      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title={t("restaurant.settings.addOutlet")}
        description={t("restaurant.settings.addOutletHint")}
        onSubmit={async (f) => {
          const res = await apiSend<{ id: string }>(
            "POST",
            `/properties/${propertyId}/restaurant/outlets`,
            {
              name: text(f, "name"),
              kind: text(f, "kind"),
            },
          );
          if (!res.ok) return rbError(t, res);
          router.push(`/restaurant/settings?outlet=${res.data.id}`);
          router.refresh();
          return null;
        }}
      >
        <Field label={t("restaurant.settings.name")}>
          <Input name="name" required maxLength={60} />
        </Field>
        <Field label={t("restaurant.settings.kind")}>
          <NativeSelect name="kind" defaultValue="bar">
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`restaurant.settings.kinds.${k}`)}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </FormDialog>
    </div>
  );
}

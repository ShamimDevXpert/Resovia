"use client";
import { PLAN_LABELS } from "@resovia/core";
import { Banner, Button, Card, Checkbox, Input, Label } from "@resovia/ui";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import type { PlanJson } from "../billing/types";

type Form = {
  price: string;
  launchPrice: string;
  launchEnds: string;
  activation: string;
  launchActivation: string;
  commission: string;
  minUnits: string;
  maxUnits: string;
  d6: string;
  d12: string;
  isPublic: boolean;
  reason: string;
};

const tk = (p: number | null) => (p === null ? "" : String(p / 100));
const pc = (bps: number) => String(bps / 100);
/** Taka (may have up to 2 decimals) to integer paisa; "" is null. */
const toPaisa = (v: string) => (v.trim() === "" ? null : Math.round(Number(v) * 100));
const toBps = (v: string) => Math.round(Number(v || "0") * 100);

function initial(p: PlanJson): Form {
  return {
    price: tk(p.pricePerUnitMonthPaisa),
    launchPrice: tk(p.launchPricePerUnitMonthPaisa),
    launchEnds: p.launchEndsOn ?? "",
    activation: tk(p.activationFeePaisa),
    launchActivation: tk(p.launchActivationFeePaisa),
    commission: pc(p.bookingCommissionBps),
    minUnits: String(p.minUnits),
    maxUnits: p.maxUnits === null ? "" : String(p.maxUnits),
    d6: pc(p.discount6mBps),
    d12: pc(p.discount12mBps),
    isPublic: p.isPublic,
    reason: "",
  };
}

function PlanEditor({ plan }: { plan: PlanJson }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [form, setForm] = React.useState<Form>(() => initial(plan));
  const [busy, setBusy] = React.useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await apiSend("PUT", `/admin/plans/${plan.code}`, {
      pricePerUnitMonthPaisa: toPaisa(form.price) ?? 0,
      launchPricePerUnitMonthPaisa: toPaisa(form.launchPrice),
      launchEndsOn: form.launchEnds || null,
      activationFeePaisa: toPaisa(form.activation) ?? 0,
      launchActivationFeePaisa: toPaisa(form.launchActivation),
      bookingCommissionBps: toBps(form.commission),
      minUnits: Number(form.minUnits || "1"),
      maxUnits: form.maxUnits ? Number(form.maxUnits) : null,
      discount6mBps: toBps(form.d6),
      discount12mBps: toBps(form.d12),
      isPublic: form.isPublic,
      reason: form.reason,
    });
    setBusy(false);
    if (!r.ok) return toast({ tone: "danger", text: r.message });
    toast({ tone: "success", text: t("admin.saved") });
    set("reason", "");
    router.refresh();
  };

  const field = (k: Exclude<keyof Form, "isPublic" | "reason">, label: string, type = "number") => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`${plan.code}-${k}`}>{label}</Label>
      <Input
        id={`${plan.code}-${k}`}
        type={type}
        step="any"
        min={type === "number" ? 0 : undefined}
        value={form[k]}
        onChange={(e) => set(k, e.target.value)}
        placeholder={k === "maxUnits" ? t("admin.unlimited") : undefined}
      />
    </div>
  );

  return (
    <Card className="p-5" data-testid={`plan-${plan.code}`}>
      <form onSubmit={save} className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold">{PLAN_LABELS[plan.code][locale]}</h3>
          <span className="text-xs text-muted-foreground">{t(`billing.units.${plan.unit}`)}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {field("price", t("admin.field.price"))}
          {field("launchPrice", t("admin.field.launchPrice"))}
          {field("launchEnds", t("admin.field.launchEnds"), "date")}
          {field("commission", t("admin.field.commission"))}
          {field("activation", t("admin.field.activation"))}
          {field("launchActivation", t("admin.field.launchActivation"))}
          {field("minUnits", t("admin.field.minUnits"))}
          {field("maxUnits", t("admin.field.maxUnits"))}
          {field("d6", t("admin.field.d6"))}
          {field("d12", t("admin.field.d12"))}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={form.isPublic} onCheckedChange={(v) => set("isPublic", v === true)} />
          {t("admin.field.public")}
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-64 flex-1 flex-col gap-1.5">
            <Label htmlFor={`${plan.code}-reason`}>{t("admin.reason")}</Label>
            <Input
              id={`${plan.code}-reason`}
              value={form.reason}
              onChange={(e) => set("reason", e.target.value)}
              placeholder={t("admin.reasonHint")}
              minLength={10}
              required
            />
          </div>
          <Button type="submit" disabled={busy || form.reason.trim().length < 10}>
            {t("admin.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function PlansScreen({ plans }: { plans: PlanJson[] }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-4">
      <Banner tone="info">{t("admin.plansHint")}</Banner>
      {plans
        .filter((p) => p.code !== "custom")
        .map((p) => (
          <PlanEditor
            key={`${p.code}-${p.pricePerUnitMonthPaisa}-${p.activationFeePaisa}`}
            plan={p}
          />
        ))}
    </div>
  );
}

"use client";
import { PLAN_LABELS, type PlanCode } from "@resovia/core";
import { Banner, Button, Card, StatusChip, cn } from "@resovia/ui";
import { CheckCircle2Icon, ClockIcon, InfoIcon, XCircleIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiGet, apiSend } from "../rooms-rates/client-api";
import { day, num, taka } from "./format";
import { InvoiceDialog } from "./invoice-dialog";
import { PayButtons } from "./pay-buttons";
import { STATE_TONE, type BillingOverview, type ChangePreview, type InvoiceJson } from "./types";

const TERMS = [1, 6, 12] as const;

export function PlanScreen({
  data,
  canManage,
  paymentResult,
}: {
  data: BillingOverview;
  canManage: boolean;
  paymentResult: "succeeded" | "failed" | "cancelled" | null;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const sub = data.subscription;
  const plan = data.plan;
  const unitWord = t(`pricing.unitWord.${plan.unit}`);
  const termLabel = (m: number) =>
    m === 1 ? t("billing.month1") : t("billing.months", { n: num(m, locale) });
  const [openInvoice, setOpenInvoice] = React.useState<InvoiceJson | null>(null);
  const paid = sub.status === "active" && sub.currentPeriodEnd;

  const keepCurrent = async () => {
    const r = await apiSend("POST", "/billing/pending-change/cancel");
    if (!r.ok) return toast({ tone: "danger", text: r.message });
    toast({ tone: "success", text: t("billing.pendingCancelled") });
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-4">
      {paymentResult && (
        <Banner
          tone={
            paymentResult === "succeeded"
              ? "success"
              : paymentResult === "failed"
                ? "danger"
                : "info"
          }
          icon={
            paymentResult === "succeeded" ? (
              <CheckCircle2Icon />
            ) : paymentResult === "failed" ? (
              <XCircleIcon />
            ) : (
              <InfoIcon />
            )
          }
        >
          {t(`billing.payment.${paymentResult}`)}
        </Banner>
      )}
      {data.status.state === "trial" && sub.trialEndsAt && (
        <Banner tone="info" icon={<ClockIcon />}>
          {t("billing.banner.trial", { date: day(sub.trialEndsAt, locale) })}
        </Banner>
      )}
      {data.gateway !== "live" && data.openInvoices.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {data.gateway === "unconfigured" ? t("billing.gatewayOff") : t("billing.testMode")}
        </p>
      )}
      {!canManage && <p className="text-sm text-muted-foreground">{t("billing.ownerOnly")}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <div className="flex flex-col gap-4">
          <Card className="flex flex-col gap-3 p-5" data-testid="current-plan">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm text-muted-foreground">{t("billing.currentPlan")}</p>
                <p className="text-2xl font-semibold">{PLAN_LABELS[sub.planCode][locale]}</p>
              </div>
              <StatusChip tone={STATE_TONE[data.status.state]}>
                {t(`billing.state.${data.status.state}`)}
              </StatusChip>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-muted-foreground">
                  {t("billing.billed", { n: num(sub.billedUnits, locale), unit: unitWord })}
                </dt>
                <dd>{t("billing.inUse", { n: num(data.unitsInUse, locale) })}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("billing.term")}</dt>
                <dd>{termLabel(sub.termMonths)}</dd>
              </div>
              {sub.unitPricePaisa !== null && (
                <div>
                  <dt className="text-muted-foreground">{t("billing.yourPrice")}</dt>
                  <dd className="tabular">
                    {taka(sub.unitPricePaisa, locale)}
                    {t(`pricing.perUnitMonth.${plan.unit}`)}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-muted-foreground">{t("pricing.afterThat")}</dt>
                <dd className="tabular">
                  {taka(sub.recurringPaisa, locale)}{" "}
                  {t(`pricing.everyTerm.${sub.termMonths}` as "pricing.everyTerm.1")}
                </dd>
              </div>
            </dl>
            <p className="text-sm">
              {paid
                ? t("billing.renews", {
                    date: day(sub.currentPeriodEnd!, locale),
                    amount: taka(sub.recurringPaisa, locale),
                  })
                : sub.trialEndsAt
                  ? t("billing.trialEnds", { date: day(sub.trialEndsAt, locale) })
                  : null}
            </p>
            {(sub.pendingPlanCode || sub.pendingUnits || sub.pendingTermMonths) && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-info/30 bg-info/8 px-3 py-2 text-sm">
                <span>
                  {t("billing.pending", {
                    date: day(sub.currentPeriodEnd ?? data.today, locale),
                    plan: PLAN_LABELS[sub.pendingPlanCode ?? sub.planCode][locale],
                    n: num(sub.pendingUnits ?? sub.billedUnits, locale),
                    unit: unitWord,
                    term: termLabel(sub.pendingTermMonths ?? sub.termMonths),
                  })}
                </span>
                {canManage && (
                  <Button size="sm" variant="outline" onClick={keepCurrent}>
                    {t("billing.keepCurrent")}
                  </Button>
                )}
              </div>
            )}
          </Card>

          <Card className="flex flex-col gap-3 p-5" data-testid="open-invoices">
            <p className="font-semibold">{t("billing.openInvoices")}</p>
            {data.openInvoices.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("billing.nothingDue")}</p>
            ) : (
              data.openInvoices.map((inv) => (
                <div key={inv.id} className="flex flex-col gap-2 rounded-lg border p-3">
                  <div className="flex items-start justify-between gap-3">
                    <button type="button" className="text-left" onClick={() => setOpenInvoice(inv)}>
                      <p className="font-medium hover:underline">{inv.number}</p>
                      <p className="text-xs text-muted-foreground">
                        {t(`billing.invoices.kinds.${inv.kind}`)} ·{" "}
                        {t("billing.due", { date: day(inv.dueAt, locale) })}
                      </p>
                    </button>
                    <p className="tabular text-lg font-semibold">{taka(inv.totalPaisa, locale)}</p>
                  </div>
                  {canManage && (
                    <PayButtons invoiceId={inv.id} disabled={data.gateway === "unconfigured"} />
                  )}
                </div>
              ))
            )}
          </Card>
        </div>

        <ChangePlan data={data} canManage={canManage} />
      </div>
      <InvoiceDialog
        invoice={openInvoice}
        onOpenChange={(o) => !o && setOpenInvoice(null)}
        canPay={canManage}
      />
    </div>
  );
}

function ChangePlan({ data, canManage }: { data: BillingOverview; canManage: boolean }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const sub = data.subscription;
  const choosable = data.plans.filter((p) => p.code !== "custom");
  const [code, setCode] = React.useState<PlanCode>(
    sub.planCode === "custom" ? "business" : sub.planCode,
  );
  const selected = data.plans.find((p) => p.code === code) ?? data.plan;
  const [units, setUnits] = React.useState(Math.max(sub.billedUnits, data.unitsInUse, 1));
  const [term, setTerm] = React.useState<number>(sub.termMonths);
  const [preview, setPreview] = React.useState<ChangePreview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const isFirst = !(sub.status === "active" && sub.currentPeriodEnd);

  React.useEffect(() => {
    let live = true;
    setError(null);
    const h = setTimeout(() => {
      apiGet<ChangePreview>(
        `/billing/change-preview?planCode=${code}&units=${units}&termMonths=${term}`,
      )
        .then((p) => live && setPreview(p))
        .catch(async () => {
          if (!live) return;
          setPreview(null);
          const res = await fetch(
            `/api/v1/billing/change-preview?planCode=${code}&units=${units}&termMonths=${term}`,
          );
          const j = (await res.json().catch(() => null)) as { error?: { message: string } } | null;
          if (live) setError(j?.error?.message ?? res.statusText);
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [code, units, term]);

  const confirm = async () => {
    setBusy(true);
    const r = await apiSend<{ invoice: InvoiceJson | null }>("POST", "/billing/change", {
      planCode: code,
      units,
      termMonths: term,
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.message);
      return;
    }
    toast({ tone: "success", text: t("billing.changed") });
    router.refresh();
  };

  const every = t(
    `pricing.everyTerm.${(preview?.quote.termMonths ?? term) as 1}` as "pricing.everyTerm.1",
  );
  let summary: string | null = null;
  if (preview) {
    const q = preview.quote;
    if (preview.kind === "first") {
      const due =
        sub.trialEndsAt && new Date(sub.trialEndsAt) > new Date() ? sub.trialEndsAt : data.today;
      summary =
        q.activationPaisa > 0
          ? t("billing.preview.first", {
              amount: taka(q.firstBillPaisa, locale),
              activation: taka(q.activationPaisa, locale),
              date: day(due, locale),
            })
          : t("billing.preview.firstNoActivation", {
              amount: taka(q.firstBillPaisa, locale),
              date: day(due, locale),
            });
      summary += ` ${t("billing.preview.renewal", { amount: taka(q.renewalPaisa, locale), every })}`;
    } else if (preview.kind === "upgrade" && preview.proration) {
      summary =
        preview.dueNowPaisa > 0
          ? t("billing.preview.upgrade", {
              amount: taka(preview.dueNowPaisa, locale),
              days: num(preview.proration.remainingDays, locale),
              charge: taka(preview.proration.chargePaisa, locale),
              credit: taka(preview.proration.creditPaisa, locale),
            })
          : t("billing.preview.upgradeFree");
      if (preview.termChangeAtRenewal) summary += ` ${t("billing.preview.termLater")}`;
    } else if (preview.kind === "downgrade") {
      summary = t("billing.preview.downgrade", {
        date: day(sub.currentPeriodEnd ?? data.today, locale),
      });
    } else {
      summary = t("billing.preview.same");
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-5" data-testid="change-plan">
      <p className="font-semibold">
        {isFirst ? t("billing.chooseTitle") : t("billing.changeTitle")}
      </p>
      <div className="grid gap-2 sm:grid-cols-2" role="radiogroup">
        {choosable.map((p) => (
          <button
            key={p.code}
            type="button"
            role="radio"
            aria-checked={code === p.code}
            disabled={!canManage}
            onClick={() => {
              setCode(p.code);
              setUnits((u) => Math.max(u, p.unit === selected.unit ? u : 1));
            }}
            className={cn(
              "flex flex-col items-start gap-0.5 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors",
              code === p.code ? "border-primary bg-primary/8" : "hover:bg-muted",
            )}
          >
            <span className="flex w-full items-center justify-between font-medium">
              {PLAN_LABELS[p.code][locale]}
              {p.code === sub.planCode && (
                <StatusChip tone="neutral">{t("billing.currentPlan")}</StatusChip>
              )}
            </span>
            <span className="text-xs text-muted-foreground">
              {t(`pricing.tagline.${p.code}` as "pricing.tagline.starter")}
            </span>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("billing.contactForCustom")}{" "}
        <a className="text-primary hover:underline" href="mailto:hello@resovia.app">
          {t("pricing.talkToUs")}
        </a>
      </p>
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">{t(`billing.units.${selected.unit}`)}</span>
          <input
            type="number"
            min={1}
            disabled={!canManage}
            className="tabular h-9 w-28 rounded-md border bg-background px-2"
            value={units}
            onChange={(e) => setUnits(Math.max(1, Number(e.target.value) || 1))}
            data-testid="units-input"
          />
        </label>
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">{t("billing.term")}</span>
          <div className="inline-flex gap-1 rounded-lg border p-1">
            {TERMS.map((m) => (
              <button
                key={m}
                type="button"
                disabled={!canManage}
                onClick={() => setTerm(m)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium",
                  term === m
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {t(`pricing.term.${m}` as "pricing.term.1")}
              </button>
            ))}
          </div>
        </div>
      </div>
      {data.unitsInUse > 0 && selected.unit === "room" && (
        <p className="text-xs text-muted-foreground">
          {t("billing.unitsMin", { n: num(data.unitsInUse, locale) })}
        </p>
      )}
      <div
        className="min-h-16 rounded-lg border bg-muted/30 p-3 text-sm"
        data-testid="change-preview"
        aria-live="polite"
      >
        {error ? <span className="text-danger">{error}</span> : summary}
      </div>
      {canManage && (
        <Button
          className="self-start"
          disabled={busy || !preview || preview.kind === "same" || Boolean(error)}
          onClick={confirm}
        >
          {isFirst ? t("billing.choosePlan") : t("billing.confirmChange")}
        </Button>
      )}
    </Card>
  );
}

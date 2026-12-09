"use client";
import { FEATURES, PLAN_CODES, PLAN_LABELS, type Feature, type PlanCode } from "@resovia/core";
import { comparisonRows } from "@resovia/core/billing";
import { Button, Card, Checkbox, Input, Label, NativeSelect, StatusChip } from "@resovia/ui";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@resovia/ui/primitives/dialog";
import { ArrowLeftIcon, EyeIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { day, num, taka } from "../billing/format";
import { INVOICE_TONE } from "../billing/invoice-dialog";
import { STATE_TONE, type InvoiceJson, type SubscriptionJson } from "../billing/types";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import { AuditTable, auditTime } from "./audit-screen";
import type { AuditRow, TenantRow } from "./types";

export type TenantDetailData = {
  tenant: TenantRow;
  subscription: SubscriptionJson | null;
  invoices: InvoiceJson[];
  activity: {
    id: number;
    action: string;
    actorUserId: string | null;
    entity: string;
    createdAt: string;
  }[];
  platformAudit: AuditRow[];
  impersonations: {
    id: string;
    adminUserId: string;
    reason: string;
    startedAt: string;
    endedAt: string | null;
    expiresAt: string;
  }[];
};

const TERMS = [1, 6, 12] as const;
const FEATURE_LABELS = new Map(comparisonRows().map((r) => [r.feature, r.label]));

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

function ReasonInput({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{t("admin.reason")}</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("admin.reasonHint")}
      />
    </div>
  );
}

function ChangePlanCard({ data }: { data: TenantDetailData }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const sub = data.subscription;
  const [planCode, setPlanCode] = React.useState<PlanCode>(sub?.planCode ?? "starter");
  const [units, setUnits] = React.useState(String(sub?.billedUnits ?? 1));
  const [term, setTerm] = React.useState<(typeof TERMS)[number]>(
    (sub?.termMonths as (typeof TERMS)[number]) ?? 1,
  );
  const [features, setFeatures] = React.useState<Feature[]>(
    (sub?.customFeatures ?? []) as Feature[],
  );
  const [recurring, setRecurring] = React.useState(
    sub?.planCode === "custom" ? String(sub.recurringPaisa / 100) : "",
  );
  const [until, setUntil] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await apiSend("POST", `/admin/tenants/${data.tenant.id}/subscription`, {
      planCode,
      units: Number(units),
      termMonths: term,
      customFeatures: planCode === "custom" ? features : undefined,
      recurringPaisa:
        planCode === "custom" ? Math.round(Number(recurring || "0") * 100) : undefined,
      activeUntil: until || null,
      reason,
    });
    setBusy(false);
    if (!r.ok) return toast({ tone: "danger", text: r.message });
    toast({ tone: "success", text: t("admin.saved") });
    setReason("");
    router.refresh();
  };

  return (
    <Card className="p-5" data-testid="admin-change-plan">
      <form onSubmit={save} className="flex flex-col gap-4">
        <div>
          <h3 className="text-base font-semibold">{t("admin.changePlan")}</h3>
          <p className="text-sm text-muted-foreground">{t("admin.changePlanHint")}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ap-plan">{t("admin.col.plan")}</Label>
            <NativeSelect
              id="ap-plan"
              value={planCode}
              onChange={(e) => setPlanCode(e.target.value as PlanCode)}
            >
              {PLAN_CODES.map((p) => (
                <option key={p} value={p}>
                  {PLAN_LABELS[p][locale]}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ap-units">{t("admin.col.units")}</Label>
            <Input
              id="ap-units"
              type="number"
              min={1}
              value={units}
              onChange={(e) => setUnits(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ap-term">{t("billing.term")}</Label>
            <NativeSelect
              id="ap-term"
              value={term}
              onChange={(e) => setTerm(Number(e.target.value) as (typeof TERMS)[number])}
            >
              {TERMS.map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? t("billing.month1") : t("billing.months", { n: num(n, locale) })}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        {planCode === "custom" && (
          <div className="flex flex-col gap-3">
            <div className="flex max-w-xs flex-col gap-1.5">
              <Label htmlFor="ap-recurring">{t("admin.recurring")}</Label>
              <Input
                id="ap-recurring"
                type="number"
                min={0}
                step="any"
                value={recurring}
                onChange={(e) => setRecurring(e.target.value)}
              />
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">{t("admin.customFeatures")}</legend>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {FEATURES.filter((f) => FEATURE_LABELS.has(f)).map((f) => (
                  <label key={f} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={features.includes(f)}
                      onCheckedChange={(v) =>
                        setFeatures((xs) => (v === true ? [...xs, f] : xs.filter((x) => x !== f)))
                      }
                    />
                    {FEATURE_LABELS.get(f)![locale]}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ap-until">{t("admin.activeUntil")}</Label>
            <Input
              id="ap-until"
              type="date"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
            />
          </div>
          <ReasonInput id="ap-reason" value={reason} onChange={setReason} />
          <Button
            type="submit"
            disabled={busy || reason.trim().length < 10}
            data-testid="admin-save-plan"
          >
            {t("admin.save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function ImpersonateCard({ tenantId }: { tenantId: string }) {
  const t = useT();
  const toast = useToast();
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await apiSend("POST", `/admin/tenants/${tenantId}/impersonate`, { reason });
    if (!r.ok) {
      setBusy(false);
      return toast({ tone: "danger", text: r.message });
    }
    // Full navigation so every server component re-reads the support cookie.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- full reload so server components re-read the support cookie
    window.location.assign("/dashboard");
  };
  return (
    <Card className="p-5" data-testid="impersonate-card">
      <form onSubmit={start} className="flex flex-col gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <EyeIcon className="size-4" /> {t("admin.impersonate")}
          </h3>
          <p className="text-sm text-muted-foreground">{t("admin.impersonateHint")}</p>
        </div>
        <ReasonInput id="imp-reason" value={reason} onChange={setReason} />
        <Button
          type="submit"
          variant="outline"
          disabled={busy || reason.trim().length < 10}
          data-testid="impersonate-start"
        >
          {t("admin.start")}
        </Button>
      </form>
    </Card>
  );
}

type InvoiceAction = { invoice: InvoiceJson; kind: "mark-paid" | "void" };

function InvoiceActionDialog({
  tenantId,
  action,
  onClose,
}: {
  tenantId: string;
  action: InvoiceAction | null;
  onClose: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [reference, setReference] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    setReference("");
    setReason("");
  }, [action]);
  if (!action) return null;
  const markPaid = action.kind === "mark-paid";
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const r = await apiSend(
      "POST",
      `/admin/tenants/${tenantId}/invoices/${action.invoice.id}/${action.kind}`,
      markPaid ? { method: "bank", reference, reason } : { reason },
    );
    setBusy(false);
    if (!r.ok) return toast({ tone: "danger", text: r.message });
    toast({ tone: "success", text: t("admin.saved") });
    onClose();
    router.refresh();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>
              {markPaid ? t("admin.markPaid") : t("admin.void")} · {action.invoice.number} ·{" "}
              {taka(action.invoice.totalPaisa, locale)}
            </DialogTitle>
          </DialogHeader>
          {markPaid && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="inv-ref">{t("admin.reference")}</Label>
              <Input
                id="inv-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
          )}
          <ReasonInput id="inv-reason" value={reason} onChange={setReason} />
          <DialogFooter>
            <Button
              type="submit"
              variant={markPaid ? "default" : "destructive"}
              disabled={
                busy || reason.trim().length < 10 || (markPaid && reference.trim().length < 3)
              }
            >
              {markPaid ? t("admin.markPaid") : t("admin.void")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TenantDetail({ data }: { data: TenantDetailData }) {
  const t = useT();
  const locale = useLocale();
  const { tenant, subscription: sub } = data;
  const [action, setAction] = React.useState<InvoiceAction | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <Link
        href="/admin/tenants"
        className="flex items-center gap-1 text-sm text-muted-foreground hover:underline"
      >
        <ArrowLeftIcon className="size-4" /> {t("admin.back")}
      </Link>
      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <Card className="p-5" data-testid="tenant-info">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{tenant.name}</h2>
            <StatusChip tone={STATE_TONE[tenant.state]}>
              {t(`billing.state.${tenant.state}`)}
            </StatusChip>
          </div>
          <Row label={t("admin.col.owner")}>
            {tenant.ownerName ?? "—"} {tenant.ownerEmail ? `· ${tenant.ownerEmail}` : ""}
          </Row>
          <Row label={t("admin.col.created")}>{day(tenant.createdAt, locale)}</Row>
          <Row label={t("admin.col.plan")}>
            {sub ? PLAN_LABELS[sub.planCode][locale] : "—"}
            {sub?.pendingPlanCode ? ` → ${PLAN_LABELS[sub.pendingPlanCode][locale]}` : ""}
          </Row>
          <Row label={t("admin.col.units")}>{num(tenant.billedUnits ?? 0, locale)}</Row>
          <Row label={t("billing.term")}>
            {sub
              ? sub.termMonths === 1
                ? t("billing.month1")
                : t("billing.months", { n: num(sub.termMonths, locale) })
              : "—"}
          </Row>
          <Row label={t("admin.col.mrr")}>{taka(tenant.mrrPaisa, locale)}</Row>
          <Row label={t("admin.col.balance")}>{taka(tenant.openBalancePaisa, locale)}</Row>
          <Row label={t("admin.col.renews")}>
            {sub?.currentPeriodEnd
              ? day(sub.currentPeriodEnd, locale)
              : sub?.trialEndsAt
                ? t("billing.trialEnds", { date: day(sub.trialEndsAt, locale) })
                : "—"}
          </Row>
        </Card>
        <ImpersonateCard tenantId={tenant.id} />
      </div>

      <ChangePlanCard data={data} />

      <Card className="p-5" data-testid="admin-invoices">
        <h3 className="mb-3 text-base font-semibold">{t("admin.invoices")}</h3>
        {data.invoices.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("billing.invoices.empty")}</p>
        ) : (
          <ul className="divide-y">
            {data.invoices.map((i) => (
              <li
                key={i.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm"
              >
                <div className="flex flex-col">
                  <span className="font-medium">
                    {i.number} · {t(`billing.invoices.kinds.${i.kind}`)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {day(i.issuedAt, locale)} · {t("billing.due", { date: day(i.dueAt, locale) })}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="tabular font-medium">{taka(i.totalPaisa, locale)}</span>
                  <StatusChip tone={INVOICE_TONE[i.status]}>
                    {t(`billing.invoices.statuses.${i.status}`)}
                  </StatusChip>
                  {i.status === "open" && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setAction({ invoice: i, kind: "mark-paid" })}
                      >
                        {t("admin.markPaid")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setAction({ invoice: i, kind: "void" })}
                      >
                        {t("admin.void")}
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="mb-3 text-base font-semibold">{t("admin.activity")}</h3>
          {data.activity.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("admin.auditEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-1.5 text-sm">
              {data.activity.map((a) => (
                <li key={a.id} className="flex justify-between gap-3">
                  <code className="text-xs">{a.action}</code>
                  <span className="text-xs text-muted-foreground">
                    {auditTime(a.createdAt, locale)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="p-5" data-testid="support-sessions">
          <h3 className="mb-3 text-base font-semibold">{t("admin.sessions")}</h3>
          {data.impersonations.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("admin.auditEmpty")}</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {data.impersonations.map((s) => (
                <li key={s.id} className="flex flex-col">
                  <span>{s.reason}</span>
                  <span className="text-xs text-muted-foreground">
                    {auditTime(s.startedAt, locale)}
                    {s.endedAt ? ` – ${auditTime(s.endedAt, locale)}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="p-5">
        <h3 className="mb-3 text-base font-semibold">{t("admin.platformAudit")}</h3>
        <AuditTable rows={data.platformAudit} showTenant={false} />
      </Card>

      <InvoiceActionDialog tenantId={tenant.id} action={action} onClose={() => setAction(null)} />
    </div>
  );
}

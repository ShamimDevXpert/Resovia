"use client";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Label,
  NativeSelect,
  StatusChip,
  cn,
} from "@resovia/ui";
import { ArrowLeft, FileText, History, Upload, Wallet } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { api, toPaisa, type BookingDetail } from "./api";
import { formatDate, formatDateTime, money } from "./format";
import { PAYMENT_TONE, SOURCE_ICONS, STATUS_TONE } from "./tone";
import { useToast } from "./toast";
import { useLiveEvents } from "./use-live-events";

// Check-in and check-out live in the front-desk panel (folio, ID, fees).
const NEXT_STATUS: Record<string, string[]> = {
  tentative: ["confirmed", "cancelled"],
  confirmed: ["cancelled", "no_show"],
};
const ACTION_KEY = {
  confirmed: "confirm",
  checked_in: "check_in",
  checked_out: "check_out",
  cancelled: "cancel",
  no_show: "no_show",
} as const;
const METHODS = ["cash", "card", "bkash", "nagad", "bank"] as const;
const KINDS = ["nid", "passport", "visa", "driving_licence", "other"] as const;
const MAX_BYTES = 10 * 1024 * 1024;

/** Booking detail: header, stay, totals, payments, ID documents and the change timeline. */
export function BookingDetailView({
  propertyId,
  detail,
  canWrite,
  timeZone,
  frontDesk,
  canRefund = false,
}: {
  propertyId: string;
  detail: BookingDetail;
  canWrite: boolean;
  timeZone: string;
  /** The check-in / folio / check-out panel, rendered first in the left column. */
  frontDesk?: React.ReactNode;
  canRefund?: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/properties/${propertyId}`;

  useLiveEvents(propertyId, (event) => {
    if (event.bookingId === detail.id && event.version !== detail.version) router.refresh();
  });

  const fail = (message?: string) =>
    toast({ tone: "danger", text: message ?? t("bookings.error.generic") });

  const changeStatus = async (status: string) => {
    setBusy(status);
    const r = await api(`${base}/bookings/${detail.id}/status`, {
      method: "POST",
      body: { status, expectedVersion: detail.version },
    });
    setBusy(null);
    if (!r.ok) return fail(r.error.message);
    toast({ tone: "success", text: t("bookings.detail.statusChanged") });
    router.refresh();
  };

  const eventLabel = (action: string) => {
    const key = `bookings.detail.event.${action.replace(/^(booking|folio)\./, "")}` as MessageKey;
    const label = t(key);
    return label === key ? action : label;
  };
  const SourceIcon = SOURCE_ICONS[detail.source];
  const nights = detail.rooms.reduce((n, r) => Math.max(n, r.nights), 0);
  const actions = canWrite ? (NEXT_STATUS[detail.status] ?? []) : [];

  return (
    <div className="space-y-6" data-testid="booking-detail">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <Link
            href="/bookings/table"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden /> {t("bookings.detail.back")}
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{detail.guest.fullName}</h1>
            {detail.guest.isVip && (
              <StatusChip tone="accent">{t("bookings.detail.vip")}</StatusChip>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="font-mono text-foreground" data-testid="booking-code">
              {detail.code}
            </span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              {SourceIcon && <SourceIcon className="size-4" aria-hidden />}
              {t(`bookings.source.${detail.source}`)}
            </span>
            <StatusChip
              tone={STATUS_TONE[detail.status] ?? "neutral"}
              dot
              data-testid="booking-status"
            >
              {t(`bookings.status.${detail.status}`)}
            </StatusChip>
            <StatusChip tone={PAYMENT_TONE[detail.totals.paymentState] ?? "neutral"}>
              {t(`bookings.payment.${detail.totals.paymentState}`)}
            </StatusChip>
          </div>
        </div>
        {actions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {actions.map((status, i) => (
              <Button
                key={status}
                variant={i === 0 ? "default" : "outline"}
                disabled={busy !== null}
                onClick={() => void changeStatus(status)}
                data-testid={`action-${status}`}
              >
                {t(`bookings.detail.actions.${ACTION_KEY[status as keyof typeof ACTION_KEY]}`)}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>{t("bookings.detail.stay")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                <Field
                  label={t("bookings.detail.arrival")}
                  value={formatDate(detail.checkIn, locale)}
                />
                <Field
                  label={t("bookings.detail.departure")}
                  value={formatDate(detail.checkOut, locale)}
                />
                <Field
                  label={t("bookings.detail.stay")}
                  value={t("bookings.detail.nights", { n: nights })}
                />
                <Field
                  label={t("bookings.detail.contact")}
                  value={detail.guest.phone ?? detail.guest.email ?? "—"}
                />
              </dl>
              <div className="divide-y rounded-lg border">
                {detail.rooms.map((line) => (
                  <div
                    key={line.lineId}
                    className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
                  >
                    <div>
                      <div className="font-medium">
                        {line.roomNumber
                          ? `${t("bookings.detail.room")} ${line.roomNumber}`
                          : t("bookings.detail.noRoom")}
                      </div>
                      <div className="text-muted-foreground">
                        {line.roomTypeName} ·{" "}
                        {t("bookings.detail.guests", {
                          adults: line.adults,
                          children: line.children,
                        })}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-medium tabular-nums">
                        {money(
                          line.nightlyRates.reduce((a, b) => a + b, 0),
                          locale,
                        )}
                      </div>
                      <div className="text-muted-foreground">
                        {line.priceMode === "deal"
                          ? t("bookings.detail.deal")
                          : t("bookings.detail.rate")}{" "}
                        · {t("bookings.detail.nights", { n: line.nights })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              {detail.notes && <p className="text-sm text-muted-foreground">{detail.notes}</p>}
            </CardContent>
          </Card>

          {frontDesk}
          <Payments
            detail={detail}
            base={base}
            canWrite={canWrite && detail.status !== "checked_in"}
            canRefund={canRefund}
            onFail={fail}
          />
          <Documents
            detail={detail}
            base={base}
            canWrite={canWrite}
            onFail={fail}
            timeZone={timeZone}
          />
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{t("bookings.detail.totals")}</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                {detail.totals.discount > 0 && (
                  <Row
                    label={t("bookings.detail.discount")}
                    value={`− ${money(detail.totals.discount, locale)}`}
                  />
                )}
                <Row
                  label={t("bookings.detail.total")}
                  value={money(detail.totals.total, locale)}
                  testId="total"
                  strong
                />
                <Row
                  label={t("bookings.detail.paid")}
                  value={money(detail.totals.paid, locale)}
                  testId="paid"
                />
                <Row
                  label={t("bookings.detail.balance")}
                  value={money(detail.totals.balance, locale)}
                  testId="balance"
                  strong
                  tone={detail.totals.balance > 0 ? "text-danger" : undefined}
                />
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <History className="size-4" aria-hidden /> {t("bookings.detail.timeline")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {detail.timeline.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("bookings.detail.noTimeline")}</p>
              ) : (
                <ol className="space-y-3 border-l pl-4" data-testid="timeline">
                  {[...detail.timeline].reverse().map((entry) => (
                    <li key={entry.id} className="relative text-sm">
                      <span
                        className="absolute -left-[1.3rem] top-1.5 size-2 rounded-full bg-primary"
                        aria-hidden
                      />
                      <div className="font-medium">{eventLabel(entry.action)}</div>
                      <div className="text-muted-foreground">
                        {entry.actorName ?? t("bookings.detail.someone")} ·{" "}
                        {formatDateTime(entry.createdAt, locale, timeZone)}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function Row({
  label,
  value,
  testId,
  strong,
  tone,
}: {
  label: string;
  value: string;
  testId?: string;
  strong?: boolean;
  tone?: string;
}) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("tabular-nums", strong && "font-semibold", tone)} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

function Payments({
  detail,
  base,
  canWrite,
  canRefund,
  onFail,
}: {
  detail: BookingDetail;
  base: string;
  canWrite: boolean;
  canRefund: boolean;
  onFail: (message?: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<(typeof METHODS)[number]>("cash");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);
  const [refunding, setRefunding] = useState<string | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const open = !["cancelled", "no_show", "checked_out"].includes(detail.status);
  const refundedFrom = (id: string) =>
    detail.payments.filter((p) => p.reversesId === id).reduce((sum, p) => sum - p.amount, 0);

  const refund = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!refunding) return;
    setSaving(true);
    const r = await api(`${base}/payments/${refunding}/refund`, {
      method: "POST",
      body: {
        amount: refundAmount.trim() ? toPaisa(refundAmount) : null,
        reason: refundReason.trim(),
      },
    });
    setSaving(false);
    if (!r.ok) return onFail(r.error.message);
    setRefunding(null);
    setRefundAmount("");
    setRefundReason("");
    toast({ tone: "success", text: t("frontDesk.pay.refunded") });
    router.refresh();
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const paisa = toPaisa(amount);
    if (!Number.isFinite(paisa) || paisa === 0) return;
    setSaving(true);
    const r = await api(`${base}/bookings/${detail.id}/payments`, {
      method: "POST",
      body: { amount: paisa, method, reference: reference.trim() || null },
    });
    setSaving(false);
    if (!r.ok) return onFail(r.error.message);
    setAmount("");
    setReference("");
    toast({ tone: "success", text: t("bookings.detail.paymentRecorded") });
    router.refresh();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Wallet className="size-4" aria-hidden /> {t("bookings.detail.payments")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {detail.payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("bookings.detail.noPayments")}</p>
        ) : (
          <ul className="divide-y rounded-lg border text-sm" data-testid="payments">
            {detail.payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 p-3">
                <div>
                  <div className="font-medium">
                    {t(`bookings.method.${p.method}`)}
                    {p.isDeposit && (
                      <span className="ml-2 text-muted-foreground">
                        ({t("bookings.detail.deposit")})
                      </span>
                    )}
                  </div>
                  <div className="text-muted-foreground">
                    {formatDate(p.receivedAt.slice(0, 10), locale)}
                    {p.reference ? ` · ${p.reference}` : ""}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className={cn("font-medium tabular-nums", p.amount < 0 && "text-danger")}>
                    {money(p.amount, locale)}
                  </div>
                  <Button asChild variant="ghost" size="sm">
                    <Link
                      href={`/print/receipt/${p.id}`}
                      target="_blank"
                      data-testid="receipt-link"
                    >
                      {p.receiptNo ?? t("frontDesk.pay.receipt")}
                    </Link>
                  </Button>
                  {canRefund && p.amount > 0 && !p.reversesId && refundedFrom(p.id) < p.amount && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setRefunding(p.id)}
                      data-testid="refund-open"
                    >
                      {t("frontDesk.pay.refund")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {refunding && (
          <form onSubmit={refund} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
            <div className="space-y-1">
              <Label htmlFor="refund-amount">{t("frontDesk.pay.refundAmount")}</Label>
              <Input
                id="refund-amount"
                inputMode="decimal"
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                placeholder={String(
                  (detail.payments.find((p) => p.id === refunding)!.amount -
                    refundedFrom(refunding)) /
                    100,
                )}
                data-testid="refund-amount"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="refund-reason">{t("frontDesk.pay.refundReason")}</Label>
              <Input
                id="refund-reason"
                required
                minLength={3}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                data-testid="refund-reason"
              />
            </div>
            <Button
              type="submit"
              variant="destructive"
              disabled={saving}
              data-testid="refund-submit"
            >
              {t("frontDesk.pay.refundSubmit")}
            </Button>
          </form>
        )}
        {canWrite && open && (
          <form
            onSubmit={submit}
            className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
          >
            <div className="space-y-1">
              <Label htmlFor="pay-amount">{t("bookings.detail.amount")}</Label>
              <Input
                id="pay-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={detail.totals.balance > 0 ? String(detail.totals.balance / 100) : ""}
                data-testid="payment-amount"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pay-method">{t("bookings.detail.method")}</Label>
              <NativeSelect
                id="pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as (typeof METHODS)[number])}
              >
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {t(`bookings.method.${m}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="pay-ref">{t("bookings.detail.reference")}</Label>
              <Input
                id="pay-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                maxLength={100}
              />
            </div>
            <Button type="submit" disabled={saving || !amount} data-testid="payment-submit">
              {t("bookings.detail.record")}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function Documents({
  detail,
  base,
  canWrite,
  onFail,
  timeZone,
}: {
  detail: BookingDetail;
  base: string;
  canWrite: boolean;
  onFail: (message?: string) => void;
  timeZone: string;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<(typeof KINDS)[number]>("nid");
  const [number, setNumber] = useState("");
  const [uploading, setUploading] = useState(false);
  const guestBase = `${base}/guests/${detail.guest.id}/documents`;

  const upload = async (file: File) => {
    if (file.size > MAX_BYTES) return onFail();
    setUploading(true);
    try {
      const signed = await api<{ key: string; uploadUrl: string }>(`${guestBase}/upload-url`, {
        method: "POST",
        body: { contentType: file.type, sizeBytes: file.size },
      });
      if (!signed.ok) return onFail(signed.error.message);
      const put = await fetch(signed.data.uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "content-type": file.type },
      });
      if (!put.ok) return onFail();
      const saved = await api(guestBase, {
        method: "POST",
        body: { key: signed.data.key, kind, numberLast4: number.trim().slice(-4) || null },
      });
      if (!saved.ok) return onFail(saved.error.message);
      setNumber("");
      toast({ tone: "success", text: t("bookings.detail.uploaded") });
      router.refresh();
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const view = async (documentId: string) => {
    const r = await api<{ url: string }>(`${guestBase}/${documentId}/url`);
    if (!r.ok) return onFail(r.error.message);
    window.open(r.data.url, "_blank", "noopener,noreferrer");
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileText className="size-4" aria-hidden /> {t("bookings.detail.documents")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {detail.documents.length === 0 ? (
          <EmptyState
            icon={<FileText className="size-5" aria-hidden />}
            title={t("bookings.detail.noDocuments")}
            className="py-6"
          />
        ) : (
          <ul className="divide-y rounded-lg border text-sm">
            {detail.documents.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-3 p-3">
                <div>
                  <div className="font-medium">
                    {t(`bookings.detail.kind.${d.kind}`)}
                    {d.numberLast4 && (
                      <span className="ml-2 text-muted-foreground">
                        {t("bookings.detail.lastDigits", { n: d.numberLast4 })}
                      </span>
                    )}
                  </div>
                  <div className="text-muted-foreground">
                    {formatDateTime(d.createdAt, locale, timeZone)}
                  </div>
                </div>
                <Button variant="outline" size="sm" onClick={() => void view(d.id)}>
                  {t("bookings.detail.view")}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {canWrite && (
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="space-y-1">
              <Label htmlFor="doc-kind">{t("bookings.detail.documents")}</Label>
              <NativeSelect
                id="doc-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])}
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`bookings.detail.kind.${k}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="doc-number">{t("bookings.detail.reference")}</Label>
              <Input
                id="doc-number"
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                maxLength={40}
                autoComplete="off"
              />
            </div>
            <Button variant="outline" disabled={uploading} onClick={() => fileRef.current?.click()}>
              <Upload className="size-4" aria-hidden /> {t("bookings.detail.upload")}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void upload(file);
              }}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

"use client";
import {
  checkInRoomOptions,
  earlyCheckIn,
  priceCharge,
  summarizeFolio,
  type FolioLine,
  type FolioTotals,
} from "@resovia/core/folio";
import {
  Banner,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  NativeSelect,
  StatusChip,
  cn,
} from "@resovia/ui";
import { BedDouble, FileText, LogIn, LogOut, Receipt, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { useLocale, useT } from "@/i18n/client";
import { api, toPaisa, type BookingDetail } from "../bookings/api";
import { formatDate, money } from "../bookings/format";
import { useToast } from "../bookings/toast";
import { DESK_METHODS, ID_KINDS, pct, type DeskMethod, type DeskRoom, type Folio } from "./types";

type Props = {
  propertyId: string;
  detail: BookingDetail;
  folio: Folio;
  rooms: DeskRoom[];
  canWrite: boolean;
  timeZone: string;
  /** Open straight after a walk-in is created. */
  walkIn?: boolean;
};

/**
 * Front desk on the booking page: the check-in panel for a confirmed stay, the
 * folio (room bill, extras, paid, balance) and the check-out panel while in house.
 */
export function FrontDeskPanel(props: Props) {
  const { detail, folio } = props;
  return (
    <div className="space-y-6" data-testid="front-desk">
      {detail.status === "confirmed" && props.canWrite && <CheckInCard {...props} />}
      {(detail.status === "checked_in" ||
        detail.status === "checked_out" ||
        folio.lines.length > 0) && <FolioCard {...props} />}
      {detail.status === "checked_in" && props.canWrite && <CheckOutCard {...props} />}
    </div>
  );
}

/* ---------- shared bits ---------- */

function Totals({ totals, rates }: { totals: FolioTotals; rates: Folio["rates"] }) {
  const t = useT();
  const locale = useLocale();
  return (
    <dl className="space-y-1.5 text-sm" data-testid="folio-totals">
      <Line
        label={t("frontDesk.folio.roomBill")}
        value={money(totals.roomBill, locale)}
        testId="room-bill"
      />
      <Line
        label={t("frontDesk.folio.extras")}
        value={money(totals.extras, locale)}
        testId="extras"
      />
      <Line
        muted
        label={t("frontDesk.folio.serviceCharge", { rate: pct(rates.serviceChargeBps) })}
        value={money(totals.serviceCharge, locale)}
      />
      <Line
        muted
        label={t("frontDesk.folio.vat", { rate: pct(rates.vatBps) })}
        value={money(totals.vat, locale)}
      />
      {totals.rounding !== 0 && (
        <Line muted label={t("frontDesk.folio.rounding")} value={money(totals.rounding, locale)} />
      )}
      <Line
        strong
        label={t("frontDesk.folio.total")}
        value={money(totals.total, locale)}
        testId="folio-total"
      />
      <Line
        label={t("frontDesk.folio.paid")}
        value={money(totals.paid, locale)}
        testId="folio-paid"
      />
      <Line
        strong
        label={t("frontDesk.folio.balance")}
        value={money(totals.balance, locale)}
        testId="folio-balance"
        tone={
          totals.balance > 0 ? "text-danger" : totals.balance < 0 ? "text-warning" : "text-success"
        }
      />
    </dl>
  );
}

function Line({
  label,
  value,
  strong,
  muted,
  tone,
  testId,
}: {
  label: string;
  value: string;
  strong?: boolean;
  muted?: boolean;
  tone?: string;
  testId?: string;
}) {
  return (
    <div
      className={cn("flex items-center justify-between gap-3", muted && "text-muted-foreground")}
    >
      <dt className={cn(!muted && "text-muted-foreground")}>{label}</dt>
      <dd className={cn("tabular-nums", strong && "font-semibold", tone)} data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

type PaymentDraft = { method: DeskMethod; amount: string; reference: string };

function PaymentFields({
  draft,
  onChange,
  cashboxOpen,
  suggested,
  idPrefix,
}: {
  draft: PaymentDraft;
  onChange: (d: PaymentDraft) => void;
  cashboxOpen: boolean;
  suggested: number;
  idPrefix: string;
}) {
  const t = useT();
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-method`}>{t("frontDesk.pay.method")}</Label>
          <NativeSelect
            id={`${idPrefix}-method`}
            value={draft.method}
            onChange={(e) => onChange({ ...draft, method: e.target.value as DeskMethod })}
            data-testid={`${idPrefix}-method`}
          >
            {DESK_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`bookings.method.${m}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-amount`}>{t("frontDesk.pay.amount")}</Label>
          <Input
            id={`${idPrefix}-amount`}
            inputMode="decimal"
            value={draft.amount}
            placeholder={suggested > 0 ? String(suggested / 100) : ""}
            onChange={(e) => onChange({ ...draft, amount: e.target.value })}
            data-testid={`${idPrefix}-amount`}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${idPrefix}-ref`}>{t("frontDesk.pay.reference")}</Label>
          <Input
            id={`${idPrefix}-ref`}
            value={draft.reference}
            maxLength={100}
            onChange={(e) => onChange({ ...draft, reference: e.target.value })}
          />
        </div>
      </div>
      {draft.method === "cash" && !cashboxOpen && (
        <p className="text-sm text-warning" data-testid="cash-closed">
          {t("frontDesk.pay.cashClosed")}{" "}
          <Link href="/payments/all" className="font-medium underline">
            {t("frontDesk.pay.openCashbox")}
          </Link>
        </p>
      )}
    </div>
  );
}

const paymentBody = (draft: PaymentDraft) => ({
  method: draft.method,
  amount: toPaisa(draft.amount),
  reference: draft.reference.trim() || null,
});

/* ---------- check-in ---------- */

function CheckInCard({ propertyId, detail, folio, rooms, timeZone, walkIn }: Props) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const base = `/properties/${propertyId}`;
  const [picks, setPicks] = useState<Record<string, string>>(() =>
    Object.fromEntries(detail.rooms.map((l) => [l.lineId, l.roomId ?? ""])),
  );
  const [idKind, setIdKind] = useState<(typeof ID_KINDS)[number]>("nid");
  const [idNumber, setIdNumber] = useState("");
  const [waive, setWaive] = useState(false);
  const [takePayment, setTakePayment] = useState(false);
  const [draft, setDraft] = useState<PaymentDraft>({ method: "cash", amount: "", reference: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options = useMemo(() => checkInRoomOptions(rooms), [rooms]);
  const roomById = useMemo(() => new Map(rooms.map((r) => [r.id, r])), [rooms]);
  const arrivalOk = detail.today >= detail.checkIn;
  const [now] = useState(() => new Date());
  const firstRate =
    [...detail.rooms].sort((a, b) => a.checkIn.localeCompare(b.checkIn))[0]?.nightlyRates[0] ?? 0;
  const early = earlyCheckIn({
    now,
    timeZone,
    arrival: detail.checkIn,
    policy: folio.policy,
    firstNightRate: firstRate,
  });
  const earlyFee = early.early && !waive ? early.fee : 0;
  const override = Object.values(picks).some(
    (id) => id && roomById.get(id)?.status !== "vacant_clean",
  );

  // What the folio will hold after check-in, computed with the same core rules as the server.
  const preview = useMemo(() => {
    const charges: FolioLine[] = [];
    let n = 0;
    const push = (c: Parameters<typeof priceCharge>[0]) =>
      charges.push({ id: `p${n++}`, reversesId: null, ...priceCharge(c, folio.rates) });
    for (const line of detail.rooms) {
      for (const amount of line.nightlyRates) {
        push({ kind: "room", description: "", amount, serviceCharge: true, vat: true });
      }
    }
    if (detail.totals.discount > 0) {
      push({
        kind: "discount",
        description: "",
        amount: -detail.totals.discount,
        serviceCharge: true,
        vat: true,
      });
    }
    if (earlyFee > 0)
      push({
        kind: "early_check_in",
        description: "",
        amount: earlyFee,
        serviceCharge: true,
        vat: true,
      });
    const payments = folio.payments.map((p) => ({
      id: p.id,
      method: p.method,
      amount: p.amount,
      reversesId: p.reversesId,
    }));
    return summarizeFolio(charges, payments, { roundingUnit: folio.roundingUnit });
  }, [detail, folio, earlyFee]);

  const allAssigned = detail.rooms.every((l) => picks[l.lineId]);

  const uploadPhoto = async (file: File) => {
    const docs = `${base}/guests/${detail.guest.id}/documents`;
    const signed = await api<{ key: string; uploadUrl: string }>(`${docs}/upload-url`, {
      method: "POST",
      body: { contentType: file.type, sizeBytes: file.size },
    });
    if (!signed.ok) return false;
    const put = await fetch(signed.data.uploadUrl, {
      method: "PUT",
      body: file,
      headers: { "content-type": file.type },
    });
    if (!put.ok) return false;
    const saved = await api(docs, {
      method: "POST",
      body: {
        key: signed.data.key,
        kind: idKind,
        numberLast4: idNumber.replace(/[^A-Za-z0-9]/g, "").slice(-4) || null,
      },
    });
    return saved.ok;
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!allAssigned) return setError(t("frontDesk.checkIn.assignFirst"));
    setSaving(true);
    const changed = detail.rooms
      .filter((l) => picks[l.lineId] && picks[l.lineId] !== l.roomId)
      .map((l) => ({ lineId: l.lineId, roomId: picks[l.lineId]! }));
    const r = await api<{ version: number }>(`${base}/bookings/${detail.id}/check-in`, {
      method: "POST",
      body: {
        expectedVersion: detail.version,
        rooms: changed,
        managerOverride: override || undefined,
        idDocument: { kind: idKind, number: idNumber.trim() },
        earlyFee: early.early && waive ? { apply: false } : undefined,
        payment: takePayment && draft.amount.trim() ? paymentBody(draft) : null,
      },
    });
    if (!r.ok) {
      setSaving(false);
      return setError(r.error.message);
    }
    const file = fileRef.current?.files?.[0];
    if (file) {
      const ok = await uploadPhoto(file);
      if (!ok) toast({ tone: "danger", text: t("bookings.error.generic") });
    }
    setSaving(false);
    toast({ tone: "success", text: t("frontDesk.checkIn.done") });
    router.replace(`/bookings/${detail.id}`);
    router.refresh();
  };

  return (
    <Card className={cn(walkIn && "ring-2 ring-primary")} data-testid="check-in-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LogIn className="size-4" aria-hidden /> {t("frontDesk.checkIn.title")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-5">
          {walkIn && <Banner tone="info">{t("frontDesk.checkIn.walkInHint")}</Banner>}
          {!arrivalOk && <Banner tone="info">{t("frontDesk.checkIn.notArrival")}</Banner>}

          <div className="space-y-3">
            {detail.rooms.map((line) => {
              const choices = options.filter((o) => o.roomTypeId === line.roomTypeId);
              const current = line.roomId ? roomById.get(line.roomId) : undefined;
              return (
                <div key={line.lineId} className="space-y-1">
                  <Label htmlFor={`room-${line.lineId}`}>
                    {t("frontDesk.checkIn.room")} · {line.roomTypeName}
                  </Label>
                  <NativeSelect
                    id={`room-${line.lineId}`}
                    value={picks[line.lineId] ?? ""}
                    onChange={(e) => setPicks({ ...picks, [line.lineId]: e.target.value })}
                    data-testid="check-in-room"
                  >
                    <option value="">—</option>
                    {current && !choices.some((c) => c.id === current.id) && (
                      <option value={current.id}>{current.number}</option>
                    )}
                    {choices.map((room) => (
                      <option
                        key={room.id}
                        value={room.id}
                        disabled={!room.ready && !folio.canOverride}
                      >
                        {room.number}
                        {room.ready ? "" : ` (${t("frontDesk.checkIn.notReady")})`}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              );
            })}
            <p className="text-xs text-muted-foreground">{t("frontDesk.checkIn.readyOnly")}</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="id-kind">{t("frontDesk.checkIn.idKind")}</Label>
              <NativeSelect
                id="id-kind"
                value={idKind}
                onChange={(e) => setIdKind(e.target.value as typeof idKind)}
              >
                {ID_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`bookings.detail.kind.${k}`)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="id-number">{t("frontDesk.checkIn.idNumber")}</Label>
              <Input
                id="id-number"
                required
                minLength={4}
                maxLength={30}
                autoComplete="off"
                value={idNumber}
                onChange={(e) => setIdNumber(e.target.value)}
                data-testid="id-number"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="id-photo">{t("frontDesk.checkIn.idPhoto")}</Label>
              <Input
                id="id-photo"
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="pt-2"
              />
            </div>
          </div>

          {early.early && (
            <Banner
              tone="highlight"
              action={
                folio.canOverride ? (
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={waive}
                      onCheckedChange={(v) => setWaive(v === true)}
                      data-testid="waive-early"
                    />
                    {t("frontDesk.checkIn.waive")}
                  </label>
                ) : undefined
              }
            >
              <span data-testid="early-fee">
                {t("frontDesk.checkIn.early", {
                  time: folio.policy.checkInTime,
                  fee: money(early.fee, locale),
                })}
              </span>
            </Banner>
          )}

          <div className="rounded-lg border p-4">
            <Totals totals={preview} rates={folio.rates} />
          </div>

          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <Checkbox
                checked={takePayment}
                onCheckedChange={(v) => setTakePayment(v === true)}
                data-testid="take-payment"
              />
              {t("frontDesk.checkIn.takePayment")}
            </label>
            {takePayment && (
              <PaymentFields
                draft={draft}
                onChange={setDraft}
                cashboxOpen={folio.cashboxOpen}
                suggested={Math.max(0, preview.balance)}
                idPrefix="checkin-pay"
              />
            )}
          </div>

          {error && (
            <p className="text-sm text-danger" role="alert" data-testid="check-in-error">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" disabled={saving || !arrivalOk} data-testid="check-in-submit">
              <LogIn className="size-4" aria-hidden /> {t("frontDesk.checkIn.submit")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/* ---------- folio ---------- */

function FolioCard({ propertyId, detail, folio, canWrite }: Props) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const base = `/properties/${propertyId}/bookings/${detail.id}`;
  const open = folio.status === "open" && detail.status === "checked_in" && canWrite;
  const [desc, setDesc] = useState("");
  const [amount, setAmount] = useState("");
  const [reversing, setReversing] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<PaymentDraft>({ method: "cash", amount: "", reference: "" });
  const [busy, setBusy] = useState(false);

  const run = async (path: string, body: unknown, ok: string) => {
    setBusy(true);
    const r = await api(path, { method: path.endsWith("bill-to") ? "PUT" : "POST", body });
    setBusy(false);
    if (!r.ok) {
      toast({ tone: "danger", text: r.error.message });
      return false;
    }
    toast({ tone: "success", text: ok });
    router.refresh();
    return true;
  };

  const addExtra = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!desc.trim() || !amount.trim()) return;
    if (
      await run(
        `${base}/folio/charges`,
        { kind: "extra", description: desc.trim(), amount: toPaisa(amount) },
        t("frontDesk.folio.charged"),
      )
    ) {
      setDesc("");
      setAmount("");
    }
  };

  const takePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.amount.trim()) return;
    if (
      await run(`${base}/folio/payments`, paymentBody(draft), t("bookings.detail.paymentRecorded"))
    ) {
      setDraft({ ...draft, amount: "", reference: "" });
    }
  };

  return (
    <Card data-testid="folio">
      <CardHeader className="flex flex-row items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2">
          <Receipt className="size-4" aria-hidden /> {t("frontDesk.folio.title")}
        </CardTitle>
        <Button asChild variant="outline" size="sm">
          <Link href={`/print/invoice/${detail.id}`} target="_blank" data-testid="invoice-link">
            <FileText className="size-4" aria-hidden />
            {folio.status === "open"
              ? t("frontDesk.checkOut.proForma")
              : t("frontDesk.checkOut.invoice")}
          </Link>
        </Button>
      </CardHeader>
      <CardContent className="space-y-5">
        {folio.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("frontDesk.folio.noLines")}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm" data-testid="folio-lines">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t("frontDesk.folio.date")}</th>
                  <th className="px-3 py-2 font-medium">{t("frontDesk.folio.item")}</th>
                  <th className="px-3 py-2 text-right font-medium">
                    {t("frontDesk.folio.amount")}
                  </th>
                  <th className="px-3 py-2 text-right font-medium">{t("frontDesk.folio.total")}</th>
                  {open && folio.canOverride && <th className="px-3 py-2" />}
                </tr>
              </thead>
              <tbody className="divide-y">
                {folio.lines.map((line) => (
                  <tr
                    key={line.id}
                    className={cn(line.reversed && "text-muted-foreground line-through")}
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      {formatDate(line.serviceDate ?? line.postedAt.slice(0, 10), locale)}
                    </td>
                    <td className="px-3 py-2">
                      <div>
                        {line.reversesId
                          ? t("frontDesk.folio.reversal")
                          : t(`frontDesk.folio.kind.${line.kind}`)}
                      </div>
                      <div className="text-xs text-muted-foreground no-underline">
                        {line.description}
                        {line.reason ? ` · ${line.reason}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {money(line.amount, locale)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">
                      {money(line.total, locale)}
                    </td>
                    {open && folio.canOverride && (
                      <td className="px-3 py-2 text-right">
                        {!line.reversed && !line.reversesId && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setReversing(line.id);
                              setReason("");
                            }}
                            data-testid="reverse-line"
                          >
                            <Undo2 className="size-4" aria-hidden /> {t("frontDesk.folio.reverse")}
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {reversing && (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await run(
                  `${base}/folio/lines/${reversing}/reverse`,
                  { reason: reason.trim() },
                  t("frontDesk.folio.reversedOk"),
                )
              ) {
                setReversing(null);
              }
            }}
          >
            <div className="min-w-60 flex-1 space-y-1">
              <Label htmlFor="reverse-reason">{t("frontDesk.folio.reason")}</Label>
              <Input
                id="reverse-reason"
                required
                minLength={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                data-testid="reverse-reason"
              />
            </div>
            <Button
              type="submit"
              variant="destructive"
              disabled={busy}
              data-testid="reverse-submit"
            >
              {t("frontDesk.folio.reverse")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setReversing(null)}>
              ✕
            </Button>
          </form>
        )}

        <div className="grid gap-5 md:grid-cols-2">
          <div className="rounded-lg border p-4">
            <Totals totals={folio.totals} rates={folio.rates} />
          </div>
          {open && (
            <form onSubmit={addExtra} className="space-y-3">
              <div className="text-sm font-medium">{t("frontDesk.folio.addExtra")}</div>
              <div className="space-y-1">
                <Label htmlFor="extra-desc">{t("frontDesk.folio.description")}</Label>
                <Input
                  id="extra-desc"
                  value={desc}
                  maxLength={200}
                  onChange={(e) => setDesc(e.target.value)}
                  data-testid="extra-desc"
                />
              </div>
              <div className="flex items-end gap-3">
                <div className="flex-1 space-y-1">
                  <Label htmlFor="extra-amount">{t("frontDesk.pay.amount")}</Label>
                  <Input
                    id="extra-amount"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    data-testid="extra-amount"
                  />
                </div>
                <Button type="submit" variant="outline" disabled={busy} data-testid="extra-submit">
                  {t("frontDesk.folio.add")}
                </Button>
              </div>
            </form>
          )}
        </div>

        {open && (
          <form onSubmit={takePayment} className="space-y-3 border-t pt-4">
            <div className="text-sm font-medium">{t("bookings.detail.addPayment")}</div>
            <PaymentFields
              draft={draft}
              onChange={setDraft}
              cashboxOpen={folio.cashboxOpen}
              suggested={Math.max(0, folio.totals.balance)}
              idPrefix="folio-pay"
            />
            <div className="flex justify-end">
              <Button
                type="submit"
                variant="outline"
                disabled={busy || !draft.amount.trim()}
                data-testid="folio-pay-submit"
              >
                {t("bookings.detail.record")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

/* ---------- check-out ---------- */

function CheckOutCard({ propertyId, detail, folio }: Props) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [waive, setWaive] = useState(false);
  const [company, setCompany] = useState(folio.billTo !== null);
  const [name, setName] = useState(folio.billTo?.name ?? "");
  const [address, setAddress] = useState(folio.billTo?.address ?? "");
  const [taxId, setTaxId] = useState(folio.billTo?.taxId ?? "");
  const [sms, setSms] = useState(Boolean(detail.guest.phone));
  const [email, setEmail] = useState(Boolean(detail.guest.email));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const late = folio.lateCheckOut;
  const lateFee = late.late && !waive ? late.fee : 0;
  // The late fee is taxed like a room night; the server posts it and re-checks the balance.
  const lateTotal =
    lateFee > 0
      ? priceCharge(
          {
            kind: "late_check_out",
            description: "",
            amount: lateFee,
            serviceCharge: true,
            vat: true,
          },
          folio.rates,
        ).total
      : 0;
  const balance = folio.totals.balance + lateTotal;
  const blocked = (balance > 0 && !company) || balance < 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const r = await api<{ invoiceNumber: string }>(
      `/properties/${propertyId}/bookings/${detail.id}/check-out`,
      {
        method: "POST",
        body: {
          expectedVersion: detail.version,
          lateFee: late.late && waive ? { apply: false } : undefined,
          billToCompany:
            company && name.trim()
              ? { name: name.trim(), address: address.trim() || null, taxId: taxId.trim() || null }
              : null,
          sendReceipt: { sms, email },
        },
      },
    );
    setSaving(false);
    if (!r.ok) return setError(r.error.message);
    toast({
      tone: "success",
      text: t("frontDesk.checkOut.done", { number: r.data.invoiceNumber }),
    });
    router.refresh();
  };

  return (
    <Card data-testid="check-out-panel">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LogOut className="size-4" aria-hidden /> {t("frontDesk.checkOut.title")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          {late.late && (
            <Banner
              tone="highlight"
              action={
                folio.canOverride ? (
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={waive} onCheckedChange={(v) => setWaive(v === true)} />
                    {t("frontDesk.checkIn.waive")}
                  </label>
                ) : undefined
              }
            >
              <span data-testid="late-fee">
                {t("frontDesk.checkOut.late", {
                  time: folio.policy.checkOutTime,
                  fee: money(late.fee, locale),
                })}
              </span>
            </Banner>
          )}

          <label className="flex items-center gap-2 text-sm font-medium">
            <Checkbox
              checked={company}
              onCheckedChange={(v) => setCompany(v === true)}
              data-testid="bill-to-company"
            />
            {t("frontDesk.checkOut.billToCompany")}
          </label>
          {company && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="company-name">{t("frontDesk.checkOut.companyName")}</Label>
                <Input
                  id="company-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  data-testid="company-name"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="company-address">{t("frontDesk.checkOut.companyAddress")}</Label>
                <Input
                  id="company-address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="company-tax">{t("frontDesk.checkOut.companyTaxId")}</Label>
                <Input id="company-tax" value={taxId} onChange={(e) => setTaxId(e.target.value)} />
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-5 text-sm">
            <label className="flex items-center gap-2">
              <Checkbox
                checked={sms}
                disabled={!detail.guest.phone}
                onCheckedChange={(v) => setSms(v === true)}
              />
              {t("frontDesk.checkOut.sendSms")}
            </label>
            <label className="flex items-center gap-2">
              <Checkbox
                checked={email}
                disabled={!detail.guest.email}
                onCheckedChange={(v) => setEmail(v === true)}
              />
              {t("frontDesk.checkOut.sendEmail")}
            </label>
          </div>

          {blocked && (
            <Banner tone="danger">
              <span data-testid="check-out-blocked">
                {balance < 0
                  ? t("frontDesk.checkOut.refundDue", { amount: money(-balance, locale) })
                  : t("frontDesk.checkOut.blocked", { amount: money(balance, locale) })}
              </span>
            </Banner>
          )}
          {error && (
            <p className="text-sm text-danger" role="alert">
              {error}
            </p>
          )}
          <div className="flex items-center justify-between gap-3">
            <StatusChip tone={balance > 0 ? "danger" : "success"}>
              <BedDouble className="size-3.5" aria-hidden /> {t("frontDesk.folio.balance")}{" "}
              {money(balance, locale)}
            </StatusChip>
            <Button type="submit" disabled={saving || blocked} data-testid="check-out-submit">
              <LogOut className="size-4" aria-hidden /> {t("frontDesk.checkOut.submit")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

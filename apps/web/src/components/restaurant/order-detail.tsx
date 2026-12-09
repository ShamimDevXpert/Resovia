"use client";
import {
  amountDue,
  discountNeedsApproval,
  resolveDiscount,
  SETTLE_METHODS,
  voidNeedsApproval,
  type SettleMethod,
} from "@resovia/core/restaurant";
import { Button, cn, Input, NativeSelect, StatusChip } from "@resovia/ui";
import { BanIcon, CheckIcon, PercentIcon, WalletIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import { Field, FormDialog, text } from "../rooms-rates/form";
import {
  ApprovalFields,
  approvalOf,
  dish,
  KDS_TONE,
  kdsLabel,
  methodLabel,
  money,
  ORDER_TONE,
  orderStatusLabel,
  pct,
  rbError,
  useL,
} from "./shared";
import type { Approver, Order, OrderItem } from "./types";

export type OrderAbilities = {
  canWrite: boolean;
  canSettle: boolean;
  canApprove: boolean;
  waiterDiscountLimitBps: number;
  roundingPaisa: number;
  approvers: Approver[];
};

type Props = {
  propertyId: string;
  order: Order;
  abilities: OrderAbilities;
  /** Called after any successful write (the screen also refreshes). */
  onDone?: (what: "settled" | "voided" | "changed") => void;
};

/** Lines, totals and every action on one order. Used by the POS panel and the Orders tab. */
export function OrderDetail({ propertyId, order, abilities, onDone }: Props) {
  const t = useT();
  const l = useL();
  const router = useRouter();
  const toast = useToast();
  const [dialog, setDialog] = React.useState<
    null | "settle" | "discount" | "void" | "reject" | { item: OrderItem }
  >(null);
  const [busy, setBusy] = React.useState(false);
  const base = `/properties/${propertyId}/restaurant`;
  const live = order.status === "open" || order.status === "needs_approval";

  const post = async (path: string, body: unknown, ok: string) => {
    setBusy(true);
    const res = await apiSend("POST", `${base}${path}`, body);
    setBusy(false);
    if (!res.ok) {
      toast({ tone: "danger", text: rbError(t, res) });
      return;
    }
    toast({ tone: "success", text: ok });
    router.refresh();
    onDone?.("changed");
  };

  const items = order.items.filter((i) => i.kdsStatus !== "void");
  const voided = order.items.filter((i) => i.kdsStatus === "void");

  return (
    <div className="flex flex-col gap-3" data-testid="order-detail">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">{order.code}</span>
        <StatusChip tone={ORDER_TONE[order.status]}>{orderStatusLabel(order.status, l)}</StatusChip>
        {order.source === "qr" && <StatusChip tone="accent">QR</StatusChip>}
        {order.guestName && <span className="text-muted-foreground">· {order.guestName}</span>}
      </div>

      {order.pendingCount > 0 && live && (
        <div className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning/5 p-3 text-sm">
          <p>{t("restaurant.pos.qrPending", { n: order.pendingCount })}</p>
          {abilities.canWrite && (
            <div className="flex gap-2">
              <Button
                size="sm"
                disabled={busy}
                onClick={() => post(`/orders/${order.id}/accept`, {}, t("restaurant.pos.accepted"))}
              >
                <CheckIcon /> {t("restaurant.pos.accept")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setDialog("reject")}
              >
                <XIcon /> {t("restaurant.pos.reject")}
              </Button>
            </div>
          )}
        </div>
      )}

      <ul className="flex flex-col divide-y rounded-xl border">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-3 px-3 py-2 text-sm">
            <span className="w-6 shrink-0 font-medium tabular-nums">{i.quantity}×</span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{dish(i, l)}</p>
              {i.modifiers.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {i.modifiers.map((m) => m.name).join(", ")}
                </p>
              )}
              {i.note && <p className="text-xs text-muted-foreground italic">{i.note}</p>}
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className="tabular-nums">{money(i.lineTotalPaisa, l)}</span>
              {i.awaitingApproval ? (
                <StatusChip tone="warning">{t("restaurant.pos.awaiting")}</StatusChip>
              ) : (
                <StatusChip tone={KDS_TONE[i.kdsStatus]}>{kdsLabel(i.kdsStatus, l)}</StatusChip>
              )}
            </div>
            {live && abilities.canWrite && (
              <button
                type="button"
                aria-label={t("restaurant.pos.voidItem", { item: i.name })}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-danger"
                onClick={() => setDialog({ item: i })}
              >
                <BanIcon className="size-4" />
              </button>
            )}
          </li>
        ))}
        {items.length === 0 && (
          <li className="px-3 py-4 text-center text-sm text-muted-foreground">
            {t("restaurant.pos.noItems")}
          </li>
        )}
      </ul>
      {voided.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("restaurant.pos.voidedItems", {
            items: voided.map((i) => `${i.quantity}× ${dish(i, l)}`).join(", "),
          })}
        </p>
      )}

      <Totals order={order} />

      {order.status === "settled" && order.settleMethod && (
        <p className="text-sm text-muted-foreground">
          {t("restaurant.pos.paidBy", {
            amount: money(order.paidPaisa ?? 0, l),
            method: methodLabel(order.settleMethod, l),
          })}
        </p>
      )}
      {order.status === "void" && order.voidReason && (
        <p className="text-sm text-muted-foreground">
          {t("restaurant.pos.voidReason", { reason: order.voidReason })}
        </p>
      )}

      {live && (
        <div className="flex flex-wrap gap-2">
          {abilities.canWrite && order.readyCount > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => post(`/orders/${order.id}/serve`, {}, t("restaurant.pos.servedToast"))}
            >
              <CheckIcon /> {t("restaurant.pos.serveReady", { n: order.readyCount })}
            </Button>
          )}
          {abilities.canWrite && (
            <Button variant="outline" size="sm" onClick={() => setDialog("discount")}>
              <PercentIcon /> {t("restaurant.pos.discount")}
            </Button>
          )}
          {abilities.canWrite && (
            <Button variant="outline" size="sm" onClick={() => setDialog("void")}>
              <BanIcon /> {t("restaurant.pos.voidOrder")}
            </Button>
          )}
          {abilities.canSettle && order.status === "open" && (
            <Button size="sm" className="ml-auto" onClick={() => setDialog("settle")}>
              <WalletIcon /> {t("restaurant.pos.settle")}
            </Button>
          )}
        </div>
      )}

      <SettleDialog
        open={dialog === "settle"}
        onOpenChange={(o) => !o && setDialog(null)}
        propertyId={propertyId}
        order={order}
        roundingPaisa={abilities.roundingPaisa}
        onDone={() => onDone?.("settled")}
      />
      <DiscountDialog
        open={dialog === "discount"}
        onOpenChange={(o) => !o && setDialog(null)}
        propertyId={propertyId}
        order={order}
        abilities={abilities}
        onDone={() => onDone?.("changed")}
      />
      <VoidDialog
        open={dialog === "void" || (typeof dialog === "object" && dialog !== null)}
        onOpenChange={(o) => !o && setDialog(null)}
        propertyId={propertyId}
        order={order}
        item={typeof dialog === "object" && dialog !== null ? dialog.item : null}
        abilities={abilities}
        onDone={(what) => onDone?.(what)}
      />
      <FormDialog
        open={dialog === "reject"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={t("restaurant.pos.rejectTitle")}
        submitLabel={t("restaurant.pos.reject")}
        onSubmit={async (f) => {
          const res = await apiSend("POST", `${base}/orders/${order.id}/reject`, {
            reason: text(f, "reason"),
          });
          if (!res.ok) return rbError(t, res);
          router.refresh();
          onDone?.("changed");
          return null;
        }}
      >
        <Field label={t("restaurant.pos.reason")}>
          <Input name="reason" maxLength={200} />
        </Field>
      </FormDialog>
    </div>
  );
}

export function TotalsRows({
  subtotal,
  discount,
  serviceCharge,
  serviceChargeBps,
  vat,
  vatBps,
  total,
}: {
  subtotal: number;
  discount: number;
  serviceCharge: number;
  serviceChargeBps: number;
  vat: number;
  vatBps: number;
  total: number;
}) {
  const t = useT();
  const l = useL();
  const row = (label: string, v: number, cls?: string) => (
    <div className={cn("flex justify-between text-sm text-muted-foreground", cls)}>
      <span>{label}</span>
      <span className="tabular-nums">{money(v, l)}</span>
    </div>
  );
  return (
    <div className="flex flex-col gap-1.5">
      {row(t("restaurant.pos.subtotal"), subtotal)}
      {discount > 0 && row(t("restaurant.pos.discount"), -discount)}
      {row(t("restaurant.pos.serviceCharge", { pct: pct(serviceChargeBps) }), serviceCharge)}
      {row(t("restaurant.pos.vat", { pct: pct(vatBps) }), vat)}
      <div
        className="mt-1 flex justify-between rounded-lg bg-primary/10 px-3 py-2 font-semibold"
        data-testid="order-total"
      >
        <span>{t("restaurant.pos.total")}</span>
        <span className="tabular-nums">{money(total, l)}</span>
      </div>
    </div>
  );
}

function Totals({ order }: { order: Order }) {
  return (
    <TotalsRows
      subtotal={order.subtotalPaisa}
      discount={order.discountPaisa}
      serviceCharge={order.serviceChargePaisa}
      serviceChargeBps={order.serviceChargeBps}
      vat={order.vatPaisa}
      vatBps={order.vatBps}
      total={order.totalPaisa}
    />
  );
}

function SettleDialog({
  open,
  onOpenChange,
  propertyId,
  order,
  roundingPaisa,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  propertyId: string;
  order: Order;
  roundingPaisa: number;
  onDone: () => void;
}) {
  const t = useT();
  const l = useL();
  const router = useRouter();
  const toast = useToast();
  const methods = SETTLE_METHODS.filter((m) => m !== "room" || order.type === "room_service");
  const [method, setMethod] = React.useState<SettleMethod>(
    order.type === "room_service" ? "room" : "cash",
  );
  const due = amountDue(order.totalPaisa, method, roundingPaisa);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("restaurant.settle.title", { code: order.code })}
      description={
        method === "room"
          ? t("restaurant.settle.roomHint", { room: order.room?.number ?? "" })
          : method === "cash"
            ? t("restaurant.settle.cashHint")
            : t("restaurant.settle.otherHint")
      }
      submitLabel={t("restaurant.settle.confirm", { amount: money(due.due, l) })}
      onSubmit={async () => {
        const res = await apiSend(
          "POST",
          `/properties/${propertyId}/restaurant/orders/${order.id}/settle`,
          {
            method,
            expectedVersion: order.version,
          },
        );
        if (!res.ok) return rbError(t, res);
        toast({ tone: "success", text: t("restaurant.settle.done", { code: order.code }) });
        router.refresh();
        onDone();
        return null;
      }}
    >
      <div className="grid grid-cols-3 gap-2" role="radiogroup">
        {methods.map((m) => (
          <button
            type="button"
            role="radio"
            aria-checked={method === m}
            key={m}
            onClick={() => setMethod(m)}
            className={cn(
              "rounded-lg border px-3 py-2 text-sm font-medium",
              method === m ? "border-primary bg-primary/10 text-primary" : "bg-card",
            )}
          >
            {methodLabel(m, l)}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-1 text-sm">
        <div className="flex justify-between text-muted-foreground">
          <span>{t("restaurant.pos.total")}</span>
          <span className="tabular-nums">{money(order.totalPaisa, l)}</span>
        </div>
        {due.rounding !== 0 && (
          <div className="flex justify-between text-muted-foreground">
            <span>{t("restaurant.settle.rounding")}</span>
            <span className="tabular-nums">{money(due.rounding, l)}</span>
          </div>
        )}
        <div className="flex justify-between text-base font-semibold">
          <span>{t("restaurant.settle.due")}</span>
          <span className="tabular-nums">{money(due.due, l)}</span>
        </div>
      </div>
    </FormDialog>
  );
}

function DiscountDialog({
  open,
  onOpenChange,
  propertyId,
  order,
  abilities,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  propertyId: string;
  order: Order;
  abilities: OrderAbilities;
  onDone: () => void;
}) {
  const t = useT();
  const l = useL();
  const router = useRouter();
  const [kind, setKind] = React.useState<"percent" | "amount">("percent");
  const [value, setValue] = React.useState("");
  const n = Number(value);
  const discount =
    value === "" || !Number.isFinite(n) || n < 0
      ? null
      : kind === "percent"
        ? { kind, bps: Math.min(10_000, Math.round(n * 100)) }
        : { kind, paisa: Math.round(n * 100) };
  const paisa = resolveDiscount(discount, order.subtotalPaisa);
  const needsPin =
    !abilities.canApprove &&
    discountNeedsApproval(paisa, order.subtotalPaisa, abilities.waiterDiscountLimitBps);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("restaurant.discount.title", { code: order.code })}
      description={t("restaurant.discount.limit", { pct: pct(abilities.waiterDiscountLimitBps) })}
      extraAction={
        order.discountPaisa > 0 ? (
          <Button
            type="button"
            variant="ghost"
            onClick={async () => {
              const res = await apiSend(
                "POST",
                `/properties/${propertyId}/restaurant/orders/${order.id}/discount`,
                { discount: null },
              );
              if (res.ok) {
                router.refresh();
                onDone();
                onOpenChange(false);
              }
            }}
          >
            {t("restaurant.discount.clear")}
          </Button>
        ) : undefined
      }
      onSubmit={async (f) => {
        if (!discount) return t("restaurant.discount.enter");
        const res = await apiSend(
          "POST",
          `/properties/${propertyId}/restaurant/orders/${order.id}/discount`,
          { discount, reason: text(f, "reason"), approval: needsPin ? approvalOf(f) : null },
        );
        if (!res.ok) return rbError(t, res);
        router.refresh();
        onDone();
        return null;
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("restaurant.discount.kind")}>
          <NativeSelect
            value={kind}
            onChange={(e) => setKind(e.target.value as "percent" | "amount")}
          >
            <option value="percent">{t("restaurant.discount.percent")}</option>
            <option value="amount">{t("restaurant.discount.amount")}</option>
          </NativeSelect>
        </Field>
        <Field label={kind === "percent" ? "%" : "৳"}>
          <Input
            name="value"
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
          />
        </Field>
      </div>
      <p className="text-sm text-muted-foreground">
        {t("restaurant.discount.preview", { amount: money(paisa, l) })}
      </p>
      <Field label={t("restaurant.pos.reason")}>
        <Input name="reason" maxLength={200} required={paisa > 0} />
      </Field>
      {needsPin && <ApprovalFields approvers={abilities.approvers} t={t} />}
    </FormDialog>
  );
}

function VoidDialog({
  open,
  onOpenChange,
  propertyId,
  order,
  item,
  abilities,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  propertyId: string;
  order: Order;
  item: OrderItem | null;
  abilities: OrderAbilities;
  onDone: (what: "voided" | "changed") => void;
}) {
  const t = useT();
  const l = useL();
  const router = useRouter();
  const seen = item ? voidNeedsApproval(item) : order.items.some((i) => voidNeedsApproval(i));
  const needsPin = !abilities.canApprove && seen;
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        item
          ? t("restaurant.void.itemTitle", { item: `${item.quantity}× ${dish(item, l)}` })
          : t("restaurant.void.orderTitle", { code: order.code })
      }
      description={seen ? t("restaurant.void.seen") : undefined}
      submitLabel={t("restaurant.void.confirm")}
      onSubmit={async (f) => {
        const path = item
          ? `/properties/${propertyId}/restaurant/items/${item.id}/void`
          : `/properties/${propertyId}/restaurant/orders/${order.id}/void`;
        const res = await apiSend("POST", path, {
          reason: text(f, "reason"),
          approval: needsPin ? approvalOf(f) : null,
        });
        if (!res.ok) return rbError(t, res);
        router.refresh();
        onDone(item ? "changed" : "voided");
        return null;
      }}
    >
      <Field label={t("restaurant.pos.reason")}>
        <Input name="reason" maxLength={200} required />
      </Field>
      {needsPin && <ApprovalFields approvers={abilities.approvers} t={t} />}
    </FormDialog>
  );
}

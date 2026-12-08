"use client";
import {
  closeCheck,
  DENOMINATIONS,
  type CashCategory,
  type CashDirection,
  type DenominationCount,
} from "@resovia/core/cashbox";
import { Input, NativeSelect, cn } from "@resovia/ui";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import type { MessageKey } from "@/i18n";
import { apiSend, type ApiResult } from "../rooms-rates/client-api";
import { Field, FormDialog, taka as readTaka, text } from "../rooms-rates/form";
import { categoryLabel, drawerName, signedTaka, taka } from "./format";
import type { Approver, CashboxSummary, CashEntry } from "./types";

type T = ReturnType<typeof useT>;

/** A failed write as a sentence in the user's language. */
export const errorText = (t: T, res: Extract<ApiResult<unknown>, { ok: false }>) => {
  const key = `cashbox.errors.${res.code}` as MessageKey;
  const translated = t(key);
  return translated === key ? res.message : translated;
};

const amountOf = (form: FormData, key: string): number | null => {
  try {
    return readTaka(form, key);
  } catch {
    return null;
  }
};

export function OpenDialog({
  base,
  box,
  lastCountedPaisa,
  open,
  onOpenChange,
  onDone,
}: {
  base: string;
  box: CashboxSummary;
  lastCountedPaisa: number | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("cashbox.openTitle", { name: drawerName(box, t("cashbox.frontDesk")) })}
      description={t("cashbox.openDescription")}
      submitLabel={t("cashbox.open")}
      onSubmit={async (form) => {
        const floatPaisa = amountOf(form, "float");
        if (floatPaisa === null || floatPaisa < 0) return t("forms.error");
        const res = await apiSend("POST", `${base}/cashbox/${box.id}/open`, { floatPaisa });
        if (!res.ok) return errorText(t, res);
        onDone();
        return null;
      }}
    >
      <Field
        label={t("cashbox.floatLabel")}
        hint={
          lastCountedPaisa !== null
            ? t("cashbox.floatHint", { amount: taka(lastCountedPaisa, locale) })
            : undefined
        }
      >
        <Input
          name="float"
          inputMode="decimal"
          required
          autoFocus
          defaultValue={lastCountedPaisa !== null ? String(lastCountedPaisa / 100) : ""}
        />
      </Field>
    </FormDialog>
  );
}

export function MovementDialog({
  base,
  box,
  direction,
  categories,
  expectedPaisa,
  open,
  onOpenChange,
  onDone,
}: {
  base: string;
  box: CashboxSummary;
  direction: CashDirection;
  categories: CashCategory[];
  expectedPaisa: number;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={direction === "in" ? t("cashbox.cashInTitle") : t("cashbox.cashOutTitle")}
      description={
        <>
          {drawerName(box, t("cashbox.frontDesk"))} ·{" "}
          {t("cashbox.inDrawerNow", { amount: taka(expectedPaisa, locale) })}
        </>
      }
      submitLabel={direction === "in" ? t("cashbox.cashIn") : t("cashbox.cashOut")}
      onSubmit={async (form) => {
        const amountPaisa = amountOf(form, "amount");
        if (!amountPaisa || amountPaisa <= 0) return t("forms.error");
        const res = await apiSend("POST", `${base}/cashbox/${box.id}/entries`, {
          direction,
          category: text(form, "category"),
          amountPaisa,
          note: text(form, "note"),
        });
        if (!res.ok) return errorText(t, res);
        onDone();
        return null;
      }}
    >
      <Field label={t("cashbox.amount")}>
        <Input name="amount" inputMode="decimal" required autoFocus />
      </Field>
      <Field label={t("cashbox.category")}>
        <NativeSelect name="category" required defaultValue={categories[0]}>
          {categories.map((c) => (
            <option key={c} value={c}>
              {categoryLabel(c, locale)}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label={t("cashbox.note")}>
        <Input name="note" maxLength={300} placeholder={t("cashbox.notePlaceholder")} />
      </Field>
    </FormDialog>
  );
}

export function HandoverDialog({
  base,
  box,
  expectedPaisa,
  open,
  onOpenChange,
  onDone,
}: {
  base: string;
  box: CashboxSummary;
  expectedPaisa: number;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("cashbox.handoverTitle")}
      description={t("cashbox.handoverDescription", { from: box.name })}
      submitLabel={t("cashbox.handover")}
      onSubmit={async (form) => {
        const amountPaisa = amountOf(form, "amount");
        if (!amountPaisa || amountPaisa <= 0) return t("forms.error");
        const res = await apiSend("POST", `${base}/cashbox/${box.id}/handover`, {
          amountPaisa,
          note: text(form, "note"),
        });
        if (!res.ok) return errorText(t, res);
        onDone();
        return null;
      }}
    >
      <Field
        label={t("cashbox.amount")}
        hint={t("cashbox.inDrawerNow", { amount: taka(expectedPaisa, locale) })}
      >
        <Input name="amount" inputMode="decimal" required autoFocus />
      </Field>
      <Field label={t("cashbox.note")}>
        <Input name="note" maxLength={300} />
      </Field>
    </FormDialog>
  );
}

export function ReverseDialog({
  base,
  entry,
  onOpenChange,
  onDone,
}: {
  base: string;
  entry: CashEntry | null;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  return (
    <FormDialog
      open={entry !== null}
      onOpenChange={onOpenChange}
      title={t("cashbox.reverseTitle")}
      description={
        entry
          ? t("cashbox.reverseDescription", {
              amount: `${categoryLabel(entry.category, locale)} ${taka(entry.amountPaisa, locale)}`,
            })
          : undefined
      }
      submitLabel={t("cashbox.reverse")}
      onSubmit={async (form) => {
        if (!entry) return null;
        const res = await apiSend("POST", `${base}/cashbox-entries/${entry.id}/reverse`, {
          note: text(form, "note"),
        });
        if (!res.ok) return errorText(t, res);
        onDone();
        return null;
      }}
    >
      <Field label={t("cashbox.reverseNote")}>
        <Input name="note" required maxLength={300} autoFocus />
      </Field>
    </FormDialog>
  );
}

const varianceTone = (v: number) =>
  v === 0 ? "text-success" : v > 0 ? "text-info" : "text-danger";

export function CloseDialog({
  base,
  box,
  expectedPaisa,
  varianceLimitPaisa,
  approvers,
  open,
  onOpenChange,
  onDone,
}: {
  base: string;
  box: CashboxSummary;
  expectedPaisa: number;
  varianceLimitPaisa: number;
  approvers: Approver[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: (counted: number, variance: number) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [count, setCount] = React.useState<DenominationCount>({});
  React.useEffect(() => {
    if (open) setCount({});
  }, [open]);
  const check = closeCheck(count, expectedPaisa, varianceLimitPaisa);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("cashbox.closeTitle", { name: drawerName(box, t("cashbox.frontDesk")) })}
      description={t("cashbox.closeDescription")}
      submitLabel={t("cashbox.closeConfirm")}
      onSubmit={async (form) => {
        const note = text(form, "note");
        const approverUserId = text(form, "approver");
        const pin = text(form, "pin");
        if (check.needsApproval && (!note || !approverUserId || !pin))
          return t("cashbox.errors.approval_required");
        const res = await apiSend<{ check: { countedPaisa: number; variancePaisa: number } }>(
          "POST",
          `${base}/cashbox/${box.id}/close`,
          {
            denominations: count,
            note,
            approval: check.needsApproval && approverUserId && pin ? { approverUserId, pin } : null,
          },
        );
        if (!res.ok) return errorText(t, res);
        onDone(res.data.check.countedPaisa, res.data.check.variancePaisa);
        return null;
      }}
    >
      <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2" data-testid="denominations">
        {DENOMINATIONS.map((d) => {
          const n = count[`${d}`] ?? 0;
          return (
            <label key={d} className="flex items-center gap-2 text-sm">
              <span className="tabular w-12 shrink-0 font-medium">৳{d}</span>
              <span className="text-muted-foreground">×</span>
              <Input
                aria-label={`৳${d}`}
                name={`d${d}`}
                inputMode="numeric"
                className="h-9 w-20 shrink-0"
                value={n === 0 ? "" : String(n)}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "");
                  setCount((c) => ({ ...c, [`${d}`]: v === "" ? 0 : Number(v) }));
                }}
              />
              <span className="tabular min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
                {n ? taka(d * 100 * n, locale) : ""}
              </span>
            </label>
          );
        })}
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-xl bg-muted p-3 text-sm">
        <div>
          <div className="text-muted-foreground">{t("cashbox.counted")}</div>
          <div className="tabular font-semibold" data-testid="counted">
            {taka(check.countedPaisa, locale)}
          </div>
        </div>
        <div>
          <div className="text-muted-foreground">{t("cashbox.expectedShort")}</div>
          <div className="tabular font-semibold">{taka(expectedPaisa, locale)}</div>
        </div>
        <div>
          <div className="text-muted-foreground">
            {t("cashbox.variance")}
            {check.variancePaisa !== 0 &&
              ` · ${check.variancePaisa > 0 ? t("cashbox.over") : t("cashbox.short")}`}
          </div>
          <div
            className={cn("tabular font-semibold", varianceTone(check.variancePaisa))}
            data-testid="variance"
          >
            {check.variancePaisa === 0
              ? t("cashbox.balanced")
              : signedTaka(check.variancePaisa, locale)}
          </div>
        </div>
      </div>

      {check.needsApproval && (
        <div className="flex flex-col gap-3 rounded-xl border border-warning/40 bg-warning/8 p-3">
          <p className="text-sm">
            {t("cashbox.overLimit", { limit: taka(varianceLimitPaisa, locale) })}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("cashbox.approver")}>
              <NativeSelect name="approver" required defaultValue="">
                <option value="" disabled>
                  {t("cashbox.choose")}
                </option>
                {approvers.map((a) => (
                  <option key={a.userId} value={a.userId} disabled={!a.hasPin}>
                    {a.name}
                    {a.hasPin ? "" : ` ${t("cashbox.noPin")}`}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label={t("cashbox.pin")}>
              <Input
                name="pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                required
              />
            </Field>
          </div>
        </div>
      )}
      <Field label={t("cashbox.closeNote")}>
        <Input
          name="note"
          maxLength={500}
          required={check.needsApproval}
          placeholder={check.needsApproval ? t("cashbox.closeNoteRequired") : undefined}
        />
      </Field>
    </FormDialog>
  );
}

export function PinDialog({
  base,
  open,
  onOpenChange,
  onDone,
}: {
  base: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onDone: () => void;
}) {
  const t = useT();
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("cashbox.setPinTitle")}
      description={t("cashbox.setPinDescription")}
      onSubmit={async (form) => {
        const res = await apiSend("PUT", `${base}/cashbox/approval-pin`, {
          pin: text(form, "pin"),
        });
        if (!res.ok) return errorText(t, res);
        onDone();
        return null;
      }}
    >
      <Field label={t("cashbox.pin")}>
        <Input
          name="pin"
          type="password"
          inputMode="numeric"
          pattern="[0-9]{4,6}"
          autoComplete="new-password"
          maxLength={6}
          required
          autoFocus
        />
      </Field>
    </FormDialog>
  );
}

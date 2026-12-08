"use client";
import { formatTaka } from "@resovia/core/money";
import {
  Button,
  Card,
  DataTable,
  EmptyState,
  Input,
  NativeSelect,
  StatusChip,
  type ColumnDef,
} from "@resovia/ui";
import { CopyIcon, PlusIcon, TicketIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { apiSend } from "./client-api";
import { Field, FormDialog, int, text } from "./form";
import { formatDate, type Discount, type PromoCode, type RoomType } from "./types";

type Validation = {
  valid: boolean;
  reason: string | null;
  applied: { amountPaisa: number; name: string; source: "auto" | "promo" } | null;
};

export function PromoScreen({
  propertyId,
  codes,
  discounts,
  roomTypes,
  today,
  canWrite,
}: {
  propertyId: string;
  codes: PromoCode[];
  discounts: Discount[];
  roomTypes: RoomType[];
  today: string;
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const bangla = locale === "bn";
  const router = useRouter();
  const [adding, setAdding] = React.useState(false);
  const [result, setResult] = React.useState<string | null>(null);
  const discountName = React.useMemo(
    () => new Map(discounts.map((d) => [d.id, d.name])),
    [discounts],
  );
  const base = `/properties/${propertyId}/promo-codes`;

  const toggle = React.useCallback(
    async (code: PromoCode) => {
      const res = await apiSend("PATCH", `${base}/${code.id}`, { isActive: !code.isActive });
      if (!res.ok) window.alert(res.message);
      router.refresh();
    },
    [base, router],
  );

  const columns = React.useMemo<ColumnDef<PromoCode, unknown>[]>(
    () => [
      {
        accessorKey: "code",
        header: t("discounts.code"),
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1.5 font-mono font-medium">
            {row.original.code}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("discounts.copy")}
              onClick={() => void navigator.clipboard?.writeText(row.original.code)}
            >
              <CopyIcon />
            </Button>
          </span>
        ),
      },
      {
        id: "discount",
        header: t("discounts.discount"),
        accessorFn: (c) => discountName.get(c.discountId) ?? "",
      },
      {
        id: "uses",
        header: t("discounts.uses"),
        cell: ({ row }) => (
          <span className="tabular">
            {row.original.usedCount} / {row.original.maxUses ?? t("discounts.unlimited")}
          </span>
        ),
      },
      {
        id: "window",
        header: t("forms.until"),
        cell: ({ row }) =>
          row.original.validTo ? (
            formatDate(row.original.validTo, locale)
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: "isActive",
        header: t("rooms.status"),
        cell: ({ row }) => (
          <StatusChip tone={row.original.isActive ? "success" : "neutral"} dot>
            {row.original.isActive ? t("forms.active") : t("forms.inactive")}
          </StatusChip>
        ),
      },
      ...(canWrite
        ? [
            {
              id: "actions",
              header: "",
              enableSorting: false,
              cell: ({ row }) => (
                <Button size="sm" variant="outline" onClick={() => toggle(row.original)}>
                  {row.original.isActive ? t("discounts.deactivate") : t("discounts.activate")}
                </Button>
              ),
            } satisfies ColumnDef<PromoCode, unknown>,
          ]
        : []),
    ],
    [t, locale, discountName, canWrite, toggle],
  );

  const create = async (form: FormData): Promise<string | null> => {
    const res = await apiSend("POST", base, {
      discountId: text(form, "discountId"),
      code: text(form, "code") ?? undefined,
      maxUses: int(form, "maxUses"),
      perGuestLimit: int(form, "perGuest"),
      validFrom: text(form, "validFrom"),
      validTo: text(form, "validTo"),
    });
    if (!res.ok) return res.message;
    router.refresh();
    return null;
  };

  const test = async (form: FormData) => {
    const res = await apiSend<Validation>("POST", `${base}/validate`, {
      code: text(form, "code") ?? "",
      roomTypeId: text(form, "roomTypeId"),
      checkIn: text(form, "checkIn"),
      checkOut: text(form, "checkOut"),
      subtotalPaisa: Math.round(Number(text(form, "subtotal") ?? 0) * 100),
    });
    if (!res.ok) return setResult(res.message);
    const v = res.data;
    setResult(
      v.valid && v.applied
        ? t("discounts.testResult", { amount: formatTaka(v.applied.amountPaisa, { bangla }) })
        : t("discounts.testFail", {
            reason: v.reason
              ? t(`discounts.reasons.${v.reason as "unknown_code"}`)
              : t("forms.error"),
          }),
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {canWrite && discounts.length > 0 && (
        <div className="flex justify-end">
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> {t("discounts.addCode")}
          </Button>
        </div>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={codes}
          getRowId={(c) => c.id}
          searchPlaceholder={t("discounts.code")}
          empty={
            <EmptyState
              icon={<TicketIcon />}
              title={t("discounts.noCodes")}
              description={
                discounts.length ? t("discounts.noCodesHint") : t("discounts.noDiscountsHint")
              }
            />
          }
        />
      </Card>

      {codes.length > 0 && roomTypes.length > 0 && (
        <Card className="p-5">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void test(new FormData(e.currentTarget));
            }}
          >
            <h3 className="font-semibold">{t("discounts.test")}</h3>
            <div className="grid gap-3 sm:grid-cols-5">
              <Field label={t("discounts.code")}>
                <Input name="code" required />
              </Field>
              <Field label={t("rooms.type")}>
                <NativeSelect name="roomTypeId">
                  {roomTypes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label={t("discounts.checkIn")}>
                <Input name="checkIn" type="date" required defaultValue={today} />
              </Field>
              <Field label={t("discounts.checkOut")}>
                <Input name="checkOut" type="date" required />
              </Field>
              <Field label={t("rates.price")}>
                <Input name="subtotal" inputMode="decimal" required placeholder="10000" />
              </Field>
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm" role="status">
                {result}
              </p>
              <Button type="submit" variant="outline">
                {t("discounts.test")}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <FormDialog
        open={adding}
        onOpenChange={setAdding}
        title={t("discounts.addCode")}
        onSubmit={create}
      >
        <Field label={t("discounts.discount")}>
          <NativeSelect name="discountId" required>
            {discounts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("discounts.code")} hint={t("discounts.codeHint")}>
          <Input name="code" pattern="[A-Za-z0-9_\-]{3,32}" className="font-mono uppercase" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("discounts.maxUses")}>
            <Input name="maxUses" type="number" min={1} />
          </Field>
          <Field label={t("discounts.perGuest")}>
            <Input name="perGuest" type="number" min={1} />
          </Field>
          <Field label={t("discounts.validFrom")}>
            <Input name="validFrom" type="date" />
          </Field>
          <Field label={t("discounts.validTo")}>
            <Input name="validTo" type="date" />
          </Field>
        </div>
      </FormDialog>
    </div>
  );
}

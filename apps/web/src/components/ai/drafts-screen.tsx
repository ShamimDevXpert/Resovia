"use client";
import { amountToPaisa, DRAFT_RULES, qtyToMilli } from "@resovia/core/ai";
import {
  HK_TASK_TYPES,
  MAINTENANCE_CATEGORIES,
  MAINTENANCE_PRIORITIES,
} from "@resovia/core/housekeeping";
import { formatQty } from "@resovia/core/inventory";
import {
  Button,
  EmptyState,
  Input,
  NativeSelect,
  StatusChip,
  toBanglaDigits,
  type StatusTone,
} from "@resovia/ui";
import { AlertTriangle, ArrowRight, CheckCircle2, FileText, Inbox, Pencil, X } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { taka } from "../cashbox/format";
import { FilterPills, TextArea, useSend } from "../comms/shared";
import type { Draft, DraftList, RoomOption, StockOption, SupplierOption } from "./types";

type Options = { rooms: RoomOption[]; stock: StockOption[]; suppliers: SupplierOption[] };
type P = Record<string, unknown>;

const STATUS_TONE: Record<Draft["status"], StatusTone> = {
  pending: "warning",
  approved: "success",
  rejected: "neutral",
  failed: "danger",
};

const RESULT_HREF: Record<string, (d: Draft) => string> = {
  hk_task: () => "/housekeeping/tasks",
  maintenance_ticket: () => "/housekeeping/maintenance",
  chat_message: (d) => `/guests/chat?b=${String(d.payload.bookingId ?? "")}`,
  expense: () => "/expenses/expenses",
  purchase_order: () => "/inventory/purchases",
};

const str = (v: unknown) => (typeof v === "string" ? v : "");
const paisaToInput = (v: unknown) => (typeof v === "number" ? String(v / 100) : "");
const milliToInput = (v: unknown) => (typeof v === "number" ? String(v / 1000) : "");

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

/** The fields people change before approving, per kind. Writes back a whole payload. */
function DraftForm({
  draft,
  value,
  onChange,
  opts,
}: {
  draft: Draft;
  value: P;
  onChange: (p: P) => void;
  opts: Options;
}) {
  const t = useT();
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const roomSelect = (optional: boolean) => (
    <NativeSelect value={str(value.roomId)} onChange={(e) => set("roomId", e.target.value || null)}>
      {optional && <option value="">—</option>}
      {opts.rooms.map((r) => (
        <option key={r.id} value={r.id}>
          {r.number}
        </option>
      ))}
    </NativeSelect>
  );
  const supplierSelect = (
    <NativeSelect
      value={str(value.supplierId)}
      onChange={(e) => set("supplierId", e.target.value || null)}
    >
      <option value="">{t("ai.drafts.fields.pickSupplier")}</option>
      {opts.suppliers.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </NativeSelect>
  );
  switch (draft.kind) {
    case "hk_task":
      return (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t("ai.drafts.fields.room")}>{roomSelect(false)}</Field>
          <Field label={t("ai.drafts.fields.type")}>
            <NativeSelect value={str(value.type)} onChange={(e) => set("type", e.target.value)}>
              {HK_TASK_TYPES.map((x) => (
                <option key={x} value={x}>
                  {t(`housekeeping.type.${x}` as MessageKey)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t("ai.drafts.fields.note")}>
            <Input
              value={str(value.note)}
              maxLength={500}
              onChange={(e) => set("note", e.target.value)}
            />
          </Field>
        </div>
      );
    case "maintenance_ticket":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("ai.drafts.fields.title")}>
            <Input
              value={str(value.title)}
              maxLength={120}
              onChange={(e) => set("title", e.target.value)}
            />
          </Field>
          <Field label={t("ai.drafts.fields.room")}>{roomSelect(true)}</Field>
          <Field label={t("ai.drafts.fields.category")}>
            <NativeSelect
              value={str(value.category)}
              onChange={(e) => set("category", e.target.value)}
            >
              {MAINTENANCE_CATEGORIES.map((x) => (
                <option key={x} value={x}>
                  {t(`housekeeping.maintenance.categories.${x}` as MessageKey)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t("ai.drafts.fields.priority")}>
            <NativeSelect
              value={str(value.priority)}
              onChange={(e) => set("priority", e.target.value)}
            >
              {MAINTENANCE_PRIORITIES.map((x) => (
                <option key={x} value={x}>
                  {t(`housekeeping.maintenance.priorities.${x}` as MessageKey)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div className="sm:col-span-2">
            <Field label={t("ai.drafts.fields.description")}>
              <TextArea
                value={str(value.description)}
                maxLength={2000}
                onChange={(e) => set("description", e.target.value)}
              />
            </Field>
          </div>
        </div>
      );
    case "guest_reply":
      return (
        <Field label={t("ai.drafts.fields.body")}>
          <TextArea
            value={str(value.body)}
            maxLength={1000}
            onChange={(e) => set("body", e.target.value)}
          />
        </Field>
      );
    case "expense":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label={t("ai.drafts.fields.description")}>
              <Input
                value={str(value.description)}
                maxLength={200}
                onChange={(e) => set("description", e.target.value)}
              />
            </Field>
          </div>
          <Field label={t("ai.drafts.fields.amount")}>
            <Input
              inputMode="decimal"
              defaultValue={paisaToInput(value.amountPaisa)}
              onChange={(e) => set("amountPaisa", amountToPaisa(e.target.value) ?? 0)}
            />
          </Field>
          <Field label={t("ai.drafts.fields.paidFrom")}>
            <NativeSelect
              value={str(value.paidFrom)}
              onChange={(e) => set("paidFrom", e.target.value)}
            >
              <option value="cashbox">{t("ai.drafts.fields.cashbox")}</option>
              <option value="bank">{t("ai.drafts.fields.bank")}</option>
            </NativeSelect>
          </Field>
          <Field label={t("ai.drafts.fields.date")}>
            <Input
              type="date"
              value={str(value.expenseDate)}
              onChange={(e) => set("expenseDate", e.target.value)}
            />
          </Field>
          <Field label={t("ai.drafts.fields.supplier")}>{supplierSelect}</Field>
        </div>
      );
    case "stock_in": {
      const lines = (Array.isArray(value.lines) ? value.lines : []) as P[];
      const setLine = (i: number, k: string, v: unknown) =>
        set(
          "lines",
          lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)),
        );
      return (
        <div className="flex flex-col gap-3">
          <div className="max-w-sm">
            <Field label={t("ai.drafts.fields.supplier")}>{supplierSelect}</Field>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-3 font-medium">{t("ai.drafts.fields.line")}</th>
                  <th className="py-1 pr-3 font-medium">{t("ai.drafts.fields.item")}</th>
                  <th className="py-1 pr-3 font-medium">{t("ai.drafts.fields.qty")}</th>
                  <th className="py-1 font-medium">{t("ai.drafts.fields.unitCost")}</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-t">
                    <td className="py-1.5 pr-3">{str(l.name)}</td>
                    <td className="py-1.5 pr-3">
                      <NativeSelect
                        value={str(l.itemId)}
                        onChange={(e) => setLine(i, "itemId", e.target.value || null)}
                      >
                        <option value="">{t("ai.drafts.fields.pickItem")}</option>
                        {opts.stock.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.unit})
                          </option>
                        ))}
                      </NativeSelect>
                    </td>
                    <td className="w-28 py-1.5 pr-3">
                      <Input
                        inputMode="decimal"
                        defaultValue={milliToInput(l.quantityMilli)}
                        onChange={(e) =>
                          setLine(i, "quantityMilli", qtyToMilli(e.target.value) ?? 0)
                        }
                      />
                    </td>
                    <td className="w-32 py-1.5">
                      <Input
                        inputMode="decimal"
                        defaultValue={paisaToInput(l.unitCostPaisa)}
                        onChange={(e) =>
                          setLine(i, "unitCostPaisa", amountToPaisa(e.target.value) ?? 0)
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }
  }
}

/** A read-only view of the payload in a few lines. */
function DraftDetails({ draft, opts }: { draft: Draft; opts: Options }) {
  const t = useT();
  const locale = useLocale();
  const p = draft.payload;
  const room = (id: unknown) => opts.rooms.find((r) => r.id === id)?.number ?? "—";
  const supplier = (id: unknown) => opts.suppliers.find((s) => s.id === id)?.name ?? "—";
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex gap-2">
      <dt className="w-32 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
  switch (draft.kind) {
    case "hk_task":
      return (
        <dl className="flex flex-col gap-1 text-sm">
          {row(t("ai.drafts.fields.room"), room(p.roomId))}
          {row(t("ai.drafts.fields.type"), t(`housekeeping.type.${str(p.type)}` as MessageKey))}
          {str(p.note) && row(t("ai.drafts.fields.note"), str(p.note))}
        </dl>
      );
    case "maintenance_ticket":
      return (
        <dl className="flex flex-col gap-1 text-sm">
          {row(t("ai.drafts.fields.title"), str(p.title))}
          {row(t("ai.drafts.fields.room"), p.roomId ? room(p.roomId) : str(p.location) || "—")}
          {row(
            t("ai.drafts.fields.category"),
            t(`housekeeping.maintenance.categories.${str(p.category)}` as MessageKey),
          )}
          {row(
            t("ai.drafts.fields.priority"),
            t(`housekeeping.maintenance.priorities.${str(p.priority)}` as MessageKey),
          )}
        </dl>
      );
    case "guest_reply":
      return (
        <blockquote className="rounded-xl border-l-4 border-primary/40 bg-muted/50 px-3 py-2 text-sm whitespace-pre-wrap">
          {str(p.body)}
        </blockquote>
      );
    case "expense":
      return (
        <dl className="flex flex-col gap-1 text-sm">
          {row(t("ai.drafts.fields.description"), str(p.description))}
          {row(
            t("ai.drafts.fields.amount"),
            <span className="font-semibold tabular-nums">
              {taka(Number(p.amountPaisa ?? 0), locale)}
            </span>,
          )}
          {row(
            t("ai.drafts.fields.paidFrom"),
            t(`ai.drafts.fields.${str(p.paidFrom) === "bank" ? "bank" : "cashbox"}`),
          )}
          {row(t("ai.drafts.fields.date"), str(p.expenseDate) || "—")}
          {row(t("ai.drafts.fields.supplier"), supplier(p.supplierId))}
        </dl>
      );
    case "stock_in": {
      const lines = (Array.isArray(p.lines) ? p.lines : []) as P[];
      return (
        <div className="flex flex-col gap-2 text-sm">
          {row(t("ai.drafts.fields.supplier"), supplier(p.supplierId))}
          <ul className="flex flex-col gap-1">
            {lines.map((l, i) => {
              const item = opts.stock.find((s) => s.id === l.itemId);
              return (
                <li key={i} className="flex flex-wrap items-center gap-2">
                  <span>{str(l.name)}</span>
                  <ArrowRight className="size-3 text-muted-foreground" aria-hidden />
                  {item ? (
                    <span className="font-medium">{item.name}</span>
                  ) : (
                    <StatusChip tone="warning">{t("ai.drafts.fields.pickItem")}</StatusChip>
                  )}
                  <span className="tabular-nums text-muted-foreground">
                    {formatQty(Number(l.quantityMilli ?? 0))} ×{" "}
                    {taka(Number(l.unitCostPaisa ?? 0), locale)}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      );
    }
  }
}

function DraftCard({
  draft,
  propertyId,
  opts,
}: {
  draft: Draft;
  propertyId: string;
  opts: Options;
}) {
  const t = useT();
  const locale = useLocale();
  const { send, pending } = useSend(propertyId);
  const [editing, setEditing] = React.useState(false);
  const [rejecting, setRejecting] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [value, setValue] = React.useState<P>(draft.payload);
  React.useEffect(() => setValue(draft.payload), [draft.payload]);

  const when = new Intl.DateTimeFormat(locale === "bn" ? "bn-BD" : "en-GB", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Dhaka",
  }).format(new Date(draft.createdAt));
  const open = draft.status === "pending";
  const blocked = draft.flags.length > 0;
  const path = `/ai/drafts/${draft.id}`;

  const save = async () => {
    const res = await send(
      "PATCH",
      path,
      { payload: value, version: draft.version },
      { success: t("ai.drafts.saved") },
    );
    if (res.ok) setEditing(false);
  };

  return (
    <article
      className="flex flex-col gap-3 rounded-2xl border bg-card p-4"
      data-testid="ai-draft"
      data-kind={draft.kind}
      data-status={draft.status}
    >
      <header className="flex flex-wrap items-center gap-2">
        <StatusChip tone="info" icon={<FileText className="size-3" />}>
          {t(`ai.drafts.kind.${draft.kind}`)}
        </StatusChip>
        <StatusChip tone={STATUS_TONE[draft.status]}>
          {t(`ai.drafts.status.${draft.status}`)}
        </StatusChip>
        <span className="text-xs text-muted-foreground">
          {t(`ai.drafts.source.${draft.source}`)} · {when}
        </span>
      </header>
      <h3 className="font-semibold">{draft.summary}</h3>

      {draft.flags.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" data-testid="ai-draft-flags">
          {draft.flags.map((f) => (
            <li key={f}>
              <StatusChip tone="danger" icon={<AlertTriangle className="size-3" />}>
                {t(`ai.drafts.flags.${f}` as MessageKey)}
              </StatusChip>
            </li>
          ))}
        </ul>
      )}
      {open && draft.problems.length > 0 && (
        <p className="text-sm text-warning">
          {t("ai.drafts.missing", {
            fields: [...new Set(draft.problems.map((p) => p.field.split(".").at(-1)))].join(", "),
          })}
        </p>
      )}
      {draft.extracted?.totalsMatch === false && (
        <p className="text-sm text-warning">{t("ai.drafts.totalsMismatch")}</p>
      )}
      {draft.source === "receipt" && !draft.receiptKey && (
        <p className="text-xs text-muted-foreground">{t("ai.drafts.receiptNotStored")}</p>
      )}

      {editing ? (
        <DraftForm draft={draft} value={value} onChange={setValue} opts={opts} />
      ) : (
        <DraftDetails draft={draft} opts={opts} />
      )}

      {draft.status === "approved" && draft.resultEntity && (
        <p className="flex items-center gap-2 text-sm text-success">
          <CheckCircle2 className="size-4" aria-hidden /> {t("ai.drafts.approved")}
          <Link
            href={RESULT_HREF[draft.resultEntity]?.(draft) ?? "/ai/drafts"}
            className="text-primary hover:underline"
          >
            {t("ai.drafts.openResult")}
          </Link>
        </p>
      )}

      {open && (
        <footer className="flex flex-col gap-2 border-t pt-3">
          {rejecting ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={note}
                maxLength={300}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("ai.drafts.rejectNote")}
                className="max-w-sm"
              />
              <Button
                size="sm"
                variant="destructive"
                disabled={pending}
                onClick={() =>
                  void send(
                    "POST",
                    `${path}/reject`,
                    { note: note || null, version: draft.version },
                    { success: t("ai.drafts.rejected") },
                  )
                }
              >
                {t("ai.drafts.reject")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>
                {t("ai.drafts.cancel")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {editing ? (
                <>
                  <Button size="sm" disabled={pending} onClick={() => void save()}>
                    {t("ai.drafts.save")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setValue(draft.payload);
                      setEditing(false);
                    }}
                  >
                    {t("ai.drafts.cancel")}
                  </Button>
                </>
              ) : (
                <>
                  {draft.canApprove && (
                    <Button
                      size="sm"
                      disabled={pending || blocked}
                      onClick={() =>
                        void send(
                          "POST",
                          `${path}/approve`,
                          { version: draft.version },
                          { success: t("ai.drafts.approved") },
                        )
                      }
                    >
                      <CheckCircle2 className="size-4" aria-hidden /> {t("ai.drafts.approve")}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                    <Pencil className="size-4" aria-hidden /> {t("ai.drafts.edit")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRejecting(true)}>
                    <X className="size-4" aria-hidden /> {t("ai.drafts.reject")}
                  </Button>
                </>
              )}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {!draft.canApprove
              ? t("ai.drafts.cantApprove", { permission: DRAFT_RULES[draft.kind].permission })
              : blocked
                ? t("ai.drafts.fixFirst")
                : t("ai.drafts.nothingChanges")}
          </p>
        </footer>
      )}
    </article>
  );
}

export function DraftsScreen({
  propertyId,
  list,
  filter,
  opts,
}: {
  propertyId: string;
  list: DraftList;
  filter: "pending" | "decided" | "all";
  opts: Options;
}) {
  const t = useT();
  const locale = useLocale();
  const n = locale === "bn" ? toBanglaDigits(String(list.pendingCount)) : String(list.pendingCount);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterPills
          active={filter}
          hrefFor={(f) => `/ai/drafts?status=${f}`}
          options={(["pending", "decided", "all"] as const).map((f) => ({
            value: f,
            label: t(`ai.drafts.${f}`),
          }))}
        />
        <span className="text-sm text-muted-foreground" data-testid="ai-pending-count">
          {t("ai.drafts.pendingCount", { n })}
        </span>
      </div>
      {list.drafts.length === 0 ? (
        <EmptyState icon={<Inbox />} title={t("ai.drafts.empty")} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {list.drafts.map((d) => (
            <DraftCard key={d.id} draft={d} propertyId={propertyId} opts={opts} />
          ))}
        </div>
      )}
    </div>
  );
}

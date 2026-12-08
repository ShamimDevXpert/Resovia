"use client";
import { formatTaka } from "@resovia/core/money";
import {
  Banner,
  Button,
  Card,
  DataTable,
  EmptyState,
  Input,
  NativeSelect,
  StatusChip,
  type ColumnDef,
} from "@resovia/ui";
import { CalendarRangeIcon, PencilIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useLocale, useT } from "@/i18n/client";
import { apiSend } from "./client-api";
import { all, checked, CheckboxPill, Field, FormDialog, int, takaInput, text } from "./form";
import { formatDate, type RatePlan, type RoomType } from "./types";

export function RulesScreen({
  propertyId,
  plans,
  roomTypes,
  canWrite,
}: {
  propertyId: string;
  plans: RatePlan[];
  roomTypes: RoomType[];
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const bangla = locale === "bn";
  const router = useRouter();
  const [editing, setEditing] = React.useState<RatePlan | "new" | null>(null);
  const typeName = React.useMemo(
    () => new Map(roomTypes.map((rt) => [rt.id, rt.name])),
    [roomTypes],
  );
  const weekday = React.useCallback(
    (d: number) =>
      new Intl.DateTimeFormat(bangla ? "bn-BD" : "en-GB", {
        weekday: "short",
        timeZone: "UTC",
      }).format(new Date(Date.UTC(2027, 0, 3 + d))),
    [bangla],
  );

  const describeChange = React.useCallback(
    (p: RatePlan) => {
      if (p.adjustmentMode === "fixed") return formatTaka(p.adjustmentValue, { bangla });
      if (p.adjustmentMode === "amount")
        return `${p.adjustmentValue >= 0 ? "+" : "−"}${formatTaka(Math.abs(p.adjustmentValue), { bangla })}`;
      return `${p.adjustmentValue >= 0 ? "+" : "−"}${Math.abs(p.adjustmentValue) / 100}%`;
    },
    [bangla],
  );

  const columns = React.useMemo<ColumnDef<RatePlan, unknown>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("rates.ruleName"),
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <StatusChip tone={row.original.kind === "seasonal" ? "accent" : "info"}>
              {t(`rates.${row.original.kind}`)}
            </StatusChip>
            <span className="font-medium">{row.original.name}</span>
          </div>
        ),
      },
      {
        id: "roomType",
        header: t("rates.appliesTo"),
        accessorFn: (p) =>
          p.roomTypeId ? (typeName.get(p.roomTypeId) ?? "") : t("rates.allTypes"),
      },
      {
        id: "when",
        header: t("rates.days"),
        enableSorting: false,
        cell: ({ row }) => {
          const p = row.original;
          const dates =
            p.startDate &&
            `${formatDate(p.startDate, locale)} – ${p.endDate ? formatDate(p.endDate, locale) : t("forms.openEnded")}`;
          const days =
            p.kind === "weekend"
              ? p.daysOfWeek.length
                ? p.daysOfWeek.map(weekday).join(", ")
                : t("rates.propertyWeekend")
              : null;
          return <span className="text-sm">{[days, dates].filter(Boolean).join(" · ")}</span>;
        },
      },
      {
        id: "change",
        header: t("rates.adjustment"),
        cell: ({ row }) => (
          <span className="tabular font-medium">{describeChange(row.original)}</span>
        ),
      },
      { accessorKey: "priority", header: t("rates.priority") },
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
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("forms.edit")}
                  onClick={() => setEditing(row.original)}
                >
                  <PencilIcon />
                </Button>
              ),
            } satisfies ColumnDef<RatePlan, unknown>,
          ]
        : []),
    ],
    [t, locale, typeName, weekday, describeChange, canWrite],
  );

  const current = editing === "new" ? null : editing;
  const [kind, setKind] = React.useState<RatePlan["kind"]>("seasonal");
  const [mode, setMode] = React.useState<RatePlan["adjustmentMode"]>("percent");
  React.useEffect(() => {
    if (editing) {
      setKind(current?.kind ?? "seasonal");
      setMode(current?.adjustmentMode ?? "percent");
    }
  }, [editing, current]);

  const save = async (form: FormData): Promise<string | null> => {
    const raw = Number(String(form.get("value") ?? "0").replace(/[,৳%\s]/g, ""));
    const body = {
      kind,
      name: text(form, "name"),
      roomTypeId: text(form, "roomTypeId"),
      startDate: text(form, "startDate"),
      endDate: text(form, "endDate"),
      daysOfWeek: kind === "weekend" ? all(form, "days").map(Number) : [],
      adjustmentMode: mode,
      adjustmentValue: Math.round(raw * 100),
      priority: int(form, "priority") ?? 0,
      isActive: checked(form, "isActive"),
    };
    const base = `/properties/${propertyId}/rate-plans`;
    const res = current
      ? await apiSend("PATCH", `${base}/${current.id}`, body)
      : await apiSend("POST", base, body);
    if (!res.ok) return res.message;
    router.refresh();
    return null;
  };

  const remove = async () => {
    if (!current || !window.confirm(t("forms.confirmDelete"))) return;
    const res = await apiSend("DELETE", `/properties/${propertyId}/rate-plans/${current.id}`);
    if (!res.ok) return window.alert(res.message);
    setEditing(null);
    router.refresh();
  };

  const valueDefault = current
    ? current.adjustmentMode === "percent"
      ? String(current.adjustmentValue / 100)
      : current.adjustmentMode === "fixed"
        ? takaInput(current.adjustmentValue)
        : String(current.adjustmentValue / 100)
    : "";

  return (
    <div className="flex flex-col gap-4">
      <Banner tone="info">{t("rates.order")}</Banner>
      {canWrite && (
        <div className="flex justify-end">
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> {t("rates.addRule")}
          </Button>
        </div>
      )}
      <Card className="p-4">
        <DataTable
          columns={columns}
          data={plans}
          getRowId={(p) => p.id}
          empty={
            <EmptyState
              icon={<CalendarRangeIcon />}
              title={t("rates.noRules")}
              description={t("rates.noRulesHint")}
            />
          }
        />
      </Card>

      <FormDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={current ? t("rates.editRule") : t("rates.addRule")}
        onSubmit={save}
        extraAction={
          current && (
            <Button type="button" variant="ghost" className="mr-auto text-danger" onClick={remove}>
              {t("forms.delete")}
            </Button>
          )
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("rates.kind")}>
            <NativeSelect
              value={kind}
              onChange={(e) => setKind(e.target.value as RatePlan["kind"])}
            >
              <option value="seasonal">{t("rates.seasonal")}</option>
              <option value="weekend">{t("rates.weekend")}</option>
            </NativeSelect>
          </Field>
          <Field label={t("rates.appliesTo")}>
            <NativeSelect name="roomTypeId" defaultValue={current?.roomTypeId ?? ""}>
              <option value="">{t("rates.allTypes")}</option>
              {roomTypes.map((rt) => (
                <option key={rt.id} value={rt.id}>
                  {rt.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <Field label={t("rates.ruleName")}>
          <Input name="name" required minLength={2} defaultValue={current?.name} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("forms.from")}>
            <Input
              name="startDate"
              type="date"
              required={kind === "seasonal"}
              defaultValue={current?.startDate ?? ""}
            />
          </Field>
          <Field label={t("forms.until")} hint={t("rooms.endHint")}>
            <Input name="endDate" type="date" defaultValue={current?.endDate ?? ""} />
          </Field>
        </div>
        {kind === "weekend" && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{t("rates.days")}</legend>
            <div className="flex flex-wrap gap-2">
              {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                <CheckboxPill
                  key={d}
                  name="days"
                  value={String(d)}
                  defaultChecked={current?.daysOfWeek.includes(d)}
                >
                  {weekday(d)}
                </CheckboxPill>
              ))}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t("rates.propertyWeekend")}</p>
          </fieldset>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("rates.adjustment")}>
            <NativeSelect
              value={mode}
              onChange={(e) => setMode(e.target.value as RatePlan["adjustmentMode"])}
            >
              {(["percent", "amount", "fixed"] as const).map((m) => (
                <option key={m} value={m}>
                  {t(`rates.modes.${m}`)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t("rates.value")}>
            <Input
              name="value"
              inputMode="decimal"
              required
              defaultValue={valueDefault}
              placeholder={mode === "percent" ? "15" : "1000"}
            />
          </Field>
        </div>
        <Field label={t("rates.priority")} hint={t("rates.priorityHint")}>
          <Input
            name="priority"
            type="number"
            min={0}
            max={1000}
            defaultValue={current?.priority ?? 0}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="isActive" defaultChecked={current?.isActive ?? true} />
          {t("forms.active")}
        </label>
      </FormDialog>
    </div>
  );
}

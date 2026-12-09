"use client";
import { Button, EmptyState, Input, StatusChip } from "@resovia/ui";
import {
  LayoutGridIcon,
  PencilIcon,
  PlusIcon,
  PrinterIcon,
  RefreshCwIcon,
  Trash2Icon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import { checked, Field, FormDialog, int, text } from "../rooms-rates/form";
import { rbError } from "./shared";
import type { TableRow } from "./types";

export type TableWithQr = TableRow & { url: string; svg: string };

type Props = {
  propertyId: string;
  outletId: string;
  outletName: string;
  tables: TableWithQr[];
  qrOrdering: boolean;
  canManage: boolean;
};

export function TablesScreen({
  propertyId,
  outletId,
  outletName,
  tables,
  qrOrdering,
  canManage,
}: Props) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const [dialog, setDialog] = React.useState<TableRow | "new" | null>(null);
  const base = `/properties/${propertyId}/restaurant`;

  const rotate = async (x: TableRow) => {
    if (!window.confirm(t("restaurant.tables.rotateConfirm", { table: x.name }))) return;
    const res = await apiSend("POST", `${base}/tables/${x.id}/rotate-qr`, {});
    if (!res.ok) return toast({ tone: "danger", text: rbError(t, res) });
    toast({ tone: "success", text: t("restaurant.tables.rotated", { table: x.name }) });
    router.refresh();
  };

  const printCard = (x: TableWithQr) => {
    const w = window.open("", "_blank", "width=480,height=640");
    if (!w) return;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    w.document.write(
      `<!doctype html><title>${esc(x.name)}</title><body style="font-family:system-ui;text-align:center;padding:32px">` +
        `<h1 style="margin:0">${esc(outletName)}</h1><h2 style="margin:8px 0 16px">${esc(x.name)}</h2>` +
        `<div style="width:280px;margin:auto">${x.svg}</div>` +
        `<p>${esc(t("restaurant.tables.scanToOrder"))}</p><script>window.print()</script></body>`,
    );
    w.document.close();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {qrOrdering ? t("restaurant.tables.qrOn") : t("restaurant.tables.qrOff")}
        </p>
        {canManage && (
          <Button onClick={() => setDialog("new")}>
            <PlusIcon /> {t("restaurant.tables.add")}
          </Button>
        )}
      </div>
      {tables.length === 0 && (
        <EmptyState icon={<LayoutGridIcon />} title={t("restaurant.tables.empty")} />
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {tables.map((x) => (
          <article
            key={x.id}
            className="flex flex-col gap-3 rounded-2xl border bg-card p-4"
            data-testid={`qr-${x.name}`}
          >
            <header className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold">{x.name}</h2>
                <p className="text-xs text-muted-foreground">
                  {t("restaurant.pos.seats", { n: x.seats })}
                  {x.area ? ` · ${x.area}` : ""}
                </p>
              </div>
              {x.status === "closed" && (
                <StatusChip tone="neutral">{t("restaurant.tables.closed")}</StatusChip>
              )}
            </header>
            <div
              className="mx-auto w-40 rounded-lg bg-white p-2"
              role="img"
              aria-label={t("restaurant.tables.qrFor", { table: x.name })}
              dangerouslySetInnerHTML={{ __html: x.svg }}
            />
            <a
              href={x.url}
              target="_blank"
              rel="noreferrer"
              className="truncate text-center text-xs text-primary hover:underline"
            >
              {t("restaurant.tables.openMenu")}
            </a>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => printCard(x)}>
                <PrinterIcon /> {t("restaurant.tables.print")}
              </Button>
              {canManage && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => rotate(x)}>
                    <RefreshCwIcon /> {t("restaurant.tables.rotate")}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("restaurant.tables.edit", { table: x.name })}
                    onClick={() => setDialog(x)}
                  >
                    <PencilIcon />
                  </Button>
                </>
              )}
            </div>
          </article>
        ))}
      </div>

      <FormDialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        title={dialog === "new" ? t("restaurant.tables.add") : t("restaurant.tables.editTitle")}
        extraAction={
          dialog && dialog !== "new" ? (
            <Button
              type="button"
              variant="ghost"
              className="text-danger"
              onClick={async () => {
                const res = await apiSend("DELETE", `${base}/tables/${dialog.id}`);
                if (!res.ok) return toast({ tone: "danger", text: rbError(t, res) });
                setDialog(null);
                router.refresh();
              }}
            >
              <Trash2Icon /> {t("restaurant.menu.delete")}
            </Button>
          ) : undefined
        }
        onSubmit={async (f) => {
          const body = {
            name: text(f, "name"),
            seats: int(f, "seats"),
            area: text(f, "area"),
            ...(dialog !== "new" && dialog
              ? {
                  status: checked(f, "closed") ? "closed" : "active",
                  expectedVersion: dialog.version,
                }
              : {}),
          };
          const res =
            dialog === "new"
              ? await apiSend("POST", `${base}/outlets/${outletId}/tables`, body)
              : await apiSend("PATCH", `${base}/tables/${(dialog as TableRow).id}`, body);
          if (!res.ok) return rbError(t, res);
          router.refresh();
          return null;
        }}
      >
        {dialog !== null && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("restaurant.tables.name")}>
                <Input
                  name="name"
                  required
                  maxLength={20}
                  defaultValue={dialog === "new" ? "" : dialog.name}
                />
              </Field>
              <Field label={t("restaurant.tables.seats")}>
                <Input
                  name="seats"
                  type="number"
                  min={1}
                  max={50}
                  required
                  defaultValue={dialog === "new" ? 4 : dialog.seats}
                />
              </Field>
            </div>
            <Field label={t("restaurant.tables.area")}>
              <Input
                name="area"
                maxLength={40}
                defaultValue={dialog === "new" ? "" : (dialog.area ?? "")}
              />
            </Field>
            {dialog !== "new" && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="closed" defaultChecked={dialog.status === "closed"} />
                {t("restaurant.tables.closeTable")}
              </label>
            )}
          </>
        )}
      </FormDialog>
    </div>
  );
}

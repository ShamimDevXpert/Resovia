"use client";
import { STATIONS, STATION_LABELS } from "@resovia/core/restaurant";
import { Button, cn, EmptyState, Input, NativeSelect, StatusChip } from "@resovia/ui";
import { PencilIcon, PlusIcon, Trash2Icon, UtensilsCrossedIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import { checked, Field, FormDialog, int, taka, takaInput, text } from "../rooms-rates/form";
import { dish, money, rbError, useL } from "./shared";
import type { MenuCategory, MenuItem } from "./types";

type Props = { propertyId: string; outletId: string; menu: MenuCategory[]; canManage: boolean };

export function MenuScreen({ propertyId, outletId, menu, canManage }: Props) {
  const t = useT();
  const l = useL();
  const router = useRouter();
  const toast = useToast();
  const [catDialog, setCatDialog] = React.useState<MenuCategory | "new" | null>(null);
  const [itemDialog, setItemDialog] = React.useState<{
    item: MenuItem | null;
    categoryId: string;
  } | null>(null);
  const base = `/properties/${propertyId}/restaurant`;

  const toggleAvailable = async (item: MenuItem) => {
    const res = await apiSend("PATCH", `${base}/menu-items/${item.id}`, {
      isAvailable: !item.isAvailable,
      expectedVersion: item.version,
    });
    if (!res.ok) toast({ tone: "danger", text: rbError(t, res) });
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-6">
      {canManage && (
        <div className="flex justify-end">
          <Button onClick={() => setCatDialog("new")}>
            <PlusIcon /> {t("restaurant.menu.addCategory")}
          </Button>
        </div>
      )}
      {menu.length === 0 && (
        <EmptyState icon={<UtensilsCrossedIcon />} title={t("restaurant.menu.empty")} />
      )}
      {menu.map((c) => (
        <section key={c.id} className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="font-semibold">{dish(c, l)}</h2>
              {c.nameBn && l === "en" && (
                <span className="text-sm text-muted-foreground">{c.nameBn}</span>
              )}
              {!c.isActive && <StatusChip tone="neutral">{t("restaurant.menu.hidden")}</StatusChip>}
            </div>
            {canManage && (
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setCatDialog(c)}>
                  <PencilIcon /> {t("restaurant.menu.edit")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setItemDialog({ item: null, categoryId: c.id })}
                >
                  <PlusIcon /> {t("restaurant.menu.addItem")}
                </Button>
              </div>
            )}
          </header>
          {c.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("restaurant.menu.noItems")}</p>
          ) : (
            <ul className="divide-y">
              {c.items.map((i) => (
                <li
                  key={i.id}
                  className={cn(
                    "flex items-center gap-3 py-2 text-sm",
                    !i.isActive && "opacity-60",
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {dish(i, l)}
                      {i.nameBn && l === "en" && (
                        <span className="ml-2 font-normal text-muted-foreground">{i.nameBn}</span>
                      )}
                    </p>
                    {(i.description || i.modifiers.length > 0) && (
                      <p className="text-xs text-muted-foreground">
                        {[
                          i.description,
                          i.modifiers.length
                            ? t("restaurant.menu.addOnsN", { n: i.modifiers.length })
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {STATION_LABELS[i.station][l]}
                  </span>
                  {!i.isActive && (
                    <StatusChip tone="neutral">{t("restaurant.menu.archived")}</StatusChip>
                  )}
                  <button
                    type="button"
                    disabled={!canManage}
                    onClick={() => toggleAvailable(i)}
                    className="disabled:cursor-default"
                    aria-label={t("restaurant.menu.toggleAvailable", { item: i.name })}
                  >
                    <StatusChip tone={i.isAvailable ? "success" : "danger"}>
                      {i.isAvailable
                        ? t("restaurant.menu.available")
                        : t("restaurant.menu.soldOut")}
                    </StatusChip>
                  </button>
                  <span className="w-20 text-right font-medium tabular-nums">
                    {money(i.pricePaisa, l)}
                  </span>
                  {canManage && (
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("restaurant.menu.editItem", { item: i.name })}
                      onClick={() => setItemDialog({ item: i, categoryId: c.id })}
                    >
                      <PencilIcon />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}

      <FormDialog
        open={catDialog !== null}
        onOpenChange={(o) => !o && setCatDialog(null)}
        title={
          catDialog === "new" ? t("restaurant.menu.addCategory") : t("restaurant.menu.editCategory")
        }
        extraAction={
          catDialog && catDialog !== "new" ? (
            <Button
              type="button"
              variant="ghost"
              className="text-danger"
              onClick={async () => {
                const res = await apiSend("DELETE", `${base}/categories/${catDialog.id}`);
                if (!res.ok) return toast({ tone: "danger", text: rbError(t, res) });
                setCatDialog(null);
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
            nameBn: text(f, "nameBn"),
            sort: int(f, "sort") ?? undefined,
            ...(catDialog !== "new" ? { isActive: checked(f, "isActive") } : {}),
          };
          const res =
            catDialog === "new"
              ? await apiSend("POST", `${base}/outlets/${outletId}/categories`, body)
              : await apiSend(
                  "PATCH",
                  `${base}/categories/${(catDialog as MenuCategory).id}`,
                  body,
                );
          if (!res.ok) return rbError(t, res);
          router.refresh();
          return null;
        }}
      >
        {catDialog !== null && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("restaurant.menu.name")}>
                <Input
                  name="name"
                  required
                  maxLength={60}
                  defaultValue={catDialog === "new" ? "" : catDialog.name}
                />
              </Field>
              <Field label={t("restaurant.menu.nameBn")}>
                <Input
                  name="nameBn"
                  maxLength={60}
                  defaultValue={catDialog === "new" ? "" : (catDialog.nameBn ?? "")}
                />
              </Field>
            </div>
            <Field label={t("restaurant.menu.sort")}>
              <Input
                name="sort"
                type="number"
                min={0}
                defaultValue={catDialog === "new" ? "" : catDialog.sort}
              />
            </Field>
            {catDialog !== "new" && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="isActive" defaultChecked={catDialog.isActive} />
                {t("restaurant.menu.showCategory")}
              </label>
            )}
          </>
        )}
      </FormDialog>

      {itemDialog && (
        <ItemDialog
          key={itemDialog.item?.id ?? `new-${itemDialog.categoryId}`}
          propertyId={propertyId}
          menu={menu}
          item={itemDialog.item}
          categoryId={itemDialog.categoryId}
          onClose={() => setItemDialog(null)}
        />
      )}
    </div>
  );
}

type ModRow = { key: number; name: string; nameBn: string; price: string };

function ItemDialog({
  propertyId,
  menu,
  item,
  categoryId,
  onClose,
}: {
  propertyId: string;
  menu: MenuCategory[];
  item: MenuItem | null;
  categoryId: string;
  onClose: () => void;
}) {
  const t = useT();
  const l = useL();
  const router = useRouter();
  const [mods, setMods] = React.useState<ModRow[]>(
    (item?.modifiers ?? []).map((m, i) => ({
      key: i,
      name: m.name,
      nameBn: m.nameBn ?? "",
      price: takaInput(m.priceDeltaPaisa),
    })),
  );
  return (
    <FormDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={item ? t("restaurant.menu.editItemTitle") : t("restaurant.menu.addItem")}
      onSubmit={async (f) => {
        const modifiers = mods
          .filter((m) => m.name.trim())
          .map((m) => ({
            name: m.name.trim(),
            nameBn: m.nameBn.trim() || null,
            priceDeltaPaisa: Math.round(Number(m.price || "0") * 100),
          }));
        if (modifiers.some((m) => !Number.isFinite(m.priceDeltaPaisa)))
          return t("restaurant.menu.badPrice");
        const body = {
          categoryId: text(f, "categoryId"),
          name: text(f, "name"),
          nameBn: text(f, "nameBn"),
          description: text(f, "description"),
          pricePaisa: taka(f, "price"),
          station: text(f, "station"),
          isAvailable: checked(f, "isAvailable"),
          isActive: checked(f, "isActive"),
          modifiers,
          ...(item ? { expectedVersion: item.version } : {}),
        };
        const res = item
          ? await apiSend(
              "PATCH",
              `/properties/${propertyId}/restaurant/menu-items/${item.id}`,
              body,
            )
          : await apiSend("POST", `/properties/${propertyId}/restaurant/menu-items`, body);
        if (!res.ok) return rbError(t, res);
        router.refresh();
        return null;
      }}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label={t("restaurant.menu.name")}>
          <Input name="name" required maxLength={80} defaultValue={item?.name} />
        </Field>
        <Field label={t("restaurant.menu.nameBn")}>
          <Input name="nameBn" maxLength={80} defaultValue={item?.nameBn ?? ""} />
        </Field>
        <Field label={t("restaurant.menu.category")}>
          <NativeSelect name="categoryId" defaultValue={item?.categoryId ?? categoryId}>
            {menu.map((c) => (
              <option key={c.id} value={c.id}>
                {dish(c, l)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t("restaurant.menu.price")}>
          <Input
            name="price"
            inputMode="decimal"
            required
            defaultValue={takaInput(item?.pricePaisa)}
          />
        </Field>
        <Field label={t("restaurant.menu.station")}>
          <NativeSelect name="station" defaultValue={item?.station ?? "kitchen"}>
            {STATIONS.map((s) => (
              <option key={s} value={s}>
                {STATION_LABELS[s][l]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <Field label={t("restaurant.menu.description")}>
        <Input name="description" maxLength={300} defaultValue={item?.description ?? ""} />
      </Field>
      <div className="flex gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" name="isAvailable" defaultChecked={item?.isAvailable ?? true} />
          {t("restaurant.menu.available")}
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="isActive" defaultChecked={item?.isActive ?? true} />
          {t("restaurant.menu.onMenu")}
        </label>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">{t("restaurant.pos.addOns")}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() =>
              setMods((m) => [...m, { key: Date.now(), name: "", nameBn: "", price: "" }])
            }
          >
            <PlusIcon /> {t("restaurant.menu.addAddOn")}
          </Button>
        </div>
        {mods.map((m) => (
          <div key={m.key} className="grid grid-cols-[1fr_1fr_6rem_auto] gap-2">
            {(["name", "nameBn", "price"] as const).map((k) => (
              <Input
                key={k}
                aria-label={t(`restaurant.menu.${k === "price" ? "priceDelta" : k}`)}
                placeholder={t(`restaurant.menu.${k === "price" ? "priceDelta" : k}`)}
                value={m[k]}
                inputMode={k === "price" ? "decimal" : undefined}
                onChange={(e) =>
                  setMods((all) =>
                    all.map((x) => (x.key === m.key ? { ...x, [k]: e.target.value } : x)),
                  )
                }
              />
            ))}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t("restaurant.menu.delete")}
              onClick={() => setMods((all) => all.filter((x) => x.key !== m.key))}
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
      </div>
    </FormDialog>
  );
}

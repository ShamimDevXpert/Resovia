"use client";
import { lineTotal, orderTotals, orderTypesFor, type OrderType } from "@resovia/core/restaurant";
import { Button, cn, Input, NativeSelect, StatusChip } from "@resovia/ui";
import {
  BedDoubleIcon,
  ClockIcon,
  LayoutGridIcon,
  MinusIcon,
  PlusIcon,
  SearchIcon,
  ShoppingBagIcon,
  Trash2Icon,
  UtensilsCrossedIcon,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@resovia/ui/primitives/dialog";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import { Field } from "../rooms-rates/form";
import { OrderDetail, TotalsRows, type OrderAbilities } from "./order-detail";
import {
  dish,
  LiveDot,
  money,
  placeOf,
  rbError,
  TABLE_TONE,
  tableLabel,
  TYPE_ICON,
  typeLabel,
  useL,
  useRestaurantLive,
} from "./shared";
import type { MenuItem, MenuModifier, Order, PosBoard } from "./types";

type CartLine = {
  key: string;
  item: MenuItem;
  modifiers: MenuModifier[];
  quantity: number;
  note: string;
};

type Selection =
  | { kind: "new"; type: OrderType; tableId: string; roomId: string }
  | { kind: "order"; orderId: string }
  | null;

type Props = {
  propertyId: string;
  board: PosBoard;
  abilities: OrderAbilities;
};

export function PosScreen({ propertyId, board, abilities }: Props) {
  const t = useT();
  const l = useL();
  const router = useRouter();
  const toast = useToast();
  const connected = useRestaurantLive(propertyId);
  const [mode, setMode] = React.useState<"tables" | "menu">("tables");
  const [selection, setSelection] = React.useState<Selection>(null);
  const [cart, setCart] = React.useState<CartLine[]>([]);
  const [guest, setGuest] = React.useState("");
  const [note, setNote] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [picking, setPicking] = React.useState<MenuItem | null>(null);

  const order: Order | null =
    selection?.kind === "order"
      ? (board.orders.find((o) => o.id === selection.orderId) ?? null)
      : null;
  // The order left the live list (paid or voided, here or elsewhere): drop the selection.
  // A just-created order is not on the board until the refresh lands, so only
  // drop one that was on it before.
  const shown = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (order) shown.current = order.id;
    else if (selection?.kind === "order" && shown.current === selection.orderId) setSelection(null);
  }, [selection, order]);

  const types = orderTypesFor(board.hasRooms);
  const freeTables = board.tables.filter((x) => x.state === "free");
  const openOthers = board.orders.filter((o) => o.type !== "dine_in");

  const startNew = (type: OrderType, tableId = "") => {
    setSelection({ kind: "new", type, tableId, roomId: "" });
    setGuest("");
    setNote("");
  };

  const addToCart = (item: MenuItem, modifiers: MenuModifier[] = []) => {
    if (!selection) startNew("dine_in");
    const key = `${item.id}:${modifiers
      .map((m) => m.id)
      .sort()
      .join(",")}`;
    setCart((c) => {
      const found = c.find((x) => x.key === key);
      if (found)
        return c.map((x) => (x.key === key ? { ...x, quantity: Math.min(99, x.quantity + 1) } : x));
      return [...c, { key, item, modifiers, quantity: 1, note: "" }];
    });
  };

  const cartLines = cart.map((x) =>
    lineTotal(
      x.item.pricePaisa,
      x.quantity,
      x.modifiers.map((m) => ({ priceDelta: m.priceDeltaPaisa })),
    ),
  );
  const preview = orderTotals(cartLines, 0, board.outlet.rates);

  const itemsBody = () =>
    cart.map((x) => ({
      menuItemId: x.item.id,
      quantity: x.quantity,
      modifierIds: x.modifiers.map((m) => m.id),
      note: x.note.trim() || null,
    }));

  const send = async () => {
    if (!selection || cart.length === 0) return;
    setSending(true);
    const base = `/properties/${propertyId}/restaurant`;
    if (selection.kind === "order") {
      const res = await apiSend("POST", `${base}/orders/${selection.orderId}/items`, {
        items: itemsBody(),
      });
      setSending(false);
      if (!res.ok) return toast({ tone: "danger", text: rbError(t, res) });
      toast({ tone: "success", text: t("restaurant.pos.sent") });
      setCart([]);
      router.refresh();
      return;
    }
    const stay = board.inHouse.find((x) => x.roomId === selection.roomId);
    const res = await apiSend<{ id: string; code: string }>(
      "POST",
      `${base}/outlets/${board.outlet.id}/orders`,
      {
        type: selection.type,
        tableId: selection.type === "dine_in" ? selection.tableId || null : null,
        roomId: selection.type === "room_service" ? selection.roomId || null : null,
        bookingId: selection.type === "room_service" ? (stay?.bookingId ?? null) : null,
        guestName: guest.trim() || stay?.guestName || null,
        note: note.trim() || null,
        items: itemsBody(),
      },
    );
    setSending(false);
    if (!res.ok) return toast({ tone: "danger", text: rbError(t, res) });
    toast({ tone: "success", text: t("restaurant.pos.created", { code: res.data.code }) });
    setCart([]);
    setSelection({ kind: "order", orderId: res.data.id });
    router.refresh();
  };

  const missingPlace =
    selection?.kind === "new" &&
    ((selection.type === "dine_in" && !selection.tableId) ||
      (selection.type === "room_service" && !selection.roomId));

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
      <div className="flex flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-muted p-1" role="tablist">
            {(
              [
                ["tables", LayoutGridIcon, t("restaurant.pos.tables")],
                ["menu", UtensilsCrossedIcon, t("restaurant.pos.menu")],
              ] as const
            ).map(([m, Icon, label]) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-medium",
                  mode === m ? "bg-card shadow-sm" : "text-muted-foreground",
                )}
              >
                <Icon className="size-4" /> {label}
              </button>
            ))}
          </div>
          <LiveDot connected={connected} t={t} />
        </div>

        {mode === "tables" ? (
          <>
            <div
              className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3"
              data-testid="table-grid"
            >
              {board.tables.map((x) => {
                const busy = x.order !== null;
                const selected =
                  (selection?.kind === "order" && x.order?.id === selection.orderId) ||
                  (selection?.kind === "new" && selection.tableId === x.id);
                return (
                  <button
                    key={x.id}
                    type="button"
                    disabled={x.state === "closed"}
                    data-testid={`table-${x.name}`}
                    onClick={() =>
                      x.order
                        ? setSelection({ kind: "order", orderId: x.order.id })
                        : startNew("dine_in", x.id)
                    }
                    className={cn(
                      "flex min-h-28 flex-col justify-between rounded-2xl border bg-card p-3 text-left transition-colors",
                      busy && "border-primary/30 bg-primary/5",
                      x.state === "needs_approval" && "border-warning/50 bg-warning/5",
                      x.state === "closed" && "opacity-60",
                      selected && "ring-2 ring-primary",
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-lg font-semibold">{x.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {t("restaurant.pos.seats", { n: x.seats })}
                      </span>
                    </div>
                    {x.order ? (
                      <div className="flex flex-col gap-1">
                        <span className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground">
                          {x.order.code} · <ClockIcon className="size-3 shrink-0" />
                          {t("restaurant.pos.minutes", { n: x.order.minutesOpen })}
                        </span>
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-semibold tabular-nums">
                            {x.state === "needs_approval" && x.order.totalPaisa === 0
                              ? t("restaurant.pos.waitingItems", {
                                  n:
                                    board.orders.find((o) => o.id === x.order?.id)?.pendingCount ??
                                    0,
                                })
                              : money(x.order.totalPaisa, l)}
                          </span>
                          <StatusChip tone={TABLE_TONE[x.state]}>
                            {tableLabel(x.state, l)}
                          </StatusChip>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col">
                        <span
                          className={cn(
                            "text-sm font-medium",
                            x.state === "free" ? "text-success" : "text-muted-foreground",
                          )}
                        >
                          {tableLabel(x.state, l)}
                        </span>
                        {x.area && <span className="text-xs text-muted-foreground">{x.area}</span>}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
            {abilities.canWrite && (
              <div className="flex flex-wrap gap-2">
                {types.includes("room_service") && (
                  <Button variant="outline" onClick={() => startNew("room_service")}>
                    <BedDoubleIcon /> {t("restaurant.pos.newRoomService")}
                  </Button>
                )}
                <Button variant="outline" onClick={() => startNew("takeaway")}>
                  <ShoppingBagIcon /> {t("restaurant.pos.newTakeaway")}
                </Button>
              </div>
            )}
            {openOthers.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-medium text-muted-foreground">
                  {types.includes("room_service")
                    ? t("restaurant.pos.openOthers")
                    : t("restaurant.pos.openTakeaway")}
                </h3>
                <div className="flex flex-wrap gap-2">
                  {openOthers.map((o) => {
                    const Icon = TYPE_ICON[o.type];
                    return (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setSelection({ kind: "order", orderId: o.id })}
                        className={cn(
                          "inline-flex items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm",
                          selection?.kind === "order" &&
                            selection.orderId === o.id &&
                            "ring-2 ring-primary",
                        )}
                      >
                        <Icon className="size-4" />
                        <span className="font-medium">{placeOf(o, t, l)}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {money(o.totalPaisa, l)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
          <MenuPicker
            board={board}
            onPick={(item) => (item.modifiers.length ? setPicking(item) : addToCart(item))}
          />
        )}
      </div>

      <aside
        className="flex flex-col gap-4 rounded-2xl border bg-card p-4 lg:sticky lg:top-4"
        data-testid="order-panel"
      >
        <div>
          <h2 className="text-lg font-semibold">
            {order ? `${placeOf(order, t, l)} · ${order.code}` : t("restaurant.pos.newOrder")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("restaurant.pos.panelSubtitle", { outlet: board.outlet.name })}
          </p>
        </div>

        {order ? (
          <OrderDetail
            propertyId={propertyId}
            order={order}
            abilities={abilities}
            onDone={(what) => {
              if (what !== "changed") setSelection(null);
            }}
          />
        ) : (
          <>
            <div className={cn("grid gap-2", types.length === 3 ? "grid-cols-3" : "grid-cols-2")}>
              {types.map((ty) => {
                const Icon = TYPE_ICON[ty];
                const active = selection?.kind === "new" ? selection.type === ty : ty === "dine_in";
                return (
                  <button
                    key={ty}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setSelection((s) => ({
                        kind: "new",
                        type: ty,
                        tableId: s?.kind === "new" ? s.tableId : "",
                        roomId: s?.kind === "new" ? s.roomId : "",
                      }))
                    }
                    className={cn(
                      "inline-flex items-center justify-center gap-1.5 rounded-lg border px-1.5 py-2 text-[13px] font-medium whitespace-nowrap",
                      active ? "border-primary bg-primary/10 text-primary" : "bg-card",
                    )}
                  >
                    <Icon className="size-4" /> {typeLabel(ty, l)}
                  </button>
                );
              })}
            </div>
            {(selection?.kind !== "new" || selection.type === "dine_in") && (
              <Field label={t("restaurant.pos.table")}>
                <NativeSelect
                  value={selection?.kind === "new" ? selection.tableId : ""}
                  onChange={(e) =>
                    startNewKeep(setSelection, "dine_in", { tableId: e.target.value })
                  }
                >
                  <option value="">{t("restaurant.pos.chooseTable")}</option>
                  {freeTables.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
            {selection?.kind === "new" && selection.type === "room_service" && (
              <Field label={t("restaurant.pos.room")}>
                <NativeSelect
                  value={selection.roomId}
                  onChange={(e) =>
                    startNewKeep(setSelection, "room_service", { roomId: e.target.value })
                  }
                >
                  <option value="">{t("restaurant.pos.chooseRoom")}</option>
                  {board.inHouse.map((x) => (
                    <option key={`${x.bookingId}:${x.roomId}`} value={x.roomId}>
                      {x.roomNumber} · {x.guestName}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
            <Field
              label={
                <>
                  {t("restaurant.pos.guest")}{" "}
                  <span className="font-normal text-muted-foreground">
                    {t("restaurant.pos.optional")}
                  </span>
                </>
              }
            >
              <Input
                value={guest}
                onChange={(e) => setGuest(e.target.value)}
                placeholder={t("restaurant.pos.guestPlaceholder")}
                maxLength={80}
              />
            </Field>
          </>
        )}

        {(!order || cart.length > 0) && (
          <div className="flex flex-col gap-3">
            {order && <h3 className="text-sm font-medium">{t("restaurant.pos.addItems")}</h3>}
            {cart.length === 0 ? (
              <p className="rounded-xl border border-dashed px-3 py-5 text-center text-sm text-muted-foreground">
                {t("restaurant.pos.emptyCart")}
              </p>
            ) : (
              <ul className="flex flex-col divide-y rounded-xl border" data-testid="cart">
                {cart.map((x, i) => (
                  <li key={x.key} className="flex flex-col gap-1 px-3 py-2 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 font-medium">
                        {dish(x.item, l)}
                        {x.modifiers.length > 0 && (
                          <span className="block text-xs font-normal text-muted-foreground">
                            {x.modifiers.map((m) => dish(m, l)).join(", ")}
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("restaurant.pos.less")}
                          onClick={() =>
                            setCart((c) =>
                              c.flatMap((y) =>
                                y.key === x.key
                                  ? y.quantity > 1
                                    ? [{ ...y, quantity: y.quantity - 1 }]
                                    : []
                                  : [y],
                              ),
                            )
                          }
                        >
                          {x.quantity > 1 ? <MinusIcon /> : <Trash2Icon />}
                        </Button>
                        <span className="w-5 text-center tabular-nums">{x.quantity}</span>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={t("restaurant.pos.more")}
                          onClick={() =>
                            setCart((c) =>
                              c.map((y) =>
                                y.key === x.key
                                  ? { ...y, quantity: Math.min(99, y.quantity + 1) }
                                  : y,
                              ),
                            )
                          }
                        >
                          <PlusIcon />
                        </Button>
                      </div>
                      <span className="w-20 text-right tabular-nums">
                        {money(cartLines[i] ?? 0, l)}
                      </span>
                    </div>
                    <input
                      value={x.note}
                      onChange={(e) =>
                        setCart((c) =>
                          c.map((y) => (y.key === x.key ? { ...y, note: e.target.value } : y)),
                        )
                      }
                      placeholder={t("restaurant.pos.itemNote")}
                      maxLength={200}
                      className="rounded-md bg-muted/50 px-2 py-1 text-xs"
                    />
                  </li>
                ))}
              </ul>
            )}
            {!order && (
              <TotalsRows
                subtotal={preview.subtotal}
                discount={0}
                serviceCharge={preview.serviceCharge}
                serviceChargeBps={board.outlet.rates.serviceChargeBps}
                vat={preview.vat}
                vatBps={board.outlet.rates.vatBps}
                total={preview.total}
              />
            )}
            {order && cart.length > 0 && (
              <p className="text-right text-sm text-muted-foreground">
                {t("restaurant.pos.adds", { amount: money(preview.subtotal, l) })}
              </p>
            )}
            {!order && cart.length > 0 && (
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("restaurant.pos.orderNote")}
                maxLength={300}
              />
            )}
            {abilities.canWrite && (
              <Button
                size="lg"
                disabled={sending || cart.length === 0 || !selection || missingPlace}
                onClick={send}
              >
                {sending ? t("forms.saving") : t("restaurant.pos.sendToKitchen")}
              </Button>
            )}
            {!order && cart.length === 0 && mode === "tables" && (
              <Button variant="ghost" size="sm" onClick={() => setMode("menu")}>
                {t("restaurant.pos.openMenu")}
              </Button>
            )}
            {order && (
              <Button variant="ghost" size="sm" onClick={() => setCart([])}>
                {t("restaurant.pos.clearCart")}
              </Button>
            )}
          </div>
        )}
        {order && cart.length === 0 && abilities.canWrite && (
          <Button variant="outline" onClick={() => setMode("menu")}>
            <PlusIcon /> {t("restaurant.pos.addItems")}
          </Button>
        )}
      </aside>

      <ModifierDialog
        item={picking}
        onClose={() => setPicking(null)}
        onAdd={(item, mods) => {
          addToCart(item, mods);
          setPicking(null);
        }}
      />
    </div>
  );
}

const startNewKeep = (
  set: React.Dispatch<React.SetStateAction<Selection>>,
  type: OrderType,
  patch: { tableId?: string; roomId?: string },
) =>
  set((s) => ({
    kind: "new",
    type,
    tableId: patch.tableId ?? (s?.kind === "new" ? s.tableId : ""),
    roomId: patch.roomId ?? (s?.kind === "new" ? s.roomId : ""),
  }));

function MenuPicker({ board, onPick }: { board: PosBoard; onPick: (item: MenuItem) => void }) {
  const t = useT();
  const l = useL();
  const [cat, setCat] = React.useState<string>("all");
  const [q, setQ] = React.useState("");
  const needle = q.trim().toLowerCase();
  const items = board.menu
    .filter((c) => cat === "all" || c.id === cat)
    .flatMap((c) => c.items)
    .filter(
      (i) =>
        !needle ||
        i.name.toLowerCase().includes(needle) ||
        (i.nameBn ?? "").toLowerCase().includes(needle),
    );
  return (
    <div className="flex flex-col gap-4" data-testid="menu-picker">
      <div className="relative">
        <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("restaurant.pos.searchMenu")}
          className="pl-9"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        {[{ id: "all", name: t("restaurant.pos.allItems"), nameBn: null }, ...board.menu].map(
          (c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCat(c.id)}
              className={cn(
                "rounded-full border px-3 py-1 text-sm",
                cat === c.id ? "border-primary bg-primary/10 text-primary" : "bg-card",
              )}
            >
              {dish(c, l)}
            </button>
          ),
        )}
      </div>
      {items.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {t("restaurant.pos.noMatch")}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {items.map((i) => (
            <button
              key={i.id}
              type="button"
              onClick={() => onPick(i)}
              className="flex min-h-24 flex-col justify-between rounded-2xl border bg-card p-3 text-left hover:border-primary/50"
            >
              <span className="font-medium">{dish(i, l)}</span>
              <span className="flex items-center justify-between text-sm">
                <span className="tabular-nums">{money(i.pricePaisa, l)}</span>
                {i.station === "bar" && (
                  <span className="text-xs text-muted-foreground">{t("restaurant.kds.bar")}</span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ModifierDialog({
  item,
  onClose,
  onAdd,
}: {
  item: MenuItem | null;
  onClose: () => void;
  onAdd: (item: MenuItem, mods: MenuModifier[]) => void;
}) {
  const t = useT();
  const l = useL();
  const [picked, setPicked] = React.useState<string[]>([]);
  React.useEffect(() => setPicked([]), [item]);
  const mods = item?.modifiers.filter((m) => picked.includes(m.id)) ?? [];
  return (
    <Dialog open={item !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{item ? dish(item, l) : ""}</DialogTitle>
          <DialogDescription>{t("restaurant.pos.addOns")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {item?.modifiers.map((m) => (
            <label
              key={m.id}
              className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
            >
              <span className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={picked.includes(m.id)}
                  onChange={(e) =>
                    setPicked((p) =>
                      e.target.checked ? [...p, m.id] : p.filter((x) => x !== m.id),
                    )
                  }
                />
                {dish(m, l)}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {m.priceDeltaPaisa >= 0 ? "+" : "−"}
                {money(Math.abs(m.priceDeltaPaisa), l)}
              </span>
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("forms.cancel")}
          </Button>
          <Button onClick={() => item && onAdd(item, mods)}>{t("restaurant.pos.add")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

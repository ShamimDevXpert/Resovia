"use client";
import { lineTotal, orderTotals } from "@resovia/core/restaurant";
import { Button, cn, Input, StatusChip } from "@resovia/ui";
import { MinusIcon, PlusIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { dish, KDS_TONE, kdsLabel, money, useL } from "./shared";
import type { MenuItem, QrMenu } from "./types";

type Line = { item: MenuItem; modifierIds: string[]; quantity: number };

export function QrMenuScreen({ token, data }: { token: string; data: QrMenu }) {
  const t = useT();
  const l = useL();
  const router = useRouter();
  const [cart, setCart] = React.useState<Line[]>([]);
  const [cat, setCat] = React.useState(data.menu[0]?.id ?? "");
  const [name, setName] = React.useState("");
  const [note, setNote] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [sent, setSent] = React.useState<string | null>(null);

  // Keep what the table ordered fresh while the page is open.
  React.useEffect(() => {
    const id = setInterval(() => router.refresh(), 20_000);
    return () => clearInterval(id);
  }, [router]);

  const keyOf = (x: { item: MenuItem; modifierIds: string[] }) =>
    `${x.item.id}:${[...x.modifierIds].sort().join(",")}`;
  const add = (item: MenuItem, modifierIds: string[] = []) =>
    setCart((c) => {
      const k = keyOf({ item, modifierIds });
      const found = c.find((x) => keyOf(x) === k);
      if (found)
        return c.map((x) => (x === found ? { ...x, quantity: Math.min(20, x.quantity + 1) } : x));
      return [...c, { item, modifierIds, quantity: 1 }];
    });
  const change = (line: Line, by: number) =>
    setCart((c) =>
      c.flatMap((x) =>
        x === line
          ? x.quantity + by > 0
            ? [{ ...x, quantity: Math.min(20, x.quantity + by) }]
            : []
          : [x],
      ),
    );

  const totals = orderTotals(
    cart.map((x) =>
      lineTotal(
        x.item.pricePaisa,
        x.quantity,
        x.item.modifiers
          .filter((m) => x.modifierIds.includes(m.id))
          .map((m) => ({ priceDelta: m.priceDeltaPaisa })),
      ),
    ),
    0,
    data.rates,
  );

  const place = async () => {
    setSending(true);
    setError(null);
    const res = await fetch(`/api/v1/public/qr/${token}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: cart.map((x) => ({
          menuItemId: x.item.id,
          quantity: x.quantity,
          modifierIds: x.modifierIds,
        })),
        guestName: name.trim() || null,
        note: note.trim() || null,
      }),
    });
    setSending(false);
    const json = (await res.json().catch(() => null)) as {
      code?: string;
      error?: { code: string; message: string };
    } | null;
    if (!res.ok) {
      const code = json?.error?.code ?? "error";
      const key = `restaurant.qr.errors.${code}` as const;
      const msg = t(key as Parameters<typeof t>[0]);
      setError(msg === key ? (json?.error?.message ?? t("restaurant.qr.failed")) : msg);
      return;
    }
    setSent(json?.code ?? "");
    setCart([]);
    setNote("");
    router.refresh();
  };

  const setLocale = (loc: "en" | "bn") => {
    document.cookie = `locale=${loc}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };

  const items = data.menu.find((c) => c.id === cat)?.items ?? [];

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col gap-4 bg-background px-4 pt-5 pb-40">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">{data.property.name}</p>
          <h1 className="text-xl font-semibold">{data.outlet.name}</h1>
          <p className="text-sm">{t("restaurant.qr.table", { table: data.table.name })}</p>
        </div>
        <div className="flex gap-1 rounded-lg bg-muted p-1 text-xs">
          {(["en", "bn"] as const).map((x) => (
            <button
              key={x}
              type="button"
              onClick={() => setLocale(x)}
              className={cn("rounded-md px-2 py-1", l === x && "bg-card shadow-sm")}
            >
              {x === "en" ? "English" : "বাংলা"}
            </button>
          ))}
        </div>
      </header>

      {sent !== null && (
        <div
          role="status"
          className="rounded-xl border border-success/40 bg-success/10 p-3 text-sm"
        >
          {t("restaurant.qr.sent")}
        </div>
      )}

      {data.order && (
        <section className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
          <h2 className="font-semibold">
            {t("restaurant.qr.yourOrder", { code: data.order.code })}
          </h2>
          <ul className="flex flex-col gap-1.5 text-sm">
            {data.order.items.map((i, n) => (
              <li key={n} className="flex items-center justify-between gap-2">
                <span>
                  {i.quantity}× {dish(i, l)}
                </span>
                {i.awaitingApproval ? (
                  <StatusChip tone="warning">{t("restaurant.qr.waiting")}</StatusChip>
                ) : (
                  <StatusChip tone={KDS_TONE[i.kdsStatus]}>{kdsLabel(i.kdsStatus, l)}</StatusChip>
                )}
              </li>
            ))}
          </ul>
          <p className="text-right text-sm font-medium">
            {t("restaurant.pos.total")}: {money(data.order.totalPaisa, l)}
          </p>
        </section>
      )}

      {!data.ordering ? (
        <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          {t("restaurant.qr.closed")}
        </p>
      ) : (
        <>
          <nav className="-mx-4 flex gap-2 overflow-x-auto px-4">
            {data.menu.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCat(c.id)}
                className={cn(
                  "shrink-0 rounded-full border px-3 py-1.5 text-sm",
                  cat === c.id ? "border-primary bg-primary/10 text-primary" : "bg-card",
                )}
              >
                {dish(c, l)}
              </button>
            ))}
          </nav>
          <ul className="flex flex-col gap-3">
            {items.map((i) => (
              <li key={i.id} className="flex flex-col gap-2 rounded-2xl border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">{dish(i, l)}</p>
                    {i.description && (
                      <p className="text-sm text-muted-foreground">{i.description}</p>
                    )}
                  </div>
                  <span className="font-medium tabular-nums">{money(i.pricePaisa, l)}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => add(i)}
                    aria-label={t("restaurant.qr.addItem", { item: i.name })}
                  >
                    <PlusIcon /> {t("restaurant.pos.add")}
                  </Button>
                  {i.modifiers.map((m) => (
                    <Button key={m.id} size="sm" variant="outline" onClick={() => add(i, [m.id])}>
                      + {dish(m, l)} ({money(i.pricePaisa + m.priceDeltaPaisa, l)})
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {cart.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-10 border-t bg-card/95 p-4 shadow-lg backdrop-blur">
          <div className="mx-auto flex max-w-xl flex-col gap-3">
            <ul
              className="flex max-h-40 flex-col gap-1 overflow-y-auto text-sm"
              data-testid="qr-cart"
            >
              {cart.map((x) => (
                <li key={keyOf(x)} className="flex items-center gap-2">
                  <span className="flex-1">
                    {dish(x.item, l)}
                    {x.modifierIds.length > 0 &&
                      ` + ${x.item.modifiers
                        .filter((m) => x.modifierIds.includes(m.id))
                        .map((m) => dish(m, l))
                        .join(", ")}`}
                  </span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("restaurant.pos.less")}
                    onClick={() => change(x, -1)}
                  >
                    <MinusIcon />
                  </Button>
                  <span className="w-5 text-center tabular-nums">{x.quantity}</span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("restaurant.pos.more")}
                    onClick={() => change(x, 1)}
                  >
                    <PlusIcon />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-2 gap-2">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t("restaurant.qr.name")}
                maxLength={60}
              />
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t("restaurant.qr.note")}
                maxLength={200}
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
            <Button size="lg" disabled={sending} onClick={place}>
              {sending
                ? t("forms.saving")
                : t("restaurant.qr.place", { amount: money(totals.total, l) })}
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              {t("restaurant.qr.approvalNote")}
            </p>
          </div>
        </div>
      )}
    </main>
  );
}

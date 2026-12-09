"use client";
import { formatTaka } from "@resovia/ui";
import { MailIcon, PhoneIcon, SendIcon, StarIcon } from "lucide-react";
import * as React from "react";
import type { ChatLine, StayView } from "@/components/comms/types";
import { fmtDate, fmtTime } from "@/components/comms/shared";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { LangSwitch } from "./lang-switch";

/** The guest's own page for one booking: details, hotel contacts and a live chat. */
export function StayScreen({ token, data }: { token: string; data: StayView }) {
  const t = useT();
  const locale = useLocale();
  const [messages, setMessages] = React.useState<ChatLine[]>(data.messages);
  const [draft, setDraft] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const bottom = React.useRef<HTMLDivElement>(null);
  const api = `/api/v1/public/stay/${token}`;
  const b = data.booking;

  const merge = React.useCallback((lines: ChatLine[]) => {
    setMessages((prev) => {
      const seen = new Set(prev.map((m) => m.id));
      const add = lines.filter((m) => !seen.has(m.id));
      return add.length ? [...prev, ...add].sort((x, y) => x.id - y.id) : prev;
    });
  }, []);

  React.useEffect(() => {
    if (!data.chatOpen) return;
    const last = data.messages.at(-1)?.id;
    const es = new EventSource(`${api}/events${last ? `?after=${last}` : ""}`);
    es.addEventListener("chat", (e) =>
      merge([JSON.parse((e as MessageEvent<string>).data) as ChatLine]),
    );
    return () => es.close();
  }, [api, data.chatOpen, data.messages, merge]);

  React.useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  const send = async () => {
    const body = draft.trim();
    if (!body) return;
    setSending(true);
    setError(null);
    const res = await fetch(`${api}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body }),
    }).catch(() => null);
    setSending(false);
    if (!res?.ok) {
      const j = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(j?.error?.message ?? t("stay.sendFailed"));
      return;
    }
    merge([(await res.json()) as ChatLine]);
    setDraft("");
  };

  return (
    <div className="min-h-dvh bg-muted/40">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4">
          <span className="font-semibold">{data.property.name}</span>
          <LangSwitch className="text-sm text-muted-foreground hover:underline" />
        </div>
      </header>
      <main className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-6">
        <div>
          <h1 className="text-2xl font-semibold">
            {t("stay.hello", { name: data.guestFirstName })}
          </h1>
          <p className="text-muted-foreground">{t("stay.intro")}</p>
        </div>
        <section className="grid gap-3 rounded-xl border bg-card p-5 text-sm sm:grid-cols-2">
          <Item label={t("site.bookingCode")} value={b.code} />
          <Item label={t("stay.status")} value={t(`stay.statuses.${b.status}` as MessageKey)} />
          <Item
            label={t("site.checkIn")}
            value={`${fmtDate(b.checkIn, locale)} · ${data.property.checkInTime.slice(0, 5)}`}
          />
          <Item
            label={t("site.checkOut")}
            value={`${fmtDate(b.checkOut, locale)} · ${data.property.checkOutTime.slice(0, 5)}`}
          />
          <Item
            label={t("stay.rooms")}
            value={b.rooms.join(", ") || t("stay.roomAssignedOnArrival")}
          />
          <Item
            label={t("stay.guests")}
            value={t("stay.party", { adults: b.adults, children: b.children })}
          />
          <Item label={t("site.total")} value={formatTaka(b.total)} />
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            {data.property.phone && (
              <a
                href={`tel:${data.property.phone}`}
                className="inline-flex items-center gap-1.5 text-primary"
              >
                <PhoneIcon className="size-4" />
                {data.property.phone}
              </a>
            )}
            {data.property.email && (
              <a
                href={`mailto:${data.property.email}`}
                className="inline-flex items-center gap-1.5 text-primary"
              >
                <MailIcon className="size-4" />
                {data.property.email}
              </a>
            )}
          </div>
        </section>
        {data.reviewUrl && (
          <a
            href={data.reviewUrl}
            className="flex items-center gap-3 rounded-xl border border-accent/40 bg-accent/10 p-4 text-sm"
          >
            <StarIcon className="size-5 text-accent" />
            {t("stay.reviewCta")}
          </a>
        )}
        <section className="flex flex-col overflow-hidden rounded-xl border bg-card">
          <h2 className="border-b px-5 py-3 font-semibold">{t("stay.chatTitle")}</h2>
          <div
            className="flex max-h-[50vh] min-h-48 flex-col gap-2 overflow-y-auto p-4"
            data-testid="stay-chat"
          >
            {messages.length === 0 && (
              <p className="m-auto text-sm text-muted-foreground">{t("stay.chatEmpty")}</p>
            )}
            {messages.map((m) => (
              <div
                key={m.id}
                className={
                  m.sender === "guest"
                    ? "ml-auto max-w-[80%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm text-primary-foreground"
                    : "max-w-[80%] rounded-2xl rounded-bl-sm bg-muted px-3 py-2 text-sm"
                }
              >
                <p className="whitespace-pre-line">{m.body}</p>
                <p className="mt-1 text-[10px] opacity-70">
                  {m.sender === "staff" ? `${data.property.name} · ` : ""}
                  {fmtTime(m.createdAt, locale)}
                </p>
              </div>
            ))}
            <div ref={bottom} />
          </div>
          {data.chatOpen ? (
            <form
              className="flex gap-2 border-t p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <textarea
                value={draft}
                rows={1}
                maxLength={2000}
                placeholder={t("stay.typeMessage")}
                aria-label={t("stay.typeMessage")}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                className="min-h-10 flex-1 resize-none rounded-lg border bg-card px-3 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                aria-label={t("guestsChat.send")}
                className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground disabled:opacity-50"
              >
                <SendIcon className="size-4" />
              </button>
            </form>
          ) : (
            <p className="border-t px-5 py-3 text-sm text-muted-foreground">
              {t("stay.chatClosed")}
            </p>
          )}
          {error && <p className="px-5 pb-3 text-sm text-danger">{error}</p>}
        </section>
      </main>
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium">{value}</div>
    </div>
  );
}

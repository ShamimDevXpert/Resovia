"use client";
import { Button, cn, Input, StatusChip } from "@resovia/ui";
import { CopyIcon, CrownIcon, ExternalLinkIcon, SendIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useT } from "@/i18n/client";
import { GuestReplyButton } from "../ai/guest-reply-button";
import { useToast } from "../bookings/toast";
import { apiGet, apiSend } from "../rooms-rates/client-api";
import { commsError, FilterPills, TextArea, useFormat } from "./shared";
import type { ChatLine, ChatThreadData, Inbox } from "./types";

/**
 * Chat per booking. The inbox and the open conversation update live from the
 * property's event feed (SSE); nothing is polled while the tab is quiet.
 */
export function ChatScreen({
  propertyId,
  inbox: initialInbox,
  thread: initialThread,
  filter,
  canWrite,
  aiReply = false,
}: {
  propertyId: string;
  inbox: Inbox;
  thread: ChatThreadData | null;
  filter: string;
  canWrite: boolean;
  /** Offer "Draft reply with AI" (Resovia AI on the plan and ai:use). */
  aiReply?: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const base = `/properties/${propertyId}`;
  const [inbox, setInbox] = React.useState(initialInbox);
  const [thread, setThread] = React.useState(initialThread);
  const [draft, setDraft] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [live, setLive] = React.useState(false);
  const bottom = React.useRef<HTMLDivElement>(null);
  const threadRef = React.useRef(thread);
  threadRef.current = thread;

  React.useEffect(() => setInbox(initialInbox), [initialInbox]);
  React.useEffect(() => setThread(initialThread), [initialThread]);
  React.useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [thread?.messages.length]);

  const refreshInbox = React.useCallback(async () => {
    try {
      setInbox(await apiGet<Inbox>(`${base}/chat?filter=${filter}`));
    } catch {
      /* keep what we have */
    }
  }, [base, filter]);

  const appendNew = React.useCallback(
    async (bookingId: string) => {
      const current = threadRef.current;
      if (!current || current.booking.id !== bookingId) return;
      const lastId = current.messages.at(-1)?.id ?? 0;
      try {
        const next = await apiGet<ChatThreadData>(`${base}/chat/${bookingId}?afterId=${lastId}`);
        setThread((prev) =>
          prev && prev.booking.id === bookingId
            ? {
                ...prev,
                messages: [
                  ...prev.messages,
                  ...next.messages.filter((m) => !prev.messages.some((p) => p.id === m.id)),
                ],
              }
            : prev,
        );
      } catch {
        /* the next event retries */
      }
    },
    [base],
  );

  React.useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(`/api/v1${base}/chat/events`, { withCredentials: true });
    source.addEventListener("ready", () => setLive(true));
    source.addEventListener("chat", (e) => {
      const { bookingId } = JSON.parse((e as MessageEvent<string>).data) as { bookingId: string };
      void appendNew(bookingId);
      void refreshInbox();
    });
    source.onerror = () => setLive(false);
    return () => source.close();
  }, [base, appendNew, refreshInbox]);

  const submit = async () => {
    if (!thread || !draft.trim()) return;
    setSending(true);
    const res = await apiSend<ChatLine>("POST", `${base}/chat/${thread.booking.id}`, {
      body: draft,
    });
    setSending(false);
    if (!res.ok) {
      toast({ tone: "danger", text: commsError(t, res) });
      return;
    }
    setDraft("");
    setThread((prev) =>
      prev && !prev.messages.some((m) => m.id === res.data.id)
        ? { ...prev, messages: [...prev.messages, res.data] }
        : prev,
    );
    void refreshInbox();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterPills
          active={filter}
          hrefFor={(v) => `/guests/chat?filter=${v}${thread ? `&b=${thread.booking.id}` : ""}`}
          options={(["active", "unread", "all"] as const).map((v) => ({
            value: v,
            label: t(`guestsChat.chatFilter.${v}`),
            count: v === "unread" ? inbox.unreadTotal : undefined,
          }))}
        />
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className={cn("size-2 rounded-full", live ? "bg-success" : "bg-neutral")} />
          {live ? t("guestsChat.live") : t("guestsChat.connecting")}
        </span>
      </div>
      <div className="grid min-h-[560px] overflow-hidden rounded-xl border bg-card md:grid-cols-[320px_1fr]">
        <ul
          className="max-h-[640px] overflow-y-auto border-b md:border-r md:border-b-0"
          aria-label={t("guestsChat.tabs.chat")}
        >
          {inbox.items.length === 0 && (
            <li className="p-6 text-center text-sm text-muted-foreground">
              {t("guestsChat.noChats")}
            </li>
          )}
          {inbox.items.map((c) => (
            <li key={c.bookingId}>
              <Link
                href={`/guests/chat?filter=${filter}&b=${c.bookingId}`}
                scroll={false}
                className={cn(
                  "flex flex-col gap-0.5 border-b px-4 py-3 text-sm hover:bg-muted/40",
                  thread?.booking.id === c.bookingId && "bg-primary/8",
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5 truncate font-medium">
                    {c.guestName}
                    {c.isVip && <CrownIcon className="size-3.5 text-accent" />}
                  </span>
                  {c.unread > 0 && (
                    <span className="rounded-full bg-primary px-2 text-xs font-semibold text-primary-foreground">
                      {c.unread}
                    </span>
                  )}
                </span>
                <span className="text-xs text-muted-foreground">
                  {c.code} · {f.date(c.checkIn)} → {f.date(c.checkOut)}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {c.lastBody
                    ? `${c.lastSender === "staff" ? `${t("guestsChat.you")}: ` : ""}${c.lastBody}`
                    : t("guestsChat.noMessagesYet")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        {thread ? (
          <section className="flex min-h-0 flex-col" aria-label={thread.guest.fullName}>
            <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div>
                <div className="font-medium">{thread.guest.fullName}</div>
                <div className="text-xs text-muted-foreground">
                  <Link href={`/bookings/${thread.booking.id}`} className="hover:underline">
                    {thread.booking.code}
                  </Link>{" "}
                  · {t(`bookings.status.${thread.booking.status}` as MessageKey)} ·{" "}
                  {thread.guest.phone ?? ""}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {aiReply && canWrite && (
                  <GuestReplyButton propertyId={propertyId} bookingId={thread.booking.id} />
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(thread.portalUrl);
                    toast({ tone: "success", text: t("guestsChat.linkCopied") });
                  }}
                >
                  <CopyIcon /> {t("guestsChat.copyGuestLink")}
                </Button>
                <Button size="sm" variant="ghost" asChild>
                  <Link href={`/guests/profile/${thread.guest.id}`}>
                    <ExternalLinkIcon /> {t("guestsChat.profile")}
                  </Link>
                </Button>
              </div>
            </header>
            <div className="flex max-h-[480px] min-h-[320px] flex-1 flex-col gap-2 overflow-y-auto bg-muted/30 p-4">
              {thread.messages.length === 0 && (
                <p className="m-auto max-w-sm text-center text-sm text-muted-foreground">
                  {t("guestsChat.startHint")}
                </p>
              )}
              {thread.messages.map((m) => (
                <div
                  key={m.id}
                  className={cn(
                    "max-w-[78%] rounded-2xl px-3.5 py-2 text-sm shadow-xs",
                    m.sender === "staff"
                      ? "self-end rounded-br-md bg-primary text-primary-foreground"
                      : "self-start rounded-bl-md bg-card",
                  )}
                  data-sender={m.sender}
                >
                  <p className="whitespace-pre-wrap">{m.body}</p>
                  <p
                    className={cn(
                      "mt-1 text-[11px]",
                      m.sender === "staff" ? "text-primary-foreground/75" : "text-muted-foreground",
                    )}
                  >
                    {m.sender === "staff" && m.authorName ? `${m.authorName} · ` : ""}
                    {f.dateTime(m.createdAt)}
                    {m.sender === "staff" && m.readByGuestAt ? ` · ${t("guestsChat.seen")}` : ""}
                  </p>
                </div>
              ))}
              <div ref={bottom} />
            </div>
            {canWrite ? (
              <form
                className="flex items-end gap-2 border-t p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <TextArea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void submit();
                    }
                  }}
                  placeholder={t("guestsChat.typeReply")}
                  aria-label={t("guestsChat.typeReply")}
                  className="min-h-11 flex-1 resize-none"
                  rows={1}
                  maxLength={2000}
                />
                <Button type="submit" disabled={sending || !draft.trim()}>
                  <SendIcon /> {t("guestsChat.send")}
                </Button>
              </form>
            ) : null}
          </section>
        ) : (
          <div className="grid place-items-center p-10 text-center text-sm text-muted-foreground">
            <div className="flex max-w-sm flex-col items-center gap-3">
              {t("guestsChat.pickConversation")}
              <form action="/guests/chat" className="flex w-full gap-2">
                <input type="hidden" name="filter" value="all" />
                <Input name="q" placeholder={t("guestsChat.findBooking")} />
              </form>
            </div>
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        <StatusChip tone="info" className="mr-2">
          {t("guestsChat.howGuestsWrite")}
        </StatusChip>
        {t("guestsChat.howGuestsWriteText")}
      </p>
    </div>
  );
}

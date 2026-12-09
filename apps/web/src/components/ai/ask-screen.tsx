"use client";
import { Button, cn, StatusChip, toBanglaDigits } from "@resovia/ui";
import { ArrowUp, Bot, FileText, MessageSquarePlus, ShieldCheck, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useLocale, useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import type {
  AskResult,
  ChatMessage,
  Conversation,
  ConversationSummary,
  TraceStep,
  Usage,
} from "./types";

type Props = {
  propertyId: string;
  propertyName: string;
  conversations: ConversationSummary[];
  conversation: Conversation | null;
  usage: Usage;
};

/** Read a text/event-stream response: calls `on(event, data)` per event. */
async function readSse(res: Response, on: (event: string, data: string) => void) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let cut = buf.indexOf("\n\n");
    while (cut >= 0) {
      const block = buf.slice(0, cut);
      buf = buf.slice(cut + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      }
      on(event, data.join("\n"));
      cut = buf.indexOf("\n\n");
    }
  }
}

/** Plain text with guide links and web links made clickable. */
function AnswerText({ text }: { text: string }) {
  const parts = text.split(/(\/docs\/modules\/[\w-]+\.md(?:#[\w-]+)?|https:\/\/[^\s)]+)/g);
  return (
    <p className="whitespace-pre-wrap break-words">
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <a key={i} href={p} className="text-primary underline" target="_blank" rel="noreferrer">
            {p}
          </a>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        ),
      )}
    </p>
  );
}

function Trace({ trace }: { trace: TraceStep[] }) {
  const t = useT();
  if (trace.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="ai-trace">
      <span className="text-xs text-muted-foreground">{t("ai.ask.checked")}</span>
      {trace.map((s, i) => (
        <StatusChip
          key={`${s.tool}-${i}`}
          tone={s.denied ? "warning" : s.ok ? "neutral" : "danger"}
          title={s.denied ? t("ai.ask.denied") : undefined}
        >
          {t(`ai.tools.${s.tool}` as MessageKey)}
        </StatusChip>
      ))}
    </div>
  );
}

export function AskScreen({
  propertyId,
  propertyName,
  conversations,
  conversation,
  usage: initialUsage,
}: Props) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [messages, setMessages] = React.useState<ChatMessage[]>(conversation?.messages ?? []);
  const [conversationId, setConversationId] = React.useState(conversation?.id ?? null);
  const [question, setQuestion] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [usage, setUsage] = React.useState(initialUsage);
  const bottom = React.useRef<HTMLDivElement>(null);
  const num = (n: number) => (locale === "bn" ? toBanglaDigits(String(n)) : String(n));

  // Switch chats when the page shows another one; a refresh of the chat already open keeps
  // what is on screen (an answer may be streaming).
  const openId = React.useRef(conversationId);
  openId.current = conversationId;
  const shownId = conversation?.id ?? null;
  React.useEffect(() => {
    if (shownId === openId.current) return;
    setMessages(conversation?.messages ?? []);
    setConversationId(shownId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the chat's id only
  }, [shownId]);
  React.useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true);
    setQuestion("");
    const now = new Date().toISOString();
    const pendingId = `pending-${now}`;
    setMessages((m) => [
      ...m,
      { id: `q-${now}`, role: "user", content: text, trace: [], createdAt: now },
      { id: pendingId, role: "assistant", content: "", trace: [], createdAt: now },
    ]);
    const patch = (fn: (m: ChatMessage) => ChatMessage) =>
      setMessages((list) => list.map((m) => (m.id === pendingId ? fn(m) : m)));
    try {
      const res = await fetch(`/api/v1/properties/${propertyId}/ai/ask`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ question: text, conversationId }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { code: string; message: string };
        } | null;
        const key = `ai.errors.${body?.error?.code}` as MessageKey;
        const msg = t(key) === key ? (body?.error?.message ?? t("ai.ask.failed")) : t(key);
        patch((m) => ({ ...m, content: msg }));
        if (body?.error?.code === "limit_reached") setUsage((u) => ({ ...u, reached: true }));
        return;
      }
      let final: AskResult | null = null;
      await readSse(res, (event, data) => {
        if (event === "delta") {
          const { text: d } = JSON.parse(data) as { text: string };
          patch((m) => ({ ...m, content: m.content + d }));
        } else if (event === "done") {
          final = JSON.parse(data) as AskResult;
        } else if (event === "error") {
          const e = JSON.parse(data) as { code: string; message: string };
          const key = `ai.errors.${e.code}` as MessageKey;
          patch((m) => ({ ...m, content: t(key) === key ? e.message : t(key) }));
        }
      });
      const done = final as AskResult | null;
      if (done) {
        patch((m) => ({
          ...m,
          id: done.messageId,
          content: done.text,
          trace: done.trace,
          drafts: done.drafts,
        }));
        setUsage((u) => ({ ...u, used: u.used + 1 }));
        if (!conversationId) {
          setConversationId(done.conversationId);
          window.history.replaceState(null, "", `/ai/ask?c=${done.conversationId}`);
          router.refresh();
        }
      }
    } catch {
      patch((m) => ({ ...m, content: t("ai.ask.failed") }));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!conversationId) return;
    const res = await apiSend(
      "DELETE",
      `/properties/${propertyId}/ai/conversations/${conversationId}`,
    );
    if (res.ok) {
      toast({ tone: "success", text: t("ai.ask.deleted") });
      router.push("/ai/ask");
      router.refresh();
    }
  };

  const suggestions = (["s1", "s2", "s3", "s4"] as const).map((k) => t(`ai.ask.${k}`));
  const empty = messages.length === 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
      <aside
        className="flex flex-col gap-3 rounded-2xl border bg-card p-3 lg:self-start"
        data-testid="ai-chats"
      >
        <Button asChild variant="outline" size="sm" className="justify-start">
          <Link href="/ai/ask">
            <MessageSquarePlus className="size-4" aria-hidden /> {t("ai.ask.newChat")}
          </Link>
        </Button>
        <p className="px-1 text-xs font-medium text-muted-foreground">{t("ai.ask.chats")}</p>
        {conversations.length === 0 ? (
          <p className="px-1 text-sm text-muted-foreground">{t("ai.ask.noChats")}</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {conversations.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/ai/ask?c=${c.id}`}
                  className={cn(
                    "block truncate rounded-lg px-2 py-1.5 text-sm hover:bg-muted",
                    c.id === conversationId && "bg-muted font-medium",
                  )}
                >
                  {c.title}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </aside>

      <section className="flex min-h-[32rem] flex-col rounded-2xl border bg-card">
        <div className="flex-1 overflow-y-auto p-4 sm:p-6" data-testid="ai-messages">
          {empty ? (
            <div className="mx-auto flex max-w-xl flex-col items-center gap-3 py-10 text-center">
              <span className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                <Bot className="size-5" aria-hidden />
              </span>
              <h2 className="text-xl font-semibold">{t("ai.ask.heading")}</h2>
              <p className="text-sm text-muted-foreground">
                {t("ai.ask.subtitle", { property: propertyName })}
              </p>
              <div className="mt-2 flex flex-wrap justify-center gap-2">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void ask(s)}
                    className="rounded-full border bg-background px-3 py-1.5 text-sm hover:border-primary hover:text-primary"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <ol className="flex flex-col gap-4">
              {messages.map((m) =>
                m.role === "user" ? (
                  <li
                    key={m.id}
                    className="ml-auto max-w-[85%] rounded-2xl bg-primary/10 px-4 py-2.5 text-sm"
                  >
                    {m.content}
                  </li>
                ) : (
                  <li
                    key={m.id}
                    className="flex max-w-[92%] flex-col gap-2 text-sm"
                    data-testid="ai-answer"
                  >
                    <div className="rounded-2xl border bg-background px-4 py-3">
                      {m.content ? (
                        <AnswerText text={m.content} />
                      ) : (
                        <span className="animate-pulse text-muted-foreground">
                          {t("ai.ask.thinking")}
                        </span>
                      )}
                    </div>
                    <Trace trace={m.trace} />
                    {m.drafts?.map((d) => (
                      <Link
                        key={d.id}
                        href="/ai/drafts"
                        className="flex w-fit items-center gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3 py-2 text-sm hover:border-accent"
                        data-testid="ai-draft-link"
                      >
                        <FileText className="size-4 text-accent-foreground" aria-hidden />
                        <span className="font-medium">{d.summary}</span>
                        <StatusChip tone="warning">{t("ai.ask.draftWaiting")}</StatusChip>
                      </Link>
                    ))}
                  </li>
                ),
              )}
            </ol>
          )}
          <div ref={bottom} />
        </div>

        <form
          className="flex flex-col gap-2 border-t p-3 sm:p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
        >
          <div className="flex items-end gap-2 rounded-xl border bg-background p-2 focus-within:border-ring">
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void ask(question);
                }
              }}
              rows={1}
              maxLength={2000}
              placeholder={t("ai.ask.placeholder")}
              aria-label={t("ai.ask.placeholder")}
              className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none"
            />
            <Button
              type="submit"
              size="icon"
              disabled={busy || !question.trim() || usage.reached}
              aria-label={t("ai.ask.send")}
            >
              <ArrowUp className="size-4" aria-hidden />
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="size-3.5" aria-hidden /> {t("ai.ask.privacy")}
            </span>
            <span className="flex items-center gap-3">
              <span data-testid="ai-usage" className={cn(usage.reached && "text-danger")}>
                {usage.limit > 0
                  ? t("ai.ask.usage", { used: num(usage.used), limit: num(usage.limit) })
                  : t("ai.ask.usageUnlimited", { used: num(usage.used) })}
              </span>
              {conversationId && (
                <button
                  type="button"
                  onClick={() => void remove()}
                  className="flex items-center gap-1 hover:text-danger"
                >
                  <Trash2 className="size-3.5" aria-hidden /> {t("ai.ask.delete")}
                </button>
              )}
            </span>
          </div>
        </form>
      </section>
    </div>
  );
}

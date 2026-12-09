"use client";
import {
  checkTemplate,
  MESSAGE_CHANNELS,
  MESSAGE_EVENTS,
  OFFSET_LIMITS,
  renderTemplate,
  SAMPLE_VARS,
  smsLength,
  type MessageChannel,
  type MessageEvent,
  type MessageLocale,
  type TemplateProblem,
} from "@resovia/core/messaging";
import { Banner, Button, Card, cn, Input, NativeSelect, StatStrip, StatusChip } from "@resovia/ui";
import { InfoIcon, PlayIcon, RotateCcwIcon, SearchIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { Field } from "../rooms-rates/form";
import { DeliveryChip, FilterPills, TextArea, useFormat, useSend } from "./shared";
import type { Automation, CommsOverview, DeliveryRow, Provider, TemplateRow } from "./types";

type T = ReturnType<typeof useT>;

/** Says plainly which channels only log instead of sending. */
export function ProviderBanner({ providers }: { providers: Provider[] }) {
  const t = useT();
  const logging = providers.filter((p) => !p.live);
  if (logging.length === 0) return null;
  return (
    <Banner tone="info" icon={<InfoIcon />} title={t("comms.providers.title")}>
      {t("comms.providers.text", {
        channels: logging.map((p) => t(`comms.channel.${p.channel}`)).join(", "),
        vars: logging.map((p) => p.envVar).join(", "),
      })}
    </Banner>
  );
}

/* ---------------- Delivery log ---------------- */

export type LogFilters = { status: string; channel: string; kind: string; q: string };

export function MessagesScreen({
  propertyId,
  items,
  overview,
  filters,
  canWrite,
}: {
  propertyId: string;
  items: (DeliveryRow & { attempts?: number; dueAt?: string })[];
  overview: CommsOverview;
  filters: LogFilters;
  canWrite: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const { send, pending } = useSend(propertyId);
  const [open, setOpen] = React.useState<string | null>(null);
  const counts = overview.last30Days;
  const href = (patch: Partial<LogFilters>) => {
    const next = { ...filters, ...patch };
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v && v !== "all") p.set(k, v);
    const s = p.toString();
    return s ? `${pathname}?${s}` : pathname;
  };

  return (
    <div className="flex flex-col gap-5">
      <ProviderBanner providers={overview.providers} />
      <StatStrip
        items={(["sent", "queued", "failed", "skipped"] as const).map((s) => ({
          label: t("comms.last30", { status: t(`comms.status.${s}`) }),
          value: String(counts[s] ?? 0),
        }))}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterPills
          active={filters.status || "all"}
          hrefFor={(v) => href({ status: v })}
          options={["all", "queued", "sent", "failed", "skipped"].map((v) => ({
            value: v,
            label: v === "all" ? t("comms.all") : t(`comms.status.${v}` as MessageKey),
          }))}
        />
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            aria-label={t("comms.col.channel")}
            value={filters.channel || "all"}
            onChange={(e) => router.replace(href({ channel: e.target.value }))}
            className="w-36"
          >
            <option value="all">{t("comms.allChannels")}</option>
            {MESSAGE_CHANNELS.map((c) => (
              <option key={c} value={c}>
                {t(`comms.channel.${c}`)}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label={t("comms.col.kind")}
            value={filters.kind || "all"}
            onChange={(e) => router.replace(href({ kind: e.target.value }))}
            className="w-48"
          >
            <option value="all">{t("comms.allKinds")}</option>
            {[...MESSAGE_EVENTS, "manual" as const].map((k) => (
              <option key={k} value={k}>
                {t(`comms.kind.${k}`)}
              </option>
            ))}
          </NativeSelect>
          <form
            className="relative w-56"
            onSubmit={(e) => {
              e.preventDefault();
              const q = String(new FormData(e.currentTarget).get("q") ?? "");
              router.replace(href({ q }));
            }}
          >
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              name="q"
              defaultValue={filters.q}
              placeholder={t("comms.search")}
              aria-label={t("comms.search")}
              className="pl-9"
            />
          </form>
          {canWrite && (
            <Button
              variant="outline"
              disabled={pending}
              onClick={async () => {
                const res = await send<{ queued: number; sent: number; failed: number }>(
                  "POST",
                  "/communication/messages/run",
                );
                if (res.ok) toast({ tone: "success", text: t("comms.runDone", { ...res.data }) });
              }}
            >
              <PlayIcon />
              {t("comms.runNow")}
            </Button>
          )}
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-medium">{t("comms.col.time")}</th>
              <th className="px-4 py-2.5 font-medium">{t("comms.col.guest")}</th>
              <th className="px-4 py-2.5 font-medium">{t("comms.col.kind")}</th>
              <th className="px-4 py-2.5 font-medium">{t("comms.col.channel")}</th>
              <th className="px-4 py-2.5 font-medium">{t("comms.col.to")}</th>
              <th className="px-4 py-2.5 font-medium">{t("comms.col.status")}</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                  {t("comms.emptyLog")}
                </td>
              </tr>
            )}
            {items.map((m) => (
              <React.Fragment key={m.id}>
                <tr
                  className="cursor-pointer border-b last:border-0 hover:bg-muted/40"
                  onClick={() => setOpen(open === m.id ? null : m.id)}
                >
                  <td className="px-4 py-2.5 whitespace-nowrap tabular">
                    {f.dateTime(m.sentAt ?? m.createdAt)}
                  </td>
                  <td className="px-4 py-2.5">
                    {m.guestId ? (
                      <Link
                        href={`/guests/profile/${m.guestId}`}
                        className="hover:underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {m.guestName}
                      </Link>
                    ) : (
                      "–"
                    )}
                    {m.bookingCode && (
                      <div className="text-xs text-muted-foreground">{m.bookingCode}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5">{t(`comms.kind.${m.kind}` as MessageKey)}</td>
                  <td className="px-4 py-2.5">{t(`comms.channel.${m.channel}`)}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">{m.to ?? "–"}</td>
                  <td className="px-4 py-2.5">
                    <DeliveryChip status={m.status} />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {canWrite && (m.status === "failed" || m.status === "skipped") && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={(e) => {
                          e.stopPropagation();
                          void send("POST", `/communication/messages/${m.id}/retry`, undefined, {
                            success: t("comms.retried"),
                          });
                        }}
                      >
                        <RotateCcwIcon />
                        {t("comms.retry")}
                      </Button>
                    )}
                  </td>
                </tr>
                {open === m.id && (
                  <tr className="border-b bg-muted/30">
                    <td colSpan={7} className="px-4 py-3">
                      {m.subject && <div className="mb-1 font-medium">{m.subject}</div>}
                      <p className="whitespace-pre-line">{m.body}</p>
                      <div className="mt-2 text-xs text-muted-foreground">
                        {[
                          m.provider && t("comms.via", { provider: m.provider }),
                          m.attempts !== undefined && t("comms.attempts", { n: m.attempts }),
                          m.error,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------------- Templates ---------------- */

const problemText = (t: T, p: TemplateProblem): string => {
  switch (p.code) {
    case "unknown_placeholder":
      return t("comms.problem.unknown_placeholder", { names: p.names.join(", ") });
    case "too_many_segments":
      return t("comms.problem.too_many_segments", { segments: p.segments, max: p.max });
    case "too_long":
      return t("comms.problem.too_long", { max: p.max });
    default:
      return t(`comms.problem.${p.code}`);
  }
};

export function TemplatesScreen({
  propertyId,
  items,
  variables,
  canWrite,
}: {
  propertyId: string;
  items: TemplateRow[];
  variables: readonly string[];
  canWrite: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const { send, pending } = useSend(propertyId);
  const [event, setEvent] = React.useState<MessageEvent>("booking_confirmed");
  const [channel, setChannel] = React.useState<MessageChannel>("sms");
  const [locale, setLocale] = React.useState<MessageLocale>(f.locale);
  const row = items.find((i) => i.event === event && i.channel === channel && i.locale === locale);
  const [subject, setSubject] = React.useState(row?.subject ?? "");
  const [body, setBody] = React.useState(row?.body ?? "");
  const bodyRef = React.useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    setSubject(row?.subject ?? "");
    setBody(row?.body ?? "");
  }, [row?.subject, row?.body, event, channel, locale]);

  const dirty = (row?.body ?? "") !== body || (row?.subject ?? "") !== subject;
  const problem = checkTemplate(channel, { subject: subject || null, body });
  const preview = renderTemplate(body, SAMPLE_VARS[locale]);
  const sms = smsLength(preview);

  const insert = (name: string) => {
    const el = bodyRef.current;
    const token = `{{${name}}}`;
    if (!el) return setBody((b) => b + token);
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    setBody(body.slice(0, start) + token + body.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[16rem_1fr]">
      <Card className="h-fit p-2">
        <nav className="flex flex-col">
          {MESSAGE_EVENTS.map((e) => {
            const custom = items.some((i) => i.event === e && i.custom);
            return (
              <button
                key={e}
                type="button"
                onClick={() => setEvent(e)}
                className={cn(
                  "flex items-center justify-between rounded-lg px-3 py-2 text-left text-sm",
                  e === event ? "bg-primary/10 font-medium text-primary" : "hover:bg-muted",
                )}
              >
                {t(`comms.kind.${e}`)}
                {custom && (
                  <span className="text-xs text-muted-foreground">{t("comms.edited")}</span>
                )}
              </button>
            );
          })}
        </nav>
      </Card>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {MESSAGE_CHANNELS.map((c) => (
              <Button
                key={c}
                size="sm"
                variant={c === channel ? "default" : "outline"}
                onClick={() => setChannel(c)}
              >
                {t(`comms.channel.${c}`)}
              </Button>
            ))}
          </div>
          <div className="flex gap-2">
            {(["en", "bn"] as const).map((l) => (
              <Button
                key={l}
                size="sm"
                variant={l === locale ? "secondary" : "ghost"}
                onClick={() => setLocale(l)}
              >
                {t(`guestsChat.lang.${l}`)}
              </Button>
            ))}
          </div>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <Card className="flex flex-col gap-4 p-5">
            {channel === "email" && (
              <Field label={t("comms.subject")}>
                <Input
                  value={subject}
                  maxLength={200}
                  disabled={!canWrite}
                  onChange={(e) => setSubject(e.target.value)}
                />
              </Field>
            )}
            <Field label={t("comms.message")}>
              <TextArea
                ref={bodyRef}
                rows={9}
                value={body}
                maxLength={2000}
                disabled={!canWrite}
                onChange={(e) => setBody(e.target.value)}
              />
            </Field>
            <div>
              <div className="mb-1.5 text-xs font-medium text-muted-foreground">
                {t("comms.variables")}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {variables.map((v) => (
                  <button
                    key={v}
                    type="button"
                    disabled={!canWrite}
                    onClick={() => insert(v)}
                    className="rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-xs hover:bg-muted disabled:opacity-50"
                  >
                    {`{{${v}}}`}
                  </button>
                ))}
              </div>
            </div>
            {problem && (
              <p role="alert" className="text-sm text-danger">
                {problemText(t, problem)}
              </p>
            )}
            {canWrite && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  disabled={pending || !dirty || problem !== null}
                  onClick={() =>
                    send(
                      "PUT",
                      "/communication/templates",
                      {
                        event,
                        channel,
                        locale,
                        subject: channel === "email" ? subject : null,
                        body,
                      },
                      { success: t("guestsChat.saved") },
                    )
                  }
                >
                  {t("forms.save")}
                </Button>
                {row?.custom && (
                  <Button
                    variant="ghost"
                    disabled={pending}
                    onClick={() =>
                      send(
                        "POST",
                        "/communication/templates/reset",
                        { event, channel, locale },
                        {
                          success: t("comms.resetDone"),
                        },
                      )
                    }
                  >
                    <RotateCcwIcon />
                    {t("comms.reset")}
                  </Button>
                )}
                {row?.updatedAt && (
                  <span className="text-xs text-muted-foreground">
                    {t("comms.updated", { when: f.dateTime(row.updatedAt) })}
                  </span>
                )}
              </div>
            )}
          </Card>
          <Card className="flex flex-col gap-3 p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t("comms.preview")}</h3>
              {channel === "sms" && (
                <StatusChip tone={sms.segments > 3 ? "warning" : "neutral"}>
                  {t("comms.smsParts", { chars: sms.units, parts: sms.segments })}
                </StatusChip>
              )}
            </div>
            <div
              className={cn(
                "rounded-2xl p-4 text-sm whitespace-pre-line",
                channel === "email" ? "border bg-card" : "max-w-sm bg-muted",
              )}
            >
              {channel === "email" && (
                <div className="mb-3 border-b pb-2 font-medium">
                  {renderTemplate(subject, SAMPLE_VARS[locale])}
                </div>
              )}
              {preview || <span className="text-muted-foreground">–</span>}
            </div>
            <p className="text-xs text-muted-foreground">
              {channel === "sms"
                ? t(sms.encoding === "ucs2" ? "comms.smsUnicode" : "comms.smsPlain")
                : t("comms.previewHint")}
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Automations ---------------- */

export function AutomationsScreen({
  propertyId,
  overview,
  canWrite,
}: {
  propertyId: string;
  overview: CommsOverview;
  canWrite: boolean;
}) {
  const t = useT();
  const { send, pending } = useSend(propertyId);
  return (
    <div className="flex flex-col gap-5">
      <ProviderBanner providers={overview.providers} />
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h3 className="text-sm font-semibold">{t("comms.defaultLocale")}</h3>
          <p className="text-sm text-muted-foreground">{t("comms.defaultLocaleHint")}</p>
        </div>
        <NativeSelect
          className="w-40"
          aria-label={t("comms.defaultLocale")}
          disabled={!canWrite || pending}
          value={overview.defaultLocale}
          onChange={(e) =>
            send(
              "PUT",
              "/communication/settings",
              { defaultLocale: e.target.value },
              {
                success: t("guestsChat.saved"),
              },
            )
          }
        >
          <option value="en">{t("guestsChat.lang.en")}</option>
          <option value="bn">{t("guestsChat.lang.bn")}</option>
        </NativeSelect>
      </Card>
      {overview.automations.map((a) => (
        <AutomationCard
          key={a.event}
          automation={a}
          canWrite={canWrite}
          pending={pending}
          onSave={(next) =>
            send("PUT", `/communication/automations/${a.event}`, next, {
              success: t("guestsChat.saved"),
            })
          }
        />
      ))}
    </div>
  );
}

function AutomationCard({
  automation: a,
  canWrite,
  pending,
  onSave,
}: {
  automation: Automation;
  canWrite: boolean;
  pending: boolean;
  onSave: (next: Pick<Automation, "enabled" | "channels" | "offset" | "sendTime">) => unknown;
}) {
  const t = useT();
  const f = useFormat();
  const [channels, setChannels] = React.useState(a.channels);
  const [offset, setOffset] = React.useState(a.offset);
  const [sendTime, setSendTime] = React.useState(a.sendTime);
  React.useEffect(() => {
    setChannels(a.channels);
    setOffset(a.offset);
    setSendTime(a.sendTime);
  }, [a.channels, a.offset, a.sendTime]);
  const limits = OFFSET_LIMITS[a.event];
  const hasOffset = limits.max > 0;
  const dirty =
    channels.join() !== a.channels.join() || offset !== a.offset || sendTime !== a.sendTime;
  const save = (enabled: boolean) => onSave({ enabled, channels, offset, sendTime });

  return (
    <Card className="flex flex-col gap-4 p-5" data-testid={`automation-${a.event}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold">{t(`comms.kind.${a.event}`)}</h3>
            <StatusChip tone={a.enabled ? "success" : "neutral"}>
              {a.enabled ? t("comms.on") : t("comms.off")}
            </StatusChip>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t(`comms.when.${a.event}`)}</p>
          {a.enabled && a.enabledAt && (
            <p className="mt-1 text-xs text-muted-foreground">
              {t("comms.enabledSince", { when: f.dateTime(a.enabledAt) })}
            </p>
          )}
        </div>
        {canWrite && (
          <Button
            variant={a.enabled ? "outline" : "default"}
            disabled={pending || (!a.enabled && channels.length === 0)}
            onClick={() => save(!a.enabled)}
          >
            {a.enabled ? t("comms.turnOff") : t("comms.turnOn")}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-5">
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">{t("comms.channels")}</legend>
          <div className="flex gap-2">
            {MESSAGE_CHANNELS.map((c) => {
              const on = channels.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  disabled={!canWrite}
                  onClick={() =>
                    setChannels(on ? channels.filter((x) => x !== c) : [...channels, c])
                  }
                  className={cn(
                    "rounded-full border px-3 py-1 text-sm transition-colors disabled:opacity-60",
                    on
                      ? "border-primary bg-primary/10 text-primary"
                      : "bg-card text-muted-foreground",
                  )}
                >
                  {t(`comms.channel.${c}`)}
                </button>
              );
            })}
          </div>
        </fieldset>
        {hasOffset && (
          <Field
            label={t(a.event === "pre_arrival" ? "comms.daysBefore" : "comms.hoursAfter")}
            className="w-36"
          >
            <Input
              type="number"
              min={limits.min}
              max={limits.max}
              value={offset}
              disabled={!canWrite}
              onChange={(e) => setOffset(Number(e.target.value))}
            />
          </Field>
        )}
        {a.event === "pre_arrival" && (
          <Field label={t("comms.sendAt")} className="w-32">
            <Input
              type="time"
              value={sendTime}
              disabled={!canWrite}
              onChange={(e) => setSendTime(e.target.value)}
            />
          </Field>
        )}
        {canWrite && dirty && (
          <Button
            variant="outline"
            disabled={
              pending || offset < limits.min || offset > limits.max || !/^\d\d:\d\d$/.test(sendTime)
            }
            onClick={() => save(a.enabled)}
          >
            {t("forms.save")}
          </Button>
        )}
      </div>
    </Card>
  );
}

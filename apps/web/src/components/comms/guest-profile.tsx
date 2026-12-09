"use client";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  formatTaka,
  Input,
  NativeSelect,
  StatStrip,
  StatusChip,
} from "@resovia/ui";
import { CrownIcon, MessageSquareIcon, PencilIcon, SendIcon } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useT } from "@/i18n/client";
import { Field, FormDialog } from "../rooms-rates/form";
import { DeliveryChip, Stars, TextArea, useFormat, useSend } from "./shared";
import type { GuestProfileData } from "./types";

export function GuestProfileScreen({
  propertyId,
  data,
  canWrite,
  canMessage,
}: {
  propertyId: string;
  data: GuestProfileData;
  canWrite: boolean;
  /** Communication Center in plan and communication:write. */
  canMessage: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const bangla = f.locale === "bn";
  const { send } = useSend(propertyId);
  const [editing, setEditing] = React.useState(false);
  const [messaging, setMessaging] = React.useState(false);
  const [channel, setChannel] = React.useState<"sms" | "whatsapp" | "email">("sms");
  const g = data.guest;
  const latest = data.stays[0];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold">
            {g.fullName}
            {g.isVip && (
              <StatusChip tone="accent" icon={<CrownIcon />}>
                VIP
              </StatusChip>
            )}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {[g.phone, g.email, g.nationality].filter(Boolean).join(" · ") || "—"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {latest && (
            <Button asChild variant="outline">
              <Link href={`/guests/chat?b=${latest.id}`}>
                <MessageSquareIcon /> {t("guestsChat.openChat")}
              </Link>
            </Button>
          )}
          {canMessage && (
            <Button variant="outline" onClick={() => setMessaging(true)}>
              <SendIcon /> {t("guestsChat.sendMessage")}
            </Button>
          )}
          {canWrite && (
            <Button onClick={() => setEditing(true)}>
              <PencilIcon /> {t("guestsChat.edit")}
            </Button>
          )}
        </div>
      </div>

      <StatStrip
        items={[
          { label: t("guestsChat.col.stays"), value: data.stats.stays },
          { label: t("guestsChat.col.nights"), value: data.stats.nights },
          { label: t("guestsChat.col.spent"), value: formatTaka(data.stats.spent, { bangla }) },
          { label: t("guestsChat.cancelled"), value: data.stats.cancelled },
          { label: t("guestsChat.documents"), value: data.stats.documents },
        ]}
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t("guestsChat.stayHistory")}</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-y text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2 font-medium">{t("guestsChat.col.booking")}</th>
                  <th className="px-4 py-2 font-medium">{t("guestsChat.col.dates")}</th>
                  <th className="px-4 py-2 font-medium">{t("guestsChat.col.rooms")}</th>
                  <th className="px-4 py-2 font-medium">{t("guestsChat.col.source")}</th>
                  <th className="px-4 py-2 text-right font-medium">{t("guestsChat.col.total")}</th>
                </tr>
              </thead>
              <tbody>
                {data.stays.map((s) => (
                  <tr key={s.id} className="border-b last:border-0">
                    <td className="px-4 py-2">
                      <Link href={`/bookings/${s.id}`} className="font-medium hover:underline">
                        {s.code}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {t(`bookings.status.${s.status}` as MessageKey)}
                      </div>
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {f.date(s.checkIn)} → {f.date(s.checkOut)}
                    </td>
                    <td className="px-4 py-2">{s.rooms.join(", ")}</td>
                    <td className="px-4 py-2">{t(`bookings.source.${s.source}` as MessageKey)}</td>
                    <td className="tabular px-4 py-2 text-right">
                      {formatTaka(s.total, { bangla })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("guestsChat.details")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            <Detail label={t("guestsChat.field.language")}>
              {g.language ? t(`guestsChat.lang.${g.language}`) : t("guestsChat.lang.default")}
            </Detail>
            <Detail label={t("guestsChat.field.address")}>{g.address ?? "—"}</Detail>
            <Detail label={t("guestsChat.field.notes")}>
              <span className="whitespace-pre-wrap">{g.notes ?? "—"}</span>
            </Detail>
            <Detail label={t("guestsChat.guestSince")}>{f.dateTime(g.createdAt)}</Detail>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t("guestsChat.tabs.reviews")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 text-sm">
            {data.reviews.length === 0 && (
              <p className="text-muted-foreground">{t("guestsChat.noReviews")}</p>
            )}
            {data.reviews.map((r) => (
              <div key={r.id} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <Stars rating={r.rating} />
                  <span className="text-xs text-muted-foreground">{f.dateTime(r.submittedAt)}</span>
                  {r.isPublished && (
                    <StatusChip tone="primary">{t("guestsChat.onWebsite")}</StatusChip>
                  )}
                </div>
                {r.comment && <p>{r.comment}</p>}
                {r.reply && <p className="border-l-2 pl-3 text-muted-foreground">{r.reply}</p>}
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("guestsChat.messagesSent")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm">
            {data.messages.length === 0 && (
              <p className="text-muted-foreground">{t("guestsChat.noMessages")}</p>
            )}
            {data.messages.map((m) => (
              <div key={m.id} className="flex flex-col gap-0.5 border-b pb-2 last:border-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <DeliveryChip status={m.status} />
                  <span>{t(`comms.channel.${m.channel}` as MessageKey)}</span>
                  <span>·</span>
                  <span>{t(`comms.kind.${m.kind}` as MessageKey)}</span>
                  <span>·</span>
                  <span>{f.dateTime(m.createdAt)}</span>
                </div>
                <p className="line-clamp-2">{m.subject ?? m.body}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <FormDialog
        open={editing}
        onOpenChange={setEditing}
        title={t("guestsChat.editTitle")}
        onSubmit={async (form) => {
          const res = await send(
            "PATCH",
            `/guest-profiles/${g.id}`,
            {
              fullName: String(form.get("fullName") ?? ""),
              phone: String(form.get("phone") ?? "") || null,
              email: String(form.get("email") ?? ""),
              nationality: String(form.get("nationality") ?? "").toUpperCase() || null,
              address: String(form.get("address") ?? "") || null,
              isVip: form.get("isVip") === "on",
              language: (String(form.get("language") ?? "") || null) as "en" | "bn" | null,
              notes: String(form.get("notes") ?? "") || null,
            },
            { success: t("guestsChat.saved") },
          );
          return res.ok ? null : res.message;
        }}
      >
        <Field label={t("guestsChat.field.name")}>
          <Input name="fullName" defaultValue={g.fullName} required maxLength={120} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("guestsChat.field.phone")}>
            <Input name="phone" defaultValue={g.phone ?? ""} inputMode="tel" />
          </Field>
          <Field label={t("guestsChat.field.email")}>
            <Input name="email" type="email" defaultValue={g.email ?? ""} />
          </Field>
          <Field label={t("guestsChat.field.nationality")} hint="BD, IN, GB…">
            <Input name="nationality" defaultValue={g.nationality ?? ""} maxLength={2} />
          </Field>
          <Field label={t("guestsChat.field.language")}>
            <NativeSelect name="language" defaultValue={g.language ?? ""}>
              <option value="">{t("guestsChat.lang.default")}</option>
              <option value="en">{t("guestsChat.lang.en")}</option>
              <option value="bn">{t("guestsChat.lang.bn")}</option>
            </NativeSelect>
          </Field>
        </div>
        <Field label={t("guestsChat.field.address")}>
          <Input name="address" defaultValue={g.address ?? ""} />
        </Field>
        <Field label={t("guestsChat.field.notes")}>
          <TextArea name="notes" defaultValue={g.notes ?? ""} maxLength={1000} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox name="isVip" defaultChecked={g.isVip} /> {t("guestsChat.field.vip")}
        </label>
      </FormDialog>

      <FormDialog
        open={messaging}
        onOpenChange={setMessaging}
        title={t("guestsChat.sendMessage")}
        description={t("guestsChat.sendHint")}
        submitLabel={t("guestsChat.send")}
        onSubmit={async (form) => {
          const res = await send(
            "POST",
            "/communication/messages",
            {
              guestId: g.id,
              bookingId: latest?.id ?? null,
              channel,
              subject: channel === "email" ? String(form.get("subject") ?? "") : null,
              body: String(form.get("body") ?? ""),
            },
            { success: t("guestsChat.queued") },
          );
          return res.ok ? null : res.message;
        }}
      >
        <Field label={t("comms.col.channel")}>
          <NativeSelect
            value={channel}
            onChange={(e) => setChannel(e.target.value as typeof channel)}
            name="channel"
          >
            <option value="sms">SMS</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="email">{t("comms.channel.email")}</option>
          </NativeSelect>
        </Field>
        {channel === "email" && (
          <Field label={t("comms.subject")}>
            <Input name="subject" required maxLength={200} />
          </Field>
        )}
        <Field label={t("comms.message")}>
          <TextArea name="body" required maxLength={2000} rows={5} />
        </Field>
      </FormDialog>
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div>{children}</div>
    </div>
  );
}

"use client";
import {
  ACCENT_HEX,
  checkSubdomain,
  SITE_ACCENTS,
  SITE_THEMES,
  THEME_INFO,
  type Localized,
  type SiteContent,
  type SiteOffer,
  type SiteRoom,
} from "@resovia/core/website";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  cn,
  formatTaka,
  Input,
  NativeSelect,
  StatusChip,
} from "@resovia/ui";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  EyeIcon,
  LockIcon,
  PlusIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import type { MessageKey } from "@/i18n";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import { Field } from "../rooms-rates/form";
import { commsError, TextArea, useFormat, useSend } from "./shared";
import type { WebsiteAdmin } from "./types";

type Patch = (fn: (c: SiteContent) => SiteContent) => void;

/* ---------------- draft state + publish bar ---------------- */

/**
 * Holds the draft being edited on one tab. Save writes the whole document with
 * the version we loaded, so two people editing at once can't overwrite each
 * other silently (the second gets "stale_version" and reloads).
 */
function useDraft(admin: WebsiteAdmin, propertyId: string) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const [content, setContent] = React.useState(admin.draft);
  const [saving, setSaving] = React.useState(false);
  const loaded = React.useRef(JSON.stringify(admin.draft));
  React.useEffect(() => {
    loaded.current = JSON.stringify(admin.draft);
    setContent(admin.draft);
  }, [admin.draft]);
  const dirty = JSON.stringify(content) !== loaded.current;
  const patch: Patch = (fn) => setContent((c) => fn(structuredClone(c)));
  const save = async () => {
    setSaving(true);
    const res = await apiSend<{ draft: SiteContent }>(
      "PUT",
      `/properties/${propertyId}/website/draft`,
      { content, expectedVersion: admin.site.version },
    );
    setSaving(false);
    if (!res.ok) {
      toast({ tone: "danger", text: commsError(t, res) });
      return false;
    }
    loaded.current = JSON.stringify(res.data.draft);
    setContent(res.data.draft);
    toast({ tone: "success", text: t("website.draftSaved") });
    router.refresh();
    return true;
  };
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  return { content, patch, dirty, saving, save };
}

function PublishBar({
  admin,
  propertyId,
  canWrite,
  dirty,
  saving,
  onSave,
}: {
  admin: WebsiteAdmin;
  propertyId: string;
  canWrite: boolean;
  dirty: boolean;
  saving: boolean;
  onSave: () => Promise<boolean>;
}) {
  const t = useT();
  const f = useFormat();
  const { send, pending } = useSend(propertyId);
  const { site } = admin;
  const publish = async () => {
    if (dirty && !(await onSave())) return;
    await send(
      "POST",
      "/website/publish",
      { live: true },
      { success: t("website.publishedToast") },
    );
  };
  return (
    <Card
      className="flex flex-wrap items-center justify-between gap-3 p-4"
      data-testid="publish-bar"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
        <StatusChip tone={site.isLive ? "success" : "neutral"}>
          {site.isLive ? t("website.live") : t("website.offline")}
        </StatusChip>
        <a
          href={site.url}
          target="_blank"
          rel="noreferrer"
          className="truncate font-medium text-primary hover:underline"
        >
          {site.url.replace(/^https?:\/\//, "")}
        </a>
        <span className="text-muted-foreground">
          {dirty
            ? t("website.unsaved")
            : !site.publishedAt
              ? t("website.neverPublished")
              : site.hasUnpublishedChanges
                ? t("website.unpublishedChanges")
                : t("website.publishedAt", { when: f.dateTime(site.publishedAt) })}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" asChild>
          <a href="/site-preview" target="_blank" rel="noreferrer">
            <EyeIcon />
            {t("website.preview")}
          </a>
        </Button>
        {canWrite && (
          <>
            {site.isLive && (
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  send(
                    "POST",
                    "/website/publish",
                    { live: false },
                    {
                      success: t("website.offlineToast"),
                    },
                  )
                }
              >
                {t("website.takeOffline")}
              </Button>
            )}
            <Button variant="outline" disabled={!dirty || saving} onClick={onSave}>
              {saving ? t("forms.saving") : t("website.saveDraft")}
            </Button>
            <Button
              disabled={pending || saving || (!dirty && !site.hasUnpublishedChanges && site.isLive)}
              onClick={publish}
            >
              {t("website.publish")}
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}

/** Both languages side by side; Bangla is first-class on the site too. */
function LocalizedField({
  label,
  value,
  onChange,
  multiline,
  disabled,
  max,
}: {
  label: string;
  value: Localized;
  onChange: (v: Localized) => void;
  multiline?: boolean;
  disabled?: boolean;
  max: number;
}) {
  const t = useT();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {(["en", "bn"] as const).map((l) => (
        <Field key={l} label={`${label} · ${t(`guestsChat.lang.${l}`)}`}>
          {multiline ? (
            <TextArea
              rows={3}
              maxLength={max}
              disabled={disabled}
              value={value[l]}
              lang={l}
              onChange={(e) => onChange({ ...value, [l]: e.target.value })}
            />
          ) : (
            <Input
              maxLength={max}
              disabled={disabled}
              value={value[l]}
              lang={l}
              onChange={(e) => onChange({ ...value, [l]: e.target.value })}
            />
          )}
        </Field>
      ))}
    </div>
  );
}

/** One URL or word per line. */
function LinesField({
  label,
  hint,
  value,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}) {
  const [text, setText] = React.useState(value.join("\n"));
  React.useEffect(() => setText(value.join("\n")), [value]);
  return (
    <Field label={label} hint={hint}>
      <TextArea
        rows={4}
        disabled={disabled}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() =>
          onChange(
            text
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
          )
        }
      />
    </Field>
  );
}

function Frame({
  admin,
  propertyId,
  canWrite,
  children,
}: {
  admin: WebsiteAdmin;
  propertyId: string;
  canWrite: boolean;
  children: (d: ReturnType<typeof useDraft>) => React.ReactNode;
}) {
  const t = useT();
  const draft = useDraft(admin, propertyId);
  return (
    <div className="flex flex-col gap-5">
      <PublishBar
        admin={admin}
        propertyId={propertyId}
        canWrite={canWrite}
        dirty={draft.dirty}
        saving={draft.saving}
        onSave={draft.save}
      />
      {!admin.bookingEngine && (
        <Banner tone="info" icon={<LockIcon />}>
          {t("website.noBookingEngine")}
        </Banner>
      )}
      {children(draft)}
    </div>
  );
}

/* ---------------- Design ---------------- */

export function DesignScreen(props: {
  admin: WebsiteAdmin;
  propertyId: string;
  canWrite: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const ro = !props.canWrite;
  return (
    <Frame {...props}>
      {({ content: c, patch }) => (
        <div className="grid gap-5 xl:grid-cols-2">
          <Card className="flex flex-col gap-4 p-5">
            <h2 className="font-semibold">{t("website.theme")}</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              {SITE_THEMES.map((theme) => (
                <button
                  key={theme}
                  type="button"
                  disabled={ro}
                  aria-pressed={c.theme === theme}
                  onClick={() =>
                    patch((d) => ({ ...d, theme, accent: THEME_INFO[theme].defaultAccent }))
                  }
                  className={cn(
                    "flex flex-col gap-2 rounded-xl border p-3 text-left transition-colors",
                    c.theme === theme ? "border-primary ring-2 ring-primary/30" : "hover:bg-muted",
                  )}
                >
                  <ThemeThumb theme={theme} accent={ACCENT_HEX[c.accent]} />
                  <span className="text-sm font-medium">{THEME_INFO[theme].label[f.locale]}</span>
                </button>
              ))}
            </div>
            <div>
              <div className="mb-2 text-sm font-medium">{t("website.accent")}</div>
              <div className="flex flex-wrap gap-2">
                {SITE_ACCENTS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    disabled={ro}
                    aria-label={t(`website.accents.${a}`)}
                    aria-pressed={c.accent === a}
                    onClick={() => patch((d) => ({ ...d, accent: a }))}
                    className={cn(
                      "grid size-9 place-items-center rounded-full text-white ring-offset-2",
                      c.accent === a && "ring-2 ring-foreground/40",
                    )}
                    style={{ background: ACCENT_HEX[a] }}
                  >
                    {c.accent === a && <CheckIcon className="size-4" />}
                  </button>
                ))}
              </div>
            </div>
            <LocalizedField
              label={t("website.tagline")}
              value={c.tagline}
              max={120}
              disabled={ro}
              onChange={(v) => patch((d) => ({ ...d, tagline: v }))}
            />
          </Card>
          <Card className="flex flex-col gap-4 p-5">
            <h2 className="font-semibold">{t("website.images")}</h2>
            <p className="text-sm text-muted-foreground">{t("website.imagesHint")}</p>
            <Field label={t("website.heroImage")}>
              <Input
                type="url"
                disabled={ro}
                value={c.heroImageUrl ?? ""}
                placeholder="https://"
                onChange={(e) => patch((d) => ({ ...d, heroImageUrl: e.target.value || null }))}
              />
            </Field>
            <Field label={t("website.logo")}>
              <Input
                type="url"
                disabled={ro}
                value={c.logoUrl ?? ""}
                placeholder="https://"
                onChange={(e) => patch((d) => ({ ...d, logoUrl: e.target.value || null }))}
              />
            </Field>
            <LinesField
              label={t("website.gallery")}
              hint={t("website.oneUrlPerLine")}
              disabled={ro}
              value={c.gallery}
              onChange={(v) => patch((d) => ({ ...d, gallery: v }))}
            />
          </Card>
          <Card className="flex flex-col gap-4 p-5">
            <h2 className="font-semibold">{t("website.contactBlock")}</h2>
            <Field label={t("website.whatsapp")} hint={t("website.whatsappHint")}>
              <Input
                disabled={ro}
                value={c.whatsapp ?? ""}
                placeholder="+8801…"
                onChange={(e) => patch((d) => ({ ...d, whatsapp: e.target.value || null }))}
              />
            </Field>
            <Field label={t("website.mapUrl")} hint={t("website.mapHint")}>
              <Input
                type="url"
                disabled={ro}
                value={c.mapUrl ?? ""}
                placeholder="https://"
                onChange={(e) => patch((d) => ({ ...d, mapUrl: e.target.value || null }))}
              />
            </Field>
            <LinesField
              label={t("website.amenities")}
              hint={t("website.onePerLine")}
              disabled={ro}
              value={c.amenities}
              onChange={(v) => patch((d) => ({ ...d, amenities: v }))}
            />
          </Card>
          <Card className="flex flex-col gap-4 p-5">
            <h2 className="font-semibold">{t("website.seo")}</h2>
            <Field label={t("website.seoTitle")}>
              <Input
                maxLength={70}
                disabled={ro}
                value={c.seo.title}
                onChange={(e) => patch((d) => ({ ...d, seo: { ...d.seo, title: e.target.value } }))}
              />
            </Field>
            <Field label={t("website.seoDescription")}>
              <TextArea
                rows={3}
                maxLength={160}
                disabled={ro}
                value={c.seo.description}
                onChange={(e) =>
                  patch((d) => ({ ...d, seo: { ...d.seo, description: e.target.value } }))
                }
              />
            </Field>
          </Card>
        </div>
      )}
    </Frame>
  );
}

/** A tiny sketch of each theme's layout, drawn with the chosen accent. */
function ThemeThumb({ theme, accent }: { theme: string; accent: string }) {
  return (
    <div
      className={cn(
        "flex h-20 flex-col gap-1 overflow-hidden rounded-lg border p-1.5",
        theme === "heritage" ? "bg-[#faf6ef]" : "bg-white",
      )}
    >
      {theme === "coastal" && (
        <div
          className="h-9 rounded"
          style={{ background: `linear-gradient(135deg, ${accent}, #7dd3c0)` }}
        />
      )}
      {theme === "heritage" && (
        <div
          className="flex h-9 items-center justify-center rounded border-2"
          style={{ borderColor: accent }}
        >
          <div className="h-1.5 w-10 rounded" style={{ background: accent }} />
        </div>
      )}
      {theme === "minimal" && (
        <div className="flex h-9 flex-col justify-center gap-1 px-1">
          <div className="h-1.5 w-12 rounded bg-slate-800" />
          <div className="h-1 w-8 rounded" style={{ background: accent }} />
        </div>
      )}
      <div className="grid flex-1 grid-cols-3 gap-1">
        {[0, 1, 2].map((i) => (
          <div key={i} className={cn("rounded", theme === "minimal" ? "border" : "bg-slate-100")} />
        ))}
      </div>
    </div>
  );
}

/* ---------------- Homepage sections ---------------- */

export function SectionsScreen(props: {
  admin: WebsiteAdmin;
  propertyId: string;
  canWrite: boolean;
}) {
  const t = useT();
  const ro = !props.canWrite;
  return (
    <Frame {...props}>
      {({ content: c, patch }) => (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">{t("website.sectionsHint")}</p>
          {c.sections.map((s, i) => {
            const move = (dir: -1 | 1) =>
              patch((d) => {
                const j = i + dir;
                if (j < 1 || j >= d.sections.length) return d;
                [d.sections[i], d.sections[j]] = [d.sections[j]!, d.sections[i]!];
                return d;
              });
            return (
              <Card
                key={s.kind}
                className="flex flex-col gap-4 p-5"
                data-testid={`section-${s.kind}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 font-semibold">
                    <Checkbox
                      checked={s.visible}
                      disabled={ro || s.kind === "hero"}
                      onCheckedChange={(v) =>
                        patch((d) => {
                          d.sections[i]!.visible = v === true;
                          return d;
                        })
                      }
                    />
                    {t(`website.section.${s.kind}`)}
                  </label>
                  {s.kind !== "hero" && !ro && (
                    <div className="flex gap-1">
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("website.moveUp")}
                        disabled={i <= 1}
                        onClick={() => move(-1)}
                      >
                        <ArrowUpIcon />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("website.moveDown")}
                        disabled={i === c.sections.length - 1}
                        onClick={() => move(1)}
                      >
                        <ArrowDownIcon />
                      </Button>
                    </div>
                  )}
                </div>
                <p className="-mt-2 text-xs text-muted-foreground">
                  {t(`website.sectionHint.${s.kind}`)}
                </p>
                {s.visible && (
                  <>
                    <LocalizedField
                      label={t("website.sectionTitle")}
                      value={s.title}
                      max={120}
                      disabled={ro}
                      onChange={(v) =>
                        patch((d) => {
                          d.sections[i]!.title = v;
                          return d;
                        })
                      }
                    />
                    <LocalizedField
                      label={t("website.sectionText")}
                      value={s.text}
                      max={1500}
                      multiline
                      disabled={ro}
                      onChange={(v) =>
                        patch((d) => {
                          d.sections[i]!.text = v;
                          return d;
                        })
                      }
                    />
                  </>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </Frame>
  );
}

/* ---------------- Rooms & offers ---------------- */

const roomEntry = (c: SiteContent, id: string): SiteRoom =>
  c.rooms.find((r) => r.roomTypeId === id) ?? {
    roomTypeId: id,
    visible: true,
    description: { en: "", bn: "" },
    imageUrls: [],
    amenities: [],
  };

const withRoom = (d: SiteContent, id: string, fn: (r: SiteRoom) => void): SiteContent => {
  const existing = d.rooms.find((r) => r.roomTypeId === id);
  const r = existing ?? roomEntry(d, id);
  fn(r);
  if (!existing) d.rooms.push(r);
  return d;
};

export function RoomsOffersScreen(props: {
  admin: WebsiteAdmin;
  propertyId: string;
  canWrite: boolean;
}) {
  const t = useT();
  const ro = !props.canWrite;
  const { roomTypes, promoCodes } = props.admin;
  return (
    <Frame {...props}>
      {({ content: c, patch }) => (
        <div className="flex flex-col gap-6">
          <section className="flex flex-col gap-3">
            <div>
              <h2 className="font-semibold">{t("website.roomsOnSite")}</h2>
              <p className="text-sm text-muted-foreground">{t("website.roomsHint")}</p>
            </div>
            {roomTypes.length === 0 && (
              <Card className="p-6 text-sm text-muted-foreground">
                {t("website.noRoomTypes")}{" "}
                <Link href="/rooms" className="text-primary hover:underline">
                  {t("website.addRoomTypes")}
                </Link>
              </Card>
            )}
            {roomTypes.map((rt) => {
              const r = roomEntry(c, rt.id);
              return (
                <Card key={rt.id} className="flex flex-col gap-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-semibold">
                      <Checkbox
                        checked={r.visible}
                        disabled={ro}
                        onCheckedChange={(v) =>
                          patch((d) => withRoom(d, rt.id, (x) => void (x.visible = v === true)))
                        }
                      />
                      {rt.name}
                    </label>
                    <span className="text-sm text-muted-foreground">
                      {t("website.fromRate", { rate: formatTaka(rt.baseRate) })} ·{" "}
                      {t("website.sleeps", { n: rt.maxOccupancy })}
                    </span>
                  </div>
                  {r.visible && (
                    <>
                      <LocalizedField
                        label={t("website.roomDescription")}
                        value={
                          r.description.en || r.description.bn
                            ? r.description
                            : { en: rt.description ?? "", bn: "" }
                        }
                        max={1500}
                        multiline
                        disabled={ro}
                        onChange={(v) =>
                          patch((d) => withRoom(d, rt.id, (x) => void (x.description = v)))
                        }
                      />
                      <div className="grid gap-3 sm:grid-cols-2">
                        <LinesField
                          label={t("website.roomPhotos")}
                          hint={t("website.oneUrlPerLine")}
                          disabled={ro}
                          value={r.imageUrls}
                          onChange={(v) =>
                            patch((d) => withRoom(d, rt.id, (x) => void (x.imageUrls = v)))
                          }
                        />
                        <LinesField
                          label={t("website.amenities")}
                          hint={t("website.roomAmenitiesHint")}
                          disabled={ro}
                          value={r.amenities.length ? r.amenities : rt.amenities}
                          onChange={(v) =>
                            patch((d) => withRoom(d, rt.id, (x) => void (x.amenities = v)))
                          }
                        />
                      </div>
                    </>
                  )}
                </Card>
              );
            })}
          </section>
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="font-semibold">{t("website.offers")}</h2>
                <p className="text-sm text-muted-foreground">{t("website.offersHint")}</p>
              </div>
              {!ro && c.offers.length < 12 && (
                <Button
                  variant="outline"
                  onClick={() =>
                    patch((d) => {
                      d.offers.push(newOffer(d.offers));
                      return d;
                    })
                  }
                >
                  <PlusIcon />
                  {t("website.addOffer")}
                </Button>
              )}
            </div>
            {c.offers.length === 0 && (
              <Card className="p-6 text-sm text-muted-foreground">{t("website.noOffers")}</Card>
            )}
            {c.offers.map((o, i) => {
              const set = (fn: (x: SiteOffer) => void) =>
                patch((d) => {
                  fn(d.offers[i]!);
                  return d;
                });
              return (
                <Card key={o.id} className="flex flex-col gap-4 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 font-semibold">
                      <Checkbox
                        checked={o.visible}
                        disabled={ro}
                        onCheckedChange={(v) => set((x) => void (x.visible = v === true))}
                      />
                      {o.title.en || o.title.bn || t("website.newOffer")}
                    </label>
                    {!ro && (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={t("website.removeOffer")}
                        onClick={() =>
                          patch((d) => {
                            d.offers.splice(i, 1);
                            return d;
                          })
                        }
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </div>
                  <LocalizedField
                    label={t("website.offerTitle")}
                    value={o.title}
                    max={120}
                    disabled={ro}
                    onChange={(v) => set((x) => void (x.title = v))}
                  />
                  <LocalizedField
                    label={t("website.offerText")}
                    value={o.text}
                    max={1500}
                    multiline
                    disabled={ro}
                    onChange={(v) => set((x) => void (x.text = v))}
                  />
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label={t("website.promoCode")} hint={t("website.promoHint")}>
                      <NativeSelect
                        disabled={ro}
                        value={o.promoCode ?? ""}
                        onChange={(e) => set((x) => void (x.promoCode = e.target.value || null))}
                      >
                        <option value="">{t("website.noPromo")}</option>
                        {promoCodes.map((p) => (
                          <option key={p} value={p}>
                            {p}
                          </option>
                        ))}
                      </NativeSelect>
                    </Field>
                    <Field label={t("website.validUntil")}>
                      <Input
                        type="date"
                        disabled={ro}
                        value={o.validUntil ?? ""}
                        onChange={(e) => set((x) => void (x.validUntil = e.target.value || null))}
                      />
                    </Field>
                    <Field label={t("website.offerImage")}>
                      <Input
                        type="url"
                        disabled={ro}
                        placeholder="https://"
                        value={o.imageUrl ?? ""}
                        onChange={(e) => set((x) => void (x.imageUrl = e.target.value || null))}
                      />
                    </Field>
                  </div>
                </Card>
              );
            })}
          </section>
        </div>
      )}
    </Frame>
  );
}

const newOffer = (existing: SiteOffer[]): SiteOffer => {
  let n = existing.length + 1;
  while (existing.some((o) => o.id === `offer-${n}`)) n += 1;
  return {
    id: `offer-${n}`,
    title: { en: "", bn: "" },
    text: { en: "", bn: "" },
    promoCode: null,
    imageUrl: null,
    validUntil: null,
    visible: true,
  };
};

/* ---------------- Domain ---------------- */

export function DomainScreen({
  admin,
  propertyId,
  canWrite,
}: {
  admin: WebsiteAdmin;
  propertyId: string;
  canWrite: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const toast = useToast();
  const { send, pending } = useSend(propertyId);
  const { site } = admin;
  const [sub, setSub] = React.useState(site.subdomain);
  const [domain, setDomain] = React.useState(site.customDomain ?? "");
  const subProblem = sub === site.subdomain ? null : checkSubdomain(sub);
  const copy = (v: string) =>
    navigator.clipboard
      .writeText(v)
      .then(() => toast({ tone: "success", text: t("website.copied") }));

  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col gap-4 p-5">
        <div>
          <h2 className="font-semibold">{t("website.subdomain")}</h2>
          <p className="text-sm text-muted-foreground">{t("website.subdomainHint")}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex items-center overflow-hidden rounded-lg border bg-card focus-within:ring-[3px] focus-within:ring-ring/40">
            <input
              aria-label={t("website.subdomain")}
              className="w-56 bg-transparent px-3 py-2 text-sm outline-none"
              value={sub}
              disabled={!canWrite}
              maxLength={40}
              onChange={(e) => setSub(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
            />
            <span className="border-l bg-muted px-3 py-2 text-sm text-muted-foreground">
              .{admin.rootDomain}
            </span>
          </div>
          {canWrite && (
            <Button
              disabled={pending || sub === site.subdomain || subProblem !== null}
              onClick={() =>
                send(
                  "PUT",
                  "/website/subdomain",
                  { subdomain: sub },
                  { success: t("guestsChat.saved") },
                )
              }
            >
              {t("forms.save")}
            </Button>
          )}
        </div>
        {subProblem && (
          <p className="text-sm text-danger">
            {t(`website.subProblem.${subProblem}` as MessageKey)}
          </p>
        )}
        <a
          href={site.subdomainUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex w-fit items-center gap-1 text-sm text-primary hover:underline"
        >
          {site.subdomainUrl}
          <ExternalLinkIcon className="size-3.5" />
        </a>
      </Card>

      <Card className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-semibold">{t("website.customDomain")}</h2>
            <p className="text-sm text-muted-foreground">{t("website.customDomainHint")}</p>
          </div>
          {site.customDomain && (
            <StatusChip tone={site.domainVerified ? "success" : "warning"}>
              {site.domainVerified ? t("website.verified") : t("website.notVerified")}
            </StatusChip>
          )}
        </div>
        {!admin.customDomainInPlan ? (
          <Banner tone="info" icon={<LockIcon />}>
            {t("website.customDomainPlan", { plan: admin.customDomainPlan })}{" "}
            <Link href="/billing" className="font-medium text-primary hover:underline">
              {t("placeholder.upgrade")}
            </Link>
          </Banner>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-2">
              <Field label={t("website.domainName")} className="w-72">
                <Input
                  value={domain}
                  disabled={!canWrite}
                  placeholder="www.yourhotel.com"
                  onChange={(e) => setDomain(e.target.value.trim().toLowerCase())}
                />
              </Field>
              {canWrite && (
                <>
                  <Button
                    disabled={pending || !domain || domain === site.customDomain}
                    onClick={() =>
                      send("PUT", "/website/domain", { domain }, { success: t("guestsChat.saved") })
                    }
                  >
                    {t("forms.save")}
                  </Button>
                  {site.customDomain && (
                    <Button
                      variant="ghost"
                      disabled={pending}
                      onClick={() => {
                        setDomain("");
                        void send(
                          "PUT",
                          "/website/domain",
                          { domain: null },
                          {
                            success: t("website.domainRemoved"),
                          },
                        );
                      }}
                    >
                      {t("website.removeDomain")}
                    </Button>
                  )}
                </>
              )}
            </div>
            {site.customDomain && site.verification && (
              <div className="flex flex-col gap-3">
                <p className="text-sm">{t("website.dnsIntro")}</p>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">{t("website.dnsType")}</th>
                        <th className="px-3 py-2 font-medium">{t("website.dnsName")}</th>
                        <th className="px-3 py-2 font-medium">{t("website.dnsValue")}</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono text-xs">
                      {[
                        {
                          type: "TXT",
                          name: site.verification.name,
                          value: site.verification.value,
                        },
                        { type: "CNAME", name: site.customDomain, value: admin.cnameTarget },
                      ].map((r) => (
                        <tr key={r.type} className="border-b last:border-0">
                          <td className="px-3 py-2">{r.type}</td>
                          <td className="px-3 py-2 break-all">{r.name}</td>
                          <td className="px-3 py-2">
                            <span className="inline-flex items-center gap-1 break-all">
                              {r.value}
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={t("website.copy")}
                                onClick={() => copy(r.value)}
                              >
                                <CopyIcon />
                              </Button>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted-foreground">{t("website.dnsApex")}</p>
                <div className="flex flex-wrap items-center gap-3">
                  {canWrite && (
                    <Button
                      variant="outline"
                      disabled={pending}
                      onClick={async () => {
                        const res = await send<{ verified: boolean }>(
                          "POST",
                          "/website/domain/verify",
                        );
                        if (res.ok)
                          toast({
                            tone: res.data.verified ? "success" : "danger",
                            text: res.data.verified
                              ? t("website.verifiedToast")
                              : t("website.notFoundYet"),
                          });
                      }}
                    >
                      <ShieldCheckIcon />
                      {t("website.checkDns")}
                    </Button>
                  )}
                  {site.domainCheckedAt && (
                    <span className="text-xs text-muted-foreground">
                      {t("website.lastChecked", { when: f.dateTime(site.domainCheckedAt) })}
                    </span>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

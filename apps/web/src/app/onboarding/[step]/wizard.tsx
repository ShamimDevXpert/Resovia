"use client";
import { hardNavigate } from "@/lib/navigation";
import {
  PLAN_LABELS,
  PROPERTY_TYPES,
  ROLE_KEYS,
  ROLE_LABELS,
  suggestPlan,
  type PropertyType,
  type RoleKey,
} from "@resovia/core";
import { Badge, Button, cn, Input, Label, NativeSelect, StatusChip } from "@resovia/ui";
import {
  Building,
  Building2,
  Check,
  Copy,
  Hotel,
  House,
  Palmtree,
  UtensilsCrossed,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Field, FormError } from "@/components/auth/field";
import { useLocale, useT } from "@/i18n/client";
import type { MeProperty } from "@/lib/session";
import { ONBOARDING_STEPS, type OnboardingStep } from "./steps";

const TYPE_ICONS: Record<PropertyType, React.ComponentType<{ className?: string }>> = {
  home: House,
  guesthouse: Building,
  hotel: Hotel,
  resort: Palmtree,
  restaurant: UtensilsCrossed,
  hotel_group: Building2,
};

const TIMEZONES = [
  "Asia/Dhaka",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "Asia/Dubai",
  "Asia/Singapore",
  "UTC",
];

async function saveStep(propertyId: string, body: Record<string, unknown>) {
  const res = await fetch(`/api/v1/properties/${propertyId}/onboarding`, {
    method: "PATCH",
    headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error?.message ?? "Could not save.");
  return json;
}

export function Wizard({ step, property }: { step: OnboardingStep; property: MeProperty }) {
  const t = useT();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const index = ONBOARDING_STEPS.indexOf(step);
  const go = (s: OnboardingStep) => router.push(`/onboarding/${s}`);

  async function run(fn: () => Promise<void>) {
    setSaving(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <ol className="flex gap-2" aria-label="Progress">
        {ONBOARDING_STEPS.map((s, i) => (
          <li
            key={s}
            className={cn("h-1.5 flex-1 rounded-full", i <= index ? "bg-primary" : "bg-muted")}
          />
        ))}
      </ol>
      <div className="rounded-2xl border bg-card p-6 shadow-xs">
        {step === "type" && (
          <TypeStep
            property={property}
            saving={saving}
            onSubmit={(type) =>
              run(async () => {
                await saveStep(property.id, { step: "type", type });
                go("details");
              })
            }
          />
        )}
        {step === "details" && (
          <DetailsStep
            property={property}
            saving={saving}
            onBack={() => go("type")}
            onSubmit={(body) =>
              run(async () => {
                await saveStep(property.id, { step: "details", ...body });
                go("settings");
              })
            }
          />
        )}
        {step === "settings" && (
          <SettingsStep
            property={property}
            saving={saving}
            onBack={() => go("details")}
            onSubmit={(body) =>
              run(async () => {
                await saveStep(property.id, { step: "settings", ...body });
                go("invite");
              })
            }
          />
        )}
        {step === "invite" && (
          <InviteStep
            saving={saving}
            onBack={() => go("settings")}
            onFinish={() =>
              run(async () => {
                const res = await fetch(`/api/v1/properties/${property.id}/onboarding/complete`, {
                  method: "POST",
                });
                if (!res.ok) throw new Error("Could not finish onboarding.");
                hardNavigate("/dashboard");
              })
            }
          />
        )}
        <div className="mt-4">
          <FormError message={error} />
        </div>
      </div>
      <p className="text-center text-xs text-muted-foreground">{t("app.tagline")}</p>
    </div>
  );
}

function TypeStep({
  property,
  saving,
  onSubmit,
}: {
  property: MeProperty;
  saving: boolean;
  onSubmit: (t: PropertyType) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [type, setType] = useState<PropertyType>(property.type);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(type);
      }}
      className="flex flex-col gap-5"
    >
      <h2 className="text-lg font-semibold">{t("onboarding.type.title")}</h2>
      <div role="radiogroup" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {PROPERTY_TYPES.map((pt) => {
          const Icon = TYPE_ICONS[pt];
          const selected = pt === type;
          return (
            <button
              key={pt}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setType(pt)}
              className={cn(
                "flex flex-col items-start gap-2 rounded-xl border p-4 text-left transition-colors",
                selected ? "border-primary bg-primary/5 ring-2 ring-primary/30" : "hover:bg-muted",
              )}
            >
              <span className="flex w-full items-center justify-between">
                <Icon className="size-5 text-primary" />
                {selected && <Check className="size-4 text-primary" />}
              </span>
              <span className="font-medium">{t(`onboarding.types.${pt}`)}</span>
              <span className="text-xs text-muted-foreground">
                {t(`onboarding.typeHints.${pt}`)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between gap-3">
        <StatusChip tone="primary" data-testid="suggested-plan">
          {t("onboarding.type.suggested", { plan: PLAN_LABELS[suggestPlan(type)][locale] })}
        </StatusChip>
        <Button type="submit" disabled={saving}>
          {t("onboarding.next")}
        </Button>
      </div>
    </form>
  );
}

function DetailsStep({
  property,
  saving,
  onBack,
  onSubmit,
}: {
  property: MeProperty;
  saving: boolean;
  onBack: () => void;
  onSubmit: (b: Record<string, unknown>) => void;
}) {
  const t = useT();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onSubmit({
          name: String(f.get("name")),
          address: String(f.get("address") || "") || undefined,
          city: String(f.get("city") || "") || undefined,
          phone: String(f.get("phone") || "") || undefined,
          email: String(f.get("email") || "") || undefined,
          roomCount: Number(f.get("roomCount") || 0),
        });
      }}
      className="flex flex-col gap-4"
    >
      <h2 className="text-lg font-semibold">{t("onboarding.details.title")}</h2>
      <Field
        id="name"
        label={t("onboarding.details.name")}
        defaultValue={property.name}
        required
        minLength={2}
      />
      <Field
        id="address"
        label={t("onboarding.details.address")}
        defaultValue={property.address ?? ""}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="city" label={t("onboarding.details.city")} defaultValue={property.city ?? ""} />
        <Field
          id="roomCount"
          label={t("onboarding.details.rooms")}
          type="number"
          min={0}
          max={5000}
          defaultValue={property.roomCount || ""}
          required
        />
        <Field
          id="phone"
          label={t("onboarding.details.phone")}
          type="tel"
          defaultValue={property.phone ?? ""}
        />
        <Field
          id="email"
          label={t("onboarding.details.email")}
          type="email"
          defaultValue={property.email ?? ""}
        />
      </div>
      <StepNav saving={saving} onBack={onBack} />
    </form>
  );
}

function SettingsStep({
  property,
  saving,
  onBack,
  onSubmit,
}: {
  property: MeProperty;
  saving: boolean;
  onBack: () => void;
  onSubmit: (b: Record<string, unknown>) => void;
}) {
  const t = useT();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onSubmit({
          timezone: String(f.get("timezone")),
          currency: String(f.get("currency")),
          vatBps: Math.round(Number(f.get("vat")) * 100),
          serviceChargeBps: Math.round(Number(f.get("serviceCharge")) * 100),
        });
      }}
      className="flex flex-col gap-4"
    >
      <h2 className="text-lg font-semibold">{t("onboarding.settings.title")}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="timezone">{t("onboarding.settings.timezone")}</Label>
          <NativeSelect id="timezone" name="timezone" defaultValue={property.timezone}>
            {TIMEZONES.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="currency">{t("onboarding.settings.currency")}</Label>
          <NativeSelect id="currency" name="currency" defaultValue={property.currency}>
            <option value="BDT">BDT (৳)</option>
            <option value="USD">USD ($)</option>
          </NativeSelect>
        </div>
        <Field
          id="vat"
          label={t("onboarding.settings.vat")}
          type="number"
          step="0.5"
          min={0}
          max={50}
          defaultValue={property.vatBps / 100}
          required
        />
        <Field
          id="serviceCharge"
          label={t("onboarding.settings.serviceCharge")}
          type="number"
          step="0.5"
          min={0}
          max={50}
          defaultValue={property.serviceChargeBps / 100}
          required
        />
      </div>
      <StepNav saving={saving} onBack={onBack} />
    </form>
  );
}

type SentInvite = { contact: string; role: RoleKey; url: string };

function InviteStep({
  saving,
  onBack,
  onFinish,
}: {
  saving: boolean;
  onBack: () => void;
  onFinish: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [sent, setSent] = useState<SentInvite[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function invite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const contact = String(f.get("contact")).trim();
    const role = String(f.get("role")) as RoleKey;
    setSending(true);
    setError(null);
    const res = await fetch("/api/v1/invites", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify(
        contact.includes("@") ? { email: contact, role } : { phone: contact, role },
      ),
    });
    const json = await res.json().catch(() => null);
    setSending(false);
    if (!res.ok) return setError(json?.error?.message ?? "Could not send the invite.");
    setSent((s) => [...s, { contact, role, url: json.inviteUrl }]);
    form.reset();
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-lg font-semibold">{t("onboarding.invite.title")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t("onboarding.invite.description")}</p>
      </div>
      <form onSubmit={invite} className="grid items-end gap-3 sm:grid-cols-[1fr_200px_auto]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="contact">{t("onboarding.invite.contact")}</Label>
          <Input
            id="contact"
            name="contact"
            required
            placeholder="01XXXXXXXXX / name@example.com"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="role">{t("onboarding.invite.role")}</Label>
          <NativeSelect id="role" name="role" defaultValue="front_desk">
            {ROLE_KEYS.filter((r) => r !== "owner").map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r][locale]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button type="submit" variant="outline" disabled={sending}>
          {t("onboarding.invite.send")}
        </Button>
      </form>
      <FormError message={error} />
      {sent.length > 0 && (
        <ul className="divide-y rounded-xl border">
          {sent.map((s) => (
            <li key={s.url} className="flex items-center gap-3 px-4 py-3 text-sm">
              <span className="flex-1 truncate">{s.contact}</span>
              <Badge>{ROLE_LABELS[s.role][locale]}</Badge>
              <StatusChip tone="success" icon={<Check />}>
                {t("onboarding.invite.sent")}
              </StatusChip>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => navigator.clipboard.writeText(s.url)}
              >
                <Copy /> {t("onboarding.invite.copy")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-between">
        <Button type="button" variant="ghost" onClick={onBack}>
          {t("onboarding.back")}
        </Button>
        <Button type="button" onClick={onFinish} disabled={saving}>
          {t("onboarding.finish")}
        </Button>
      </div>
    </div>
  );
}

function StepNav({ saving, onBack }: { saving: boolean; onBack: () => void }) {
  const t = useT();
  return (
    <div className="mt-2 flex justify-between">
      <Button type="button" variant="ghost" onClick={onBack}>
        {t("onboarding.back")}
      </Button>
      <Button type="submit" disabled={saving}>
        {t("onboarding.next")}
      </Button>
    </div>
  );
}

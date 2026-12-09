"use client";
import { STATIONS, type KdsStatus } from "@resovia/core/restaurant";
import { Button, cn, StatusChip } from "@resovia/ui";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useT } from "@/i18n/client";
import { useToast } from "../bookings/toast";
import { apiSend } from "../rooms-rates/client-api";
import {
  dish,
  kdsLabel,
  KDS_TONE,
  LiveDot,
  rbError,
  typeLabel,
  useL,
  useRestaurantLive,
} from "./shared";
import type { Kds, KdsTicket } from "./types";

const SOUND_KEY = "resovia.kds.sound";

/** A short two-note chime, made in the browser (no audio file to load). */
function chime(ctx: AudioContext) {
  const now = ctx.currentTime;
  [880, 1320].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + i * 0.18);
    gain.gain.exponentialRampToValueAtTime(0.3, now + i * 0.18 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.18 + 0.35);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + i * 0.18);
    osc.stop(now + i * 0.18 + 0.4);
  });
}

type Props = {
  propertyId: string;
  data: Kds;
  canBump: boolean;
  /** Station filter link without the station, e.g. `/restaurant/kitchen?station=`. */
  stationHref: string;
  /** `&outlet=<id>` or "". */
  outletParam: string;
};

export function KdsScreen({ propertyId, data, canBump, stationHref, outletParam }: Props) {
  const t = useT();
  const l = useL();
  const router = useRouter();
  const toast = useToast();
  const connected = useRestaurantLive(propertyId);
  const audio = React.useRef<AudioContext | null>(null);
  const [sound, setSound] = React.useState(false);
  const [fresh, setFresh] = React.useState<Set<string>>(new Set());
  const seen = React.useRef<Set<string> | null>(null);

  // Sound is on when the outlet allows it and this screen turned it on (browsers need a tap first).
  React.useEffect(() => {
    if (data.outlet.kdsSound && localStorage.getItem(SOUND_KEY) === "on") setSound(true);
  }, [data.outlet.kdsSound]);

  const toggleSound = async () => {
    if (sound) {
      setSound(false);
      localStorage.setItem(SOUND_KEY, "off");
      return;
    }
    audio.current ??= new AudioContext();
    await audio.current.resume();
    chime(audio.current);
    setSound(true);
    localStorage.setItem(SOUND_KEY, "on");
  };

  // A ticket nobody has seen yet: chime once and highlight it for a few seconds.
  const queuedIds = data.columns.queued.flatMap((x) => x.items.map((i) => i.id));
  const queuedKey = queuedIds.join(",");
  React.useEffect(() => {
    const now = new Set(queuedKey ? queuedKey.split(",") : []);
    const before = seen.current;
    seen.current = new Set([...(before ?? []), ...now]);
    if (!before) return;
    const added = [...now].filter((id) => !before.has(id));
    if (added.length === 0) return;
    setFresh(new Set(added));
    if (sound && audio.current) {
      void audio.current.resume().then(() => chime(audio.current!));
    }
    const timer = setTimeout(() => setFresh(new Set()), 8000);
    return () => clearTimeout(timer);
  }, [queuedKey, sound]);

  const bump = async (itemId: string, direction: "next" | "back") => {
    const res = await apiSend("POST", `/properties/${propertyId}/restaurant/items/${itemId}/bump`, {
      direction,
    });
    if (!res.ok) toast({ tone: "danger", text: rbError(t, res) });
    router.refresh();
  };

  const columns: { key: "queued" | "preparing" | "ready"; tickets: KdsTicket[] }[] = [
    { key: "queued", tickets: data.columns.queued },
    { key: "preparing", tickets: data.columns.preparing },
    { key: "ready", tickets: data.columns.ready },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav
          className="inline-flex rounded-xl bg-muted p-1"
          aria-label={t("restaurant.kds.station")}
        >
          {(["all", ...STATIONS] as const).map((s) => (
            <Link
              key={s}
              href={`${stationHref}${s}${outletParam}`}
              aria-current={data.station === s ? "page" : undefined}
              className={cn(
                "rounded-lg px-4 py-1.5 text-sm font-medium",
                data.station === s ? "bg-card shadow-sm" : "text-muted-foreground",
              )}
            >
              {t(`restaurant.kds.${s}`)}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-3">
          <LiveDot connected={connected} t={t} />
          {data.outlet.kdsSound && (
            <Button variant="outline" size="sm" onClick={toggleSound} aria-pressed={sound}>
              {sound ? <Volume2Icon /> : <VolumeXIcon />}
              {sound ? t("restaurant.kds.soundOn") : t("restaurant.kds.soundOff")}
            </Button>
          )}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {columns.map((col) => (
          <section
            key={col.key}
            className="flex min-h-64 flex-col gap-3 rounded-2xl bg-muted/50 p-3"
            data-testid={`kds-${col.key}`}
          >
            <h2 className="flex items-center justify-between px-1 text-sm font-semibold">
              {kdsLabel(col.key, l)}
              <span className="rounded-full bg-card px-2 text-xs tabular-nums">
                {col.tickets.length}
              </span>
            </h2>
            {col.tickets.length === 0 && (
              <p className="px-1 py-6 text-center text-sm text-muted-foreground">
                {t("restaurant.kds.empty")}
              </p>
            )}
            {col.tickets.map((ticket) => (
              <article
                key={`${ticket.orderId}:${col.key}`}
                className={cn(
                  "flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs",
                  ticket.items.some((i) => fresh.has(i.id)) && "ring-2 ring-accent",
                  ticket.minutes >= 20 && col.key !== "ready" && "border-danger/50",
                )}
              >
                <header className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">
                      {ticket.table ??
                        (ticket.room
                          ? t("restaurant.roomN", { n: ticket.room })
                          : typeLabel(ticket.type, l))}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {ticket.code}
                      {ticket.guestName ? ` · ${ticket.guestName}` : ""}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 text-xs tabular-nums",
                      ticket.minutes >= 20 ? "text-danger" : "text-muted-foreground",
                    )}
                  >
                    <ClockIcon className="size-3" />
                    {t("restaurant.pos.minutes", { n: ticket.minutes })}
                  </span>
                </header>
                {ticket.note && (
                  <p className="text-xs italic text-muted-foreground">{ticket.note}</p>
                )}
                <ul className="flex flex-col gap-1.5">
                  {ticket.items.map((i) => (
                    <li key={i.id} className="flex items-center gap-2 text-sm">
                      <span className="w-6 shrink-0 font-semibold tabular-nums">{i.quantity}×</span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{dish(i, l)}</p>
                        {(i.modifiers.length > 0 || i.note) && (
                          <p className="text-xs text-muted-foreground">
                            {[...i.modifiers.map((m) => m.name), i.note]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                      </div>
                      {data.station === "all" && i.station === "bar" && (
                        <StatusChip tone="accent">{t("restaurant.kds.bar")}</StatusChip>
                      )}
                      {canBump && (
                        <div className="flex gap-1">
                          {col.key !== "queued" && (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={t("restaurant.kds.back", { item: i.name })}
                              onClick={() => bump(i.id, "back")}
                            >
                              <ChevronLeftIcon />
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant={col.key === "ready" ? "outline" : "default"}
                            aria-label={t("restaurant.kds.bumpItem", { item: i.name })}
                            onClick={() => bump(i.id, "next")}
                          >
                            {t(nextLabel(i.kdsStatus))}
                            <ChevronRightIcon />
                          </Button>
                        </div>
                      )}
                      {!canBump && (
                        <StatusChip tone={KDS_TONE[i.kdsStatus]}>
                          {kdsLabel(i.kdsStatus, l)}
                        </StatusChip>
                      )}
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

const nextLabel = (s: KdsStatus) =>
  s === "queued"
    ? ("restaurant.kds.start" as const)
    : s === "preparing"
      ? ("restaurant.kds.ready" as const)
      : ("restaurant.kds.served" as const);

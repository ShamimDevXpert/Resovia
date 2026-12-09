import { ACCENT_HEX, type SiteSection } from "@resovia/core/website";
import { cn, formatTaka } from "@resovia/ui";
import {
  BedDoubleIcon,
  MailIcon,
  MapPinIcon,
  MessageCircleIcon,
  PhoneIcon,
  UsersIcon,
} from "lucide-react";
import type { PublicSiteData } from "@/components/comms/types";
import type { T } from "@/i18n";
import { LangSwitch } from "./lang-switch";
import { pick, THEME } from "./site-theme";

export { pick, THEME };

export type SiteProps = {
  data: PublicSiteData;
  t: T;
  locale: "en" | "bn";
  /** Path prefix for links inside the site: "" on its own host, /site/<kind>/<name> otherwise. */
  base: string;
};

export function SiteChrome({
  data,
  t,
  locale,
  base,
  children,
}: SiteProps & { children: React.ReactNode }) {
  const c = data.content;
  const theme = THEME[c.theme];
  const accent = ACCENT_HEX[c.accent];
  const wa = c.whatsapp?.replace(/^\+/, "");
  return (
    <div
      className={cn("min-h-dvh", theme.page)}
      style={{ ["--site-accent" as string]: accent }}
      lang={locale}
    >
      <header className="sticky top-0 z-20 border-b border-black/5 bg-white/85 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
          <a href={base || "/"} className="flex min-w-0 items-center gap-2">
            {c.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.logoUrl} alt="" className="h-9 w-auto max-w-32 object-contain" />
            ) : null}
            <span className={cn("truncate text-lg", theme.heading)}>{data.property.name}</span>
          </a>
          <nav className="flex items-center gap-4 text-sm">
            <a href={`${base}/#rooms`} className="hidden hover:underline sm:inline">
              {t("site.nav.rooms")}
            </a>
            <a href={`${base}/#contact`} className="hidden hover:underline sm:inline">
              {t("site.nav.contact")}
            </a>
            <LangSwitch className="text-sm text-slate-600 hover:underline" />
            {data.bookingEnabled !== false && (
              <a
                href={`${base}/book`}
                className={cn("px-4 py-2 font-medium text-white", theme.button)}
                style={{ background: accent }}
              >
                {t("site.bookNow")}
              </a>
            )}
          </nav>
        </div>
      </header>
      <main>{children}</main>
      <footer className="border-t border-black/5 py-8 text-center text-xs text-slate-500">
        <p>
          © {new Date().getFullYear()} {data.property.name}
          {data.property.city ? ` · ${data.property.city}` : ""}
        </p>
        <p className="mt-1">{t("site.poweredBy")}</p>
      </footer>
      {wa && (
        <a
          href={`https://wa.me/${wa}`}
          target="_blank"
          rel="noreferrer"
          aria-label={t("site.whatsappUs")}
          className="fixed right-5 bottom-5 grid size-12 place-items-center rounded-full text-white shadow-lg"
          style={{ background: accent }}
        >
          <MessageCircleIcon className="size-6" />
        </a>
      )}
    </div>
  );
}

export function SiteHome(props: SiteProps) {
  const { data, t, locale, base } = props;
  const c = data.content;
  const theme = THEME[c.theme];
  const accent = ACCENT_HEX[c.accent];
  const visible = c.sections.filter((s) => s.visible);
  const H2 = ({ children }: { children: React.ReactNode }) => (
    <h2
      className={cn(
        "mb-6 text-2xl sm:text-3xl",
        theme.heading,
        c.theme === "heritage" && "text-center",
      )}
    >
      {children}
    </h2>
  );
  const Sub = ({ s }: { s: SiteSection }) =>
    pick(s.text, locale) ? (
      <p
        className={cn(
          "mb-8 max-w-2xl text-slate-600",
          c.theme === "heritage" && "mx-auto text-center",
        )}
      >
        {pick(s.text, locale)}
      </p>
    ) : null;

  const render = (s: SiteSection) => {
    const title = pick(s.title, locale);
    switch (s.kind) {
      case "hero":
        return (
          <section
            key="hero"
            className={cn("relative flex items-end", theme.hero)}
            style={
              c.theme === "minimal"
                ? undefined
                : {
                    background: c.heroImageUrl
                      ? `linear-gradient(to top, rgba(0,0,0,.55), rgba(0,0,0,.1)), url("${encodeURI(c.heroImageUrl)}") center/cover`
                      : `linear-gradient(135deg, ${accent}, #0b2b2a)`,
                  }
            }
          >
            <div
              className={cn(
                "mx-auto w-full max-w-6xl px-4 py-16",
                c.theme === "heritage" && "flex flex-col items-center",
              )}
            >
              <p className="mb-3 text-sm tracking-widest uppercase opacity-80">{title}</p>
              <h1 className={cn("max-w-3xl text-4xl sm:text-5xl", theme.heading)}>
                {pick(c.tagline, locale)}
              </h1>
              {pick(s.text, locale) && (
                <p className="mt-4 max-w-2xl text-lg opacity-90">{pick(s.text, locale)}</p>
              )}
              {data.bookingEnabled !== false && (
                <form
                  action={`${base}/book`}
                  className={cn(
                    "mt-8 grid w-full max-w-3xl gap-2 bg-white p-3 text-slate-900 shadow-lg sm:grid-cols-[1fr_1fr_7rem_auto]",
                    c.theme === "minimal" ? "border" : "rounded-2xl",
                  )}
                >
                  <label className="flex flex-col px-2 text-xs text-slate-500">
                    {t("site.checkIn")}
                    <input
                      type="date"
                      name="checkIn"
                      min={data.today}
                      required
                      className="text-sm text-slate-900 outline-none"
                    />
                  </label>
                  <label className="flex flex-col px-2 text-xs text-slate-500">
                    {t("site.checkOut")}
                    <input
                      type="date"
                      name="checkOut"
                      min={data.today}
                      required
                      className="text-sm text-slate-900 outline-none"
                    />
                  </label>
                  <label className="flex flex-col px-2 text-xs text-slate-500">
                    {t("site.adults")}
                    <input
                      type="number"
                      name="adults"
                      min={1}
                      max={20}
                      defaultValue={2}
                      className="text-sm text-slate-900 outline-none"
                    />
                  </label>
                  <button
                    type="submit"
                    className={cn("px-5 py-3 font-medium text-white", theme.button)}
                    style={{ background: accent }}
                  >
                    {t("site.checkAvailability")}
                  </button>
                </form>
              )}
            </div>
            {c.theme === "minimal" && c.heroImageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={c.heroImageUrl}
                alt=""
                className="absolute inset-y-0 right-0 hidden w-2/5 object-cover lg:block"
              />
            )}
          </section>
        );
      case "about":
        return (
          <section key="about" className="mx-auto max-w-6xl px-4 py-16">
            <H2>{title}</H2>
            <p
              className={cn(
                "max-w-3xl text-lg leading-relaxed whitespace-pre-line text-slate-700",
                c.theme === "heritage" && "mx-auto text-center",
              )}
            >
              {pick(s.text, locale)}
            </p>
          </section>
        );
      case "rooms":
        return (
          <section key="rooms" id="rooms" className="mx-auto max-w-6xl px-4 py-16">
            <H2>{title}</H2>
            <Sub s={s} />
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {data.rooms.map((r) => (
                <article key={r.id} className={cn("flex flex-col overflow-hidden", theme.card)}>
                  {r.imageUrls[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={r.imageUrls[0]}
                      alt={r.name}
                      className="aspect-[4/3] w-full object-cover"
                    />
                  ) : (
                    <div
                      className="grid aspect-[4/3] place-items-center"
                      style={{ background: `${accent}14` }}
                    >
                      <BedDoubleIcon className="size-10" style={{ color: accent }} />
                    </div>
                  )}
                  <div className="flex flex-1 flex-col gap-2 p-5">
                    <h3 className={cn("text-lg", theme.heading)}>{r.name}</h3>
                    <p className="line-clamp-3 text-sm text-slate-600">
                      {pick(r.description, locale)}
                    </p>
                    <div className="flex flex-wrap gap-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <UsersIcon className="size-3.5" />
                        {t("site.sleeps", { n: r.maxOccupancy })}
                      </span>
                      {r.bedType && <span>{r.bedType}</span>}
                      {r.sizeSqm && <span>{r.sizeSqm} m²</span>}
                    </div>
                    <div className="mt-auto flex items-end justify-between pt-3">
                      {r.fromPrice !== null ? (
                        <span>
                          <span className="text-xs text-slate-500">{t("site.from")} </span>
                          <span className="text-lg font-semibold">{formatTaka(r.fromPrice)}</span>
                          <span className="text-xs text-slate-500"> / {t("site.night")}</span>
                        </span>
                      ) : (
                        <span />
                      )}
                      {data.bookingEnabled !== false && (
                        <a
                          href={`${base}/book?room=${r.id}`}
                          className="text-sm font-medium hover:underline"
                          style={{ color: accent }}
                        >
                          {t("site.bookNow")} →
                        </a>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      case "offers":
        if (c.offers.length === 0) return null;
        return (
          <section key="offers" className="mx-auto max-w-6xl px-4 py-16">
            <H2>{title}</H2>
            <Sub s={s} />
            <div className="grid gap-6 md:grid-cols-2">
              {c.offers.map((o) => (
                <article key={o.id} className={cn("flex overflow-hidden", theme.card)}>
                  {o.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={o.imageUrl} alt="" className="w-1/3 object-cover" />
                  )}
                  <div className="flex flex-col gap-2 p-5">
                    <h3 className={cn("text-lg", theme.heading)}>{pick(o.title, locale)}</h3>
                    <p className="text-sm whitespace-pre-line text-slate-600">
                      {pick(o.text, locale)}
                    </p>
                    <div className="mt-auto flex flex-wrap items-center gap-3 pt-2 text-xs text-slate-500">
                      {o.validUntil && <span>{t("site.validUntil", { date: o.validUntil })}</span>}
                      {o.promoCode && data.bookingEnabled !== false && (
                        <a
                          href={`${base}/book?promo=${encodeURIComponent(o.promoCode)}`}
                          className="font-medium"
                          style={{ color: accent }}
                        >
                          {t("site.useCode", { code: o.promoCode })} →
                        </a>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        );
      case "amenities":
        if (c.amenities.length === 0) return null;
        return (
          <section key="amenities" className="mx-auto max-w-6xl px-4 py-16">
            <H2>{title}</H2>
            <Sub s={s} />
            <ul
              className={cn(
                "grid gap-3 sm:grid-cols-2 lg:grid-cols-4",
                c.theme === "heritage" && "text-center",
              )}
            >
              {c.amenities.map((a) => (
                <li key={a} className={cn("px-4 py-3 text-sm", theme.card)}>
                  <span className="mr-2" style={{ color: accent }}>
                    ✓
                  </span>
                  {a}
                </li>
              ))}
            </ul>
          </section>
        );
      case "gallery":
        if (c.gallery.length === 0) return null;
        return (
          <section key="gallery" className="mx-auto max-w-6xl px-4 py-16">
            <H2>{title}</H2>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {c.gallery.map((src) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={src}
                  src={src}
                  alt=""
                  loading="lazy"
                  className="aspect-square w-full object-cover"
                />
              ))}
            </div>
          </section>
        );
      case "reviews": {
        const r = data.reviews;
        if (!r.items.length) return null;
        return (
          <section key="reviews" className="mx-auto max-w-6xl px-4 py-16">
            <H2>{title}</H2>
            {r.summary?.average != null && (
              <p className="mb-6 text-slate-600">
                <span className="text-2xl font-semibold" style={{ color: accent }}>
                  {r.summary.average.toFixed(1)}
                </span>{" "}
                / 5 · {t("site.reviewCount", { n: r.summary.count })}
              </p>
            )}
            <div className="grid gap-6 md:grid-cols-3">
              {r.items.slice(0, 6).map((x) => (
                <figure key={x.id} className={cn("flex flex-col gap-3 p-5", theme.card)}>
                  <span style={{ color: accent }} aria-label={`${x.rating} / 5`}>
                    {"★".repeat(x.rating)}
                    <span className="opacity-25">{"★".repeat(5 - x.rating)}</span>
                  </span>
                  {x.comment && (
                    <blockquote className="text-sm text-slate-700">“{x.comment}”</blockquote>
                  )}
                  <figcaption className="mt-auto text-xs text-slate-500">{x.author}</figcaption>
                  {x.reply && (
                    <p
                      className="border-l-2 pl-3 text-xs text-slate-500"
                      style={{ borderColor: accent }}
                    >
                      {x.reply}
                    </p>
                  )}
                </figure>
              ))}
            </div>
          </section>
        );
      }
      case "location":
        if (!data.property.address && !c.mapUrl) return null;
        return (
          <section key="location" className="mx-auto max-w-6xl px-4 py-16">
            <H2>{title}</H2>
            <Sub s={s} />
            <p className="flex items-start gap-2 text-slate-700">
              <MapPinIcon className="mt-0.5 size-4 shrink-0" style={{ color: accent }} />
              {[data.property.address, data.property.city].filter(Boolean).join(", ")}
            </p>
            {c.mapUrl && (
              <a
                href={c.mapUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-block text-sm font-medium"
                style={{ color: accent }}
              >
                {t("site.openMap")} →
              </a>
            )}
          </section>
        );
      case "contact":
        return (
          <section key="contact" id="contact" className="mx-auto max-w-6xl px-4 py-16">
            <H2>{title}</H2>
            <Sub s={s} />
            <div className="grid gap-4 sm:grid-cols-3">
              {data.property.phone && (
                <a
                  href={`tel:${data.property.phone}`}
                  className={cn("flex items-center gap-3 p-5", theme.card)}
                >
                  <PhoneIcon className="size-5" style={{ color: accent }} />
                  {data.property.phone}
                </a>
              )}
              {data.property.email && (
                <a
                  href={`mailto:${data.property.email}`}
                  className={cn("flex items-center gap-3 p-5 break-all", theme.card)}
                >
                  <MailIcon className="size-5" style={{ color: accent }} />
                  {data.property.email}
                </a>
              )}
              <div className={cn("p-5 text-sm text-slate-600", theme.card)}>
                {t("site.times", {
                  in: data.property.checkInTime.slice(0, 5),
                  out: data.property.checkOutTime.slice(0, 5),
                })}
              </div>
            </div>
          </section>
        );
      default:
        return null;
    }
  };

  return <SiteChrome {...props}>{visible.map(render)}</SiteChrome>;
}

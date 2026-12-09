/**
 * Website Management rules: themes, homepage sections, the content document a
 * property edits, subdomain and custom-domain checks and host routing. Pure.
 */

export const SITE_THEMES = ["coastal", "heritage", "minimal"] as const;
export type SiteTheme = (typeof SITE_THEMES)[number];

/** Accent colours a property may pick. Resovia's own palette, no other brand's. */
export const SITE_ACCENTS = ["teal", "amber", "forest", "plum", "slate", "terracotta"] as const;
export type SiteAccent = (typeof SITE_ACCENTS)[number];

export const ACCENT_HEX: Record<SiteAccent, string> = {
  teal: "#0f766e",
  amber: "#b45309",
  forest: "#3f6212",
  plum: "#7e22ce",
  slate: "#334155",
  terracotta: "#c2410c",
};

export const THEME_INFO: Record<
  SiteTheme,
  { label: { en: string; bn: string }; defaultAccent: SiteAccent }
> = {
  coastal: { label: { en: "Coastal", bn: "উপকূল" }, defaultAccent: "teal" },
  heritage: { label: { en: "Heritage", bn: "ঐতিহ্য" }, defaultAccent: "terracotta" },
  minimal: { label: { en: "Minimal", bn: "সাদামাটা" }, defaultAccent: "slate" },
};

export const SECTION_KINDS = [
  "hero",
  "about",
  "rooms",
  "offers",
  "amenities",
  "gallery",
  "reviews",
  "location",
  "contact",
] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

export type Localized = { en: string; bn: string };

export type SiteSection = {
  kind: SectionKind;
  visible: boolean;
  title: Localized;
  text: Localized;
};

export type SiteOffer = {
  id: string;
  title: Localized;
  text: Localized;
  /** A promo code from Discounts & Rates the booking engine fills in. */
  promoCode: string | null;
  imageUrl: string | null;
  validUntil: string | null;
  visible: boolean;
};

export type SiteRoom = {
  roomTypeId: string;
  visible: boolean;
  description: Localized;
  imageUrls: string[];
  amenities: string[];
};

export type SiteContent = {
  theme: SiteTheme;
  accent: SiteAccent;
  tagline: Localized;
  heroImageUrl: string | null;
  logoUrl: string | null;
  sections: SiteSection[];
  rooms: SiteRoom[];
  offers: SiteOffer[];
  amenities: string[];
  gallery: string[];
  mapUrl: string | null;
  whatsapp: string | null;
  seo: { title: string; description: string };
};

const L = (en: string, bn: string): Localized => ({ en, bn });

const SECTION_DEFAULTS: Record<SectionKind, { title: Localized; text: Localized }> = {
  hero: { title: L("Welcome", "স্বাগতম"), text: L("", "") },
  about: {
    title: L("About us", "আমাদের সম্পর্কে"),
    text: L(
      "A warm place to stay, with friendly service and everything you need for a restful visit.",
      "আরামদায়ক থাকার জায়গা, আন্তরিক সেবা এবং প্রশান্তিময় ভ্রমণের জন্য প্রয়োজনীয় সবকিছু।",
    ),
  },
  rooms: {
    title: L("Rooms", "রুম"),
    text: L("Choose the room that suits you.", "আপনার পছন্দের রুম বেছে নিন।"),
  },
  offers: { title: L("Offers", "অফার"), text: L("", "") },
  amenities: { title: L("Amenities", "সুবিধা"), text: L("", "") },
  gallery: { title: L("Gallery", "গ্যালারি"), text: L("", "") },
  reviews: { title: L("What guests say", "অতিথিরা যা বলেন"), text: L("", "") },
  location: { title: L("Location", "অবস্থান"), text: L("", "") },
  contact: { title: L("Contact", "যোগাযোগ"), text: L("", "") },
};

export const defaultSiteContent = (propertyName: string): SiteContent => ({
  theme: "coastal",
  accent: "teal",
  tagline: L(`Stay at ${propertyName}`, `${propertyName}-এ থাকুন`),
  heroImageUrl: null,
  logoUrl: null,
  sections: SECTION_KINDS.map((kind) => ({
    kind,
    visible: kind !== "gallery" && kind !== "offers",
    ...SECTION_DEFAULTS[kind],
  })),
  rooms: [],
  offers: [],
  amenities: ["Free Wi-Fi", "Air conditioning", "24-hour front desk", "Parking"],
  gallery: [],
  mapUrl: null,
  whatsapp: null,
  seo: { title: propertyName, description: `Book your stay at ${propertyName} directly.` },
});

/* ---------- normalising untrusted content ---------- */

const MAX = { short: 120, text: 1500, url: 500, list: 24, offers: 12, rooms: 40 };

const str = (v: unknown, max: number): string =>
  typeof v === "string" ? v.trim().slice(0, max) : "";

const loc = (v: unknown, max: number): Localized => {
  const o = (v ?? {}) as Record<string, unknown>;
  return { en: str(o.en, max), bn: str(o.bn, max) };
};

/** Only http(s) URLs; anything else (javascript:, data:) is dropped. */
export const safeUrl = (v: unknown): string | null => {
  const s = str(v, MAX.url);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};

const urls = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [])
    .map(safeUrl)
    .filter((u): u is string => u !== null)
    .slice(0, MAX.list);

const words = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [])
    .map((x) => str(x, 60))
    .filter(Boolean)
    .slice(0, MAX.list);

const oneOf = <T extends string>(v: unknown, all: readonly T[], fallback: T): T =>
  typeof v === "string" && (all as readonly string[]).includes(v) ? (v as T) : fallback;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Turns whatever the editor sent into a valid SiteContent: unknown keys are
 * dropped, strings are trimmed and capped, URLs must be http(s), every section
 * kind appears exactly once (in the editor's order, missing ones appended).
 */
export const normalizeSiteContent = (input: unknown, propertyName: string): SiteContent => {
  const base = defaultSiteContent(propertyName);
  const o = (input ?? {}) as Record<string, unknown>;
  const theme = oneOf(o.theme, SITE_THEMES, base.theme);

  const seen = new Set<SectionKind>();
  const sections: SiteSection[] = [];
  for (const raw of Array.isArray(o.sections) ? o.sections : []) {
    const s = (raw ?? {}) as Record<string, unknown>;
    if (typeof s.kind !== "string" || !(SECTION_KINDS as readonly string[]).includes(s.kind))
      continue;
    const kind = s.kind as SectionKind;
    if (seen.has(kind)) continue;
    seen.add(kind);
    sections.push({
      kind,
      visible: s.visible !== false,
      title: loc(s.title, MAX.short),
      text: loc(s.text, MAX.text),
    });
  }
  for (const s of base.sections) if (!seen.has(s.kind)) sections.push(s);
  // The hero always leads.
  sections.sort((a, b) => (a.kind === "hero" ? -1 : b.kind === "hero" ? 1 : 0));

  const roomSeen = new Set<string>();
  const rooms: SiteRoom[] = [];
  for (const raw of (Array.isArray(o.rooms) ? o.rooms : []).slice(0, MAX.rooms)) {
    const r = (raw ?? {}) as Record<string, unknown>;
    if (typeof r.roomTypeId !== "string" || !UUID.test(r.roomTypeId) || roomSeen.has(r.roomTypeId))
      continue;
    roomSeen.add(r.roomTypeId);
    rooms.push({
      roomTypeId: r.roomTypeId,
      visible: r.visible !== false,
      description: loc(r.description, MAX.text),
      imageUrls: urls(r.imageUrls).slice(0, 8),
      amenities: words(r.amenities),
    });
  }

  const offers: SiteOffer[] = [];
  for (const raw of (Array.isArray(o.offers) ? o.offers : []).slice(0, MAX.offers)) {
    const f = (raw ?? {}) as Record<string, unknown>;
    const title = loc(f.title, MAX.short);
    if (!title.en && !title.bn) continue;
    const code = str(f.promoCode, 40).toUpperCase();
    const until = str(f.validUntil, 10);
    offers.push({
      id:
        typeof f.id === "string" && /^[\w-]{1,40}$/.test(f.id)
          ? f.id
          : `offer-${offers.length + 1}`,
      title,
      text: loc(f.text, MAX.text),
      promoCode: /^[A-Z0-9_-]{2,40}$/.test(code) ? code : null,
      imageUrl: safeUrl(f.imageUrl),
      validUntil: /^\d{4}-\d{2}-\d{2}$/.test(until) ? until : null,
      visible: f.visible !== false,
    });
  }

  const seo = (o.seo ?? {}) as Record<string, unknown>;
  const accent = oneOf(o.accent, SITE_ACCENTS, THEME_INFO[theme].defaultAccent);
  const whatsapp = str(o.whatsapp, 20).replace(/[^\d+]/g, "");
  const tagline = loc(o.tagline, MAX.short);
  return {
    theme,
    accent,
    tagline: tagline.en || tagline.bn ? tagline : base.tagline,
    heroImageUrl: safeUrl(o.heroImageUrl),
    logoUrl: safeUrl(o.logoUrl),
    sections,
    rooms,
    offers,
    amenities: Array.isArray(o.amenities) ? words(o.amenities) : base.amenities,
    gallery: urls(o.gallery),
    mapUrl: safeUrl(o.mapUrl),
    whatsapp: /^\+?\d{8,15}$/.test(whatsapp) ? whatsapp : null,
    seo: {
      title: str(seo.title, 70) || base.seo.title,
      description: str(seo.description, 160) || base.seo.description,
    },
  };
};

/** Offers a guest should still see on `today`. */
export const liveOffers = (offers: SiteOffer[], today: string): SiteOffer[] =>
  offers.filter((o) => o.visible && (!o.validUntil || o.validUntil >= today));

/* ---------- addresses ---------- */

/** Names a property can't take as its subdomain. */
export const RESERVED_SUBDOMAINS = new Set([
  "www",
  // Marketplace pages live at resovia.app/stays/<subdomain>.
  "trips",
  "sign-in",
  "sign-up",
  "mock-pay",
  "app",
  "api",
  "admin",
  "mail",
  "smtp",
  "ftp",
  "dashboard",
  "help",
  "docs",
  "status",
  "blog",
  "cdn",
  "static",
  "assets",
  "sites",
  "billing",
  "support",
  "resovia",
  "staging",
  "dev",
  "test",
]);

export type SubdomainProblem = "too_short" | "too_long" | "invalid" | "reserved";

/** Lowercase letters, digits and single hyphens; 3 to 40 characters. */
export const checkSubdomain = (v: string): SubdomainProblem | null => {
  if (v.length < 3) return "too_short";
  if (v.length > 40) return "too_long";
  if (!/^[a-z0-9](?:[a-z0-9]|-(?!-))*[a-z0-9]$/.test(v)) return "invalid";
  if (RESERVED_SUBDOMAINS.has(v)) return "reserved";
  return null;
};

/** A subdomain suggestion from any name: "Azure Bay Grand!" → "azure-bay-grand". */
export const slugifySubdomain = (name: string): string => {
  const s = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s.length >= 3 && !RESERVED_SUBDOMAINS.has(s) ? s : `stay-${s || "hotel"}`.slice(0, 40);
};

/** A custom domain the owner points at Resovia, e.g. "www.azurebay.com". */
export const normalizeDomain = (raw: string): string | null => {
  let v = raw.trim().toLowerCase();
  v = v
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/\.$/, "");
  if (v.length > 253 || !v.includes(".")) return null;
  const labels = v.split(".");
  if (!labels.every((l) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  if (!/^[a-z]{2,}$/.test(labels.at(-1)!)) return null;
  return v;
};

export type HostConfig = {
  /** e.g. "resovia.app". Subdomains of it are property sites. */
  rootDomain: string;
  /** Hosts that serve the Resovia app itself, e.g. "app.resovia.app", "localhost". */
  appHosts: readonly string[];
};

export type HostRoute =
  { kind: "app" } | { kind: "subdomain"; subdomain: string } | { kind: "custom"; domain: string };

/**
 * Which site a request host belongs to. The root domain, www and the app
 * hosts serve the app. `<name>.<root>` and `<name>.localhost` are property
 * subdomains. Any other host is a custom domain.
 */
export const routeHost = (rawHost: string | null | undefined, cfg: HostConfig): HostRoute => {
  if (!rawHost) return { kind: "app" };
  const host = rawHost.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  const root = cfg.rootDomain.toLowerCase();
  if (
    host === root ||
    host === `www.${root}` ||
    cfg.appHosts.includes(host) ||
    host === "localhost" ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.endsWith(".vercel.app")
  ) {
    return { kind: "app" };
  }
  for (const parent of [root, "localhost"]) {
    if (host.endsWith(`.${parent}`)) {
      const sub = host.slice(0, -parent.length - 1);
      if (!sub.includes(".") && checkSubdomain(sub) === null)
        return { kind: "subdomain", subdomain: sub };
      return { kind: "app" };
    }
  }
  return normalizeDomain(host) ? { kind: "custom", domain: host } : { kind: "app" };
};

/** The TXT record that proves a custom domain belongs to this property. */
export const verificationRecord = (domain: string, token: string) => ({
  name: `_resovia.${domain}`,
  value: `resovia-verify=${token}`,
});

/** The public address of a property's site. */
export const siteUrl = (
  site: { subdomain: string; customDomain: string | null; domainVerified: boolean },
  rootDomain: string,
): string =>
  site.customDomain && site.domainVerified
    ? `https://${site.customDomain}`
    : `https://${site.subdomain}.${rootDomain}`;

/** Largest booking a guest can make online. */
export const MAX_ONLINE_ROOMS = 4;
export const MAX_ONLINE_NIGHTS = 30;
/** How far ahead the booking engine sells. */
export const BOOKING_HORIZON_DAYS = 365;

import { describe, expect, it } from "vitest";
import {
  checkTemplate,
  DEFAULT_TEMPLATES,
  dueAt,
  isSendable,
  localeFor,
  MESSAGE_CHANNELS,
  MESSAGE_EVENTS,
  MESSAGE_LOCALES,
  normalizePhone,
  recipientFor,
  renderTemplate,
  smsLength,
  summarizeReviews,
  templateFor,
  unknownPlaceholders,
} from "./messaging/index";
import {
  checkSubdomain,
  defaultSiteContent,
  liveOffers,
  normalizeDomain,
  normalizeSiteContent,
  routeHost,
  safeUrl,
  siteUrl,
  slugifySubdomain,
  verificationRecord,
} from "./website/index";

const H = 3_600_000;
/** Dhaka is UTC+6 all year. */
const dhaka = (date: string, time: string) => new Date(`${date}T${time}:00+06:00`);

describe("templates", () => {
  it("has a valid built-in text for every event, channel and language", () => {
    for (const e of MESSAGE_EVENTS)
      for (const c of MESSAGE_CHANNELS)
        for (const l of MESSAGE_LOCALES) {
          const t = DEFAULT_TEMPLATES[e][c][l];
          expect(checkTemplate(c, t), `${e}/${c}/${l}`).toBeNull();
          expect(t.subject !== null).toBe(c === "email");
        }
  });

  it("renders placeholders and blanks the missing ones", () => {
    expect(
      renderTemplate("Hi {{ guest_name }}, code {{booking_code}}{{review_link}}", {
        guest_name: "Rafi",
        booking_code: "BK-0007",
      }),
    ).toBe("Hi Rafi, code BK-0007");
    expect(unknownPlaceholders("{{guest_name}} {{guest_nme}} {{x}}")).toEqual(["guest_nme", "x"]);
  });

  it("refuses unknown placeholders, empty bodies, subject-less email and long SMS", () => {
    expect(checkTemplate("sms", { subject: null, body: "{{nope}}" })).toMatchObject({
      code: "unknown_placeholder",
      names: ["nope"],
    });
    expect(checkTemplate("sms", { subject: null, body: "  " })).toEqual({ code: "empty" });
    expect(checkTemplate("email", { subject: "", body: "Hi" })).toEqual({
      code: "subject_required",
    });
    expect(checkTemplate("sms", { subject: null, body: "অ".repeat(500) })).toMatchObject({
      code: "too_many_segments",
    });
    expect(checkTemplate("whatsapp", { subject: null, body: "অ".repeat(500) })).toBeNull();
  });

  it("prefers the property's own text", () => {
    const saved = [
      { event: "pre_arrival", channel: "sms", locale: "bn", subject: null, body: "নিজের লেখা" },
    ];
    expect(templateFor("pre_arrival", "sms", "bn", saved)).toMatchObject({
      body: "নিজের লেখা",
      custom: true,
    });
    expect(templateFor("pre_arrival", "sms", "en", saved).custom).toBe(false);
  });
});

describe("SMS length", () => {
  it("counts GSM text at 160 then 153 per part", () => {
    expect(smsLength("a".repeat(160))).toMatchObject({ encoding: "gsm7", segments: 1 });
    expect(smsLength("a".repeat(161))).toMatchObject({ segments: 2, perSegment: 153 });
    expect(smsLength("€".repeat(80))).toMatchObject({ units: 160, segments: 1 });
  });
  it("counts Bangla as UCS-2 at 70 then 67 per part", () => {
    expect(smsLength("আ".repeat(70))).toMatchObject({ encoding: "ucs2", segments: 1 });
    expect(smsLength("আ".repeat(71))).toMatchObject({ segments: 2, perSegment: 67 });
    expect(smsLength("")).toMatchObject({ segments: 0 });
  });
});

describe("when automatic messages are due", () => {
  const settings = { offset: 1, sendTime: "10:00", enabledAt: new Date("2026-01-01T00:00:00Z") };
  const stay = {
    status: "confirmed" as const,
    createdAt: new Date("2026-12-01T05:00:00Z"),
    checkIn: "2026-12-20",
    checkedOutAt: null,
  };

  it("confirms at once, but not stays booked before the automation was switched on", () => {
    expect(dueAt("booking_confirmed", stay, settings, dhaka)).toEqual(stay.createdAt);
    expect(
      dueAt(
        "booking_confirmed",
        stay,
        { ...settings, enabledAt: new Date("2026-12-02T00:00:00Z") },
        dhaka,
      ),
    ).toBeNull();
    expect(
      dueAt("booking_confirmed", { ...stay, status: "cancelled" }, settings, dhaka),
    ).toBeNull();
  });

  it("sends pre-arrival the day before at the local send time", () => {
    expect(dueAt("pre_arrival", stay, settings, dhaka)).toEqual(dhaka("2026-12-19", "10:00"));
    // Booked the evening before: send right away.
    const late = { ...stay, createdAt: dhaka("2026-12-19", "20:00") };
    expect(dueAt("pre_arrival", late, settings, dhaka)).toEqual(late.createdAt);
    // Booked after arrival day: never.
    const after = { ...stay, createdAt: dhaka("2026-12-21", "08:00") };
    expect(dueAt("pre_arrival", after, settings, dhaka)).toBeNull();
  });

  it("thanks at check-out and asks for a review hours later", () => {
    const out = {
      ...stay,
      status: "checked_out" as const,
      checkedOutAt: new Date("2026-12-22T06:00:00Z"),
    };
    expect(dueAt("check_out_thank_you", out, settings, dhaka)).toEqual(out.checkedOutAt);
    expect(dueAt("review_request", out, { ...settings, offset: 24 }, dhaka)).toEqual(
      new Date(out.checkedOutAt.getTime() + 24 * H),
    );
    expect(dueAt("review_request", stay, settings, dhaka)).toBeNull();
  });

  it("drops messages that are more than three days late", () => {
    const due = new Date("2026-12-01T00:00:00Z");
    expect(isSendable(due, new Date(due.getTime() + 71 * H))).toBe(true);
    expect(isSendable(due, new Date(due.getTime() + 73 * H))).toBe(false);
    expect(isSendable(due, new Date(due.getTime() - 1))).toBe(false);
  });
});

describe("recipients", () => {
  it("normalises Bangladeshi mobiles", () => {
    expect(normalizePhone("01711-000000")).toBe("+8801711000000");
    expect(normalizePhone("8801911000000")).toBe("+8801911000000");
    expect(normalizePhone("+447700900123")).toBe("+447700900123");
    expect(normalizePhone("12345")).toBeNull();
  });
  it("says why a channel can't reach a guest", () => {
    expect(recipientFor("email", { phone: "01711000000", email: null })).toEqual({
      ok: false,
      reason: "no_email",
    });
    expect(recipientFor("whatsapp", { phone: "01711000000", email: null })).toEqual({
      ok: true,
      to: "+8801711000000",
    });
  });
  it("uses the guest's language, else the property's", () => {
    expect(localeFor({ language: "bn" }, "en")).toBe("bn");
    expect(localeFor({}, "bn")).toBe("bn");
  });
  it("summarises reviews", () => {
    expect(summarizeReviews([5, 4, 4, 1])).toEqual({
      count: 4,
      average: 3.5,
      histogram: [1, 0, 0, 2, 1],
    });
    expect(summarizeReviews([]).average).toBeNull();
  });
});

describe("website content", () => {
  it("keeps every section once, hero first, and drops unsafe URLs", () => {
    const c = normalizeSiteContent(
      {
        theme: "minimal",
        accent: "neon",
        heroImageUrl: "javascript:alert(1)",
        gallery: ["https://img.example/a.jpg", "data:text/html,x", "ftp://x"],
        sections: [
          { kind: "rooms", visible: true, title: { en: "Our rooms" } },
          { kind: "hero", visible: false },
          { kind: "rooms", visible: false },
          { kind: "evil" },
        ],
        offers: [{ title: { en: "Eid deal" }, promoCode: "eid 50" }, { title: { en: "" } }],
        rooms: [{ roomTypeId: "not-a-uuid" }],
        whatsapp: "+880 1711-000000",
      },
      "Lake View",
    );
    expect(c.theme).toBe("minimal");
    expect(c.accent).toBe("slate");
    expect(c.heroImageUrl).toBeNull();
    expect(c.gallery).toEqual(["https://img.example/a.jpg"]);
    expect(c.sections[0]!.kind).toBe("hero");
    expect(c.sections.filter((s) => s.kind === "rooms")).toHaveLength(1);
    expect(c.sections[1]).toMatchObject({ kind: "rooms", title: { en: "Our rooms", bn: "" } });
    expect(c.sections).toHaveLength(9);
    expect(c.offers).toHaveLength(1);
    expect(c.offers[0]!.promoCode).toBeNull();
    expect(c.rooms).toEqual([]);
    expect(c.whatsapp).toBe("+8801711000000");
    expect(safeUrl("https://ok.example/x")).toBe("https://ok.example/x");
  });

  it("defaults are valid content", () => {
    const d = defaultSiteContent("Lake View");
    expect(normalizeSiteContent(d, "Lake View")).toEqual(d);
  });

  it("shows offers until they expire", () => {
    const base = {
      id: "a",
      title: { en: "x", bn: "" },
      text: { en: "", bn: "" },
      promoCode: null,
      imageUrl: null,
      visible: true,
    };
    expect(
      liveOffers(
        [
          { ...base, validUntil: "2026-12-08" },
          { ...base, validUntil: null },
        ],
        "2026-12-09",
      ),
    ).toHaveLength(1);
  });
});

describe("addresses and host routing", () => {
  const cfg = { rootDomain: "resovia.app", appHosts: ["app.resovia.app"] };

  it("checks subdomains", () => {
    expect(checkSubdomain("azure-bay")).toBeNull();
    expect(checkSubdomain("ab")).toBe("too_short");
    expect(checkSubdomain("www")).toBe("reserved");
    expect(checkSubdomain("a--b")).toBe("invalid");
    expect(checkSubdomain("-ab")).toBe("invalid");
    expect(slugifySubdomain("Azure Bay Grand Resort!")).toBe("azure-bay-grand-resort");
    expect(slugifySubdomain("হোটেল")).toMatch(/^stay-/);
  });

  it("normalises custom domains", () => {
    expect(normalizeDomain("https://WWW.AzureBay.com/rooms")).toBe("www.azurebay.com");
    expect(normalizeDomain("localhost")).toBeNull();
    expect(normalizeDomain("bad_domain.com")).toBeNull();
  });

  it("routes hosts to the app, a subdomain site or a custom domain", () => {
    expect(routeHost("resovia.app", cfg)).toEqual({ kind: "app" });
    expect(routeHost("app.resovia.app", cfg)).toEqual({ kind: "app" });
    expect(routeHost("localhost:3000", cfg)).toEqual({ kind: "app" });
    expect(routeHost("resovia-git-main.vercel.app", cfg)).toEqual({ kind: "app" });
    expect(routeHost("azure-bay.resovia.app", cfg)).toEqual({
      kind: "subdomain",
      subdomain: "azure-bay",
    });
    expect(routeHost("azure-bay.localhost:3000", cfg)).toEqual({
      kind: "subdomain",
      subdomain: "azure-bay",
    });
    expect(routeHost("www.resovia.app", cfg)).toEqual({ kind: "app" });
    expect(routeHost("a.b.resovia.app", cfg)).toEqual({ kind: "app" });
    expect(routeHost("www.azurebay.com", cfg)).toEqual({
      kind: "custom",
      domain: "www.azurebay.com",
    });
  });

  it("builds the verification record and the public URL", () => {
    expect(verificationRecord("www.x.com", "tok")).toEqual({
      name: "_resovia.www.x.com",
      value: "resovia-verify=tok",
    });
    const s = { subdomain: "azure", customDomain: "www.x.com", domainVerified: false };
    expect(siteUrl(s, "resovia.app")).toBe("https://azure.resovia.app");
    expect(siteUrl({ ...s, domainVerified: true }, "resovia.app")).toBe("https://www.x.com");
  });
});

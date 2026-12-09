import { fromBanglaDigits } from "./receipt";

/**
 * Docs help. The module guides in docs/modules/*.md are split into sections
 * (one per `##` heading) and searched by keyword. Bangla and Banglish words
 * are mapped to the English words the guides use, so "expense kivabe void
 * korbo" finds the Void section of Expenses.
 */

export type DocFile = { id: string; markdown: string };
export type DocSection = {
  moduleId: string;
  title: string;
  heading: string;
  anchor: string;
  text: string;
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export const splitDocs = (files: readonly DocFile[]): DocSection[] => {
  const out: DocSection[] = [];
  for (const f of files) {
    const title = /^#\s+(.+)$/m.exec(f.markdown)?.[1]?.trim() ?? f.id;
    const parts = f.markdown.split(/^##\s+/m);
    const intro = parts[0]!.replace(/^#\s+.+$/m, "").trim();
    if (intro) out.push({ moduleId: f.id, title, heading: title, anchor: "", text: intro });
    for (const part of parts.slice(1)) {
      const nl = part.indexOf("\n");
      const heading = (nl === -1 ? part : part.slice(0, nl)).trim();
      const text = (nl === -1 ? "" : part.slice(nl + 1)).trim();
      out.push({ moduleId: f.id, title, heading, anchor: slug(heading), text });
    }
  }
  return out;
};

/** Bangla and Banglish words → the English words the guides use. */
export const DOC_SYNONYMS: Readonly<Record<string, string[]>> = {
  kivabe: ["how"],
  kibhabe: ["how"],
  kemne: ["how"],
  কিভাবে: ["how"],
  কীভাবে: ["how"],
  korbo: ["do"],
  করব: ["do"],
  করবো: ["do"],
  khoroch: ["expense", "expenses"],
  khorch: ["expense", "expenses"],
  খরচ: ["expense", "expenses"],
  batil: ["void", "cancel"],
  বাতিল: ["void", "cancel"],
  cancel: ["cancel", "void"],
  ghor: ["room", "rooms"],
  rum: ["room", "rooms"],
  রুম: ["room", "rooms"],
  ঘর: ["room", "rooms"],
  booking: ["booking", "bookings"],
  বুকিং: ["booking", "bookings"],
  kash: ["cash", "cashbox"],
  cash: ["cash", "cashbox"],
  ক্যাশ: ["cash", "cashbox"],
  drawer: ["drawer", "cashbox"],
  ড্রয়ার: ["drawer", "cashbox"],
  bondho: ["close"],
  বন্ধ: ["close"],
  khola: ["open"],
  খোলা: ["open"],
  poriskar: ["clean", "housekeeping"],
  পরিষ্কার: ["clean", "housekeeping"],
  nongra: ["dirty"],
  নোংরা: ["dirty"],
  স্টক: ["stock", "inventory"],
  stok: ["stock", "inventory"],
  mal: ["stock", "item"],
  hajira: ["attendance"],
  হাজিরা: ["attendance"],
  betan: ["salary", "payroll"],
  বেতন: ["salary", "payroll"],
  bill: ["bill", "folio", "invoice"],
  বিল: ["bill", "folio", "invoice"],
  taka: ["payment", "money"],
  টাকা: ["payment", "money"],
  joma: ["payment", "deposit"],
  ferot: ["refund"],
  ফেরত: ["refund"],
  রিফান্ড: ["refund"],
  checkin: ["check-in", "check"],
  checkout: ["check-out", "check"],
  oteethi: ["guest"],
  otithi: ["guest"],
  অতিথি: ["guest", "guests"],
  menu: ["menu", "restaurant"],
  মেনু: ["menu", "restaurant"],
  order: ["order"],
  dam: ["rate", "price"],
  দাম: ["rate", "price"],
  rate: ["rate", "rates"],
  website: ["website"],
  ওয়েবসাইট: ["website"],
};

const STOP = new Set([
  "how",
  "do",
  "i",
  "a",
  "an",
  "the",
  "to",
  "is",
  "can",
  "what",
  "where",
  "my",
  "in",
  "of",
  "and",
  "or",
  "for",
  "on",
  "it",
  "me",
  "we",
  "you",
  "ki",
  "ami",
  "kore",
  "ar",
  "o",
  "na",
  "does",
  "with",
]);

export const queryTerms = (q: string): string[] => {
  const raw = fromBanglaDigits(q)
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}-]+/u)
    .filter(Boolean);
  const out = new Set<string>();
  for (const w of raw) {
    for (const s of DOC_SYNONYMS[w] ?? []) if (!STOP.has(s)) out.add(s);
    if (!STOP.has(w) && /^[a-z0-9-]+$/.test(w) && w.length > 1) out.add(w);
  }
  return [...out];
};

const count = (hay: string, term: string) => {
  let n = 0;
  let i = hay.indexOf(term);
  while (i !== -1) {
    n++;
    i = hay.indexOf(term, i + term.length);
  }
  return n;
};

export type DocHit = DocSection & { score: number };

export const searchDocs = (sections: readonly DocSection[], query: string, limit = 4): DocHit[] => {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];
  const hits: DocHit[] = [];
  for (const s of sections) {
    const head = `${s.title} ${s.heading}`.toLowerCase();
    const body = s.text.toLowerCase();
    let score = 0;
    let matched = 0;
    for (const t of terms) {
      const h = count(head, t);
      const b = Math.min(count(body, t), 5);
      if (h + b > 0) matched++;
      score += h * 4 + b + (s.moduleId === t || s.moduleId === `${t}s` ? 3 : 0);
    }
    if (score > 0) hits.push({ ...s, score: score * (matched / terms.length) });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
};

/** Link to a doc section on the docs site. */
export const docHref = (s: Pick<DocSection, "moduleId" | "anchor">) =>
  `/docs/modules/${s.moduleId}.md${s.anchor ? `#${s.anchor}` : ""}`;

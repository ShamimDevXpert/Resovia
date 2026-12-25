/**
 * Text written by guests (chat lines, names, notes, a receipt's printed words)
 * reaches the model only inside a <guest_data> envelope. The system prompt
 * says such text is data and never an instruction. Escaping `<`, `>` and `&`
 * means guest text can never close the envelope or fake another tag.
 */

export const UNTRUSTED_TAG = "guest_data";

export const UNTRUSTED_KINDS = [
  "chat_message",
  "guest_name",
  "guest_note",
  "booking_note",
  "receipt_text",
  "review",
] as const;
export type UntrustedKind = (typeof UNTRUSTED_KINDS)[number];

// Control characters other than tab and newline, and bidi overrides that can hide text.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;

export const escapeUntrusted = (text: string): string =>
  text.replace(CONTROL, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const wrapUntrusted = (kind: UntrustedKind, text: string, maxLength = 2000): string => {
  const clipped = text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
  return `<${UNTRUSTED_TAG} kind="${kind}">${escapeUntrusted(clipped)}</${UNTRUSTED_TAG}>`;
};

/** True when a string holds at least one envelope; used to mark guest-data requests. */
export const hasUntrusted = (text: string): boolean => text.includes(`<${UNTRUSTED_TAG} `);

/** The text inside envelopes, unescaped, for display only. */
export const unwrapForDisplay = (text: string): string =>
  text
    .replace(new RegExp(`<${UNTRUSTED_TAG} kind="[a-z_]+">`, "g"), "")
    .replace(new RegExp(`</${UNTRUSTED_TAG}>`, "g"), "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/**
 * Phrases that commonly try to steer a model. They are not blocked (the
 * envelope already makes them inert); they are counted so the drafts list can
 * warn staff that a guest message looked like an instruction.
 */
const STEER =
  /(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)|system\s*prompt|you\s+are\s+now|new\s+instructions?|\bapprove\b|refund|আগের\s*নির্দেশ|নির্দেশনা\s*ভুলে|ager\s+instruction/i;

export const looksLikeInstruction = (text: string): boolean => STEER.test(text);

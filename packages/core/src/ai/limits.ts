/** Monthly AI call cap per tenant, counted in the property's calendar month. */

export const DEFAULT_MONTHLY_CALL_LIMIT = 3000;
/** Tool rounds in one answer before the loop stops. */
export const MAX_TOOL_ROUNDS = 8;
/** Characters a question may have. */
export const MAX_QUESTION_LENGTH = 2000;
/** Days a chat is kept; ai_calls metadata stays. */
export const CHAT_RETENTION_DAYS = 90;

/** First instant of the month that `now` falls in, in `timeZone`, as a UTC Date. */
export const monthStart = (now: Date, timeZone: string): Date => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const y = Number(parts.find((p) => p.type === "year")!.value);
  const m = Number(parts.find((p) => p.type === "month")!.value);
  // Offset of the zone at that moment: format the UTC midnight back in the zone.
  const guess = new Date(Date.UTC(y, m - 1, 1));
  const local = new Date(guess.toLocaleString("en-US", { timeZone }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (local.getTime() - utc.getTime()));
};

export const overLimit = (callsThisMonth: number, limit: number): boolean =>
  limit > 0 && callsThisMonth >= limit;

export const parseLimit = (raw: string | undefined): number => {
  if (raw == null || raw.trim() === "") return DEFAULT_MONTHLY_CALL_LIMIT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_MONTHLY_CALL_LIMIT;
};

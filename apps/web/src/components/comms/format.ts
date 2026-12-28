// Not in shared.tsx: that is a client module, and server components call these.
const intl = (locale: "en" | "bn") => (locale === "bn" ? "bn-BD" : "en-GB");

export const fmtDate = (date: string, locale: "en" | "bn") =>
  new Intl.DateTimeFormat(intl(locale), {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));

export const fmtDateTime = (iso: string, locale: "en" | "bn", timeZone = "Asia/Dhaka") =>
  new Intl.DateTimeFormat(intl(locale), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));

export const fmtTime = (iso: string, locale: "en" | "bn", timeZone = "Asia/Dhaka") =>
  new Intl.DateTimeFormat(intl(locale), { hour: "2-digit", minute: "2-digit", timeZone }).format(
    new Date(iso),
  );

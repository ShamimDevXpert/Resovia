/** Money is integer paisa (1 Taka = 100 paisa). Never use floats for amounts. */

const BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];

export type FormatTakaOptions = {
  /** Show paisa. Default: only when non-zero. */
  decimals?: "auto" | "always" | "never";
  /** Use Bangla digits. */
  bangla?: boolean;
  /** Prefix the ৳ sign. Default true. */
  symbol?: boolean;
};

/** Group with South Asian (lakh/crore) separators: 1234567 → "12,34,567". */
function groupIndian(intPart: string): string {
  if (intPart.length <= 3) return intPart;
  const last3 = intPart.slice(-3);
  const rest = intPart.slice(0, -3);
  return `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",")},${last3}`;
}

export function toBanglaDigits(s: string): string {
  return s.replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

export function formatTaka(paisa: number | bigint, opts: FormatTakaOptions = {}): string {
  const { decimals = "auto", bangla = false, symbol = true } = opts;
  const value = typeof paisa === "bigint" ? paisa : BigInt(Math.round(paisa));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = (abs / 100n).toString();
  const frac = (abs % 100n).toString().padStart(2, "0");
  const showFrac = decimals === "always" || (decimals === "auto" && frac !== "00");
  let out = groupIndian(whole) + (showFrac ? `.${frac}` : "");
  if (bangla) out = toBanglaDigits(out);
  return `${negative ? "-" : ""}${symbol ? "৳" : ""}${out}`;
}

/** Parse a user-entered Taka string ("1,250.50") into paisa. */
export function takaToPaisa(input: string | number): number {
  const n = typeof input === "number" ? input : Number(input.replace(/[,৳\s]/g, ""));
  if (!Number.isFinite(n)) throw new Error(`Invalid amount: ${input}`);
  return Math.round(n * 100);
}

/** Apply a basis-point rate to a paisa amount, rounding half up. */
export function applyBps(paisa: number, bps: number): number {
  return Math.round((paisa * bps) / 10_000);
}

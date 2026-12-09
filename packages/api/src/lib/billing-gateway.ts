import { takaToPaisa } from "@resovia/core/money";

/**
 * Payment gateway seam for Resovia's own invoices. SSLCommerz (sandbox or live)
 * when SSLCOMMERZ_STORE_ID / SSLCOMMERZ_STORE_PASSWORD are set; otherwise a mock
 * gateway that sends the browser to /billing/mock-pay (never in production
 * unless BILLING_ALLOW_MOCK=true). Tests swap it with setBillingGateway().
 */

export type GatewayMethod = "any" | "bkash" | "nagad" | "card";

export type GatewayInitInput = {
  tranId: string;
  amountPaisa: number;
  invoiceNumber: string;
  method: GatewayMethod;
  customer: { name: string; email: string | null; phone: string | null; city?: string | null };
  urls: { success: string; fail: string; cancel: string; ipn: string };
  /** What the payment page names (default: a Resovia subscription invoice). */
  product?: { name: string; category: string };
  /** Mock gateway only: the web page that stands in for the gateway. */
  mockPage?: string;
  /** Extra query for the mock page (e.g. where to return). */
  mockQuery?: Record<string, string>;
};

export type GatewayValidation = {
  valid: boolean;
  tranId: string | null;
  amountPaisa: number | null;
  currency: string | null;
  cardType: string | null;
  bankTranId: string | null;
  raw: unknown;
};

export interface BillingGateway {
  readonly name: "sslcommerz" | "mock";
  readonly mode: "live" | "sandbox" | "mock";
  init(input: GatewayInitInput): Promise<{ redirectUrl: string }>;
  /** Ask the gateway whether a transaction really succeeded (never trust the callback alone). */
  validate(valId: string): Promise<GatewayValidation>;
}

export class GatewayUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GatewayUnavailable";
  }
}

const toTaka = (paisa: number) =>
  `${Math.trunc(paisa / 100)}.${String(paisa % 100).padStart(2, "0")}`;

/** SSLCommerz pre-selection on its payment page (`multi_card_name`). */
const CARD_NAMES: Record<GatewayMethod, string | null> = {
  any: null,
  bkash: "bkash",
  // SSLCommerz has no single "nagad" code in its documented list; mobile banking shows Nagad.
  nagad: "mobilebank",
  card: "visacard,mastercard,amexcard",
};

export class SslCommerzGateway implements BillingGateway {
  readonly name = "sslcommerz" as const;
  readonly mode: "live" | "sandbox";
  private readonly host: string;
  constructor(
    private readonly storeId: string,
    private readonly storePassword: string,
    live: boolean,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.mode = live ? "live" : "sandbox";
    this.host = live ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com";
  }

  async init(input: GatewayInitInput) {
    const form = new URLSearchParams({
      store_id: this.storeId,
      store_passwd: this.storePassword,
      total_amount: toTaka(input.amountPaisa),
      currency: "BDT",
      tran_id: input.tranId,
      success_url: input.urls.success,
      fail_url: input.urls.fail,
      cancel_url: input.urls.cancel,
      ipn_url: input.urls.ipn,
      emi_option: "0",
      cus_name: input.customer.name,
      cus_email: input.customer.email ?? "guest@resovia.app",
      cus_add1: input.customer.city ?? "Dhaka",
      cus_city: input.customer.city ?? "Dhaka",
      cus_postcode: "1000",
      cus_country: "Bangladesh",
      cus_phone: input.customer.phone ?? "01700000000",
      shipping_method: "NO",
      num_of_item: "1",
      product_name: input.product?.name ?? `Resovia invoice ${input.invoiceNumber}`,
      product_category: input.product?.category ?? "Software subscription",
      product_profile: "non-physical-goods",
      value_a: input.invoiceNumber,
    });
    const cardName = CARD_NAMES[input.method];
    if (cardName) form.set("multi_card_name", cardName);
    const res = await this.fetcher(`${this.host}/gwprocess/v4/api.php`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form,
    });
    const json = (await res.json().catch(() => null)) as {
      status?: string;
      GatewayPageURL?: string;
      failedreason?: string;
    } | null;
    if (!res.ok || json?.status !== "SUCCESS" || !json.GatewayPageURL) {
      throw new GatewayUnavailable(
        json?.failedreason || "The payment gateway did not start a session.",
      );
    }
    return { redirectUrl: json.GatewayPageURL };
  }

  async validate(valId: string): Promise<GatewayValidation> {
    const url = new URL(`${this.host}/validator/api/validationserverAPI.php`);
    url.search = new URLSearchParams({
      val_id: valId,
      store_id: this.storeId,
      store_passwd: this.storePassword,
      format: "json",
    }).toString();
    const res = await this.fetcher(url, { method: "GET" });
    const json = (await res.json().catch(() => null)) as Record<string, string> | null;
    const status = json?.status;
    return {
      valid: res.ok && (status === "VALID" || status === "VALIDATED"),
      tranId: json?.tran_id ?? null,
      amountPaisa: json?.amount ? takaToPaisa(json.amount) : null,
      currency: json?.currency ?? json?.currency_type ?? null,
      cardType: json?.card_type ?? null,
      bankTranId: json?.bank_tran_id ?? null,
      raw: json,
    };
  }
}

/**
 * Development stand-in: the "payment page" is /billing/mock-pay in the web app.
 * The URL is relative so the browser stays on whatever origin served the app.
 */
export class MockGateway implements BillingGateway {
  readonly name = "mock" as const;
  readonly mode = "mock" as const;
  async init(input: GatewayInitInput) {
    const query = new URLSearchParams({
      tran: input.tranId,
      amount: String(input.amountPaisa),
      invoice: input.invoiceNumber,
      method: input.method,
      ...input.mockQuery,
    });
    return { redirectUrl: `${input.mockPage ?? "/billing/mock-pay"}?${query.toString()}` };
  }
  async validate(): Promise<GatewayValidation> {
    return {
      valid: false,
      tranId: null,
      amountPaisa: null,
      currency: null,
      cardType: null,
      bankTranId: null,
      raw: null,
    };
  }
}

/**
 * Absolute base URL for SSLCommerz callbacks. Runtime variables come first:
 * Next.js inlines NEXT_PUBLIC_* at build time, so it is only a last resort.
 */
export const appBaseUrl = () =>
  process.env.APP_URL ??
  process.env.BETTER_AUTH_URL ??
  process.env.NEXT_PUBLIC_APP_URL ??
  "http://localhost:3000";

let override: BillingGateway | null = null;
export const setBillingGateway = (g: BillingGateway | null) => {
  override = g;
};

export function getBillingGateway(): BillingGateway {
  if (override) return override;
  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const password = process.env.SSLCOMMERZ_STORE_PASSWORD;
  if (storeId && password) {
    return new SslCommerzGateway(storeId, password, process.env.SSLCOMMERZ_LIVE === "true");
  }
  if (process.env.NODE_ENV === "production" && process.env.BILLING_ALLOW_MOCK !== "true") {
    throw new GatewayUnavailable("Online payment is not set up yet. Please contact Resovia.");
  }
  return new MockGateway();
}

/** "mock" | "sandbox" | "live" | "unconfigured", for the Billing page. */
export function gatewayMode(): BillingGateway["mode"] | "unconfigured" {
  try {
    return getBillingGateway().mode;
  } catch {
    return "unconfigured";
  }
}

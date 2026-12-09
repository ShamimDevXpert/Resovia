import {
  GatewayUnavailable,
  MockGateway,
  SslCommerzGateway,
  type BillingGateway,
} from "./billing-gateway";

/**
 * Payment gateway seam for guests paying marketplace bookings. Resovia takes
 * the money as the marketplace (one SSLCommerz store) and settles with each
 * property later, minus commission. Credentials, first match wins:
 *   GUEST_SSLCOMMERZ_STORE_ID / GUEST_SSLCOMMERZ_STORE_PASSWORD (a separate store), else
 *   SSLCOMMERZ_STORE_ID / SSLCOMMERZ_STORE_PASSWORD (Resovia's own store).
 * Without either, a mock gateway (the /stays/mock-pay page) runs, except in
 * production unless MARKETPLACE_ALLOW_MOCK=true. Tests swap it with setGuestGateway().
 */

let override: BillingGateway | null = null;
export const setGuestGateway = (g: BillingGateway | null) => {
  override = g;
};

export function getGuestGateway(): BillingGateway {
  if (override) return override;
  const id = process.env.GUEST_SSLCOMMERZ_STORE_ID ?? process.env.SSLCOMMERZ_STORE_ID;
  const pw = process.env.GUEST_SSLCOMMERZ_STORE_PASSWORD ?? process.env.SSLCOMMERZ_STORE_PASSWORD;
  if (id && pw) {
    const live = (process.env.GUEST_SSLCOMMERZ_LIVE ?? process.env.SSLCOMMERZ_LIVE) === "true";
    return new SslCommerzGateway(id, pw, live);
  }
  if (process.env.NODE_ENV === "production" && process.env.MARKETPLACE_ALLOW_MOCK !== "true") {
    throw new GatewayUnavailable("Online payment is not available yet. Please try again later.");
  }
  return new MockGateway();
}

export function guestGatewayMode(): BillingGateway["mode"] | "unconfigured" {
  try {
    return getGuestGateway().mode;
  } catch {
    return "unconfigured";
  }
}

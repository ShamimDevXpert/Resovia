import * as WebBrowser from "expo-web-browser";
import { parseReturnUrl, type PaymentOutcome } from "./guest";

/** Where the server sends the browser back after paying (see returnTarget in the API). */
export const RETURN_PREFIX = "resovia-guest://trips";

/**
 * Open the payment page (SSLCommerz, or the test page) in an in-app browser
 * and wait until it sends the guest back to resovia-guest://trips/<id>.
 * Closing the browser counts as "pending": the trip page then shows the
 * real state, since the gateway's IPN may still arrive.
 */
export async function openPayment(url: string): Promise<PaymentOutcome> {
  const result = await WebBrowser.openAuthSessionAsync(url, RETURN_PREFIX);
  if (result.type === "success") return parseReturnUrl(result.url).outcome ?? "pending";
  return "pending";
}

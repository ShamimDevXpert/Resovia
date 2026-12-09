import { computeLineTax } from "../folio/math";
import type { TaxRates } from "../folio/types";

/**
 * Other services sold to guests (laundry, transport, tours, spa). A sale is
 * posted to the guest's folio as an extra, or paid in cash into the front
 * desk drawer. Money is integer paisa; tax follows the folio rules (service
 * charge, then VAT on net + service charge).
 */

export type Label = { en: string; bn: string };

export const SERVICE_KINDS = ["laundry", "transport", "tour", "spa", "other"] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

export const SERVICE_KIND_LABELS: Record<ServiceKind, Label> = {
  laundry: { en: "Laundry", bn: "লন্ড্রি" },
  transport: { en: "Transport", bn: "পরিবহন" },
  tour: { en: "Tours", bn: "ট্যুর" },
  spa: { en: "Spa", bn: "স্পা" },
  other: { en: "Other", bn: "অন্যান্য" },
};

export const SERVICE_UNITS = ["item", "trip", "person", "hour", "session", "km"] as const;
export type ServiceUnit = (typeof SERVICE_UNITS)[number];

export const SERVICE_UNIT_LABELS: Record<ServiceUnit, Label> = {
  item: { en: "per item", bn: "প্রতি পিস" },
  trip: { en: "per trip", bn: "প্রতি ট্রিপ" },
  person: { en: "per person", bn: "প্রতি জন" },
  hour: { en: "per hour", bn: "প্রতি ঘণ্টা" },
  session: { en: "per session", bn: "প্রতি সেশন" },
  km: { en: "per km", bn: "প্রতি কিমি" },
};

export const SERVICE_SETTLE_METHODS = ["folio", "cash"] as const;
export type ServiceSettleMethod = (typeof SERVICE_SETTLE_METHODS)[number];

export const SERVICE_ORDER_STATUSES = ["posted", "void"] as const;
export type ServiceOrderStatus = (typeof SERVICE_ORDER_STATUSES)[number];

export const MAX_SERVICE_QTY = 999;

/** Net, service charge, VAT and total for a sale. */
export const priceServiceSale = (
  input: {
    unitPricePaisa: number;
    quantity: number;
    serviceCharge: boolean;
    vat: boolean;
  },
  rates: TaxRates,
) => {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > MAX_SERVICE_QTY)
    throw new Error("Quantity must be a whole number from 1 to 999");
  if (!Number.isInteger(input.unitPricePaisa) || input.unitPricePaisa < 0)
    throw new Error("Price must be whole paisa, zero or more");
  const amount = input.unitPricePaisa * input.quantity;
  const tax = computeLineTax(amount, { serviceCharge: input.serviceCharge, vat: input.vat }, rates);
  return { amount, serviceCharge: tax.serviceCharge, vat: tax.vat, total: tax.total };
};

/** The folio line text: "Laundry · Shirt ×3". */
export const serviceLineDescription = (name: string, quantity: number, code: string) =>
  `${name}${quantity > 1 ? ` ×${quantity}` : ""} · ${code}`;

/** SV-0001, SV-0002 … */
export const serviceOrderCode = (n: number) => `SV-${String(n).padStart(4, "0")}`;

/** Default catalogue for a new property (prices are a starting point). */
export const DEFAULT_SERVICES: readonly {
  kind: ServiceKind;
  name: Label;
  unit: ServiceUnit;
  pricePaisa: number;
}[] = [
  {
    kind: "laundry",
    name: { en: "Wash & iron (per piece)", bn: "ধোয়া ও ইস্ত্রি (প্রতি পিস)" },
    unit: "item",
    pricePaisa: 8_000,
  },
  {
    kind: "laundry",
    name: { en: "Dry cleaning (per piece)", bn: "ড্রাই ক্লিনিং (প্রতি পিস)" },
    unit: "item",
    pricePaisa: 25_000,
  },
  {
    kind: "transport",
    name: { en: "Airport pick-up", bn: "এয়ারপোর্ট পিক-আপ" },
    unit: "trip",
    pricePaisa: 250_000,
  },
  {
    kind: "tour",
    name: { en: "City tour (half day)", bn: "শহর ভ্রমণ (আধা দিন)" },
    unit: "person",
    pricePaisa: 150_000,
  },
  {
    kind: "spa",
    name: { en: "Full body massage (60 min)", bn: "ফুল বডি ম্যাসাজ (৬০ মিনিট)" },
    unit: "session",
    pricePaisa: 350_000,
  },
];

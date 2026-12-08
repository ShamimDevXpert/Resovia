"use server";
import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE } from "@/i18n";
import { PROPERTY_COOKIE } from "./session";

const YEAR = 60 * 60 * 24 * 365;

export async function setLocale(locale: string) {
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", maxAge: YEAR, sameSite: "lax" });
}

export async function setProperty(propertyId: string) {
  (await cookies()).set(PROPERTY_COOKIE, propertyId, {
    path: "/",
    maxAge: YEAR,
    sameSite: "lax",
    httpOnly: true,
  });
}

export async function setTenant(tenantId: string) {
  const jar = await cookies();
  jar.set("resovia_tenant", tenantId, { path: "/", maxAge: YEAR, sameSite: "lax", httpOnly: true });
  jar.delete(PROPERTY_COOKIE);
}

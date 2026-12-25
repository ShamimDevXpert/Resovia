import { sql } from "drizzle-orm";
import type { Tx } from "../client";
import { AiError } from "./errors";

export const rows = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;
export const n = (v: unknown) => Number(v ?? 0);

/** Who is asking: permissions are checked again by every read and approval. */
export type AiActor = {
  tenantId: string;
  userId: string;
  permissions: readonly string[];
  now?: Date;
};

export type PropertyFacts = {
  id: string;
  name: string;
  timeZone: string;
  businessDate: string;
  phone: string | null;
  /** The property's website subdomain and verified custom domain, when it has a site. */
  site: { subdomain: string; customDomain: string | null } | null;
};

export const propertyFacts = async (tx: Tx, propertyId: string): Promise<PropertyFacts> => {
  const [p] = rows<{
    name: string;
    timezone: string;
    business_date: string | null;
    today: string;
    phone: string | null;
  }>(
    await tx.execute(sql`
      select name, timezone, phone,
        to_char(business_date, 'YYYY-MM-DD') as business_date,
        to_char((now() at time zone timezone)::date, 'YYYY-MM-DD') as today
      from properties where id = ${propertyId}`),
  );
  if (!p) throw new AiError("not_found", "Property not found.");
  const [site] = rows<{ subdomain: string; custom_domain: string | null }>(
    await tx.execute(sql`
      select subdomain, case when domain_verified_at is not null then custom_domain end as custom_domain
      from websites where property_id = ${propertyId} limit 1`),
  );
  return {
    id: propertyId,
    name: p.name,
    timeZone: p.timezone,
    businessDate: p.business_date ?? p.today,
    phone: p.phone,
    site: site ? { subdomain: site.subdomain, customDomain: site.custom_domain } : null,
  };
};

/** 01711-234567 → 01711-***567: enough to tell guests apart, not to call them. */
export const maskPhone = (phone: string | null | undefined): string | null => {
  if (!phone) return null;
  const d = phone.replace(/\D/g, "");
  if (d.length < 6) return "***";
  return `${d.slice(0, d.length - 6)}***${d.slice(-3)}`;
};

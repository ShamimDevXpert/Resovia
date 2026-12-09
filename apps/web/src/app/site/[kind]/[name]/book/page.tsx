import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BookingEngine } from "@/components/site/booking-engine";
import { SiteChrome } from "@/components/site/site-home";
import { getT } from "@/i18n/server";
import { loadSite, type SiteParams } from "../data";

type Props = {
  params: Promise<SiteParams>;
  searchParams: Promise<Record<string, string | undefined>>;
};

const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const num = (v: string | undefined, min: number, max: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { data } = await loadSite(params);
  return { title: { absolute: `${data.content.seo.title} · Book` } };
}

/** The booking engine page. */
export default async function SiteBookPage({ params, searchParams }: Props) {
  const site = await loadSite(params);
  if (site.data.bookingEnabled === false) notFound();
  const sp = await searchParams;
  const { t, locale } = await getT();
  return (
    <SiteChrome data={site.data} t={t} locale={locale} base={site.base}>
      <BookingEngine
        data={site.data}
        kind={site.kind as "subdomain" | "custom"}
        name={site.name}
        base={site.base}
        preselect={sp.room && /^[0-9a-f-]{36}$/i.test(sp.room) ? sp.room : null}
        initial={{
          checkIn: date(sp.checkIn),
          checkOut: date(sp.checkOut),
          adults: num(sp.adults, 1, 20),
          children: num(sp.children, 0, 10),
          promo: sp.promo?.slice(0, 40),
        }}
      />
    </SiteChrome>
  );
}

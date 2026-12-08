import "server-only";
import { findModule } from "@resovia/core";
import { PageHeader } from "@resovia/ui";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getT } from "@/i18n/server";
import { currentProperty, getMe } from "@/lib/session";
import { ModulePlaceholder } from "../module-placeholder";
import { BookingActions } from "./booking-actions";

/** Business date in the property's time zone (rule 8: stored UTC, shown local). */
export const todayIn = (timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

/** Session, property and plan check shared by every Bookings screen. */
export async function bookingsContext() {
  const me = await getMe();
  if (!me?.current) redirect("/sign-in");
  const property = await currentProperty(me);
  if (!property) redirect("/onboarding/type");
  const { t, locale } = await getT();
  return {
    me,
    property,
    t,
    locale,
    today: todayIn(property.timezone),
    canWrite: ["*", "bookings:write"].some((p) => me.current?.permissions.includes(p)),
    locked: !me.current.features.includes("bookings"),
  };
}

export async function BookingsHeader({ active }: { active: "table" | "calendar" | "board" }) {
  const mod = findModule("bookings");
  if (!mod) notFound();
  const { property, locale, today, canWrite } = await bookingsContext();
  return (
    <PageHeader
      title={mod.label[locale]}
      subtitle={property.name}
      linkComponent={Link}
      actions={canWrite ? <BookingActions propertyId={property.id} today={today} /> : undefined}
      tabs={mod.tabs.map((tab) => ({
        href: `${mod.href}/${tab.slug}`,
        label: tab.label[locale],
        active: tab.slug === active,
      }))}
    />
  );
}

/** Shown instead of a Bookings screen when the plan does not include the module. */
export async function LockedBookings({ active }: { active: string }) {
  const mod = findModule("bookings");
  if (!mod) notFound();
  const { property } = await bookingsContext();
  return <ModulePlaceholder mod={mod} activeTab={active} subtitle={property.name} locked />;
}

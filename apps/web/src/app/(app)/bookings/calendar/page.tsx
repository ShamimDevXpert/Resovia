import { notFound } from "next/navigation";
import type { Board } from "@/components/bookings/api";
import { BookingCalendar } from "@/components/bookings/booking-calendar";
import { addDays } from "@/components/bookings/format";
import { BookingsHeader, LockedBookings, bookingsContext } from "@/components/bookings/server";
import { apiFetch } from "@/lib/api-server";

export default async function BookingsCalendarPage() {
  const { property, today, canWrite, locked } = await bookingsContext();
  if (locked) return <LockedBookings active="calendar" />;
  const { status, data } = await apiFetch<Board>(
    `/properties/${property.id}/board?from=${addDays(today, -1)}&days=14`,
  );
  if (status !== 200) notFound();
  return (
    <>
      <BookingsHeader active="calendar" />
      <BookingCalendar propertyId={property.id} initial={data} canWrite={canWrite} />
    </>
  );
}

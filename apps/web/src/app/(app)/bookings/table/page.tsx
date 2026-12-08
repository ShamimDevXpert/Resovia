import { notFound } from "next/navigation";
import type { BookingList } from "@/components/bookings/api";
import { BookingsTable } from "@/components/bookings/bookings-table";
import { BookingsHeader, LockedBookings, bookingsContext } from "@/components/bookings/server";
import { apiFetch } from "@/lib/api-server";

export default async function BookingsTablePage() {
  const { property, locked } = await bookingsContext();
  if (locked) return <LockedBookings active="table" />;
  const { status, data } = await apiFetch<BookingList>(
    `/properties/${property.id}/bookings?page=1`,
  );
  if (status !== 200) notFound();
  return (
    <>
      <BookingsHeader active="table" />
      <BookingsTable propertyId={property.id} initial={data} />
    </>
  );
}

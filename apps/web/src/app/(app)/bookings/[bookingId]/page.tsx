import { notFound } from "next/navigation";
import type { BookingDetail } from "@/components/bookings/api";
import { BookingDetailView } from "@/components/bookings/booking-detail";
import { LockedBookings, bookingsContext } from "@/components/bookings/server";
import { apiFetch } from "@/lib/api-server";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BookingDetailPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const { bookingId } = await params;
  if (!UUID.test(bookingId)) notFound();
  const { property, canWrite, locked } = await bookingsContext();
  if (locked) return <LockedBookings active="table" />;
  const { status, data } = await apiFetch<BookingDetail>(
    `/properties/${property.id}/bookings/${bookingId}`,
  );
  if (status !== 200) notFound();
  return (
    <BookingDetailView
      propertyId={property.id}
      detail={data}
      canWrite={canWrite}
      timeZone={property.timezone}
    />
  );
}

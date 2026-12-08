import { notFound } from "next/navigation";
import type { Board } from "@/components/bookings/api";
import { addDays } from "@/components/bookings/format";
import { RoomBoard } from "@/components/bookings/room-board";
import { BookingsHeader, LockedBookings, bookingsContext } from "@/components/bookings/server";
import { apiFetch } from "@/lib/api-server";

export default async function RoomBoardPage() {
  const { property, today, canWrite, locked } = await bookingsContext();
  if (locked) return <LockedBookings active="board" />;
  const { status, data } = await apiFetch<Board>(
    `/properties/${property.id}/board?from=${addDays(today, -1)}&days=7`,
  );
  if (status !== 200) notFound();
  return (
    <>
      <BookingsHeader active="board" />
      <RoomBoard propertyId={property.id} initial={data} canWrite={canWrite} />
    </>
  );
}

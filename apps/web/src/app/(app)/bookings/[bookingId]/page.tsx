import { notFound } from "next/navigation";
import type { BookingDetail } from "@/components/bookings/api";
import { BookingDetailView } from "@/components/bookings/booking-detail";
import { LockedBookings, bookingsContext } from "@/components/bookings/server";
import { FrontDeskPanel } from "@/components/front-desk/front-desk-panel";
import type { DeskRoom, Folio } from "@/components/front-desk/types";
import { BookingMealPlanCard } from "@/components/meals/booking-meal-plan";
import type { BookingMealPlan } from "@/components/ops/types";
import { apiFetch } from "@/lib/api-server";
import { getMe } from "@/lib/session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BookingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ bookingId: string }>;
  searchParams: Promise<{ walkIn?: string }>;
}) {
  const { bookingId } = await params;
  const { walkIn } = await searchParams;
  if (!UUID.test(bookingId)) notFound();
  const { property, canWrite, locked } = await bookingsContext();
  if (locked) return <LockedBookings active="table" />;
  const base = `/properties/${property.id}`;
  const [{ status, data }, folio, rooms, meal, me] = await Promise.all([
    apiFetch<BookingDetail>(`${base}/bookings/${bookingId}`),
    apiFetch<Folio>(`${base}/bookings/${bookingId}/folio`),
    apiFetch<DeskRoom[]>(`${base}/rooms`),
    // 403 when the plan has no Meals module or the role cannot see meal plans: the card is left out.
    apiFetch<BookingMealPlan>(`${base}/meals/bookings/${bookingId}`),
    getMe(),
  ]);
  if (status !== 200) notFound();
  const perms = me?.current?.permissions ?? [];
  const mealCard =
    meal.status === 200 ? (
      <BookingMealPlanCard
        propertyId={property.id}
        data={meal.data}
        canWrite={perms.includes("*") || perms.includes("meals:write")}
      />
    ) : null;
  return (
    <BookingDetailView
      propertyId={property.id}
      detail={data}
      canWrite={canWrite}
      timeZone={property.timezone}
      canRefund={folio.status === 200 && folio.data.canRefund}
      frontDesk={
        <>
          {mealCard}
          {folio.status === 200 ? (
            <FrontDeskPanel
              propertyId={property.id}
              detail={data}
              folio={folio.data}
              rooms={rooms.status === 200 ? rooms.data : []}
              canWrite={canWrite}
              timeZone={property.timezone}
              walkIn={walkIn === "1"}
            />
          ) : null}
        </>
      }
    />
  );
}

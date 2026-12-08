import type { Tx } from "../client";
import { discounts, promoCodes, ratePlans, roomTypes, rooms } from "../schema/rooms";
import { DEMO_ROOM_TYPES } from "./fixtures";

const DEMO_AMENITIES: Record<string, string[]> = {
  DGV: ["wifi", "ac", "tv", "hot_water", "garden_view"],
  POV: ["wifi", "ac", "tv", "hot_water", "minibar", "balcony", "sea_view"],
  FRS: [
    "wifi",
    "ac",
    "tv",
    "hot_water",
    "minibar",
    "balcony",
    "sea_view",
    "kitchenette",
    "sofa_bed",
  ],
};

/**
 * Demo room types, rooms and pricing rules for one property. Runs inside the
 * seed's withTenant (or owner) transaction. Idempotent per property: it skips
 * if the property already has room types.
 */
export async function seedRoomsAndRates(
  tx: Tx,
  ids: { tenantId: string; propertyId: string },
): Promise<{ roomTypes: number; rooms: number }> {
  const existing = await tx.query.roomTypes.findFirst({
    where: (t, { eq }) => eq(t.propertyId, ids.propertyId),
  });
  if (existing) return { roomTypes: 0, rooms: 0 };

  let roomCount = 0;
  for (const [index, fixture] of DEMO_ROOM_TYPES.entries()) {
    const [type] = await tx
      .insert(roomTypes)
      .values({
        ...ids,
        code: fixture.code,
        name: fixture.name,
        baseRatePaisa: fixture.baseRatePaisa,
        extraBedRatePaisa: 150_000,
        maxAdults: Math.min(fixture.maxGuests, 4),
        maxChildren: fixture.maxGuests > 2 ? 2 : 1,
        maxOccupancy: fixture.maxGuests,
        amenities: DEMO_AMENITIES[fixture.code] ?? [],
        sortOrder: index,
      })
      .returning();
    const values = Array.from({ length: fixture.count }, (_, i) => ({
      ...ids,
      roomTypeId: type!.id,
      number: String(fixture.firstRoom + i),
      floor: fixture.floor,
    }));
    await tx.insert(rooms).values(values);
    roomCount += values.length;
  }

  await tx.insert(ratePlans).values([
    {
      ...ids,
      kind: "weekend",
      name: "Weekend (Fri–Sat)",
      adjustmentMode: "percent",
      adjustmentValue: 1500,
    },
    {
      ...ids,
      kind: "seasonal",
      name: "Winter peak",
      startDate: "2026-12-15",
      endDate: "2027-01-06",
      adjustmentMode: "percent",
      adjustmentValue: 2500,
      priority: 10,
    },
  ]);

  await tx
    .insert(discounts)
    .values({
      ...ids,
      name: "Stay 3, save 10%",
      type: "percent",
      value: 1000,
      minNights: 3,
      autoApply: true,
    })
    .returning();
  const [welcome] = await tx
    .insert(discounts)
    .values({ ...ids, name: "Welcome ৳1,000 off", type: "fixed", value: 100_000 })
    .returning();
  await tx
    .insert(promoCodes)
    .values({ ...ids, discountId: welcome!.id, code: "WELCOME1000", maxUses: 100 });

  return { roomTypes: DEMO_ROOM_TYPES.length, rooms: roomCount };
}

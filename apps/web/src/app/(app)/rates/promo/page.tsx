import { todayIn } from "@resovia/core/rates";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { PromoScreen } from "@/components/rooms-rates/promo-screen";
import type { Discount, PromoCode, RoomType } from "@/components/rooms-rates/types";

export default async function PromoCodesPage() {
  const frame = await moduleContext("rates", "promo", "rates:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const [codes, discounts, roomTypes] = await Promise.all([
    ctx.load<PromoCode[]>("/promo-codes"),
    ctx.load<Discount[]>("/discounts"),
    ctx.load<RoomType[]>("/room-types"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <PromoScreen
        propertyId={ctx.property.id}
        codes={codes}
        discounts={discounts}
        roomTypes={roomTypes}
        today={todayIn(ctx.property.timezone)}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}

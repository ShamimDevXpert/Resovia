import { todayIn } from "@resovia/core/rates";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { RateCalendar } from "@/components/rooms-rates/rate-calendar";
import type { AvailabilityRow } from "@/components/rooms-rates/types";

const nextMonth = (first: string) => {
  const [y, m] = first.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

export default async function RateCalendarPage() {
  const frame = await moduleContext("rates", "calendar", "rates:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const today = todayIn(ctx.property.timezone);
  const month = `${today.slice(0, 7)}-01`;
  const rows = await ctx.load<AvailabilityRow[]>(
    `/availability?from=${month}&to=${nextMonth(month)}`,
  );
  return (
    <div className="flex flex-col gap-6">
      {header}
      <RateCalendar
        propertyId={ctx.property.id}
        today={today}
        initialMonth={month}
        initialRows={rows}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}

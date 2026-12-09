import { isIsoDate } from "@resovia/core/rates";
import { isMonth } from "@resovia/core/staff";
import { AttendanceScreen } from "@/components/staff/attendance-screen";
import { staffContext } from "@/components/staff/frame";
import type { AttendanceDay, Correction, History } from "@/components/staff/types";

type Props = {
  searchParams: Promise<{ view?: string; date?: string; status?: string; month?: string }>;
};

export default async function StaffAttendancePage({ searchParams }: Props) {
  const frame = await staffContext("attendance");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const view = sp.view === "corrections" || sp.view === "history" ? sp.view : "daily";
  const date = sp.date && isIsoDate(sp.date) && sp.date <= ctx.mode.today ? sp.date : undefined;
  const day = await ctx.load<AttendanceDay>(`/attendance${date ? `?date=${date}` : ""}`);
  const status = ["approved", "rejected", "all"].includes(sp.status ?? "") ? sp.status! : "pending";
  const corrections =
    view === "corrections"
      ? (await ctx.load<{ corrections: Correction[] }>(`/attendance/corrections?status=${status}`))
          .corrections
      : undefined;
  const month = sp.month && isMonth(sp.month) ? sp.month : ctx.mode.today.slice(0, 7);
  const history =
    view === "history" ? await ctx.load<History>(`/attendance/history?month=${month}`) : undefined;
  return (
    <div className="flex flex-col gap-6">
      {header}
      <AttendanceScreen
        propertyId={ctx.property.id}
        view={view}
        day={day}
        corrections={corrections}
        correctionStatus={status}
        history={history}
        abilities={ctx.abilities}
      />
    </div>
  );
}

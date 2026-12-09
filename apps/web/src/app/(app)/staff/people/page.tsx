import { staffContext } from "@/components/staff/frame";
import { PeopleScreen } from "@/components/staff/people-screen";
import type { PeopleData } from "@/components/staff/types";

type Props = { searchParams: Promise<{ status?: string }> };

export default async function StaffPeoplePage({ searchParams }: Props) {
  const frame = await staffContext("people");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const data = await ctx.load<PeopleData>(`/people${sp.status === "all" ? "?status=all" : ""}`);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <PeopleScreen
        propertyId={ctx.property.id}
        data={data}
        abilities={ctx.abilities}
        full={ctx.mode.mode === "full"}
      />
    </div>
  );
}

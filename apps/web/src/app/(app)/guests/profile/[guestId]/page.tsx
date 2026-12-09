import { notFound } from "next/navigation";
import { GuestProfileScreen } from "@/components/comms/guest-profile";
import type { GuestProfileData } from "@/components/comms/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { getMe } from "@/lib/session";

type Props = { params: Promise<{ guestId: string }> };

export default async function GuestProfilePage({ params }: Props) {
  const { guestId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(guestId)) notFound();
  const frame = await moduleContext("guests", "guests", "guests:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const me = await getMe();
  const data = await ctx.load<GuestProfileData>(`/guest-profiles/${guestId}`);
  const canMessage =
    (me?.current?.features.includes("communication") ?? false) && ctx.can("communication:write");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <GuestProfileScreen
        propertyId={ctx.property.id}
        data={data}
        canWrite={ctx.canWrite}
        canMessage={canMessage}
      />
    </div>
  );
}

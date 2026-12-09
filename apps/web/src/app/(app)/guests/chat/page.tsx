import { ChatScreen } from "@/components/comms/chat-screen";
import type { ChatThreadData, Inbox } from "@/components/comms/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

const FILTERS = ["active", "unread", "all"];
type Props = { searchParams: Promise<{ filter?: string; b?: string }> };

export default async function GuestChatPage({ searchParams }: Props) {
  const frame = await moduleContext("guests", "chat", "guests:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const filter = FILTERS.includes(sp.filter ?? "") ? sp.filter! : "active";
  const inbox = await ctx.load<Inbox>(`/chat?filter=${filter}`);
  const bookingId =
    sp.b && /^[0-9a-f-]{36}$/i.test(sp.b) ? sp.b : (inbox.items[0]?.bookingId ?? null);
  const thread = bookingId
    ? await ctx.load<ChatThreadData>(`/chat/${bookingId}`).catch(() => null)
    : null;
  return (
    <div className="flex flex-col gap-6">
      {header}
      <ChatScreen
        propertyId={ctx.property.id}
        inbox={inbox}
        thread={thread}
        filter={filter}
        canWrite={ctx.canWrite}
        aiReply={ctx.features.includes("ai") && ctx.can("ai:use")}
      />
    </div>
  );
}

import { MessagesScreen, type LogFilters } from "@/components/comms/communication-screens";
import type { CommsOverview, DeliveryRow } from "@/components/comms/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

const pick = (v: string | undefined, allowed: readonly string[]) =>
  v && allowed.includes(v) ? v : "";

type Props = { searchParams: Promise<Partial<LogFilters>> };

export default async function MessageLogPage({ searchParams }: Props) {
  const frame = await moduleContext("communication", "messages", "communication:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const filters: LogFilters = {
    status: pick(sp.status, ["queued", "sent", "failed", "skipped"]),
    channel: pick(sp.channel, ["sms", "whatsapp", "email"]),
    kind: pick(sp.kind, [
      "booking_confirmed",
      "pre_arrival",
      "check_out_thank_you",
      "review_request",
      "manual",
    ]),
    q: (sp.q ?? "").slice(0, 80),
  };
  const params = new URLSearchParams({ limit: "100" });
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  const [log, overview] = await Promise.all([
    ctx.load<{ items: DeliveryRow[] }>(`/communication/messages?${params}`),
    ctx.load<CommsOverview>("/communication/overview"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <MessagesScreen
        propertyId={ctx.property.id}
        items={log.items}
        overview={overview}
        filters={filters}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}

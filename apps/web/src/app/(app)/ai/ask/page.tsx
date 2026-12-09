import { AskScreen } from "@/components/ai/ask-screen";
import type { Conversation, ConversationSummary, Usage } from "@/components/ai/types";
import { aiFrame } from "../frame";

type Props = { searchParams: Promise<{ c?: string }> };

export default async function AskPage({ searchParams }: Props) {
  const frame = await aiFrame("ask");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { c } = await searchParams;
  const { conversations } = await ctx.load<{ conversations: ConversationSummary[] }>(
    "/ai/conversations",
  );
  const usage = await ctx.load<Usage>("/ai/usage");
  const conversation =
    c && /^[0-9a-f-]{36}$/i.test(c)
      ? await ctx.load<Conversation>(`/ai/conversations/${c}`).catch(() => null)
      : null;
  return (
    <div className="flex flex-col gap-6">
      {header}
      <AskScreen
        key={conversation?.id ?? "new"}
        propertyId={ctx.property.id}
        propertyName={ctx.property.name}
        conversations={conversations}
        conversation={conversation}
        usage={usage}
      />
    </div>
  );
}

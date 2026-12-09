import { TemplatesScreen } from "@/components/comms/communication-screens";
import type { TemplateRow } from "@/components/comms/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function MessageTemplatesPage() {
  const frame = await moduleContext("communication", "templates", "communication:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const data = await ctx.load<{ items: TemplateRow[]; variables: string[] }>(
    "/communication/templates",
  );
  return (
    <div className="flex flex-col gap-6">
      {header}
      <TemplatesScreen
        propertyId={ctx.property.id}
        items={data.items}
        variables={data.variables}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}

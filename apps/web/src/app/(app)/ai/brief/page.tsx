import { BriefScreen } from "@/components/ai/brief-screen";
import { RefreshBriefButton } from "@/components/ai/refresh-brief";
import type { Brief } from "@/components/ai/types";
import { currentProperty, getMe } from "@/lib/session";
import { getT } from "@/i18n/server";
import { aiFrame } from "../frame";

export default async function BriefPage() {
  const me = await getMe();
  const property = me ? await currentProperty(me) : null;
  const frame = await aiFrame(
    "brief",
    property ? <RefreshBriefButton propertyId={property.id} /> : undefined,
  );
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { t, locale } = await getT();
  const brief = await ctx.load<Brief>("/ai/brief");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <BriefScreen brief={brief} t={t} locale={locale} />
    </div>
  );
}

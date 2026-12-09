import { GuestsScreen } from "@/components/comms/guests-screen";
import type { GuestList } from "@/components/comms/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { getT } from "@/i18n/server";

const FILTERS = ["all", "in_house", "upcoming", "returning", "vip"];
type Props = { searchParams: Promise<{ q?: string; filter?: string }> };

export default async function GuestsListPage({ searchParams }: Props) {
  const frame = await moduleContext("guests", "guests", "guests:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const filter = FILTERS.includes(sp.filter ?? "") ? sp.filter! : "all";
  const q = (sp.q ?? "").slice(0, 80);
  const params = new URLSearchParams({ filter, limit: "200" });
  if (q) params.set("q", q);
  const data = await ctx.load<GuestList>(`/guest-profiles?${params}`);
  const { t, locale } = await getT();
  return (
    <div className="flex flex-col gap-6">
      {header}
      <GuestsScreen data={data} q={q} filter={filter} t={t} locale={locale} />
    </div>
  );
}

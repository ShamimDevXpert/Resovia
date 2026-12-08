import { isCashCategory } from "@resovia/core/cashbox";
import { isIsoDate } from "@resovia/core/rates";
import { MovementsScreen, type MovementQuery } from "@/components/cashbox/movements-screen";
import type { CashboxToday, Movements } from "@/components/cashbox/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = { searchParams: Promise<Record<string, string | undefined>> };
const UUID = /^[0-9a-f-]{36}$/i;

/** Keeps only well-formed filters, so a hand-edited URL never turns into a 422. */
const clean = (sp: Record<string, string | undefined>): MovementQuery => ({
  cashboxId: sp.cashboxId && UUID.test(sp.cashboxId) ? sp.cashboxId : undefined,
  from: sp.from && isIsoDate(sp.from) ? sp.from : undefined,
  to: sp.to && isIsoDate(sp.to) ? sp.to : undefined,
  direction: sp.direction === "in" || sp.direction === "out" ? sp.direction : undefined,
  category: sp.category && isCashCategory(sp.category) ? sp.category : undefined,
  q: sp.q?.trim().slice(0, 100) || undefined,
  page: Math.max(1, Number(sp.page) || 1),
});

export default async function CashboxMovementsPage({ searchParams }: Props) {
  const frame = await moduleContext("cashbox", "movements", "cashbox:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const query = clean(await searchParams);
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, String(v));
  const [today, data] = await Promise.all([
    ctx.load<CashboxToday>("/cashbox/today"),
    ctx.load<Movements>(`/cashbox/movements?${params.toString()}`),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <MovementsScreen
        propertyId={ctx.property.id}
        timeZone={ctx.property.timezone}
        cashboxes={today.cashboxes}
        data={data}
        query={query}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}

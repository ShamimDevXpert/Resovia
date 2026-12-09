import { isDepartment, MOVE_KINDS } from "@resovia/core/inventory";
import { isIsoDate } from "@resovia/core/rates";
import { MovementsScreen, type MoveQuery } from "@/components/inventory/movements-screen";
import type { StockMoves } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = { searchParams: Promise<Record<string, string | undefined>> };
const UUID = /^[0-9a-f-]{36}$/i;

export default async function InventoryMovementsPage({ searchParams }: Props) {
  const frame = await moduleContext("inventory", "movements", "inventory:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const query: MoveQuery = {
    kind: sp.kind && (MOVE_KINDS as readonly string[]).includes(sp.kind) ? sp.kind : undefined,
    department: sp.department && isDepartment(sp.department) ? sp.department : undefined,
    from: sp.from && isIsoDate(sp.from) ? sp.from : undefined,
    to: sp.to && isIsoDate(sp.to) ? sp.to : undefined,
    itemId: sp.itemId && UUID.test(sp.itemId) ? sp.itemId : undefined,
  };
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
  params.set("page", String(Math.max(1, Number(sp.page) || 1)));
  const data = await ctx.load<StockMoves>(`/inventory/moves?${params.toString()}`);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <MovementsScreen
        propertyId={ctx.property.id}
        timeZone={ctx.property.timezone}
        data={data}
        query={query}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}

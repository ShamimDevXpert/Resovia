import { ItemsScreen, type ItemQuery } from "@/components/inventory/items-screen";
import type { StockItems, Supplier } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = { searchParams: Promise<Record<string, string | undefined>> };
const SHOW = ["active", "low", "inactive", "all"];

export default async function InventoryItemsPage({ searchParams }: Props) {
  const frame = await moduleContext("inventory", "items", "inventory:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const query: ItemQuery = {
    q: sp.q?.trim().slice(0, 100) || undefined,
    show: sp.show && SHOW.includes(sp.show) ? sp.show : undefined,
    category: sp.category?.trim().slice(0, 40) || undefined,
  };
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
  const data = await ctx.load<StockItems>(`/inventory/items?${params.toString()}`);
  const suppliers = await ctx.load<Supplier[]>("/inventory/suppliers");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <ItemsScreen
        propertyId={ctx.property.id}
        data={data}
        suppliers={suppliers}
        query={query}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}

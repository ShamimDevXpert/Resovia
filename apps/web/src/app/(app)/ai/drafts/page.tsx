import { DraftsScreen } from "@/components/ai/drafts-screen";
import type { DraftList, RoomOption, StockOption, SupplierOption } from "@/components/ai/types";
import { aiFrame } from "../frame";

type Props = { searchParams: Promise<{ status?: string }> };
const FILTERS = ["pending", "decided", "all"] as const;
type Filter = (typeof FILTERS)[number];

export default async function DraftsPage({ searchParams }: Props) {
  const frame = await aiFrame("drafts");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const filter: Filter = FILTERS.includes(sp.status as Filter) ? (sp.status as Filter) : "pending";
  const list = await ctx.load<DraftList>(`/ai/drafts?status=${filter}`);
  const kinds = new Set(list.drafts.map((d) => d.kind));
  const safe = <T,>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

  // Only what the listed drafts need, and only what this role may read.
  const rooms: RoomOption[] =
    (kinds.has("hk_task") || kinds.has("maintenance_ticket")) && ctx.can("rooms:read")
      ? (await safe(ctx.load<{ id: string; number: string }[]>("/rooms"), [])).map((r) => ({
          id: r.id,
          number: r.number,
        }))
      : [];
  const stock: StockOption[] =
    kinds.has("stock_in") && ctx.can("inventory:read")
      ? (
          await safe(
            ctx.load<{ items: { id: string; name: string; unit: string }[] }>("/inventory/items"),
            { items: [] },
          )
        ).items.map((i) => ({ id: i.id, name: i.name, unit: i.unit }))
      : [];
  let suppliers: SupplierOption[] = [];
  if (kinds.has("stock_in") || kinds.has("expense")) {
    const fromInventory = ctx.can("inventory:read")
      ? await safe(
          ctx.load<{ id: string; name: string; isActive: boolean }[]>("/inventory/suppliers"),
          [],
        )
      : [];
    const list2 = fromInventory.length
      ? fromInventory.filter((s) => s.isActive)
      : ctx.can("expenses:read")
        ? (
            await safe(ctx.load<{ suppliers: { id: string; name: string }[] }>("/expense-form"), {
              suppliers: [],
            })
          ).suppliers
        : [];
    suppliers = list2.map((s) => ({ id: s.id, name: s.name }));
  }
  return (
    <div className="flex flex-col gap-6">
      {header}
      <DraftsScreen
        propertyId={ctx.property.id}
        list={list}
        filter={filter}
        opts={{ rooms, stock, suppliers }}
      />
    </div>
  );
}

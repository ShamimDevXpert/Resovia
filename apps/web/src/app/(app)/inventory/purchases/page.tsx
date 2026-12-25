import { PO_STATUSES } from "@resovia/core/inventory";
import { PurchasesScreen } from "@/components/inventory/purchases-screen";
import type { PoSummary, StockItems, Supplier } from "@/components/ops/types";
import { receiptAction } from "@/components/ai/receipt-action";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function InventoryPurchasesPage({ searchParams }: Props) {
  const receipt = await receiptAction("stock_in");
  const frame = await moduleContext(
    "inventory",
    "purchases",
    "inventory:write",
    receipt ? { actions: receipt } : undefined,
  );
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const status =
    sp.status === "all" || (sp.status && (PO_STATUSES as readonly string[]).includes(sp.status))
      ? sp.status
      : "open";
  const orders = await ctx.load<PoSummary[]>(
    `/inventory/purchase-orders${status === "all" ? "" : `?status=${status}`}`,
  );
  const suppliers = await ctx.load<Supplier[]>("/inventory/suppliers");
  const items = ctx.canWrite ? (await ctx.load<StockItems>("/inventory/items")).items : [];
  return (
    <div className="flex flex-col gap-6">
      {header}
      <PurchasesScreen
        propertyId={ctx.property.id}
        orders={orders}
        suppliers={suppliers.filter((s) => s.isActive)}
        items={items}
        status={status}
        canWrite={ctx.canWrite}
        canPay={ctx.can("expenses:write") && ctx.can("expenses:read")}
      />
    </div>
  );
}

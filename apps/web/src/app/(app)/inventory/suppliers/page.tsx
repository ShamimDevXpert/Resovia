import { SuppliersScreen } from "@/components/inventory/suppliers-screen";
import type { Supplier } from "@/components/ops/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function InventorySuppliersPage() {
  const frame = await moduleContext("inventory", "suppliers", "inventory:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const suppliers = await ctx.load<Supplier[]>("/inventory/suppliers");
  return (
    <div className="flex flex-col gap-6">
      {header}
      <SuppliersScreen propertyId={ctx.property.id} suppliers={suppliers} canWrite={ctx.canWrite} />
    </div>
  );
}

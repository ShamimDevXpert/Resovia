import "server-only";
import type { ModuleContext } from "@/components/rooms-rates/module-frame";
import type { OrderAbilities } from "./order-detail";
import type { Approver } from "./types";

/** What the signed-in member may do to an order, plus the managers who can approve with a PIN. */
export async function orderAbilities(
  ctx: ModuleContext,
  outlet: { waiterDiscountLimitBps: number },
  roundingPaisa: number,
): Promise<OrderAbilities> {
  const canApprove = ctx.can("restaurant:approve");
  return {
    canWrite: ctx.canWrite,
    canSettle: ctx.can("restaurant:settle"),
    canApprove,
    waiterDiscountLimitBps: outlet.waiterDiscountLimitBps,
    roundingPaisa,
    approvers:
      canApprove || !ctx.canWrite ? [] : await ctx.load<Approver[]>("/restaurant/approvers"),
  };
}

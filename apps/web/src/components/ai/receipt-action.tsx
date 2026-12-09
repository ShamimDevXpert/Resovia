import "server-only";
import { DRAFT_RULES } from "@resovia/core/ai";
import { currentProperty, getMe } from "@/lib/session";
import { ReceiptButton } from "./receipt-button";

/**
 * The "Draft from receipt" header action, when the plan has Resovia AI and the
 * member may both use it and record what the draft becomes.
 */
export async function receiptAction(target: "expense" | "stock_in") {
  const me = await getMe();
  if (!me?.current) return null;
  const { features, permissions } = me.current;
  const can = (p: string) => permissions.includes("*") || permissions.includes(p);
  const rule = DRAFT_RULES[target];
  if (!features.includes("ai") || !features.includes(rule.feature)) return null;
  if (!can("ai:use") || !can(rule.permission)) return null;
  const property = await currentProperty(me);
  return property ? <ReceiptButton propertyId={property.id} target={target} /> : null;
}

import { DEFAULT_SERVICES } from "@resovia/core/services";
import { and, eq } from "drizzle-orm";
import type { Tx } from "../client";
import {
  createExpense,
  createPurchaseOrder,
  createServiceItem,
  createStockItem,
  createSupplier,
  ensureExpenseCategories,
  ensureMealPlans,
  issueStock,
  receivePurchaseOrder,
  type OpsActor,
} from "../operations/index";
import * as s from "../schema/index";

const kg = (n: number) => Math.round(n * 1000);

/**
 * Azure Bay's store and side services: two suppliers, a dozen stock items (two
 * running low), one order half received and part paid from the bank, an issue
 * to the kitchen, the service price list and the standard meal plans.
 */
export async function seedOperations(
  tx: Tx,
  opts: { tenantId: string; propertyId: string; managerUserId: string },
) {
  const actor: OpsActor = { tenantId: opts.tenantId, userId: opts.managerUserId };
  const propertyId = opts.propertyId;
  const bazar = await createSupplier(tx, actor, {
    propertyId,
    name: "Karim Bazar Traders",
    contactName: "Abdul Karim",
    phone: "+8801812000101",
    address: "Kolatoli Road, Cox's Bazar",
  });
  const linen = await createSupplier(tx, actor, {
    propertyId,
    name: "Coastal Linen Supply",
    contactName: "Nasrin Akter",
    phone: "+8801812000202",
  });

  const items: [string, string, string, string, number, number, number, string][] = [
    // name, nameBn, category, unit, on hand, reorder level, cost (৳), supplier
    ["Miniket rice", "মিনিকেট চাল", "Kitchen", "kg", 40, 25, 78, bazar.id],
    ["Soybean oil", "সয়াবিন তেল", "Kitchen", "litre", 6, 10, 185, bazar.id],
    ["Lentils (masoor)", "মসুর ডাল", "Kitchen", "kg", 12, 5, 135, bazar.id],
    ["Eggs", "ডিম", "Kitchen", "dozen", 8, 4, 150, bazar.id],
    ["Sugar", "চিনি", "Kitchen", "kg", 9, 5, 130, bazar.id],
    ["Tea leaves", "চা পাতা", "Kitchen", "kg", 2, 1, 520, bazar.id],
    ["Mineral water 500 ml", "মিনারেল ওয়াটার ৫০০ মিলি", "Minibar", "bottle", 96, 48, 15, bazar.id],
    ["Soap bar", "সাবান", "Amenities", "pcs", 18, 40, 22, linen.id],
    ["Shampoo sachet", "শ্যাম্পু স্যাশে", "Amenities", "pcs", 220, 100, 4, linen.id],
    ["Bath towel", "বাথ টাওয়েল", "Linen", "pcs", 64, 30, 450, linen.id],
    ["Bedsheet (double)", "বেডশিট (ডাবল)", "Linen", "pcs", 48, 24, 900, linen.id],
    ["Floor cleaner", "ফ্লোর ক্লিনার", "Cleaning", "litre", 7, 5, 160, linen.id],
  ];
  const ids = new Map<string, string>();
  for (const [name, nameBn, category, unit, onHand, reorder, cost, supplierId] of items) {
    const item = await createStockItem(tx, actor, {
      propertyId,
      name,
      nameBn,
      category,
      unit,
      reorderLevelMilli: kg(reorder),
      defaultSupplierId: supplierId,
      openingMilli: kg(onHand),
      openingUnitCostPaisa: cost * 100,
    });
    ids.set(name, item.id);
  }

  await issueStock(tx, actor, {
    propertyId,
    department: "kitchen",
    note: "Breakfast and lunch prep",
    lines: [
      { itemId: ids.get("Miniket rice")!, quantityMilli: kg(8) },
      { itemId: ids.get("Eggs")!, quantityMilli: kg(3) },
      { itemId: ids.get("Soybean oil")!, quantityMilli: kg(2) },
    ],
  });
  await issueStock(tx, actor, {
    propertyId,
    department: "housekeeping",
    lines: [
      { itemId: ids.get("Soap bar")!, quantityMilli: kg(6) },
      { itemId: ids.get("Shampoo sachet")!, quantityMilli: kg(40) },
    ],
  });

  const po = await createPurchaseOrder(tx, actor, {
    propertyId,
    supplierId: bazar.id,
    note: "Weekly bazar",
    place: true,
    lines: [
      { itemId: ids.get("Soybean oil")!, quantityMilli: kg(20), unitCostPaisa: 18_000 },
      { itemId: ids.get("Miniket rice")!, quantityMilli: kg(50), unitCostPaisa: 7_600 },
    ],
  });
  const oil = po.lines.find((l) => l.item.id === ids.get("Soybean oil"))!;
  const received = await receivePurchaseOrder(tx, actor, {
    propertyId,
    poId: po.id,
    note: "Rice comes Thursday",
    lines: [{ lineId: oil.id, quantityMilli: kg(20) }],
  });
  await ensureExpenseCategories(tx, actor, propertyId);
  await createExpense(tx, actor, {
    propertyId,
    supplierId: bazar.id,
    purchaseOrderId: received.id,
    description: `Part payment for ${received.code}`,
    amountPaisa: 200_000,
    paidFrom: "bank",
    reference: "BEFTN 448120",
  });
  const [utilities] = await tx
    .select({ id: s.expenseCategories.id })
    .from(s.expenseCategories)
    .where(
      and(
        eq(s.expenseCategories.propertyId, propertyId),
        eq(s.expenseCategories.code, "utilities"),
      ),
    );
  if (utilities)
    await createExpense(tx, actor, {
      propertyId,
      categoryId: utilities.id,
      description: "Electricity bill (PDB)",
      amountPaisa: 4_850_000,
      paidFrom: "bank",
      reference: "bKash Biller 7731",
    });

  for (const svc of DEFAULT_SERVICES)
    await createServiceItem(tx, actor, {
      propertyId,
      kind: svc.kind,
      name: svc.name.en,
      nameBn: svc.name.bn,
      unit: svc.unit,
      pricePaisa: svc.pricePaisa,
    });
  await ensureMealPlans(tx, actor, propertyId);
}

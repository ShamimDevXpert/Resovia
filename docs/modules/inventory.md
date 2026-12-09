# Inventory

Route `/inventory` · feature `inventory` · Business, Ultra and POS · read `inventory:read`, write `inventory:write`. Housekeeping, kitchen and accountant roles can read.

The store for one property: stock items, suppliers, purchase orders and an append-only list of stock movements. Quantities are integer thousandths of the item's unit (1.5 kg = 1500), money is paisa. Rules live in `@resovia/core/inventory`, the database layer in `packages/db/src/operations/inventory.ts`.

## Screens

| Tab             | Route                  | What it does                                                                                                                                                                                                                                                 |
| --------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Items           | `/inventory/items`     | Active items, running low, out of stock and stock value. Filter by active/low/inactive, category and search. **Add item** (with stock on hand today and its cost), **Issue stock** (one slip, many lines, to a department), **Count or write off** per item. |
| Movements       | `/inventory/movements` | Every move, newest first: opening, purchase, issue, adjustment, with the balance after. Filters for type, department and dates; paging. **Reverse** adds an opposite move.                                                                                   |
| Purchase orders | `/inventory/purchases` | Open orders by default. **New purchase order** as a draft or placed. The order opens in a dialog with **Place order**, **Receive goods** (partial deliveries, delivery-note price wins), **Cancel order** and **Pay supplier**.                              |
| Suppliers       | `/inventory/suppliers` | Name, contact, phone, email, address, active flag. Suppliers are also the payees for expenses.                                                                                                                                                               |

## Rules

- **Append-only moves.** `stock_moves` is insert-only for the app role. A mistake is fixed with a reversal move (`reverses_id`, unique, so a move is reversed once). Reversing a receipt takes the quantity back off its order line.
- **No negative stock.** Each move locks the item row and refuses a balance below zero. The item keeps `on_hand_milli` and a **weighted average cost**, recomputed on every receipt.
- **Low stock** = on hand at or below the reorder level; **out** = zero. The dashboard shows a "low stock" priority that links to `/inventory/items?show=low`.
- **Issues are consumption.** Issuing to the kitchen, bar, housekeeping, maintenance or front office is how usage is recorded. POS sales do **not** deduct stock per recipe (see "Not built").
- **Purchase orders:** draft → ordered → partially received → received, or cancelled (only before anything arrives). Order codes `PO-0001` per property. The first receipt sets an item's default supplier if it had none.
- **Paying a supplier** is an expense linked to the order (see Expenses). The order tracks `paid_paisa`; "Due" = value received − paid.

## Not built

- Recipe-level deduction from restaurant sales, transfers between stores or properties, barcode scanning, stock valuation methods other than weighted average.

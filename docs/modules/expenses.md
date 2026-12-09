# Expenses

Route `/expenses` · feature `expenses` · Business, Ultra and POS · read `expenses:read`, write `expenses:write` (owner, manager, cashier, accountant). Restaurant managers can read.

## Screens

| Tab        | Route                  | What it does                                                                                                                                                                                                |
| ---------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expenses   | `/expenses/expenses`   | This month by default: total, from cash, from bank, a chip per category (click to filter). Filters for dates, cash or bank, status and search; paging. **Add expense**, view or attach a receipt, **Void**. |
| Categories | `/expenses/categories` | Twelve default categories added on first visit (purchases, food, supplies, utilities, salaries and so on), with this month's total. Add, rename (with Bangla name) or deactivate.                           |

`/expenses/expenses?pay=<poId>` opens the add dialog filled in for a supplier payment (the **Pay supplier** button on a purchase order).

## Rules

- **Paid from a cashbox:** the expense is dated today and posts a cash out of the chosen open drawer (`petty_expense`, or `supplier_payment` when it pays an order), with `source_type = 'expense'`. With no drawer open only bank expenses can be recorded.
- **Paid from the bank:** any date up to today, with an optional reference (cheque or transfer id).
- **Supplier payments** are capped at what the order still owes and default to the Purchases category.
- **Void** keeps the row and its number (`EX-0001`). Cash goes back into its drawer with a reversal entry, only while that drawer day is open; bank expenses can be voided any time. The order's paid amount comes down.
- Cashbox entries made by an expense can only be reversed by voiding the expense (`reverseCashboxEntry` refuses them otherwise).
- **Receipts** are a photo (JPG, PNG, WebP) or PDF up to 10 MB in private R2 storage under `tenants/<t>/properties/<p>/receipts/`. Upload goes browser → presigned PUT; the API checks the object exists before attaching it. Viewing uses a 5-minute link. R2 keys are not configured yet, so uploads fail with a clear message until they are.
- Manual petty cash in the Cashbox is still allowed. It appears in the P&L as "Cash paid out without an expense record".

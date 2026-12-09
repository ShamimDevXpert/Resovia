# Finance

Route `/finance` · feature `finance` · Business and Ultra · read `finance:read` (owner, manager, accountant).

## Screens

| Tab           | Route          | What it does                                                                                                                                                                                                                                     |
| ------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Profit & loss | `/finance/pnl` | One year by month (this year runs to the current month): income by source, expenses by category, net profit and margin, service charge and VAT as memo lines. Year picker, **Download CSV** (en or bn), **Print or PDF** (`/print/finance/pnl`). |

## How the numbers are made

- **Income** is net of service charge and VAT, by service date:
  - Folio lines, classified by the line they came from: room nights → Rooms; restaurant orders sent to a room → Restaurant & bar; service sales → Services; meal plan charges → Meals; any other extra → Extras. Reversal lines net out against their source.
  - Restaurant orders settled other than to a room → Restaurant & bar.
  - Service sales paid in cash → Services.
- **Expenses** are posted (not void) expenses by category and expense date, plus cash paid out of a cashbox as petty expense or supplier payment **without** an expense record ("Cash paid out without an expense record").
- **Stock issues are not expenses.** Purchases count when they are paid, so stock is never counted twice.
- Payments, deposits and refunds are cash movements, not income, and do not appear.

## Not built

- Balance sheet, cash-flow statement, accounts payable ageing, budgets, multi-property consolidation.
- When no year is given the API uses the server's calendar year; the screen always asks for the property's year.

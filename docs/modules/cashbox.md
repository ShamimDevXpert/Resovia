# Cashbox

Route `/cashbox` · feature `cashbox` · Starter and above (and POS) · read `cashbox:read`, write `cashbox:write`, close day `cashbox:close`, approve a variance `cashbox:approve`.

Every property has a **front desk** drawer and one **restaurant** drawer per outlet (a restaurant-only property has only outlet drawers). Each drawer is opened for the day with a counted float, takes cash in and out by category, and is closed with the cash counted by denomination. Restaurant cash reaches the front desk only as a **handover**.

## Screens

| Tab         | Route                | What it does                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today       | `/cashbox/today`     | Open banner (opened by, time, float) with **Cash in**, **Cash out** and **Close day**. "Cash in the drawer now (expected)" = float + in − out. "Where cash came from" and "Where cash went" bars by category. Restaurant & bar drawers with "Cash on the property now". Today's movements, each reversible while the day is open. `?box=<id>` shows an outlet drawer, which adds **Hand over to front desk**. |
| Movements   | `/cashbox/movements` | Every entry, newest first. Filters: drawer, direction, category, business dates, note search; net total; paging. Filters live in the URL.                                                                                                                                                                                                                                                                     |
| Closed days | `/cashbox/closed`    | Business date, opened and closed by, expected vs counted, variance chip, the count by denomination, note and approver. Managers set their approval PIN here.                                                                                                                                                                                                                                                  |

The first visit to a property with no drawers shows **Set up cashboxes** (`POST /cashbox/setup`, safe to repeat).

## Rules

- **Append-only ledger.** `cashbox_entries` is insert-only for the app role. A mistake is fixed with **Reverse**: a new entry with the opposite direction, the same category and `reverses_id`, so each category nets out by itself. An entry is reversed at most once, a reversal cannot be reversed, and reversals are only allowed while the entry's day is open (after the close, record a new cash in or cash out). Cash that came from a payment is corrected by a refund in Payments.
- **One open session per drawer**: partial unique index `cashbox_sessions_one_open_uq (tenant_id, cashbox_id) WHERE status = 'open'`.
- **Entries only go into an open day**: a trigger locks the session row (`FOR SHARE`) and refuses inserts into a closed session, so a close waits for in-flight entries. Closed sessions and session openings cannot be changed (trigger), and sessions are never deleted (no grant).
- **No negative drawer**: cash out, a refund or a handover larger than the expected cash is refused (`insufficient_cash`).
- **Handover** = two entries in one transaction sharing a `handover_id`: `handover_out` from the outlet drawer and `handover_in` into the front desk drawer. Both drawers must be open. Reversing either leg reverses both. "Cash on the property now" does not change.
- **Close day**: count ৳1000, 500, 200, 100, 50, 20, 10, 5, 2, 1. Variance = counted − expected (negative = short). If its size is **over** `properties.cash_variance_limit_paisa` (default ৳500), a manager must approve with their PIN and a note. The PIN check runs in its own transaction so a wrong PIN still counts; five wrong PINs lock that manager's PIN for 15 minutes.
- Categories in: room booking (system, from Payments), other services (front desk), restaurant sales (outlets), handover from outlet (system), float top-up, other. Out: guest refund (system), petty cash expense, supplier payment, staff advance, owner withdrawal, bank deposit, handover to front desk (system), other. Source: `@resovia/core/cashbox`.

## Payments seam

The Payments module (check-in, folio and payments) calls, inside its own transaction:

```ts
const { sessionId } = await requireOpenCashboxSession(tx, { propertyId }); // CashboxError "cashbox_not_open"
await postCashboxEntry(
  tx,
  {
    sessionId,
    direction: "in",
    category: "room_payment",
    amountPaisa,
    sourceType: "payment",
    sourceId: paymentId,
  },
  { tenantId, userId },
);
```

Refunds post `direction: "out", category: "refund"`. `payments.cashbox_session_id` points at the session (FK added by 0006).

## Data

Migration `0006_cashbox.sql`: `cashboxes`, `cashbox_sessions`, `cashbox_entries`, `approval_pins`, plus `properties.cash_variance_limit_paisa` and `payments.cashbox_session_id`. Every table has `tenant_id`, ENABLE + FORCE RLS and the standard policy; children reference parents by `(tenant_id, id)`. CHECKs tie each category to its side, a handover id to the handover categories, and a closed session's variance to counted − expected. PINs are scrypt hashes.

## API

All under `/api/v1/properties/{propertyId}`: `GET cashbox/today?cashboxId=`, `GET cashbox/movements`, `GET cashbox/closed-days`, `GET cashbox/approvers`, `POST cashbox/setup`, `POST cashbox/{cashboxId}/open`, `POST cashbox/{cashboxId}/entries`, `POST cashbox/{cashboxId}/handover`, `POST cashbox/{cashboxId}/close`, `POST cashbox-entries/{entryId}/reverse`, `PUT cashbox/approval-pin`. Writes take `Idempotency-Key` and are audited (the PIN never is).

## Stubbed or not yet built

- The Restaurant module (POS) does not exist yet, so restaurant drawers take **Restaurant sales** by hand; POS will post them.
- Room payments in the demo seed are written straight into the ledger; once Payments merges, they come from real payments.
- No screen yet to change the variance limit (database default ৳500) or to add, rename or switch off a drawer.
- The demo approval PIN for the owner and the manager is `2580`.

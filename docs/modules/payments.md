# Payments, check-in, check-out and folios

Route `/payments` · feature `payments` · Starter and above · read `payments:read`, write `payments:write`, refunds `payments:refund`.
Check-in and check-out live on the booking page (`/bookings/{id}`) behind `bookings:write`; manager overrides need `bookings:override`.

## Rules (folio math, `@resovia/core/folio`)

`docs/PLAN.md` section 9 was still a stub when this shipped, so the rules and their tests come from the founder's brief:

1. Service charge on each line's net amount (property setting, default 10% = 1000 bps).
2. VAT on net + service charge (default 15% = 1500 bps).
3. Each tax rounds to whole paisa **per line**, half away from zero, so a reversal is the exact negative of its line.
4. The grand total rounds to the property's unit (default ৳1, `properties.invoice_rounding_paisa`); the difference is shown as a **Rounding** line.
5. Tax is frozen on the line when it is posted. Changing the property's rates never rewrites an old bill.
6. Balance = total − payments + refunds. Check-out needs a balance of zero, unless the bill goes to a company (the balance becomes a receivable, folio status `billed_to_company`). An overpaid folio must be refunded first.

Tests: `packages/core/src/folio/folio.test.ts` (50 cases), `packages/db/test/folios-repo.test.ts`, `packages/api/test/front-desk.test.ts`, `apps/web/e2e/front-desk.spec.ts`.

## Check-in panel (booking page, confirmed bookings)

- Room per stay line, same room type. Only ready rooms (vacant and clean) can be picked; dirty rooms need a manager override; occupied and out-of-order rooms never.
- Guest ID type and number (stored on the guest for the guest register) and an optional photo, uploaded to the private bucket like other ID scans.
- Early check-in: before the property's check-in time (default 14:00) on the arrival day, a fee of 50% of the first night by default (flat or share of a night, per property). A manager can waive or change it.
- Room bill, extras, paid and balance, computed in the browser with the same core rules the server uses.
- "Take payment now (optional)".
- Walk-in: the drawer creates the booking and opens this panel with the guest's ID still to fill.

Check-in posts one room line per night, the booking discount and the early fee, flips the status (Bookings' `changeBookingStatus`, which marks rooms occupied) and records the payment, in one transaction.

## Folio and check-out (in house)

- Folio lines (date, item, amount, total) with **Reverse** for managers: a new negative line with a reason; nothing is ever edited or deleted.
- Add extra (taxed) or adjustment (manager, untaxed by default).
- Check-out: late fee after the check-out time (default 12:00, 50% of the last night), bill to company (name, address, BIN), SMS and email receipt (both log to the server console until a provider is added). Check-out issues a numbered invoice (`INV-000001` per property) with a frozen snapshot, sets rooms to vacant dirty and puts a `housekeeping.task_requested` event per room on the property feed.
- Invoice: `/print/invoice/{bookingId}`, a tax invoice after check-out and a pro-forma before. Print or "Save as PDF" from the browser.

## Payments page

| Tab          | Route               | What it does                                                                                                                                           |
| ------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| All payments | `/payments/all`     | Every payment and refund: date range, method, search (booking, guest, receipt, reference); received, refunded and net; links to receipts and bookings. |
| Due          | `/payments/due`     | In-house and departed stays with a balance, including company bills.                                                                                   |
| Refunds      | `/payments/refunds` | Refunds only, with their reasons.                                                                                                                      |

Receipts: `/print/receipt/{paymentId}`, one per payment or refund (`RC-000001` per property). Refunds are made from the payment (booking page), as a negative row pointing at it, never above what is left to refund.

## Cash and the cashbox

Cash payments and cash refunds need the property's front-desk cashbox to be open. They call the Cashbox module's `requireOpenCashboxSession` and `postCashboxEntry` (category `room_payment` in, `refund` out) inside the same transaction and store `payments.cashbox_session_id`. The Payments page shows the drawer state and an **Open cashbox** shortcut (`POST /payments/cashbox/open`); counting and closing are on `/cashbox`.

## Data (migration 0005)

- `properties`: `check_in_time`, `check_out_time`, early and late fee mode and value, `invoice_rounding_paisa`, `vat_registration_no`.
- `guests`: `id_kind`, `id_number`.
- `folios` (one per booking; open, settled, billed to company; company details), `folio_lines` (append-only; `reverses_id` unique, so a line is reversed at most once; `total = amount + service charge + VAT` checked by the database), `invoices` (append-only snapshot), `document_counters` (invoice and receipt numbers).
- `payments` (from 0004) gains `folio_id`, `reverses_id` (refund → payment), `cashbox_session_id` (FK added by 0006), `receipt_no`, `reason`. The app role can only SELECT and INSERT payments, folio lines and invoices.

All new tables have FORCE row level security on `tenant_id`.

## API

| Method | Path (under `/api/v1/properties/{propertyId}`)                                   |                                                                             |
| ------ | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| GET    | `/bookings/{id}/folio`                                                           | Lines, payments, totals, stay policy, late check-out preview, cashbox state |
| POST   | `/bookings/{id}/check-in`                                                        | Rooms, ID, early fee choice, optional payment                               |
| POST   | `/bookings/{id}/check-out`                                                       | Late fee choice, bill to company, receipt channels                          |
| POST   | `/bookings/{id}/folio/charges`                                                   | Extra or adjustment                                                         |
| POST   | `/bookings/{id}/folio/lines/{lineId}/reverse`                                    | Reverse a line (manager)                                                    |
| PUT    | `/bookings/{id}/folio/bill-to`                                                   | Set or clear the company                                                    |
| POST   | `/bookings/{id}/folio/payments`                                                  | Take a payment                                                              |
| GET    | `/bookings/{id}/invoice`                                                         | Issued invoice or pro-forma                                                 |
| GET    | `/payments/list`, `/payments/due`, `/payments/{id}/receipt`, `/payments/cashbox` | Payments page                                                               |
| POST   | `/payments/{id}/refund`                                                          | Refund (needs `payments:refund`)                                            |
| POST   | `/payments/cashbox/open`                                                         | Open the front-desk drawer with a float                                     |

`POST /bookings/{id}/status` no longer accepts `checked_in` or `checked_out` (422 `use_front_desk`), and `POST /bookings/{id}/payments` takes positive amounts only.

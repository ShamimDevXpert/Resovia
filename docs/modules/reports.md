# Reports & night audit

Route `/reports` · feature `reports` · Starter and above · read `reports:read`; run the night audit or change its settings `night_audit:run` (owner, manager).

## Screens

| Tab              | Route                  | What it does                                                                                                  |
| ---------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| Occupancy        | `/reports/occupancy`   | Occupancy %, ADR, RevPAR, rooms sold and available, per night and for the range. Needs `bookings`.            |
| Revenue          | `/reports/revenue`     | Room revenue by booking source (direct, walk-in, phone, OTA…), nights and share. Needs `bookings`.            |
| Payments         | `/reports/payments`    | Payments by method (cash, card, bKash, Nagad, bank…): folio payments net of refunds, plus POS non-room sales. |
| Cashbox          | `/reports/cashbox`     | Closed and open sessions: opening, cash in, cash out, expected, counted, variance, who closed, approvals.     |
| Restaurant items | `/reports/restaurant`  | POS sales by item: quantity, gross, share, with an outlet filter. Needs `restaurant`.                         |
| Night audit      | `/reports/night-audit` | Business date, next audit time, last runs with what each did, **Run now** (only when due) and settings.       |

Every report has a date range (presets: today, yesterday, last 7 days, this month, last month; custom up to 366 days), **CSV** and **PDF**.

- CSV: UTF-8 with BOM (Excel opens Bangla correctly), CRLF, money in taka with two decimals, headers in the user's language. Cells starting with `= + - @` are defused.
- PDF: `/print/reports/<tab>` is a print-optimised page that opens the print dialog; choose **Save as PDF**. Same approach as invoices, so Bangla shapes correctly.

## Definitions (`@resovia/core/reports`)

- **Room nights sold**: nights of `booking_rooms` for bookings that are checked in or checked out, plus confirmed bookings from the open business date on. Tentative, cancelled and no-show are excluded.
- **Room revenue**: the nightly rate of each sold night, after the booking discount (prorated across nights), before service charge and VAT.
- **Available**: active rooms minus rooms blocked (out of order) that night. Uses today's room list for past dates.
- **Occupancy** = sold ÷ available. **ADR** = revenue ÷ sold. **RevPAR** = revenue ÷ available.

## Night audit

Closes one business date per property. Runs at `night_audit_time` (default `02:00` property time) on the following morning.

Steps for business date D, in one transaction:

1. **Room charges.** Check-in already posts every night of the stay to the folio. The audit only posts a night of D for an in-house stay that has no effective room charge for D (an extended stay, or a charge that was reversed). It never double-charges.
2. **No-shows.** Confirmed bookings arriving on or before D that never checked in become `no_show` (through `changeBookingStatus`, so availability frees up). No fee is charged.
3. **Stay-over tasks** for D+1 via Housekeeping's `createStayOverTasks`.
4. **Warnings**: cashboxes still open, departures due on D that never checked out, tentative (unconfirmed) arrivals.
5. **Figures** for the day (occupancy, ADR, RevPAR, room revenue, restaurant sales, payments by method).
6. Rolls `properties.business_date` to D+1, writes `audit_logs` and a `night_audit.completed` event.

Then the **daily report** (one page, en or bn per recipient) is emailed to the owners, or to the managers if there is no owner, unless `daily_report_email` is off. Until an email provider is set up it is written to the server log.

Idempotency: one `night_audit_runs` row per property and business date (unique). A completed date is never run again; a failed run can be retried. Catch-up: if several dates are missed, each run queues the next one, one day at a time.

### Scheduling (Inngest)

- `night-audit-scheduler`: cron every 15 minutes, calls `app.night_audit_due(now)` and sends `resovia/night-audit.due` for every property whose audit is due.
- `night-audit`: one at a time per property, idempotency key `propertyId-businessDate`, 3 retries. Steps: close business date, email daily report, check for missed days.
- Served at `/api/inngest`. Local: `INNGEST_DEV=1` and `npx inngest-cli dev -u http://localhost:3000/api/inngest`.
- Production: create an Inngest app, set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY`, and sync `https://<domain>/api/inngest`.

## Data

Migration `0009_night_audit`: `properties.business_date` (null until the first audit = the calendar date), `night_audit_time`, `daily_report_email`; table `night_audit_runs` (status, trigger, summary json, warnings, report emailed at) with FORCE RLS; report indexes; `app.night_audit_due()` (security definer, only returns ids and dates).

## API

All under `/api/v1/properties/:propertyId`:

- `GET reports/:report` and `GET reports/:report/csv` with `from`, `to` (and `outletId` for `pos-items`). `:report` is `occupancy`, `revenue`, `payments`, `cashbox` or `pos-items`.
- `GET night-audit`, `POST night-audit/run` (409 `not_due` before the audit time), `PATCH night-audit/settings`.

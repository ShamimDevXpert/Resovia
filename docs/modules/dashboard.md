# Dashboard

Route `/dashboard` · feature `dashboard` · every plan · read `dashboard:read`.

## Screens

| Tab   | Route              | What it does                                                                                                                                                                                                                          |
| ----- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today | `/dashboard/today` | Greeting ("Good morning, Rahim") with the property and business date. **Today's priorities** list, stat cards (arrivals, departures, in-house, occupancy tonight, revenue today), arriving today, restaurant today, bookings summary. |
| Week  | `/dashboard/week`  | Next seven nights: occupancy, arrivals and departures per night.                                                                                                                                                                      |

Sections follow the plan: hotel cards need `bookings`, restaurant cards need `restaurant`, money cards need `payments`. A POS-only tenant sees the restaurant and money sections only.

## Today's priorities

Shown in this order, each with a link to the screen that fixes it:

1. Night audit failed, or overdue (the closing date is past its audit time and no run completed).
2. A cashbox open since before the business date.
3. Overdue departures (should have checked out).
4. Arrivals with no room assigned; arrivals whose room is not ready.
5. Departures still to check out today.
6. Tentative bookings arriving in the next three days.
7. Urgent maintenance tickets.
8. QR orders waiting for a waiter.
9. Dirty rooms.

## Figures

- "Today" is the property's **business date** (see [reports.md](reports.md#night-audit)), not the calendar date, so the screen does not flip at midnight before the audit.
- Revenue today = room nights of the date (from stay lines) + restaurant sales paid that day. Payments today = folio payments net of refunds.
- Restaurant today: per outlet, paid sales and order count.

## API

`GET /api/v1/properties/:propertyId/dashboard` → `getDashboard()` in `@resovia/db/dashboard`.

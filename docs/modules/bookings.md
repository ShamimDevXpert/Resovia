# Bookings

Route `/bookings` · feature `bookings` · Starter and above · read `bookings:read`, write `bookings:write` (guests: `guests:read`, `guests:write`).

## Screens

| Tab        | Route                | What it does                                                                                                                                                                                                                       |
| ---------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Table      | `/bookings/table`    | Searchable, filterable list (code, guest, dates, rooms, source, status, payment state, total, balance), paged on the server, refreshed live.                                                                                       |
| Calendar   | `/bookings/calendar` | 7, 14 or 30 days. "No room" lane on top, then rows grouped by room type with an "N rooms" header and a price + free row from `getAvailability`. Today is highlighted, out-of-order nights are hatched, chips are coloured by tone. |
| Room board | `/bookings/board`    | Today at a glance: stat strip (in house, arriving, departing, free tonight) and a card per room with who is in it, arriving or leaving. "Assign rooms" places every No room booking for the next 30 days.                          |
| Detail     | `/bookings/{id}`     | Header (guest, code, source, status, payment state) and status actions, stay summary per room, Total / Paid / Balance, payments with "Take payment", ID documents with upload and a 5-minute view link, and the change timeline.   |

The header has **New booking** and **Walk-in** buttons. Both open a drawer: dates (walk-in starts today), room type with a live quote and free count, room (best room, a specific one with the reason it fits, or No room yet), guest (search or new), adults and children, rate per night (changing it makes a deal price), promo code, source and an optional deposit. A walk-in is created and opens the check-in panel, where the guest's ID, room bill and an optional payment finish it. Check-in, the folio and check-out are described in [payments.md](payments.md).

## Chip tones

Highest priority first: needs cleaning (arriving today into a dirty room), payment due (balance left on an in-house or departing stay), in house, deal price, tentative, booked. Logic: `chipTone()` in `@resovia/core/bookings`.

## Drag and drop

Built with dnd-kit. Drag a chip to another row to change room (or to the No room lane), sideways to change dates, or drag its right edge to change the departure. The browser runs the same `moveBooking()` rules as the server, shows the move at once, then confirms with `PATCH booking-rooms/{lineId}/move`. If the server refuses, the chip springs back and a toast says why; a successful move offers Undo.

`moveBooking()` refuses: closed bookings, arrival in the past, a new arrival on a checked-in stay, a checked-in stay without a room, inactive or out-of-order rooms, a room already taken, and a room type with no availability. When the room type changes it asks to **keep** the guest's price (it becomes a deal price) or **reprice** at the new type's rates. Other screens update within about 1.5 seconds over the live feed.

## Room assignment

`assignRoom()` scores every free room of the type and picks the highest: closes a gap exactly (+40), leaves a single empty night (−25), clean and ready (+30), dirty but vacant (+10), guest's previous room (+25), preferred floor (+10), each preferred feature (+5). Ties go to the lower room number. Used by "Best room" in the drawer, the `assign` endpoint and the room board.

## Data

Migration `0004_bookings.sql`: `guests`, `guest_documents`, `booking_counters`, `bookings`, `booking_rooms`, `payments`, `property_events`. Every table has `tenant_id`, FORCE RLS and the standard policy, and child rows reference parents by `(tenant_id, id)`.

- Codes are `BK-0001` per property from `booking_counters`.
- `booking_rooms.room_id` is nullable (the No room lane). `stay` is a generated `daterange(check_in, check_out, '[)')`.
- **No double booking:** `EXCLUDE USING gist (tenant_id WITH =, room_id WITH =, stay WITH &&) WHERE (room_id IS NOT NULL AND holds_inventory)`. Back-to-back stays are fine.
- **Last room:** creating or moving takes a transaction advisory lock per room type, then re-checks availability, so two desks cannot both take the last unassigned room either. The loser gets "no longer available".
- Optimistic concurrency with `bookings.version`; a stale write returns `stale_version` and the screen reloads.
- Money is integer paisa. `payments` is append-only (the app role can only insert and select); refunds are negative amounts.
- `property_events` is an append-only feed for live screens.
- ID scans live in the private R2 bucket under `tenants/{tenant}/guests/{guest}/…`. Only the last 4 characters of the document number are stored.

## API

Under `/api/v1/properties/{propertyId}`: `board?from&days`, `bookings` (GET list, POST create or walk-in), `bookings/{id}` (GET detail), `booking-rooms/{lineId}/move` (PATCH), `bookings/{id}/status` (POST), `bookings/{id}/payments` (POST), `assign` (POST), `quote` (GET), `guests?q`, `guests/{id}/documents/upload-url`, `guests/{id}/documents`, `guests/{id}/documents/{docId}/url`, and `events` (Server-Sent Events). Every write takes `Idempotency-Key` and is audited; the detail timeline reads `audit_logs` for the booking. See `/api/v1/openapi.json`.

## Environment

`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_PRIVATE_BUCKET`. Without them, ID upload answers 503 `storage_not_configured`; everything else works.

## Tests

- Core: `packages/core/src/bookings/bookings.test.ts` (move rules, assignment scoring, totals, tones).
- Database: `bookings-schema.test.ts` (RLS, exclusion constraint, append-only) and `bookings-repo.test.ts` (including two parallel creates for one room and for the last room of a type: exactly one wins).
- API: `bookings.test.ts`, `guest-documents.test.ts`.
- Playwright: `apps/web/e2e/bookings.spec.ts`: two desks book the last room at once and one is told it is no longer available; drag to a free room, then a server refusal rolls the chip back; walk-in check-in.

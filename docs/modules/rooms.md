# Rooms & Accommodation

Route `/rooms` · feature `rooms` · Starter and above · read `rooms:read`, write `rooms:write`.

## Screens

| Tab          | Route                 | What it does                                                                                                                                                                 |
| ------------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rooms        | `/rooms/rooms`        | Stat strip by status; table of rooms with floor, type, status and housekeeping chips; add one room or a numbered range (301–320 on floor 3); edit; bulk mark clean or dirty. |
| Room types   | `/rooms/types`        | Code, name, base rate, extra bed rate, adults, children, max guests, bed type, size, amenities, active. A type with rooms cannot be deleted; deactivate it.                  |
| Out of order | `/rooms/out-of-order` | Current and upcoming out-of-order periods with reason and note; add, edit, end today, delete.                                                                                |

## Data

`room_types`, `rooms`, `room_blocks` (migration `0003_rooms_rates.sql`). Every table has `tenant_id`, FORCE RLS and the standard policy. Child rows reference parents by `(tenant_id, id)`, so a row can never point at another tenant's parent.

## Status model

- `rooms.status` is the front-desk state: `vacant_clean`, `vacant_dirty`, `occupied`, `out_of_order`.
- `rooms.housekeeping_status` is separate: `clean`, `dirty`, `inspected`, `in_progress`, `do_not_disturb`.
- Out of order has one source of truth: `room_blocks`, half-open `[start_date, end_date)`, null end = until further notice. A gist exclusion constraint stops overlapping blocks per room.
- Setting a room to out of order opens a block from the property's business date; setting it vacant ends that block (or removes it if it started today). Creating, editing or deleting a block re-syncs the room's status for today. A room leaving out of order becomes `vacant_dirty`.
- `occupied` is never set by hand; check-in and check-out in Bookings own it.

## API

Under `/api/v1/properties/{propertyId}`: `room-types` (GET, POST, PATCH, DELETE), `rooms` (GET, POST, PATCH, DELETE), `rooms/bulk`, `rooms/bulk-status`, `room-blocks` (GET `?include=all&roomId=`, POST, PATCH, DELETE). See `/api/v1/openapi.json`.

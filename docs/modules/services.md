# Other Services

Route `/services` · feature `services` · Business and Ultra · read `services:read`, write `services:write` (owner, manager, front desk). Cashiers and accountants can read.

Laundry, transport, tours, spa and other paid extras, sold at the front desk.

## Screens

| Tab        | Route                | What it does                                                                                                                                                           |
| ---------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sales      | `/services/orders`   | Today by default: total, to room bills, cash, and a count per kind. **New sale** picks a service, quantity, price, and the guest's room or a walk-in. **Void** a sale. |
| Price list | `/services/services` | Name (with Bangla), kind, price per unit (item, trip, person, hour, session, km), whether service charge and VAT apply. New tenants start with an empty list.          |

## Rules

- **To the room bill:** the guest must be checked in. One folio `extra` line with the property's service charge and VAT; voiding adds a reversal line (folio lines stay append-only).
- **Cash:** into the front desk drawer as "other services" (`source_type = 'service_order'`), with the same tax worked out. Needs the drawer open; voiding takes the cash back out while that day is open.
- Card and mobile wallets are not offered for services: guests pay those on their room bill at check-out.
- Sale numbers are `SV-0001` per property. The price can be changed for one sale (a longer trip).

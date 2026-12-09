# Restaurant & Bar

Route `/restaurant` · feature `restaurant` · Business, Ultra and POS plans · read `restaurant:read`, take orders `restaurant:write`, take payment `restaurant:settle`, menu, tables and settings `restaurant:manage`, approve voids and big discounts `restaurant:approve`, kitchen display `kitchen:write`.

A property can have several outlets (restaurant, bar, café). Every screen works on one outlet, chosen with `?outlet=<id>` (the header lists them when there is more than one). The first outlet is created on first use, with its own cash drawer.

## Screens

| Tab         | Route                  | What it does                                                                                                                                                                                                                                                                                            |
| ----------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview    | `/restaurant/overview` | Today's sales, paid orders, average ticket, value of open orders; floor (open orders, tables in use, QR orders to approve), kitchen (cooking, ready), how guests paid, recent orders. Live.                                                                                                             |
| POS         | `/restaurant/pos`      | **Tables** grid with state (Free, Queued, Preparing, Served, Needs approval, Closed), order code, minutes open and total; **New room service** (hotels only) and **New takeaway**; chips for open room service and takeaway. **Menu** mode: categories, search, add-ons. Order panel (see below). Live. |
| Orders      | `/restaurant/orders`   | Every order, newest first, filtered by status (or "live"), type, business date and code/guest/table. Opens the same order panel.                                                                                                                                                                        |
| Kitchen     | `/restaurant/kitchen`  | Kitchen display: Queued, Preparing, Ready columns of tickets; each **item** is bumped on its own (and can go back). Station filter All / Kitchen / Bar. Tickets over 20 minutes turn red. Chime on a new ticket.                                                                                        |
| Menu        | `/restaurant/menu`     | Categories and items (English and Bangla names, price, station, add-ons with a price change). One tap marks an item sold out.                                                                                                                                                                           |
| Tables & QR | `/restaurant/tables`   | Tables with seats and area, a QR code each (print card, **New QR** makes the old code stop working), close a table.                                                                                                                                                                                     |
| Reports     | `/restaurant/reports`  | Sales between two business dates: totals, service charge, VAT, rounding, covers, by payment method and order type, by day, best sellers, voids.                                                                                                                                                         |
| Cashbox     | `/restaurant/cashbox`  | The outlet's drawer at a glance (open or closed, float, cash in/out, expected) and today's cash sales. **Open in Cashbox** to open, count or close it.                                                                                                                                                  |
| Settings    | `/restaurant/settings` | Outlet name and kind, service charge and VAT (empty = the property's rates), waiter discount limit, QR ordering on/off, kitchen chime on/off, open/closed; add an outlet.                                                                                                                               |

**Order panel.** New order: type (Dine-in, Room service, Takeaway), table or in-house room, optional guest name, items with quantity, add-ons and a kitchen note, subtotal, service charge, VAT, total, **Send to kitchen**. Open order: items with their kitchen status, **Accept / Reject** for a guest's QR items, **Serve n ready**, **Discount**, **Void order**, void one item, **Add items**, **Take payment**.

## Rules (`@resovia/core/restaurant`)

- Order codes `RB-0001` per property (`document_counters` kind `pos_order`).
- Totals: line = (price + add-ons) × quantity; discount on the subtotal; service charge on (subtotal − discount); VAT on (net + service charge). Rates are the outlet's, else the property's, copied onto the order when it opens.
- Paying at the counter rounds the total to the property's invoice rounding unit (default ৳1); the difference is kept on the order. Room service is not rounded here (the folio rounds the whole bill).
- Kitchen flow per item: queued → preparing → ready → served. An order's table state is the least advanced live item. Voided items drop out of the totals.
- **Waiter limits.** A discount above the outlet's limit (default 10%) and voiding anything the kitchen has already seen need `restaurant:approve` (owner, manager, restaurant manager) or a manager's approval PIN. PINs are the Cashbox approval PINs (set at `PUT /cashbox/approval-pin`); 5 wrong PINs lock it for 15 minutes.
- One live order per table (database constraint). A closed table takes no orders.

## Money seams

- **Takeaway and dine-in** paid in cash go into the outlet's cashbox as `restaurant_sales` (`source_type = 'pos_order'`). The drawer must be open. These entries cannot be reversed in Cashbox; staff can no longer type restaurant sales by hand there (the category is now system-only).
- **Card, bKash, Nagad, bank** are recorded on the order only (`settle_method`, `paid_paisa`).
- **Room service** charged to the room becomes one `extra` line on the in-house guest's folio ("Room service RB-0007 · Ocean Table") with the order's own service charge and VAT, and bumps the booking. The guest must be checked in and the folio open.

## QR menu

`/qr/<token>` is public (no sign-in, not indexed). The guest sees the outlet, the table, the menu in English or Bangla and what the table has ordered so far, and can order. Guest items arrive as **Needs approval**: the kitchen does not see them until a waiter accepts them (reject drops them). At most 30 items can wait at one table. Turning QR ordering off leaves the menu readable.

## Restaurant-only tenants

The POS plan has `restaurant`, `cashbox`, `payments`, `rates`, `reports`, `expenses`, `inventory` and `staff` but no hotel modules. Tenants without `bookings` do not see Bookings, Rooms, Housekeeping, Guests & Chat, Meals, Other Services or Website in the sidebar at all (`showsModule()` in `@resovia/core/modules`), and the POS offers Dine-in and Takeaway only.

## Data

Migration `0008_restaurant.sql`: `restaurant_tables`, `menu_categories`, `menu_items`, `modifiers`, `pos_orders`, `pos_order_items`; outlets gain `service_charge_bps`, `vat_bps`, `waiter_discount_limit_bps`, `qr_ordering`, `kds_sound`, `version`. Every table has `tenant_id`, ENABLE + FORCE RLS and the standard policy; children reference parents by `(tenant_id, id)`. Check constraints keep totals consistent (`total = subtotal − discount + service charge + VAT`), require a reason for discounts and voids, a booking and room for room service, and a cashbox entry for cash. The app role cannot delete orders, order items or menu items (archive instead). `app.find_restaurant_table(token)` (SECURITY DEFINER) resolves a QR token to its tenant for the public page.

## API and live updates

Under `/api/v1/properties/{propertyId}/restaurant`: `GET|POST outlets`, `PATCH outlets/{id}`, `GET approvers`, `GET outlets/{id}/pos|kds|overview|reports|menu|orders|tables`, `POST outlets/{id}/orders|categories|tables`, `GET orders/{id}`, `POST orders/{id}/items|accept|reject|serve|discount|void|settle`, `POST items/{id}/bump|void`, `PATCH|DELETE categories/{id}`, `POST menu-items`, `PATCH menu-items/{id}`, `PATCH|DELETE tables/{id}`, `POST tables/{id}/rotate-qr`. Writes take `Idempotency-Key` and are audited; approvals take `{ approverUserId, pin }`.

Public: `GET /api/v1/public/qr/{token}`, `POST /api/v1/public/qr/{token}/orders`.

Every change writes `restaurant.order_changed` to `property_events`. `GET .../restaurant/events` is a Server-Sent Events stream of restaurant topics; screens refresh on each.

## Not built yet

Split bills and split payments, moving or merging tables, printed kitchen tickets and receipts, refunds of a paid order, card and mobile payments in the Payments ledger, stock deduction (Inventory), happy-hour pricing.

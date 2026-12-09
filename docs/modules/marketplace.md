# Resovia marketplace and Guest app

Guests find a place on `resovia.app/stays` (web) or in the Resovia guest app (`apps/guest`), book it, pay
in full or in part online, see their bookings, chat with the property and leave a review. Properties opt in
under **Website → Marketplace**. Resovia records its commission on every marketplace booking; walk-in,
phone, reception, own-website, OTA and agent bookings pay 0%.

## Which properties appear

Opt-in. A property is listed when all of these hold:

- **Show this property on the marketplace** is ticked (`marketplace_listings.is_listed`, default off);
- its website is published (the marketplace reuses the site's photos, room texts, amenities and published
  reviews, and the site's subdomain is the listing's URL: `/stays/<subdomain>`);
- the property has a city (Settings). The optional **area** (Kolatoli, Gulshan…) is searchable too.

Booking also needs the plan's `bookings` feature; otherwise the page shows but booking is paused.

## Search

`GET /api/v1/marketplace/search?q=&checkIn=&checkOut=&adults=&children=&sort=&page=`. `q` matches city or
area in English or Bangla ("কক্সবাজার" finds Cox's Bazar). With dates, each place is priced for the stay
by the same availability engine as the booking engine; places with nothing free sort last. Sorts:
recommended, lowest price, highest price, top rated. 20 per page.

## Guest accounts and per-property guests

- A guest account is an ordinary Better Auth user plus a `guest_accounts` row (name, mobile, email,
  language). It belongs to no business. RLS lets a user see only their own row (`app.current_user_id()`).
  Any Resovia user (staff too) can book as a guest.
- Sign-up: `POST /api/v1/guest/signup` (email or mobile + password). The app gets the bearer token back.
- A mobile number is required before booking, so the property can reach the guest.
- When a guest books, the property gets a normal `guests` row in its own tenant, matched by name + phone
  like website bookings (no cross-tenant guest profile). The link from account to booking is
  `marketplace_bookings.account_user_id`; **My bookings** reads it through
  `app.my_marketplace_bookings()` (`SECURITY DEFINER`, keyed by the signed-in user) and then each booking
  under its own tenant.

## Booking and payment

1. `POST /api/v1/guest/bookings` with rooms, dates, `choice` (`full` | `partial`), `method`, `returnTo`
   (`web` | `app`) and an `Idempotency-Key`. The booking is created with source `marketplace`, status
   `tentative`, and the rooms are **held for 30 minutes**.
2. The answer carries `payment.redirectUrl`: SSLCommerz, or `/stays/mock-pay` while no store is connected.
3. The gateway's IPN (validated) or the return marks the attempt; on success the booking is `confirmed`,
   a `payments` row is written and the commission accrues. The guest lands on `/stays/trips/<id>` or
   `resovia-guest://trips/<id>` with `?payment=succeeded|failed|cancelled`.
4. Unpaid holds are released by Inngest `marketplace-holds` (every 5 minutes) or
   `POST /api/v1/cron/marketplace` (`x-cron-secret: MARKETPLACE_CRON_SECRET`). A hold with a gateway
   session opened in the last 15 minutes is left alone until that session can finish.
5. `POST /api/v1/guest/bookings/<id>/pay` retries while the hold lasts.

**Amounts.** Stay total = room price after discount + service charge, then VAT, rounded to the property's
rounding unit (as the folio does). **Full** pays all of it. **Partial** pays the property's share
(`deposit_bps`, default 30%, 10–90%), rounded **up** to whole taka; the rest is paid at the property.
A property can turn partial payment off. Pay-at-property is not offered on the marketplace.

**Where guest money is recorded.** Resovia collects as merchant through one SSLCommerz store
(`GUEST_SSLCOMMERZ_*`, else the billing store `SSLCOMMERZ_*`, else the mock). Each attempt is an
`online_payments` row. A successful payment becomes an append-only `payments` row on the booking
(method `online`, deposit, receipt number, received by `system:marketplace`), so it shows on the folio and
in Payments like any deposit. It does not touch the Cashbox. Money that arrives after a hold expired (or a
second payment for a paid booking) is still recorded on the folio as a credit, and its audit entry carries
`needsRefund: true` so staff refund it from Payments. **Payouts to properties are not built yet.**

Production refuses the mock unless `MARKETPLACE_ALLOW_MOCK=true`.

## Commission

- Only bookings with source `marketplace` (`COMMISSIONABLE_SOURCES`). Every other source is 0% and writes
  nothing.
- Rate = the tenant plan's `plans.booking_commission_bps` (placeholder from migration 0010: Starter 2%,
  Business 1.5%, Ultra 1%), **locked when the booking is paid**.
- Base = room price after discount, before VAT and service charge.
- Ledger `booking_commissions` is append-only: one `accrual` per booking, and one `reversal` (negative)
  if the booking is later cancelled. Staff confirming an unpaid marketplace booking by hand also accrues it.
- Staff see the month under Website → Marketplace (`GET /properties/:id/marketplace/commissions?month=`);
  platform admins can read every tenant's rows.

## Chat and reviews

The trip page links to the property's existing stay page (`/public/stay/<token>`, the same chat staff
answer in Guests & Chat) and, once the guest has checked in, the review form (`/public/review/<token>`).
Published reviews show on the marketplace page.

## Guest app (`apps/guest`)

Expo SDK 58, expo-router, scheme `resovia-guest`, bundle id `app.resovia.guest`. Tabs: Explore, My bookings,
Account. Payment opens in the in-app browser (`expo-web-browser` auth session) and returns on
`resovia-guest://trips/<id>`. Needs `EXPO_PUBLIC_API_URL` and an EAS project; test payments in a
development or preview build (Expo Go cannot receive the custom scheme). See `apps/guest/README.md`.

## Not built yet

Payouts and settlement to properties, guest self-cancel and refunds, push notifications for guests,
a map view, saved favourites, and account deletion from the app.

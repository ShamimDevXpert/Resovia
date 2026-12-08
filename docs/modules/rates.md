# Discounts & Rates

Route `/rates` · feature `rates` · Starter and above (and POS) · read `rates:read`, write `rates:write`. Front desk and accountants can read.

## Screens

| Tab                | Route              | What it does                                                                                                                                                                                                                                                                                  |
| ------------------ | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rate calendar      | `/rates/calendar`  | Month grid, one row per room type. Each night shows the effective price, free rooms of total, closed and min stay. Click a first and last cell (or pick dates), choose room types and optional weekdays, then set or clear a price, open or close sales, or set a minimum stay in one action. |
| Seasons & weekends | `/rates/rules`     | Seasonal and weekend pricing rules: fixed price, Taka up or down, or a percentage of the base rate; per room type or all; priority for overlaps.                                                                                                                                              |
| Discounts          | `/rates/discounts` | Percent (with optional cap) or fixed Taka per stay; room types; check-in window; minimum nights; automatic or code-only.                                                                                                                                                                      |
| Promo codes        | `/rates/promo`     | Codes per discount (typed or generated), usage limits, validity, activate or deactivate, and a tester.                                                                                                                                                                                        |

## Availability engine

`getAvailability(propertyId, from, to)` in `@resovia/core/rates` returns, per active room type per night in `[from, to)`: `total`, `blocked`, `booked`, `free`, `oversold`, `price`, `priceSource`, `closed`, `minStay`.

- `to` is exclusive (the check-out date). Ranges are limited to 400 nights.
- `free = total − blocked − booked`, never below zero; any excess shows as `oversold`.
- Price order: **override → seasonal → weekend → base**. The first that applies wins; rules never stack. Among rules of one kind: higher priority, then room-type rule over all-types, then id.
- Weekend defaults to the property weekend, Friday and Saturday. A weekend rule may name its own days and a validity window.
- `closed` and `minStay` come from `rate_overrides`. An override with no price keeps the computed price.
- `computeAvailability` is pure; `packages/db/src/rooms/availability-loader.ts` reads the rows inside `withTenant`.

## Discounts

`@resovia/core/rates` `checkPromoCode` and `bestDiscount`. Eligibility is judged on the check-in date. Codes are case-insensitive and unique per tenant. Discounts never stack: a stay gets the single largest eligible automatic discount or promo code, and the promo wins a tie. `POST promo-codes/validate` returns that answer without recording a use.

## Data

`rate_plans`, `rate_overrides` (unique per room type and date), `discounts`, `promo_codes` (migration `0003_rooms_rates.sql`), all with FORCE RLS. Money is paisa, percentages are basis points.

## API

Under `/api/v1/properties/{propertyId}`: `availability?from&to`, `rate-plans`, `rate-overrides` (GET `?from&to`, PUT bulk), `discounts`, `promo-codes`, `promo-codes/validate`.

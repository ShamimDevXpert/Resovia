# Billing & Subscription

Route `/billing` · feature `billing` · every plan · read `billing:read` (owner, manager, accountant), write `billing:manage` (owner).
Public pricing page: `/pricing` (no sign-in). Rules live in `@resovia/core/billing`; data in migration `0010_billing`.

> **Prices are placeholders.** Every amount below is a stand-in until the founder sets real ones in Platform Admin → Plans & prices.

## Plans and prices

The `plans` table is the single source of truth for money. `syncCatalog` keeps names and modules in step with `entitlements.ts` but never touches prices.

| Plan     | Billed per | Price / unit / month | Launch price | Activation (launch) | Booking commission | Units     |
| -------- | ---------- | -------------------- | ------------ | ------------------- | ------------------ | --------- |
| Starter  | room       | ৳40                  | ৳30          | ৳2,000 (৳1,000)     | 2%                 | 1–30      |
| Business | room       | ৳95                  | ৳75          | ৳6,000 (৳3,500)     | 1.5%               | 5–200     |
| Ultra    | room       | ৳160                 | ৳130         | ৳15,000 (৳9,000)    | 1%                 | 10+       |
| POS      | outlet     | ৳1,500               | ৳1,200       | ৳3,000 (৳2,000)     | 0%                 | 1–10      |
| Custom   | —          | quote only           |              |                     |                    | set by us |

Launch prices run until 30 June 2027. Terms: monthly, 6 months (−10%) and 12 months (−25%), set per plan in basis points.

## Pricing page

Term toggle, rooms slider (outlets for POS), property-type picker that marks the plan that fits (home/guesthouse → Starter, hotel → Business, resort/group → Ultra, restaurant → POS), plan cards with "everything in X, plus", a **Your total cost** box (subscription for the term, one-time activation, first bill, after that, booking commission), the feature comparison table generated from `entitlements.ts`, and an FAQ. English and Bangla toggle on the page.

## Screens

| Tab      | Route               | What it does                                                                                                                                                                                          |
| -------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan     | `/billing/plan`     | Current plan, units billed vs in use, term, paid-through or trial end, locked price, pending change. Open invoices with **Pay with bKash / Nagad / Card**. Choose or change plan with a live preview. |
| Invoices | `/billing/invoices` | Every invoice with lines, VAT, payment attempts; pay an open one.                                                                                                                                     |

## Rules

- **Trial**: choosing a plan issues one subscription invoice (term + activation) due at the trial end. Paying it starts the first period at the later of trial end and now.
- **Upgrade** (more money per term): applies now; a proration invoice charges the new plan for the days left minus credit for unused days (issued only if ≥ ৳10).
- **Downgrade, fewer units or a term change**: applies at renewal (stored as a pending change, cancellable). Units can't go below the rooms or outlets in use.
- **Activation** is charged once per business.
- **Locked price**: a renewal keeps the unit price the business signed up at while the plan is unchanged.
- **Renewal invoices** are issued 7 days before the period ends by the daily run (`POST /api/v1/cron/billing`, header `x-cron-secret`).
- **Grace then read-only**: once an invoice is overdue (or the paid period or trial has ended), the business has **7 days of grace** with a banner, then becomes **read-only**: every write returns `402 subscription_read_only` except Billing itself, and public QR ordering pauses. **Nothing is ever deleted.** Paying restores everything at once.
- **Money**: integer paisa; VAT on Resovia invoices is 0 until decided (`PLATFORM_VAT_BPS`).
- `billing_payments` is append-only: one row per gateway transaction and status.

## Payments (SSLCommerz)

`POST /billing/invoices/{id}/pay {method}` creates a session and returns the gateway URL (bKash and Nagad are preselected; card shows the card page). SSLCommerz calls back to `/api/v1/billing-gateway/sslcommerz/ipn`; the server **always re-validates `val_id`** with SSLCommerz and checks amount and currency before marking an invoice paid. The browser returns through `/billing-gateway/sslcommerz/return/{success|fail|cancel}`.

Without `SSLCOMMERZ_STORE_ID` / `SSLCOMMERZ_STORE_PASSWORD` the app uses a **test gateway** (`/billing/mock-pay`) in development. In production it refuses to take payments unless `BILLING_ALLOW_MOCK=true`.

## API

`GET /pricing/plans` (public) · `GET /billing` · `GET /billing/invoices/{id}` · `GET /billing/change-preview` · `POST /billing/change` · `POST /billing/pending-change/cancel` · `POST /billing/invoices/{id}/pay` · `POST /billing/mock/complete` (test gateway only).

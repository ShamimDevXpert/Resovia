# Changelog

All notable changes to Resovia. Newest first.

## No prices on the public website (2026-12-29)

- Web: the home page and `/pricing` show the plans without amounts, the room slider or the cost calculator. Visitors ask for a price through the demo request, which now has a room count field. Prices in Billing and Platform Admin are unchanged.

## Resovia AI (2026-12-09)

- Core: `@resovia/core/ai` (language detection for Bangla, Banglish and English; the tool list filtered by role and plan; draft kinds, checks and who may approve; guest text wrapped as data; guest-reply checks for links, phone numbers and amounts; receipt amounts to paisa without floats; the daily brief; docs search; monthly limit). New permission `ai:use`.
- Database: migration `0016_ai` with `ai_conversations`, `ai_messages`, `ai_calls` (append-only), `ai_drafts` (a decided draft can't change), `ai_draft_events` (append-only) and `ai_briefs`. FORCE RLS on all.
- API: Ask (streaming), chats, usage, daily brief, drafts (edit, approve, reject), guest reply draft, receipt to expense or stock-in draft, docs search on every plan, brief schedule (Inngest every 15 minutes or `POST /cron/ai-brief`). Claude through `@anthropic-ai/sdk` with our own tool loop; a scripted driver for development and tests.
- Web: `/ai` Ask, Daily brief and Drafts; **Draft reply with AI** in Guests & Chat; **Draft from receipt** in Expenses and Purchases; Daily brief on the dashboard; `/help/docs` guides hub with search. English and Bangla.
- Docs: `/llms-full.txt` and `/docs/modules/<id>.md` now serve the written guides in `docs/modules`, the same text Resovia AI searches.
- Seed: Azure Bay has today's brief, one maintenance draft waiting, and a guest message that tries to give the assistant orders.

## Resovia logo and brand colours (2026-12-22)

- Web: the founder's logo replaces the placeholder "R" on the home page, dashboard, sign-in, onboarding, pricing and `/stays`, with a favicon and an iOS home-screen icon. Dark surfaces use the same logo with a white wordmark.
- Theme: tokens now follow the logo: indigo primary, violet accent, navy text, in light and dark. Review stars keep gold through a new `--rating` token. Property websites keep the accent each property picked.
- Apps: Staff and Guest get the logo as app icon, splash and in-app mark, plus the same colours.

## Home page (2026-12-22)

- Web: `/` is now the public landing page (it used to redirect to sign-in). Property type and room count carry through to the plan cards and a demo request the visitor copies. Prices, launch date, discounts and limits come from the `plans` table. English and Bangla. See [modules/landing.md](modules/landing.md).

## Database host: Supabase instead of Neon (2026-12-22)

- Database: the Neon driver is gone; every environment uses `pg`. Migration `0017_supabase_data_api` revokes the Supabase Data API roles' access to all current and future tables. `pnpm db:migrate` accepts the pooler's `resovia_app.<project-ref>` username.
- Database: migration `0018_global_table_policies` adds policies for the app role on the sign-in tables, `plans` and `permissions`. New Supabase projects turn RLS on for every table, which locked the app out of them.
- Docs: [supabase.md](supabase.md) covers connection strings and setup.

## Resovia marketplace and Guest app (2026-12-09)

- Core: `@resovia/core/marketplace` (commission per plan on marketplace bookings only, stay total with service charge and VAT, full or partial amount due now, 30-minute holds, search normalising for en/bn places, sorting, spreading a party over rooms). Booking source `marketplace`, payment method `online`.
- Database: migration `0015_marketplace` with `marketplace_listings` (opt-in per property, area, partial share, allow partial), `guest_accounts`, `marketplace_bookings` (account link, payment state, hold), `online_payments` (gateway attempts) and the append-only `booking_commissions` ledger (accrual, reversal on cancel). FORCE RLS; `SECURITY DEFINER` lookups for the directory, a listing, my bookings, gateway references and due holds.
- API: public search and property pages; guest sign-up, account, bookings (held, then paid online), pay again; guest SSLCommerz IPN and returns with a mock page until a store is connected; hold release (Inngest every 5 minutes or `POST /cron/marketplace`); staff listing settings and monthly commission. Cancelling a marketplace booking reverses its commission; confirming it by hand records it.
- Web: `/stays` marketplace (search, property and rooms, booking with full or partial payment, sign-in and sign-up, My bookings with chat and review links, test payment page) and Website → Marketplace for staff. English and Bangla.
- App: `apps/guest` (Expo SDK 58): explore, property and booking, payment in the in-app browser, My bookings, chat with the property, reviews, account and language.
- Seed: Azure Bay is listed (Kolatoli, Cox's Bazar, 30% partial share).

## Resovia Staff app (2026-12-09)

- App: `apps/mobile` (Expo SDK 58, expo-router). Role-based tabs for Housekeeping (my tasks, checklist, inspection), Waiter (tables, orders), Front desk (arrivals, departures, in house, guests, check-in/out), Attendance (check in/out with location), Manager (approvals, quick mark, rules) and More. Offline write queue in expo-sqlite with idempotency keys and an offline read cache. English and Bangla.
- Core: `@resovia/core/mobile` (tabs per role and plan, geofence, queued-time rules, push texts in en/bn). Attendance source `self` and remarks "Self check-in" and "Outside area".
- Database: migration `0014_mobile_app` with `push_devices`, `push_outbox`, self check-in rules on `hr_settings` and check-in/out locations on `attendance_records`.
- API: Better Auth bearer sessions for native clients; push device registration; self check-in and check-out; self check-in rules; front-desk day; push sender (Inngest every minute or `POST /cron/push`). Housekeeping assignment, failed inspection, leave and correction requests now send push alerts.

## Communication center, Guests & Chat, Website (2026-12-09)

- Core: `@resovia/core/messaging` (events, channels, en/bn default templates, placeholders, SMS part counting, timing, phone normalising, review summary) and `@resovia/core/website` (themes, sections, content normalising, subdomain and domain checks, host routing). New permissions `communication:read/write`, `website:read/write`.
- Database: migration `0013_communication_website` with `communication_settings`, `message_templates`, `message_automations`, `message_deliveries` (no deletes), `guest_portal_links`, `chat_messages` (insert-only), `guest_reviews`, `websites`; FORCE RLS on all; `SECURITY DEFINER` lookups for public pages and the scheduler.
- API: templates, automations, delivery log, one-off messages, retry, run; guest profiles, chat with SSE, reviews; website draft, publish, subdomain, custom domain with TXT check, preview; public site, availability, online booking, stay page with chat, review form; `POST /cron/messages`; Inngest `guest-messages` every 5 minutes. SMS, WhatsApp and email go through a logging driver until providers are added.
- Web: Guests & Chat (Guests, profiles, Chat, Reviews), Communication Center (Delivery log, Templates, Automations), Website Management (Design, Homepage, Rooms & offers, Domain, Preview); public site with three themes, booking engine (pay at property), guest stay page and review page; host routing in `proxy.ts`. English and Bangla.
- Seed: Azure Bay's site live at `azure-bay-grand-resort`, three automations on, a chat with room 108, a published review and a sent SMS.

## Inventory, expenses, finance, other services and meals (2026-12-09)

- Core: `@resovia/core/inventory` (quantities in thousandths, weighted average cost, low stock, purchase order states), `expenses` (cash or bank, receipt rules), `services` (price with service charge and VAT), `meals` (which meals count on a date, plan charge) and `finance` (P&L builder and CSV). New permissions `expenses:*`, `services:*`, `meals:*`.
- Database: migration `0012_operations` with suppliers, stock items, append-only stock moves, purchase orders and lines, expense categories, expenses, service items and orders, meal plans, booking meal charges and `bookings.meal_plan_id`. FORCE RLS on all.
- Money seams: cash expenses and cash service sales post through the Cashbox (and can only be reversed by voiding them); service and meal charges post folio extras with reversal lines; check-in posts a priced meal plan.
- API: inventory (items, adjust, issues, moves, reverse, suppliers, purchase orders with place, receive and cancel), expenses (receipt upload to private storage), services, meals (plans, kitchen count, booking plan) and the P&L with CSV. Dashboard gains a low-stock priority.
- Web: Inventory, Expenses, Other Services, Meals and Finance screens, a meal plan card on the booking page and a printable P&L. English and Bangla. Demo seed adds a stocked store, an order, expenses, the price list and meal plans.

## Team & HR (2026-12-09)

- Core: `@resovia/core/staff`: attendance states and remarks (Late from shift start plus grace, Checkout pending, Approved leave, Half day, Corrected), day summary, overnight shifts in the property time zone, Saturday-to-Friday weeks, leave days and balances (BD defaults: casual 10, sick 14, earned 16, unpaid), payroll lines and CSV in en/bn. New permissions `staff:approve` and `staff:payroll`.
- Database: migration `0011_staff_hr` with `hr_settings` (Easy or Full HR per property), `departments`, `shifts`, `staff_profiles` (one per member, plus people without a login), `shift_schedule`, `attendance_records`, `attendance_corrections`, `leave_types`, `leave_requests` (no overlapping leave). FORCE RLS on all; attendance, corrections and leave cannot be deleted.
- API: overview, mode switch, people, role changes, departments, daily attendance with bulk mark and "mark all not marked", corrections with approval, month history, shifts, weekly schedule with copy week, leave requests and approvals, payroll preview and CSV.
- Web: Team & HR with an Easy / Full HR switch. Overview, People, Attendance (Daily, Corrections, History), Schedule, and under More: Leave, Payroll export, Departments, Roles. English and Bangla.
- Seed: Full HR on for Azure Bay, departments, shifts, salaries, two people without a login, ten days of attendance, a late arrival today, approved and pending leave and a pending correction.

## SaaS billing & platform admin (2026-12-09)

- Core: `@resovia/core/billing`: placeholder plan prices (launch prices, activation, booking commission, unit limits), quotes with 6-month −10% and 12-month −25%, proration, grace-then-read-only status, MRR summary, feature comparison from entitlements. New permission `billing:read`.
- Database: migration `0010_billing`: plan price columns, subscription term/units/locked price/pending change, `billing_invoices`, append-only `billing_payments`, `platform_audit_logs`, `impersonation_sessions`, platform-admin `SECURITY DEFINER` functions. Prices are seeded only where still ৳0.
- API: public `/pricing/plans`; Billing (plan, invoices, change preview, upgrade now with proration, downgrade at renewal, pay); SSLCommerz gateway with server-side validation and a test gateway; 7-day grace then read-only (`402`) for everything but Billing; Platform Admin (MRR, businesses, plan override, mark paid, void, prices, audit, 30-minute read-only support view); daily renewal run.
- Web: public `/pricing` page (term toggle, room slider, property-type picker, plan cards, total cost, comparison, FAQ), Billing & Subscription tabs, grace/read-only and support-view banners, Platform Admin screens. English and Bangla.
- Seed: two paid Ultra invoices for Azure Bay; four demo businesses (active, trial, grace, read-only) for the admin screens.

## Dashboard, night audit & reports (2026-12-09)

- Core: `@resovia/core/night-audit` (business date, audit window, nights to post, no-show rule, one-page daily report in en/bn) and `@resovia/core/reports` (occupancy, ADR, RevPAR, revenue by source, CSV with BOM and formula defusing). New permission `night_audit:run`.
- Database: migration `0009_night_audit` with `properties.business_date`, `night_audit_time`, `daily_report_email`, `night_audit_runs` (one per property and date), report indexes and `app.night_audit_due()`.
- Night audit: posts missing room nights only (check-in still posts the stay), marks no-shows, creates stay-over tasks, warns about open cashboxes, rolls the business date, emails the daily report (server log until a provider is set). Inngest scheduler every 15 minutes, catch-up one day at a time.
- API: dashboard, five reports with CSV, night audit status, run and settings. Inngest served at `/api/inngest`.
- Web: Dashboard (Today, Week) with greeting and priorities; Reports (Occupancy, Revenue, Payments, Cashbox, Restaurant items, Night audit) with date range, CSV and print-to-PDF. English and Bangla.

## Restaurant & Bar (2026-12-09)

- Core: `@resovia/core/restaurant`: order types and states, `RB-0001` codes, totals (service charge then VAT), counter rounding, waiter discount and void limits, kitchen bump flow, table state, KDS columns. New permissions `restaurant:settle`, `restaurant:manage`, `restaurant:approve`. `restaurant_sales` becomes a POS-only cash category. Restaurant-only tenants (POS plan) no longer see hotel modules.
- Database: migration `0008_restaurant` with `restaurant_tables` (QR tokens), `menu_categories`, `menu_items`, `modifiers`, `pos_orders`, `pos_order_items`; outlet tax, waiter limit, QR and chime settings; FORCE RLS on all; one live order per table.
- API: outlets, POS board, kitchen display, orders (create, add items, accept/reject QR items, serve, discount, void, settle), menu, tables, reports, overview; manager PIN approvals; Server-Sent Events; public QR menu and ordering.
- Money: cash sales go into the outlet's cashbox, room service onto the guest's folio, card and mobile money on the order.
- Web: Overview, POS, Orders, Kitchen (station filter, item bump, chime), Menu, Tables & QR (printable QR codes), Reports, Cashbox and Settings tabs, and the public `/qr/<token>` menu. English and Bangla.
- Seed: Ocean Table menu in English and Bangla, eight tables, paid orders, live orders in every state, a QR order waiting for approval, room service for room 108.

## Housekeeping & maintenance (2026-12-08)

- Core: `@resovia/core/housekeeping`: task flow, inspection rules, priority order, "guest arriving, room not ready" banner, team now, due times, stay-over rule, default checklists (en/bn), maintenance ticket flow. 33 tests.
- Database: migration `0007_housekeeping` with `hk_tasks`, `checklist_templates`, `hk_task_items`, `maintenance_tickets`; FORCE RLS on all; one open task per room. Check-out creates a cleaning task; `createStayOverTasks` is the night-audit seam; tickets can block a room.
- API: tasks, history, assign, start, checklist items, finish, inspect, cancel, stay-over tasks, checklists, maintenance tickets with block; Server-Sent Events for live screens.
- Web: Tasks (cards and list, search, staff filter, history), Maintenance and Checklists tabs. English and Bangla.
- Seed: two more housekeepers, tasks in every state, two arrivals into dirty rooms, a ticket blocking room 205.

## Check-in, check-out, folios and payments (2026-12-08)

- Core: `@resovia/core/folio`: service charge then VAT on (net + service charge), per-line rounding, a rounding line on the total, reversals, refunds, early/late fees, check-out guard, check-in room rules. 50 tests (PLAN.md §9 was a stub; cases derived from the brief).
- Database: migration `0005_folios_payments`: `folios`, append-only `folio_lines` with `reverses_id`, `invoices`, `document_counters`; payments gain folio link, refund reversals, receipt numbers and the cashbox session; property stay and billing settings; guest ID on the guest. FORCE RLS on every new table.
- API: check-in, check-out, folio charges and reversals, bill to company, invoice, folio payments, refunds, payments list/due/receipt; new permissions `bookings:override` and `payments:refund`. Cash uses the Cashbox module's seam.
- Web: check-in panel, folio and check-out panel on the booking page; printable invoice and receipts; Payments page (All, Due, Refunds); walk-in finishes on the check-in panel. English and Bangla.

## Cashbox (2026-12-08)

- Core: cash categories by side, `sessionTotals()` (float + in − out, by category, reversals net out), denominations ৳1000 to ৳1, `closeCheck()` with the variance limit. New permission `cashbox:approve`; front desk can now close its drawer.
- Database: migration `0006_cashbox` with `cashboxes` (front desk and per-outlet), `cashbox_sessions` (one open per drawer), append-only `cashbox_entries` (reversals, linked handover legs), `approval_pins`; triggers stop entries into a closed day and edits to a closed day; FORCE RLS on all. Seam for Payments: `requireOpenCashboxSession` and `postCashboxEntry`.
- API: today, movements, closed days, approvers, setup, open, cash in/out, reverse, handover, close with manager PIN, set PIN.
- Web: Today, Movements and Closed days tabs. English and Bangla.
- Seed: two closed days and an open day at the front desk (৳24,350 expected) and Ocean Table (৳5,935).

## Bookings (2026-12-08)

- Core: `moveBooking()` rules (out of order, checked-in arrival locked, keep or reprice on a room-type change), `assignRoom()` scoring, totals and payment state, chip tones, `BK-0001` codes.
- Database: migration `0004_bookings` with guests, guest documents, bookings, booking rooms, payments (append-only) and a live event feed; FORCE RLS on all; a GiST exclusion constraint makes overlapping stays in one room impossible; a per-room-type lock stops two desks taking the last room. Availability now counts bookings.
- API: board, list, create and walk-in, detail with audit timeline, move, status, payments, auto-assign, quote, guest search, private R2 upload for ID scans, and Server-Sent Events for live screens.
- Web: Table, Calendar (7/14/30 days, drag and drop with optimistic update and rollback) and Room board tabs; New booking and Walk-in drawers; booking detail page. English and Bangla.
- Tests: Playwright race where two desks book the last room at once and one is told it is no longer available.

## Rooms & Accommodation, Discounts & Rates (2026-12-08)

- Core: `getAvailability` engine (override → seasonal → weekend → base; blocked, booked, free, oversold, closed, min stay) and discount/promo rules (`checkPromoCode`, `bestDiscount`, no stacking). `todayIn()` for a property's business date.
- Database: migration `0003_rooms_rates` with `room_types`, `rooms`, `room_blocks`, `rate_plans`, `rate_overrides`, `discounts`, `promo_codes`; FORCE RLS on all, composite tenant FKs, no overlapping out-of-order periods, case-insensitive promo codes. Demo seed adds 3 room types, 18 rooms, a weekend rule, a winter season, two discounts and `WELCOME1000`.
- API: room types, rooms (bulk create, bulk status), out-of-order periods, availability, rate plans, bulk rate overrides, discounts, promo codes and code validation; new permissions `rates:read` and `rates:write`.
- Web: Rooms, Room types and Out of order tabs; Rate calendar with bulk price, close and min-stay editing; Seasons & weekends; Discounts; Promo codes with a tester. English and Bangla.

## Phase 0: Foundation (2026-12-08)

- Turborepo + pnpm monorepo: `apps/web`, `apps/mobile` (placeholder), `packages/{core,db,api,api-client,ui,tsconfig,eslint-config}`.
- `CLAUDE.md` engineering guide (draft from the founder's brief).
- Core: module registry (25 modules, 6 groups, tabs, en/bn labels), plan → module entitlements, 11 system roles with permissions, plan suggestion from property type, `formatTaka()` with lakh grouping and Bangla digits.
- Database: Drizzle schema for tenants, plans, subscriptions, properties, outlets, users (Better Auth), memberships, roles, permissions, invitations, audit logs, idempotency keys. Postgres RLS on every tenant table, `withTenant()`, app role without BYPASSRLS, append-only audit log.
- API: Hono at `/api/v1` with auth → tenant → role → feature → idempotency → audit; `/health`, `/openapi.json`, sign-up, `/me`, onboarding, invites, roles. Typed `@resovia/api-client`.
- Auth: Better Auth with email or phone + password, SMS OTP (console stub), staff invites by phone or email with a role.
- Design system: Resovia tokens (light + dark), Tailwind v4 theme, shadcn-style primitives, StatusChip, StatCard, StatStrip, PageHeader, EmptyState, DataTable, Banner. Inter + Hind Siliguri.
- Web: app shell (grouped sidebar with flat/expandable modes and plan lock badges, ⌘K search, bn/en, theme, notifications, property switcher, user menu, breadcrumbs); every module route as a placeholder with its tabs; sign-in, sign-up, OTP, accept-invite; four-step onboarding wizard.
- Seed: Azure Bay Grand Resort (Ultra), outlet Ocean Table, one user per role, platform admin.
- `/llms.txt`, `/llms-full.txt`, `/docs/modules/<id>.md`.
- Tests: Vitest (core, RLS, API, UI, web) and a Playwright smoke test; GitHub Actions CI.

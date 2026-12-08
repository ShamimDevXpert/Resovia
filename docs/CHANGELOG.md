# Changelog

All notable changes to Resovia. Newest first.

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

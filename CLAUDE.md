# Resovia: engineering guide

> Draft written in Phase 0 from the founder's brief. The founder may replace or correct any section.

Brand: **Resovia**. Tagline: "Every Stay. Every Service. One Platform." Domain: resovia.app.
Multi-tenant SaaS for hotels, resorts, guesthouses and restaurants. Bangladesh first (BDT, Asia/Dhaka, Bangla + English).

## Stack

| Layer    | Choice                                                                         |
| -------- | ------------------------------------------------------------------------------ |
| Monorepo | Turborepo + pnpm workspaces, Node 22                                           |
| Language | TypeScript 6 strict (`@resovia/tsconfig`)                                      |
| Web      | Next.js 16 App Router, React 19 (`apps/web`)                                   |
| Mobile   | Expo (`apps/mobile`, later phase)                                              |
| API      | Hono + `@hono/zod-openapi`, mounted in Next at `/api/v1` (`packages/api`)      |
| DB       | Postgres (Supabase in deploys) + Drizzle ORM (`packages/db`)                   |
| Auth     | Better Auth, email or phone + password, phone OTP (`packages/api/src/auth.ts`) |
| UI       | Tailwind CSS v4 + shadcn/ui-style primitives on Resovia tokens (`packages/ui`) |
| i18n     | `en` and `bn`, cookie `locale`, dictionaries in `apps/web/messages`            |
| Tests    | Vitest (unit + DB integration), Playwright (e2e)                               |

Package direction: `apps/*` → `@resovia/api` → `@resovia/core` + `@resovia/db`. `@resovia/ui` and `@resovia/api-client` depend only on `@resovia/core`. No deep imports past a package's `exports`.

## Non-negotiable rules

1. **Tenant isolation is enforced by Postgres RLS.** Every tenant table has `tenant_id uuid not null`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, and a policy on `current_setting('app.tenant_id', true)::uuid`. App code touches tenant data only through `withTenant(ctx, fn)`. The app connects as `resovia_app` (no BYPASSRLS, not owner). Only migrations and seed use the owner role.
2. **Money is integer paisa** (`bigint`/`integer`), never floats. Rates are basis points (VAT 15% = 1500). Display with `formatTaka()`.
3. **Append-only ledgers.** Audit logs, cashbox entries and payments are never updated or deleted; corrections are reversal entries.
4. **Every write is idempotent and audited.** Mutating API routes accept `Idempotency-Key` and pass through the audit middleware.
5. **Middleware order** on `/api/v1`: auth → tenant → requireRole → requireFeature → idempotency → audit → handler.
6. **Plans gate modules** only through `@resovia/core/entitlements` (`hasFeature`). Never hard-code a plan name in UI or API.
7. **Overlapping bookings are impossible** (DB exclusion constraint with `btree_gist`, Phase 1).
8. **Times are stored in UTC**, shown in the property timezone (default `Asia/Dhaka`). Business date is per property.
9. **No other brand's name, logo, colours or wording.** `docs/design/` screenshots are for layout, density and flow only.
10. **Bangla is first-class.** Every user-facing string goes through the dictionaries; layouts must survive Bangla text length. Hind Siliguri for Bangla, Inter for Latin.

## Plans and entitlements

Source of truth: `packages/core/src/entitlements.ts` (seeded into `plans.modules`). Plans: Starter, Business, Ultra, Custom (modules listed on the subscription), POS (restaurant only). Pricing = per room per month + activation fee + optional booking commission, all in the `plans` table.

| Module                                       | Starter | Business | Ultra | POS |
| -------------------------------------------- | ------- | -------- | ----- | --- |
| Dashboard, Settings, Help, Billing           | ✓       | ✓        | ✓     | ✓   |
| Bookings, Rooms, Housekeeping, Guests & Chat | ✓       | ✓        | ✓     |     |
| Payments, Cashbox, Discounts & Rates         | ✓       | ✓        | ✓     | ✓   |
| Reports                                      | ✓       | ✓        | ✓     | ✓   |
| Website Management                           | ✓       | ✓        | ✓     |     |
| Meals, Other Services                        |         | ✓        | ✓     |     |
| Expenses                                     |         | ✓        | ✓     | ✓   |
| Staff & HRM (Easy)                           |         | ✓        | ✓     | ✓   |
| Staff & HRM (Full HR)                        |         |          | ✓     |     |
| Inventory                                    |         | ✓        | ✓     | ✓   |
| Finance, Communication Center                |         | ✓        | ✓     |     |
| Restaurant & bar                             |         | ✓        | ✓     | ✓   |
| Resovia AI, multi-property                   |         |          | ✓     |     |

Property type → suggested plan: home/flat, guesthouse → Starter; hotel → Business; resort, hotel group → Ultra; restaurant → POS.

## Roles

System roles (tenant may add custom ones later): Owner, Manager, Front Desk, Housekeeping, Maintenance, Restaurant Manager, Waiter, Kitchen, Cashier, Accountant, HR. Permissions are strings like `bookings:write`; see `packages/core/src/roles.ts`. Platform super-admin is a flag on the user, not a tenant role.

## Design system

- Tokens are CSS variables in `packages/ui/styles.css` (light + dark), exposed to Tailwind via `@theme inline`.
- Colours come from the logo (sky → indigo → violet mark, navy wordmark). Primary: indigo. Accent: violet. Text: navy. `--rating` (gold) is for stars only.
- Logo: `BrandLogo` / `BrandMark` in `apps/web/src/components/brand.tsx`; never redraw it. White wordmark on dark surfaces.
- Status tones: success, warning, danger, info, neutral, accent.
- Surfaces: light grey page, white cards, `--radius` 0.875rem, hairline borders, generous padding. Dense tables.
- Page anatomy: `PageHeader` (title, subtitle = property name or context, underline tabs, right-side actions with at most one primary button) → optional stat strip → content cards.
- Components: `StatusChip`, `StatCard`, `PageHeader`, `EmptyState`, `DataTable`, `Banner`, plus primitives (Button, Input, Badge, Tabs, Dialog, Dropdown, Command, Sheet, Tooltip, Avatar).
- Taka: `৳` with South Asian grouping (`৳12,34,567`).

## Workflow

1. Plan first: file tree, step order, migrations, tests, open decisions. Wait for approval.
2. Build step by step on a branch; one commit per step; open a PR, never push to `main`.
3. Before finishing: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm e2e`. Report passed, failed, stubbed, and the recommended next phase.
4. Every module gets a doc in `docs/modules/<module>.md` and a line in `docs/CHANGELOG.md`.

## Local setup

```bash
pnpm install
cp .env.example .env          # and apps/web/.env.local
docker compose up -d postgres # or any Postgres 16+
pnpm db:migrate && pnpm db:seed
pnpm dev                      # http://localhost:3000
```

# Resovia

**Every Stay. Every Service. One Platform.** Multi-tenant hospitality SaaS for hotels, resorts, guesthouses and restaurants, Bangladesh first.

Read [`CLAUDE.md`](CLAUDE.md) for the stack, rules and workflow, and [`docs/CHANGELOG.md`](docs/CHANGELOG.md) for what exists.

## Quick start

```bash
pnpm install
cp .env.example .env && cp .env.example apps/web/.env.local
docker compose up -d postgres          # or any Postgres 16+
pnpm db:migrate && pnpm db:seed         # demo: owner@azurebay.test / resovia-demo-123
pnpm dev                                # http://localhost:3000
```

| Command                            | What it does                                                  |
| ---------------------------------- | ------------------------------------------------------------- |
| `pnpm typecheck` / `pnpm lint`     | TypeScript and ESLint across the workspace                    |
| `pnpm test`                        | Vitest: core units, RLS isolation, API chain, UI, web         |
| `pnpm e2e`                         | Playwright smoke test (build first: `pnpm build`)             |
| `pnpm db:migrate` / `pnpm db:seed` | Apply SQL migrations as the owner role / seed the demo resort |

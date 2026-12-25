# Database on Supabase

Resovia uses Supabase for its Postgres database only. Sign-in stays on Better Auth, and all data goes through `/api/v1`, so the app needs no Supabase URL, anon key or service role key. Local development and CI use plain Postgres.

## Connect a project

1. In the Supabase dashboard open **Connect** and copy the host from the pooler connection strings.
2. Pick a long random password for `resovia_app` (letters and digits avoid URL escaping).
3. Set both values where you run migrations. Only `DATABASE_URL` goes into the deployed app.

```bash
# App role, transaction pooler (port 6543)
DATABASE_URL="postgres://resovia_app.<project-ref>:<app-password>@<pooler-host>:6543/postgres?uselibpqcompat=true&sslmode=require"
# Owner, session pooler (port 5432)
DATABASE_URL_OWNER="postgres://postgres.<project-ref>:<db-password>@<pooler-host>:5432/postgres?uselibpqcompat=true&sslmode=require"
```

4. Run `pnpm db:migrate`. It creates the tables and the `resovia_app` role, and gives that role the password from `DATABASE_URL`. `pnpm db:seed` adds demo data; skip it in production.

## Why it is set up this way

- **The app never connects as `postgres`.** That role bypasses RLS, which would remove tenant isolation.
- **The transaction pooler is safe for `withTenant`.** The tenant setting is local to each transaction.
- **The Data API is closed.** Supabase exposes `public` to anyone holding the anon key. Migration `0017_supabase_data_api` revokes that access for current and future tables. Also turn the Data API off in the dashboard, since nothing uses it.
- **Every new table needs a policy.** New Supabase projects turn RLS on for each table created in `public`, and a table with RLS and no policy looks empty to the app. Migration `0018_global_table_policies` covers the sign-in tables, `plans` and `permissions`; tenant tables have their own policies.
- **TLS.** `sslmode=require` encrypts without checking the certificate. To check it too, download the CA certificate from the database settings and use `sslmode=verify-full&sslrootcert=<path>`.

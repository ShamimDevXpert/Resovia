# Platform Admin

Route `/admin` · platform super-admins only (`user.is_platform_admin`); everyone else gets 404.
Cross-tenant reads go through `SECURITY DEFINER` functions gated by `app.is_platform_admin()`; the app role still has no BYPASSRLS.

## Screens

| Tab            | Route             | What it does                                                                                                                                                                 |
| -------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MRR            | `/admin/overview` | MRR and ARR (active + grace only), businesses, at-risk MRR, unpaid invoices, count by billing state, MRR by plan, collected per month, new businesses, needs-attention list. |
| Businesses     | `/admin/tenants`  | Search by name, slug or owner email; filter by state and plan. Each business opens a detail page.                                                                            |
| Plans & prices | `/admin/plans`    | Edit every price field per plan, with a reason. New prices apply to new choices and renewals; locked prices stay.                                                            |
| Audit log      | `/admin/audit`    | Every platform action with who, when, which business and the reason.                                                                                                         |

**Business detail** (`/admin/tenants/{id}`): owner, plan, units, term, MRR, unpaid, paid-through; **Change plan** (applies now, no invoice: deals, comps and Custom plans with their modules and price; optional paid-up-until date); invoices with **Mark paid** (bank reference) and **Void**; recent activity inside the business; support sessions; platform audit.

## Support view (impersonation)

**View as owner** needs a reason (10+ characters) and opens the business **read-only for 30 minutes**: every write returns `403 impersonation_read_only`. A red banner shows the business and reason with **End support view**. Each start and end is written to the platform audit log _and_ to the business's own audit log, so the business can see it. Starting a new session ends the admin's previous one.

## Rules

- Every admin write needs a reason and is idempotent; writes on a business also go through that business's audit middleware.
- Admins never delete billing data; invoices are voided with a reason.

## API

`GET /admin/overview` · `GET /admin/tenants` · `GET /admin/tenants/{id}` · `POST /admin/tenants/{id}/subscription` · `POST /admin/tenants/{id}/invoices/{invoiceId}/mark-paid` · `POST …/void` · `POST /admin/tenants/{id}/impersonate` · `POST /admin/impersonation/end` · `GET /admin/plans` · `PUT /admin/plans/{code}` · `GET /admin/audit` · `POST /cron/billing`.

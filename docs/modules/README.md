# Module docs

Every module is defined once in `packages/core/src/modules.ts` (id, group, route, tabs, en/bn labels, plan feature).
The sidebar, ⌘K search, breadcrumbs, placeholder pages and the public docs below are all generated from it.

- Public index for AI assistants: `/llms.txt` (and `/llms-full.txt` with every module inline)
- One Markdown page per module: `/docs/modules/<id>.md`
- The phone app for staff is documented in [staff-app.md](staff-app.md).
- The public home page (`/`) is documented in [landing.md](landing.md).
- The guest marketplace (`/stays`) and the guest app are documented in [marketplace.md](marketplace.md).
- When a module ships, add a hand-written guide here as `docs/modules/<id>.md` and a line to `docs/CHANGELOG.md`.

| Group            | Module                                                                                           | Route            | Cheapest plan             | Status      |
| ---------------- | ------------------------------------------------------------------------------------------------ | ---------------- | ------------------------- | ----------- |
| Daily operations | Dashboard                                                                                        | `/dashboard`     | Starter                   | Shipped     |
| Daily operations | Bookings                                                                                         | `/bookings`      | Starter                   | Shipped     |
| Daily operations | Rooms & Accommodation                                                                            | `/rooms`         | Starter                   | Shipped     |
| Daily operations | Housekeeping                                                                                     | `/housekeeping`  | Starter                   | Shipped     |
| Daily operations | Guests & Chat (Guests, Chat, Reviews)                                                            | `/guests`        | Starter                   | Shipped     |
| Daily operations | Meals                                                                                            | `/meals`         | Business                  | Shipped     |
| Property & team  | Team & HR (Overview, People, Attendance, Schedule, Leave, Payroll export, Departments, Roles)    | `/staff`         | Business (Full HR: Ultra) | Shipped     |
| Property & team  | Inventory                                                                                        | `/inventory`     | Business                  | Shipped     |
| Property & team  | Other Services                                                                                   | `/services`      | Business                  | Shipped     |
| Money & pricing  | Discounts & Rates                                                                                | `/rates`         | Starter                   | Shipped     |
| Money & pricing  | Payments                                                                                         | `/payments`      | Starter                   | Shipped     |
| Money & pricing  | Cashbox                                                                                          | `/cashbox`       | Starter                   | Shipped     |
| Money & pricing  | Finance                                                                                          | `/finance`       | Business                  | Shipped     |
| Money & pricing  | Expenses                                                                                         | `/expenses`      | Business                  | Shipped     |
| Money & pricing  | Billing & Subscription                                                                           | `/billing`       | Starter                   | Shipped     |
| Restaurant & bar | Restaurant & Bar (Overview, POS, Orders, Kitchen, Menu, Tables & QR, Reports, Cashbox, Settings) | `/restaurant`    | Business (or POS)         | Shipped     |
| Reports & online | Reports                                                                                          | `/reports`       | Starter                   | Shipped     |
| Reports & online | Communication Center (Delivery log, Templates, Automations)                                      | `/communication` | Business                  | Shipped     |
| Reports & online | Website Management (Design, Homepage, Rooms & offers, Domain, Marketplace)                       | `/website`       | Starter                   | Shipped     |
| Platform         | Resovia AI                                                                                       | `/ai`            | Ultra                     | Shipped     |
| Platform         | Settings                                                                                         | `/settings`      | Starter                   | Placeholder |
| Platform         | Help & Docs                                                                                      | `/help`          | Starter                   | Shipped     |
| Platform         | Platform Admin                                                                                   | `/admin`         | Super-admin only          | Shipped     |

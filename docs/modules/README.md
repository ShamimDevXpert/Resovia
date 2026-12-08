# Module docs

Every module is defined once in `packages/core/src/modules.ts` (id, group, route, tabs, en/bn labels, plan feature).
The sidebar, ⌘K search, breadcrumbs, placeholder pages and the public docs below are all generated from it.

- Public index for AI assistants: `/llms.txt` (and `/llms-full.txt` with every module inline)
- One Markdown page per module: `/docs/modules/<id>.md`
- When a module ships, add a hand-written guide here as `docs/modules/<id>.md` and a line to `docs/CHANGELOG.md`.

| Group            | Module                                                                                           | Route            | Cheapest plan             | Status      |
| ---------------- | ------------------------------------------------------------------------------------------------ | ---------------- | ------------------------- | ----------- |
| Daily operations | Dashboard                                                                                        | `/dashboard`     | Starter                   | Placeholder |
| Daily operations | Bookings                                                                                         | `/bookings`      | Starter                   | Shipped     |
| Daily operations | Rooms & Accommodation                                                                            | `/rooms`         | Starter                   | Shipped     |
| Daily operations | Housekeeping                                                                                     | `/housekeeping`  | Starter                   | Placeholder |
| Daily operations | Guests & Chat                                                                                    | `/guests`        | Starter                   | Placeholder |
| Daily operations | Meals                                                                                            | `/meals`         | Business                  | Placeholder |
| Property & team  | Staff & HRM                                                                                      | `/staff`         | Business (Full HR: Ultra) | Placeholder |
| Property & team  | Inventory                                                                                        | `/inventory`     | Business                  | Placeholder |
| Property & team  | Other Services                                                                                   | `/services`      | Business                  | Placeholder |
| Money & pricing  | Discounts & Rates                                                                                | `/rates`         | Starter                   | Shipped     |
| Money & pricing  | Payments                                                                                         | `/payments`      | Starter                   | Placeholder |
| Money & pricing  | Cashbox                                                                                          | `/cashbox`       | Starter                   | Shipped     |
| Money & pricing  | Finance                                                                                          | `/finance`       | Business                  | Placeholder |
| Money & pricing  | Expenses                                                                                         | `/expenses`      | Business                  | Placeholder |
| Money & pricing  | Billing & Subscription                                                                           | `/billing`       | Starter                   | Placeholder |
| Restaurant & bar | Restaurant & Bar (Overview, POS, Orders, Kitchen, Menu, Tables & QR, Reports, Cashbox, Settings) | `/restaurant`    | Business                  | Placeholder |
| Reports & online | Reports                                                                                          | `/reports`       | Starter                   | Placeholder |
| Reports & online | Communication Center                                                                             | `/communication` | Business                  | Placeholder |
| Reports & online | Website Management                                                                               | `/website`       | Starter                   | Placeholder |
| Platform         | Resovia AI                                                                                       | `/ai`            | Ultra                     | Placeholder |
| Platform         | Settings                                                                                         | `/settings`      | Starter                   | Placeholder |
| Platform         | Help & Docs                                                                                      | `/help`          | Starter                   | Placeholder |
| Platform         | Platform Admin                                                                                   | `/admin`         | Super-admin only          | Placeholder |

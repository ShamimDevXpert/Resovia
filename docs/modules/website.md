# Website Management

Route `/website` · feature `website` (Starter and up, hotel plans) · custom domain needs `website_custom_domain` · read `website:read`, write `website:write`.

## Screens

| Tab            | Route               | What it does                                                                                                                         |
| -------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Design         | `/website/site`     | Theme (Coastal, Heritage, Minimal), accent colour, headline in English and Bangla, cover, logo, gallery, WhatsApp, map, SEO.         |
| Homepage       | `/website/sections` | Show, hide and order sections (cover, about, rooms, offers, amenities, gallery, reviews, location, contact), text in both languages. |
| Rooms & offers | `/website/rooms`    | Which room types show, their description, photos and amenities; offers linked to promo codes with an end date.                       |
| Domain         | `/website/domain`   | The free `<name>.resovia.app` address and your own domain with DNS check.                                                            |

Every tab edits one **draft** (saved with a version, so two editors cannot overwrite each other). **Publish** copies it live; **Take offline** hides the site. **Preview** (`/site-preview`) shows the draft to signed-in staff. Images are links (https only) until file storage is set up.

## Booking engine

`/book` on the site. Search uses the same availability as the front desk: closed dates, minimum stay, out-of-order rooms and existing bookings. Up to 4 rooms, 30 nights, 365 days ahead. A booking is **confirmed at once, pay at the property**, source `website`, rooms auto-assigned, and appears in the calendar immediately (the database exclusion constraint still guards double booking). A guest with the same name and phone is reused. The confirmation (if switched on) is sent at once with the stay link. Honeypot field and 6 bookings per 10 minutes per address.

## Hosting and DNS

`apps/web/src/proxy.ts` routes by host: `<name>.<SITE_ROOT_DOMAIN>` and verified custom domains are rewritten to `/site/<kind>/<name>`; the root domain, `www` and `APP_HOSTS` serve the app.

1. DNS for the platform: `A`/`CNAME` for `resovia.app` and a wildcard `*.resovia.app` to the host, plus `sites.resovia.app` (the custom-domain target, `SITE_CNAME_TARGET`).
2. Hosting: add `resovia.app` and `*.resovia.app` to the project (a wildcard needs the host's nameservers or DNS verification for the certificate). Set `APP_HOSTS` if the app lives on e.g. `app.resovia.app`.
3. Custom domains: the owner adds `TXT _resovia.<domain> = resovia-verify=<token>` and `CNAME <domain> → sites.resovia.app` (ALIAS/ANAME for a bare domain), then **Check DNS**. Each verified domain must also be added to the hosting project so it gets a certificate (manual today; the host's domains API can automate it).

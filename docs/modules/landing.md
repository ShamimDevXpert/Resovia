# Home page

Route `/` · public · English and Bangla · light theme only.

- **Files**: `apps/web/src/components/landing/`, photos in `apps/web/src/assets/landing/`, wording under `landing` in `apps/web/messages/*.json`.
- **Styles**: `landing.module.css` holds the approved design's own sizes, scoped to the page, with colours from the Resovia logo. It does not use the app tokens.
- **No prices**: the public site names the plans but shows no amounts. Prices are shared in the demo, and owners see them in Billing. `/pricing` compares modules and shows no amounts either.
- **Highlighted plan**: `FITTING_PLAN` in `property-types.tsx`. It follows the design, which differs from onboarding for restaurants (Business here, POS there) and hotel groups (Custom here, Ultra there).
- **Demo request**: builds a message to copy. Nothing is sent or stored.
- **Signed-in visitors** see the same page with "Dashboard" in place of "Sign in".

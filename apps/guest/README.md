# Resovia guest app (`apps/guest`)

Expo (SDK 58, expo-router) app for travellers: find a stay on the Resovia
marketplace, book with full or partial payment, see My bookings, chat with the
property and leave a review. English and বাংলা.

It talks to the same `/api/v1` as the web app (`/marketplace/*`, `/guest/*`,
`/public/stay/*`, `/public/review/*`). Guests sign in with Better Auth; the
session token is kept in the secure store and sent as `Authorization: Bearer`.

## Run it

```bash
cp .env.example .env            # EXPO_PUBLIC_API_URL = the web app's address on your LAN
pnpm --filter @resovia/guest dev
```

Payments open in an in-app browser and come back on the custom scheme
`resovia-guest://trips/<bookingId>?payment=<outcome>`. Expo Go does not own
that scheme, so test paying with a development build (`eas build --profile
development`) or an internal preview build. Without SSLCommerz keys the server
uses its test payment page (`MARKETPLACE_ALLOW_MOCK=true` in production).

## Build

```bash
eas init                         # sets EAS_PROJECT_ID
eas build --profile preview --platform android
```

## Tests

`pnpm --filter @resovia/guest test` covers the API client, dates, the room
cart and price (same rules as the server) and the strings. Screens need a
device or simulator.

# Resovia Staff (Expo)

The phone app for hotel staff. Each person sees only the tabs their role and plan allow
(`staffAppSections` in `@resovia/core/mobile`):

| Tab          | Who                                         | What                                                                        |
| ------------ | ------------------------------------------- | --------------------------------------------------------------------------- |
| Housekeeping | housekeeping, maintenance, managers         | My tasks / All / Inspect; take, start, tick checklist, finish, pass or fail |
| Waiter       | waiter, restaurant manager, cashier         | Table grid, new order from the menu, add items, serve, accept QR orders     |
| Front desk   | front desk, managers                        | Arrivals, departures, in house, guest search, check-in (ID) and check-out   |
| Attendance   | everyone with a staff profile (plan: staff) | Check in and out with the phone's location                                  |
| Manager      | owner, manager, HR                          | Approvals (corrections, leave), quick mark for today, self check-in rules   |
| More         | everyone                                    | Business and property switch, language, notifications, sync queue, sign out |

Settlement, refunds and anything with money beyond what the screens above show stay on the web app.

## Run it

```bash
pnpm install
cp apps/mobile/.env.example apps/mobile/.env   # set EXPO_PUBLIC_API_URL
pnpm --filter @resovia/web dev                 # the API the app talks to
pnpm --filter @resovia/mobile dev              # then open in Expo Go or a dev build
```

On a phone, `EXPO_PUBLIC_API_URL` must be your computer's LAN address (for example `http://192.168.0.10:3000`),
not `localhost`. Demo sign-in: `housekeeping@`, `waiter@`, `frontdesk@`, `manager@` or `owner@azurebay.test`
(password `resovia-demo-123`).

## How it works

- **Sign-in.** Better Auth with the `bearer()` plugin: `/api/auth/sign-in/email` (or `/phone-number`) returns a
  `set-auth-token` header, kept in SecureStore and sent as `Authorization: Bearer`. The business is chosen with
  `x-tenant-id`, the same as the web app.
- **Offline queue.** Every write is first stored in SQLite (`src/lib/queue`) with its own `Idempotency-Key`, then
  sent. Offline or on a server error it stays queued and is retried in order (5 s, doubling, at most 10 min); the
  same key is reused, so a retry of something that already reached the server is replayed, not done twice. A
  write the server refuses (4xx) stops in More > Sync with Retry and Discard. A 401 pauses the queue until the
  person signs in again.
- **Offline reading.** Every GET is cached in SQLite and shown with "Showing saved data from …" when offline.
- **Attendance offline.** A queued check-in carries the time of the press; the server accepts it up to 24 hours
  later (2 minutes of clock skew allowed).
- **Push.** After sign-in the phone registers its Expo push token with `POST /me/push-devices`. The server writes
  alerts to an outbox in the same transaction as the change and sends them through Expo. Tapping an alert opens
  the task or the approvals screen. Alerts: task assigned, inspection failed, leave requested, correction
  requested.
- **Language.** English and Bangla (`src/lib/i18n`), defaulting to the phone's language; Hind Siliguri for Bangla,
  Inter for Latin. A test checks both catalogues have the same keys and placeholders.

## What you must supply

| Item                   | Where                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `EXPO_PUBLIC_API_URL`  | `apps/mobile/.env` and EAS build env: the public URL of the web app                                                          |
| EAS project            | `npx eas init` in `apps/mobile`, then `EAS_PROJECT_ID` (push tokens need it)                                                 |
| Android push (FCM v1)  | Firebase project + service account key uploaded with `npx eas credentials`                                                   |
| iOS push (APNs)        | Apple Developer account; `npx eas credentials` creates the push key                                                          |
| Server push driver     | `PUSH_PROVIDER=expo` on the web app (default `log` in dev); optional `EXPO_ACCESS_TOKEN`                                     |
| Push delivery schedule | Inngest (job `push-sender`, every minute) or a cron calling `POST /api/v1/cron/push` with `x-cron-secret: $PUSH_CRON_SECRET` |

Builds: `npx eas build --profile preview --platform android` gives an installable APK (`eas.json`).

## Checks

```bash
pnpm --filter @resovia/mobile typecheck
pnpm --filter @resovia/mobile lint
pnpm --filter @resovia/mobile test     # offline queue and i18n parity (Node, no device)
pnpm --filter @resovia/mobile export   # bundles the app with Metro to prove it compiles
```

Not covered by these: location permission, the push permission prompt and delivery, SecureStore and real
offline/online switching. Test those on a device (a dev build or the preview APK).

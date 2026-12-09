# Resovia Staff app

The Expo phone app in `apps/mobile` (see its README for setup). It reuses the web app's API, roles, plan gates
and en/bn wording, and adds the server pieces a phone needs.

## Tabs per role

`staffAppSections({ role, permissions, features })` in `@resovia/core/mobile` decides the tabs and the home tab:

| Home tab     | Roles                               | Needs                                              |
| ------------ | ----------------------------------- | -------------------------------------------------- |
| Manager      | owner, manager, HR                  | `staff` feature + `staff:approve` or `staff:write` |
| Front desk   | front desk                          | `bookings` feature + `bookings:read`               |
| Housekeeping | housekeeping, maintenance           | `housekeeping` feature + `housekeeping:read`       |
| Waiter       | restaurant manager, waiter, cashier | `restaurant` feature + `restaurant:write`          |
| Attendance   | anyone                              | `staff` feature                                    |

A person sees every tab they qualify for; the home tab is the first.

## Self check-in (attendance)

- `GET /properties/:id/staff/me`: my profile, today, today's record and remarks, last 7 days, the rules.
- `POST /properties/:id/staff/me/check-in` and `/check-out` with `{ at, location: { lat, lng, accuracy }, queued }`.
  `Idempotency-Key` is required. Records have source `self`; location is stored on the record
  (`check_in_location`, `check_out_location`).
- Rules per property (`hr_settings`, `GET/PUT /properties/:id/staff/self-check-in`, edit needs `staff:approve`):
  self check-in on/off (default on), location required (default on), work-place point and radius (default 200 m,
  25 to 5000), outside the area: **flag** (default, record gets the remark "Outside area") or **refuse**.
  The phone's GPS accuracy is credited up to 100 m.
- A queued press is accepted up to 24 hours after it was made (2 min of clock skew allowed). Check-out closes the
  open record from the last 20 hours. Refused: already checked in, a day already marked absent/leave/off, no staff
  profile, self check-in off.
- New remarks: "Self check-in" and "Outside area", shown on the web Attendance screen too.

## Push alerts

- `POST /me/push-devices` `{ token, platform, locale, appVersion }` and `/me/push-devices/remove`. One row per
  token per business; `DeviceNotRegistered` from Expo disables it.
- Alerts are written to `push_outbox` in the same transaction as the change, then sent soon after the request,
  by the Inngest job `push-sender` (every minute) or `POST /api/v1/cron/push` (`x-cron-secret`). 5 attempts.
- Sent for: housekeeping task assigned to someone (not when you assign yourself), inspection failed (to the
  cleaner), leave requested and attendance correction requested (to people with `staff:approve`, not the
  requester). Text is in the device's language.
- Drivers via `PUSH_PROVIDER`: `expo` (production), `log` (default in dev), `off`.

## Front desk day

`GET /properties/:id/front-desk/today?date=` returns arrivals, departures and in-house stays for the property's
business date (or the given date). Check-in and check-out use the existing front-desk routes.

## Sessions on a phone

Better Auth's `bearer()` plugin is on. Sign-in returns `set-auth-token`; the app sends `Authorization: Bearer`.
Cookies keep working for the web app.

## Database

Migration `0014_mobile_app`: `push_devices`, `push_outbox` (FORCE RLS; outbox rows are never deleted),
`app.push_pending_tenants()` for the sender, the self check-in columns on `hr_settings` and the location columns
and `self` source on `attendance_records`.

## Not built yet

Leave requests from the phone, payments and settlement in the app, Expo push receipts (only the send result is
checked), maintenance tickets from the phone, photo upload of guest IDs.

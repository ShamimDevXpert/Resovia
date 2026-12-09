# Communication Center

Route `/communication` · feature `communication` (Business, Ultra) · read `communication:read`, write `communication:write` (owner, manager; front desk can read).

Automatic SMS, WhatsApp and email to guests at four points of a stay, with editable templates in English and Bangla and a delivery log.

## Screens

| Tab          | Route                        | What it does                                                                                                                                                                       |
| ------------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delivery log | `/communication/messages`    | Every message queued, sent, failed or skipped (newest first), 30-day counts, filters by status, channel and kind, search, retry a failed message, **Send due now**.                |
| Templates    | `/communication/templates`   | One template per event × channel × language. Placeholder buttons, live preview with sample details, SMS part counter (GSM-7 160/153, Bangla Unicode 70/67), back to standard text. |
| Automations  | `/communication/automations` | Turn each event on or off, pick channels and timing, default message language.                                                                                                     |

## Events

| Event               | When                                              | Default channels |
| ------------------- | ------------------------------------------------- | ---------------- |
| Booking confirmed   | As soon as the booking exists (desk or website)   | SMS, email       |
| Before arrival      | 1–14 days before check-in, at a chosen time       | SMS              |
| Check-out thank you | At check-out                                      | Email            |
| Review request      | 1–168 hours after check-out, with the review link | SMS, email       |

All automations start **off**. Turning one on records `enabled_at`; stays booked before then are never messaged, and nothing older than 72 hours is sent late. One delivery per event, booking and channel (`dedupe_key`), so re-runs never double-send.

## Sending

- `message_deliveries` is the log (no deletes for the app role). A scheduler (Inngest `guest-messages`, every 5 minutes, or `POST /api/v1/cron/messages` with header `x-cron-secret: $MESSAGES_CRON_SECRET`) queues due messages and hands them to the channel driver. Website bookings and one-off messages are sent at once.
- Claiming leases a message for 10 minutes; failures retry with back-off (2, 4 minutes), three attempts in all.
- Drivers live in `packages/api/src/lib/messaging.ts`, chosen by `SMS_PROVIDER`, `WHATSAPP_PROVIDER`, `EMAIL_PROVIDER`. The only driver today is `log` (writes to the server log and marks the message sent with provider `log`). The log and automation screens show a banner while any channel only logs.
- Recipient: the guest's phone (normalised to +880) or email; missing address → **Skipped**. Language: the guest's profile language, else the property default.

## To go live

Add a driver for your SMS gateway, WhatsApp Business API provider and email service in `messaging.ts`, set its credentials and the `*_PROVIDER` variable. Templates sent on WhatsApp outside a 24-hour window need provider-approved templates.

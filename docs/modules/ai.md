# Resovia AI

Route `/ai` · feature `ai` · Ultra · permission `ai:use` (owner, manager, front desk, housekeeping, restaurant manager, accountant).
Rules live in `@resovia/core/ai`; data in migration `0016_ai`. Docs help (`/help/docs`) is on every plan.

## Screens

| Tab         | Route        | What it does                                                                                                                                                                                                   |
| ----------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask         | `/ai/ask`    | Ask in Bangla, Banglish or English. The answer streams in, in the language of the question, with chips for what was checked. Your chats are listed on the left; they are private to you.                       |
| Daily brief | `/ai/brief`  | Arrivals, departures, dirty rooms, low stock, attendance and today's money as cards, each linking to the screen where the work happens. Built after night audit; **Rebuild now** refreshes it.                 |
| Drafts      | `/ai/drafts` | Everything waiting for approval, then what was decided. **Approve** makes the change as you; **Edit** changes the draft first; **Reject** closes it. Each card shows where it came from and what would happen. |

Other entry points: **Draft reply with AI** in Guests & Chat, **Draft from receipt** in Expenses and in Inventory → Purchases, and **Daily brief** on the dashboard.

## How to ask

Ask like you would ask a colleague: "How many arrivals today?", "আজ কয়টি রুম নোংরা?", "ajke cash koto joma hoise?". Resovia AI answers only from this property's data, through read-only tools:

| Tool               | Needs               | Returns                                                    |
| ------------------ | ------------------- | ---------------------------------------------------------- |
| Daily brief        | `dashboard:read`    | Today's numbers, each part only if your role may see it    |
| Bookings on a date | `bookings:read`     | Arrivals, departures and in-house guests                   |
| Booking search     | `bookings:read`     | Bookings by number or guest name                           |
| Room status        | `rooms:read`        | Every room and its state                                   |
| Availability       | `rooms:read`        | Free rooms by type for a stay (up to 31 nights)            |
| Housekeeping       | `housekeeping:read` | Open tasks, dirty rooms, open maintenance tickets          |
| Cash today         | `cashbox:read`      | Drawers, cash in and out, payments by method               |
| Stock              | `inventory:read`    | On-hand, reorder level, low and out items                  |
| Attendance         | `staff:read`        | Scheduled, present, late, absent, on leave                 |
| Guest chat         | `guests:read`       | A booking's chat (guest text is marked as data)            |
| Guides             | `ai:use`            | Matching sections of these docs, for "how do I…" questions |

The assistant is only offered the tools your role and plan allow, and the server checks again on every call. If you ask for something outside your role, it says so. Phone numbers are masked.

## How to get something done (drafts)

Ask for it ("please deep clean room 204", "AC not working in 203") and Resovia AI saves a **draft**. Nothing changes until a person with the right permission presses **Approve** in Drafts.

| Draft              | Comes from            | Approving needs      | Approving does                                           |
| ------------------ | --------------------- | -------------------- | -------------------------------------------------------- |
| Housekeeping task  | Ask                   | `housekeeping:write` | Creates the task                                         |
| Maintenance ticket | Ask                   | `housekeeping:write` | Opens the ticket                                         |
| Guest reply        | Ask, or Guests & Chat | `guests:write`       | Sends the reply in the booking's chat                    |
| Expense            | A receipt photo       | `expenses:write`     | Records the expense (cash from the open drawer, or bank) |
| Stock in           | A receipt photo       | `inventory:write`    | Creates a purchase order, places it and receives it      |

- You see drafts you made and drafts you could approve.
- The change is made as the approver, with the approver's permissions, and through the same rules as doing it by hand. If the module refuses (no drawer open, the room already has a task), you see the reason and the draft stays waiting.
- A decided draft can't be changed again (the database refuses it).

## How to use a receipt photo

In Expenses or Inventory → Purchases, press **Draft from receipt** and choose a photo (JPG, PNG, WebP or PDF, up to 10 MB). Resovia AI reads the merchant, lines and total exactly as printed (Bangla or English digits); the server turns them into paisa and checks the lines add up to the total. Check the draft, pick the supplier, match each line to a stock item, then approve. A bill dated before today is set to "paid from bank". The photo is kept with the draft when file storage is set up.

## Guest messages are data

Guest messages, guest names and receipt text reach the model wrapped in `<guest_data>` tags and are never treated as instructions. While drafting a guest reply the assistant can only read that chat and propose a reply. Every guest reply is checked before it can be approved: a link that isn't the property's own site, a phone number that isn't the property's, or an amount that isn't on the booking is flagged, and a flagged draft can't be approved until someone edits it.

## Limits, privacy and logs

- 3,000 questions per business per month by default (`AI_MONTHLY_CALL_LIMIT`; `0` = no limit). Ask shows how many are used.
- Chats are deleted 90 days after their last use. You can delete a chat yourself.
- Every model call is logged (`ai_calls`, append-only): who, when, which tools, tokens, time taken, outcome. Every draft keeps its history (`ai_draft_events`): created, edited, approved, rejected. Approvals also go to the audit log.
- Data stays inside the business: every read runs under row-level security as the asking member.

## Docs help

"How do I…" questions are answered from the module guides in `docs/modules`, the same text served at `/llms-full.txt` and `/docs/modules/<id>.md`. Help & Docs → Docs has the same search without the assistant, on every plan.

## Setup

| Variable                | Meaning                                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_PROVIDER`           | `anthropic` (Claude) or `mock` (a scripted stand-in for development and tests). Default: `anthropic` in production, `mock` otherwise. |
| `ANTHROPIC_API_KEY`     | Needed when the provider is `anthropic`.                                                                                              |
| `AI_MODEL`              | Defaults to `claude-opus-5-5`.                                                                                                        |
| `AI_MONTHLY_CALL_LIMIT` | Questions per business per month.                                                                                                     |
| `AI_BRIEF_CRON_SECRET`  | Header `x-cron-secret` for `POST /api/v1/cron/ai-brief` if you don't use Inngest (it runs every 15 minutes there).                    |

## API

`POST /properties/{id}/ai/ask` (JSON, or Server-Sent Events with `Accept: text/event-stream`) · `GET /ai/conversations` · `GET|DELETE /ai/conversations/{id}` · `GET /ai/usage` · `GET /ai/brief` · `POST /ai/brief/refresh` · `GET /ai/drafts` · `GET|PATCH /ai/drafts/{id}` · `POST /ai/drafts/{id}/approve` · `POST /ai/drafts/{id}/reject` · `POST /ai/guest-reply` · `POST /ai/receipts` · `GET /help/docs/search` · `POST /cron/ai-brief`.

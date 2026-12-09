# Housekeeping & maintenance

Route `/housekeeping` · feature `housekeeping` · Starter and above · read `housekeeping:read`, work tasks `housekeeping:write`, supervise (inspect, cancel, reassign, edit checklists, run stay-over tasks) `housekeeping:inspect`.

## Screens

| Tab         | Route                       | What it does                                                                                                                                                                                                                                                                                              |
| ----------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tasks       | `/housekeeping/tasks`       | Summary strip (Pending, Cleaning, Awaiting inspection, Ready rooms). Banner "Guest arriving, room not ready: 101, 104". **Team now** strip (next room, cleaning x/8, waiting inspection, free). Cards or List view, search, staff filter, **History** (`?view=history`). Live: refreshes on every change. |
| Maintenance | `/housekeeping/maintenance` | Tickets `MT-0001` with category, priority, status, room, assignee. Report, start, resolve, cancel, assign, and **Block room** (creates a `room_blocks` row).                                                                                                                                              |
| Checklists  | `/housekeeping/checklists`  | One main checklist per task type (checkout 8 items, stay-over 5, deep clean 6, touch-up 3), plus per-room-type variants. Created in the user's language on first use.                                                                                                                                     |

Card: room, type, floor, task type, status, assignee or **Assign…**, due time, **Guest arriving** badge, checklist progress, and one action: **Start cleaning**, **Checklist** or **Inspect**.

## Rules (`@resovia/core/housekeeping`)

- Task flow: pending → assigned → cleaning → awaiting inspection → ready. Cancel from any open status.
- **A room is Ready only after inspection.** Pass sets the room `vacant_clean` + `inspected`. Fail needs a note, sends the task back to cleaning (optionally unticking items) and counts the failure.
- Stay-over tasks skip inspection (the guest is in the room) and never change the room status.
- Finishing needs every checklist item ticked.
- One open task per room (partial unique index). A checkout task replaces an open stay-over.
- Priority (`sortByPriority`): guest arriving today with an open task, then open tasks, then due time, then type, then natural room number. The banner and cards use it.
- Due time: standard minutes from now (45/30/120/20), but no later than today's arrival time for the room.
- Housekeepers act on their own or unassigned tasks; starting an unassigned task takes it.

## Seams

- **Check-out → cleaning task.** `checkOut()` calls `createCheckoutTask(tx, ctx, { propertyId, roomId, bookingId })` in the same transaction for each room. It is idempotent. The `housekeeping.task_requested` event is still written.
- **Night audit → stay-over tasks.** `createStayOverTasks(tx, ctx, { propertyId, businessDate })` creates a stay-over task for every in-house room staying past that date, skipping rooms with an open task or a stay-over already made for that date. Until the Night audit module exists it runs from **Stay-over tasks** on the Tasks tab (`POST /housekeeping/stay-over-tasks`); night audit should call it with `nextBusinessDate()`.
- **Maintenance → room block.** Blocking refuses occupied or already blocked rooms. Resolving or cancelling ends the block (today, or deletes it if it had not started) and, for a vacant dirty room with no open task, creates a touch-up task that still needs inspection.

## Data

Migration `0007_housekeeping.sql`: `hk_tasks`, `checklist_templates`, `hk_task_items`, `maintenance_tickets`; also `room_blocks (tenant_id, id)` unique for the ticket FK and `document_counters` kind `maintenance`. Every table has `tenant_id`, ENABLE + FORCE RLS and the standard policy; children reference parents by `(tenant_id, id)`. The app role cannot delete tasks, items or tickets.

## API and live updates

All under `/api/v1/properties/{propertyId}/housekeeping`: `GET tasks`, `GET history`, `GET tasks/{id}`, `POST tasks`, `POST tasks/{id}/assign|start|finish|cancel|inspect`, `PATCH tasks/{id}/items/{itemId}`, `POST stay-over-tasks`, `GET|POST checklists`, `PATCH|DELETE checklists/{id}`, `GET|POST maintenance`, `POST maintenance/{id}/start|resolve|cancel|assign|block`. Writes take `Idempotency-Key` and are audited.

Events go to `property_events` as `housekeeping.task_changed` and `maintenance.ticket_changed`. `GET .../housekeeping/events` is a Server-Sent Events stream of housekeeping, maintenance and booking topics.

## Stubbed or not yet built

- Night audit does not exist yet; stay-over tasks are made by the button.
- No push notifications to housekeepers' phones (mobile app is a later phase).
- No photo upload on failed inspections or tickets.

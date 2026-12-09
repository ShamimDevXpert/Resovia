# Team & HR

Route `/staff` · feature `staff` (Business, Ultra, POS) · Full HR needs feature `hr_full` (Ultra) · read `staff:read`, write `staff:write`, approve corrections and leave and switch modes `staff:approve`, payroll `staff:payroll`, change login roles `members:invite`.

## Easy and Full HR

Each property has a mode in `hr_settings` (default Easy). The switch sits in the page header; owners, managers and HR can flip it. The effective mode is Full HR only when the setting is Full **and** the plan has `hr_full`. On a plan without it the Full HR option shows a lock and the plan that unlocks it.

| Easy                                               | Full HR adds                                        |
| -------------------------------------------------- | --------------------------------------------------- |
| Overview, People, Departments, Roles               | Shifts and the weekly Schedule                      |
| Daily attendance, bulk mark, "Mark all not marked" | Late remark from the shift start plus grace minutes |
| Corrections with approval, month History           | Leave requests, approvals and balances              |
| Weekly off day is honoured (shown as Day off)      | Payroll preview and CSV export (en and bn)          |

Opening a Full HR tab in Easy shows a short explanation with **Switch to Full HR** (or **See plans** when the plan lacks it). Data is kept when switching back to Easy.

## Screens

| Tab                | Route                | What it does                                                                                                                                                                                                                                                                                                     |
| ------------------ | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview           | `/staff/overview`    | Today's summary, pending approvals, who is late or not marked, headcount by department.                                                                                                                                                                                                                          |
| People             | `/staff/people`      | Everyone at the property with code (`EMP001`), department, designation, shift, login role. Add people without a login (guards, daily wage). Edit employment, salary, weekly off; change a login role.                                                                                                            |
| Attendance         | `/staff/attendance`  | Search, date picker, time zone chip, **Daily** (summary: active, present, leave, absent, not marked; select rows and **Mark selected**, **Mark all not marked (n)**; check-in, check-out and remark chips such as Late 12m, Checkout pending, Approved leave), **Corrections** (approve or reject), **History**. |
| Schedule           | `/staff/schedule`    | Week grid (Saturday to Friday), one cell per person per day: a shift, Day off or default. Coverage row per shift. Copy last week. Manage shifts (Morning 08–16, Evening 16–00, Night 00–08 by default, 10 minutes grace).                                                                                        |
| More → Leave       | `/staff/leave`       | Requests (pending first), approve or reject, cancel, new request, this year's balances per type.                                                                                                                                                                                                                 |
| More → Payroll     | `/staff/payroll`     | Month view with days present, half, absent, paid and unpaid leave, off, not marked, late, payable days and gross pay; CSV in English or Bangla.                                                                                                                                                                  |
| More → Departments | `/staff/departments` | Departments with head counts; add, rename, archive.                                                                                                                                                                                                                                                              |
| More → Roles       | `/staff/roles`       | System roles, their permissions and who holds each.                                                                                                                                                                                                                                                              |

## Rules (`@resovia/core/staff`)

- **Today** is the property's calendar date in its time zone (not the night-audit business date).
- Marking: today can be marked and re-marked freely. A past day can be marked once; changing it needs a correction approved by someone else. Future dates accept only leave or day off.
- One pending correction per person per day. Approvers cannot approve their own request unless they are the owner. Approving applies the change and adds the **Corrected** remark.
- Late = check-in after shift start plus grace (Full HR only). Overnight shifts end on the next day. **Checkout pending** = checked in today, no check-out yet.
- Leave cannot overlap another pending or approved request (database exclusion). Approving turns any absent days in the range into leave. Balances: casual 10, sick 14, earned 16 days a year; unpaid has no limit.
- Payroll pays present days, half of a half day, paid leave, and days off for monthly salaries. Monthly pay = base × payable half-days ÷ (2 × days in month). Daily pay = base × days worked. Absent, unpaid leave and unmarked days are not paid. Only days up to today count, so a mid-month export is partial.
- Every member gets a staff profile on first visit. Nobody can change their own role; only the owner can give or take the owner role.

## Data

Migration `0011_staff_hr.sql`: `hr_settings`, `departments`, `shifts`, `staff_profiles`, `shift_schedule`, `attendance_records`, `attendance_corrections`, `leave_types`, `leave_requests`. Every table has `tenant_id`, ENABLE + FORCE RLS and the standard policy; children reference parents by `(tenant_id, id)`. Salaries are integer paisa. The app role cannot delete attendance, corrections or leave.

## API

All under `/api/v1/properties/{propertyId}/staff`: `GET overview`, `GET|PUT mode`, `GET|POST people`, `GET|PATCH people/{id}`, `PUT people/{id}/role`, `GET|POST departments`, `PATCH departments/{id}`, `GET roles`, `GET attendance`, `POST attendance/mark`, `POST attendance/mark-all`, `GET attendance/history?month`, `GET|POST attendance/corrections`, `POST attendance/corrections/{id}/decide`, `GET|POST shifts`, `PATCH shifts/{id}`, `GET|PUT schedule`, `POST schedule/copy`, `GET|POST leave`, `POST leave/{id}/decide|cancel`, `GET payroll?month`, `GET payroll/csv?month&lang`. Writes take `Idempotency-Key` and are audited. A Full HR route in Easy answers 409 `full_hr_off`; on a plan without `hr_full` it answers 402 with the plan that unlocks it.

## Not built yet

Staff self check-in (phone or kiosk), custom tenant roles, editable leave types and carry-over, payroll deductions, tax, bonuses and payslips, shift swap requests.

# Recurring tasks

Spec: PLA-02. Code: `api/src/praxis/recurrence/` (pure engine) and
`praxis.domain.tasks.complete_task`.

## Storage

A recurring task stores an iCalendar RRULE (`recurrence_rule`), the text the user typed
(`recurrence_text`, for display), the series anchor (`recurrence_start`), the mode
(`recurrence_from_completion`) and an optional end date (`recurrence_until`). `due_date`
is the current occurrence.

- Rules are checked and stored in canonical form: one RRULE line, `FREQ` DAILY, WEEKLY,
  MONTHLY or YEARLY, parts `INTERVAL`, `COUNT`, `UNTIL`, `WKST`, `BYMONTH`, `BYMONTHDAY`,
  `BYDAY`, `BYYEARDAY`, `BYWEEKNO`, `BYSETPOS`. A `RRULE:` prefix is accepted.
- `recurrence_start` is set to `due_date` when a rule is set or changed. Moving the task to
  another day keeps the anchor: it postpones one occurrence, not the series.

## Completing a recurring task

The task is not closed: `due_date` moves to the next date and the activity log records a
`completed` event with the old and new `due_date`. Once the series has ended
(`recurrence_until`, `UNTIL` or `COUNT`), the task is completed like any other.

- **Calendar mode** (`every`, `tous les`): the next date of the series after the current
  due date, and never before today in the user's zone. A weekly task done three weeks
  late skips the missed weeks; an overdue daily task comes back today.
- **From completion** (`every!`, `tous les!`): the series restarts on the completion day
  (in the user's zone). "every! 10 days" done on 5 January is next due on 15 January.
- **Times**: the time of day and its zone stay as they are. A fixed 09:00 in
  Europe/Brussels stays 09:00 local across daylight saving time changes.
- **Sub-tasks** stay as they are; `reset_subtasks` (API: `?reset_subtasks=true`) reopens
  the completed ones ("complete and reset sub-tasks"). In the web app, the task panel of a
  recurring task with sub-tasks has a button for it.

## Month ends

RFC 5545 skips months that lack the day. Praxito follows Todoist instead:

| Series | Dates |
| --- | --- |
| every month, from 31 January | 31/01, 28/02, 31/03, 30/04, 31/05 |
| every 31st (`BYMONTHDAY=31`) | 31/01, 29/02 (leap year), 31/03 |
| every year, from 29 February 2028 | 29/02/2028, 28/02/2029, … 29/02/2032 |
| every last day (`BYMONTHDAY=-1`) | 31/01, 28/02, 31/03 |
| last Friday (`BYDAY=-1FR`) | 29/01/2027, 26/02/2027, 26/03/2027 |

Only a single month day is clamped. A list such as `BYMONTHDAY=15,30` keeps the RFC
behaviour (no 30 February).

Reopening a completed recurring task does not move its date back.

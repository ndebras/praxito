---
name: praxito-guide
description: How to use Praxito, the user's to-do list, precisely. Use before writing a Praxito filter, a recurring task, a reminder or a deadline, before changing the date of a recurring task, or when a Praxito tool refuses a request or gives an unexpected result. Covers quick add, filter queries, recurrences, dates and the traps of the tools.
---

# Praxito guide

What the tool descriptions do not say, or what is easy to get wrong.

## When to ask

- The user asks to add something: add it at once, then show the result.
- Anything that changes, moves, completes or deletes existing tasks, or that you suggest yourself:
  show it and wait for agreement, unless the user asked for that very change.
- Deletions: name what will go. Tasks stay 30 days in the trash. `delete_object` deletes a
  project with its tasks, and a label, filter, reminder or comment for good.

Name tasks by their reference (`T-42`), which the app shows. Tools accept it as an id.

## Date, deadline, duration, reminder

| Field | Meaning | Quick add |
| --- | --- | --- |
| Date (`due`) | The day the user plans to **do** it | `friday 14:00` |
| Deadline | The day it must be **finished**, set by someone else | `{15 March}` |
| Duration | How long it takes | `for 45 min` |
| Reminder | A notification before the time of the task | `!1h` |

- "Finish the report by Friday" is a deadline. "Work on the report on Friday" is a date.
- Numeric dates are day/month: `3/4` is 3 April. Weeks start on Monday.
- `monday` is the coming one, today included. `next monday` is the Monday of next week.
- A task with a time already has an automatic reminder, 30 minutes before unless the user changed
  it. Add another one only on request.
- `!1h` needs a task with a time. For a task without one, use `add_reminder` with `at`.

## Quick add

`Pay the electricity bill every 1st p2 #Home /Bills @admin {15 March} for 10 min`

- `#Project` and `/Section` must exist, otherwise they stay in the title. `@label` is created if
  missing, so check the spelling with `find_labels`.
- English and French are understood. For another language, translate the dates or use the separate
  fields of `add_tasks`.
- When unsure, `parse_quick_add` shows how a sentence is read and creates nothing.

## Recurring tasks

| The user means | Write |
| --- | --- |
| On fixed days, whatever happens (rent, bins) | `every monday`, `every 1st`, `every last friday` |
| Some time after it was last done (plants, haircut) | `every! 10 days` |
| For a limited time | `every day until 23 Feb`, `every week starting monday` |

`every` skips missed dates and moves to the next one. `every!` counts from the day of completion.

- `complete_tasks` moves a recurring task to its next date: it stays open, and that is normal. To
  stop it for good, delete it or remove its recurrence.
- **To move one occurrence, use `reschedule_tasks`**, which keeps the series and the time.
  `update_tasks` with `due: "tomorrow"` **removes the recurrence**.
- To change the series, give the new phrase: `update_tasks` with `due: "every monday 9:00"`. Include
  the time, or it is lost.
- An empty date removes the recurrence too.

## Filters

Terms joined by `&` (and), `|` (or), `!` (not) and parentheses. `&` binds tighter than `|`, so
write `(today | overdue) & #Work`. Commas give separate lists.

- Today's list, late tasks included: `today | overdue`
- The next 7 days at work, sub-projects included: `7 days & ##Work`
- Important, not planned: `(p1 | p2) & no date`
- Deadline soon: `deadline before: in 7 days`
- Forgotten: `no date & created before: 1 January`
- Done this month in a project: `completed after: 1 March & #Home`
- By words: `search: invoice`

Good to know:

- `today` alone leaves out overdue tasks in a filter, but `find_tasks` with `due: "today"`
  includes them.
- `#Work` leaves out sub-projects; `##Work` includes them. `*` is a wildcard: `#Client*`.
- An unknown project, section or label is an error, and the message gives its position.
- Try a query with `run_filter` before saving it with `manage_filter`.

## Traps of the tools

- `labels` in `update_tasks` **replaces** all the labels: include those to keep.
- `project` and `section` take the exact name or the id. Give the project with a section name.
- Batches hold 50 items and are all or nothing: when one is refused, nothing was changed. Correct
  the item named in the message and send the batch again.
- Lists stop at 50 items: continue while `next_cursor` is there, before you count or conclude.
- After a time-out, retry with the same `idempotency_key`, so that nothing is done twice.
- The appointments shown in the app's calendar are not available through the tools.

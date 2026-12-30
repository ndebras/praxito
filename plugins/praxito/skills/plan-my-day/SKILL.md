---
name: plan-my-day
description: Plans the user's day in Praxito, their to-do list. Use when they ask to plan or organize today, what to do today or next, what to do first, or say that the day is too full or that they are behind. Compares today's and overdue tasks with the time available, proposes an order and suggests what to move.
---

# Plan my day

Turn today's list into a day that fits. The result is a short, ordered plan and a list of
tasks to move, which the user accepts or corrects in one go.

This needs the Praxito connector (tools such as `get_overview`). If it is missing, say so and stop.

## 1. Look

Call `get_overview`. `today_tasks` holds today's tasks and the overdue ones; `deadlines` holds
the tasks whose deadline is past or within 7 days, whatever day they are planned for.

Do not list everything back to the user.

## 2. Find out how much time there is

Praxito's tools do not show the user's appointments. If the user has not said how much time
they have, ask one question: how many hours are free for tasks today, and what is fixed? If they
would rather not say, assume 4 hours and state it.

Add up `duration_minutes`. For a task without a duration, estimate one and mark it with `~`.
Fill at most three quarters of the free time: the rest goes to what nobody planned.

## 3. Build the plan

1. Tasks with a time keep it. They are fixed points.
2. Choose up to **three priorities**: first what has a deadline today or already past, then p1,
   then p2, then what has been overdue longest.
3. Fill the time left with short tasks, grouped by label or project when that saves effort.
4. Everything else is a candidate to move. Never plan a task after its deadline.

A task that has been overdue for more than two weeks does not need another date by default. Ask
whether it still matters: do it, make it smaller, remove its date or delete it.

## 4. Propose

Use the task references (`T-42`) and this shape:

> **Today: 4 h free, 2 h 50 planned**
>
> 1. **T-42** Send the quote to Ann · 45 min · deadline today
> 2. **T-57** Prepare the budget meeting · ~1 h 30
> 3. **T-61** Call the plumber · ~10 min
>
> Then, if there is time: T-70, T-73 (~25 min)
>
> **Move:** T-38 to tomorrow, T-44 to Monday
>
> **Still useful?** T-12, overdue for 5 weeks

End with one question: shall I apply this?

## 5. Apply

Change nothing before the user agrees. Agreement covers what was shown, with their corrections.

- Move tasks with `reschedule_tasks`, one call per target date. It keeps the time and the
  recurrence of a task. Do not use `update_tasks` with `due` for this: it replaces both.
- Do not use `all_overdue` unless the user wants every overdue task on the same day.
- Save an estimated duration with `update_tasks` (`duration_minutes`) only if the user wants it.
- Delete with `delete_tasks` only the tasks the user named for deletion.

Tasks that the user asks to add on the way are added at once with `add_tasks`.

Finish with one line: what was moved, and the first task to start with.

## Adapting the method

Three priorities, three quarters of the time and two weeks are defaults. When the user states
another rule ("I only do two big things a day", "mornings are for deep work"), follow it instead.

---
name: plan-project
description: Turns a goal into a project in Praxito, the user's to-do list, with sections, tasks, sub-tasks and dates. Use when the user wants to plan, prepare or break down something that takes several steps, such as a trip, a move, an event or a launch, to split a task that is too big, or to start a project from one of their templates.
---

# Plan a project

Turn a goal into a project the user can start today. A good plan is short, complete enough to
trust, and has an obvious first step.

This needs the Praxito connector (tools such as `manage_project`). If it is missing, say so and stop.

## 1. Understand the goal

You need three things: **what "done" looks like**, **the end date** if there is one, and **what
limits the plan** (budget, people, what is already done). Ask for what is missing in one message,
three questions at most. If the user wants to go fast, assume and say what you assumed.

## 2. See what exists

- `find_templates`: if one fits, offer it first. `instantiate_template` takes a `name` and a
  `start` (a phrase such as `next monday`): the earliest date of the template falls on that day.
- `find_projects` and `find_tasks` (`text`): the project may already exist. Then complete it
  rather than create a second one.

## 3. Draft

- **Sections** for phases or areas, two to five. None for fewer than eight tasks.
- **Tasks**: 5 to 20. Each starts with a verb and has a visible end. More than half a day of work
  means sub-tasks, or a task "Define …" when the details are not known yet.
- **Dates**: plan backwards from the end date, and keep some margin before it. Date the tasks that
  depend on a day and the next few steps; leave the others without a date. A plan where everything
  has an invented date is late within a week.
- **Deadlines** only for real limits: booking closes, papers to file.
- **Durations** when they help to plan: `duration_minutes`.
- **First step**: one task under 30 minutes, for today or tomorrow.

Do not add generic tasks ("Communicate", "Follow up") to look thorough. Mark what you are not sure
of, such as legal or administrative delays, as "to check" rather than state it as a fact.

## 4. Show the outline

The plan is your proposal, so show it before you create it:

> **Move to Ghent** · done when the old flat is handed back · 30 June
>
> **Before**
> - Give notice to the landlord · deadline 31 March
> - Compare three movers · 20 March
>   - Ask for quotes
>   - Check the insurance
>
> **Moving day**
> - …
>
> First step: list what the lease says about notice · today · 15 min

Ask once whether to create it. If the user gave the list of tasks themselves, skip this step and
create it at once.

## 5. Create

1. `manage_project` with `action: "create"`, a `name`, and what "done" means in `description`. Use
   `parent` to put it under another project (three levels at most).
2. `manage_section` with `action: "create"`, one call per section, in order.
3. `add_tasks` with `project` and `section`, in the order of the plan, up to 50 per call. Use the
   ids from the answers above: two projects can hold a section with the same name.
4. `add_tasks` again for the sub-tasks, with `parent_id`.

To split an existing task, keep it as the parent and add the steps with its id in `parent_id`.
Moving, renaming or rescheduling tasks that already exist needs the user's agreement.

Finish with the name of the project, the number of tasks and the first step.

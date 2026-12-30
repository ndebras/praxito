---
name: triage-inbox
description: Sorts the Inbox of Praxito, the user's to-do list. Use when they ask to empty, sort, clean up or process their Inbox, or to file tasks that have no project. Proposes a project, a date and a priority for each task, in small batches, then applies what the user accepts.
---

# Triage the Inbox

Give each Inbox task a place, and a date only when it needs one. The user should only have to
correct, not to decide everything.

This needs the Praxito connector (tools such as `find_tasks`). If it is missing, say so and stop.

## 1. Read

Call `find_projects`, `find_sections`, `find_labels`, and `find_tasks` with `project: "Inbox"`
(follow `next_cursor`). If the Inbox is empty, say so and stop.

To learn how the user files things, look at a few open tasks of the likely projects. Their habits
count more than the rules below.

## 2. Decide for each task

| Field | Rule |
| --- | --- |
| Project, section | An existing one that clearly fits. If none does, leave the task in the Inbox and ask. Suggest a new project only when three tasks or more would go there. |
| Date | Only if the task must or should happen on a day. "Some day" means no date. Keep a date that is already set. |
| Deadline | Only for a real limit set by someone or something else. |
| Priority | p4 by default. p1 only when missing it has a serious consequence. |
| Labels | Existing labels only, when the user already uses them for such tasks. |
| Title | Suggest a clearer one when it does not start with an action ("Plumber" → "Call the plumber about the leak"). |

Also point out:

- **duplicates**: search other projects with `find_tasks` (`text`) when a title looks familiar;
- **projects in disguise**: a task that takes several steps, to be split;
- **what is already done or no longer useful**: to complete or delete.

## 3. Propose, ten tasks at a time

> | # | Task | Project | Date | Priority |
> | --- | --- | --- | --- | --- |
> | 1 | T-81 Renew the passport | Home / Papers | 12/03 | p2 |
> | 2 | T-82 Plumber → **Call the plumber about the leak** | Home | tomorrow | p3 |
> | 3 | T-83 Article on sleep | *delete?* | | |
>
> **Unsure:** T-84 "Ann": what is there to do?

The user can answer "ok", "ok but 2 on Friday", or "skip 3". Change nothing before that. If they
say to do the rest without asking, do so, except for deletions, which you always list first.

## 4. Apply each batch

1. `move_tasks`, one call per project and section. Give the exact names or the ids.
2. `update_tasks` for titles, priorities, deadlines and labels. `labels` **replaces** the labels
   of a task: include those to keep.
3. Dates: `reschedule_tasks`. It keeps the time and the recurrence of a task that has them;
   `update_tasks` with `due` would replace both.
4. `complete_tasks` and `delete_tasks` for the tasks the user confirmed.

Then show the next batch.

Finish with the count: filed, completed, deleted, and still in the Inbox with the reason.

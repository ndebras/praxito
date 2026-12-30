---
name: weekly-review
description: Runs a weekly review in Praxito, the user's to-do list. Use when they ask for a weekly review, how their week went, what slipped, which projects are stuck, or want to prepare next week. Sums up what was completed, finds overdue tasks and projects without a next action, and proposes a plan for the coming week.
---

# Weekly review

Close the past week, then prepare the next one. Aim for ten minutes of the user's time: do the
reading yourself, and bring them only findings and decisions.

This needs the Praxito connector (tools such as `get_overview`). If it is missing, say so and stop.

## 1. Collect

Read everything before you write anything. Follow `next_cursor` until it is absent.

| To know | Call |
| --- | --- |
| Today's date, projects, Inbox count, deadlines | `get_overview` |
| What was done | `get_completed` with `since` seven days ago |
| How it compares | `get_productivity` with `weeks: 4` |
| What slipped | `find_tasks` with `due: "overdue"` |
| What is coming | `find_tasks` with `due: "upcoming"` (today and the next 7 days) |
| All open tasks, by project | `run_filter` with `query: "all"` |

## 2. Look back

In a few lines: how many tasks were completed, against the usual week; the two or three results
that matter, by project; what slipped. The current week in `get_productivity` may not be over:
do not present it as a drop.

Look for a pattern in what slipped (one project, tasks too large, too many p1) and name it only
if the tasks show it. State facts, without praise or blame.

## 3. Check the projects

A project is **stuck** when it has open tasks but none that can be started: all of them have no
date and none is clearly the next step. A project with no open task at all may be finished.

- For each stuck project, suggest one next action: a verb, an object, less than an hour of work.
- For each project with no open task, ask whether to archive it or to add a next action.
- Leave out the Inbox, and parent projects whose sub-projects are active.

With more than five such projects, show the five that matter most and give the number of others.

## 4. Prepare next week

- **Three results** for the week, chosen from deadlines, p1 and p2 tasks, and stuck projects.
- **Load by day**: number of tasks and total of `duration_minutes`. Point out the days that are
  too full and propose moves to lighter ones. Never move a task after its deadline.
- **Overdue tasks**: for each, a new date, no date, or deletion.
- **Inbox**: if it is not empty, give the count and offer to sort it afterwards.

## 5. Propose, then apply

Show the summary, then the changes as one numbered list with task references (`T-42`), so that the
user can answer "all but 3 and 5". Change nothing before they agree. The next actions that you
suggest are in that list too: they are your ideas, not requests.

Then apply, in batches of at most 50:

- New dates: `reschedule_tasks`, one call per date. It keeps the time and the recurrence;
  `update_tasks` with `due` would replace both.
- New next actions: `add_tasks`, with the exact `project` name.
- Finished projects: `manage_project` with `action: "archive"`. Its sub-projects are archived too.
- Deletions: `delete_tasks`, only for the tasks the user named.

Tasks that the user asks to add during the review are added at once.

Finish with the three results of the week and the number of changes made.

## Adapting the method

Three results a week and a next action per project are defaults. When the user states another rule
or wants only one part ("just the look back"), follow them.

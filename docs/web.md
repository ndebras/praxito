# Web app

React 19 + Vite + TypeScript in `web/`, built into `web/dist` and served by the API
(`PRAXIS_WEB_DIR`); unknown paths fall back to `index.html` for client-side routing.

## Stack

| Concern | Choice |
| --- | --- |
| Components, theme | MUI 9, light and dark color schemes following the system (`src/app/theme.ts`) |
| Routing | React Router (`/inbox`, `/today`, `/projects/:id`…, all in `src/App.tsx`; `/` opens Today) |
| Server state | TanStack Query (`["me"]`, `["projects"]`, …) |
| API client | `openapi-fetch` typed by `src/api/schema.d.ts` |

## API client

`src/api/schema.d.ts` is generated from the API's OpenAPI schema. Regenerate it after any
REST API change and commit it:

```sh
cd web && npm run gen:api   # needs uv (api/) and network access for npx openapi-typescript
```

`openapi-typescript` runs through `npx` rather than as a dev dependency: its peer range
does not accept TypeScript 6 yet.

`src/api/client.ts` sends the session's CSRF token (from `GET /api/v1/me`) on unsafe
requests, and `unwrap()` turns an error answer into an `ApiError` carrying the API's message.

## Copy on the device

`src/offline/` keeps a copy of what the app needs without the network, in IndexedDB (database
`praxito`): the open tasks with their comments, the projects, sections, labels and filters. Completed
tasks and attachments are not in it.

- `copy.ts` applies the answers of `GET /api/v1/sync` (see [api.md](api.md)); `db.ts` stores them.
  Each tab has its own copy in memory; a tab that is behind does not overwrite the stored one.
- `useLiveUpdates.ts` asks for the changes at launch, when the app comes back to the front, one
  second after an action and every 30 seconds while it is visible. What changed elsewhere (by
  Claude, on another device) then shows without reloading. Once a day everything is read again.
- A field being typed in keeps its text when its task changes elsewhere.
- Signing out erases the copy, once the server closed the session, and so does another user signing in.
  If changes are not sent, it asks first: send them, lose them or cancel.
- The browser is asked for persistent storage, so that it does not erase the copy when it lacks room.
- The signed-in user is kept too (name, time zone), and the last result of each saved filter,
  renewed every 10 minutes at most: the device cannot run the filter language.
- Without IndexedDB (some private windows), the copy lives in memory only.

## Without the network

The service worker (`web/sw.js`, completed by `vite.config.ts` with the list of the built files)
keeps the files of the app: the page comes from the server first, and from the cache when it does not
answer within 4 seconds. It never keeps an answer of the API.

Every request of the app goes through `src/offline/transport.ts`. When the server does not answer
(no network, a Wi-Fi without Internet, a 502 to 504 of the proxy during a restart, or 8 seconds of
silence), the app is **offline**: reads are answered by the device (`local.ts`, `views.ts`), a banner
says from when the tasks are, and the server is tried every 5 seconds until it answers.

- Answered by the device: Inbox, Today, Upcoming, projects, labels, search (open tasks; not ranked as
  on the server), task panel and comments. Today follows the day of the device after midnight.
- A saved filter shows its last known result with its time, without the tasks completed since.
- Changes to tasks are done on the device and sent later: see [offline.md](offline.md#on-the-device).
- Calendar, Activity, Productivity, Trash, reminders and most settings say that they need the network.
- The views exist twice, in Python and in TypeScript. `api/tests/test_offline_views.py` writes what the
  server answers in `views.fixture.json`, and `local.test.ts` checks that the device says the same.
  After a change to a view, run that test with `PRAXIS_UPDATE_FIXTURES=1`, then fix `views.ts`.

## Task views

- **Inbox** and **project** pages list open tasks with sub-tasks indented under their parent.
- **Today** shows an *Overdue* section, then the day's tasks, in the API's smart sort, with
  each task's project.
- A task shows its priority as the color of its round checkbox (P1 red, P2 orange, P3 blue,
  P4 grey), then its date (`Today`, `Tomorrow`, `Mon 4 Jan`, 24-hour time), labels and a
  recurring icon.
- A task with sub-tasks shows a counter of done over total (ORG-04). The arrow before it folds
  them, in every list of the browser, which remembers it (`src/tasks/folding.ts`). A folded task
  is dragged with its sub-tasks, and unfolds when a task is dropped into it. Hidden sub-tasks are
  not selected with the others.
- A description with checkboxes shows a small bar and how many are ticked (`1/2`), on the row or
  card and in the task panel (`src/tasks/TickedBar.tsx`). Sub-tasks are not counted in it, and ticking
  the last box does not complete the task.
- A deadline (PLA-03) shows with a flag, in orange within two days and in red once
  passed; a duration (PLA-04) shows as `45 min` or `1 h 30`. Both are set in the task
  panel, or by quick add (`{friday}`, `for 30 min`).
- The calendar button of each row (on hover, always on phones) reschedules the task to
  today, tomorrow, this weekend (Saturday), next week (Monday) or no date (PLA-05). On
  Today, **Reschedule to today** moves every overdue task at once. Both offer Undo.
- On a touch screen, a **swipe** on a task of a list (VUE-11, `src/tasks/SwipeRow.tsx`) to the right
  completes it, and to the left moves it to another project, with its sub-tasks; both offer Undo.
  The action shows beside the task, in full color once releasing does it. **Settings › Swipe
  gestures** changes each side (complete, move, reschedule or nothing) for this device. A swipe
  that starts at the edge of the screen is left to the Back gesture of the phone. Boards, tables,
  the calendar and the selection have no swipe.
- Completing a task refreshes every list (query keys start with `"tasks"`). A recurring
  task moves to its next date instead.

## Upcoming, view options and shortcuts

- **Upcoming** (`/upcoming`, VUE-01) lists overdue tasks, then every day of the next two
  weeks; **Next 2 weeks**, **Previous** and **Today** move the range.
- A **view bar** under each title (VUE-06, VUE-07, `src/views/ViewBar.tsx`) shows its
  options without a menu to open: list, board, table or calendar, sort (manual, date, deadline,
  priority, name, date added, project), group (date, deadline, priority, project, label),
  filter by priority or label, and show completed tasks (with a checkbox to reopen them).
  On phones it scrolls sideways. **Reset** appears once an option changed and keeps the
  layout. The choice is kept per view in `localStorage` (`praxis.view.<view>`); Upcoming offers the
  layout and the filters, saved filters and labels the layout only. In manual order without filters, sections and drag and drop stay; any
  other choice shows flat grouped lists (`src/views/viewOptions.ts`).
- Shortcuts (VUE-10, `src/app/Shortcuts.tsx`): **Q** quick add, **G** then **I**, **T**,
  **U** or **C** to go to the Inbox, Today, Upcoming or the Calendar, **Ctrl+Z** undo, **?** lists them all.

## Table

The **Table** layout (VUE-02, `src/table/`) of a project, the Inbox, Today, Upcoming, a saved
filter or a label shows one task per row: date, deadline, priority, project and labels. A
click on a header sorts by its column, a second one reverses it, a third one goes back to
the order of the view; empty cells stay last. The sort is kept per view in the browser. Tasks
are completed, opened and selected as in a list. On phones the table scrolls sideways and
the names of the tasks stay in place.

## Calendar

- **Calendar** (`/calendar`, shortcut **G** then **C**, VUE-02) shows every task with a date;
  the **Calendar** layout of the view bar does the same for a project, the Inbox (kept on
  the server, as the board is), a saved filter or a label (kept in the browser).
- **Day**, **Week** (three days on phones) and **Month**, in the user's time zone, weeks from
  Monday. A click on a day's name opens that day; a click on a task opens its panel.
- A task without a time is at the top of its day (*All-day*); one without a duration takes 30
  minutes. A block with enough room shows the start of the description. A **deadline** shows
  at the top of its day too, with a flag and a dashed border; it does not move.
- **Click an empty slot** to add a task there: type its title in the block, then Enter or a
  click elsewhere saves it, and Escape gives up. It takes the day, the time and the project (or
  the priority and label) of the view; the title is a quick add sentence, so what it says wins.
- A recurring task shows on its due date; its next dates are faded, with a repeat icon.
- **Drag** a task to change its day and time, in steps of 15 minutes; **stretch** its bottom
  edge to change its duration (VUE-03). The top of the day takes the time off. On a touch
  screen, a long press starts it. Undo puts everything back. Moving a recurring task
  keeps its series; its faded dates do not move. A fixed time stays fixed, in the user's zone.
- **To plan** (VUE-04) shows or hides a panel of the open tasks without a time, overdue ones
  first, by project or label: drag one to an hour or a day, or click it to open it. It is
  open by default, except on phones. Drag a task back onto it to take its date and time off
  (a recurring task keeps its date and loses its time).
- **Appointments** (PLA-09) of other agendas (Exchange, Google Calendar...) show hatched,
  read-only, once connected in Settings (below); the button hides them.
- **Color** (VUE-06): by priority, project or first label. The filters and **Show completed**
  work as in the other views.

Code: `src/calendar/`, with FullCalendar 7 (MIT). It loads only when a calendar is shown
(`LazyCalendar`), in a file of its own. The API places the tasks (`GET /api/v1/views/calendar`).

### Appointments of other agendas

Connect them in **Settings**, **Appointments**; several can be shown together (10 at most):

- **iCal link**: publish the calendar in the agenda with all its details and paste its ICS
  link (Outlook on the web: Settings, Calendar, Shared calendars, Publish a calendar).
- **Exchange account**: server, email address and password; the account's main calendar is
  read through Exchange Web Services (basic or NTLM sign-in, so not Microsoft 365).

Praxito reads an agenda once before keeping it, and says why when it cannot. Links and
passwords are encrypted in the database (`src/praxis/vault.py`, with a key derived from
`PRAXIS_SESSION_SECRET`, so in the backups too), never logged and never sent back. Only a
signed-in browser can change them, not an API token nor Claude. When `PRAXIS_SESSION_SECRET`
changes, the agendas must be connected again.

The API (`src/praxis/appointments/`) asks each agenda at most every five minutes and keeps
the appointments in memory only, recurring ones expanded. When an agenda does not answer,
its last copy shows with a warning; a refused Exchange password is tried again after an
hour only, so that the account is not locked. In an ICS link, tasks coming back through a
subscription to Praxito's own feed are left out.

### iCal feeds: tasks in another calendar app

**Settings**, **iCal feeds** (PLA-08) creates a secret link for a project, a saved filter or every
task; subscribe to it in Outlook, Google Calendar or a phone. Each feed chooses whether the
tasks without a time are in it, as whole days.

- The feed (`GET /ical/<token>.ics`, `src/praxis/ical.py`) holds the open tasks with a date,
  overdue ones included, up to a year ahead, and the later dates of recurring tasks. A task
  without a duration lasts 30 minutes. Each event links to its task.
- Whoever has the link reads these tasks without signing in, and nothing else. Deleting the
  feed cuts the link at once. The database keeps the hash of its token and the token
  encrypted. The web server's access log contains the links: keep it private.
- The calendar app decides how often it reads the feed: often every few hours. **Last
  read** shows when it did.

## Filters, labels and search

The sidebar groups the views, the filters and labels, the projects (with Trash and archived
projects), then Productivity and Activity. Settings stay at the bottom, always in sight. The
menu button of the header hides the sidebar on wide screens (remembered in the browser) and
opens it on phones.

**Add to favorites**, in the menu of a project, a filter or a label, also shows it under
**Favorites**, right after the views; the group hides when it is empty.

The sidebar lists saved filters (with "Add filter") and labels (with "Add label"). A filter page
(`/filters/:id`) shows one list per comma-separated part of its query, with Edit and
Delete in its menu; a label page (`/labels/:name`) runs the filter `@name`, and its menu
renames, recolors or deletes the label. Renaming keeps it on its tasks and updates the saved
filters that name it; deleting keeps the tasks, and warns about the saved filters that will
stop working. `/search`
(shortcut `/`) finds tasks by their words, or, in Filter mode, runs a typed query that
can then be saved. A query the API refuses is shown with the faulty part underlined in
red and the cause below it (`QueryProblemText`). Code: `src/filters/`.

## Productivity

`/productivity` (sidebar, SUI-04) shows the tasks completed today, this week and over the last
four weeks, by day (as a chart or a table), by week and by project. The API counts them in
the activity log (`api/src/praxis/domain/productivity.py`): each completion of a recurring
task counts, one that was undone does not, and a deleted task was still done. Code:
`src/productivity/`; its charts are plain HTML in the colors of the theme.

### Karma

The same page shows the Karma (SUI-03): points, level, the goals of the day and of the week,
and the streaks. **Change goals** sets the tasks per day and per week (0: no goal) and the
days off. Only the goals are stored (table `goals`, one row per change, so that new goals leave
the past as it was); the rest is worked out from the activity log, history included
(`api/src/praxis/domain/karma.py`).

| Event | Points |
|---|---|
| Task completed in P1, P2, P3, P4 | +4, +3, +2, +1 |
| Task more than 4 days late, once for each date it was given | −1 |
| Goal of the day reached | +5 |
| Goal of the week reached | +10 |

- Undoing a completion takes its points back.
- A streak counts the days (or weeks) in a row whose goal was reached. A day off without
  enough tasks neither extends nor breaks it, nor does the day in progress.
- Goals by default: 5 tasks a day, 25 a week, Saturday and Sunday off. The first goals set
  also count for the time before.
- Levels: Beginner, Novice (100 points), Intermediate (500), Advanced (1,000), Professional
  (2,500), Expert (5,000), Master (10,000), Enlightened (20,000).

### Project insights

Under the title of a project (SUI-05, `src/projects/ProjectInsights.tsx`): the share of its
tasks and sub-tasks that are completed, the tasks completed this week compared to the last one,
and **at risk**, which unfolds the open tasks that are overdue or whose deadline is past or
within 48 hours. Sub-projects have their own.

## Vacation

**Settings › Vacation** (PLA-10, `src/vacation/`) plans a vacation: a first day, and a last one
or none until **I am back**. There is one at a time, planned or in progress. Meanwhile
(`api/src/praxis/domain/vacation.py`):

- no reminder goes out, by notification or by email, and those missed do not go out on return;
- the days of vacation work as days off for the daily streak, and a week with a day of vacation does
  not break the weekly one; completed tasks still count, and late ones cost no point.

Today says that the vacation is on. On return it offers to **reschedule** the open tasks that
were due meanwhile: all of them, or a few at a time, to today, tomorrow, this weekend, next week
or another day, with Undo; or to leave them overdue.

## Activity

`/activity` (sidebar) has three tabs: Changes (the activity log by day,
each change with its origin and client, "Show older changes" pages by 100), Completed
(completed tasks by completion day, SUI-02: over the last 7, 30 or 90 days, 12 months or chosen
dates, one year at most, in all the projects or in one; the choice is in the address; until the
answer to a new choice comes, a progress bar shows and the previous list is dimmed) and MCP calls (the
journal of Claude's tool calls, errors flagged). Times are in the user's zone. Code:
`src/activity/`.

## Settings

`/settings` (bottom of the sidebar) has one card per subject (`SettingsSection`), with links to
them at the side on wide screens. Code: `src/settings/`.

| Card | What it does |
| --- | --- |
| Notifications | Turns Web Push on or off for this device, sends a test, sets the automatic reminder and the reminders by email ([notifications.md](notifications.md)) |
| Swipe gestures | Chooses what a swipe to the right and to the left does, on this device |
| Vacation | Plans or ends a [vacation](#vacation) |
| Appointments | Connects [other agendas](#appointments-of-other-agendas) |
| iCal feeds | Creates and deletes the [links of the feeds](#ical-feeds-tasks-in-another-calendar-app) |
| Add from a web page | Gives the [bookmarklet](#pages-shared-with-praxito), and says how to share from Android |
| Connected apps | Lists Claude and the other apps connected through the [MCP server](mcp.md), with where they connected from, what they can do, when they were allowed and last used, and revokes their access |
| API tokens | Creates tokens (name, lifetime, read-only or not; the value is shown once with a copy button) and revokes them; shows how to install the [`praxito` command](cli.md) |
| Export | Downloads everything as JSON, or the tasks as CSV |
| Account | Shows the GitHub account signed in, and signs out (the only place that does) |

The version of the app (`web/package.json`) is in small print under the last card.

## Undo (ORG-11)

The last action can be undone for ten seconds, with the **Undo** button or Ctrl+Z
(Cmd+Z on a Mac) when no text field has the focus: completion (a recurring task gets its
previous date back), deletion, drag and drop, and each change made in the task panel.
`TaskActionsProvider` (`offerUndo`) holds that last action, above the views, so it
outlives an emptied list.

## Sections

Project pages and the Inbox show the tasks outside any section first, then each section
(ORG-03) with its own drag-and-drop list and an **Add task** field (quick add, filed in
that section). **Add section** at the bottom creates one; each section's **⋯** menu
renames, adds or changes the description (shown under the name), moves up or down, archives (its tasks are hidden with it) or deletes it after a
confirmation (its tasks go to the trash). The task panel has a **Section** field.
Archiving offers Undo; later, **Archived sections** in the **⋯** menu of the project, or of the
Inbox, lists them with **Restore**, which brings their tasks back.

## Drag and drop and sub-tasks

In the Inbox and project pages, the handle at the left of each task (always shown on
phones, on hover elsewhere) drags it (ORG-07): up or down to reorder, right to make it a
sub-task of the task above, left to take it out. Its sub-tasks move with it. On phones, a
long press starts the drag; with the keyboard, focus the handle, press Space, move with
the arrows and press Space again. The pure logic is in `src/tasks/projection.ts`; each
drop calls `POST /api/v1/tasks/{id}/move`. The **Parent task** field of the task panel does
the same without dragging. Today is sorted by date and has no manual order.

A task can also be dropped on a project of the sidebar, the Inbox or a favorite project
(`src/tasks/sidebarDrop.tsx`): it goes there with its sub-tasks, with
**Undo**. This works from every list and board. Lists without a manual order (Today, Upcoming,
filters, labels, search) show a handle in the margin for it. Next to the pointer is the title of
the task, the project under it is outlined, and the sidebar scrolls near its top and bottom.
Released elsewhere on the sidebar, or on its own project, the task stays where it was. Tables, the
calendar and phones, where the sidebar is closed, do not have it: use the **Project** field of the
task panel, the swipe or the bulk actions.

## Board

**Board**, in the view bar, shows a project or the Inbox as a board (VUE-02, `src/board/`).
The choice is the project's `view_style` (`list`, `board`, `table` or `calendar`), so it is
the same on every device.

- One column for the tasks outside any section, one per section, then **Completed** when
  *Show completed* is on. The columns are the project's sections: add, rename, move
  left or right, archive or delete them from the board.
- A card is a top-level task; its sub-tasks stay in it, as a counter. A sub-task that
  passes the view's filter when its parent does not gets its own card, which cannot be
  dragged.
- Dragging a card changes its section and its place (`POST /api/v1/tasks/{id}/move`).
  Dropping it in Completed completes the task (a recurring one moves to its next date and
  stays), taking it out reopens it. Each can be undone. When the view is sorted, a card
  goes to the end of its new section and cannot be reordered.
- Cards drag with the mouse, with a long press on touch screens, or with the keyboard:
  focus the card's handle, Space, arrows, Space. On phones a swipe goes from column to
  column.
- `Board.tsx` knows nothing about sections: it shows columns and reports each `Drop`.
  `ProjectBoard.tsx` turns them into API calls; the pure ordering logic is in `order.ts`.

Today, Upcoming, a saved filter and a label have the same **Layout** choice, plus
**Columns**: by priority, date or label (`GroupBoard.tsx`, pure logic in `groups.ts`). Both
are view options, remembered by the browser for each view.

- Dropping a card changes its priority, due date or label, with Undo. *No date* also
  clears the time and the recurrence; *No label* clears every label. There is no manual
  order inside these columns.
- By label, a task with several labels has a card in each column. Dragging one replaces
  that label and keeps the others.
- By date: *Overdue* and *Later* only appear when they hold tasks and refuse drops. Today
  has the current day, Upcoming the days it shows, filters and labels seven days.
- A sub-task whose parent is on the board only has its own card when its value puts it in
  another column.

**Hide column**, in a column's menu, removes it from any board; a **Show** button at the end
of the board, with the number of tasks, brings it back. Hidden columns are remembered by the
browser; changing **Columns** shows them all again.

## Bulk actions

**Select**, in the view bar and on search results, turns the round boxes of a list or a board
into boxes that select tasks (ORG-10, `src/selection/`). Ctrl+click (Cmd on a Mac) on a task
starts a selection too, Shift+click extends it. On a touch screen, a long press (half a second,
without moving) on a task of a list or a table does both; on a board it starts the selection, and a
card that moves is dragged instead. A bar at the bottom of the window then sets
the date, deadline, priority, project or labels of the selected tasks, completes them or
moves them to the trash. Esc, the cross, or another page ends the selection.

Each action is one `POST /api/v1/tasks/batch`: every task changes, or none. The answer holds
the operations that undo it, which **Undo** and Ctrl+Z send back. While tasks are being
selected, rows and cards cannot be reordered, but dragging one of the selected tasks onto a
[project of the sidebar](#drag-and-drop-and-sub-tasks) moves them all. Completed tasks cannot be
selected.

## Short references

Each task shows its reference in small next to its title (`T-42`), in lists, boards and the
task panel, where a click copies it. Searching for `T-42` finds the task, and Claude accepts
it too.

## Comments

The task panel ends with the comments of the task; the bubble next to a project's title
opens those of the project (ORG-08, `src/comments/`). They use the same editor as
descriptions, and the boxes of a comment can be ticked without editing it. Ctrl+Enter sends one; a deleted comment can be brought back with **Undo**.
Rows and cards show the number of comments of their task.

**Attach files** adds files to a comment (ORG-09), at most 5 MB each; an image can also be
pasted in the text box. Each file is sent as soon as it is chosen, and the comment may have
no text. What was written or attached but not sent when the panel closes becomes a comment, with
**Undo**; closing the browser tab asks first. Images are shown small and open in place; other files are downloaded. **Edit
comment** also removes or adds files.

## Trash

The bin icon in the task panel moves the task (and its sub-tasks) to the trash, with Undo.
**Trash** in the sidebar lists deleted tasks, latest first, with **Restore**. A task
leaves the trash for good after 30 days ([notifications.md](notifications.md#the-worker)).

## Projects

The **+** next to *Projects* in the sidebar adds a project: name, description
(shown under its title), color (stored by name, see `src/projects/colors.ts`), emoji (one, shown
in the sidebar instead of the color) and parent (sub-projects go three levels deep). On a project
page, the **⋯** menu edits, archives (with its sub-projects) or deletes the project after
a confirmation (its tasks are deleted for good). *Archived projects* in the sidebar lists
archived projects with **Restore**.

In the sidebar, the handle at the right of each project (always shown on phones, on hover
elsewhere) drags it up or down among the projects of the same parent, with its sub-projects
(`src/app/SidebarProjects.tsx`). With the keyboard, focus the handle, press Space, move with the
arrows and press Space again. The order is saved by the API (`POST /api/v1/projects/{id}/move`), so it
is the same on every device and in the lists of projects; **Undo** puts it back. A new project, or
one moved under another parent, comes last. To change the parent, use **Edit project**.

The arrow of a project that has sub-projects folds them, at any level. Each browser remembers what
is folded (`src/tasks/folding.ts`), as for sub-tasks. Adding a sub-project unfolds its parent.

### Templates (ORG-09)

**⋯**, **Save as template** on a project page keeps its sections, tasks, sub-tasks, labels,
priorities, durations, dates, recurrences and reminders; comments, files, archived sections
and sub-projects are left out, and completed tasks too unless asked for. *Templates* in the
sidebar lists them: **Use** asks for the name and the start date of the new project, and
their menu exports, renames or deletes them. **Import a file** adds an exported template.

The earliest date or deadline of the saved project is the first day of the template: it falls
on the start date, and the other dates keep their distance from it. A recurring task goes
to the first date of its series from there (every Monday stays on a Monday), unless it
counts from its completion. A reminder whose moment is already past is left out.

To change a template, create a project from it, adjust that project, then save it with
**Replace “…”**. Code: `src/templates/`, `api/src/praxis/domain/templates.py`.

## Quick add

**Q** (outside a text field) or the **Add task** button opens the quick add dialog. While
typing, `POST /api/v1/quick-add/parse` (debounced 200 ms) previews the title, date and
time, recurrence, priority, project, labels (new ones marked), deadline and duration.
**Enter** creates the task with `POST /api/v1/quick-add` (Shift+Enter adds a line), then
every task list refreshes. Without `#project`, the task goes to the open project (from a
project page) or the Inbox; from Today, a task without a date is due today. A snackbar
says where the task went, with **Show** to open it. A `#name` that matches no project is
reported in the dialog, with a button to create that project.

Typing `@` proposes the existing labels under the field, those that start with what is typed
first (`src/tasks/LabelSuggestions.tsx`). The arrows choose, **Enter**, **Tab** or a click
completes, **Escape** closes the list and keeps the text, for a new label. The **Add task**
fields of sections and boards, the new task of the calendar and the title of a task do the same.

Under the field, the sentence is repeated with what was recognised highlighted (SAI-02,
`src/tasks/Highlighted.tsx`); a click on a highlight keeps that piece in the title (sent
as `ignored` spans), another click restores it. **Recognise dates** off keeps every date
in the title (`parse_dates: false`). Pasting several lines (SAI-04) asks to create one task
per line with `POST /api/v1/quick-add/many`: bullets and checkboxes are dropped, and an
indented line becomes a sub-task (`src/tasks/pasteLines.ts`); **Paste as one task**
keeps a single sentence.

### Pages shared with Praxito

`/add?title=&text=&url=` (SAI-08) opens quick add with a link to the shared page, under its title;
nothing is added until it is confirmed. The address is then replaced by the Inbox, so that a
reload does not open it again. Without a title, the API reads the one of the page, as for a pasted
link. A shared text without an address is taken as a quick add sentence. Two things lead there:

- **Android**: the installed app is in the Share menu (`share_target` in `manifest.json`). Chrome
  may need the app to be installed again after an update. Android puts the address in `text`:
  `src/tasks/share.ts` looks for it everywhere. Safari has no such thing on iPhone.
- **Computers**: a bookmarklet, to drag from **Settings › Add from a web page**.

A shared text is cut to the length of a title (1,000 characters). Signed out, the page is kept through
the sign-in, unless its address goes over 2,000 characters. What is shared is in the address, so in the access log of the web server: keep it
private.

### Title of an existing task

What is added to the title in the task panel is read in the same way (`src/tasks/TitleField.tsx`,
`titleWords.ts`): "Buy milk" changed to "Buy milk tomorrow p1 @shop" takes that date, priority
and label, and the title stays "Buy milk". It is highlighted under the field while typing; a
click keeps a piece in the title. Words that were already in the title are never read again.
Leaving the field or closing the panel saves, and **Undo** puts everything back.

## Markdown

Titles accept a safe subset of Markdown (SAI-05, `src/tasks/Markdown.tsx`): `**bold**`,
`*italic*`, `` `code` ``, `[link](https://…)` and bare URLs. Nothing is injected as HTML. In the
lists, links show as underlined text (the row itself opens the task), and the first line of
the description shows without the signs of its title or list.

### Titles of pasted links

An address pasted alone (SAI-06) in quick add, in a title or in the text editor becomes a link
with the title of its page (`src/tasks/linkTitles.ts`). Enter right after the paste waits for the
title. The address stays as it is when the page does not answer within a few seconds, needs an
account or is not a web page. Quick add reads no date, priority, project or label inside a link or
an address. Where Markdown cannot show (calendar, notifications, feeds), only the text of the link is
left. The API reads the page: see [api.md](api.md#titles-of-links).

### Editor of the descriptions and comments

Descriptions and comments are written in a small WYSIWYG editor (`src/markdown/`) and kept in
Markdown, which Claude, the API and the feeds read and write.

- Its bar has bold, italic, code, link, heading (1 to 3), bulleted list, numbered list and
  checklist. Markdown typed or pasted takes its shape too (`- `, `## `, `**bold**`, `[ ] `).
  Signs with a space inside stay as typed: `2 * 3 * 4`.
- A description is saved when it loses the focus, and a ticked box at once, both with Undo.
  Ticking does not focus the text, so that a phone keeps its keyboard closed. A
  ticked box changes the text only: it is not a sub-task. A text that is only read is never
  saved again.
- A click on a link opens it; the link button changes or removes it. Only `http`, `https` and
  `mailto` links are links.
- A text whose titles, lists and quotes were all emptied is saved empty, without their signs.
- `doc.ts` converts Markdown to the documents of the editor and back. Line breaks count. What the
  editor has no button for is kept: quotes, code blocks, rules and struck text with their shape;
  tables, images and HTML as the text they are. Characters are escaped only when they would
  read as something else, so `snake_case` stays `snake_case`.
- `MarkdownView` shows a text to read, as React elements. The editor (Tiptap 3, MIT) is a file
  of its own that loads with the first description opened; meanwhile the text can be read.

## Sub-tasks in date lists

Lists in date or query order (Today, Upcoming, overdue, filters, search) put a sub-task
under its parent, indented, when both are shown; the order of the rest is kept. A
sub-task shown without its parent names it (↳ parent title, from `parent_content`).
Today and Upcoming also list, under each task, its open sub-tasks without a date (at
any depth); dated sub-tasks show on their own day.

## Task details

Clicking a task (or Enter on it) opens a side panel (VUE-08), full screen on phones. The
open task is in the URL (`?task=<id>`), so a reload or a shared link reopens it. Every
field saves on its own with `PATCH /api/v1/tasks/{id}`: title and description when they
lose focus, the others on change; a date or a time typed on a keyboard is saved when its field
or the panel is left (`src/tasks/PickerField.tsx`). **Repeat** offers common choices around the task's date
and takes words in English or French, short ones included: "3 days", "2 semaines", "lundi",
"1er du mois" (`src/tasks/repeat.ts` completes them, `POST /api/v1/quick-add/parse` reads them); a task without a date takes the first occurrence.
Clearing the date also clears the time and the recurrence.

**Complete**, at the top of the panel, waits for the field being edited to be saved, completes the
task (a recurring one moves to its next date) and closes the panel, with Undo. On a completed task
the button is **Reopen**.

Date and time use the browser's native pickers, so their display follows the browser's
locale (24-hour with a European locale).

**Reminders** (PLA-06) lists a task's reminders with the moment each goes off, and
whether it is past or skipped this time. The buttons of a row postpone it (10 minutes,
1 hour, that evening, the next morning, or a chosen moment), change it or remove it. Common
choices are added in a click: before the task's time when it has one, else this evening
or tomorrow morning. **Other…** takes any duration before the task (minutes, hours, days) or a
date and a time, read in the user's zone, and says when the reminder will go off before it is
saved. Code: `src/reminders/` (`moments.ts` computes the moments as the server does).

## Installable app (PWA)

`web/public/` holds `manifest.json` (standalone, opens on Today), the icons (`icon.svg`,
192 and 512 px PNG, a maskable 512 px, `apple-touch-icon.png`) and `sw.js`, a service
worker that keeps the files of the app (see *Without the network*): it makes the app installable, shows Web Push notifications
and opens the task when one is tapped.
It is registered in production builds only. `index.html` paints a startup screen
before the app's code runs, so the phone's splash screen goes away at once. It shows
the steps (page received, app code, session, tasks) with a progress bar and the time
spent; the app moves it on with `bootStep()` (`src/app/boot.ts`) and removes it once
the first view's data has arrived. After 10 seconds, or on a script error, it shows the
error and a Reload button. The API serves the hashed files
under `/assets/` with a one-year immutable cache, so later launches load no code from
the network (the build splits the code into a few files: React, MUI, MUI icons, other
libraries and the app, plus the calendar and the text editor, loaded when first needed); `index.html`, `sw.js` and the manifest are revalidated each time. On Android, Chrome offers *Install app*; on
iPhone, Safari's *Share > Add to Home Screen*. It opens
without the network, once it was opened with it.

## Sign-in

Without a session, `/api/v1/me` answers 401 and the app shows the sign-in screen, which
links to `/auth/login?next=<current path>`. `POST /auth/logout` signs out.

## Tests

- Unit (Vitest, jsdom): `npm test`. `src/test/fakeApi.ts` stubs `fetch` with routes such
  as `"GET /api/v1/me"`.
- End-to-end (Playwright, desktop and Pixel 7): `npm run e2e` against the API serving the
  build. Tests sign in with `POST /auth/test-login`, which exists only in `local` and `test`.

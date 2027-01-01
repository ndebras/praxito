# Offline

Praxito opens, reads and changes tasks without the network (V1.7). Three parts make it work:

| Part | Where |
| --- | --- |
| A copy of the open tasks on the device, kept up to date, and the views computed from it | [web.md](web.md#copy-on-the-device) |
| `GET /api/v1/sync`: what changed since the last time | [api.md](api.md#incremental-sync) |
| `POST /api/v1/offline/changes`: the changes made offline, once the network is back | below |

## On the device

Everything on tasks and their comments works offline: change, complete, move, delete, comment, on one
task or a selection. Projects, settings, reminders and files need the network: a comment then shows the
names of its files.

- `transport.ts` gives the write requests to `writes.ts`, which turns each into a change (`changes.ts`:
  its shape and its effect on the lists). `queue.ts` keeps the changes in IndexedDB, in order, shared by
  the tabs. A request that got no answer is kept the same way. What creates something (quick add, comment)
  carries its id in `X-Praxito-Id` from the first try, so that it is not there twice.
- The screen shows the last answer of the server with the waiting changes applied over it. Such a task
  says **Not sent yet**, and the offline banner counts the changes to send.
- A project switched to a board or a table stays so until the network is back: the server keeps that choice.
- **Undo**, or putting a value back, removes a change that has not been sent. A move is undone by
  another one.
- A recurring task completed offline leaves the lists: its next date comes from the server.
- Words typed in a title ("tomorrow p1") or in **Repeat** are kept as typed (`X-Praxito-Typed` header,
  which the server ignores) and read when they are sent, as on the day they were written.
- A sentence of quick add waits in **Waiting** (`WaitingPage.tsx`, in the sidebar while it is not
  empty) with its day, project and section. It can be corrected or deleted there. Once sent, it is read
  as on the day it was written (`quick_add` change); if it is refused, it stays there with the reason.
- `sendChanges.ts` sends the changes, one tab at a time, before the next synchronisation. Until all are
  received, the device goes on answering. An ended session keeps them until the same
  user signs in again; the sign-in page says how many there are.
- What the user does not expect (a task brought back, a value that lost, a refusal) shows above the
  page until it is closed.

## Receiving changes

`src/praxis/domain/offline.py` applies the changes of a device one by one, in order. The body holds
`device` (an id the browser keeps), `sent_at` (now, by the clock of the device) and up to 200
`changes`, each with a unique `id`, its `kind` and `at`, the moment it was made (`OfflineChangeIn` in
`src/praxis/api/offline.py` lists the fields).

- **Never twice.** Each change received is kept in `offline_changes` with its outcome, for 180 days.
  Sent again, it gets the same answer and does nothing.
- **Never stuck.** A change that is refused, or cannot be read, does not stop the others. Each answer
  has a `status` (`applied`, `ignored`, `refused`) and `notes` on what the user does not expect.
- **The right time.** The difference between `sent_at` and the clock of the server corrects a device whose
  clock is wrong. A change is logged at the time it was made (`activity_events.occurred_at`), so a task
  completed offline yesterday counts for yesterday; `recorded_at`, when it was received, is what
  `/sync` reads, so that other devices hear of it.
- Tasks and comments created offline keep the id the device gave them (a ULID). The short reference
  (`T-42`) comes from the server.

## Conflicts

The last change wins, field by field. What was changed elsewhere, and when, is read in the activity log.

- Date, time and recurrence are one field; so are project, section and parent; so is open or completed.
  The change carries the whole task (`task`), to fill in the rest of the group.
- Labels are added and removed one by one.
- The manual order is sent as "after this task" (`after_id`), not as a number.
- A value that lost is in `discarded`, for the app to show it.

| Offline | Elsewhere | Result |
| --- | --- | --- |
| Changed or commented | Deleted | Restored (`restored`), even if the deletion came last |
| Changed or commented | Its project deleted | Created again in the Inbox (`recreated`, `inbox`) |
| Changed or commented | Its section deleted | Back in its project, without section (`no_section`) |
| Deleted | Changed later | Kept (`kept`) |
| Completed | Deleted | Stays deleted |
| Changed | Completed | Completed, with the change |
| One date of a recurring task completed | The same date completed | Counted once (`occurrence`) |

`api/tests/test_offline_changes.py` has a test for each rule.

`web/e2e/offline.spec.ts` and `web/e2e/offline-scenarios.spec.ts` play them in a browser, with the other
promises of this page: the browser closed for good, fingers, a night offline, an answer that gets lost. The
name of each scenario gives the codes of the acceptance tests it covers.

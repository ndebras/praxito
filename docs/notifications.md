# Reminders and notifications

Reminders (PLA-06) send a notification on every device the user turned on (Web Push,
NOT-01) and, as chosen in Settings, an email (NOT-02).

## Reminders

A task has at most 10 reminders (`reminders` table, migration 0010), of one kind each:

- **Before the task**: `minutes_before` its date and time (0 to 7 days). The task needs a
  time; a floating time is read in the user's zone. A reminder before a recurring task
  goes off again at each occurrence (`sent_for` keeps the moment it last went off for).
- **At a moment**: `remind_at`, an instant (UTC in the database).

Rules are in `praxis.domain.reminders`. A reminder whose moment passed more than one hour
ago while the server was stopped is skipped, not sent late. None goes off during a vacation
([web.md](web.md#vacation)), nor once it is over. Reminders of completed or deleted tasks never
go off; deleting a task for good deletes its reminders.

Where they are set: in a sentence or the title of a task (`!30min`, see
[quickadd.md](quickadd.md)), the task panel in the web app ([web.md](web.md)),
`POST /api/v1/tasks/{id}/reminders`, and the MCP tool `add_reminder` (a phrase such as
"tomorrow 9:00", or minutes before).

## Postponing

A reminder is put off from:

- **the notification**: the buttons "In 10 min" and "In 1 hour". Browsers that show no
  buttons (iPhone and iPad) open the task, where the next way is at hand;
- **the task panel**: the clock button of each reminder;
- **Claude**: the MCP tool `postpone_reminder`, by default for the last reminder that went
  off in the past day, else the next one.

The task keeps its date. A reminder at a moment moves. One before the task's time, or the
automatic one, keeps its rule: a reminder at the new moment is added, and the original is
skipped for this occurrence only (`sent_for` or `auto_sent_for` is set to its moment). When
it is the notification just received that is put off (`minutes` in the API), nothing is
skipped: a recurring task may have moved to its next date since.

On a recurring task, a reminder put off belongs to the current occurrence
(`reminders.occurrence`, migration 0020): completing it silences and hides the reminder, Undo
brings it back, and moving the occurrence to another date by hand keeps it. Templates leave it out.

## Automatic reminder

Every open task with a time has a reminder 30 minutes before it, without anything to set.
**Settings › Automatic reminder** changes the delay or turns it off
(`user_settings.auto_reminder_minutes`, null for none), at once for every task. In the
task panel it shows as "30 min before (automatic)"; removing it there turns it off for that
task only (`tasks.auto_reminder`).

It is computed, not stored as a reminder: `tasks.auto_sent_for` keeps the moment it last
went off for. It does not go off when the user chose a reminder for the same moment, nor
when the task was created or changed after that moment (a task added at 14:50 for 15:00).

## The worker

`praxis.worker` runs a thread inside the API process (no extra systemd unit). It:

1. sends the reminders that are due (Web Push to every subscription, then email if chosen),
   every `PRAXIS_WORKER_INTERVAL_SECONDS` (30 by default);
2. empties the trash, at the start and then every 6 hours: tasks deleted more than 30 days
   ago (logged as `purged`, origin `system`), comments deleted as long ago, and attached
   files left on no comment for a day.

It starts with the application, unless `PRAXIS_ENVIRONMENT=test` or
`PRAXIS_WORKER_ENABLED=false`, and stops with it. With a single Uvicorn process (the
current deployment), each reminder goes out once.

## Web Push (NOT-01)

Keys are generated once per environment:

```sh
cd api && uv run praxito-vapid
```

It prints `PRAXIS_VAPID_PUBLIC_KEY` and `PRAXIS_VAPID_PRIVATE_KEY`; put both in
`deploy/secrets.<env>.env` with `sops`. Changing them later makes every device subscribe
again. `PRAXIS_VAPID_SUBJECT` (a `mailto:` address or an `https:` URL, `PRAXIS_BASE_URL` by
default) is sent to push services. Without the
keys, push is off and Settings says so.

In the web app, **Settings › Notifications › Turn on for this device** asks for the
permission, subscribes with the public key (`GET /api/v1/push/config`) and registers the
subscription (`POST /api/v1/push/subscriptions`). **Send a test** calls
`POST /api/v1/push/test`. The service worker (`web/public/sw.js`) shows the notification,
opens the task when it is tapped, and postpones the reminder from its buttons, with the
session of the browser; if that fails, it says so in a new notification.

- **Android**: Chrome, in the browser or the installed app.
- **iPhone and iPad** (iOS 16.4 or later): only from the app added to the Home Screen
  (Safari › Share › Add to Home Screen), then turned on from there.

A subscription the push service reports as gone (404 or 410) is deleted; other failures
are kept in `push_subscriptions.last_error`.

## Email (NOT-02)

Set in the environment's configuration file (not secrets): `PRAXIS_SMTP_HOST`,
`PRAXIS_SMTP_PORT` (587, STARTTLS; the server's certificate must be valid for that host), `PRAXIS_SMTP_USER`, `PRAXIS_SMTP_FROM` and
`PRAXIS_NOTIFY_EMAIL` (the recipient). The password, `PRAXIS_SMTP_PASSWORD`, goes in SOPS.
Email is off until host, user, password and recipient are set.

**Settings › Reminders by email** (`user_settings.reminder_email`) says when they go:

| Choice | An email goes |
| --- | --- |
| Never (`never`) | Never |
| Only when no notification could be sent (`fallback`, the default) | When no device accepted the notification, or none is turned on |
| Always (`always`) | With every reminder |

**Send a test** always tries both.

## Routes

| Route | Purpose |
| --- | --- |
| `GET/POST /api/v1/tasks/{id}/reminders` | A task's reminders; body `{minutes_before}` or `{remind_at}` |
| `PATCH /api/v1/reminders/{id}` | Change a reminder; same body |
| `POST /api/v1/tasks/{id}/reminders/postpone` | Put one off: `{until}`, or `{minutes}` from now for one that has just gone off; `reminder_id`, null for the automatic one |
| `DELETE /api/v1/reminders/{id}` | Delete a reminder |
| `PATCH /api/v1/settings/reminders` | `{auto_reminder_minutes, reminder_email}`; a field left out is not changed. Read them in `GET /api/v1/me` |
| `GET /api/v1/push/config` | VAPID public key (null: push off) and whether email is on |
| `POST /api/v1/push/subscriptions` | Register this device (`endpoint`, `keys.p256dh`, `keys.auth`) |
| `POST /api/v1/push/unsubscribe` | Forget this device |
| `POST /api/v1/push/test` | Test notification to every device and by email |

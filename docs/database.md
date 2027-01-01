# Database

SQLite in WAL mode, through SQLAlchemy 2 and Alembic. Code lives in `api/src/praxis/db.py`
(engine, session, column types) and `api/src/praxis/models.py` (tables).

## Conventions

- **Ids** are ULIDs stored as 26-character strings (`praxis.db.new_id`). They sort by
  creation time and are exposed as-is by the API and the MCP server.
- **Timestamps** use `UTCDateTime`: aware datetimes in, UTC stored, aware UTC out. A naive
  datetime raises an error.
- **Ownership**: every user-owned table has `owner_id` (cascade delete from `users`), so
  that multi-user support needs no data migration.
- **Priorities**: `1` is P1 (most urgent) … `4` is P4, the default ("no priority").
- **Task dates**: `due_date` plus an optional `due_time`. With a time, `due_timezone` set
  means a fixed time in that zone; `due_timezone` null means a floating time.
- **Recurrence** is kept on the task: the typed text (`recurrence_text`), the RRULE
  (`recurrence_rule`, canonical form), the series anchor (`recurrence_start`, the due date
  when the rule was set), the mode (`recurrence_from_completion`) and the end
  (`recurrence_until`). `due_date` is the current occurrence. See `docs/recurrence.md`.
- **Deletion** of tasks is soft (`deleted_at`), for the 30-day trash.
- **Portability**: nothing may depend on SQLite outside the connection pragmas and
  the full-text search module (`praxis.search`). Partial indexes declare both `sqlite_where` and
  `postgresql_where`.
- Constraint names follow `praxis.db.NAMING_CONVENTION`, so batch migrations can drop them.

## Migrations

Every schema change comes with an Alembic migration in `api/migrations/versions/`, named
`NNNN_<topic>.py` with revision id `NNNN`.

```sh
cd api
PRAXIS_DATABASE_URL=sqlite:////tmp/gen.db uv run alembic upgrade head
PRAXIS_DATABASE_URL=sqlite:////tmp/gen.db uv run alembic revision --autogenerate --rev-id NNNN -m "..."
```

Review the generated file: use plain SQLAlchemy types (`sa.DateTime`, not `UTCDateTime`) so
that old migrations never import application code. The test suite checks that the
migrations match the models and that they downgrade cleanly; `praxito-deploy` applies them
on the VPS after backing up the database, and rolls back on failure.

`tasks.number` is the number of the short reference (`T-42`), unique for a user. It comes
from `users.last_task_number`, which only grows, so that a deleted task's number is not
given again.

`offline_changes` keeps the changes received from devices that were offline, with their outcome, so
that none is applied twice; the worker deletes them after 180 days. See [offline.md](offline.md).

Files attached to comments are not in the database: `attachments` holds their name, type and
size, and their content is in the `attachments` folder next to the database file, under
the attachment's id. A file never changes once written. The worker deletes, every 6 hours,
the attachments left on no comment for a day and the files that no row names any more.

The full-text indexes of tasks and comments (`tasks_fts`, `comments_fts`, FTS5) are not
models: Alembic's comparisons leave them out, and `migrations/env.py` repairs their triggers after every migration (see
`docs/filters.md`).

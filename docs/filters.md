# Filters and search

Filters (FIL-01 to FIL-03) select tasks with a small query language; saved filters
(FIL-02) keep a query under a name; search (FIL-04) finds tasks by their words. Code:
`api/src/praxis/filters/` (parser, then meaning of the terms), `api/src/praxis/search.py`
(full-text index), `api/src/praxis/domain/filters.py` (saved filters).

## Query language

A query combines terms with `&` (and), `|` (or), `!` (not) and parentheses; `&` binds
tighter than `|`. Commas separate independent filters, shown as separate lists:

    (today | overdue) & #Work & !@waiting, p1

| Term | Tasks |
| --- | --- |
| `today` / `tod`, `tomorrow` / `tom`, `yesterday` | Due that day, in the user's zone |
| `overdue` / `od` | Due before today, or earlier today at a time already past |
| `7 days`, `next 7 days` | Due from today to today + 6 |
| `-3 days` | Due in the 3 days before today |
| `no date`, `has date`, `no time`, `has time`, `recurring` | Date fields |
| `date: <date>`, `date before: <date>`, `date after: <date>` (`due` works too) | Due date compared with a date phrase |
| `deadline: …`, `deadline before: …`, `deadline after: …`, `no deadline`, `has deadline` | Deadline (PLA-03) |
| `no duration`, `has duration` | Duration |
| `p1` … `p4`, `no priority` (= p4) | Priority |
| `#Project`, `##Project` | Project; `##` adds its sub-projects |
| `/Section` | Section, in any project |
| `@label`, `no labels`, `has labels` | Labels |
| `subtask` | Sub-tasks |
| `created: …`, `created before: …`, `created after: …` | Creation day |
| `completed`, `completed: …`, `completed before: …`, `completed after: …` | Completed tasks |
| `search: <words>` | Title and description, or one comment, hold every word (full-text index) |
| `all` | Every task |

Names compare without case, and `*` is a wildcard (`#Client*`, `@home*`). A name that
matches nothing, without a wildcard, is an error, so that a typo does not quietly give
an empty list. Renaming a label updates the saved filters that name it (wildcards are
left as they are). Dates are read by the quick add parser (`tomorrow`, `next monday`,
`3/1`, `15 janvier`); for `created` and `completed`, a date without a year that falls
after today means last year's.

Only open tasks are candidates, unless a term starts with `completed`. Deleted tasks
and tasks of archived projects never are. Results are smart-sorted (VUE-05), at most
500 per list.

Filters run in Python over the user's tasks, not in SQL: dates must be read in the
user's zone (a fixed time can fall on another day there), and a personal task list stays
small. `search:` asks the full-text index once per query.

## Errors (FIL-03)

Every error names its cause and position: the message ends with `(at character N)`,
1-based, and the REST answer (422) adds `position` (0-based) and `length`, which the web
app underlines. An unknown term suggests `search: <term>` and lists the terms.

## Full-text search (FIL-04)

Comments have an index of their own, `comments_fts`, built the same way (migration 0011).
A search lists the tasks whose title or description matches, then those with a comment
that holds every word.

`tasks_fts` is an SQLite FTS5 table over the tasks' title and description, with the
`unicode61 remove_diacritics 2` tokenizer: case and accents are ignored. Triggers keep it
in sync. Every word of a search must match, as a prefix (`pay bil` finds "Pay the
bills"); open tasks come first, then by relevance (bm25, the title weighing double).

Migration 0007 creates the table. A later batch migration that rebuilds `tasks` drops its
triggers, so `migrations/env.py` calls `praxis.search.repair()` after every migration: it
puts the triggers back and rebuilds the index. Alembic's comparisons leave the FTS tables
out (`search.include_object`).

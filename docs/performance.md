# Performance

`api/scripts/benchmark.py` fills a throw-away SQLite database (in a temporary folder,
never a real one) and times the main REST routes and MCP tools, as median of 5 runs
after a warm-up:

```sh
cd api && uv run python scripts/benchmark.py --tasks 5000
```

The data set: 20 projects, 60 sections, 10 labels and N tasks (half with a date from 20
days ago to 40 days ahead, 30 % with a label, 15 % sub-tasks, 20 % completed). MCP
tools are timed twice: called directly, and over HTTP as claude.ai calls them (OAuth
token check, JSON-RPC, journal). Times vary by about 20 % from run to run.

## Results, 5,000 tasks (21/12/2026, cloud container, before → after V1.1 J7)

| Case | Before (ms) | After (ms) |
| --- | ---: | ---: |
| GET /views/today | 45 | 47 |
| GET /views/upcoming (14 days) | 271 | 79 |
| GET /views/inbox | 50 | 53 |
| GET /projects/{id}/tasks | 18 | 17 |
| GET /views/filter `today \| overdue` | 260 | 92 |
| GET /views/filter `##Project 1 & p1, @l3` | 261 | 74 |
| GET /views/filter `all` (500 tasks returned) | 267 | 94 |
| GET /search?q=pay | 17 | 18 |
| GET /activity (100 events) | 42 | 34 |
| GET /views/completed (7 days) | 77 | 70 |
| GET /sync (full) | 388 | 487 |
| GET /export?format=csv | 336 | 370 |
| POST /tasks | 10 | 10 |
| POST /quick-add | 12 | 12 |
| MCP get_overview | 61 | 35 |
| MCP find_tasks due=upcoming | 272 | 15 |
| MCP run_filter `overdue & p1` | 270 | 64 |
| MCP over HTTP: tools/list | – | 7 |
| MCP over HTTP: get_overview | 84 | 45 |
| MCP over HTTP: find_tasks due=upcoming | – | 28 |
| MCP over HTTP: run_filter `overdue & p1` | – | 62 |
| MCP over HTTP: add_tasks, 1 task | – | 15 |
| MCP over HTTP: add_tasks, 50 tasks | 231 | 124 |

## What was slow, and what changed

- **Date ranges** (Upcoming, `find_tasks` with `due`): every open task was loaded, then
  filtered in Python to read dates in the user's zone. Now SQL keeps only the tasks due
  within the range plus one day on each side (a fixed time can fall on another day in the
  user's zone), and Python does the exact check.
- **Filters**: building ~4,000 ORM objects with their labels took most of the time.
  Filters now run on light rows (only the columns terms read, labels in one extra
  query); full tasks are loaded only for the matches, at most 500 per list.
- **MCP `get_overview`** loaded every Inbox task to count them: now a `COUNT`.
- **Batches** (`add_tasks` of 50): the user's zone and Inbox were read again for every
  item; they are now read once per session (`session.info`).

## Known limits

- Lists that return many tasks (500 to 900 here) spend most of their time turning tasks
  into JSON; a real list rarely holds that many.
- Full sync and export load every task (5,000 here) in about 0.4 to 0.5 s; both are rare
  (the first sync, a manual export). Incremental sync only loads what changed.

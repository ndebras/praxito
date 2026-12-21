# Praxito

Self-hosted personal task manager (Todoist Pro scope) driven from Claude through an
MCP server. Specification: Nicolas's vault, `01_Projects/Praxito/Cahier des charges - Praxis`.
The app was renamed Praxito (displayed name); technical names still say `praxis`, see
`README.md`. UI text, notifications and docs use Praxito.

## Layout

- `api/`: Python 3.12, FastAPI, SQLAlchemy 2, Alembic. Managed with `uv`.
- `web/`: React + Vite + TypeScript; built files are served by the API (`PRAXIS_WEB_DIR`).
- `deploy/`: release build, SOPS-encrypted secrets, VPS scripts and systemd unit. No Docker
  for now. See `docs/ci-cd.md`.
- `docs/`: one document per subsystem, indexed in `README.md`. Update the matching document
  in the same pull request as the code it describes.

Milestones of V1.0 and their state: `README.md`. Progress is also tracked in Nicolas's vault
(`01_Projects/Praxito/_index.md` and `Plan de développement - Praxis`).

## Conventions

- Code, comments, technical docs and UI text in English.
- European formats: week starts on Monday, 24-hour clock, day/month dates.
- Default time zone: Europe/Brussels.

## Commands

```sh
cd api && uv sync && uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest
cd web && npm ci && npm run lint && npm run typecheck && npm test && npm run build
```

End-to-end tests (Playwright): see the `e2e` job in `.github/workflows/ci.yml`; locally,
`PRAXIS_BASE_URL=http://localhost:5173 npm run e2e` with the API and `npm run dev` running.

## Rules for Claude

- Work only on branches and through pull requests. Never push to `main`, never create
  or push tags: a `vX.Y.Z` tag deploys to production and is reserved to Nicolas.
- Never read, print or decrypt secrets: `.env` files, keys, `deploy/secrets.*.env`
  in clear, `/etc/praxis/`, `~/.ssh/`, `~/.config/sops/`. `.claude/settings.json` enforces this.
- A new runtime secret is added as a name in `deploy/secrets.example.env`; Nicolas sets
  its value with `sops`.
- Do not change `deploy/vps/` scripts without saying so in the PR description: they run
  as root on the VPS and are installed by hand.
- Database changes always come with an Alembic migration, numbered after the current head
  of `main` (several branches run in parallel; a test refuses two migrations with the same
  parent). Rebase on `main` before adding one.
- A REST API change also regenerates `web/src/api/schema.d.ts` (`npm run gen:api`).
- Cloud sessions cannot reach the deployed dev app nor re-run GitHub Actions workflows:
  checks against the deployed app are done by Nicolas.

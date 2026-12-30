# Claude skills

Skills teach Claude how to work with Praxito: which tools to call, in which order, and when to
ask. They are Markdown files that use nothing but the [MCP server](mcp.md), so they work with any
Praxito. Code: `plugins/praxito/skills/`, one folder per skill.

| Skill | What it does | Say, for example |
| --- | --- | --- |
| `plan-my-day` | Compares today's and overdue tasks with your free time, proposes an order and what to move | "Plan my day, I have 3 hours" |
| `weekly-review` | Sums up the week, finds what slipped and the projects without a next action, prepares the next week | "Let's do my weekly review" |
| `triage-inbox` | Proposes a project, a date and a priority for each Inbox task, ten at a time | "Sort my Inbox" |
| `capture-tasks` | Turns an email, notes or a list into tasks, without duplicates | "Make tasks of this email" |
| `plan-project` | Turns a goal into sections, tasks, sub-tasks and dates, or starts from a template | "Help me plan our move in June" |
| `praxito-guide` | The rules that are easy to miss: filters, recurrences, dates and deadlines, traps of the tools | (Claude uses it when needed) |

The tasks you ask for are added at once. Claude shows anything else first, and waits for your
agreement: changes to existing tasks, deletions, and what it suggests itself. The method is simple
(three priorities a day, a next action per project); tell Claude your own rules to change it.

## Install

First connect Claude to your Praxito: see [Connecting claude.ai](mcp.md#connecting-claudeai). In
Claude Code: `claude mcp add --transport http praxito https://tasks.example.com/mcp`, then `/mcp` to
sign in.

**Claude Code** (2.1.275 or later):

```
/plugin install praxito --marketplace ndebras/praxito
```

With an older version, run `/plugin marketplace add ndebras/praxito`, then
`/plugin install praxito@praxito`.

**claude.ai**: download the ZIP of each skill you want from the
[latest release](https://github.com/ndebras/praxito/releases/latest), and upload it in Claude's
settings for skills ([Anthropic's instructions](https://support.claude.com/en/articles/12512180-use-skills)).
Code execution must be on. To update a skill, upload its new ZIP.

The MCP server also has three short [prompts](mcp.md#resources-and-prompts-mcp-04-mcp-05) for the
day, the week and the Inbox. They need no installation, but you start them yourself.

## Change a skill

- `SKILL.md` starts with a `name` (that of its folder) and a `description`, which decides when
  Claude uses the skill: write there what users say.
- Each skill is installed alone on claude.ai: it cannot count on another one being there.
- Keep to Praxito: no other connector, no personal data.
- When a tool changes, update the skills with it. `api/tests/mcp_server/test_mcp_skills.py` checks
  that the tools, fields and filters they name exist, not the quality of the answers: try the skill
  with Claude on a test database.
- The plugin has no version number: Claude Code follows the commits of `main`.

`.claude-plugin/marketplace.json` makes the repository installable in Claude Code.
`release-skills.yml` attaches the ZIP files when a GitHub release is published.

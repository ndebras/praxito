# Command line: `praxito` (API-05)

`cli/praxito.py` is one Python file (3.10 or later, standard library only), for Ubuntu and
WSL. The web build copies it to `/cli/praxito`, so each server gives the version that goes
with its API. **Settings**, **API tokens** shows these commands with the server's address:

```sh
mkdir -p ~/.local/bin
curl -fsSL https://tasks.example.com/cli/praxito -o ~/.local/bin/praxito
chmod +x ~/.local/bin/praxito
praxito login https://tasks.example.com
```

`praxito login` asks for a personal API token (Settings, **API tokens**), checks it, and
keeps it with the address in `~/.config/praxito/cli.json`, readable by the user alone. To
update the command, run the `curl` line again. On Ubuntu, `~/.local/bin` is in the `PATH`
once it exists, from the next sign-in.

| Command | Effect |
| --- | --- |
| `praxito add 'Call Bob tomorrow 15:00 #Work p1'` | Adds a task from a [quick add](quickadd.md) sentence |
| `praxito list`, `praxito list Work` | Open tasks, all or of one project |
| `praxito today` | Overdue tasks, then those of today |
| `praxito done T-42 57` | Completes tasks; a recurring one goes to its next date |
| `praxito filter 'today & p1'`, `praxito filter Hot` | Runs a [filter](filters.md) query, or a saved filter by name |
| `praxito logout` | Forgets the address and the token; revoke the token in Settings |

Quote sentences and queries: the shell reads `#`, `&`, `|` and `!` for itself.

`--json`, after any command that shows tasks, prints them as the API gives them. A command
ends with status 0, 1 on an error (told on the error output) or 2 when it is misspelt.
`praxito done` with several tasks stops at the first error; those before it stay completed.

In scripts, `PRAXITO_URL` and `PRAXITO_TOKEN` replace `praxito login`. The token goes over
https only, except to this computer; redirects are not followed, and a kept token is never
sent to another address. Changes appear in the activity log with origin `cli` and the
token's name.

#!/usr/bin/env python3
"""praxito: Praxito in the terminal (API-05).

One file, Python 3.10 or later, nothing to install besides it. It talks to the REST API
with a personal API token, created in Settings.
"""

import argparse
import contextlib
import getpass
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, NoReturn
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

Json = dict[str, Any]
TIMEOUT = 30  # seconds
LINK = re.compile(r"\[([^\]\n]+)\]\((?:https?://|mailto:)[^)\s]+\)")
COLORS = {"red": "31", "yellow": "33", "blue": "34", "grey": "90", "bold": "1"}
PRIORITY_COLORS = {1: "red", 2: "yellow", 3: "blue"}


class CliError(Exception):
    """Shown on one line, without a traceback; the command ends with status 1."""


# Where the address and the token are kept.


def config_path() -> Path:
    base = os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config"
    return Path(base) / "praxito" / "cli.json"


def read_config() -> Json:
    try:
        found = json.loads(config_path().read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as error:
        raise CliError(f"cannot read {config_path()}: {error}") from None
    return found if isinstance(found, dict) else {}


def write_config(config: Json) -> None:
    path = config_path()
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    # Readable by the user alone from the start: it holds the token.
    new = path.with_suffix(".new")
    new.unlink(missing_ok=True)
    with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
        json.dump(config, file, indent=1)
    new.replace(path)


def clean_url(url: str) -> str:
    """The server's address; http only on this computer, as the token goes with it."""
    url = url.strip().rstrip("/")
    if "://" not in url:
        url = f"https://{url}"
    parts = urllib.parse.urlsplit(url)
    local = parts.hostname in ("localhost", "127.0.0.1", "::1")
    if not parts.hostname or parts.scheme not in ("https", "http"):
        raise CliError(f"not a server address: {url}")
    if parts.scheme == "http" and not local:
        raise CliError("use an https:// address: the token would travel in clear")
    return url


# The API.


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect could take the token to another server."""

    def redirect_request(self, *_args: Any, **_kwargs: Any) -> None:
        return None


class Client:
    def __init__(self, url: str, token: str):
        self.url = clean_url(url)
        self.token = token
        self.opener = urllib.request.build_opener(_NoRedirect)

    def call(self, method: str, path: str, *, body: Json | None = None, **query: str) -> Any:
        url = f"{self.url}/api/v1/{path}"
        if query:
            url += "?" + urllib.parse.urlencode(query)
        request = urllib.request.Request(  # noqa: S310 (clean_url checked the scheme)
            url,
            method=method,
            data=None if body is None else json.dumps(body).encode(),
            headers={
                "Authorization": f"Bearer {self.token}",
                "Content-Type": "application/json",
                "X-Praxito-Client": "cli",
            },
        )
        try:
            with self.opener.open(request, timeout=TIMEOUT) as response:
                answer = response.read()
        except urllib.error.HTTPError as error:
            raise CliError(explain(error.code, error.read())) from None
        except (OSError, urllib.error.URLError) as error:
            reason = getattr(error, "reason", None) or error
            raise CliError(f"cannot reach {self.url}: {reason}") from None
        try:
            return json.loads(answer)
        except ValueError:
            raise CliError(f"{self.url} does not answer as a Praxito server") from None


def explain(status: int, answer: bytes) -> str:
    try:
        data = json.loads(answer)
    except ValueError:
        data = None
    data = data if isinstance(data, dict) else {}
    error = data.get("error")
    if isinstance(error, dict):
        expected = error.get("expected")
        return f"{error.get('message')}" + (f" (expected: {expected})" if expected else "")
    if status == 401:
        return "the token is not accepted, it may be revoked or expired: run praxito login"
    if isinstance(data.get("detail"), str):
        return str(data["detail"])
    return f"the server answered with status {status}"


def connect() -> Client:
    config = read_config()
    url = os.environ.get("PRAXITO_URL") or config.get("url")
    token = os.environ.get("PRAXITO_TOKEN")
    if not token and url == config.get("url"):  # never send it to another server
        token = config.get("token")
    if not url or not token:
        raise CliError("not connected: run praxito login https://your-praxito-address")
    return Client(url, token)


# Showing tasks.


def paint(text: str, color: str | None) -> str:
    if color is None or os.environ.get("NO_COLOR") or not sys.stdout.isatty():
        return text
    return f"\033[{COLORS[color]}m{text}\033[0m"


def clean(text: str) -> str:
    """A title on one line, with the text of its links, without control characters."""
    shown = LINK.sub(r"\1", text)
    return "".join(c if c.isprintable() else " " for c in shown)


def moment(task: Json) -> tuple[date, str] | None:
    """The day of the task, and its day and time as shown; a fixed time is converted to
    the time zone of this computer."""
    if task["due_date"] is None:
        return None
    day = date.fromisoformat(task["due_date"])
    clock = ""
    if task["due_time"] is not None:
        at = datetime.fromisoformat(f"{task['due_date']}T{task['due_time']}")
        if task["due_timezone"]:
            with contextlib.suppress(ZoneInfoNotFoundError):
                at = at.replace(tzinfo=ZoneInfo(task["due_timezone"])).astimezone()
        day, clock = at.date(), f" {at:%H:%M}"
    today = date.today()
    names = {today: "today", today + timedelta(days=1): "tomorrow"}
    form = "%d/%m" if day.year == today.year else "%d/%m/%Y"
    return day, names.get(day, f"{day:{form}}") + clock


def line(task: Json, projects: dict[str, str], depth: int = 0) -> str:
    parts = [
        "  " * depth + paint(f"{task['ref']:<6}", "grey"),
        paint(f"p{task['priority']}", PRIORITY_COLORS.get(task["priority"])),
        clean(task["content"]),
    ]
    due = moment(task)
    if due is not None:
        late = due[0] < date.today() and not task["is_completed"]
        parts.append(paint(f"[{due[1]}]", "red" if late else None))
    if task["recurrence_text"]:
        parts.append(f"({clean(task['recurrence_text'])})")
    if task["project_id"] in projects:
        parts.append(paint(f"#{clean(projects[task['project_id']])}", "grey"))
    parts += [paint(f"@{label}", "grey") for label in task["labels"]]
    return " ".join(parts)


def show(tasks: list[Json], projects: dict[str, str]) -> None:
    """One task per line, sub-tasks under their parent when it is listed too."""
    listed = {task["id"] for task in tasks}
    children: dict[str | None, list[Json]] = {}
    for task in tasks:
        parent = task["parent_id"] if task["parent_id"] in listed else None
        children.setdefault(parent, []).append(task)

    def walk(parent: str | None, depth: int) -> None:
        for task in children.get(parent, []):
            print(line(task, projects, depth))
            walk(task["id"], depth + 1)

    walk(None, 0)
    if not tasks:
        print("No task.")


def print_json(data: Any) -> None:
    print(json.dumps(data, ensure_ascii=False, indent=2))


def project_names(client: Client) -> dict[str, str]:
    return {p["id"]: p["name"] for p in client.call("GET", "projects")}


# The commands.


def login(args: argparse.Namespace) -> None:
    url = clean_url(args.url or read_config().get("url") or input("Address of Praxito: "))
    if sys.stdin.isatty():
        print(f"Create a token in {url}/settings#tokens, then paste it here.")
        token = getpass.getpass("Token (not shown): ")
    else:
        token = sys.stdin.readline()
    token = token.strip()
    if not token.isascii() or not token.isprintable() or not token:
        raise CliError("this is not a token")
    Client(url, token).call("GET", "projects")
    write_config({"url": url, "token": token})
    print(f"Connected to {url}.")


def logout(_args: argparse.Namespace) -> None:
    config_path().unlink(missing_ok=True)
    print("Token removed from this computer. Revoke it in Settings if it is of no more use.")


def add(args: argparse.Namespace) -> None:
    client = connect()
    task = client.call("POST", "quick-add", body={"text": " ".join(args.sentence)})
    if args.json:
        print_json(task)
    else:
        print("Added " + line(task, project_names(client)))


def list_tasks(args: argparse.Namespace) -> None:
    client = connect()
    names = project_names(client)
    if args.project:
        wanted = " ".join(args.project).removeprefix("#").casefold()
        found = [i for i, name in names.items() if name.casefold() == wanted]
        if not found:
            raise CliError(f"no project is named {' '.join(args.project)!r}")
        tasks = client.call("GET", f"projects/{found[0]}/tasks")
        names = {}
    else:
        groups = client.call("GET", "views/filter", query="all")
        tasks = [task for group in groups for task in group["tasks"]]
    if args.json:
        print_json(tasks)
    else:
        show(tasks, names)


def today(args: argparse.Namespace) -> None:
    client = connect()
    view = client.call("GET", "views/today")
    if args.json:
        print_json({key: view[key] for key in ("day", "overdue", "today")})
        return
    names = project_names(client)
    if view["overdue"]:
        print(paint("Overdue", "bold"))
        show(view["overdue"], names)
        print()
    print(paint("Today", "bold"))
    show(view["today"], names)


def done(args: argparse.Namespace) -> None:
    client = connect()
    completed: list[Json] = []
    try:
        for ref in args.task:
            name = f"T-{ref}" if ref.isdigit() else ref
            path = f"tasks/{urllib.parse.quote(name, safe='')}/complete"
            task = client.call("POST", path)
            completed.append(task)
            if not args.json:
                due = moment(task)
                again = "" if task["is_completed"] or due is None else f", next on {due[1]}"
                print(f"Done {task['ref']} {clean(task['content'])}{again}")
    finally:  # those completed before an error are completed
        if args.json:
            print_json(completed)


def run_filter(args: argparse.Namespace) -> None:
    client = connect()
    query = " ".join(args.query)
    saved = [f for f in client.call("GET", "filters") if f["name"].casefold() == query.casefold()]
    groups = client.call("GET", "views/filter", query=saved[0]["query"] if saved else query)
    if args.json:
        print_json(groups)
        return
    names = project_names(client)
    for position, group in enumerate(groups):
        if len(groups) > 1:
            print(("\n" if position else "") + paint(group["query"], "bold"))
        show(group["tasks"], names)


def parser() -> argparse.ArgumentParser:
    main_parser = argparse.ArgumentParser(
        prog="praxito",
        description="Praxito in the terminal.",
        epilog="PRAXITO_URL and PRAXITO_TOKEN take the place of praxito login, in scripts.",
    )
    commands = main_parser.add_subparsers(dest="command", required=True, metavar="command")

    def command(name: str, action: Any, summary: str, **options: Any) -> argparse.ArgumentParser:
        added = commands.add_parser(name, help=summary, description=summary, **options)
        added.set_defaults(action=action)
        if action not in (login, logout):
            added.add_argument("--json", action="store_true", help="answer in JSON")
        return added

    command(
        "add",
        add,
        "Add a task from a quick add sentence",
        epilog="Quote the sentence when it holds # or &: praxito add 'Call Bob tomorrow #Work p1'",
    ).add_argument("sentence", nargs="+")
    command("list", list_tasks, "List the open tasks, all or of one project").add_argument(
        "project", nargs="*", help="name of the project"
    )
    command("today", today, "List the overdue tasks and those of today")
    command("done", done, "Complete tasks").add_argument(
        "task", nargs="+", help="reference of the task, such as T-42 or 42"
    )
    command(
        "filter",
        run_filter,
        "Run a filter query or a saved filter",
        epilog="Quote the query: praxito filter 'today & p1'",
    ).add_argument("query", nargs="+", help="query, or name of a saved filter")
    command("login", login, "Connect to a Praxito server with an API token").add_argument(
        "url", nargs="?", help="address of the server, such as https://tasks.example.com"
    )
    command("logout", logout, "Remove the token from this computer")
    return main_parser


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        args.action(args)
        sys.stdout.flush()
    except CliError as error:
        print(f"praxito: {error}", file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        return 130
    except BrokenPipeError:  # praxito list | head
        os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
    return 0


def entrypoint() -> NoReturn:
    sys.exit(main())


if __name__ == "__main__":
    entrypoint()

from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from praxis import filters, search
from praxis.domain import filters as saved_filters
from praxis.domain import labels, projects, quick_add, sections, tasks, views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.domain.users import ensure_user
from praxis.filters import FilterError, parse
from praxis.filters import compile as compiler
from praxis.filters.parser import And, Not, Or, Term, terms
from praxis.models import Task

# Wednesday 6 January 2027, 10:00 in Brussels.
NOW = datetime(2027, 1, 6, 9, 0, tzinfo=UTC)
TODAY = date(2027, 1, 6)


@pytest.fixture
def actor(session: Session, monkeypatch: pytest.MonkeyPatch) -> Actor:
    monkeypatch.setattr(compiler, "utcnow", lambda: NOW)
    monkeypatch.setattr(views, "utcnow", lambda: NOW)
    user = ensure_user(session, github_id=4242, github_login="octocat")
    return Actor(user_id=user.id, origin="web")


def names(session: Session, actor: Actor, query: str) -> list[list[str]]:
    return [[t.content for t in r.tasks] for r in filters.run(session, actor, query)]


def error(session: Session, actor: Actor, query: str) -> FilterError:
    with pytest.raises(FilterError) as caught:
        filters.run(session, actor, query)
    return caught.value


# --- Parser ---------------------------------------------------------------------


def test_parser_precedence_and_positions() -> None:
    [tree] = parse("today | overdue & !@waiting")
    assert tree == Or(
        Term("today", 0),
        And(Term("overdue", 8), Not(Term("@waiting", 19), 18)),
    )
    first, second = parse("(today | od) & #Work, p1")
    assert isinstance(first, And) and second == Term("p1", 22)
    assert [t.text for t in terms(first)] == ["today", "od", "#Work"]


@pytest.mark.parametrize(
    ("query", "cause", "position"),
    [
        ("", "the query is empty", 0),
        ("   ", "the query is empty", 0),
        ("today &", "the query ends where a term was expected", 7),
        ("(today | p1", "missing ')' for the '(' opened here", 0),
        ("today)", "')' without a matching '('", 5),
        ("& today", "unexpected '&': a term was expected", 0),
        ("today (p1)", "missing '&' or '|' before '('", 6),
        ("today !p1", "missing '&' or '|' before '!'", 6),
        ("today,", "the query ends where a term was expected", 6),
    ],
)
def test_syntax_errors_name_their_position(query: str, cause: str, position: int) -> None:
    with pytest.raises(FilterError) as caught:
        parse(query)
    assert (caught.value.cause, caught.value.position) == (cause, position)
    assert caught.value.message == f"{cause} (at character {position + 1})"
    assert caught.value.field == "query"


# --- Terms ----------------------------------------------------------------------


def test_date_terms(session: Session, actor: Actor) -> None:
    def add(name: str, **fields: Any) -> Task:
        task = tasks.create_task(session, actor, name, **fields)
        task.created_at = NOW - timedelta(days=60)
        return task

    add("Today", due_date=TODAY)
    add("Earlier today", due_date=TODAY, due_time=time(8, 0))
    add("Later today", due_date=TODAY, due_time=time(18, 0))
    add("Tomorrow", due_date=TODAY + timedelta(days=1))
    add("Yesterday", due_date=TODAY - timedelta(days=1))
    add("Next week", due_date=TODAY + timedelta(days=7), deadline_date=date(2027, 1, 20))
    add("Someday", deadline_date=date(2027, 1, 8), duration_minutes=30).created_at = NOW
    # 23:30 in New York on the 5th is 05:30 on the 6th in Brussels.
    add("Abroad", due_date=date(2027, 1, 5), due_time=time(23, 30), due_timezone="America/New_York")
    add("Weekly", **quick_add.parse_due(session, actor, "every monday"))

    assert names(session, actor, "today") == [["Abroad", "Earlier today", "Later today", "Today"]]
    assert names(session, actor, "tod & no time") == [["Today"]]
    assert names(session, actor, "overdue") == [["Yesterday", "Abroad", "Earlier today"]]
    assert names(session, actor, "od") == names(session, actor, "overdue")
    assert names(session, actor, "tomorrow | tom") == [["Tomorrow"]]
    assert names(session, actor, "yesterday") == [["Yesterday"]]
    assert names(session, actor, "no date") == [["Someday"]]
    assert names(session, actor, "has date & has time") == [
        ["Abroad", "Earlier today", "Later today"]
    ]
    assert names(session, actor, "recurring") == [["Weekly"]]
    assert names(session, actor, "2 days & no time") == [["Today", "Tomorrow"]]
    assert names(session, actor, "next 8 days & !today & !recurring") == [["Tomorrow", "Next week"]]
    assert names(session, actor, "-1 days") == [["Yesterday"]]
    assert names(session, actor, "date: tomorrow") == [["Tomorrow"]]
    assert names(session, actor, "due before: today") == [["Yesterday"]]
    assert names(session, actor, "date after: 12/1") == [["Next week"]]
    assert names(session, actor, "has deadline") == [["Next week", "Someday"]]
    assert names(session, actor, "deadline before: 10/1") == [["Someday"]]
    assert names(session, actor, "deadline: 20/1") == [["Next week"]]
    assert names(session, actor, "has duration") == [["Someday"]]
    assert len(names(session, actor, "no deadline & no duration")[0]) == 7
    assert names(session, actor, "created: today & no date") == [["Someday"]]
    assert len(names(session, actor, "created before: today")[0]) == 8
    assert names(session, actor, "created after: 1/12") == [["Someday"]]


def test_organisation_terms(session: Session, actor: Actor) -> None:
    work = projects.create_project(session, actor, "Work")
    client = projects.create_project(session, actor, "Client A", parent_id=work.id)
    old = projects.create_project(session, actor, "Old")
    meetings = sections.create_section(session, actor, client.id, "Meetings")
    tasks.create_task(session, actor, "Report", project_id=work.id, priority=1, labels=["urgent"])
    call = tasks.create_task(session, actor, "Call", section_id=meetings.id, labels=["phone"])
    tasks.create_task(session, actor, "Notes", parent_id=call.id, priority=2)
    tasks.create_task(session, actor, "Groceries", priority=3)
    tasks.create_task(session, actor, "Archived", project_id=old.id)
    projects.archive_project(session, actor, old.id)

    assert names(session, actor, "#Work") == [["Report"]]
    assert names(session, actor, "##work") == [["Report", "Notes", "Call"]]
    assert names(session, actor, "#client*") == [["Notes", "Call"]]
    assert names(session, actor, "#Nothing*") == [[]]
    assert names(session, actor, "/Meetings") == [["Notes", "Call"]]
    assert names(session, actor, "@urgent | @PHONE") == [["Report", "Call"]]
    assert names(session, actor, "@p*") == [["Call"]]
    assert names(session, actor, "no labels & !subtask") == [["Groceries"]]
    assert names(session, actor, "has labels") == [["Report", "Call"]]
    assert names(session, actor, "subtask") == [["Notes"]]
    assert names(session, actor, "p1, p2, p3, no priority & ##Work") == [
        ["Report"],
        ["Notes"],
        ["Groceries"],
        ["Call"],
    ]
    assert names(session, actor, "all & #Old") == [[]]  # archived projects stay out


def test_completed_and_search_terms(session: Session, actor: Actor) -> None:
    done = tasks.create_task(session, actor, "Pay the électricité bill")
    tasks.complete_task(session, actor, done.id).completed_at = NOW
    tasks.create_task(session, actor, "Pay rent", description="Before the 5th")
    tasks.create_task(session, actor, "Call mum")
    gone = tasks.create_task(session, actor, "Pay taxes")
    tasks.delete_task(session, actor, gone.id)

    assert names(session, actor, "search: pay") == [["Pay rent"]]
    assert names(session, actor, "completed") == [["Pay the électricité bill"]]
    assert names(session, actor, "completed & search: electricite") == [
        ["Pay the électricité bill"]
    ]
    assert names(session, actor, "completed after: yesterday") == [["Pay the électricité bill"]]
    assert names(session, actor, "completed before: today") == [[]]
    assert names(session, actor, "completed: today") == [["Pay the électricité bill"]]
    assert names(session, actor, "search: 5th") == [["Pay rent"]]
    found = search.search_tasks(session, actor.user_id, "pay")
    assert [t.content for t in found] == ["Pay rent", "Pay the électricité bill"]
    assert search.search_tasks(session, actor.user_id, "  ?! ") == []
    tasks.update_task(session, actor, done.id, content="Electricity")
    assert [t.content for t in search.search_tasks(session, actor.user_id, "elec")] == [
        "Electricity"
    ]


@pytest.mark.parametrize(
    ("query", "cause", "position"),
    [
        ("today & #Nowhere", "no project named 'Nowhere'", 8),
        ("@missing", "no label named 'missing'", 0),
        ("/Missing", "no section named 'Missing'", 0),
        ("#", "a project name is missing", 0),
        ("0 days", "a number of days other than 0 is needed", 0),
        ("date before:", "a date is missing after ':'", 0),
        ("search:  ", "words to look for are missing after 'search:'", 0),
    ],
)
def test_term_errors(session: Session, actor: Actor, query: str, cause: str, position: int) -> None:
    caught = error(session, actor, query)
    assert (caught.cause, caught.position) == (cause, position)


def test_unknown_terms_and_dates_explain_themselves(session: Session, actor: Actor) -> None:
    caught = error(session, actor, "p1 & groceries")
    assert caught.cause.startswith("unknown term 'groceries'; to look for words in titles")
    assert (caught.position, caught.length) == (5, 9)
    caught = error(session, actor, "date: someday soon")
    assert "not understood as a date: 'someday soon'" in caught.cause
    assert "not understood" in error(session, actor, "date: every monday").cause


# --- Saved filters --------------------------------------------------------------


def test_saved_filters(session: Session, actor: Actor) -> None:
    first = saved_filters.create_filter(session, actor, " Focus ", "today &  p1")
    second = saved_filters.create_filter(session, actor, "Calls", "@phone*", color="red")
    assert (first.name, first.query, first.item_order, second.item_order) == (
        "Focus",
        "today & p1",
        0,
        1,
    )
    assert saved_filters.list_filters(session, actor) == [first, second]
    assert saved_filters.resolve_filter(session, actor, "focus") is first
    assert saved_filters.resolve_filter(session, actor, second.id) is second
    with pytest.raises(NotFoundError):
        saved_filters.resolve_filter(session, actor, "nothing")
    with pytest.raises(FilterError, match="unknown term"):
        saved_filters.update_filter(session, actor, first.id, query="tday")
    with pytest.raises(InvalidError, match="longer than"):
        saved_filters.update_filter(session, actor, first.id, query="p1 | " * 300)
    with pytest.raises(InvalidError, match="unknown filter field"):
        saved_filters.update_filter(session, actor, first.id, shape="round")
    saved_filters.update_filter(session, actor, first.id, query="today", is_favorite=True)
    saved_filters.update_filter(session, actor, first.id, query="today")  # no change
    assert first.is_favorite
    saved_filters.delete_filter(session, actor, second.id)
    with pytest.raises(NotFoundError):
        saved_filters.get_filter(session, actor, second.id)


def test_filter_routes(client: TestClient) -> None:
    client.post("/api/v1/tasks", json={"content": "Buy milk", "priority": 1})
    client.post("/api/v1/tasks", json={"content": "Read a book"})
    created = client.post("/api/v1/filters", json={"name": "Urgent", "query": "p1"})
    assert created.status_code == 201, created.text
    saved = created.json()
    assert client.get("/api/v1/filters").json() == [saved]
    assert client.get(f"/api/v1/filters/{saved['id']}").json() == saved
    patched = client.patch(f"/api/v1/filters/{saved['id']}", json={"name": "Hot"}).json()
    assert patched["name"] == "Hot"

    refused = client.post("/api/v1/filters", json={"name": "Bad", "query": "p1 & (today"})
    assert refused.status_code == 422
    assert refused.json()["error"] | {"message": ""} == {
        "message": "",
        "field": "query",
        "expected": "a filter such as 'today & #Work' or '(p1 | p2) & !@waiting'",
        "position": 5,
        "length": 1,
    }

    groups = client.get("/api/v1/views/filter", params={"query": "p1, search: book"}).json()
    assert [(g["query"], [t["content"] for t in g["tasks"]]) for g in groups] == [
        ("p1", ["Buy milk"]),
        ("search: book", ["Read a book"]),
    ]
    assert client.get("/api/v1/views/filter", params={"query": "nonsense"}).status_code == 422
    found = client.get("/api/v1/search", params={"q": "mil"}).json()
    assert [t["content"] for t in found] == ["Buy milk"]
    assert client.delete(f"/api/v1/filters/{saved['id']}").status_code == 204
    assert client.get("/api/v1/filters").json() == []


def test_completed_view(client: TestClient) -> None:
    created = client.post("/api/v1/tasks", json={"content": "Done today"}).json()
    client.post(f"/api/v1/tasks/{created['id']}/complete")
    client.post("/api/v1/tasks", json={"content": "Still open"})
    found = client.get("/api/v1/views/completed").json()
    assert [t["content"] for t in found] == ["Done today"]
    assert client.get("/api/v1/views/completed", params={"start": "2020-01-01"}).json() == []


def test_renamed_label_is_followed_by_the_saved_filters(session: Session, actor: Actor) -> None:
    phone = labels.create_label(session, actor, "phone")
    labels.create_label(session, actor, "phones")
    used = saved_filters.create_filter(
        session, actor, "Used", "(@Phone | @phones) & !@phone, @phone*, search: @phone"
    )
    broken = saved_filters.create_filter(session, actor, "Broken", "@phone & !@phones")
    broken.query = "@phone & #Gone"  # its project was deleted since
    other = saved_filters.create_filter(session, actor, "Other", "today")

    labels.update_label(session, actor, phone.id, color="red")
    assert used.query.startswith("(@Phone |")
    labels.update_label(session, actor, phone.id, name="calls")
    assert used.query == "(@calls | @phones) & !@calls, @phone*, search: @phone"
    assert broken.query == "@calls & #Gone"
    assert other.query == "today"

    # The filter language cannot name this label: the queries stay readable.
    labels.update_label(session, actor, phone.id, name="a&b")
    assert broken.query == "@calls & #Gone"

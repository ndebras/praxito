"""Unit tests of the quick add parser, beyond the acceptance corpus."""

from datetime import date, time

import pytest

from praxis.quickadd import parse
from praxis.quickadd.dates import find_date, find_time

TODAY = date(2027, 1, 6)  # a Wednesday


def test_tokens_keep_their_position() -> None:
    text = "Call Ann tomorrow at 3pm p1 @phone"
    result = parse(text, today=TODAY)
    assert result.content == "Call Ann"
    kinds = [(token.kind, token.text) for token in result.tokens]
    assert kinds == [
        ("date", "tomorrow"),
        ("time", "at 3pm"),
        ("priority", "p1"),
        ("label", "@phone"),
    ]
    for token in result.tokens:
        assert text[token.start : token.end] == token.text
    assert [token.value for token in result.tokens] == ["2027-01-07", "15:00", "1", "phone"]


def test_ignored_spans_stay_in_the_title() -> None:
    text = "Read Tomorrow Never Dies p2"
    start = text.index("Tomorrow")
    result = parse(text, today=TODAY, ignored=[(start, start + len("Tomorrow"))])
    assert result.content == "Read Tomorrow Never Dies"
    assert result.due_date is None
    assert result.priority == 2


def test_today_in_french_however_it_is_typed() -> None:
    for word in ("aujourd'hui", "aujourd\u2019hui", "ajourd'hui"):
        result = parse(f"Acheter du pain {word}", today=TODAY)
        assert (result.content, result.due_date) == ("Acheter du pain", TODAY)


def test_dates_can_be_switched_off() -> None:
    result = parse(
        "Watch Friday Night Lights every day {monday} p3", today=TODAY, parse_dates=False
    )
    assert result.content == "Watch Friday Night Lights every day {monday}"
    assert result.due_date is None and result.recurrence_rule is None
    assert result.deadline_date is None and result.priority == 3


def test_project_needs_an_existing_name_and_keeps_its_spelling() -> None:
    result = parse("Plan #side project launch", today=TODAY, projects=["Side", "Side Project"])
    assert result.project == "Side Project"
    assert result.content == "Plan launch"
    assert parse("Fix #42 today", today=TODAY, projects=["Work"]).content == "Fix #42"


def test_sections_are_read_when_known() -> None:
    result = parse("File taxes /papiers", today=TODAY, sections=["Papiers"])
    assert result.section == "Papiers"
    assert parse("Read and/or write", today=TODAY, sections=["or"]).section is None


def test_labels_are_not_repeated_and_lose_a_final_dot() -> None:
    result = parse("Call @home and @home again @phone.", today=TODAY)
    assert result.labels == ["home", "phone"]


def test_only_the_first_priority_counts() -> None:
    result = parse("Mix p1 and p2", today=TODAY)
    assert result.priority == 1
    assert result.content == "Mix and p2"


def test_a_deadline_must_be_a_date() -> None:
    result = parse("Sort {old stuff} {friday}", today=TODAY)
    assert result.deadline_date == date(2027, 1, 8)
    assert result.content == "Sort {old stuff}"


def test_recurrence_with_start_and_end() -> None:
    result = parse("Water plants every 2 days starting Jan 10 until Jan 31", today=TODAY)
    assert result.recurrence_rule == "FREQ=DAILY;INTERVAL=2"
    assert result.recurrence_text == "every 2 days starting Jan 10 until Jan 31"
    assert result.due_date == date(2027, 1, 10)
    assert result.recurrence_until == date(2027, 1, 31)
    assert result.content == "Water plants"


def test_recurrence_ending_before_it_starts_has_no_date() -> None:
    result = parse("Ski every saturday from Jan 20 until Jan 10", today=TODAY)
    assert result.recurrence_rule == "FREQ=WEEKLY;BYDAY=SA"
    assert result.due_date is None


def test_recurrence_keyword_without_a_date_is_left_alone() -> None:
    result = parse("Swim every monday from the pool", today=TODAY)
    assert result.recurrence_rule == "FREQ=WEEKLY;BYDAY=MO"
    assert result.content == "Swim from the pool"


def test_invalid_recurrences_are_ignored() -> None:
    assert parse("Pay every 32nd", today=TODAY).recurrence_rule is None
    assert parse("Party every 31 february", today=TODAY).recurrence_rule is None


def test_more_recurrences() -> None:
    cases = {
        "every 2 years": "FREQ=YEARLY;INTERVAL=2",
        "every year on the 3rd of March": "FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3",
        "every 1st and 15th": "FREQ=MONTHLY;BYMONTHDAY=1,15",
        "tous les 2 ans": "FREQ=YEARLY;INTERVAL=2",
        "toutes les semaines": "FREQ=WEEKLY",
        "chaque 25 décembre": "FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25",
        "tous les 1er et 15 du mois": "FREQ=MONTHLY;BYMONTHDAY=1,15",
        "every one day": "FREQ=DAILY",
    }
    for text, rule in cases.items():
        assert parse(f"Task {text}", today=TODAY).recurrence_rule == rule, text


def test_numeric_and_named_dates() -> None:
    cases = {
        "31/02": None,
        "13/13": None,
        "5/3/28": date(2028, 3, 5),
        "5/3/2029": date(2029, 3, 5),
        "2027-02-30": None,
        "3 janvier 2030": date(2030, 1, 3),
        "Feb 29": None,
        "in two weeks": date(2027, 1, 20),
        "dans 1 an": date(2028, 1, 6),
        "in 1 month": date(2027, 2, 6),
        "next fri": date(2027, 1, 15),
        "this sat": date(2027, 1, 9),
    }
    for text, expected in cases.items():
        found = find_date(text, TODAY)
        assert (found[1] if found else None) == expected, text


def test_weekend_on_a_sunday_is_today() -> None:
    sunday = date(2027, 1, 10)
    assert parse("Rest this weekend", today=sunday).due_date == sunday


def test_end_of_month_rolls_into_short_months() -> None:
    assert parse("Close books in 1 month", today=date(2027, 1, 31)).due_date == date(2027, 2, 28)


def test_times() -> None:
    cases = {
        "at 13pm": None,
        "à 25h": None,
        "at 12am": time(0, 0),
        "12:30 p.m.": time(12, 30),
        "à 9": time(9, 0),
        "midi": time(12, 0),
        "18h45": time(18, 45),
    }
    for text, expected in cases.items():
        found = find_time(text)
        assert (found[1] if found else None) == expected, text


def test_zero_duration_is_ignored() -> None:
    result = parse("Pause for 0 min", today=TODAY)
    assert result.duration_minutes is None


def test_time_alone_means_today() -> None:
    result = parse("Call at 5pm", today=TODAY)
    assert result.due_date == TODAY and result.due_time == time(17, 0)


def test_french_series_start_with_des() -> None:
    result = parse("Vitamines tous les jours dès lundi", today=TODAY)
    assert result.content == "Vitamines"
    assert result.due_date == date(2027, 1, 11)


def test_nothing_is_read_inside_a_link() -> None:
    text = "Read [10 things : to do tomorrow p1 @home #1](https://a.be/2027-01-20/x) friday p2 @web"
    result = parse(text, today=TODAY)
    assert (
        result.content == "Read [10 things : to do tomorrow p1 @home #1](https://a.be/2027-01-20/x)"
    )
    assert (result.priority, result.labels) == (2, ["web"])
    assert result.due_date is not None and result.due_date.isoweekday() == 5
    assert [text[t.start : t.end] for t in result.tokens] == [t.text for t in result.tokens]

    result = parse("https://a.be/monday/@x/p1 tomorrow https://b.be", today=TODAY)
    assert result.content == "https://a.be/monday/@x/p1 https://b.be"
    assert result.priority is None and not result.labels


@pytest.mark.parametrize(
    ("typed", "minutes"),
    [
        ("!30min", 30),
        ("!30 min before", 30),
        ("!5m", 5),
        ("!0min", 0),
        ("!1h", 60),
        ("!1h30", 90),
        ("!2 heures avant", 120),
        ("!1 day", 1440),
        ("!7j", 10080),
    ],
)
def test_reminders_before_the_time(typed: str, minutes: int) -> None:
    result = parse(f"Call Ann {typed} tomorrow 15:00 p2", today=TODAY)
    assert (result.content, result.reminders) == ("Call Ann", [minutes])
    assert (result.due_time, result.priority) == (time(15), 2)
    [token] = [t for t in result.tokens if t.kind == "reminder"]
    assert token.text == typed


def test_reminders_do_not_hide_other_words() -> None:
    result = parse("Take the pills every! 3 days at 9:00 !1h !10min !1h", today=TODAY)
    assert result.reminders == [60, 10]
    assert result.recurrence_from_completion and result.recurrence_rule == "FREQ=DAILY;INTERVAL=3"
    assert result.content == "Take the pills"
    for text in ("Done!30min 15:00", "Attention ! 30 min 15:00", "Win !9:00", "Run !30k 15:00"):
        assert parse(text, today=TODAY).reminders == []
    assert parse("Call !8 days 15:00", today=TODAY).content == "Call !8 days"
    assert parse("Call 15:00 !1h", today=TODAY, parse_dates=False).content == "Call 15:00 !1h"
    assert parse("Call 15:00 !1h", today=TODAY, ignored=[(11, 14)]).content == "Call !1h"


def test_a_reminder_without_a_time_stays_in_the_title() -> None:
    result = parse("Call Ann tomorrow !1h30 p1", today=TODAY)
    assert (result.content, result.untimed_reminders) == ("Call Ann !1h30", ["!1h30"])
    assert (result.due_time, result.reminders, result.priority) == (None, [], 1)
    assert parse("Call Ann !1h30", today=TODAY, timed=True).reminders == [90]

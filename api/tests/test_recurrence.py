"""Recurrence engine (M4): month ends, leap years, modes and end of series."""

from datetime import date

import pytest

from praxis.recurrence import RuleError, next_due_date, next_occurrence, normalize


def dates(rule: str, start: date, count: int) -> list[date]:
    """The first `count` dates of the series, `start` included when it matches."""
    found: list[date] = []
    after = date.fromordinal(start.toordinal() - 1)
    for _ in range(count):
        nxt = next_occurrence(rule, start=start, after=after)
        assert nxt is not None
        found.append(nxt)
        after = nxt
    return found


# --- Validation -----------------------------------------------------------------


@pytest.mark.parametrize(
    ("rule", "canonical"),
    [
        ("FREQ=DAILY", "FREQ=DAILY"),
        ("RRULE:freq=weekly;byday=mo,fr", "FREQ=WEEKLY;BYDAY=MO,FR"),
        (" FREQ=MONTHLY ; BYDAY=-1FR ", "FREQ=MONTHLY;BYDAY=-1FR"),
        ("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29"),
        ("FREQ=WEEKLY;INTERVAL=2;COUNT=5;WKST=MO", "FREQ=WEEKLY;INTERVAL=2;COUNT=5;WKST=MO"),
    ],
)
def test_normalize_accepts_rules(rule: str, canonical: str) -> None:
    assert normalize(rule) == canonical


@pytest.mark.parametrize(
    ("rule", "message"),
    [
        ("", "one RRULE line"),
        ("FREQ=DAILY\nFREQ=WEEKLY", "one RRULE line"),
        ("FREQ=" + "D" * 600, "one RRULE line"),
        ("FREQ=HOURLY", "FREQ must be"),
        ("INTERVAL=2", "FREQ must be"),
        ("FREQ=DAILY;FREQ=WEEKLY", "malformed"),
        ("FREQ=DAILY;INTERVAL", "malformed"),
        ("FREQ=DAILY;BYHOUR=9", "unsupported RRULE part BYHOUR"),
        ("FREQ=WEEKLY;BYDAY=XX", "invalid RRULE"),
        ("FREQ=DAILY;INTERVAL=two", "INTERVAL must be a positive"),
        ("FREQ=DAILY;INTERVAL=0", "INTERVAL must be a positive"),
        ("FREQ=DAILY;INTERVAL=-1", "INTERVAL must be a positive"),
        ("FREQ=WEEKLY;COUNT=0", "COUNT must be a positive"),
        ("FREQ=MONTHLY;BYMONTHDAY=0", "BYMONTHDAY values must be"),
        ("FREQ=MONTHLY;BYMONTHDAY=1,32", "BYMONTHDAY values must be"),
        ("FREQ=YEARLY;BYMONTH=13", "BYMONTH values must be"),
        ("FREQ=YEARLY;BYMONTH=x", "BYMONTH values must be"),
    ],
)
def test_normalize_rejects_rules(rule: str, message: str) -> None:
    with pytest.raises(RuleError, match=message):
        normalize(rule)


# --- Calendar series --------------------------------------------------------------


def test_daily_weekly_and_intervals() -> None:
    assert dates("FREQ=DAILY;INTERVAL=3", date(2027, 1, 30), 3) == [
        date(2027, 1, 30),
        date(2027, 2, 2),
        date(2027, 2, 5),
    ]
    # Every other Monday and Thursday, weeks starting on Monday.
    assert dates("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", date(2027, 1, 4), 4) == [
        date(2027, 1, 4),
        date(2027, 1, 7),
        date(2027, 1, 18),
        date(2027, 1, 21),
    ]
    workdays = dates("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", date(2027, 1, 1), 3)
    assert workdays == [date(2027, 1, 1), date(2027, 1, 4), date(2027, 1, 5)]


def test_monthly_from_the_31st_falls_on_month_ends() -> None:
    assert dates("FREQ=MONTHLY", date(2027, 1, 31), 6) == [
        date(2027, 1, 31),
        date(2027, 2, 28),
        date(2027, 3, 31),
        date(2027, 4, 30),
        date(2027, 5, 31),
        date(2027, 6, 30),
    ]
    assert dates("FREQ=MONTHLY;BYMONTHDAY=31", date(2028, 1, 1), 3) == [
        date(2028, 1, 31),
        date(2028, 2, 29),
        date(2028, 3, 31),
    ]
    assert dates("FREQ=MONTHLY;INTERVAL=2", date(2026, 12, 30), 2) == [
        date(2026, 12, 30),
        date(2027, 2, 28),
    ]
    # Days before the 29th never need clamping.
    assert dates("FREQ=MONTHLY", date(2027, 1, 15), 2) == [date(2027, 1, 15), date(2027, 2, 15)]


def test_last_day_and_several_month_days() -> None:
    assert dates("FREQ=MONTHLY;BYMONTHDAY=-1", date(2027, 1, 1), 3) == [
        date(2027, 1, 31),
        date(2027, 2, 28),
        date(2027, 3, 31),
    ]
    # A list of days keeps RFC 5545: February has no 30th.
    assert dates("FREQ=MONTHLY;BYMONTHDAY=15,30", date(2027, 2, 1), 3) == [
        date(2027, 2, 15),
        date(2027, 3, 15),
        date(2027, 3, 30),
    ]


def test_last_friday_of_the_month() -> None:
    assert dates("FREQ=MONTHLY;BYDAY=-1FR", date(2027, 1, 1), 4) == [
        date(2027, 1, 29),
        date(2027, 2, 26),
        date(2027, 3, 26),
        date(2027, 4, 30),
    ]
    assert dates("FREQ=MONTHLY;BYDAY=2TU", date(2027, 1, 1), 2) == [
        date(2027, 1, 12),
        date(2027, 2, 9),
    ]


def test_29_february() -> None:
    assert dates("FREQ=YEARLY", date(2028, 2, 29), 5) == [
        date(2028, 2, 29),
        date(2029, 2, 28),
        date(2030, 2, 28),
        date(2031, 2, 28),
        date(2032, 2, 29),
    ]
    assert dates("FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29", date(2027, 1, 1), 2) == [
        date(2027, 2, 28),
        date(2028, 2, 29),
    ]
    assert dates("FREQ=YEARLY", date(2027, 1, 31), 2) == [date(2027, 1, 31), date(2028, 1, 31)]
    # A yearly rule with only a month day, or several months, is left to RFC 5545.
    assert dates("FREQ=YEARLY;BYMONTH=2,3;BYMONTHDAY=30", date(2027, 1, 1), 1) == [
        date(2027, 3, 30)
    ]
    assert dates("FREQ=YEARLY;BYMONTHDAY=31", date(2027, 1, 1), 1) == [date(2027, 1, 31)]


def test_end_of_series() -> None:
    assert next_occurrence(
        "FREQ=DAILY", start=date(2027, 1, 1), after=date(2027, 1, 5), until=date(2027, 1, 6)
    ) == date(2027, 1, 6)
    assert (
        next_occurrence(
            "FREQ=DAILY", start=date(2027, 1, 1), after=date(2027, 1, 6), until=date(2027, 1, 6)
        )
        is None
    )
    assert (
        next_occurrence("FREQ=WEEKLY;COUNT=2", start=date(2027, 1, 4), after=date(2027, 1, 11))
        is None
    )
    assert (
        next_occurrence("FREQ=DAILY;UNTIL=20270102", start=date(2027, 1, 1), after=date(2027, 1, 2))
        is None
    )


# --- Next due date of a completed task ----------------------------------------------


def test_calendar_mode_follows_the_series() -> None:
    monthly = {"rule": "FREQ=MONTHLY", "start": date(2027, 1, 31), "from_completion": False}
    # Completed on time, early or late: the series keeps its 31st.
    assert next_due_date(**monthly, due=date(2027, 2, 28), done_on=date(2027, 2, 28)) == date(
        2027, 3, 31
    )
    assert next_due_date(**monthly, due=date(2027, 3, 31), done_on=date(2027, 3, 2)) == date(
        2027, 4, 30
    )
    # A postponed occurrence does not move the series.
    assert next_due_date(**monthly, due=date(2027, 4, 3), done_on=date(2027, 4, 3)) == date(
        2027, 4, 30
    )


def test_calendar_mode_skips_missed_dates() -> None:
    weekly = {"rule": "FREQ=WEEKLY;BYDAY=MO", "start": date(2027, 1, 4), "from_completion": False}
    # Three weeks late on a Wednesday: next Monday, not the missed ones.
    assert next_due_date(**weekly, due=date(2027, 1, 4), done_on=date(2027, 1, 27)) == date(
        2027, 2, 1
    )
    daily = {"rule": "FREQ=DAILY", "start": date(2027, 1, 1), "from_completion": False}
    # Overdue daily task: today's occurrence is still to do.
    assert next_due_date(**daily, due=date(2027, 1, 3), done_on=date(2027, 1, 10)) == date(
        2027, 1, 10
    )
    assert next_due_date(**daily, due=date(2027, 1, 10), done_on=date(2027, 1, 10)) == date(
        2027, 1, 11
    )


def test_from_completion_restarts_on_the_completion_day() -> None:
    every3 = {"rule": "FREQ=DAILY;INTERVAL=3", "start": date(2027, 1, 1), "from_completion": True}
    assert next_due_date(**every3, due=date(2027, 1, 1), done_on=date(2027, 1, 5)) == date(
        2027, 1, 8
    )
    # Done early: counts from the completion, not from the due date.
    assert next_due_date(**every3, due=date(2027, 1, 20), done_on=date(2027, 1, 10)) == date(
        2027, 1, 13
    )
    month = {"rule": "FREQ=MONTHLY", "start": date(2027, 1, 1), "from_completion": True}
    assert next_due_date(**month, due=date(2027, 1, 1), done_on=date(2027, 1, 31)) == date(
        2027, 2, 28
    )
    friday = {"rule": "FREQ=WEEKLY;BYDAY=FR", "start": date(2027, 1, 1), "from_completion": True}
    assert next_due_date(**friday, due=date(2027, 1, 1), done_on=date(2027, 1, 6)) == date(
        2027, 1, 8
    )


def test_series_end_stops_the_task() -> None:
    assert (
        next_due_date(
            "FREQ=WEEKLY",
            start=date(2027, 1, 4),
            due=date(2027, 1, 25),
            done_on=date(2027, 1, 25),
            from_completion=False,
            until=date(2027, 1, 31),
        )
        is None
    )
    assert (
        next_due_date(
            "FREQ=DAILY",
            start=date(2027, 1, 1),
            due=date(2027, 1, 1),
            done_on=date(2027, 1, 30),
            from_completion=True,
            until=date(2027, 1, 30),
        )
        is None
    )

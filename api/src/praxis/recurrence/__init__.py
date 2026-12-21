"""Recurrence engine (PLA-02): validates RRULEs and finds a series' next date.

Pure code, no database. A series is an iCalendar RRULE anchored at a start date. Two
modes exist:

- calendar ("every"): the next date follows the series, from its start date;
- from completion ("every!"): the next date counts from the day the task was done.

Dates only: the time of day and its zone stay on the task, so a fixed 09:00 in
Europe/Brussels stays 09:00 local across daylight saving time changes.

Month ends follow Todoist rather than RFC 5545, which skips months without the day: a
monthly series on the 31st ("every month" started on a 31st, or "every 31st") falls
on the last day of shorter months and comes back to the 31st when the month has one;
a yearly series on 29 February falls on 28 February in common years.
"""

import re
from datetime import date, datetime, time, timedelta

from dateutil.rrule import rrule, rrulestr

FREQUENCIES = ("DAILY", "WEEKLY", "MONTHLY", "YEARLY")
# Parts that pin the day inside the month or year: no month-end clamping with them.
_DAY_PARTS = ("BYMONTHDAY", "BYDAY", "BYYEARDAY", "BYWEEKNO", "BYSETPOS")
_KNOWN_PARTS = {"FREQ", "INTERVAL", "COUNT", "UNTIL", "WKST", "BYMONTH", *_DAY_PARTS}
_MAX_LENGTH = 500


class RuleError(ValueError):
    """The RRULE is not valid, or not supported by Praxito."""


def _parts(rule: str) -> dict[str, str]:
    text = rule.strip()
    if text.upper().startswith("RRULE:"):
        text = text[len("RRULE:") :]
    if not text or "\n" in text or len(text) > _MAX_LENGTH:
        raise RuleError("a recurrence is one RRULE line, such as FREQ=WEEKLY;BYDAY=MO")
    parts: dict[str, str] = {}
    for item in text.split(";"):
        key, sep, value = item.partition("=")
        key = key.strip().upper()
        if not sep or not value.strip() or key in parts:
            raise RuleError(f"malformed RRULE part {item!r}")
        if key not in _KNOWN_PARTS:
            raise RuleError(f"unsupported RRULE part {key}")
        parts[key] = value.strip().upper()
    if parts.get("FREQ") not in FREQUENCIES:
        raise RuleError("FREQ must be DAILY, WEEKLY, MONTHLY or YEARLY")
    for key in ("INTERVAL", "COUNT"):
        # dateutil accepts 0 and negative values, which loop forever or crash later.
        if key in parts and not (parts[key].isdigit() and int(parts[key]) > 0):
            raise RuleError(f"{key} must be a positive whole number")
    for key, low, high in (("BYMONTH", 1, 12), ("BYMONTHDAY", -31, 31)):
        values = parts[key].split(",") if key in parts else []
        if any(not re.fullmatch(r"[+-]?\d+", v) or int(v) == 0 for v in values) or any(
            not low <= int(v) <= high for v in values
        ):
            raise RuleError(f"{key} values must be between {low} and {high}, without 0")
    return parts


def _join(parts: dict[str, str]) -> str:
    return ";".join(f"{key}={value}" for key, value in parts.items())


def normalize(rule: str) -> str:
    """Checks a rule and returns it in canonical form (upper case, no RRULE: prefix).

    Raises RuleError with a message fit for the user.
    """
    parts = _parts(rule)
    canonical = _join(parts)
    try:
        rrulestr(canonical, dtstart=datetime(2000, 1, 1))
    except (ValueError, TypeError) as error:
        raise RuleError(f"invalid RRULE: {error}") from None
    return canonical


def _single(value: str | None) -> int | None:
    return int(value) if value is not None and value.isdigit() else None


def _clamped(parts: dict[str, str], start: date) -> dict[str, str]:
    """Adds the parts that make month ends fall on the last day instead of skipping.

    Only a single day is clamped ("every 31st", "every year on 29 February"); a list
    of days keeps the RFC 5545 behaviour.
    """
    if any(key in parts for key in _DAY_PARTS if key != "BYMONTHDAY"):
        return parts
    freq, month_day = parts["FREQ"], parts.get("BYMONTHDAY")
    if freq == "MONTHLY":
        day = start.day if month_day is None else _single(month_day)
        extra: dict[str, str] = {}
    elif freq == "YEARLY":
        if "BYMONTH" in parts:
            month, day = _single(parts["BYMONTH"]), _single(month_day)
        elif month_day is None:
            month, day = start.month, start.day
        else:
            return parts
        if month is None:
            return parts
        extra = {"BYMONTH": str(month)}
    else:
        return parts
    if day is None or day <= 28:
        return parts
    days = ",".join(str(d) for d in range(28, day + 1))
    return {**parts, **extra, "BYMONTHDAY": days, "BYSETPOS": "-1"}


def series(rule: str, start: date) -> rrule:
    """The series of `rule` anchored at `start`, as a dateutil rrule."""
    parts = _clamped(_parts(rule), start)
    built = rrulestr(_join(parts), dtstart=datetime.combine(start, time()))
    if not isinstance(built, rrule):  # pragma: no cover - one RRULE line gives one rrule
        raise RuleError("a recurrence is one RRULE line")
    return built


def next_occurrence(
    rule: str, *, start: date, after: date, until: date | None = None
) -> date | None:
    """The first date of the series strictly after `after`, or None once it has ended."""
    found = series(rule, start).after(datetime.combine(after, time()), inc=False)
    if found is None or (until is not None and found.date() > until):
        return None
    return found.date()


def next_due_date(
    rule: str,
    *,
    start: date,
    due: date,
    done_on: date,
    from_completion: bool,
    until: date | None = None,
) -> date | None:
    """The date a recurring task moves to when it is completed on `done_on`.

    Calendar mode: the next date of the series after the current due date, and never
    before the completion day (an overdue weekly task skips the missed weeks; an
    overdue daily task comes back today). From completion: the series restarts on the
    completion day. None means the series has ended.
    """
    if from_completion:
        return next_occurrence(rule, start=done_on, after=done_on, until=until)
    after = max(due, done_on - timedelta(days=1))
    return next_occurrence(rule, start=start, after=after, until=until)


def future_dates(
    rule: str,
    *,
    start: date,
    due: date,
    today: date,
    last: date,
    from_completion: bool,
    until: date | None = None,
) -> list[date]:
    """The dates a task will move to after `due`, up to `last`, if it is done on time.

    An overdue task counts as done today, as `next_due_date` does: missed dates are
    skipped. From completion, the series restarts on the day the task is done.
    """
    if from_completion:
        start = after = max(due, today)
    else:
        after = max(due, today - timedelta(days=1))
    last = min(last, until) if until is not None else last
    if last <= after:
        return []
    low = datetime.combine(after + timedelta(days=1), time())
    found = series(rule, start).between(low, datetime.combine(last, time()), inc=True)
    return [moment.date() for moment in found]

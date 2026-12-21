"""Dates and times in English and French, relative to a reference day.

Each pattern is a regex with a resolver turning its match into a date. Patterns are
tried in order and the first that matches wins, so specific ones come first.
European conventions: numeric dates are day/month, weeks start on Monday.
"""

import calendar
import re
from collections.abc import Callable
from datetime import date, time, timedelta

from praxis.quickadd.lexicon import MONTH, MONTHS, NUMBER, WD_ANY, WD_FULL, number, weekday

B = r"(?<![\w@#/{])"  # start of a word, not a label, project, section or deadline
E = r"(?![\w])"  # end of a word
DAY = r"(?P<day>\d{1,2})(?:st|nd|rd|th|er)?"
YEAR = r"(?P<year>\d{4})"

Resolver = Callable[[re.Match[str], date], date | None]


def add_months(day: date, months: int) -> date:
    month_index = day.month - 1 + months
    year, month = day.year + month_index // 12, month_index % 12 + 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))


def next_weekday(today: date, wd: int) -> date:
    """The coming `wd`, today included."""
    return today + timedelta(days=(wd - today.weekday()) % 7)


def monday_of_next_week(today: date) -> date:
    return today + timedelta(days=7 - today.weekday())


def _safe_date(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _day_month(m: re.Match[str], today: date, month: int) -> date | None:
    day = int(m["day"])
    if m["year"]:
        return _safe_date(int(m["year"]), month, day)
    found = _safe_date(today.year, month, day)
    if found is not None and found < today:
        found = _safe_date(today.year + 1, month, day)
    return found


def _named_month(m: re.Match[str], today: date) -> date | None:
    return _day_month(m, today, MONTHS[m["month"].lower()])


def _numeric(m: re.Match[str], today: date) -> date | None:
    month = int(m["month"])
    if not 1 <= month <= 12:
        return None
    if m["year"] and len(m["year"]) == 2:
        return _safe_date(2000 + int(m["year"]), month, int(m["day"]))
    return _day_month(m, today, month)


def _iso(m: re.Match[str], today: date) -> date | None:
    return _safe_date(int(m["year"]), int(m["month"]), int(m["day"]))


def _in(m: re.Match[str], today: date) -> date:
    count, unit = number(m["count"]), m["unit"].lower()
    if unit.startswith(("day", "jour")):
        return today + timedelta(days=count)
    if unit.startswith(("week", "semaine")):
        return today + timedelta(weeks=count)
    if unit.startswith(("month", "mois")):
        return add_months(today, count)
    return add_months(today, 12 * count)


def _weekend(today: date) -> date:
    return today if today.weekday() == 6 else next_weekday(today, 5)


def _end_of_month(today: date) -> date:
    return today.replace(day=calendar.monthrange(today.year, today.month)[1])


PREFIX = r"(?:(?:on|the|le|du|au)\s+)?"

DATE_PATTERNS: list[tuple[str, Resolver]] = [
    (rf"{B}{YEAR}-(?P<month>\d{{2}})-(?P<day>\d{{2}}){E}", _iso),
    (
        rf"{B}{PREFIX}{DAY}\s+(?:of\s+)?(?P<month>{MONTH})\.?(?:\s+{YEAR})?{E}",
        _named_month,
    ),
    (rf"{B}{PREFIX}(?P<month>{MONTH})\.?\s+{DAY}(?:,?\s+{YEAR})?{E}", _named_month),
    (
        rf"{B}{PREFIX}(?P<day>\d{{1,2}})/(?P<month>\d{{1,2}})(?:/(?P<year>\d{{4}}|\d{{2}}))?{E}",
        _numeric,
    ),
    (rf"{B}(?:the\s+)?day\s+after\s+tomorrow{E}", lambda m, t: t + timedelta(days=2)),
    (rf"{B}apr[eè]s[-\s]demain{E}", lambda m, t: t + timedelta(days=2)),
    (rf"{B}(?:today|tod|tonight|aujourd'hui|aujourd\u2019hui|auj|ce\s+soir){E}", lambda m, t: t),
    (rf"{B}(?:tomorrow|tmrw|tmr|demain){E}", lambda m, t: t + timedelta(days=1)),
    (
        rf"{B}(?:next\s+week|(?:la\s+)?semaine\s+prochaine){E}",
        lambda m, t: monday_of_next_week(t),
    ),
    (
        rf"{B}(?:next\s+month|(?:le\s+)?mois\s+prochain){E}",
        lambda m, t: add_months(t.replace(day=1), 1),
    ),
    (
        rf"{B}(?:next\s+year|(?:l'|l\u2019)(?:ann[ée]e|an)\s+prochaine?){E}",
        lambda m, t: date(t.year + 1, 1, 1),
    ),
    (
        rf"{B}(?:next\s+weekend|(?:le\s+)?week-?end\s+prochain){E}",
        lambda m, t: monday_of_next_week(t) + timedelta(days=5),
    ),
    (
        rf"{B}(?:(?:this\s+)?weekend|ce\s+week-?end){E}",
        lambda m, t: _weekend(t),
    ),
    (
        rf"{B}(?:end\s+of\s+(?:the\s+)?month|(?:[àa]\s+la\s+)?fin\s+du\s+mois){E}",
        lambda m, t: _end_of_month(t),
    ),
    (
        rf"{B}(?:in|dans)\s+(?P<count>{NUMBER})\s+(?P<unit>days?|weeks?|months?|years?|jours?|semaines?|mois|ans?|ann[ée]es?){E}",
        _in,
    ),
    (
        rf"{B}next\s+(?P<wd>{WD_ANY}){E}",
        lambda m, t: monday_of_next_week(t) + timedelta(days=weekday(m["wd"])),
    ),
    (
        rf"{B}(?P<wd>{WD_FULL})\s+prochain{E}",
        lambda m, t: monday_of_next_week(t) + timedelta(days=weekday(m["wd"])),
    ),
    (
        rf"{B}(?:(?:on|this|ce)\s+(?P<wd>{WD_ANY})|(?P<wdf>{WD_FULL})){E}",
        lambda m, t: next_weekday(t, weekday(m["wd"] or m["wdf"])),
    ),
]
COMPILED_DATES = [(re.compile(p, re.IGNORECASE), r) for p, r in DATE_PATTERNS]


def find_date(text: str, today: date) -> tuple[re.Match[str], date] | None:
    """The first date pattern found in `text`, with its resolved date."""
    for pattern, resolve in COMPILED_DATES:
        for match in pattern.finditer(text):
            found = resolve(match, today)
            if found is not None:
                return match, found
    return None


def date_at_start(text: str, today: date) -> tuple[int, date] | None:
    """A date at the very start of `text` (after spaces): its length and value."""
    for pattern, resolve in COMPILED_DATES:
        match = pattern.match(text)
        if match is not None and (found := resolve(match, today)) is not None:
            return match.end(), found
    return None


# --- Times ------------------------------------------------------------------------

AT = r"(?:(?:at|@|[àa])\s+)?"
TIME_PATTERNS: list[tuple[str, Callable[[re.Match[str]], time | None]]] = [
    (
        rf"{B}{AT}(?P<h>\d{{1,2}})(?::(?P<m>\d{{2}}))?\s?(?P<ampm>am|pm|a\.m\.|p\.m\.){E}",
        lambda m: _ampm(int(m["h"]), int(m["m"] or 0), m["ampm"]),
    ),
    (
        rf"{B}{AT}(?P<h>\d{{1,2}})[:h](?P<m>\d{{2}}){E}",
        lambda m: _hm(int(m["h"]), int(m["m"])),
    ),
    (rf"{B}{AT}(?P<h>\d{{1,2}})h{E}", lambda m: _hm(int(m["h"]), 0)),
    (rf"{B}{AT}(?:noon|midday|midi){E}", lambda m: time(12, 0)),
    (rf"{B}{AT}(?:midnight|minuit){E}", lambda m: time(0, 0)),
    # A bare hour needs "at" / "à": "at 9", "à 9".
    (rf"{B}(?:at|à)\s+(?P<h>\d{{1,2}}){E}", lambda m: _hm(int(m["h"]), 0)),
]
COMPILED_TIMES = [(re.compile(p, re.IGNORECASE), r) for p, r in TIME_PATTERNS]


def _hm(hour: int, minute: int) -> time | None:
    return time(hour, minute) if hour < 24 and minute < 60 else None


def _ampm(hour: int, minute: int, suffix: str) -> time | None:
    if not 1 <= hour <= 12:
        return None
    pm = suffix.lower().startswith("p")
    return _hm(hour % 12 + (12 if pm else 0), minute)


def find_time(text: str) -> tuple[re.Match[str], time] | None:
    for pattern, resolve in COMPILED_TIMES:
        for match in pattern.finditer(text):
            found = resolve(match)
            if found is not None:
                return match, found
    return None

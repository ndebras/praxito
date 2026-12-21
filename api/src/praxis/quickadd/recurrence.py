"""Recurrences in English and French, turned into iCalendar RRULEs (PLA-02).

"every" / "tous les" / "chaque" repeat on the calendar; "every!" / "tous les!" /
"chaque!" repeat from the completion date.
"""

import calendar
import re
from collections.abc import Callable
from dataclasses import dataclass

from praxis.quickadd.lexicon import (
    MONTH,
    MONTHS,
    NUMBER,
    ORDINAL,
    ORDINALS,
    RRULE_DAYS,
    WD_ANY,
    number,
    weekday,
)

B = r"(?<![\w@#/{])"
E = r"(?![\w!])"


@dataclass(frozen=True)
class Rule:
    rrule: str
    from_completion: bool


Builder = Callable[[re.Match[str]], str | None]

EVERY_EN = r"(?P<every>every|each)(?P<bang>!)?\s+"
EVERY_FR = r"(?P<every>tous\s+les|toutes\s+les|chaque)(?P<bang>!)?\s+"
OTHER = r"(?:(?P<other>other)\s+|(?P<n>" + NUMBER + r")\s+)?"
N_FR = r"(?:(?P<n>" + NUMBER + r")\s+)?"
DAY_NUM = r"(?:\d{1,2}(?:st|nd|rd|th|er)?|1er)"
WD_PLURAL = rf"(?:{WD_ANY})s?"
SEP = r"(?:\s*,\s*|\s+(?:and|et|&)\s+|\s*,\s*(?:and|et)\s+)"
OF_MONTH = r"(?:\s+(?:of\s+(?:the|each|every)\s+month|of\s+month|du\s+mois|de\s+chaque\s+mois))?"


def _interval(m: re.Match[str]) -> str:
    groups = m.groupdict()
    if groups.get("other"):
        return ";INTERVAL=2"
    if groups.get("n"):
        count = number(groups["n"])
        return f";INTERVAL={count}" if count > 1 else ""
    return ""


def _freq(freq: str) -> Builder:
    return lambda m: f"FREQ={freq}{_interval(m)}"


def _weekdays(m: re.Match[str]) -> str:
    days = re.findall(WD_PLURAL, m["days"], re.IGNORECASE)
    codes = sorted({weekday(d) for d in days})
    return f"FREQ=WEEKLY{_interval(m)};BYDAY=" + ",".join(RRULE_DAYS[c] for c in codes)


def _month_days(m: re.Match[str]) -> str | None:
    numbers = sorted({int(re.sub(r"\D", "", d)) for d in re.findall(DAY_NUM, m["mdays"])})
    if not numbers or numbers[-1] > 31 or numbers[0] < 1:
        return None
    return f"FREQ=MONTHLY{_interval(m)};BYMONTHDAY=" + ",".join(map(str, numbers))


def _nth_weekday(m: re.Match[str]) -> str:
    position = ORDINALS[m["ord"].lower()]
    return f"FREQ=MONTHLY;BYDAY={position}{RRULE_DAYS[weekday(m['wd'])]}"


def _yearly(m: re.Match[str]) -> str | None:
    day = int(re.sub(r"\D", "", m["day"]))
    month = MONTHS[m["month"].lower()]
    # A leap year, so that 29 February is accepted.
    if not 1 <= day <= calendar.monthrange(2028, month)[1]:
        return None
    return f"FREQ=YEARLY;BYMONTH={month};BYMONTHDAY={day}"


WEEKDAY_LIST = rf"(?P<days>{WD_PLURAL}(?:{SEP}{WD_PLURAL})*)"
MONTH_DAY_LIST = rf"(?P<mdays>{DAY_NUM}(?:{SEP}{DAY_NUM})*)"

RECURRENCE_PATTERNS: list[tuple[str, Builder]] = [
    # English
    (rf"{EVERY_EN}{OTHER}months?\s+on\s+the\s+{MONTH_DAY_LIST}", _month_days),
    (
        rf"(?P<every>on\s+the|the)\s+{MONTH_DAY_LIST}\s+of\s+(?:every|each)(?P<bang>!)?\s+month",
        _month_days,
    ),
    (rf"{EVERY_EN}years?\s+on\s+(?P<month>{MONTH})\.?\s+(?P<day>{DAY_NUM})", _yearly),
    (
        rf"{EVERY_EN}years?\s+on\s+(?:the\s+)?(?P<day>{DAY_NUM})\s+(?:of\s+)?(?P<month>{MONTH})",
        _yearly,
    ),
    (rf"{EVERY_EN}{OTHER}days?", _freq("DAILY")),
    (
        rf"{EVERY_EN}(?:weekday|workday|work\s+day|business\s+day)s?",
        lambda m: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
    ),
    (rf"{EVERY_EN}weekends?", lambda m: "FREQ=WEEKLY;BYDAY=SA,SU"),
    (rf"{EVERY_EN}{OTHER}weeks?", _freq("WEEKLY")),
    (rf"{EVERY_EN}{OTHER}months?", _freq("MONTHLY")),
    (rf"{EVERY_EN}{OTHER}years?", _freq("YEARLY")),
    (rf"{EVERY_EN}last\s+day{OF_MONTH}", lambda m: "FREQ=MONTHLY;BYMONTHDAY=-1"),
    (rf"{EVERY_EN}first\s+day{OF_MONTH}", lambda m: "FREQ=MONTHLY;BYMONTHDAY=1"),
    (rf"{EVERY_EN}(?P<ord>{ORDINAL})\s+(?P<wd>{WD_ANY}){OF_MONTH}", _nth_weekday),
    (rf"{EVERY_EN}(?P<month>{MONTH})\.?\s+(?P<day>{DAY_NUM})", _yearly),
    (rf"{EVERY_EN}(?P<day>{DAY_NUM})\s+(?:of\s+)?(?P<month>{MONTH})", _yearly),
    (rf"{EVERY_EN}{OTHER}{WEEKDAY_LIST}", _weekdays),
    # "every 31 february" is an invalid date, not "every 31st" followed by a word.
    (
        rf"{EVERY_EN}{OTHER}{MONTH_DAY_LIST}{OF_MONTH}(?!\s+(?:of\s+)?(?:{MONTH})(?![\w]))",
        _month_days,
    ),
    # French
    (rf"(?P<every>le)\s+{MONTH_DAY_LIST}\s+de\s+chaque\s+mois(?P<bang>)", _month_days),
    (
        rf"{EVERY_FR}{N_FR}jours?\s+(?:ouvr[ée]s?|ouvrables?|de\s+(?:la\s+)?semaine)",
        lambda m: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
    ),
    (rf"{EVERY_FR}{N_FR}jours?", _freq("DAILY")),
    (rf"{EVERY_FR}week-?ends?", lambda m: "FREQ=WEEKLY;BYDAY=SA,SU"),
    (rf"{EVERY_FR}{N_FR}semaines?", _freq("WEEKLY")),
    (rf"{EVERY_FR}(?:ans?|ann[ée]es?)\s+le\s+(?P<day>{DAY_NUM})\s+(?P<month>{MONTH})", _yearly),
    (rf"{EVERY_FR}mois\s+le\s+{MONTH_DAY_LIST}", _month_days),
    (rf"{EVERY_FR}{N_FR}mois", _freq("MONTHLY")),
    (rf"{EVERY_FR}{N_FR}(?:ans?|ann[ée]es?)", _freq("YEARLY")),
    (rf"{EVERY_FR}derniers?\s+jours?\s+du\s+mois", lambda m: "FREQ=MONTHLY;BYMONTHDAY=-1"),
    (rf"{EVERY_FR}premiers?\s+jours?\s+du\s+mois", lambda m: "FREQ=MONTHLY;BYMONTHDAY=1"),
    (rf"{EVERY_FR}(?P<ord>{ORDINAL})s?\s+(?P<wd>{WD_PLURAL}){OF_MONTH}", _nth_weekday),
    (rf"{EVERY_FR}(?P<day>{DAY_NUM})\s+(?P<month>{MONTH})", _yearly),
    (rf"{EVERY_FR}{WEEKDAY_LIST}", _weekdays),
    (rf"{EVERY_FR}{MONTH_DAY_LIST}\s+du\s+mois", _month_days),
]
COMPILED = [(re.compile(B + p + E, re.IGNORECASE), b) for p, b in RECURRENCE_PATTERNS]


def find_recurrence(text: str) -> tuple[re.Match[str], Rule] | None:
    for pattern, build in COMPILED:
        for match in pattern.finditer(text):
            rrule = build(match)
            if rrule is not None:
                return match, Rule(rrule=rrule, from_completion=bool(match["bang"]))
    return None


START = re.compile(
    r"\s*(?:,\s*)?(?:starting(?:\s+on)?|from|beginning|[àa]\s+partir\s+(?:du|de|d')|d[èe]s\s+(?:le\s+)?|depuis\s+(?:le\s+)?)\s*",
    re.IGNORECASE,
)
UNTIL = re.compile(
    r"\s*(?:,\s*)?(?:until|till|ending(?:\s+on)?|jusqu['\u2019]?\s*(?:au|à|a)|jusqu['\u2019]?\s*(?:le))\s*",
    re.IGNORECASE,
)

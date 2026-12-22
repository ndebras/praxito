"""Quick add (SAI-01): one sentence in, a complete task out.

The parser finds, in this order: the deadline `{…}`, the recurrence, its start and
end, the duration, the time, the date, the priority `p1` to `p4`, the project
`#Project`, the section `/Section` and the labels `@label`. Each element found is
masked so that later steps cannot read it again; what is left is the task's title.
Every element keeps its position in the text, for highlighting while typing (SAI-02).
"""

import re
from dataclasses import dataclass, field
from datetime import date, datetime, time

from dateutil.rrule import rrulestr

from praxis.quickadd import dates, recurrence

MASK = "\x00"
# Stands for a link while parsing: nothing is read inside it.
LINK_START, LINK_REST = "\x01", "\x02"
LINK = re.compile(r"\[[^\]\n]+\]\((?:https?://|mailto:)[^)\s]+\)|https?://\S+", re.IGNORECASE)


@dataclass(frozen=True)
class Token:
    """An element recognised in the text: kind, position and value as text."""

    kind: str
    start: int
    end: int
    text: str
    value: str


@dataclass
class ParseResult:
    content: str
    priority: int | None = None
    project: str | None = None
    section: str | None = None
    labels: list[str] = field(default_factory=list)
    due_date: date | None = None
    due_time: time | None = None
    recurrence_text: str | None = None
    recurrence_rule: str | None = None
    recurrence_from_completion: bool = False
    recurrence_until: date | None = None
    deadline_date: date | None = None
    duration_minutes: int | None = None
    # Minutes before the task's time, in the order they are written.
    reminders: list[int] = field(default_factory=list)
    # `!30min` in a sentence without a time: it stays in the title.
    untimed_reminders: list[str] = field(default_factory=list)
    tokens: list[Token] = field(default_factory=list)


class _Text:
    """The text being parsed, with the parts already recognised masked."""

    def __init__(self, text: str, ignored: list[tuple[int, int]]):
        self.original = text
        self.links: list[str] = []
        self.masked = LINK.sub(self._shield, text)
        self.tokens: list[Token] = []
        self.ignored = ignored

    def _shield(self, match: re.Match[str]) -> str:
        self.links.append(match[0])
        return LINK_START + LINK_REST * (len(match[0]) - 1)

    def is_ignored(self, start: int, end: int) -> bool:
        return any(start < i_end and i_start < end for i_start, i_end in self.ignored)

    def take(self, kind: str, start: int, end: int, value: object) -> None:
        # Leading and trailing spaces belong to the surrounding text.
        while start < end and self.original[start].isspace():
            start += 1
        while end > start and self.original[end - 1].isspace():
            end -= 1
        self.tokens.append(Token(kind, start, end, self.original[start:end], str(value)))
        self.masked = self.masked[:start] + MASK * (end - start) + self.masked[end:]

    def content(self) -> str:
        # Masked spans become a single space, then spaces are collapsed.
        kept = re.sub(f"{MASK}+", " ", self.masked)
        kept = re.sub(r"\s+", " ", kept).strip()
        kept = re.sub(r"\s+([,.;:?]|!(?!\w))", r"\1", kept).strip(" ,;:-")
        links = iter(self.links)
        return re.sub(f"{LINK_START}{LINK_REST}*", lambda _: next(links, ""), kept)


DEADLINE = re.compile(r"\{([^{}]+)\}")
DURATION = re.compile(
    r"(?<![\w])(?:for|pendant|durant)\s+"
    r"(?:(?P<h>\d+)\s*(?:h|hr|hrs|hours?|heures?)\s*(?:(?P<hm>\d{1,2})\s*(?:min|mins|minutes?|m)?)?"
    r"|(?P<m>\d+)\s*(?:min|mins|minutes?|m))(?![\w])",
    re.IGNORECASE,
)
# `!30min`, `!1h30`, `!2 days`. Not the ! of `every! 3 days`, nor one that ends a word.
REMINDER = re.compile(
    r"(?<![\w!])!(?:(?P<d>\d{1,3})\s*(?:days?|jours?|d|j)"
    r"|(?P<h>\d{1,3})\s*(?:hours?|heures?|hrs?|h)(?:(?P<hm>\d{1,2})(?:min|m)?)?"
    r"|(?P<m>\d{1,5})\s*(?:minutes?|mins?|mn|m))(?:\s+(?:before|avant))?(?![\w:])",
    re.IGNORECASE,
)
REMINDER_MAX = 7 * 24 * 60
PRIORITY = re.compile(r"(?<![\w])p([1-4])(?![\w])", re.IGNORECASE)
LABEL = re.compile(r"(?<![\w@])@([\w][\w\-./]*)", re.UNICODE)
HASH = re.compile(r"(?<![\w#])#(?!\s)")
SECTION = re.compile(r"(?<![\w/:])/(\w[\w\-]*)", re.UNICODE)


def _first_date(text: str, today: date, after: int) -> tuple[int, int, date] | None:
    found = dates.date_at_start(text[after:], today)
    if found is None:
        return None
    length, value = found
    return after, after + length, value


def _first_occurrence(rule: str, start: date, until: date | None) -> date | None:
    full = rule + (f";UNTIL={until:%Y%m%d}T235959" if until else "")
    occurrence = rrulestr(full, dtstart=datetime.combine(start, time())).after(
        datetime.combine(start, time()), inc=True
    )
    return occurrence.date() if occurrence else None


def parse(
    text: str,
    *,
    today: date,
    projects: list[str] | None = None,
    sections: list[str] | None = None,
    parse_dates: bool = True,
    ignored: list[tuple[int, int]] | None = None,
    timed: bool = False,
) -> ParseResult:
    """Parses a quick add sentence.

    `projects` and `sections` are the existing names: `#Name` is only read as a
    project when such a project exists, so that "#1 priority" stays in the title.
    Names may contain spaces; the longest match wins. `ignored` lists spans that the
    user un-highlighted: they stay in the title.

    A reminder (`!30min`) counts back from the time of the task: without one in the
    sentence, it stays in the title, unless `timed` says that the task has a time anyway.
    """
    t = _Text(text, ignored or [])
    result = ParseResult(content="")

    for match in DEADLINE.finditer(t.masked):
        if t.is_ignored(match.start(), match.end()) or not parse_dates:
            continue
        head = dates.date_at_start(match[1].strip(), today)
        if head is not None and head[0] == len(match[1].strip()):
            result.deadline_date = head[1]
            t.take("deadline", match.start(), match.end(), head[1].isoformat())
            break

    start_date: date | None = None
    if parse_dates and (rec := recurrence.find_recurrence(t.masked)) is not None:
        rec_match, rule = rec
        if not t.is_ignored(rec_match.start(), rec_match.end()):
            end = rec_match.end()
            for extra in (recurrence.START, recurrence.UNTIL):
                keyword = extra.match(t.masked, end)
                if keyword is None:
                    continue
                span = _first_date(t.masked, today, keyword.end())
                if span is None:
                    continue
                if extra is recurrence.START:
                    start_date = span[2]
                else:
                    result.recurrence_until = span[2]
                end = span[1]
            result.recurrence_rule = rule.rrule
            result.recurrence_from_completion = rule.from_completion
            result.recurrence_text = re.sub(r"\s+", " ", text[rec_match.start() : end].strip())
            t.take("recurrence", rec_match.start(), end, rule.rrule)

    # Before the times, as `!1h30` holds one.
    reminder_spans: list[tuple[int, int]] = []
    for match in list(REMINDER.finditer(t.masked)) if parse_dates else []:
        minutes = (
            int(match["d"] or 0) * 1440
            + int(match["h"] or 0) * 60
            + int(match["hm"] or 0)
            + int(match["m"] or 0)
        )
        if minutes <= REMINDER_MAX and not t.is_ignored(match.start(), match.end()):
            if minutes not in result.reminders:
                result.reminders.append(minutes)
            reminder_spans.append((match.start(), match.end()))
            t.take("reminder", match.start(), match.end(), minutes)

    if (dur := DURATION.search(t.masked)) and not t.is_ignored(dur.start(), dur.end()):
        minutes = int(dur["m"]) if dur["m"] else int(dur["h"]) * 60 + int(dur["hm"] or 0)
        if minutes > 0:
            result.duration_minutes = minutes
            t.take("duration", dur.start(), dur.end(), minutes)

    if parse_dates and (found_time := dates.find_time(t.masked)) is not None:
        time_match, time_value = found_time
        if not t.is_ignored(time_match.start(), time_match.end()):
            result.due_time = time_value
            t.take("time", time_match.start(), time_match.end(), time_value.strftime("%H:%M"))

    if parse_dates and (found_date := dates.find_date(t.masked, today)) is not None:
        date_match, date_value = found_date
        if not t.is_ignored(date_match.start(), date_match.end()):
            if result.recurrence_rule is not None and start_date is None:
                start_date = date_value
            else:
                result.due_date = date_value
            t.take("date", date_match.start(), date_match.end(), date_value.isoformat())

    if reminder_spans and result.due_time is None and not timed:
        kept = parse(
            text,
            today=today,
            projects=projects,
            sections=sections,
            ignored=[*(ignored or []), *reminder_spans],
        )
        kept.untimed_reminders = [text[start:end] for start, end in reminder_spans]
        return kept

    if result.recurrence_rule is not None:
        result.due_date = _first_occurrence(
            result.recurrence_rule, start_date or today, result.recurrence_until
        )
    elif result.due_time is not None and result.due_date is None:
        result.due_date = today

    for match in PRIORITY.finditer(t.masked):
        if not t.is_ignored(match.start(), match.end()):
            result.priority = int(match[1])
            t.take("priority", match.start(), match.end(), match[1])
            break

    for match in HASH.finditer(t.masked):
        name = _known_name(t.masked, match.end(), projects or [])
        if name is not None and not t.is_ignored(match.start(), match.end() + len(name)):
            result.project = name
            t.take("project", match.start(), match.end() + len(name), name)
            break

    for match in SECTION.finditer(t.masked):
        name = _known_name(t.masked, match.start() + 1, sections or [])
        if name is not None and not t.is_ignored(match.start(), match.start() + 1 + len(name)):
            result.section = name
            t.take("section", match.start(), match.start() + 1 + len(name), name)
            break

    for match in list(LABEL.finditer(t.masked)):
        label = match[1].rstrip(".")
        end = match.start() + 1 + len(label)
        if not t.is_ignored(match.start(), end) and label not in result.labels:
            result.labels.append(label)
            t.take("label", match.start(), end, label)

    result.content = t.content()
    result.tokens = sorted(t.tokens, key=lambda token: token.start)
    return result


def _known_name(text: str, at: int, names: list[str]) -> str | None:
    """The longest existing name written at position `at`, ending at a word boundary."""
    best = None
    for name in names:
        candidate = text[at : at + len(name)]
        after = text[at + len(name) : at + len(name) + 1]
        if (
            candidate.lower() == name.lower()
            and not (after.isalnum() or after == "_")
            and (best is None or len(name) > len(best))
        ):
            best = text[at : at + len(name)]
    if best is None:
        return None
    # Return the stored spelling.
    return next(n for n in names if n.lower() == best.lower())

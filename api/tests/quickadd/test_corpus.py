"""Acceptance corpus for quick add: at least 95 % of the sentences must parse right.

The sentences and the expected results are in `corpus.yaml`. Run this file with
`-s` to see the sentences that fail.
"""

from datetime import date
from pathlib import Path
from typing import Any

import pytest
import yaml

from praxis.quickadd import ParseResult, parse

CORPUS = yaml.safe_load((Path(__file__).parent / "corpus.yaml").read_text(encoding="utf-8"))
TODAY = date(2027, 1, 6)
PROJECTS = ["Maison", "Travail", "Home", "Work", "Side Project"]
SECTIONS = ["Admin", "Errands", "Papiers"]
THRESHOLD = 0.95


def _str(value: object) -> str | None:
    return None if value is None else str(value)


def differences(entry: dict[str, Any], result: ParseResult) -> list[str]:
    """The fields where the parser's result differs from the expected one."""
    actual: dict[str, object] = {
        "c": result.content,
        "d": _str(result.due_date),
        "t": result.due_time.strftime("%H:%M") if result.due_time else None,
        "p": result.priority,
        "pr": result.project,
        "s": result.section,
        "l": result.labels or None,
        "r": result.recurrence_rule,
        "fc": result.recurrence_from_completion or None,
        "u": _str(result.recurrence_until),
        "dl": _str(result.deadline_date),
        "du": result.duration_minutes,
    }
    found = []
    for key, value in actual.items():
        expected = entry.get(key)
        if key in ("d", "u", "dl"):
            expected = _str(expected)
        if expected != value:
            found.append(f"{key}: expected {expected!r}, got {value!r}")
    return found


def run(language: str) -> list[str]:
    failures = []
    for entry in CORPUS[language]:
        result = parse(entry["text"], today=TODAY, projects=PROJECTS, sections=SECTIONS)
        if diff := differences(entry, result):
            failures.append(f"{entry['text']!r}: " + "; ".join(diff))
    return failures


def test_corpus_has_100_sentences_per_language() -> None:
    assert len(CORPUS["en"]) == 100
    assert len(CORPUS["fr"]) == 100


@pytest.mark.parametrize("language", ["en", "fr"])
def test_corpus_success_rate(language: str) -> None:
    failures = run(language)
    for failure in failures:
        print(f"[{language}] {failure}")
    rate = 1 - len(failures) / len(CORPUS[language])
    assert rate >= THRESHOLD, f"{rate:.0%} of the {language} corpus passes:\n" + "\n".join(failures)

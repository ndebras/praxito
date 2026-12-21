"""Words of the quick add grammar, in English and French.

Adding a language means adding its words here and its phrases in `dates.py` and `recurrence.py`.
Matching ignores case; accents are listed explicitly (both "fevrier" and "février").
"""

import re

# Weekday numbers follow Python: Monday = 0.
WEEKDAYS_FULL = {
    "monday": 0, "tuesday": 1, "wednesday": 2, "thursday": 3, "friday": 4,
    "saturday": 5, "sunday": 6,
    "lundi": 0, "mardi": 1, "mercredi": 2, "jeudi": 3, "vendredi": 4, "samedi": 5,
    "dimanche": 6,
}  # fmt: skip
# Short English forms ("mon", "fri"…) are only read after "every", "next", "on" or
# "this": alone they are ordinary words ("mon rapport", "sat down").
WEEKDAYS_SHORT = {
    "mon": 0, "tue": 1, "tues": 1, "wed": 2, "thu": 3, "thur": 3, "thurs": 3, "fri": 4,
    "sat": 5, "sun": 6,
}  # fmt: skip
WEEKDAYS = {**WEEKDAYS_FULL, **WEEKDAYS_SHORT}
RRULE_DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]

MONTHS = {
    "january": 1, "jan": 1, "february": 2, "feb": 2, "march": 3, "mar": 3, "april": 4,
    "apr": 4, "may": 5, "june": 6, "jun": 6, "july": 7, "jul": 7, "august": 8, "aug": 8,
    "september": 9, "sep": 9, "sept": 9, "october": 10, "oct": 10, "november": 11,
    "nov": 11, "december": 12, "dec": 12,
    "janvier": 1, "janv": 1, "février": 2, "fevrier": 2, "févr": 2, "fevr": 2, "mars": 3,
    "avril": 4, "avr": 4, "mai": 5, "juin": 6, "juillet": 7, "juil": 7, "août": 8,
    "aout": 8, "septembre": 9, "octobre": 10, "novembre": 11, "décembre": 12,
    "decembre": 12, "déc": 12,
}  # fmt: skip

# Position of a weekday in the month: 1 = first … -1 = last.
ORDINALS = {
    "first": 1, "1st": 1, "second": 2, "2nd": 2, "third": 3, "3rd": 3, "fourth": 4,
    "4th": 4, "last": -1,
    "premier": 1, "1er": 1, "deuxième": 2, "deuxieme": 2, "2e": 2,
    "troisième": 3, "troisieme": 3, "3e": 3, "quatrième": 4, "quatrieme": 4, "4e": 4,
    "dernier": -1,
}  # fmt: skip

NUMBER_WORDS = {
    "one": 1, "a": 1, "an": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "un": 1, "une": 1, "deux": 2, "trois": 3, "quatre": 4, "cinq": 5,
}  # fmt: skip


def alternation(words: object) -> str:
    """A regex alternation, longest words first so that "sept" wins over "sep"."""
    return "|".join(re.escape(w) for w in sorted(words, key=len, reverse=True))  # type: ignore[call-overload]


WD_FULL = alternation(WEEKDAYS_FULL)
WD_ANY = alternation(WEEKDAYS)
MONTH = alternation(MONTHS)
ORDINAL = alternation(ORDINALS)
NUMBER = r"\d+|" + alternation(NUMBER_WORDS)


def number(text: str) -> int:
    text = text.lower()
    return int(text) if text.isdigit() else NUMBER_WORDS[text]


def weekday(text: str) -> int:
    word = text.lower()
    # French plurals: "tous les lundis".
    if word not in WEEKDAYS and word.endswith("s"):
        word = word[:-1]
    return WEEKDAYS[word]

"""Text for places that do not show Markdown: notifications, emails, other calendars."""

import re

LINK = re.compile(r"\[([^\]\n]+)\]\((?:https?://|mailto:)[^)\s]+\)")


def plain_title(title: str) -> str:
    """A task's title with the text of its links in place of their Markdown."""
    return LINK.sub(r"\1", title)

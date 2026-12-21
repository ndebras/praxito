"""Small validators shared by the services."""

from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from praxis.domain.errors import InvalidError


def clean_name(value: str, *, field: str, max_length: int) -> str:
    name = value.strip()
    if not name:
        raise InvalidError(f"{field} must not be empty", field=field, expected="non-empty text")
    if len(name) > max_length:
        raise InvalidError(
            f"{field} is longer than {max_length} characters",
            field=field,
            expected=f"at most {max_length} characters",
        )
    return name


def check_timezone(value: str, *, field: str) -> str:
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError):
        raise InvalidError(
            f"unknown time zone {value!r}",
            field=field,
            expected="an IANA zone such as Europe/Brussels",
        ) from None
    return value

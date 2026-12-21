"""Errors raised by the business layer, mapped to HTTP and MCP errors by the callers.

Each error says which field is at fault and what was expected, so that Claude can fix
its call without guessing (MCP-10).
"""


class DomainError(Exception):
    def __init__(self, message: str, *, field: str | None = None, expected: str | None = None):
        super().__init__(message)
        self.message = message
        self.field = field
        self.expected = expected


class NotFoundError(DomainError):
    """The object does not exist, or belongs to another user."""


class InvalidError(DomainError):
    """The request breaks a business rule."""

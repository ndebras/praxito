"""Filter query language (FIL-01, FIL-03): parse a query, then run it on the tasks."""

from praxis.filters.compile import Result, check, run
from praxis.filters.parser import FilterError, parse

__all__ = ["FilterError", "Result", "check", "parse", "run"]

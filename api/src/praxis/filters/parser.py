"""Filter query language (FIL-01, FIL-03): lexer and parser, with no database.

A query is one or more filters separated by commas; each filter combines terms with
`&` (and), `|` (or), `!` (not) and parentheses, `&` binding tighter than `|`:

    (today | overdue) & #Work & !@waiting, p1

Every syntax error names its position (0-based) and its cause, so that the web app can
underline it and Claude can fix its query. Terms stay as text here: `praxis.filters.compile`
gives them their meaning.
"""

from dataclasses import dataclass

from praxis.domain.errors import InvalidError

OPERATORS = "&|!(),"


class FilterError(InvalidError):
    """A query that cannot be run: `position` (0-based) is where the problem starts,
    `length` how many characters are at fault. The message names the position too."""

    def __init__(self, cause: str, position: int, length: int = 1):
        super().__init__(
            f"{cause} (at character {position + 1})",
            field="query",
            expected="a filter such as 'today & #Work' or '(p1 | p2) & !@waiting'",
        )
        self.cause = cause
        self.position = position
        self.length = max(1, length)


@dataclass(frozen=True)
class Term:
    text: str
    position: int


@dataclass(frozen=True)
class Not:
    operand: "Node"
    position: int


@dataclass(frozen=True)
class And:
    left: "Node"
    right: "Node"


@dataclass(frozen=True)
class Or:
    left: "Node"
    right: "Node"


type Node = Term | Not | And | Or


@dataclass(frozen=True)
class Token:
    kind: str  # one of OPERATORS, or "term"
    text: str
    position: int


def tokenize(query: str) -> list[Token]:
    """Operators, and terms trimmed of surrounding spaces (a term may hold spaces)."""
    tokens: list[Token] = []
    i = 0
    while i < len(query):
        char = query[i]
        if char.isspace():
            i += 1
        elif char in OPERATORS:
            tokens.append(Token(char, char, i))
            i += 1
        else:
            start = i
            while i < len(query) and query[i] not in OPERATORS:
                i += 1
            # "!" inside a term ("date before: !") is not an operator; only at a start.
            text = query[start:i].rstrip()
            tokens.append(Token("term", text, start))
    return tokens


class _Parser:
    def __init__(self, query: str):
        self.query = query
        self.tokens = tokenize(query)
        self.index = 0

    def peek(self) -> Token | None:
        return self.tokens[self.index] if self.index < len(self.tokens) else None

    def take(self) -> Token:
        token = self.tokens[self.index]
        self.index += 1
        return token

    def end_position(self) -> int:
        return len(self.query)

    def filter(self) -> Node:
        return self.disjunction()

    def disjunction(self) -> Node:
        node = self.conjunction()
        while (token := self.peek()) is not None and token.kind == "|":
            self.take()
            node = Or(node, self.conjunction())
        return node

    def conjunction(self) -> Node:
        node = self.unary()
        while (token := self.peek()) is not None and token.kind == "&":
            self.take()
            node = And(node, self.unary())
        return node

    def unary(self) -> Node:
        token = self.peek()
        if token is None:
            raise FilterError("the query ends where a term was expected", self.end_position())
        if token.kind == "!":
            self.take()
            return Not(self.unary(), token.position)
        if token.kind == "(":
            self.take()
            node = self.disjunction()
            closing = self.peek()
            if closing is None or closing.kind != ")":
                raise FilterError("missing ')' for the '(' opened here", token.position)
            self.take()
            return node
        if token.kind == "term":
            self.take()
            following = self.peek()
            if following is not None and following.kind in ("(", "!"):
                raise FilterError(
                    f"missing '&' or '|' before '{following.text}'", following.position
                )
            return Term(token.text, token.position)
        raise FilterError(f"unexpected '{token.text}': a term was expected", token.position)

    def parse(self) -> list[Node]:
        if not self.tokens:
            raise FilterError("the query is empty", 0)
        filters = [self.filter()]
        while (token := self.peek()) is not None:
            if token.kind == ",":
                self.take()
                filters.append(self.filter())
            elif token.kind == ")":
                raise FilterError("')' without a matching '('", token.position)
            else:  # pragma: no cover - every other token is consumed by unary()
                raise FilterError(f"unexpected '{token.text}'", token.position)
        return filters


def parse(query: str) -> list[Node]:
    """The filters of a query, one per comma-separated part."""
    return _Parser(query).parse()


def terms(node: Node) -> list[Term]:
    """Every term of a filter, left to right."""
    if isinstance(node, Term):
        return [node]
    if isinstance(node, Not):
        return terms(node.operand)
    return terms(node.left) + terms(node.right)

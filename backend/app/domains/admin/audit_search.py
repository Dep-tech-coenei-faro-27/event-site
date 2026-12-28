"""Free-text search of the audit log: a name, a word, a date.

``GET /api/admin/audit`` filters by ids and action names; this lets a person type what
they remember. Every word typed has to match (AND) at least one of:

* a **date**, when the word looks like one (``05/12/2026``, ``2026-12-05``, ``5/12``,
  ``12/2026``): the entries of that day (or month) in Lisbon time, the time zone every
  screen shows. ``5/12`` has no year, so it means that day in any year still in the log.
  A word shaped like a date matches dates only;
* a **part of a date**: ``12`` is December *and* the 12th of any month, ``2026`` is that
  year, ``2026-12`` that month, and a date still being typed (``05/12/20``) is the days
  that its year could still be. Unlike a whole date, these also match the other things
  below (``12`` can be a target number too);
* the **name** of the person who did it or of the person it was done to (a name is
  looked up here, not in SQL, so ``tomas`` finds ``Tomás``);
* an **action**, by its code (``access.grant``) or by the Portuguese words the screen
  uses for it (``deu``, ``tirou``, ``entrou``), and ``comando`` or ``vps`` for the
  entries of a command line (they have no account);
* a **word inside the details** of the entry (the department, the reason, the name of
  a setting), ignoring case and accents;
* the **number** of the thing it was about (``target_id``).

Matching never touches an email or the label of a command line, and the words are
cleaned before they reach SQL: only letters, digits and ``_ - . / @`` are kept, so a
word can never match the JSON punctuation of ``detail``.
"""

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy import (
    ColumnElement,
    String,
    and_,
    cast,
    false,
    func,
    or_,
    select,
)
from sqlalchemy.orm import Session

from app.domains.admin.audit import AuditAction
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.notifications import DEPARTMENT_LABELS
from app.domains.admin.search_terms import (  # noqa: F401 (re-exported)
    _ACCENTED,
    MAX_WORDS,
    MIN_WORD_CHARS,
    YEARS_BACK,
    SearchError,
    Term,
    _day_range,
    _month_range,
    between,
    date_ranges,
    date_value_ranges,
    fold,
    fold_sql,
    lisbon_minute_of_day,
    lisbon_offset,
    minute_between,
    partial_date_ranges,
    register_sqlite_functions,
    time_bounds,
)
from app.domains.admin.search_terms import parse as parse_terms
from app.domains.users.models import User

# The words each action goes by on the screen, folded (lower case, no accents). A word
# typed matches an action when it is inside one of them: ``tir`` finds ``tirou``.
ACTION_WORDS: dict[AuditAction, tuple[str, ...]] = {
    AuditAction.ACCESS_GRANT: ("deu", "dar", "dado", "acesso", "departamento"),
    AuditAction.ACCESS_REVOKE: (
        "tirou",
        "tirar",
        "retirado",
        "acesso",
        "departamento",
        "motivo",
    ),
    AuditAction.ACCESS_PERMISSIONS: (
        "mudou",
        "alterou",
        "permissoes",
        "departamento",
        "acesso",
    ),
    AuditAction.SETTINGS_UPDATE: (
        "mudou",
        "alterada",
        "alterou",
        "definicao",
        "definicoes",
        "repos",
    ),
    AuditAction.SESSION_LOGIN: ("entrou", "entrada", "painel"),
    AuditAction.SESSION_LOGIN_FAILED: (
        "errou",
        "palavra-passe",
        "password",
        "entrada",
        "painel",
    ),
    AuditAction.SESSION_LOGIN_DENIED: ("tentou", "entrar", "sem acesso", "painel"),
    AuditAction.REAUTH_FAILED: (
        "errou",
        "palavra-passe",
        "password",
        "confirmar",
        "acao",
    ),
    AuditAction.SENSITIVE_READ: ("abriu", "dados", "sensiveis", "nif"),
}
COMMAND_WORDS = ("comando", "vps", "cli", "servidor")

# What can come before ``=`` or ``:``, in Portuguese and in English.
FIELDS = {
    "data": "date",
    "date": "date",
    "hora": "time",
    "time": "time",
    "quem": "who",
    "by": "who",
    "who": "who",
    "para": "to",
    "to": "to",
    "acao": "action",
    "action": "action",
    "detalhe": "detail",
    "detail": "detail",
}
KINDS = {"date": "date", "time": "time"}


def parse(text: str) -> tuple[list[Term], bool]:
    """The terms of what was typed in the audit log search (see ``search_terms``)."""
    return parse_terms(text, FIELDS, KINDS)


def words(text: str) -> list[str]:
    """The free words of ``text`` (the terms with no field)."""
    return [term.value for term in parse(text)[0] if term.field is None]


@dataclass
class _People:
    """The people who appear in the log (as who did it or who it was done to), by
    folded name, read once per search."""

    names: dict[int, str]

    @classmethod
    def load(cls, db: Session) -> "_People":
        ids = {
            row
            for row in db.scalars(
                select(AdminAuditLog.actor_user_id)
                .where(AdminAuditLog.actor_user_id.is_not(None))
                .distinct()
            )
        }
        ids |= {
            int(row)
            for row in db.scalars(
                select(AdminAuditLog.target_id)
                .where(AdminAuditLog.target_type == "user")
                .distinct()
            )
            if row and row.isdigit()
        }
        if not ids:
            return cls({})
        rows = db.execute(select(User.id, User.name).where(User.id.in_(ids)))
        return cls({user_id: fold(name) for user_id, name in rows})

    def matching(self, word: str) -> set[int]:
        return {user_id for user_id, name in self.names.items() if word in name}


def _between(ranges) -> ColumnElement[bool]:
    """``at`` inside any of the ranges (an end that is ``None`` is open)."""
    return between(AdminAuditLog.at, ranges)


def _action_hits(word: str) -> list[ColumnElement[bool]]:
    hits: list[ColumnElement[bool]] = [
        AdminAuditLog.action.contains(word, autoescape=True)
    ]
    actions = [
        action.value
        for action, terms in ACTION_WORDS.items()
        if any(word in term for term in terms)
    ]
    if actions:
        hits.append(AdminAuditLog.action.in_(actions))
    return hits


def _accent_pattern(word: str) -> str:
    """``saida`` as a regular expression that also matches ``Saída``: each vowel (and
    ``c``, ``n``) becomes the class of its accented forms, the rest is escaped."""
    return "".join(
        f"[{plain}{_ACCENTED[plain]}]" if plain in _ACCENTED else re.escape(plain)
        for plain in word
    )


def _detail_text_hit(word: str, postgres: bool) -> ColumnElement[bool]:
    """Is ``word`` in the text of ``detail``, ignoring case and accents? PostgreSQL
    matches an accent-tolerant pattern (about five times cheaper over a big log than
    folding the column with a replace per letter, which is what the other databases
    get); the word has only letters, digits and ``_ - . / @`` by now."""
    text_of_detail = cast(AdminAuditLog.detail, String)
    if postgres:
        return text_of_detail.op("~*")(_accent_pattern(word))
    return fold_sql(text_of_detail).contains(word, autoescape=True)


def _detail_hits(word: str, postgres: bool) -> list[ColumnElement[bool]]:
    hits: list[ColumnElement[bool]] = [_detail_text_hit(word, postgres)]
    # "evento" finds the department whose label holds it ("Mesa do evento" is ``mesa``).
    codes = [
        department.value
        for department, label in DEPARTMENT_LABELS.items()
        if word in fold(label)
    ]
    hits.extend(
        cast(AdminAuditLog.detail, String).contains(f'"{code}"') for code in codes
    )
    return hits


def _actor_hits(word: str, people: _People) -> list[ColumnElement[bool]]:
    hits: list[ColumnElement[bool]] = []
    if any(word in term for term in COMMAND_WORDS):
        hits.append(AdminAuditLog.actor_user_id.is_(None))
    if ids := people.matching(word):
        hits.append(AdminAuditLog.actor_user_id.in_(ids))
    return hits


def _target_hits(word: str, people: _People) -> list[ColumnElement[bool]]:
    hits: list[ColumnElement[bool]] = []
    if word.isdigit():
        hits.append(AdminAuditLog.target_id == word)
    if ids := people.matching(word):
        hits.append(
            and_(
                AdminAuditLog.target_type == "user",
                AdminAuditLog.target_id.in_({str(user_id) for user_id in ids}),
            )
        )
    return hits


def _free_condition(
    word: str, people: _People, today: date, postgres: bool
) -> ColumnElement[bool]:
    ranges = date_ranges(word, today)
    if ranges is not None:  # a whole date matches dates only
        return _between(ranges)
    hits: list[ColumnElement[bool]] = []
    if parts := partial_date_ranges(word, today):
        hits.append(_between(parts))
    hits += _action_hits(word) + _detail_hits(word, postgres)
    hits += _actor_hits(word, people) + _target_hits(word, people)
    return or_(*hits)


def _term_condition(
    term: Term, db: Session, people: _People, today: date
) -> ColumnElement[bool]:
    word = term.value
    postgres = db.get_bind().dialect.name == "postgresql"
    if not word:  # a field whose value had nothing usable in it matches nothing
        return false()
    match term.field:
        case None:
            return _free_condition(word, people, today, postgres)
        case "date":
            return _between(date_value_ranges(word, today))
        case "time":
            return minute_between(db, AdminAuditLog.at, time_bounds(word))
        case "who":
            return or_(false(), *_actor_hits(word, people))
        case "to":
            return or_(false(), *_target_hits(word, people))
        case "action":
            return or_(*_action_hits(word))
        case _:  # "detail"
            return or_(*_detail_hits(word, postgres))


def conditions(
    db: Session, text: str, *, today: date | None = None
) -> list[ColumnElement[bool]]:
    """One condition per term; the caller adds them all to the query (AND). Nothing
    but a field with no value yet gives no conditions at all (the whole log)."""
    terms, _ = parse(text)
    people = _People.load(db)
    day = today or datetime.now(UTC).date()
    return [_term_condition(term, db, people, day) for term in terms]


SEARCH_TIME_LIMIT_MS = 4000


def limit_query_time(db: Session) -> None:
    """Cap how long the search may run in this transaction (PostgreSQL), so a word
    that matches nothing over a very large log cannot keep the database busy."""
    if db.get_bind().dialect.name == "postgresql":
        db.execute(
            select(
                func.set_config("statement_timeout", str(SEARCH_TIME_LIMIT_MS), True)
            )
        )


def took_too_long(error: Exception) -> bool:
    """Was ``error`` the database cancelling a statement for taking too long?"""
    return getattr(getattr(error, "orig", None), "pgcode", None) == "57014"

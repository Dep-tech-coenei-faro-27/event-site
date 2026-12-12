"""What every search box of the panel shares: the words typed, the ``field=value``
terms, the dates (Lisbon time) and the folding of case and accents.

Each box says which fields it has and what each one looks for; this module reads the
text into terms and turns dates and times into ranges. Two things are the same
everywhere:

* **Folding.** ``Tomás`` and ``tomas`` are the same word, in Python and in SQL, with no
  database extension.
* **Terms.** ``campo=valor`` or ``campo:valor``; quotes keep a phrase together
  (``nome="ana maria"``); every term has to match (AND). A field that is still empty
  (``data=``, half way through typing) is ignored; a field that does not exist is a
  ``SearchError``; there is no negation.

The Lisbon dates and times are the ones the screens show, so that ``data=05/12/2026``
means the day the person sees.
"""

import re
import unicodedata
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta

from sqlalchemy import (
    ColumnElement,
    Integer,
    and_,
    cast,
    extract,
    false,
    func,
    or_,
)
from sqlalchemy.orm import Session

MAX_WORDS = 8
MIN_WORD_CHARS = 1
# How far back an entry can be: ``purge_old_entries`` keeps 730 days.
YEARS_BACK = 2

_ISO_DAY = re.compile(r"^(\d{4})-(\d{1,2})-(\d{1,2})$")
_DAY_MONTH_YEAR = re.compile(r"^(\d{1,2})/(\d{1,2})/(\d{4})$")
_DAY_MONTH = re.compile(r"^(\d{1,2})/(\d{1,2})$")
_MONTH_YEAR = re.compile(r"^(\d{1,2})/(\d{4})$")
_ISO_MONTH = re.compile(r"^(\d{4})-(\d{1,2})$")
_DAY_MONTH_YEAR_PREFIX = re.compile(r"^(\d{1,2})/(\d{1,2})/(\d{0,3})$")
_NUMBER = re.compile(r"^\d{1,2}$")
_YEAR = re.compile(r"^\d{4}$")
_ACCENTED = {
    "a": "áàâãä",
    "e": "éèêë",
    "i": "íìîï",
    "o": "óòôõö",
    "u": "úùûü",
    "c": "ç",
    "n": "ñ",
}


class SearchError(ValueError):
    """The text typed cannot be searched; ``code`` is what the screen translates."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def fold(text: str) -> str:
    """Lower case and no accents: ``Tomás`` -> ``tomas``."""
    decomposed = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def fold_sql(expression: ColumnElement) -> ColumnElement:
    """The same folding in SQL (every database, no extension): lower case, then each
    accented letter replaced one by one."""
    folded = func.lower(expression)
    for plain, accented in _ACCENTED.items():
        for letter in accented:
            folded = func.replace(folded, letter, plain)
    return folded


# --- dates (Lisbon time) ------------------------------------------------------------


def _last_sunday(year: int, month: int) -> date:
    day = date(year + (month == 12), month % 12 + 1, 1) - timedelta(days=1)
    return day - timedelta(days=(day.weekday() + 1) % 7)


def _lisbon_midnight(day: date) -> datetime:
    """The UTC moment at which ``day`` begins in Lisbon. Summer time (UTC+1) runs from
    01:00 UTC on the last Sunday of March to 01:00 UTC on the last Sunday of October,
    so at local midnight it is in force from the day after the March Sunday to the
    October Sunday itself. (Written out because the time zone database is not always
    installed.)"""
    summer = _last_sunday(day.year, 3) < day <= _last_sunday(day.year, 10)
    midnight = datetime(day.year, day.month, day.day, tzinfo=UTC)
    return midnight - timedelta(hours=1 if summer else 0)


def _day_range(day: date) -> tuple[datetime, datetime]:
    return _lisbon_midnight(day), _lisbon_midnight(day + timedelta(days=1))


def _year_range(year: int) -> tuple[datetime, datetime]:
    return _lisbon_midnight(date(year, 1, 1)), _lisbon_midnight(date(year + 1, 1, 1))


def _month_range(year: int, month: int) -> tuple[datetime, datetime]:
    following = date(year + (month == 12), month % 12 + 1, 1)
    return _lisbon_midnight(date(year, month, 1)), _lisbon_midnight(following)


def _safe_date(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def date_ranges(word: str, today: date) -> list[tuple[datetime, datetime]] | None:
    """The time ranges a date-shaped word stands for, or ``None`` if it is not a date.
    A date-shaped word with no real date (``31/02``) is a date that matches nothing
    (an empty list), not a text to look for."""
    if match := _ISO_DAY.match(word):
        year, month, day = (int(group) for group in match.groups())
        found = _safe_date(year, month, day)
        return [_day_range(found)] if found else []
    if match := _DAY_MONTH_YEAR.match(word):
        day, month, year = (int(group) for group in match.groups())
        found = _safe_date(year, month, day)
        return [_day_range(found)] if found else []
    if match := _DAY_MONTH.match(word):
        day, month = (int(group) for group in match.groups())
        days = [
            _safe_date(today.year - back, month, day) for back in range(YEARS_BACK + 1)
        ]
        return [_day_range(found) for found in days if found]
    if match := _MONTH_YEAR.match(word):
        month, year = (int(group) for group in match.groups())
        return [_month_range(year, month)] if 1 <= month <= 12 else []
    return None


def _window_years(today: date) -> list[int]:
    return [today.year - back for back in range(YEARS_BACK + 1)]


def partial_date_ranges(word: str, today: date) -> list[tuple[datetime, datetime]]:
    """The time ranges a *part* of a date stands for (see the module docstring), or an
    empty list if the word is not one. Only years still in the log are looked at."""
    years = _window_years(today)
    if _NUMBER.match(word):
        number = int(word)
        found = [
            _day_range(day)
            for year in years
            for month in range(1, 13)
            if number and (day := _safe_date(year, month, number))
        ]
        if 1 <= number <= 12:
            found += [_month_range(year, number) for year in years]
        return found
    if _YEAR.match(word):
        year = int(word)
        return [_year_range(year)] if year in years else []
    if match := _ISO_MONTH.match(word):
        year, month = int(match.group(1)), int(match.group(2))
        return [_month_range(year, month)] if 1 <= month <= 12 else []
    if match := _DAY_MONTH_YEAR_PREFIX.match(word):
        day, month, prefix = int(match.group(1)), int(match.group(2)), match.group(3)
        days = [
            _safe_date(year, month, day)
            for year in years
            if str(year).startswith(prefix)
        ]
        return [_day_range(found) for found in days if found]
    return []


# --- time of day (Lisbon time) ------------------------------------------------------


def lisbon_offset(moment: datetime) -> timedelta:
    """How far Lisbon is ahead of UTC at ``moment`` (aware): one hour from 01:00 UTC on
    the last Sunday of March to 01:00 UTC on the last Sunday of October."""
    moment = moment.astimezone(UTC)
    begins = datetime.combine(_last_sunday(moment.year, 3), time(1), tzinfo=UTC)
    ends = datetime.combine(_last_sunday(moment.year, 10), time(1), tzinfo=UTC)
    return timedelta(hours=1) if begins <= moment < ends else timedelta(0)


def lisbon_minute_of_day(moment: datetime) -> int:
    """Minutes since midnight in Lisbon (what a screen shows as ``12:12``)."""
    local = moment.astimezone(UTC) + lisbon_offset(moment)
    return local.hour * 60 + local.minute


def minute_of_day(db: Session, column: ColumnElement) -> ColumnElement[int]:
    """The minute of the day in Lisbon of a timestamp column, in SQL. PostgreSQL does it
    itself (and knows the hour that repeats in October); SQLite, which the tests run
    on, has no time zones, so it calls ``lisbon_minute_of_day`` registered on the
    connection (see ``register_sqlite_functions``)."""
    if db.get_bind().dialect.name == "postgresql":
        local = func.timezone("Europe/Lisbon", column)
        return cast(extract("hour", local), Integer) * 60 + cast(
            extract("minute", local), Integer
        )
    return func.lisbon_minute_of_day(column)


def register_sqlite_functions(connection) -> None:
    """Teach a SQLite connection the one function the time search needs."""

    def minute_of_day(value: str | None) -> int | None:
        if value is None:
            return None
        moment = datetime.fromisoformat(value)
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=UTC)
        return lisbon_minute_of_day(moment)

    connection.create_function("lisbon_minute_of_day", 1, minute_of_day)


_TIME = re.compile(r"^(\d{1,2})(?::(\d{2}))?$")


def _time_bound(spec: str, *, end: bool) -> int | None:
    """``12:12`` is minute 732; ``12`` is the whole hour, so 720 as a start and 779 as
    an end. ``None`` for anything that is not a time."""
    match = _TIME.match(spec)
    if not match:
        return None
    hour = int(match.group(1))
    minute = match.group(2)
    if hour > 23 or (minute is not None and int(minute) > 59):
        return None
    if minute is None:
        return hour * 60 + (59 if end else 0)
    return hour * 60 + int(minute)


def time_bounds(value: str) -> tuple[int, int] | None:
    """The first and last minute of the day a ``hora=`` value stands for (the first
    can be after the last: ``23:00..01:00`` goes through midnight), or ``None`` if it
    is not a time. ``18..`` and ``..06`` leave one end open, and the two ends can be
    parted by ``-`` as well as by ``..`` (``21:00-21:59``): a time has no dash in it."""
    value = value.replace("-", "..")
    if ".." in value:
        if value.count("..") != 1:
            return None
        first, last = value.split("..")
        if not first and not last:
            return None
        low = 0 if not first else _time_bound(first, end=False)
        high = 24 * 60 - 1 if not last else _time_bound(last, end=True)
    else:
        low, high = _time_bound(value, end=False), _time_bound(value, end=True)
    return None if low is None or high is None else (low, high)


# --- dates in a ``data=`` field ------------------------------------------------------

_ISO_START = re.compile(r"^\d{4}-")
_YEAR_LESS = re.compile(r"^(\d{1,2})/(\d{1,2})$")


def _normalise_date(spec: str) -> str:
    """``05-12-2026`` and ``05/12/2026`` are the same; ``2026-12-05`` keeps dashes."""
    return spec if _ISO_START.match(spec) else spec.replace("-", "/")


def _date_value(spec: str, today: date) -> list[tuple[datetime, datetime]]:
    spec = _normalise_date(spec)
    ranges = date_ranges(spec, today)
    return ranges if ranges is not None else partial_date_ranges(spec, today)


def _endpoint(spec: str, today: date) -> dict[int | None, tuple[datetime, datetime]]:
    """A date that ends a range: one range for a complete date (key ``None``), or one
    per year still in the log for a day and month with no year. Empty if neither."""
    spec = _normalise_date(spec)
    if match := _YEAR_LESS.match(spec):
        day, month = int(match.group(1)), int(match.group(2))
        found = {year: _safe_date(year, month, day) for year in _window_years(today)}
        return {year: _day_range(d) for year, d in found.items() if d}
    if _YEAR.match(spec):
        year = int(spec)
        return {None: _year_range(year)}
    if match := _ISO_MONTH.match(spec):
        year, month = int(match.group(1)), int(match.group(2))
        return {None: _month_range(year, month)} if 1 <= month <= 12 else {}
    ranges = date_ranges(spec, today)
    return {None: ranges[0]} if ranges and len(ranges) == 1 else {}


def date_value_ranges(
    value: str, today: date
) -> list[tuple[datetime | None, datetime | None]]:
    """The time ranges a ``data=`` value stands for; empty when it is not a date (or a
    range with nothing in it), which matches nothing. A range is ``A..B`` and takes in
    all of ``A`` and all of ``B``; leave one side empty for "from" or "until". A range
    needs complete dates, except that both ends may be a day and month with no year
    (``5/12..10/12`` in every year of the log)."""
    if ".." not in value:
        return list(_date_value(value, today))
    if value.count("..") != 1:
        return []
    first, last = value.split("..")
    if not first and not last:
        return []
    low = _endpoint(first, today) if first else {None: None}
    high = _endpoint(last, today) if last else {None: None}
    if not low or not high:
        return []
    found: list[tuple[datetime | None, datetime | None]] = []
    if set(low) == {None} and set(high) == {None}:
        first_range, last_range = low[None], high[None]
        if first_range and last_range:
            both = (first_range, last_range)
            found.append((min(r[0] for r in both), max(r[1] for r in both)))
        elif last_range:  # "..05/12/2026": everything until then
            found.append((None, last_range[1]))
        elif first_range:  # "05/12/2026..": everything from then
            found.append((first_range[0], None))
    elif None not in low and None not in high:
        for year in sorted(set(low) & set(high)):
            both = (low[year], high[year])
            found.append((min(r[0] for r in both), max(r[1] for r in both)))
    return found


# --- the terms ------------------------------------------------------------------------

_TOKEN = re.compile(r'(?:([^\s"=:]+)[=:])?"([^"]*)"|(\S+)')
_FIELD_START = re.compile(r"^([^\W\d_]+)[=:](.*)$")
_KEEP_TEXT = re.compile(r"[^a-z0-9_\-./@ ]")
_KEEP_DATE = re.compile(r"[^0-9./\-]")
_KEEP_TIME = re.compile(r"[^0-9:.\-]")
_KEEP_AMOUNT = re.compile(r"[^0-9.,]")
# What a name, an email, a phone or a reference may keep: letters, digits and
# ``@ . _ + -`` (and the space between words of a quoted phrase). Never a ``/``, a
# ``%`` or a quote.
KEEP_CONTACT_TEXT = re.compile(r"[^a-z0-9@._+\- ]")
_KEEP = {
    "text": _KEEP_TEXT,
    "date": _KEEP_DATE,
    "time": _KEEP_TIME,
    "amount": _KEEP_AMOUNT,
}


@dataclass(frozen=True)
class Term:
    """One thing to look for: a free word (``field`` is ``None``) or ``field=value``."""

    field: str | None
    value: str


def _clean(value: str, kind: str, text_keep: re.Pattern[str] = _KEEP_TEXT) -> str:
    """Folded, and with only what that kind of value can use (``text``, ``date``,
    ``time`` or ``amount``), so that nothing typed can match (or break) the JSON
    punctuation of a detail, or act as a wildcard."""
    keep = text_keep if kind == "text" else _KEEP[kind]
    return " ".join(keep.sub("", fold(value)).split())


def parse(
    text: str,
    fields: dict[str, str],
    kinds: dict[str, str] | None = None,
    *,
    text_keep: re.Pattern[str] = _KEEP_TEXT,
) -> tuple[list[Term], bool]:
    """The terms of what was typed, and whether a field with no value yet (``data=``)
    was seen. That one is ignored, so that searching as the person types does not show
    an error half way through a word.

    ``fields`` maps every name a person may type (in Portuguese and in English) to the
    one field it stands for; ``kinds`` says what kind of value a field takes
    (``date``, ``time``, ``amount``; anything else is text, and ``text_keep`` is what a
    text may keep: the rest is removed). Raises ``SearchError`` for
    a field that does not exist, for nothing searchable and for too many terms."""
    kinds = kinds or {}
    terms: list[Term] = []
    waiting = False
    for match in _TOKEN.finditer(text):
        label, quoted, bare = match.groups()
        if bare is not None:
            field_match = _FIELD_START.match(bare)
            if field_match:
                label, bare = field_match.groups()
            value = quoted if quoted is not None else bare
        else:
            value = quoted
        field = None
        if label is not None:
            field = fields.get(fold(label))
            if field is None:
                raise SearchError(
                    "query_field_unknown",
                    f"Unknown field {label!r}. Use: {', '.join(sorted(set(fields)))}.",
                )
        cleaned = _clean(value, kinds.get(field or "", "text"), text_keep)
        if len(cleaned.replace(" ", "")) < MIN_WORD_CHARS:
            if field is not None and value.strip():
                terms.append(Term(field, ""))  # something that cannot be a value
            elif field is not None:
                waiting = True  # nothing typed after the sign yet
            continue
        terms.append(Term(field, cleaned))
    if not terms and not waiting:
        raise SearchError("query_invalid", "Write at least one letter or digit.")
    if len(terms) > MAX_WORDS:
        raise SearchError("query_invalid", f"Use at most {MAX_WORDS} words.")
    return terms, waiting


def between(column: ColumnElement, ranges) -> ColumnElement[bool]:
    """``column`` inside any of the ranges (an end that is ``None`` is open). A column
    with no value (``NULL``) is never inside one."""
    clauses = []
    for start, end in ranges:
        parts = []
        if start is not None:
            parts.append(column >= start)
        if end is not None:
            parts.append(column < end)
        clauses.append(and_(*parts) if parts else column.is_not(None))
    return or_(*clauses) if clauses else false()


def minute_between(
    db: Session, column: ColumnElement, bounds: tuple[int, int] | None
) -> ColumnElement[bool]:
    """The time of day (Lisbon) of ``column`` inside ``bounds`` (see ``time_bounds``);
    a range that goes through midnight is two halves."""
    if bounds is None:
        return false()
    low, high = bounds
    minute = minute_of_day(db, column)
    if low <= high:
        return and_(minute >= low, minute <= high)
    return or_(minute >= low, minute <= high)


def read_terms(
    text: str,
    fields: dict[str, str],
    kinds: dict[str, str] | None = None,
    *,
    text_keep: re.Pattern[str] = _KEEP_TEXT,
    restricted: frozenset[str] = frozenset(),
    allowed: bool = True,
) -> list[Term]:
    """``parse``, plus the rule that a field the reader may not use is an error and is
    never ignored: a silent search would look like "no results", and searching what you
    may not read tells you what it is, one guess at a time. ``restricted`` are the
    fields that need a permission; ``allowed`` says whether this reader has it."""
    terms, _ = parse(text, fields, kinds, text_keep=text_keep)
    if not allowed and any(term.field in restricted for term in terms):
        raise SearchError(
            "query_field_not_allowed", "Your department cannot search by that field."
        )
    return terms

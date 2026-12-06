"""``POST /api/admin/audit/search``: the free-text search of the audit log."""

from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi import status

from app.core.config import settings
from app.domains.admin import audit_search
from app.domains.admin.audit import AuditAction
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from tests.admin_helpers import (
    confirm_password,
    login,
    make_staff,
    make_user,
)

SEARCH_URL = "/api/admin/audit/search"


def _as(client, db_session, email, *departments, name="Chefe Teste"):
    user = make_staff(db_session, email, *departments, name=name)
    login(client, email)
    confirm_password(client)
    return user


def utc(year, month, day, hour=12, minute=0) -> datetime:
    return datetime(year, month, day, hour, minute, tzinfo=UTC)


class Log:
    """Entries written straight into the table, with the moment of our choosing, and
    the helper that says which of *these* entries a search found (signing in writes
    ``session.login`` entries of its own, which a test does not care about)."""

    def __init__(self, client, db_session):
        self.client = client
        self.db = db_session
        self.ids: dict[str, int] = {}

    def add(
        self,
        key: str,
        action: AuditAction,
        *,
        actor=None,
        cli: str | None = None,
        at: datetime | None = None,
        target_type: str | None = None,
        target_id=None,
        detail: dict | None = None,
    ) -> int:
        entry = AdminAuditLog(
            at=at or utc(2026, 11, 20),
            actor_user_id=None if actor is None else actor.id,
            actor_label=f"cli:{cli}" if actor is None else f"user:{actor.id}",
            action=action.value,
            target_type=target_type,
            target_id=None if target_id is None else str(target_id),
            detail=detail or {},
        )
        self.db.add(entry)
        self.db.commit()
        self.ids[key] = entry.id
        return entry.id

    def search(self, q: str, **extra) -> set[str]:
        response = self.client.post(SEARCH_URL, json={"q": q, **extra})
        assert response.status_code == status.HTTP_200_OK, response.text
        found = {item["id"] for item in response.json()["items"]}
        return {key for key, entry_id in self.ids.items() if entry_id in found}


@pytest.fixture
def log(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    return Log(auth_client, db_session)


# --- words --------------------------------------------------------------------------


def test_words_are_folded_cleaned_and_counted():
    assert audit_search.words("  Tomás   SILVA ") == ["tomas", "silva"]
    # Punctuation that could reach the JSON text of ``detail`` is dropped.
    assert audit_search.words('a" or "1"="1') == ["a", "or", "1", "1"]
    assert audit_search.words("100% _ x") == ["100", "_", "x"]


@pytest.mark.parametrize("text", ["", "   ", "% %", "!!"])
def test_nothing_searchable_is_refused(text):
    with pytest.raises(audit_search.SearchError) as caught:
        audit_search.words(text)
    assert caught.value.code == "query_invalid"


def test_too_many_words_are_refused():
    with pytest.raises(audit_search.SearchError):
        audit_search.words(" ".join(["ab"] * (audit_search.MAX_WORDS + 1)))


# --- dates --------------------------------------------------------------------------

TODAY = date(2026, 12, 5)


def test_date_shapes():
    assert audit_search.date_ranges("tomas", TODAY) is None
    assert audit_search.date_ranges("2026", TODAY) is None
    assert len(audit_search.date_ranges("2026-12-05", TODAY)) == 1
    assert len(audit_search.date_ranges("5/12/2026", TODAY)) == 1
    assert len(audit_search.date_ranges("05/12", TODAY)) == audit_search.YEARS_BACK + 1
    assert len(audit_search.date_ranges("12/2026", TODAY)) == 1


@pytest.mark.parametrize(
    "word", ["31/02/2026", "2026-13-01", "31/02", "13/2026", "0/2026"]
)
def test_a_date_that_does_not_exist_matches_nothing(word):
    assert audit_search.date_ranges(word, TODAY) == []


def test_a_leap_day_only_exists_in_leap_years():
    ranges = audit_search.date_ranges("29/02", date(2026, 12, 5))
    assert len(ranges) == 1  # only 2024 of 2026, 2025, 2024


@pytest.mark.parametrize(
    ("day", "start_utc", "end_utc"),
    [
        # Winter: Lisbon is UTC.
        (date(2026, 12, 5), utc(2026, 12, 5, 0), utc(2026, 12, 6, 0)),
        # Summer: Lisbon is one hour ahead, so the day starts the evening before.
        (date(2026, 7, 1), utc(2026, 6, 30, 23), utc(2026, 7, 1, 23)),
        # The clocks go forward at 01:00 UTC on Sunday 29 March 2026: the Sunday still
        # begins at 00:00 UTC, the Monday at 23:00 UTC on the Sunday.
        (date(2026, 3, 29), utc(2026, 3, 29, 0), utc(2026, 3, 29, 23)),
        (date(2026, 3, 30), utc(2026, 3, 29, 23), utc(2026, 3, 30, 23)),
        # ... and back at 01:00 UTC on Sunday 25 October: that Sunday has 25 hours.
        (date(2026, 10, 25), utc(2026, 10, 24, 23), utc(2026, 10, 26, 0)),
        (date(2026, 10, 26), utc(2026, 10, 26, 0), utc(2026, 10, 27, 0)),
    ],
)
def test_a_day_is_a_day_in_lisbon_time(day, start_utc, end_utc):
    assert audit_search._day_range(day) == (start_utc, end_utc)


def test_a_month_runs_from_midnight_to_midnight_in_lisbon():
    assert audit_search._month_range(2026, 12) == (
        utc(2026, 12, 1, 0),
        utc(2027, 1, 1, 0),
    )
    assert audit_search._month_range(2026, 7) == (
        utc(2026, 6, 30, 23),
        utc(2026, 7, 31, 23),
    )
    assert audit_search._month_range(2026, 3) == (
        utc(2026, 3, 1, 0),
        utc(2026, 3, 31, 23),
    )


def test_search_by_full_date_in_both_notations(log):
    log.add(
        "day", AuditAction.SESSION_LOGIN, actor=None, cli="x", at=utc(2026, 12, 5, 10)
    )
    log.add(
        "next", AuditAction.SESSION_LOGIN, actor=None, cli="x", at=utc(2026, 12, 6, 10)
    )

    assert log.search("05/12/2026") == {"day"}
    assert log.search("5/12/2026") == {"day"}
    assert log.search("2026-12-05") == {"day"}
    assert log.search("12/2026") == {"day", "next"}
    assert log.search("31/02/2026") == set()


def test_search_by_day_and_month_without_a_year(log):
    year = datetime.now(UTC).year
    log.add("this", AuditAction.SESSION_LOGIN, cli="x", at=utc(year, 12, 5))
    log.add("last", AuditAction.SESSION_LOGIN, cli="x", at=utc(year - 1, 12, 5))
    log.add("old", AuditAction.SESSION_LOGIN, cli="x", at=utc(year - 5, 12, 5))
    log.add("other", AuditAction.SESSION_LOGIN, cli="x", at=utc(year, 12, 6))

    assert log.search("5/12") == {"this", "last"}


def test_part_of_a_date_shapes():
    today = date(2026, 12, 5)
    # A number is the day of every month, plus the month when it can be one.
    assert len(audit_search.partial_date_ranges("12", today)) == 36 + 3
    assert len(audit_search.partial_date_ranges("26", today)) == 36
    assert len(audit_search.partial_date_ranges("31", today)) == 3 * 7  # 31-day months
    assert audit_search.partial_date_ranges("00", today) == []
    assert len(audit_search.partial_date_ranges("2026", today)) == 1
    assert audit_search.partial_date_ranges("2010", today) == []
    assert len(audit_search.partial_date_ranges("2026-12", today)) == 1
    assert audit_search.partial_date_ranges("2026-13", today) == []
    assert len(audit_search.partial_date_ranges("05/12/", today)) == 3
    assert len(audit_search.partial_date_ranges("05/12/2", today)) == 3
    assert len(audit_search.partial_date_ranges("05/12/202", today)) == 3
    assert len(audit_search.partial_date_ranges("05/12/2026", today)) == 0  # whole date
    assert audit_search.partial_date_ranges("05/12/203", today) == []
    assert audit_search.partial_date_ranges("maria", today) == []


def test_a_number_finds_the_month_and_the_day(log):
    year = datetime.now(UTC).year
    log.add("december", AuditAction.SESSION_LOGIN, cli="x", at=utc(year, 12, 5))
    log.add("the-12th", AuditAction.SESSION_LOGIN, cli="x", at=utc(year, 11, 12))
    log.add("neither", AuditAction.SESSION_LOGIN, cli="x", at=utc(year, 11, 20))
    log.add("old-dec", AuditAction.SESSION_LOGIN, cli="x", at=utc(year - 1, 12, 20))
    log.add("too-old", AuditAction.SESSION_LOGIN, cli="x", at=utc(year - 5, 12, 20))
    log.add(
        "target",
        AuditAction.SETTINGS_UPDATE,
        cli="x",
        at=utc(year, 11, 20),
        target_type="setting",
        target_id=12,
    )

    # Every December, every 12th, and what is *about* number 12.
    assert log.search("12") == {"december", "the-12th", "old-dec", "target"}
    assert log.search("20") == {"neither", "old-dec", "target"}
    # Together with another word, both have to hit.
    assert log.search("12 entrou") == {"december", "the-12th", "old-dec"}
    assert log.search("12 tirou") == set()


def test_a_year_and_a_year_month(log):
    year = datetime.now(UTC).year
    log.add("this", AuditAction.SESSION_LOGIN, cli="x", at=utc(year, 12, 5))
    log.add("november", AuditAction.SESSION_LOGIN, cli="x", at=utc(year, 11, 5))
    log.add("last", AuditAction.SESSION_LOGIN, cli="x", at=utc(year - 1, 12, 5))

    assert log.search(str(year)) == {"this", "november"}
    assert log.search(f"{year}-12") == {"this"}
    assert log.search(f"{year}-11") == {"november"}


def test_a_date_still_being_typed_finds_the_days_it_can_still_become(log):
    year = datetime.now(UTC).year
    log.add("this", AuditAction.SESSION_LOGIN, cli="x", at=utc(year, 12, 5))
    log.add("last", AuditAction.SESSION_LOGIN, cli="x", at=utc(year - 1, 12, 5))
    log.add("other", AuditAction.SESSION_LOGIN, cli="x", at=utc(year, 12, 6))

    assert log.search("05/12/") == {"this", "last"}
    assert log.search("05/12/2") == {"this", "last"}
    assert log.search("05/12/20") == {"this", "last"}
    assert log.search(f"05/12/{year}") == {"this"}
    assert log.search("05/12/19") == set()


def test_the_lisbon_day_decides_not_the_utc_day(log):
    # 23:30 UTC on 1 July is 00:30 on 2 July in Lisbon (summer time).
    log.add("night", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 7, 1, 23, 30))
    # 22:59 UTC is still the 1st (23:59); 23:00 UTC is already the 2nd (00:00).
    log.add("late", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 7, 1, 22, 59))
    log.add("edge", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 7, 1, 23, 0))

    assert log.search("01/07/2026") == {"late"}
    assert log.search("02/07/2026") == {"night", "edge"}


def test_the_clock_change_days(log):
    log.add(
        "mar-before", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 3, 29, 22, 59)
    )
    log.add("mar-after", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 3, 29, 23, 0))
    log.add(
        "oct-before", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 10, 24, 22, 59)
    )
    log.add(
        "oct-after", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 10, 24, 23, 0)
    )
    log.add(
        "oct-late", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 10, 25, 23, 59)
    )

    assert log.search("29/03/2026") == {"mar-before"}
    assert log.search("30/03/2026") == {"mar-after"}
    assert log.search("24/10/2026") == {"oct-before"}
    assert log.search("25/10/2026") == {"oct-after", "oct-late"}


def test_a_date_word_matches_dates_only(log):
    """``2026-12-05`` is not also looked for inside the text of ``detail``."""
    log.add(
        "text",
        AuditAction.SETTINGS_UPDATE,
        actor=None,
        cli="x",
        at=utc(2026, 1, 1),
        detail={"key": "2026-12-05"},
    )

    assert log.search("2026-12-05") == set()


# --- fields (``campo=valor``) ---------------------------------------------------------


def test_parse_fields_quotes_and_aliases():
    terms, waiting = audit_search.parse(
        'data=05-12-2026 hora=12:12 quem="ana costa" vps'
    )
    assert terms == [
        audit_search.Term("date", "05-12-2026"),
        audit_search.Term("time", "12:12"),
        audit_search.Term("who", "ana costa"),
        audit_search.Term(None, "vps"),
    ]
    assert waiting is False
    assert audit_search.parse("DATE:5/12 Time=1")[0] == [
        audit_search.Term("date", "5/12"),
        audit_search.Term("time", "1"),
    ]
    # A time is not a field: nothing before the colon is a word.
    assert audit_search.parse("12:30")[0] == [audit_search.Term(None, "1230")]
    # A quoted phrase with no field is one word with a space in it.
    assert audit_search.parse('"maria silva"')[0] == [
        audit_search.Term(None, "maria silva")
    ]
    assert audit_search.parse("acao=Ação")[0] == [audit_search.Term("action", "acao")]


def test_a_field_with_no_value_yet_is_ignored_not_an_error():
    assert audit_search.parse("data=") == ([], True)
    # ... but a value with nothing usable in it is a value that matches nothing.
    assert audit_search.parse("data=abc")[0] == [audit_search.Term("date", "")]
    assert audit_search.parse('quem=""') == ([], True)
    terms, waiting = audit_search.parse("vps hora=")
    assert terms == [audit_search.Term(None, "vps")] and waiting is True


def test_an_unknown_field_is_refused():
    with pytest.raises(audit_search.SearchError) as caught:
        audit_search.parse("foo=bar")
    assert caught.value.code == "query_field_unknown"


@pytest.mark.parametrize(
    ("value", "bounds"),
    [
        ("12:12", (732, 732)),
        ("12", (720, 779)),
        ("07", (420, 479)),
        ("12:00..13:30", (720, 810)),
        ("12..13", (720, 839)),
        ("18..", (1080, 1439)),
        ("..06", (0, 419)),
        ("23:00..01:00", (1380, 60)),
        ("21:00-21:59", (1260, 1319)),
        ("21-22", (1260, 1379)),
        ("18-", (1080, 1439)),
        ("-06", (0, 419)),
    ],
)
def test_time_bounds(value, bounds):
    assert audit_search.time_bounds(value) == bounds


@pytest.mark.parametrize(
    "value", ["25", "12:60", "1:2", "a", "..", "-", "1..2..3", "1-2-3", "12:"]
)
def test_a_time_that_is_not_one(value):
    assert audit_search.time_bounds(value) is None


def test_the_minute_of_the_day_in_lisbon():
    minute = audit_search.lisbon_minute_of_day
    assert minute(utc(2026, 12, 5, 12, 12)) == 732  # winter: same as UTC
    assert minute(utc(2026, 7, 1, 11, 12)) == 732  # summer: one hour ahead
    # The clocks go forward at 01:00 UTC on 29 March, back at 01:00 UTC on 25 October.
    assert minute(utc(2026, 3, 29, 0, 59)) == 59
    assert minute(utc(2026, 3, 29, 1, 0)) == 120
    assert minute(utc(2026, 10, 25, 0, 59)) == 119
    assert minute(utc(2026, 10, 25, 1, 0)) == 60


def test_date_field_values():
    today = date(2026, 12, 5)
    day = audit_search.date_value_ranges("05-12-2026", today)
    assert day == audit_search.date_value_ranges("05/12/2026", today)
    assert day == audit_search.date_value_ranges("2026-12-05", today)
    assert day == [(utc(2026, 12, 5, 0), utc(2026, 12, 6, 0))]
    # A range takes in all of both ends.
    assert audit_search.date_value_ranges("05/12/2026..07/12/2026", today) == [
        (utc(2026, 12, 5, 0), utc(2026, 12, 8, 0))
    ]
    assert audit_search.date_value_ranges("07-12-2026..05-12-2026", today) == [
        (utc(2026, 12, 5, 0), utc(2026, 12, 8, 0))
    ]
    assert audit_search.date_value_ranges("10/2026..12/2026", today) == [
        (utc(2026, 10, 1, 0) - timedelta(hours=1), utc(2027, 1, 1, 0))
    ]
    assert audit_search.date_value_ranges("..05/12/2026", today) == [
        (None, utc(2026, 12, 6, 0))
    ]
    assert audit_search.date_value_ranges("05/12/2026..", today) == [
        (utc(2026, 12, 5, 0), None)
    ]
    # With no year, the same days in every year of the log.
    assert len(audit_search.date_value_ranges("5/12..7/12", today)) == 3
    # Nothing there: matches nothing.
    for bad in ["31/02/2026", "5/12..07/12/2026", "..", "1/2/3/4", "05/12/2026..x"]:
        assert audit_search.date_value_ranges(bad, today) == [], bad


def test_the_date_field(log):
    log.add("a", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 12, 5, 10))
    log.add("b", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 12, 7, 23, 30))
    log.add("c", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 12, 9, 10))
    log.add(
        "text",
        AuditAction.SETTINGS_UPDATE,
        cli="x",
        at=utc(2026, 1, 1),
        detail={"key": "05122026"},
    )

    assert log.search("data=05-12-2026") == {"a"}
    assert log.search("date=2026-12-05") == {"a"}
    assert log.search("data=05/12/2026..07/12/2026") == {"a", "b"}
    assert log.search("data=..07/12/2026") >= {"a", "b", "text"}
    assert log.search("data=08/12/2026..") == {"c"}
    # The field looks at dates only: 12 is not looked for in the details.
    assert log.search("data=12/2026") == {"a", "b", "c"}
    assert log.search("data=31/02/2026") == set()
    assert log.search("data=abc") == set()


def test_the_time_field(log):
    log.add("winter", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 12, 5, 12, 12))
    log.add("summer", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 7, 1, 11, 12))
    log.add(
        "summer-utc", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 7, 1, 12, 12)
    )
    log.add("late", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 12, 5, 23, 30))
    log.add("early", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 12, 5, 0, 30))

    # 12:12 in Lisbon, in winter and in summer; 12:12 UTC in July is 13:12 there.
    assert log.search("hora=12:12") == {"winter", "summer"}
    assert log.search("time=12") == {"winter", "summer"}
    assert log.search("hora=13") == {"summer-utc"}
    assert log.search("hora=12:00..13:30") == {"winter", "summer", "summer-utc"}
    assert log.search("hora=23:00..01:00") == {"late", "early"}
    assert log.search("hora=12:00-13:30") == {"winter", "summer", "summer-utc"}
    assert log.search("hora=12:12-12:12") == {"winter", "summer"}
    assert log.search("time=23:00-23:59") == {"late"}
    assert log.search("hora=18..") == {"late"}
    assert log.search("hora=..01") == {"early"}
    assert log.search("hora=25") == set()
    # With a date: that time on that day.
    assert log.search("data=05/12/2026 hora=12") == {"winter"}


def test_the_clock_change_hours(log):
    log.add("march", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 3, 29, 1, 0))
    log.add(
        "oct-first", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 10, 25, 0, 30)
    )
    log.add(
        "oct-second", AuditAction.SESSION_LOGIN, cli="x", at=utc(2026, 10, 25, 1, 30)
    )

    # 01:00 UTC on 29 March is 02:00 in Lisbon (01:xx never happens that day).
    assert log.search("hora=02:00") == {"march"}
    assert log.search("data=29/03/2026 hora=01") == set()
    # The hour from 01:00 to 02:00 happens twice on 25 October.
    assert log.search("data=25/10/2026 hora=01") == {"oct-first", "oct-second"}


def test_who_and_to_whom_are_told_apart(log):
    maria = make_user(log.db, "maria@example.com", name="Maria Silva")
    boss = make_staff(log.db, "boss@example.com", Department.TECH, name="Boss Zed")
    log.add("by-maria", AuditAction.SESSION_LOGIN, actor=maria)
    log.add(
        "to-maria",
        AuditAction.ACCESS_GRANT,
        actor=boss,
        target_type="user",
        target_id=maria.id,
        detail={"department": "mesa"},
    )
    log.add(
        "cli",
        AuditAction.ACCESS_GRANT,
        cli="op",
        target_type="user",
        target_id=maria.id,
    )

    assert log.search("maria") == {"by-maria", "to-maria", "cli"}
    assert log.search("quem=maria") == {"by-maria"}
    assert log.search("by=SILVA") == {"by-maria"}
    assert log.search("para=maria") == {"to-maria", "cli"}
    assert log.search("to=maria") == {"to-maria", "cli"}
    assert log.search("quem=boss para=maria") == {"to-maria"}
    assert log.search("quem=vps") == {"cli"}
    assert log.search(f"para={maria.id}") == {"to-maria", "cli"}
    assert log.search('quem="maria silva"') == {"by-maria"}
    assert log.search('quem="maria x"') == set()
    # The details are not a person.
    assert log.search("quem=mesa") == set()


def test_the_action_and_detail_fields(log):
    boss = make_staff(log.db, "boss@example.com", Department.TECH, name="Mandato Zed")
    log.add(
        "revoke",
        AuditAction.ACCESS_REVOKE,
        actor=boss,
        target_type="user",
        target_id=995,
        detail={"department": "mesa", "reason": "Fim do mandato"},
    )
    log.add("login", AuditAction.SESSION_LOGIN, actor=boss)

    assert log.search("acao=tirou") == {"revoke"}
    assert log.search("action=session.login") == {"login"}
    assert log.search("acao=mandato") == set()  # that is not an action
    assert log.search("detalhe=mandato") == {"revoke"}  # nor is the name in the details
    assert log.search("detail=evento") == {"revoke"}
    assert log.search("mandato") == {"revoke", "login"}  # free: the name or the detail


def test_a_field_with_no_value_yet_shows_everything(log):
    log.add("one", AuditAction.SESSION_LOGIN, cli="x")

    assert "one" in log.search("data=")
    assert log.search("data= vps") == {"one"}


def test_an_unknown_field_is_a_422(log):
    response = log.client.post(SEARCH_URL, json={"q": "foo=bar"})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "query_field_unknown"


# --- names --------------------------------------------------------------------------


def test_search_by_the_name_of_who_did_it_ignoring_case_and_accents(log):
    tomas = make_staff(
        log.db, "tomas@example.com", Department.MESA, name="Tomás Ribeiro"
    )
    log.add("by-tomas", AuditAction.SESSION_LOGIN, actor=tomas)
    log.add("by-cli", AuditAction.SESSION_LOGIN, cli="op")

    assert log.search("tomas") == {"by-tomas"}
    assert log.search("TOMÁS") == {"by-tomas"}
    assert log.search("ribei") == {"by-tomas"}


def test_search_by_the_name_of_who_it_was_done_to(log):
    maria = make_user(log.db, "maria@example.com", name="Maria Conceição")
    other = make_user(log.db, "other@example.com", name="Outra Pessoa")
    log.add(
        "to-maria",
        AuditAction.ACCESS_GRANT,
        actor=None,
        cli="op",
        target_type="user",
        target_id=maria.id,
        detail={"department": "mesa"},
    )
    log.add(
        "to-other",
        AuditAction.ACCESS_GRANT,
        cli="op",
        target_type="user",
        target_id=other.id,
        detail={"department": "mesa"},
    )

    assert log.search("conceicao") == {"to-maria"}
    # The number of an unrelated ``target_type`` is not a user.
    log.add(
        "setting",
        AuditAction.SETTINGS_UPDATE,
        cli="op",
        target_type="setting",
        target_id=maria.id,
    )
    assert log.search("maria") == {"to-maria"}


def test_a_name_and_a_word_must_both_match(log):
    maria = make_user(log.db, "maria@example.com", name="Maria Silva")
    log.add(
        "grant",
        AuditAction.ACCESS_GRANT,
        cli="op",
        target_type="user",
        target_id=maria.id,
    )
    log.add(
        "revoke",
        AuditAction.ACCESS_REVOKE,
        cli="op",
        target_type="user",
        target_id=maria.id,
    )

    assert log.search("maria") == {"grant", "revoke"}
    assert log.search("maria deu") == {"grant"}
    assert log.search("maria tirou") == {"revoke"}
    assert log.search("maria zzz") == set()


def test_emails_are_never_searched(log):
    maria = make_user(log.db, "maria.secreta@example.com", name="Maria Silva")
    log.add(
        "grant",
        AuditAction.ACCESS_GRANT,
        cli="op",
        target_type="user",
        target_id=maria.id,
    )

    assert log.search("secreta") == set()
    assert log.search("maria.secreta@example.com") == set()


# --- actions and command lines ------------------------------------------------------


def test_search_by_the_words_the_screen_uses_for_an_action(log):
    boss = make_staff(log.db, "boss@example.com", Department.TECH, name="Boss Zed")
    log.add("grant", AuditAction.ACCESS_GRANT, actor=boss)
    log.add("revoke", AuditAction.ACCESS_REVOKE, actor=boss)
    log.add("login", AuditAction.SESSION_LOGIN, actor=boss)
    log.add("failed", AuditAction.SESSION_LOGIN_FAILED, actor=boss)
    log.add("read", AuditAction.SENSITIVE_READ, actor=boss)

    assert log.search("deu") == {"grant"}
    assert log.search("tir") == {"revoke"}
    assert log.search("entrou") == {"login"}
    assert log.search("errou") == {"failed"}
    assert log.search("nif") == {"read"}
    assert log.search("access.grant") == {"grant"}
    assert log.search("acesso") == {"grant", "revoke"}


def test_search_for_the_commands_of_the_vps(log):
    ana = make_staff(log.db, "ana@example.com", Department.MESA, name="Ana Costa")
    log.add("cli", AuditAction.ACCESS_GRANT, cli="deploy", detail={"operator": "Diogo"})
    log.add("person", AuditAction.ACCESS_GRANT, actor=ana)

    assert log.search("comando") == {"cli"}
    assert log.search("vps") == {"cli"}
    assert log.search("vps deu") == {"cli"}
    # The label of a command line (the server user) is not searched ...
    assert log.search("deploy") == set()
    # ... but the operator that ``detail`` names is.
    assert log.search("diogo") == {"cli"}


# --- the details --------------------------------------------------------------------


def test_search_inside_the_details(log):
    log.add(
        "revoke",
        AuditAction.ACCESS_REVOKE,
        cli="op",
        target_type="user",
        target_id=999,
        detail={"department": "marketing", "reason": "Fim do mandato"},
    )
    log.add(
        "setting",
        AuditAction.SETTINGS_UPDATE,
        cli="op",
        detail={"key": "sales_open", "old": False, "new": True},
    )

    assert log.search("mandato") == {"revoke"}
    assert log.search("MANDATO fim") == {"revoke"}
    assert log.search("sales_open") == {"setting"}
    assert log.search("marketing") == {"revoke"}


def test_a_department_is_found_by_the_name_the_screen_shows(log):
    log.add(
        "mesa",
        AuditAction.ACCESS_GRANT,
        cli="op",
        target_type="user",
        target_id=998,
        detail={"department": "mesa"},
    )
    log.add(
        "tech",
        AuditAction.ACCESS_GRANT,
        cli="op",
        target_type="user",
        target_id=997,
        detail={"department": "tech"},
    )

    # "evento" is only in the label ("Mesa do evento"), not in the code.
    assert log.search("evento") == {"mesa"}


def test_search_by_the_number_of_what_it_was_about(log):
    log.add(
        "seven",
        AuditAction.SETTINGS_UPDATE,
        cli="op",
        target_type="setting",
        target_id=77,
    )
    log.add(
        "eight",
        AuditAction.SETTINGS_UPDATE,
        cli="op",
        target_type="setting",
        target_id=88,
    )

    assert log.search("77") == {"seven"}


def test_accents_in_the_details_are_ignored(log, db_session):
    if db_session.bind.dialect.name == "sqlite":
        pytest.skip(
            "SQLite keeps JSON as \\u escapes; accents are folded on PostgreSQL"
        )
    log.add(
        "revoke",
        AuditAction.ACCESS_REVOKE,
        cli="op",
        target_type="user",
        target_id=996,
        detail={"department": "mesa", "reason": "Saída da comissão"},
    )

    assert log.search("saida") == {"revoke"}
    assert log.search("COMISSÃO") == {"revoke"}


def test_wildcards_and_quotes_are_plain_text(log):
    log.add("odd", AuditAction.SETTINGS_UPDATE, cli="op", detail={"key": "100_done"})
    log.add("plain", AuditAction.SETTINGS_UPDATE, cli="op", detail={"key": "100xdone"})

    assert log.search("100%_done") == {"odd"}  # "%" is dropped, "_" is plain text
    assert log.search("100_d") == {"odd"}
    assert log.search("'; drop table users; --") == set()


def test_punctuation_in_a_word_is_plain_text_on_every_database(log):
    """PostgreSQL matches the details with a pattern: a ``.`` or a ``-`` typed must
    stay what it is, not become a wildcard or a range."""
    log.add("dot", AuditAction.SETTINGS_UPDATE, cli="op", detail={"key": "a.b"})
    log.add("any", AuditAction.SETTINGS_UPDATE, cli="op", detail={"key": "axb"})
    log.add("dash", AuditAction.SETTINGS_UPDATE, cli="op", detail={"key": "x-y"})
    log.add("slash", AuditAction.SETTINGS_UPDATE, cli="op", detail={"key": "p/q"})

    assert log.search("a.b") == {"dot"}
    assert log.search("x-y") == {"dash"}
    assert log.search("p/q") == {"slash"}
    assert log.search("detalhe=a.b") == {"dot"}
    # Unbalanced brackets and the like never reach the pattern.
    assert log.search("[a") == log.search("a")
    assert log.search("(a|b") == log.search("ab")


# --- paging and filters -------------------------------------------------------------


def test_one_character_is_enough(log):
    """The screen searches as the person types, from the first letter."""
    log.add(
        "seven",
        AuditAction.SETTINGS_UPDATE,
        cli="op",
        target_type="setting",
        target_id=7,
    )
    log.add(
        "eight",
        AuditAction.SETTINGS_UPDATE,
        cli="op",
        target_type="setting",
        target_id=8,
    )
    log.add("key", AuditAction.SETTINGS_UPDATE, cli="op", detail={"key": "zebra"})

    assert log.search("7") == {"seven"}
    assert log.search("z") == {"key"}


def test_the_search_pages_like_the_list(log):
    for index in range(5):
        log.add(
            f"e{index}", AuditAction.SETTINGS_UPDATE, cli="op", detail={"key": "paging"}
        )

    first = log.client.post(SEARCH_URL, json={"q": "paging", "limit": 2}).json()
    assert (
        len(first["items"]) == 2 and first["next_before_id"] == first["items"][-1]["id"]
    )
    second = log.client.post(
        SEARCH_URL,
        json={"q": "paging", "limit": 2, "before_id": first["items"][-1]["id"]},
    ).json()
    assert [item["id"] for item in second["items"]] == [
        log.ids["e2"],
        log.ids["e1"],
    ]
    last = log.client.post(
        SEARCH_URL,
        json={"q": "paging", "limit": 2, "before_id": second["items"][-1]["id"]},
    ).json()
    assert [item["id"] for item in last["items"]] == [log.ids["e0"]]
    assert last["next_before_id"] is None


def test_the_search_combines_with_the_filters(log):
    ana = make_staff(log.db, "ana@example.com", Department.MESA, name="Ana Costa")
    bia = make_staff(log.db, "bia@example.com", Department.MESA, name="Bia Costa")
    log.add("ana-in", AuditAction.SESSION_LOGIN, actor=ana)
    log.add("ana-set", AuditAction.SETTINGS_UPDATE, actor=ana)
    log.add("bia-in", AuditAction.SESSION_LOGIN, actor=bia)

    assert log.search("costa") == {"ana-in", "ana-set", "bia-in"}
    assert log.search("costa", action="session.login") == {"ana-in", "bia-in"}
    assert log.search("costa", actor_user_id=ana.id) == {"ana-in", "ana-set"}
    assert log.search("costa", action="session.login", actor_user_id=ana.id) == {
        "ana-in"
    }


def test_took_too_long_reads_the_cancel_code():
    class CancelledError(Exception):
        orig = type("Orig", (), {"pgcode": "57014"})()

    class OtherError(Exception):
        orig = type("Orig", (), {"pgcode": "23505"})()

    assert audit_search.took_too_long(CancelledError())
    assert not audit_search.took_too_long(OtherError())
    assert not audit_search.took_too_long(ValueError("no orig"))


def test_a_search_that_runs_too_long_is_cut_short(log, db_session, monkeypatch):
    from sqlalchemy import text

    if db_session.bind.dialect.name != "postgresql":
        pytest.skip("the time limit is a PostgreSQL setting")
    monkeypatch.setattr(audit_search, "SEARCH_TIME_LIMIT_MS", 100)
    monkeypatch.setattr(
        audit_search,
        "conditions",
        lambda db, q: [text("(select pg_sleep(1)) is not null")],
    )

    response = log.client.post(SEARCH_URL, json={"q": "abc"})

    assert response.status_code == status.HTTP_503_SERVICE_UNAVAILABLE
    assert response.json()["detail"]["code"] == "search_too_slow"
    # The connection is usable afterwards.
    monkeypatch.undo()
    assert log.client.post(SEARCH_URL, json={"q": "abc"}).status_code == 200


# --- refusals -----------------------------------------------------------------------


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"q": ""},
        {"q": "x" * 101},
        {"q": "ab", "limit": 0},
        {"q": "ab", "limit": 101},
        {"q": "ab", "before_id": 0},
        {"q": "ab", "surprise": 1},
    ],
)
def test_a_malformed_request_is_refused(log, body):
    response = log.client.post(SEARCH_URL, json=body)
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_text_with_nothing_to_search_says_so(log):
    response = log.client.post(SEARCH_URL, json={"q": "!! ??"})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "query_invalid"


def test_too_many_words_say_so(log):
    response = log.client.post(SEARCH_URL, json={"q": " ".join(["ab"] * 9)})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "query_invalid"


def test_only_audit_readers_can_search(auth_client, db_session):
    _as(auth_client, db_session, "tes@example.com", Department.TESOUREIRO)

    response = auth_client.post(SEARCH_URL, json={"q": "ab"})

    assert response.status_code == status.HTTP_403_FORBIDDEN


def test_the_search_needs_a_session(auth_client):
    response = auth_client.post(SEARCH_URL, json={"q": "ab"})

    assert response.status_code in (
        status.HTTP_401_UNAUTHORIZED,
        status.HTTP_403_FORBIDDEN,
    )


def test_the_search_is_limited_per_account(log):
    limit = settings.RATE_LIMIT_ADMIN_AUDIT_SEARCH_PER_MINUTE

    codes = [
        log.client.post(SEARCH_URL, json={"q": "abc"}).status_code
        for _ in range(limit + 1)
    ]

    assert codes[:limit] == [status.HTTP_200_OK] * limit
    assert codes[limit] == status.HTTP_429_TOO_MANY_REQUESTS

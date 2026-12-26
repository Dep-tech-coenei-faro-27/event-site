"""The programme of the event: public to read, kept from the panel with
``content.agenda`` (President, Tech, Marketing and Mesa)."""

import importlib.util
from io import BytesIO
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import status
from sqlalchemy import func, select

from app.domains.admin.permissions import Department
from app.domains.content import images
from app.domains.content.models import ContentItem, MediaAsset
from tests.admin_helpers import unconfirm
from tests.test_admin_partners import actions, media_count, picture, staff_in
from tests.test_admin_team import tagged

URL = "/api/content/agenda"
ADMIN_URL = "/api/admin/content/agenda"
MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic/versions/a8c4e1f7b3d9_import_the_programme_of_the_event.py"
)
ICONS_MIGRATION = MIGRATION.with_name("b7d2e9f4a1c6_give_each_activity_its_icon.py")
EDITORS = (
    Department.PRESIDENTE,
    Department.TECH,
    Department.MARKETING,
    Department.MESA,
)


def activity(**over) -> dict:
    data = {
        "day": "sexta",
        "start": "10:00",
        "end": "11:00",
        "title": "Palestra de abertura",
        "kind": "Palestra",
        "category": "palestras",
    }
    data.update(over)
    return {name: value for name, value in data.items() if value is not None}


def add(client, *, image=None, **over):
    files = None if image is None else {"image": ("a.webp", image, "image/webp")}
    return client.post(ADMIN_URL, data=activity(**over), files=files)


def change(client, session_id, *, image=None, **over):
    files = None if image is None else {"image": ("a.webp", image, "image/webp")}
    return client.put(f"{ADMIN_URL}/{session_id}", data=activity(**over), files=files)


def shown(client) -> list[dict]:
    return client.get(URL).json()["sessions"]


def code(response) -> str:
    return response.json()["detail"]["code"]


def test_anyone_reads_the_empty_programme_without_a_session(auth_client):
    response = auth_client.get(URL)

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == {"sessions": []}
    assert response.headers["cache-control"] == "no-cache"


@pytest.mark.parametrize("department", EDITORS)
def test_who_keeps_the_programme(auth_client, db_session, department):
    staff_in(auth_client, db_session, department)

    assert auth_client.get(ADMIN_URL).status_code == status.HTTP_200_OK
    assert add(auth_client).status_code == status.HTTP_201_CREATED


@pytest.mark.parametrize("department", [d for d in Department if d not in EDITORS])
def test_the_other_departments_do_not(auth_client, db_session, department):
    staff_in(auth_client, db_session, department)

    assert auth_client.get(ADMIN_URL).status_code == status.HTTP_403_FORBIDDEN
    assert add(auth_client).status_code == status.HTTP_403_FORBIDDEN


def test_changing_the_programme_asks_for_the_password_again(auth_client, db_session):
    staff_in(auth_client, db_session)
    session_id = add(auth_client).json()["id"]
    unconfirm(db_session)

    for response in (
        add(auth_client),
        change(auth_client, session_id, title="Outra"),
        auth_client.delete(f"{ADMIN_URL}/{session_id}"),
    ):
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert code(response) == "reauth_required"


def test_an_activity_shows_at_once_with_whole_dates(auth_client, db_session):
    staff_in(auth_client, db_session)

    added = add(
        auth_client,
        title="  Abertura   do encontro ",
        start="9:00",
        location="Auditório 1",
        speaker="Ana Silva",
        company="Empresa X",
    )

    assert added.status_code == status.HTTP_201_CREATED, added.text
    assert added.json()["start"] == "09:00"
    assert shown(auth_client) == [
        {
            "id": "sex-0900-abertura-do-encontro",
            "day": "sexta",
            "start": "2027-04-02T09:00",
            "end": "2027-04-02T11:00",
            "title": "Abertura do encontro",
            "kind": "Palestra",
            "category": "palestras",
            "location": "Auditório 1",
            "speaker": "Ana Silva",
            "company": "Empresa X",
            "announce": None,
            "paid": False,
            "icon": None,
            "image_url": None,
        }
    ]


@pytest.mark.parametrize(
    "day,start,end,expected",
    [
        # a night that goes past midnight
        ("quinta", "22:00", "04:00", ("2027-04-01T22:00", "2027-04-02T04:00")),
        # after midnight it is still the night of the chosen day
        ("sexta", "00:00", "04:00", ("2027-04-03T00:00", "2027-04-03T04:00")),
        ("sabado", "23:00", "06:00", ("2027-04-03T23:00", "2027-04-04T06:00")),
        ("domingo", "17:00", None, ("2027-04-04T17:00", None)),
        # early in the morning of the night of the day
        ("sexta", "05:00", "08:00", ("2027-04-03T05:00", "2027-04-03T08:00")),
    ],
)
def test_the_dates_of_a_day(auth_client, db_session, day, start, end, expected):
    staff_in(auth_client, db_session)

    assert add(auth_client, day=day, start=start, end=end).status_code == 201
    [session] = shown(auth_client)

    assert (session["day"], session["start"], session["end"]) == (day, *expected)


@pytest.mark.parametrize(
    "over,expected",
    [
        ({"start": "24:00"}, "agenda_time_invalid"),
        ({"start": "dez"}, "agenda_time_invalid"),
        ({"end": "11h"}, "agenda_time_invalid"),
        ({"start": "11:00", "end": "10:00"}, "agenda_end_invalid"),
        ({"start": "11:00", "end": "11:00"}, "agenda_end_invalid"),
        ({"start": "22:00", "end": "06:01"}, "agenda_end_invalid"),
        # the same time twice is not a whole day
        ({"start": "06:00", "end": "06:00"}, "agenda_end_invalid"),
        # after midnight already: it cannot go round to the following day
        ({"start": "05:00", "end": "04:00"}, "agenda_end_invalid"),
        ({"day": "domingo", "start": "01:00", "end": None}, "agenda_day_invalid"),
        ({"title": "  "}, "agenda_title_invalid"),
        ({"title": "a" * 101}, "agenda_title_invalid"),
        ({"kind": "a" * 31}, "agenda_kind_invalid"),
        ({"location": "a" * 81}, "agenda_location_invalid"),
        ({"speaker": "Ana‮"}, "agenda_speaker_invalid"),
        ({"announce": "a" * 81}, "agenda_announce_invalid"),
    ],
)
def test_what_is_refused(auth_client, db_session, over, expected):
    staff_in(auth_client, db_session)

    response = add(auth_client, **over)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert code(response) == expected
    assert shown(auth_client) == []


@pytest.mark.parametrize("over", [{"day": "segunda"}, {"category": "outra"}])
def test_the_day_and_the_category_are_those_of_the_page(auth_client, db_session, over):
    staff_in(auth_client, db_session)

    assert add(auth_client, **over).status_code == 422


def test_by_time_and_at_the_same_time_as_added(auth_client, db_session):
    staff_in(auth_client, db_session)

    add(auth_client, day="sabado", start="09:00", end=None, title="Sábado")
    add(auth_client, start="21:30", end=None, title="Peddy Paper")
    add(auth_client, start="21:30", end=None, title="Rally Tascas")
    add(auth_client, start="00:00", end=None, title="Discoteca")
    add(auth_client, day="quinta", start="16:00", end=None, title="Chegada")

    assert [s["title"] for s in shown(auth_client)] == [
        "Chegada",
        "Peddy Paper",
        "Rally Tascas",
        "Discoteca",
        "Sábado",
    ]
    listed = auth_client.get(ADMIN_URL).json()["items"]
    assert [s["title"] for s in listed] == [s["title"] for s in shown(auth_client)]


def test_the_company_is_of_the_speaker(auth_client, db_session):
    staff_in(auth_client, db_session)

    add(auth_client, company="Empresa X")

    assert shown(auth_client)[0]["company"] is None


def test_a_moment_has_no_speaker(auth_client, db_session):
    staff_in(auth_client, db_session)

    add(auth_client, category="encontro", speaker="Ana", announce="A anunciar")

    [session] = shown(auth_client)
    assert (session["speaker"], session["announce"]) == (None, None)


def test_the_text_for_no_speaker_goes_only_without_one(auth_client, db_session):
    staff_in(auth_client, db_session)
    session_id = add(auth_client, announce="Surpresa", speaker="Ana").json()["id"]

    assert shown(auth_client)[0]["announce"] is None
    change(auth_client, session_id, announce="Surpresa")
    assert shown(auth_client)[0]["announce"] == "Surpresa"


def test_a_hidden_activity_stays_in_the_panel_only(auth_client, db_session):
    staff_in(auth_client, db_session)

    add(auth_client, hidden="true", paid="true")

    assert shown(auth_client) == []
    [listed] = auth_client.get(ADMIN_URL).json()["items"]
    assert (listed["hidden"], listed["paid"]) == (True, True)


def test_the_image_is_kept_without_its_metadata(auth_client, db_session):
    staff_in(auth_client, db_session)

    url = add(auth_client, image=tagged()).json()["image_url"]

    served = auth_client.get(url).content
    assert b"Segredo" not in served
    assert shown(auth_client)[0]["image_url"] == url


def test_changing_an_activity_keeps_its_id(auth_client, db_session):
    staff_in(auth_client, db_session)
    session_id = add(auth_client, image=picture()).json()["id"]
    [before] = shown(auth_client)

    moved = change(auth_client, session_id, day="sabado", title="Outro título")

    assert moved.status_code == status.HTTP_200_OK
    [after] = shown(auth_client)
    assert after["id"] == before["id"]  # what people saved stays saved
    assert (after["day"], after["title"]) == ("sabado", "Outro título")
    assert after["image_url"] == before["image_url"]

    change(auth_client, session_id, image=picture("blue"))
    assert shown(auth_client)[0]["image_url"] != before["image_url"]
    assert media_count(db_session) == 1

    change(auth_client, session_id, remove_image="true")
    assert shown(auth_client)[0]["image_url"] is None
    assert media_count(db_session) == 0


def test_saving_the_same_activity_records_nothing(auth_client, db_session):
    staff_in(auth_client, db_session)
    session_id = add(auth_client, image=picture()).json()["id"]

    change(auth_client, session_id, image=picture())

    assert [a for a, _, _ in actions(db_session)] == ["content.agenda_add"]


def test_two_activities_alike_have_different_ids(auth_client, db_session):
    staff_in(auth_client, db_session)

    for _ in range(3):
        add(auth_client)

    assert [s["id"] for s in shown(auth_client)] == [
        "sex-1000-palestra-de-abertura",
        "sex-1000-palestra-de-abertura-2",
        "sex-1000-palestra-de-abertura-3",
    ]


def test_removing(auth_client, db_session):
    staff_in(auth_client, db_session)
    session_id = add(auth_client, image=picture()).json()["id"]

    assert auth_client.delete(f"{ADMIN_URL}/{session_id}").status_code == 204

    assert shown(auth_client) == []
    assert media_count(db_session) == 0
    for response in (
        auth_client.delete(f"{ADMIN_URL}/{session_id}"),
        change(auth_client, session_id),
    ):
        assert response.status_code == status.HTTP_404_NOT_FOUND
        assert code(response) == "agenda_session_not_found"


def test_the_log_says_what_and_never_who_speaks(auth_client, db_session):
    staff_in(auth_client, db_session)
    session_id = add(auth_client, speaker="Ana Silva").json()["id"]
    change(auth_client, session_id, speaker="Rui Costa")
    auth_client.delete(f"{ADMIN_URL}/{session_id}")

    logged = actions(db_session)

    said = {"day": "sexta", "start": "10:00", "title": "Palestra de abertura"}
    assert [(a, d) for a, _, d in logged] == [
        ("content.agenda_add", said),
        ("content.agenda_update", {**said, "changed": ["speaker"]}),
        ("content.agenda_remove", said),
    ]


def load(path: Path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


def test_the_migration_imports_the_programme_and_can_be_undone(auth_client, db_session):
    migration = load(MIGRATION)
    connection = db_session.connection()

    with Operations.context(MigrationContext.configure(connection)):
        migration.upgrade()
        migration.upgrade()  # only when there is nothing yet

    def count(model, *where):
        return db_session.scalar(select(func.count()).select_from(model).where(*where))

    assert count(ContentItem, ContentItem.kind == "agenda") == len(migration.AGENDA)
    assert count(MediaAsset) == 1
    data = (migration.DATA / "dr-why.webp").read_bytes()
    stored = images.read_webp(BytesIO(data), strip_metadata=True)
    assert len(stored.data) == len(data)  # nothing to strip

    sessions = shown(auth_client)
    assert [s["id"] for s in sessions] == [row[0] for row in migration.AGENDA]
    assert [s["id"] for s in sessions if s["paid"]] == ["sab-2130-rally-tascas"]
    by_id = {s["id"]: s for s in sessions}
    club = by_id["sex-0000-discoteca"]
    assert (club["day"], club["start"]) == ("sexta", "2027-04-03T00:00")
    assert by_id["qui-2200-arraial"]["end"] == "2027-04-02T04:00"

    with Operations.context(MigrationContext.configure(connection)):
        migration.downgrade()

    assert count(ContentItem, ContentItem.kind == "agenda") == 0
    assert count(MediaAsset) == 0


def test_the_icon_chosen_for_no_image(auth_client, db_session):
    staff_in(auth_client, db_session)
    session_id = add(auth_client, icon="talk").json()["id"]

    assert shown(auth_client)[0]["icon"] == "talk"
    change(auth_client, session_id, icon="portrait")
    assert shown(auth_client)[0]["icon"] == "portrait"
    # a moment has no speaker card, so no silhouette
    change(auth_client, session_id, category="encontro", icon="portrait")
    assert shown(auth_client)[0]["icon"] is None
    assert actions(db_session)[-1][2]["changed"] == ["category", "icon"]
    assert (
        add(auth_client, icon="nada").status_code
        == status.HTTP_422_UNPROCESSABLE_CONTENT
    )


def test_an_activity_without_the_icon_field_still_shows(auth_client, db_session):
    """Added by the previous version while this one was being deployed."""
    staff_in(auth_client, db_session)
    add(auth_client)
    row = db_session.scalar(select(ContentItem).where(ContentItem.kind == "agenda"))
    old = {name: value for name, value in row.live.items() if name != "icon"}
    row.draft = row.live = old
    db_session.commit()

    assert shown(auth_client)[0]["icon"] is None


def test_the_migration_gives_the_icons_the_page_was_showing(auth_client, db_session):
    programme, icons = load(MIGRATION), load(ICONS_MIGRATION)
    connection = db_session.connection()

    with Operations.context(MigrationContext.configure(connection)):
        programme.upgrade()
        icons.upgrade()

    moments = {
        s["id"]: s["icon"] for s in shown(auth_client) if s["category"] == "encontro"
    }
    assert moments["qui-1600-sessao-de-boas-vindas"] == "welcome"
    assert moments["sex-1200-almoco"] == "meal"
    assert moments["sex-0000-discoteca"] == "music"
    assert moments["sab-2130-peddy-paper"] == "route"
    assert moments["sab-2130-rally-tascas"] == "toast"
    assert moments["dom-1300-tomas-banho"] == "shower"
    assert moments["dom-0900-atividades"] == "activity"
    assert None not in moments.values()
    assert all(
        s["icon"] is None for s in shown(auth_client) if s["category"] != "encontro"
    )

    with Operations.context(MigrationContext.configure(connection)):
        icons.downgrade()

    db_session.expire_all()
    rows = db_session.scalars(
        select(ContentItem).where(ContentItem.kind == "agenda")
    ).all()
    assert rows and not any("icon" in row.draft or "icon" in row.live for row in rows)

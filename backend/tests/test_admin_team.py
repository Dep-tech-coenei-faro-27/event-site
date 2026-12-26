"""The team of the site: public to read, kept from the panel with ``content.site``
(President, Tech and Marketing)."""

import importlib.util
from io import BytesIO
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import status
from PIL import Image
from sqlalchemy import func, select

from app.domains.admin.permissions import Department
from app.domains.content import images
from app.domains.content.models import ContentItem, MediaAsset
from app.domains.content.schemas import TEAM_DEPARTMENTS
from tests.admin_helpers import unconfirm
from tests.test_admin_partners import actions, add, media_count, picture, staff_in

URL = "/api/content/equipa"
ADMIN_URL = "/api/admin/content/team"
MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic/versions/f3a9c1d7e5b2_import_the_team_of_the_site.py"
)


def join(client, name="Ana", department="tecnologia", role=None, photo=None):
    data = {"name": name, "department": department}
    if role is not None:
        data["role"] = role
    files = None if photo is None else {"photo": ("a.webp", photo, "image/webp")}
    return client.post(ADMIN_URL, data=data, files=files)


def change(client, member_id, *, photo=None, **data):
    files = None if photo is None else {"photo": ("a.webp", photo, "image/webp")}
    return client.put(f"{ADMIN_URL}/{member_id}", data=data, files=files)


def people(client) -> list[tuple[str, str]]:
    return [(m["department"], m["name"]) for m in client.get(URL).json()["members"]]


def tagged(orientation: int = 1) -> bytes:
    """A WebP that says which camera took it and how it was held."""
    exif = Image.Exif()
    exif[0x0112] = orientation
    exif[0x0110] = "SegredoCam"
    return picture(exif=exif.tobytes(), xmp=b"<x>SegredoXmp</x>")


def test_anyone_reads_the_empty_team_without_a_session(auth_client):
    response = auth_client.get(URL)

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == {"departments": list(TEAM_DEPARTMENTS), "members": []}
    assert response.headers["cache-control"] == "no-cache"


@pytest.mark.parametrize(
    "department", [Department.PRESIDENTE, Department.TECH, Department.MARKETING]
)
def test_president_tech_and_marketing_keep_the_team(
    auth_client, db_session, department
):
    staff_in(auth_client, db_session, department)

    assert auth_client.get(ADMIN_URL).status_code == status.HTTP_200_OK
    assert join(auth_client).status_code == status.HTTP_201_CREATED


@pytest.mark.parametrize(
    "department",
    [
        d
        for d in Department
        if d not in (Department.PRESIDENTE, Department.TECH, Department.MARKETING)
    ],
)
def test_the_other_departments_do_not(auth_client, db_session, department):
    staff_in(auth_client, db_session, department)

    assert auth_client.get(ADMIN_URL).status_code == status.HTTP_403_FORBIDDEN
    assert join(auth_client).status_code == status.HTTP_403_FORBIDDEN


def test_changing_the_team_asks_for_the_password_again(auth_client, db_session):
    staff_in(auth_client, db_session)
    ana = join(auth_client, "Ana").json()["id"]
    unconfirm(db_session)
    order = {"departments": list(TEAM_DEPARTMENTS)}

    for response in (
        join(auth_client, "Bia"),
        change(auth_client, ana, name="X", department="direcao"),
        auth_client.put(
            f"{ADMIN_URL}/order", json={"department": "tecnologia", "ids": [ana]}
        ),
        auth_client.put(f"{ADMIN_URL}/departments", json=order),
        auth_client.delete(f"{ADMIN_URL}/{ana}"),
    ):
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert response.json()["detail"]["code"] == "reauth_required"
    assert auth_client.get(ADMIN_URL).status_code == status.HTTP_200_OK
    assert people(auth_client) == [("tecnologia", "Ana")]


def test_a_person_shows_at_once_with_or_without_a_photo(auth_client, db_session):
    staff_in(auth_client, db_session)

    plain = join(auth_client, "  Ana   Silva ", role=" Diretora ").json()
    pictured = join(auth_client, "Rui", photo=picture(size=(30, 30))).json()

    assert (plain["name"], plain["role"], plain["image_url"]) == (
        "Ana Silva",
        "Diretora",
        None,
    )
    assert auth_client.get(pictured["image_url"]).content.startswith(b"RIFF")
    assert people(auth_client) == [("tecnologia", "Ana Silva"), ("tecnologia", "Rui")]


def test_the_photo_is_kept_without_its_metadata(auth_client, db_session):
    staff_in(auth_client, db_session)
    sent = tagged()
    assert b"SegredoCam" in sent and b"SegredoXmp" in sent

    url = join(auth_client, photo=sent).json()["image_url"]
    kept = auth_client.get(url).content

    assert b"Segredo" not in kept
    with Image.open(BytesIO(kept)) as image:
        image.load()
        assert image.size == (20, 10)
        assert not image.getexif()
    # The pixels are the ones that were sent: nothing was recompressed.
    with Image.open(BytesIO(sent)) as before, Image.open(BytesIO(kept)) as after:
        assert before.tobytes() == after.tobytes()


def test_the_site_gets_no_more_than_it_shows(auth_client, db_session):
    staff_in(auth_client, db_session)
    join(auth_client, "Ana")

    shown = auth_client.get("/api/content/equipa").json()

    assert set(shown) == {"departments", "members"}
    assert set(shown["members"][0]) == {"name", "role", "department", "image_url"}


def test_what_comes_after_the_end_of_the_picture_is_dropped(auth_client, db_session):
    staff_in(auth_client, db_session)

    url = join(auth_client, photo=tagged() + b"SegredoNoFim").json()["image_url"]

    assert b"Segredo" not in auth_client.get(url).content


def test_a_photo_upright_only_by_its_metadata_is_refused(auth_client, db_session):
    staff_in(auth_client, db_session)

    response = join(auth_client, photo=tagged(orientation=6))

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "image_rotated"
    assert people(auth_client) == []


def test_a_logo_is_still_kept_exactly_as_sent(auth_client, db_session):
    staff_in(auth_client, db_session)
    sent = tagged()

    url = add(auth_client, data=sent).json()["image_url"]

    assert auth_client.get(url).content == sent


@pytest.mark.parametrize("data", [b"not an image", picture(fmt="PNG")])
def test_only_webp_photos(auth_client, db_session, data):
    staff_in(auth_client, db_session)

    response = join(auth_client, photo=data)

    assert response.status_code == status.HTTP_415_UNSUPPORTED_MEDIA_TYPE
    assert people(auth_client) == []


def test_a_cut_short_photo_is_refused(auth_client, db_session):
    staff_in(auth_client, db_session)

    response = join(auth_client, photo=tagged()[:30])

    assert response.status_code == status.HTTP_415_UNSUPPORTED_MEDIA_TYPE


@pytest.mark.parametrize(
    ("data", "code"),
    [
        ({"name": "   "}, "member_name_invalid"),
        ({"name": "A\u202eB"}, "member_name_invalid"),
        ({"name": "x" * 121}, "member_name_invalid"),
        ({"role": "x" * 61}, "member_role_invalid"),
        ({"role": "A\x07"}, "member_role_invalid"),
    ],
)
def test_bad_text_is_refused(auth_client, db_session, data, code):
    staff_in(auth_client, db_session)

    response = join(auth_client, **data)

    assert response.json()["detail"]["code"] == code


def test_the_department_must_be_one_of_the_page(auth_client, db_session):
    staff_in(auth_client, db_session)

    response = join(auth_client, department="tesouraria")

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_two_people_may_have_the_same_name_in_a_department(auth_client, db_session):
    staff_in(auth_client, db_session)
    first = join(auth_client, "João", "direcao")

    second = join(auth_client, "João", "direcao")

    assert second.status_code == status.HTTP_201_CREATED
    assert second.json()["id"] != first.json()["id"]
    assert people(auth_client) == [("direcao", "João"), ("direcao", "João")]


def test_changing_a_person(auth_client, db_session):
    staff_in(auth_client, db_session)
    join(auth_client, "Rui", "marketing")
    ana = join(auth_client, "Ana", role="Diretora", photo=picture()).json()

    moved = change(auth_client, ana["id"], name="Ana Sá", department="marketing")

    # No role sent means no role; the photo stays.
    assert moved.json()["role"] is None
    assert moved.json()["image_url"] == ana["image_url"]
    assert people(auth_client) == [("marketing", "Rui"), ("marketing", "Ana Sá")]

    bare = change(
        auth_client,
        ana["id"],
        name="Ana Sá",
        department="marketing",
        remove_photo="true",
    )
    assert bare.json()["image_url"] is None
    assert media_count(db_session) == 0


def test_saving_the_same_person_records_nothing(auth_client, db_session):
    staff_in(auth_client, db_session)
    ana = join(auth_client, "Ana", role="Diretora", photo=picture()).json()
    before = len(actions(db_session))

    change(
        auth_client,
        ana["id"],
        name="Ana",
        department="tecnologia",
        role="Diretora",
        photo=picture(),
    )

    assert len(actions(db_session)) == before


def test_a_photo_somebody_else_uses_is_not_dropped(auth_client, db_session):
    staff_in(auth_client, db_session)
    ana = join(auth_client, "Ana", photo=picture()).json()
    add(auth_client, data=picture())

    auth_client.delete(f"{ADMIN_URL}/{ana['id']}")

    assert media_count(db_session) == 1
    assert people(auth_client) == []


def test_removing_somebody_who_is_not_there(auth_client, db_session):
    staff_in(auth_client, db_session)

    response = auth_client.delete(f"{ADMIN_URL}/999")

    assert response.json()["detail"]["code"] == "team_member_not_found"


def test_the_order_inside_a_department(auth_client, db_session):
    staff_in(auth_client, db_session)
    a, b = (join(auth_client, n).json()["id"] for n in ("Ana", "Bia"))

    stale = auth_client.put(
        f"{ADMIN_URL}/order", json={"department": "tecnologia", "ids": [a]}
    )
    done = auth_client.put(
        f"{ADMIN_URL}/order", json={"department": "tecnologia", "ids": [b, a]}
    )

    assert stale.json()["detail"]["code"] == "order_outdated"
    assert done.status_code == status.HTTP_204_NO_CONTENT
    assert people(auth_client) == [("tecnologia", "Bia"), ("tecnologia", "Ana")]


def test_the_order_of_the_departments_moves_the_people_with_them(
    auth_client, db_session
):
    staff_in(auth_client, db_session)
    join(auth_client, "Ana", "direcao")
    join(auth_client, "Bia", "logistica")
    order = ["logistica", *[d for d in TEAM_DEPARTMENTS if d != "logistica"]]

    for _ in range(2):  # the second time changes nothing
        response = auth_client.put(
            f"{ADMIN_URL}/departments", json={"departments": order}
        )
        assert response.status_code == status.HTTP_204_NO_CONTENT

    assert auth_client.get(URL).json()["departments"] == order
    assert people(auth_client) == [("logistica", "Bia"), ("direcao", "Ana")]
    assert [a for a, *_ in actions(db_session)].count("content.team_order") == 1


@pytest.mark.parametrize(
    "order",
    [
        [],
        list(TEAM_DEPARTMENTS)[:-1],
        [*list(TEAM_DEPARTMENTS)[:-1], "direcao"],
    ],
)
def test_an_order_must_name_every_department_once(auth_client, db_session, order):
    staff_in(auth_client, db_session)

    response = auth_client.put(f"{ADMIN_URL}/departments", json={"departments": order})

    assert response.json()["detail"]["code"] == "departments_invalid"


def test_the_log_never_has_the_name(auth_client, db_session):
    staff_in(auth_client, db_session)
    ana = join(auth_client, "Ana Silva", photo=picture()).json()
    change(auth_client, ana["id"], name="Ana Sá", department="marketing")
    auth_client.delete(f"{ADMIN_URL}/{ana['id']}")

    entries = actions(db_session)

    assert [(a, d) for a, _, d in entries] == [
        ("content.member_add", {"department": "tecnologia"}),
        (
            "content.member_update",
            {"department": "marketing", "changed": ["name", "department"]},
        ),
        ("content.member_remove", {"department": "marketing"}),
    ]
    assert "Ana" not in str(entries)


def test_the_migration_imports_the_team_and_can_be_undone(db_session):
    spec = importlib.util.spec_from_file_location("team_migration", MIGRATION)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    connection = db_session.connection()

    with Operations.context(MigrationContext.configure(connection)):
        migration.upgrade()
        migration.upgrade()  # only when there is nobody yet

    def count(model, *where):
        return db_session.scalar(select(func.count()).select_from(model).where(*where))

    total = sum(len(people) for people in migration.TEAM.values())
    photos = {p for people in migration.TEAM.values() for _, _, p in people if p}
    assert count(ContentItem, ContentItem.kind == "member") == total
    assert count(MediaAsset) == len(photos)
    assert list(migration.TEAM) == list(TEAM_DEPARTMENTS)
    for slug in photos:
        data = (migration.DATA / f"{slug}.webp").read_bytes()
        stored = images.read_webp(BytesIO(data), strip_metadata=True)
        assert len(stored.data) == len(data), slug  # nothing to strip
    assert {f.stem for f in migration.DATA.glob("*.webp")} == photos

    with Operations.context(MigrationContext.configure(connection)):
        migration.downgrade()

    assert count(ContentItem) == 0
    assert count(MediaAsset) == 0

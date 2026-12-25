"""The partners and sponsors: public to read, kept from the panel by President and
Tech only."""

import importlib.util
from io import BytesIO
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import status
from PIL import Image
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from app.domains.content import images, partners
from app.domains.content.models import MediaAsset
from app.domains.users.models import User
from tests.admin_helpers import (
    confirm_password,
    login,
    make_staff,
    site_login,
    unconfirm,
)

URL = "/api/content/parceiros"
ADMIN_URL = "/api/admin/content/partners"
MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic/versions/e7b2f5a0d948_create_content_and_partners.py"
)


def picture(color="red", size=(20, 10), fmt="WEBP", **options) -> bytes:
    out = BytesIO()
    Image.new("RGB", size, color).save(out, fmt, **options)
    return out.getvalue()


def animated() -> bytes:
    out = BytesIO()
    frames = [Image.new("RGB", (10, 10), c) for c in ("red", "blue")]
    frames[0].save(out, "WEBP", save_all=True, append_images=frames[1:], duration=100)
    return out.getvalue()


def staff_in(client, db_session, department=Department.TECH):
    make_staff(db_session, "tech@example.com", department)
    login(client, "tech@example.com")
    confirm_password(client)


def add(client, name="Nimbus", tier="gold", data=None):
    return client.post(
        ADMIN_URL,
        data={"name": name, "tier": tier},
        files={"logo": ("logo.webp", data or picture(), "image/webp")},
    )


def names(client) -> list[tuple[str, str]]:
    return [(item["tier"], item["name"]) for item in client.get(URL).json()]


def media_count(db_session) -> int:
    return db_session.scalar(select(func.count()).select_from(MediaAsset))


def actions(db_session) -> list[tuple[str, str | None, dict]]:
    rows = db_session.scalars(
        select(AdminAuditLog)
        .where(AdminAuditLog.action.like("content.%"))
        .order_by(AdminAuditLog.id)
    )
    return [(row.action, row.target_id, row.detail) for row in rows]


def test_anyone_reads_an_empty_list_without_a_session(auth_client):
    response = auth_client.get(URL)

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == []
    assert response.headers["cache-control"] == "no-cache"


@pytest.mark.parametrize("department", [Department.PRESIDENTE, Department.TECH])
def test_president_and_tech_add_change_and_remove(auth_client, db_session, department):
    staff_in(auth_client, db_session, department)
    logo = picture()

    added = add(auth_client, "  Nimbus \n Cloud ", "gold", logo)
    assert added.status_code == status.HTTP_201_CREATED, added.text
    partner = added.json()
    assert (partner["name"], partner["width"], partner["height"]) == (
        "Nimbus Cloud",
        20,
        10,
    )
    image = auth_client.get(partner["image_url"])
    assert image.status_code == status.HTTP_200_OK
    assert image.content == logo  # kept exactly as sent
    assert image.headers["content-type"] == "image/webp"
    assert "immutable" in image.headers["cache-control"]

    changed = auth_client.put(
        f"{ADMIN_URL}/{partner['id']}",
        data={"name": "Quantix", "tier": "diamond"},
        files={"logo": ("new.webp", picture("blue"), "image/webp")},
    )
    assert changed.status_code == status.HTTP_200_OK, changed.text
    assert names(auth_client) == [("diamond", "Quantix")]
    # The old logo is gone with nothing pointing to it.
    assert auth_client.get(partner["image_url"]).status_code == 404
    assert media_count(db_session) == 1

    removed = auth_client.delete(f"{ADMIN_URL}/{partner['id']}")
    assert removed.status_code == status.HTTP_204_NO_CONTENT
    assert names(auth_client) == []
    assert media_count(db_session) == 0

    target = str(partner["id"])
    assert actions(db_session) == [
        ("content.partner_add", target, {"name": "Nimbus Cloud", "tier": "gold"}),
        (
            "content.partner_update",
            target,
            {
                "name": "Quantix",
                "tier": "diamond",
                "changed": ["name", "tier", "image"],
            },
        ),
        ("content.partner_remove", target, {"name": "Quantix", "tier": "diamond"}),
    ]


@pytest.mark.parametrize(
    "department",
    [
        Department.COMERCIAL,
        Department.MARKETING,
        Department.MESA,
        Department.TESOUREIRO,
        Department.LOGISTICA,
    ],
)
def test_no_other_department_touches_the_partners(auth_client, db_session, department):
    staff_in(auth_client, db_session, department)

    for response in (
        auth_client.get(ADMIN_URL),
        add(auth_client),
        auth_client.put(f"{ADMIN_URL}/1", data={"name": "X"}),
        auth_client.put(f"{ADMIN_URL}/order", json={"tier": "gold", "ids": []}),
        auth_client.delete(f"{ADMIN_URL}/1"),
    ):
        assert response.status_code == status.HTTP_403_FORBIDDEN, response.text
    assert media_count(db_session) == 0


def test_without_the_admin_session_nothing_is_allowed(auth_client, db_session):
    assert auth_client.get(ADMIN_URL).status_code == status.HTTP_401_UNAUTHORIZED
    make_staff(db_session, "tech@example.com", Department.TECH)
    site_login(auth_client, "tech@example.com")

    assert add(auth_client).status_code == status.HTTP_401_UNAUTHORIZED


def test_writing_asks_for_the_password_again(auth_client, db_session):
    staff_in(auth_client, db_session)
    partner_id = add(auth_client).json()["id"]
    unconfirm(db_session)

    for response in (
        add(auth_client, "Outra"),
        auth_client.put(f"{ADMIN_URL}/{partner_id}", data={"name": "X"}),
        auth_client.put(f"{ADMIN_URL}/order", json={"tier": "gold", "ids": []}),
        auth_client.delete(f"{ADMIN_URL}/{partner_id}"),
    ):
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert response.json()["detail"]["code"] == "reauth_required"
    assert auth_client.get(ADMIN_URL).status_code == status.HTTP_200_OK
    assert names(auth_client) == [("gold", "Nimbus")]


@pytest.mark.parametrize(
    ("data", "code", "expected"),
    [
        (b"", "not_a_webp", 415),
        (picture(fmt="PNG"), "not_a_webp", 415),
        (picture(fmt="JPEG"), "not_a_webp", 415),
        (b"<svg xmlns='http://www.w3.org/2000/svg'/>", "not_a_webp", 415),
        (b"RIFF\x00\x00\x00\x00WEBPVP8 nonsense", "not_a_webp", 415),
        (picture(size=(2001, 1)), "image_dimensions", 422),
        (animated(), "image_animated", 422),
        (picture() + b"0" * images.MAX_BYTES, "image_too_large", 413),
    ],
    ids=["empty", "png", "jpeg", "svg", "broken", "too-wide", "animated", "too-heavy"],
)
def test_only_a_reasonable_webp_is_accepted(
    auth_client, db_session, data, code, expected
):
    staff_in(auth_client, db_session)

    response = auth_client.post(
        ADMIN_URL,
        data={"name": "Nimbus", "tier": "gold"},
        files={"logo": ("logo.webp", data, "image/webp")},
    )

    assert response.status_code == expected, response.text
    assert response.json()["detail"]["code"] == code
    assert names(auth_client) == []
    assert media_count(db_session) == 0


@pytest.mark.parametrize(
    "form",
    [
        {"name": "   ", "tier": "gold"},
        {"name": "a" * 121, "tier": "gold"},
        {"name": "A\x00", "tier": "gold"},
        {"name": "Nimbus", "tier": "bronze"},
        {"name": "Nimbus"},
    ],
)
def test_a_wrong_name_or_tier_is_a_422(auth_client, db_session, form):
    staff_in(auth_client, db_session)

    response = auth_client.post(
        ADMIN_URL,
        data=form,
        files={"logo": ("logo.webp", picture(), "image/webp")},
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert names(auth_client) == []


def test_a_name_the_log_refuses_still_works(auth_client, db_session):
    staff_in(auth_client, db_session)

    response = add(auth_client, "Linha 800 200 300")

    assert response.status_code == status.HTTP_201_CREATED, response.text
    assert actions(db_session)[0][2] == {"tier": "gold"}


def test_the_same_company_is_not_added_twice(auth_client, db_session):
    staff_in(auth_client, db_session)
    assert add(auth_client, "Atlântico").status_code == 201
    other = add(auth_client, "Outra", "silver", picture("blue")).json()

    for response in (
        add(auth_client, "atlantico", "diamond"),
        auth_client.put(f"{ADMIN_URL}/{other['id']}", data={"name": "ATLÂNTICO"}),
    ):
        assert response.status_code == status.HTTP_409_CONFLICT
        assert response.json()["detail"]["code"] == "partner_exists"


def test_saving_nothing_new_logs_nothing(auth_client, db_session):
    staff_in(auth_client, db_session)
    partner_id = add(auth_client).json()["id"]

    response = auth_client.put(
        f"{ADMIN_URL}/{partner_id}",
        data={"name": "Nimbus", "tier": "gold"},
        files={"logo": ("logo.webp", picture(), "image/webp")},
    )

    assert response.status_code == status.HTTP_200_OK
    assert [action for action, _, _ in actions(db_session)] == ["content.partner_add"]


def test_the_same_logo_is_kept_once_and_stays_while_used(auth_client, db_session):
    staff_in(auth_client, db_session)
    first = add(auth_client, "Um").json()
    second = add(auth_client, "Dois").json()
    assert first["image_url"] == second["image_url"]
    assert media_count(db_session) == 1

    auth_client.delete(f"{ADMIN_URL}/{first['id']}")

    assert auth_client.get(second["image_url"]).status_code == 200


def test_the_order_is_by_tier_and_then_as_chosen(auth_client, db_session):
    staff_in(auth_client, db_session)
    ids = {
        name: add(auth_client, name, tier).json()["id"]
        for name, tier in (
            ("P1", "partner"),
            ("G1", "gold"),
            ("D1", "diamond"),
            ("G2", "gold"),
            ("S1", "silver"),
        )
    }
    assert names(auth_client) == [
        ("diamond", "D1"),
        ("gold", "G1"),
        ("gold", "G2"),
        ("silver", "S1"),
        ("partner", "P1"),
    ]

    response = auth_client.put(
        f"{ADMIN_URL}/order", json={"tier": "gold", "ids": [ids["G2"], ids["G1"]]}
    )
    assert response.status_code == status.HTTP_204_NO_CONTENT, response.text
    assert names(auth_client)[1:3] == [("gold", "G2"), ("gold", "G1")]

    # A company that changes tier goes to the end of the new one.
    auth_client.put(f"{ADMIN_URL}/{ids['D1']}", data={"tier": "gold"})
    assert [name for tier, name in names(auth_client) if tier == "gold"] == [
        "G2",
        "G1",
        "D1",
    ]
    assert actions(db_session)[-2] == (
        "content.partner_reorder",
        "gold",
        {"tier": "gold", "count": 2},
    )


def test_an_order_from_an_old_list_is_refused(auth_client, db_session):
    staff_in(auth_client, db_session)
    one = add(auth_client, "Um").json()["id"]
    two = add(auth_client, "Dois").json()["id"]

    for ids in ([one], [one, two, 999], [one, one]):
        response = auth_client.put(
            f"{ADMIN_URL}/order", json={"tier": "gold", "ids": ids}
        )
        assert response.status_code == status.HTTP_409_CONFLICT
        assert response.json()["detail"]["code"] == "order_outdated"


def test_a_company_that_is_not_there_is_a_404(auth_client, db_session):
    staff_in(auth_client, db_session)

    for response in (
        auth_client.put(f"{ADMIN_URL}/999", data={"name": "X"}),
        auth_client.delete(f"{ADMIN_URL}/999"),
    ):
        assert response.status_code == status.HTTP_404_NOT_FOUND
        assert response.json()["detail"]["code"] == "partner_not_found"


def test_the_list_has_a_limit_and_writes_are_rate_limited(
    auth_client, db_session, monkeypatch
):
    staff_in(auth_client, db_session)
    monkeypatch.setattr(settings, "RATE_LIMIT_ADMIN_CONTENT_PER_MINUTE", 2)
    assert add(auth_client, "Um").status_code == 201
    assert add(auth_client, "Dois").status_code == 201

    assert add(auth_client, "Três").status_code == status.HTTP_429_TOO_MANY_REQUESTS


def test_the_migration_imports_the_logos_of_the_site(auth_client, db_session):
    spec = importlib.util.spec_from_file_location("content_partners", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    with Operations.context(MigrationContext.configure(db_session.connection())):
        module.import_partners()
        module.import_partners()  # once there are partners it does nothing
    db_session.commit()

    items = auth_client.get(URL).json()
    assert [item["name"] for item in items][:2] == [
        "Universidade do Algarve",
        "Faculdade de Ciências e Tecnologia da Universidade do Algarve",
    ]
    assert len(items) == 8
    assert {item["tier"] for item in items} == {"partner"}
    for item in items:
        data = auth_client.get(item["image_url"]).content
        # Every imported logo would also be accepted from the panel.
        image = images.read_webp(BytesIO(data))
        assert (image.width, image.height) == (item["width"], item["height"])


@pytest.mark.parametrize("read", [partners.live_partners, partners.list_partners])
def test_a_save_in_the_middle_of_a_read_does_not_break_it(
    auth_client, db_session, test_engine, read
):
    """A logo replaced, and the old one dropped, while the list is being read."""
    staff_in(auth_client, db_session)
    partner_id = add(auth_client).json()["id"]
    actor_id = db_session.scalar(select(User.id))
    db_session.commit()
    saved = []

    def save_meanwhile(conn, cursor, statement, *args):
        if (
            saved
            or "media_assets" not in statement
            and "content_items" not in statement
        ):
            return
        saved.append(True)
        with Session(test_engine) as other:
            partners.update_partner(
                other,
                actor=other.get(User, actor_id),
                partner_id=partner_id,
                name=None,
                tier=None,
                image=images.read_webp(BytesIO(picture("blue"))),
            )
            other.commit()

    with Session(test_engine) as reader:
        event.listen(reader.connection(), "after_cursor_execute", save_meanwhile)
        found = read(reader)

    assert saved
    assert [(p.name, p.width) for p in found] == [("Nimbus", 20)]


@pytest.mark.parametrize("name", ["\u200b", "Nim\u202ebus"])
def test_a_name_with_invisible_characters_is_refused(auth_client, db_session, name):
    staff_in(auth_client, db_session)

    response = add(auth_client, name)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "partner_name_invalid"

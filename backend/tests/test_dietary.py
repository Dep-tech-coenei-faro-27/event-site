"""Food restrictions on the account page (health data, kept with consent)."""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.domains.admin import site_settings
from app.domains.admin.models import SiteSetting
from app.domains.users import dietary
from app.domains.users.models import DietaryPreference, User
from tests.test_payment_pipeline import pay, world  # noqa: F401

URL = "/api/users/me/dietary"
CHOICE = {"vegetarian": True, "other": "Frutos secos", "consent": True}


def buyer(world, name="ana", tier="refeicoes"):  # noqa: F811
    """A person with a paid ticket of ``tier``."""
    student = tier in {"acesso", "refeicoes", "completo"}
    client = world.user(name, student=student)
    extra = {"shirt_size": "M"} if student else {}
    reference = world.buy(client, tier=tier, **extra).json()["reference"]
    assert pay(world, client, reference).status_code == 200
    return client


def stored(world):  # noqa: F811
    with world.session() as db:
        return db.scalars(select(DietaryPreference)).all()


def close(world, moment):  # noqa: F811
    """What the panel does when the deadline is changed."""
    with world.session() as db:
        db.add(
            SiteSetting(
                key="dietary_closes_at",
                value=moment.strftime(site_settings.DATETIME_FORMAT),
            )
        )
        db.commit()
    site_settings.clear_cache()


@pytest.mark.parametrize("tier", ["refeicoes", "completo", "geral_refeicoes"])
def test_a_ticket_with_meals_saves_and_reads_back(world, tier):  # noqa: F811
    world.seed()
    ana = buyer(world, tier=tier)

    before = ana.get(URL).json()
    assert before["applies"] is True
    assert before["can_change"] is True
    assert before["change_until"].startswith("2027-03-18T23:59:59")
    assert before["preferences"] is None

    response = ana.put(URL, json=CHOICE)

    assert response.status_code == 200
    assert response.json()["preferences"] == {
        "vegetarian": True,
        "vegan": False,
        "gluten_free": False,
        "lactose_free": False,
        "other": "Frutos secos",
    }
    assert ana.get(URL).json() == response.json()
    assert stored(world)[0].consented_at is not None


def test_saving_again_replaces_what_was_there(world):  # noqa: F811
    world.seed()
    ana = buyer(world)
    ana.put(URL, json=CHOICE)

    ana.put(URL, json={"vegan": True, "consent": True})

    assert len(stored(world)) == 1
    preferences = ana.get(URL).json()["preferences"]
    assert preferences["vegan"] is True
    assert preferences["vegetarian"] is False
    assert preferences["other"] is None


@pytest.mark.parametrize("tier", ["acesso", "geral"])
def test_a_ticket_without_meals_has_no_section(world, tier):  # noqa: F811
    world.seed()
    ana = buyer(world, tier=tier)

    assert ana.get(URL).json() == {
        "applies": False,
        "can_change": False,
        "change_until": None,
        "preferences": None,
    }
    assert ana.put(URL, json=CHOICE).status_code == 404
    assert stored(world) == []


def test_without_a_ticket_nothing_is_kept(world):  # noqa: F811
    world.seed()
    ana = world.user("ana")

    assert ana.get(URL).json()["applies"] is False
    assert ana.put(URL, json=CHOICE).status_code == 404


def test_no_cache_keeps_the_answer(world):  # noqa: F811
    world.seed()
    ana = buyer(world)

    assert ana.get(URL).headers["cache-control"] == "no-store"
    assert ana.put(URL, json=CHOICE).headers["cache-control"] == "no-store"


def test_it_is_not_part_of_the_profile(world):  # noqa: F811
    world.seed()
    ana = buyer(world)
    ana.put(URL, json=CHOICE)

    assert "Frutos secos" not in ana.get("/api/users/me").text


@pytest.mark.parametrize(
    "body",
    [
        {"vegetarian": True},
        {"vegetarian": True, "consent": False},
        {"consent": True},
        {"other": "   ", "consent": True},
        {"other": "x" * 201, "consent": True},
        {"other": "a\x00b", "consent": True},
        {"vegetarian": True, "consent": True, "user_id": 1},
    ],
)
def test_what_is_refused(world, body):  # noqa: F811
    world.seed()
    ana = buyer(world)

    assert ana.put(URL, json=body).status_code == 422
    assert stored(world) == []


def test_the_text_is_kept_on_one_line(world):  # noqa: F811
    world.seed()
    ana = buyer(world)

    ana.put(URL, json={"other": "  frutos\n\t secos  ", "consent": True})

    assert stored(world)[0].other == "frutos secos"


def test_after_the_deadline_it_can_only_be_deleted(world):  # noqa: F811
    world.seed()
    ana = buyer(world)
    ana.put(URL, json=CHOICE)
    close(world, datetime.now(UTC) - timedelta(minutes=1))

    read = ana.get(URL).json()
    assert read["can_change"] is False
    assert read["preferences"]["vegetarian"] is True
    assert ana.put(URL, json={"vegan": True, "consent": True}).status_code == 409
    assert ana.delete(URL).status_code == 204
    assert stored(world) == []


def test_a_person_only_reaches_their_own(world):  # noqa: F811
    world.seed()
    ana = buyer(world)
    rui = buyer(world, "rui")
    ana.put(URL, json=CHOICE)

    assert rui.get(URL).json()["preferences"] is None
    assert rui.delete(URL).status_code == 204
    assert len(stored(world)) == 1


@pytest.mark.parametrize("method", ["get", "put", "delete"])
def test_it_needs_a_session(auth_client, method):
    kwargs = {"json": CHOICE} if method == "put" else {}

    assert getattr(auth_client, method)(URL, **kwargs).status_code == 401


def test_the_purge_keeps_those_who_will_eat(world, monkeypatch):  # noqa: F811
    world.seed()
    ana = buyer(world)
    ana.put(URL, json=CHOICE)
    with world.session() as db:
        # Uma conta sem bilhete com refeições (cancelado ou reembolsado).
        other = User(name="Rui Sá", email="rui@example.com", password_hash="hash")
        db.add(other)
        db.flush()
        db.add(
            DietaryPreference(
                user_id=other.id,
                vegetarian=True,
                vegan=False,
                gluten_free=False,
                lactose_free=False,
            )
        )
        db.commit()

        assert dietary.purge_dietary(db) == 1
    assert len(stored(world)) == 1

    # Duas semanas depois do evento sai tudo.
    monkeypatch.setattr(
        dietary, "DIETARY_DELETE_FROM", datetime.now(UTC) - timedelta(seconds=1)
    )
    with world.session() as db:
        assert dietary.purge_dietary(db) == 1
    assert stored(world) == []

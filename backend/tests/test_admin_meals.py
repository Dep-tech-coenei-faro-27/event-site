"""The list of food restrictions in the panel: who sees it and who is in it."""

import pytest

from app.domains.admin.permissions import Department, Permission, permissions_for
from app.domains.payments.models import TicketTier
from app.domains.tickets.models import PaymentStatus
from app.domains.users.models import DietaryPreference
from tests.admin_helpers import make_user
from tests.helpers import seed_ticket_tiers
from tests.test_admin_people import add_payment, reader

URL = "/api/admin/meals"
NOTHING = {
    "vegetarian": False,
    "vegan": False,
    "gluten_free": False,
    "lactose_free": False,
    "other": None,
}


def eater(
    db_session,
    tiers,
    number,
    name,
    *,
    tier=TicketTier.COMPLETO,
    ticket=PaymentStatus.PAID,
    **said,
):
    user = make_user(db_session, f"pessoa{number}@example.com", name=name)
    add_payment(
        db_session,
        user,
        tiers,
        reference=f"ENEI-00000009{number:02}",
        tier=tier,
        ticket=ticket,
    )
    if said:
        db_session.add(DietaryPreference(user_id=user.id, **(NOTHING | said)))
        db_session.commit()
    return user


@pytest.fixture
def table(db_session):
    """Two who said something, one who did not, and three who do not count."""
    tiers = seed_ticket_tiers(db_session)
    return {
        "rui": eater(db_session, tiers, 1, "rui Sá", other="Nozes"),
        "ana": eater(db_session, tiers, 2, "Ana Luz", vegan=True),
        "eva": eater(db_session, tiers, 3, "Eva Cruz"),
        # Guardou sem escolher nada: conta nas refeições, não na lista.
        "gil": eater(db_session, tiers, 4, "Gil Mota", vegetarian=False),
        "no_meals": eater(
            db_session, tiers, 5, "Ivo Reis", tier=TicketTier.GERAL, other="Ovo"
        ),
        "cancelled": eater(
            db_session,
            tiers,
            6,
            "Lia Paz",
            ticket=PaymentStatus.CANCELLED,
            other="Soja",
        ),
    }


@pytest.mark.parametrize(
    "department",
    [Department.LOGISTICA, Department.MESA, Department.TECH, Department.PRESIDENTE],
)
def test_who_deals_with_meals_sees_the_list_by_name(
    auth_client, db_session, table, department
):
    reader(auth_client, db_session, department)

    response = auth_client.get(URL)

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "with_meals": 4,
        "people": [
            {
                "user_id": table["ana"].id,
                "name": "Ana Luz",
                "dietary": NOTHING | {"vegan": True},
            },
            {
                "user_id": table["rui"].id,
                "name": "rui Sá",
                "dietary": NOTHING | {"other": "Nozes"},
            },
        ],
    }


@pytest.mark.parametrize(
    "department",
    [Department.TESOUREIRO, Department.COMERCIAL, Department.MARKETING],
)
def test_the_others_do_not_see_it(auth_client, db_session, table, department):
    reader(auth_client, db_session, department)

    response = auth_client.get(URL)

    assert response.status_code == 403
    assert "Nozes" not in response.text


def test_it_needs_the_panel_session(auth_client, table):
    assert auth_client.get(URL).status_code == 401


def test_who_sees_the_list_may_already_see_names_and_open_the_person():
    """The list has names and links to the person page: a department given
    ``meals.read`` alone would get them through it."""
    for department in Department:
        permissions = permissions_for([department])
        if Permission.MEALS_READ in permissions:
            assert Permission.PEOPLE_CONTACT in permissions
            assert Permission.PEOPLE_SEARCH in permissions

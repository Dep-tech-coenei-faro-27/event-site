"""The shirts in the panel: how many to order, who has not chosen and until when."""

from datetime import UTC, datetime

import pytest

from app.domains.admin import site_settings
from app.domains.admin.permissions import Department, Permission, permissions_for
from app.domains.payments.models import ShirtSize, TicketTier
from app.domains.payments.service import shirt_change_until, shirt_changes_open
from app.domains.tickets.models import PaymentStatus
from tests.admin_helpers import ADMIN_HEADERS, make_user
from tests.helpers import seed_ticket_tiers
from tests.test_admin_people import add_payment, reader

URL = "/api/admin/shirts"
DATE_URL = "/api/admin/settings/shirt_size_change_until"


def holder(
    db_session,
    tiers,
    number,
    name,
    *,
    tier=TicketTier.COMPLETO,
    ticket=PaymentStatus.PAID,
    shirt=None,
):
    user = make_user(db_session, f"pessoa{number}@example.com", name=name)
    add_payment(
        db_session,
        user,
        tiers,
        reference=f"ENEI-00000008{number:02}",
        tier=tier,
        ticket=ticket,
        shirt=shirt,
    )
    return user


@pytest.fixture
def table(db_session):
    """Two sizes given, two people who have not chosen and two who have no shirt."""
    tiers = seed_ticket_tiers(db_session)
    return {
        "rui": holder(db_session, tiers, 1, "rui Sá"),
        "ana": holder(db_session, tiers, 2, "Ana Luz", tier=TicketTier.ACESSO),
        "eva": holder(db_session, tiers, 3, "Eva Cruz", shirt=ShirtSize.M),
        "gil": holder(db_session, tiers, 4, "Gil Mota", shirt=ShirtSize.M),
        "no_shirt": holder(db_session, tiers, 5, "Ivo Reis", tier=TicketTier.GERAL),
        "cancelled": holder(
            db_session, tiers, 6, "Lia Paz", ticket=PaymentStatus.CANCELLED
        ),
    }


@pytest.mark.parametrize(
    "department",
    [Department.LOGISTICA, Department.MESA, Department.TECH, Department.PRESIDENTE],
)
def test_who_deals_with_shirts_sees_the_counts_and_who_is_missing(
    auth_client, db_session, table, department
):
    reader(auth_client, db_session, department)

    response = auth_client.get(URL)

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "sizes": [
            {"size": size, "count": 2 if size == "M" else 0}
            for size in ("XS", "S", "M", "L", "XL", "XXL")
        ],
        "missing": [
            {"user_id": table["ana"].id, "name": "Ana Luz", "tier": "Apenas acesso"},
            {
                "user_id": table["rui"].id,
                "name": "rui Sá",
                "tier": "Experiência completa",
            },
        ],
    }


@pytest.mark.parametrize(
    "department",
    [Department.TESOUREIRO, Department.COMERCIAL, Department.MARKETING],
)
def test_the_others_do_not_see_it(auth_client, db_session, table, department):
    reader(auth_client, db_session, department)

    assert auth_client.get(URL).status_code == 403
    assert auth_client.get(DATE_URL).status_code == 403


def test_without_a_session_there_is_nothing(client, table):
    assert client.get(URL).status_code == 401


def test_the_date_of_the_panel_closes_the_changes_and_reset_opens_them_again(
    auth_client, db_session
):
    reader(auth_client, db_session, Department.LOGISTICA)
    before = auth_client.get(DATE_URL).json()
    assert before["source"] == "environment"
    assert before["can_write"] is True
    assert shirt_changes_open(db_session) is True

    saved = auth_client.put(
        DATE_URL, json={"value": "2026-01-02T12:00:00Z"}, headers=ADMIN_HEADERS
    )

    assert saved.status_code == 200
    site_settings.clear_cache()
    assert shirt_change_until(db_session) == datetime(2026, 1, 2, 12, tzinfo=UTC)
    assert shirt_changes_open(db_session) is False

    assert auth_client.delete(DATE_URL, headers=ADMIN_HEADERS).status_code == 200
    site_settings.clear_cache()
    assert shirt_changes_open(db_session) is True


def test_the_table_reads_the_date_but_only_logistics_changes_it(
    auth_client, db_session
):
    reader(auth_client, db_session, Department.MESA)

    assert auth_client.get(DATE_URL).json()["can_write"] is False
    response = auth_client.put(
        DATE_URL, json={"value": "2027-03-01T12:00:00Z"}, headers=ADMIN_HEADERS
    )
    assert response.status_code == 403
    assert Permission.SHIRTS_MANAGE not in permissions_for([Department.MESA])

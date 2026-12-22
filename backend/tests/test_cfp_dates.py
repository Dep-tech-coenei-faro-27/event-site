"""The dates of the Call for Papers: public to read, changed from the admin settings."""

import os
import threading

import pytest
from fastapi import status
from sqlalchemy.orm import sessionmaker

from app.domains.admin import site_settings
from app.domains.admin.permissions import Department
from app.domains.users.models import User
from tests.admin_helpers import login, make_staff

URL = "/api/cfp/dates"
SETTINGS_URL = "/api/admin/settings"

DEFAULTS = {
    "opens_at": "2027-01-01T00:00:00Z",
    "closes_at": "2027-01-31T23:59:59Z",
    "notification_at": None,
    "camera_ready_at": None,
    "registration_at": None,
}


def test_every_date_of_the_page_is_a_setting():
    keys = {key for key in site_settings.SETTINGS if key.startswith("cfp_")}
    assert keys == {f"cfp_{name}" for name in DEFAULTS}


def test_anyone_reads_the_defaults_without_a_session(auth_client):
    response = auth_client.get(URL)

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == DEFAULTS


@pytest.mark.parametrize(
    "department",
    [Department.MARKETING, Department.MESA, Department.PRESIDENTE, Department.TECH],
)
def test_who_may_change_a_date_sees_the_site_show_it_at_once(
    auth_client, db_session, department
):
    make_staff(db_session, "equipa@example.com", department)
    login(auth_client, "equipa@example.com")
    assert auth_client.get(URL).json() == DEFAULTS  # now cached

    deadline = auth_client.put(
        f"{SETTINGS_URL}/cfp_closes_at", json={"value": "2027-02-14T23:59:59+00:00"}
    )
    notification = auth_client.put(
        f"{SETTINGS_URL}/cfp_notification_at",
        json={"value": "2027-04-01T12:00:00+01:00"},
    )

    assert deadline.status_code == status.HTTP_200_OK
    assert notification.status_code == status.HTTP_200_OK
    assert auth_client.get(URL).json() == {
        **DEFAULTS,
        "closes_at": "2027-02-14T23:59:59Z",
        "notification_at": "2027-04-01T11:00:00Z",
    }

    assert auth_client.delete(f"{SETTINGS_URL}/cfp_closes_at").status_code == 200
    assert auth_client.get(URL).json()["closes_at"] == DEFAULTS["closes_at"]


@pytest.mark.parametrize(
    "key,value",
    [
        ("cfp_opens_at", None),
        ("cfp_closes_at", None),
        ("cfp_closes_at", "2027-01-31"),  # no time zone
        ("cfp_closes_at", "2072-01-31T23:59:59Z"),  # mistyped year
    ],
)
def test_a_date_that_would_break_the_page_is_refused(
    auth_client, db_session, key, value
):
    make_staff(db_session, "marketing@example.com", Department.MARKETING)
    login(auth_client, "marketing@example.com")

    response = auth_client.put(f"{SETTINGS_URL}/{key}", json={"value": value})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert auth_client.get(URL).json() == DEFAULTS


def test_another_department_cannot_change_the_dates(auth_client, db_session):
    make_staff(db_session, "tesouraria@example.com", Department.TESOUREIRO)
    login(auth_client, "tesouraria@example.com")

    response = auth_client.put(
        f"{SETTINGS_URL}/cfp_closes_at", json={"value": "2027-02-14T23:59:59Z"}
    )

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert auth_client.get(URL).json() == DEFAULTS


@pytest.mark.parametrize(
    "value", ["0001-01-01T00:00:00+23:59", "9999-12-31T23:59:59-23:59"]
)
def test_a_date_that_leaves_the_calendar_is_refused(auth_client, db_session, value):
    make_staff(db_session, "marketing@example.com", Department.MARKETING)
    login(auth_client, "marketing@example.com")

    response = auth_client.put(f"{SETTINGS_URL}/cfp_closes_at", json={"value": value})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "invalid_value"


def _put(client, name, value):
    return client.put(f"{SETTINGS_URL}/cfp_{name}_at", json={"value": value})


def _refused_for_order(response) -> bool:
    return (
        response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
        and response.json()["detail"]["code"] == "dates_out_of_order"
    )


def test_the_dates_must_follow_one_another(auth_client, db_session):
    make_staff(db_session, "mesa@example.com", Department.MESA)
    login(auth_client, "mesa@example.com")

    # The deadline is after the opening, the notification after the deadline and the
    # camera-ready after the notification (or after the deadline while there is none).
    assert _refused_for_order(_put(auth_client, "closes", "2026-12-31T23:59:59Z"))
    assert _refused_for_order(_put(auth_client, "closes", "2027-01-01T00:00:00Z"))
    assert _refused_for_order(_put(auth_client, "opens", "2027-02-01T00:00:00Z"))
    assert _refused_for_order(_put(auth_client, "notification", "2027-01-20T00:00:00Z"))
    assert _refused_for_order(_put(auth_client, "camera_ready", "2027-01-31T23:59:59Z"))
    assert auth_client.get(URL).json() == DEFAULTS

    assert _put(auth_client, "camera_ready", "2027-03-20T12:00:00Z").status_code == 200
    assert _refused_for_order(_put(auth_client, "notification", "2027-03-21T00:00:00Z"))
    assert _put(auth_client, "notification", "2027-03-01T12:00:00Z").status_code == 200
    # The registration of the authors has no place in the order.
    assert _put(auth_client, "registration", "2026-06-01T00:00:00Z").status_code == 200


def test_a_reset_cannot_break_the_order(auth_client, db_session):
    make_staff(db_session, "mesa@example.com", Department.MESA)
    login(auth_client, "mesa@example.com")
    assert _put(auth_client, "closes", "2027-03-31T23:59:59Z").status_code == 200
    assert _put(auth_client, "opens", "2027-02-01T00:00:00Z").status_code == 200

    # The default deadline (31 January) is before the new opening.
    response = auth_client.delete(f"{SETTINGS_URL}/cfp_closes_at")

    assert _refused_for_order(response)
    assert auth_client.get(URL).json()["closes_at"] == "2027-03-31T23:59:59Z"


@pytest.mark.skipif(
    not (os.environ.get("TEST_DATABASE_URL") or "").startswith("postgresql"),
    reason="needs a PostgreSQL database: two transactions at the same time",
)
def test_two_dates_changed_at_once_cannot_end_in_the_wrong_order(
    db_session, test_engine
):
    actor = make_staff(db_session, "mesa@example.com", Department.MESA)
    refused = []
    session = sessionmaker(bind=test_engine)

    def move_the_deadline():
        with session() as other:
            try:
                site_settings.set_setting(
                    other,
                    actor=other.get(User, actor.id),
                    key="cfp_closes_at",
                    value="2027-01-10T00:00:00Z",
                )
                other.commit()
            except site_settings.SettingError as error:
                refused.append(error.code)

    with session() as first:
        # Each change is fine on its own, against what the other one has not written.
        site_settings.set_setting(
            first,
            actor=first.get(User, actor.id),
            key="cfp_opens_at",
            value="2027-01-25T00:00:00Z",
        )
        second = threading.Thread(target=move_the_deadline)
        second.start()
        second.join(timeout=1)
        assert second.is_alive(), "the second change did not wait for the first"
        first.commit()
    second.join(timeout=10)

    assert refused == ["dates_out_of_order"]

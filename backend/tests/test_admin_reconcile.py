"""«Conferir com o Stripe» in the panel: who may run it, what it finds, what it keeps.

Stripe is a fake reader that serves PaymentIntents in pages, like the real one. The
comparison itself is tested in ``test_payments_reconcile.py``; here it is the door.
"""

import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import status
from sqlalchemy import func, select

from app.core.config import settings
from app.domains.admin import reconcile as door
from app.domains.admin.models import AdminAuditLog, ReconcileRun
from app.domains.admin.permissions import PERMISSIONS, Department, Permission
from app.domains.payments.gateway import PaymentGatewayError
from app.domains.payments.models import Transaction, TransactionStatus
from app.main import app
from tests.admin_helpers import (
    confirm_password,
    login,
    make_staff,
    make_user,
    unconfirm,
)
from tests.helpers import seed_ticket_tiers
from tests.test_admin_payments import NIF, STREET, add_payment

RUN_URL = "/api/admin/payments/reconcile"
LATEST_URL = "/api/admin/payments/reconcile/latest"

OK = "ENEI-0000000301"
NOT_COUNTED = "ENEI-0000000302"
DIFFERENT = "ENEI-0000000303"
NOT_AT_STRIPE = "ENEI-0000000304"
UNKNOWN = "ENEI-0000000399"
REFUNDED_VALID = "ENEI-0000000305"
PARTIAL = "ENEI-0000000306"
DISPUTED = "ENEI-0000000307"
RECENT = "ENEI-0000000308"
MANUAL = "ENEI-0000000309"


def intent(
    reference: str,
    *,
    amount: int = 5000,
    status_: str = "succeeded",
    refunded: int = 0,
    disputed: bool = False,
    age: timedelta = timedelta(hours=3),
    pi: str | None = None,
) -> dict:
    return {
        "id": pi or f"pi_{reference[-6:]}",
        "status": status_,
        "amount_received": amount if status_ == "succeeded" else 0,
        "created": int((datetime.now(UTC) - age).timestamp()),
        "metadata": {"reference": reference} if reference else {},
        "latest_charge": {"amount_refunded": refunded, "disputed": disputed},
    }


class FakeStripeReader:
    """Serves the payments three at a time, like the API does with its pages."""

    def __init__(self, intents: list[dict], *, error: Exception | None = None):
        self.intents = intents
        self.error = error
        self.calls = 0

    def __call__(self, path: str, params: dict | None = None) -> dict:
        self.calls += 1
        if self.error is not None:
            raise self.error
        assert path == "/payment_intents"
        params = params or {}
        start = 0
        if "starting_after" in params:
            ids = [item["id"] for item in self.intents]
            start = ids.index(params["starting_after"]) + 1
        page = self.intents[start : start + 3]
        return {"data": page, "has_more": start + 3 < len(self.intents)}


@pytest.fixture
def shop(db_session):
    tiers = seed_ticket_tiers(db_session)
    ana = make_user(db_session, "ana@gmail.com", name="Ana Lúcia Tomás")
    for reference in (
        OK,
        NOT_COUNTED,
        DIFFERENT,
        NOT_AT_STRIPE,
        REFUNDED_VALID,
        PARTIAL,
        DISPUTED,
        RECENT,
    ):
        status_ = {
            NOT_COUNTED: TransactionStatus.PENDING,
            RECENT: TransactionStatus.PENDING,
        }.get(reference, TransactionStatus.CONFIRMED)
        add_payment(
            db_session, ana, tiers, reference=reference, status_=status_, ticket=None
        )
    manual = add_payment(db_session, ana, tiers, reference=MANUAL, ticket=None)
    manual.provider = "manual"
    manual.provider_reference = None
    db_session.commit()
    return {"ana": ana}


def stripe_payments() -> list[dict]:
    return [
        intent(OK),
        intent(NOT_COUNTED),
        intent(DIFFERENT, amount=4000),
        intent(UNKNOWN, pi="pi_unknown"),
        intent(REFUNDED_VALID, refunded=5000),
        intent(PARTIAL, refunded=1000),
        intent(DISPUTED, disputed=True),
        intent(RECENT, age=timedelta(seconds=60)),
        # Another product of the same Stripe account: never compared.
        intent("", pi="pi_other"),
        # A checkout somebody left: not a sale.
        intent("ENEI-0000000398", status_="requires_payment_method"),
    ]


@pytest.fixture
def stripe(shop):
    fake = FakeStripeReader(stripe_payments())
    app.dependency_overrides[door.stripe_reader] = lambda: fake
    return fake


def treasurer(client, db_session, department=Department.TESOUREIRO):
    staff = make_staff(db_session, "rui@example.com", department, name="Rui Costa")
    login(client, "rui@example.com")
    confirm_password(client)
    return staff


def by_reference(body: dict) -> dict[str, dict]:
    """The findings by payment (the unknown one has no reference: by its Stripe id)."""
    return {
        item["reference"] if item["site_status"] else item["payment_intent"]: item
        for item in body["findings"]
    }


# --- what it finds -------------------------------------------------------------------


def test_the_run_finds_each_kind_of_mismatch(auth_client, db_session, stripe):
    treasurer(auth_client, db_session)

    response = auth_client.post(RUN_URL)

    assert response.status_code == status.HTTP_200_OK, response.text
    body = response.json()
    found = by_reference(body)
    # The payment that matches, the manual one, the other product and the left checkout
    # are nowhere in the findings.
    assert {ref: (item["level"], item["kind"]) for ref, item in found.items()} == {
        NOT_COUNTED: ("problem", "not_counted"),
        DIFFERENT: ("problem", "amount_differs"),
        NOT_AT_STRIPE: ("problem", "not_at_stripe"),
        "pi_unknown": ("problem", "unknown_to_site"),
        REFUNDED_VALID: ("problem", "refunded_ticket_valid"),
        PARTIAL: ("info", "partial_refund_ticket_valid"),
        DISPUTED: ("problem", "disputed"),
        RECENT: ("info", "not_counted"),
    }
    assert found[DIFFERENT]["stripe_amount_cents"] == 4000
    assert found[DIFFERENT]["site_amount_cents"] == 5000
    assert found[NOT_AT_STRIPE]["payment_intent"] == "pi_000304"
    assert found["pi_unknown"]["site_status"] == ""
    assert found[REFUNDED_VALID]["stripe_refunded_cents"] == 5000
    assert body["problems"] == 6
    assert body["infos"] == 2  # the partial refund and the recent one
    assert body["findings_left_out"] == 0


def test_a_recent_mismatch_is_information_not_a_problem(
    auth_client, db_session, stripe
):
    treasurer(auth_client, db_session)

    body = auth_client.post(RUN_URL).json()

    recent = [item for item in body["findings"] if item["reference"] == RECENT]
    assert [(i["level"], i["kind"], i["recent"]) for i in recent] == [
        ("info", "not_counted", True)
    ]


def test_the_totals_of_each_side_are_there(auth_client, db_session, stripe):
    treasurer(auth_client, db_session)

    totals = auth_client.post(RUN_URL).json()["totals"]

    # Stripe: eight of ours paid (not the left checkout nor the other product), one
    # refunded in full and one in part. The site counts six (not the manual one).
    assert totals["stripe_paid"] == 8
    assert totals["stripe_refunded_cents"] == 6000
    assert totals["site_counted"] == 6
    assert totals["site_cents"] == 30000
    assert totals["other_paid"] == 1


def test_the_pages_of_stripe_are_all_read(auth_client, db_session, stripe):
    treasurer(auth_client, db_session)

    auth_client.post(RUN_URL)

    assert stripe.calls == 4  # ten payments, three a page


def test_a_clean_run_has_nothing_to_show(auth_client, db_session, shop):
    for transaction in db_session.scalars(select(Transaction)).all():
        if transaction.reference != OK:
            db_session.delete(transaction)
    db_session.commit()
    fake = FakeStripeReader([intent(OK), intent("", pi="pi_other")])
    app.dependency_overrides[door.stripe_reader] = lambda: fake
    treasurer(auth_client, db_session)

    body = auth_client.post(RUN_URL).json()

    assert (body["problems"], body["infos"], body["findings"]) == (0, 0, [])


# --- what is kept --------------------------------------------------------------------


def test_the_result_is_kept_and_read_without_calling_stripe(
    auth_client, db_session, stripe
):
    treasurer(auth_client, db_session)
    ran = auth_client.post(RUN_URL).json()
    calls = stripe.calls

    response = auth_client.get(LATEST_URL)

    assert response.status_code == status.HTTP_200_OK
    body = response.json()
    assert body["latest"] == ran
    assert body["latest"]["ran_by"] == "Rui Costa"
    assert body["previous"] == []
    assert stripe.calls == calls


def test_before_any_run_there_is_nothing(auth_client, db_session):
    treasurer(auth_client, db_session)

    assert auth_client.get(LATEST_URL).json() == {"latest": None, "previous": []}


def test_the_earlier_runs_are_listed_by_date_only(auth_client, db_session, stripe):
    treasurer(auth_client, db_session)
    first = auth_client.post(RUN_URL).json()
    second = auth_client.post(RUN_URL).json()

    body = auth_client.get(LATEST_URL).json()

    assert body["latest"]["id"] == second["id"]
    assert [run["id"] for run in body["previous"]] == [first["id"]]
    assert set(body["previous"][0]) == {"id", "ran_at", "ran_by", "problems", "infos"}


def test_what_is_kept_has_no_personal_data(auth_client, db_session, stripe):
    treasurer(auth_client, db_session)
    auth_client.post(RUN_URL)

    db_session.expire_all()
    run = db_session.scalar(select(ReconcileRun))
    kept = json.dumps([run.totals, run.findings]).lower()
    for personal in ("ana", "tomás", "gmail", "912345678", NIF, STREET.lower(), "faro"):
        assert personal not in kept.replace("payment_intent", ""), personal
    assert set(run.findings[0]) == {
        "level",
        "kind",
        "recent",
        "reference",
        "payment_intent",
        "site_status",
        "site_amount_cents",
        "stripe_status",
        "stripe_amount_cents",
        "stripe_refunded_cents",
    }


def test_the_run_is_in_the_audit_log_with_counts_only(auth_client, db_session, stripe):
    staff = treasurer(auth_client, db_session)
    run = auth_client.post(RUN_URL).json()

    db_session.expire_all()
    entry = db_session.scalar(
        select(AdminAuditLog).where(AdminAuditLog.action == "payments.reconcile")
    )
    assert entry.actor_user_id == staff.id
    assert entry.target_type == "reconcile_run"
    assert entry.target_id == str(run["id"])
    assert entry.detail == {"problems": 6, "infos": 2}


def test_too_many_findings_are_cut_but_counted(
    auth_client, db_session, stripe, monkeypatch
):
    monkeypatch.setattr(door, "MAX_FINDINGS", 3)
    treasurer(auth_client, db_session)

    body = auth_client.post(RUN_URL).json()

    assert len(body["findings"]) == 3
    assert body["problems"] + body["infos"] == 8
    assert body["findings_left_out"] == 5
    # The problems come before the information.
    assert {item["level"] for item in body["findings"]} == {"problem"}


# --- when Stripe cannot be read ------------------------------------------------------


def test_if_stripe_fails_nothing_is_kept(auth_client, db_session, shop):
    fake = FakeStripeReader([], error=PaymentGatewayError("stripe unreachable"))
    app.dependency_overrides[door.stripe_reader] = lambda: fake
    treasurer(auth_client, db_session)

    response = auth_client.post(RUN_URL)

    assert response.status_code == status.HTTP_502_BAD_GATEWAY
    assert response.json()["detail"]["code"] == "stripe_read_failed"
    assert db_session.scalar(select(func.count(ReconcileRun.id))) == 0
    assert (
        db_session.scalar(
            select(func.count(AdminAuditLog.id)).where(
                AdminAuditLog.action == "payments.reconcile"
            )
        )
        == 0
    )


def test_without_a_stripe_to_read_it_says_so(auth_client, db_session, monkeypatch):
    monkeypatch.setattr(settings, "PAYMENTS_MODE", "simulated")
    treasurer(auth_client, db_session)

    response = auth_client.post(RUN_URL)

    assert response.status_code == status.HTTP_503_SERVICE_UNAVAILABLE
    assert response.json()["detail"]["code"] == "stripe_not_configured"


# --- who may -------------------------------------------------------------------------


@pytest.mark.parametrize("department", list(Department))
def test_only_the_departments_with_the_permission_may_run_it(
    auth_client, db_session, stripe, department
):
    treasurer(auth_client, db_session, department)
    allowed = Permission.PAYMENTS_RECONCILE in PERMISSIONS[department]

    run = auth_client.post(RUN_URL)
    latest = auth_client.get(LATEST_URL)

    expected = status.HTTP_200_OK if allowed else status.HTTP_403_FORBIDDEN
    assert (run.status_code, latest.status_code) == (expected, expected)


def test_the_treasurer_president_and_tech_may(auth_client, db_session):
    allowed = {
        department
        for department in Department
        if Permission.PAYMENTS_RECONCILE in PERMISSIONS[department]
    }
    assert allowed == {
        Department.TESOUREIRO,
        Department.PRESIDENTE,
        Department.TECH,
    }


def test_it_asks_for_the_password_again(auth_client, db_session, stripe):
    treasurer(auth_client, db_session)
    unconfirm(db_session)

    response = auth_client.post(RUN_URL)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert stripe.calls == 0


def test_a_run_a_few_times_an_hour_at_most(
    auth_client, db_session, stripe, monkeypatch
):
    monkeypatch.setattr(settings, "RATE_LIMIT_ADMIN_RECONCILE_PER_HOUR", 2)
    treasurer(auth_client, db_session)

    codes = [auth_client.post(RUN_URL).status_code for _ in range(3)]

    assert codes == [200, 200, status.HTTP_429_TOO_MANY_REQUESTS]


# --- what is new since the run before ---------------------------------------------


def test_the_first_run_has_nothing_to_compare_with(auth_client, db_session, stripe):
    treasurer(auth_client, db_session)

    body = auth_client.post(RUN_URL).json()

    assert body["compared_with"] is None
    assert [item["is_new"] for item in body["findings"]] == [False] * len(
        body["findings"]
    )


def test_a_later_run_marks_only_what_was_not_there_before(
    auth_client, db_session, stripe
):
    treasurer(auth_client, db_session)
    first = auth_client.post(RUN_URL).json()
    # One more payment the site does not know, and an old case that changes kind (the
    # payment of a different amount vanishes from Stripe: now the site counts it alone).
    stripe.intents.append(intent("ENEI-0000000397", pi="pi_new"))
    stripe.intents = [item for item in stripe.intents if item["id"] != "pi_000303"]

    second = auth_client.post(RUN_URL).json()

    assert second["compared_with"] == first["ran_at"]
    fresh = {item["reference"] for item in second["findings"] if item["is_new"]}
    assert fresh == {"ENEI-0000000397", DIFFERENT}
    # What was already there, as it was, is not new.
    assert not any(
        item["is_new"]
        for item in second["findings"]
        if item["reference"] == NOT_COUNTED
    )


def test_newness_is_read_again_from_the_stored_runs(auth_client, db_session, stripe):
    treasurer(auth_client, db_session)
    auth_client.post(RUN_URL)
    stripe.intents.append(intent("ENEI-0000000397", pi="pi_new"))
    ran = auth_client.post(RUN_URL).json()

    latest = auth_client.get(LATEST_URL).json()["latest"]

    assert latest == ran
    assert sum(item["is_new"] for item in latest["findings"]) == 1


def test_an_earlier_run_that_was_cut_is_not_compared_with(
    auth_client, db_session, stripe, monkeypatch
):
    monkeypatch.setattr(door, "MAX_FINDINGS", 3)
    treasurer(auth_client, db_session)
    auth_client.post(RUN_URL)
    monkeypatch.setattr(door, "MAX_FINDINGS", 500)

    body = auth_client.post(RUN_URL).json()

    assert body["compared_with"] is None
    assert not any(item["is_new"] for item in body["findings"])

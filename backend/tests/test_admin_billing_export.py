"""The billing export: the payments of a range of days as a CSV for the invoices
(``POST /api/admin/billing/export``)."""

import csv
import io
import json
from datetime import UTC, datetime

import pytest
from fastapi import status
from sqlalchemy import func, select

from app.core.config import settings
from app.domains.admin import billing_export
from app.domains.admin.models import AdminAuditLog, PaymentRefund
from app.domains.admin.permissions import PERMISSIONS, Department, Permission
from app.domains.payments.models import TransactionStatus
from tests.admin_helpers import (
    confirm_password,
    login,
    make_staff,
    make_user,
    unconfirm,
)
from tests.helpers import seed_ticket_tiers
from tests.test_admin_payments import NIF, STREET, add_payment

URL = "/api/admin/billing/export"
RANGE = {"from": "2026-11-01", "to": "2026-11-30"}


def at(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


@pytest.fixture
def shop(db_session):
    """Payments of several states, paid on the days of November 2026."""
    tiers = seed_ticket_tiers(db_session)
    ana = make_user(db_session, "ana@gmail.com", name="Ana Lúcia Tomás")
    rows = {}
    for number, status_, paid in (
        (1, TransactionStatus.CONFIRMED, "2026-11-09T10:01:00"),
        (2, TransactionStatus.REFUND_DUE, "2026-11-10T11:00:00"),
        (3, TransactionStatus.REFUNDED, "2026-11-11T12:00:00"),
        (4, TransactionStatus.PENDING, None),
        (5, TransactionStatus.FAILED, None),
        (6, TransactionStatus.EXPIRED, None),
    ):
        user = make_user(db_session, f"p{number}@gmail.com", name=f"Pessoa {number}")
        row = add_payment(
            db_session,
            user,
            tiers,
            reference=f"ENEI-000000050{number}",
            status_=status_,
            ticket=None,
        )
        row.confirmed_at = at(paid) if paid else None
        rows[number] = row
    db_session.commit()
    return {"ana": ana, "tiers": tiers, "rows": rows}


def treasurer(client, db_session, department=Department.TESOUREIRO):
    staff = make_staff(db_session, "rui@example.com", department, name="Rui Costa")
    login(client, "rui@example.com")
    confirm_password(client)
    return staff


def table(response) -> list[list[str]]:
    text = response.content.decode("utf-8-sig")
    return list(csv.reader(io.StringIO(text), delimiter=";"))


def entries(db_session):
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog)
            .where(AdminAuditLog.action == "billing.export")
            .order_by(AdminAuditLog.id)
        )
    )


def test_only_the_payments_that_received_money_come_out(auth_client, db_session, shop):
    treasurer(auth_client, db_session)

    response = auth_client.post(URL, json=RANGE)

    assert response.status_code == status.HTTP_200_OK, response.text
    rows = table(response)
    assert [row[0] for row in rows[1:]] == [
        "ENEI-0000000501",
        "ENEI-0000000502",
        "ENEI-0000000503",
    ]
    assert [row[2] for row in rows[1:]] == [
        "Confirmado",
        "A reembolsar",
        "Reembolsado",
    ]


def test_the_columns_and_what_each_one_holds(auth_client, db_session, shop):
    treasurer(auth_client, db_session)

    rows = table(auth_client.post(URL, json=RANGE))

    assert rows[0] == list(billing_export.HEADER)
    first = dict(zip(rows[0], rows[1], strict=True))
    assert first == {
        "referencia": "ENEI-0000000501",
        "data_pagamento": "2026-11-09 10:01",
        "estado": "Confirmado",
        "modalidade": "Passe geral",
        "quantidade": "1",
        "valor_eur": "50,00",
        "codigo_desconto": "EARLY",
        "nome": "Pessoa 1",
        "email": "p1@gmail.com",
        "telefone": "912345678",
        "morada": STREET,
        "codigo_postal": "8000-123",
        "localidade": "Faro",
        "nif": NIF,
        "fornecedor": "stripe",
        "reembolsado_eur": "",
    }


def test_the_file_is_made_for_a_portuguese_spreadsheet(auth_client, db_session, shop):
    treasurer(auth_client, db_session)

    response = auth_client.post(URL, json=RANGE)

    assert response.content.startswith("﻿".encode())
    assert response.content.decode("utf-8-sig").splitlines()[0].count(";") == 15
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    assert response.headers["content-disposition"] == (
        'attachment; filename="pagamentos-2026-11-01_2026-11-30.csv"'
    )
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-rows"] == "3"


def test_the_days_are_lisbon_days_and_both_ends_are_included(
    auth_client, db_session, shop
):
    # 23:30 UTC in July is already the next day in Lisbon (summer time).
    shop["rows"][1].confirmed_at = at("2026-07-14T23:30:00")
    shop["rows"][2].confirmed_at = at("2026-07-15T22:59:00")
    shop["rows"][3].confirmed_at = at("2026-07-15T23:00:00")
    db_session.commit()
    treasurer(auth_client, db_session)

    one_day = auth_client.post(URL, json={"from": "2026-07-15", "to": "2026-07-15"})

    assert [row[0] for row in table(one_day)[1:]] == [
        "ENEI-0000000501",
        "ENEI-0000000502",
    ]


def test_a_cell_a_spreadsheet_could_run_is_neutralised(auth_client, db_session, shop):
    user = shop["rows"][1].user_id
    from app.domains.users.models import User

    db_session.get(User, user).name = '=HYPERLINK("http://x","clica")'
    shop["rows"][1].billing_street = "+351 Rua"
    shop["rows"][2].billing_street = "@SUM(1)"
    shop["rows"][3].billing_street = "-2+3"
    db_session.commit()
    treasurer(auth_client, db_session)

    rows = table(auth_client.post(URL, json=RANGE))

    cells = [cell for row in rows[1:] for cell in row]
    assert not [c for c in cells if c.startswith(("=", "+", "-", "@"))]
    assert rows[1][7] == '\'=HYPERLINK("http://x","clica")'
    assert [row[10] for row in rows[1:]] == ["'+351 Rua", "'@SUM(1)", "'-2+3"]


def test_separators_quotes_and_line_breaks_survive(auth_client, db_session, shop):
    shop["rows"][1].billing_street = 'Rua "A"; n.º 3\nandar 2'
    db_session.commit()
    treasurer(auth_client, db_session)

    rows = table(auth_client.post(URL, json=RANGE))

    assert rows[1][10] == 'Rua "A"; n.º 3\nandar 2'
    assert len(rows[1]) == 16


def test_a_payer_without_a_tax_number_has_empty_cells(auth_client, db_session, shop):
    row = shop["rows"][1]
    row.nif = row.billing_street = row.billing_postal_code = row.billing_city = None
    db_session.commit()
    treasurer(auth_client, db_session)

    first = dict(
        zip(*[table(auth_client.post(URL, json=RANGE))[i] for i in (0, 1)], strict=True)
    )

    assert (
        first["nif"],
        first["morada"],
        first["codigo_postal"],
        first["localidade"],
    ) == ("", "", "", "")


def test_the_entry_has_the_range_and_the_count_and_nobody_s_data(
    auth_client, db_session, shop
):
    staff = treasurer(auth_client, db_session)
    auth_client.post(URL, json=RANGE)

    (entry,) = entries(db_session)

    assert entry.actor_user_id == staff.id
    assert (entry.target_type, entry.target_id) == (
        "billing_export",
        "2026-11-01..2026-11-30",
    )
    assert entry.detail == {"from": "2026-11-01", "to": "2026-11-30", "rows": 3}
    kept = json.dumps(entry.detail) + entry.target_id
    for personal in ("Pessoa", "gmail", NIF, STREET, "912345678"):
        assert personal not in kept


def test_every_export_leaves_its_own_entry(auth_client, db_session, shop):
    treasurer(auth_client, db_session)

    auth_client.post(URL, json=RANGE)
    auth_client.post(URL, json={"from": "2026-11-09", "to": "2026-11-09"})

    assert [e.detail["rows"] for e in entries(db_session)] == [3, 1]


def test_an_empty_range_gives_no_file_and_no_entry(auth_client, db_session, shop):
    treasurer(auth_client, db_session)

    response = auth_client.post(URL, json={"from": "2026-01-01", "to": "2026-01-31"})

    assert response.status_code == status.HTTP_404_NOT_FOUND
    assert response.json()["detail"]["code"] == "nothing_to_export"
    assert entries(db_session) == []


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"from": "2026-11-30", "to": "2026-11-01"}, "range_invalid"),
        ({"from": "2025-11-01", "to": "2026-11-30"}, "range_too_long"),
    ],
)
def test_a_wrong_range_is_refused(auth_client, db_session, shop, body, code):
    treasurer(auth_client, db_session)

    response = auth_client.post(URL, json=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == code
    assert entries(db_session) == []


def test_a_year_and_a_day_is_the_longest_range(auth_client, db_session, shop):
    treasurer(auth_client, db_session)

    longest = auth_client.post(URL, json={"from": "2026-01-01", "to": "2026-12-31"})
    too_long = auth_client.post(URL, json={"from": "2026-01-01", "to": "2027-01-02"})

    assert longest.status_code == status.HTTP_200_OK
    assert too_long.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_too_many_rows_are_refused_not_cut(auth_client, db_session, shop, monkeypatch):
    monkeypatch.setattr(billing_export, "MAX_ROWS", 2)
    treasurer(auth_client, db_session)

    response = auth_client.post(URL, json=RANGE)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "too_many_rows"
    assert entries(db_session) == []


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"from": "2026-11-01"},
        {"from": "ontem", "to": "2026-11-30"},
        {**RANGE, "status": "confirmed"},
    ],
)
def test_the_body_is_only_the_two_days(auth_client, db_session, shop, body):
    treasurer(auth_client, db_session)

    response = auth_client.post(URL, json=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert entries(db_session) == []


@pytest.mark.parametrize("department", list(Department))
def test_only_the_departments_with_the_permission_may(
    auth_client, db_session, shop, department
):
    treasurer(auth_client, db_session, department)
    allowed = Permission.BILLING_EXPORT in PERMISSIONS[department]

    response = auth_client.post(URL, json=RANGE)

    assert (response.status_code == status.HTTP_200_OK) == allowed
    if not allowed:
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert entries(db_session) == []


def test_the_treasurer_president_and_tech_are_the_ones_who_may():
    assert {d for d in Department if Permission.BILLING_EXPORT in PERMISSIONS[d]} == {
        Department.TESOUREIRO,
        Department.PRESIDENTE,
        Department.TECH,
    }


def test_whoever_may_export_may_also_see_the_contacts():
    # The file holds names, emails and phones: a department given the export without
    # the contacts would get through here what the rest of the panel hides from it.
    for department in Department:
        if Permission.BILLING_EXPORT in PERMISSIONS[department]:
            assert Permission.PEOPLE_CONTACT in PERMISSIONS[department], department


def test_it_asks_for_the_password_again(auth_client, db_session, shop):
    treasurer(auth_client, db_session)
    unconfirm(db_session)

    response = auth_client.post(URL, json=RANGE)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert entries(db_session) == []


def test_a_few_exports_an_hour_at_most(auth_client, db_session, shop, monkeypatch):
    monkeypatch.setattr(settings, "RATE_LIMIT_ADMIN_BILLING_EXPORT_PER_HOUR", 2)
    treasurer(auth_client, db_session)

    codes = [auth_client.post(URL, json=RANGE).status_code for _ in range(3)]

    assert codes == [200, 200, status.HTTP_429_TOO_MANY_REQUESTS]
    assert (
        db_session.scalar(
            select(func.count(AdminAuditLog.id)).where(
                AdminAuditLog.action == "billing.export"
            )
        )
        == 2
    )


def test_a_payment_refunded_in_part_says_so_and_how_much(auth_client, db_session, shop):
    """The state is «Reembolsado» only for all of it: the invoice of a part is not
    credited in full."""
    treasurer(auth_client, db_session)
    for number, kind, cents, state in (
        (3, "partial", 2000, "done"),  # refunded in part (5000 charged)
        (2, "partial", 1500, "started"),  # half way: nothing given back yet
    ):
        db_session.add(
            PaymentRefund(
                reference=f"ENEI-000000050{number}",
                kind=kind,
                amount_cents=cents,
                reason="cannot_attend",
                status=state,
                client_key=f"partial-{number}",
            )
        )
    db_session.add(
        PaymentRefund(
            reference="ENEI-0000000501",
            kind="full",
            amount_cents=5000,
            reason="duplicate",
            status="done",
            client_key="full-ENEI-0000000501",
        )
    )
    db_session.commit()

    rows = table(auth_client.post(URL, json=RANGE))

    by_ref = {row[0]: dict(zip(rows[0], row, strict=True)) for row in rows[1:]}
    assert by_ref["ENEI-0000000503"]["estado"] == "Reembolsado em parte"
    assert by_ref["ENEI-0000000503"]["reembolsado_eur"] == "20,00"
    assert by_ref["ENEI-0000000503"]["valor_eur"] == "50,00"
    assert by_ref["ENEI-0000000502"]["estado"] == "A reembolsar"
    assert (
        by_ref["ENEI-0000000502"]["reembolsado_eur"] == ""
    )  # a started row counts for nothing
    assert by_ref["ENEI-0000000501"]["reembolsado_eur"] == "50,00"

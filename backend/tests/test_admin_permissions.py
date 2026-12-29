"""The permission map against the table of ``painel-admin-permissoes.md``.

``TABLE`` is an independent copy of that table: changing who may do something means
changing the code **and** this file, on purpose, in a reviewed PR. The letters are the
departments besides President and Tech, who always have everything.
"""

import pytest

from app.domains.admin.permissions import (
    EDITABLE,
    EDITABLE_DEPARTMENTS,
    FIXED,
    FULL_ACCESS,
    PERMISSIONS,
    Department,
    Permission,
    department_permissions,
    has_full_access,
    level_of,
    permissions_for,
)

T, C, M, L, X = (
    Department.TESOUREIRO,
    Department.COMERCIAL,
    Department.MARKETING,
    Department.LOGISTICA,
    Department.MESA,
)

# permission -> departments (besides President and Tech) that have it
TABLE: dict[str, set[Department]] = {
    "overview.full": set(),
    "stats.read": {T, C, M, X},
    "seats.read": {T, C, M, L, X},
    "people.search": {T, L, X},
    "people.contact": {T, L, X},
    "billing.read": {T},
    "people.fix_name": {X},
    "people.resend_email": {X},
    "tickets.read": {T, C, L, X},
    "tickets.cancel": {T},
    "tickets.courtesy": {C},
    "payments.read": {T},
    "payments.refund": {T},
    "payments.reconcile": {T},
    "sales.manual": {T},
    "billing.export": {T},
    "reports.revenue": {T},
    "pricing.read": {T, C, M},
    "pricing.write": set(),
    "sales.control": set(),
    "codes.read": {T, C, M},
    "codes.write": {C},
    "students.review": {T, X},
    "participants.read": {L, X},
    "shirts.read": {L, X},
    "shirts.ask": {L},
    "meals.read": {L, X},
    "meals.manage": {L},
    "shirts.manage": {L},
    "lodging.read": {L, X},
    "lists.export": {L, X},
    "checkin.scan": {L, X},
    "attendance.read": {L, X},
    "badges.manage": {L, X},
    "certificates.manage": {X},
    "content.agenda": {M, X},
    "content.site": {M},
    "content.partners": set(),
    "content.files": set(),
    "content.cfp": {M, X},
    "support.manage": {X},
    "campaigns.write": {M},
    "campaigns.approve": set(),
    "system.status": set(),
    "audit.read": set(),
    "access.manage": set(),
}


def test_the_table_and_the_code_list_the_same_permissions():
    assert set(TABLE) == {permission.value for permission in Permission}


@pytest.mark.parametrize("permission", sorted(TABLE))
def test_each_permission_goes_to_the_departments_of_the_table(permission):
    expected = TABLE[permission] | set(FULL_ACCESS)

    actual = {
        department
        for department, granted in PERMISSIONS.items()
        if Permission(permission) in granted
    }

    assert actual == expected


@pytest.mark.parametrize("department", sorted(FULL_ACCESS))
def test_president_and_tech_have_every_permission(department):
    assert PERMISSIONS[department] == frozenset(Permission)


def test_every_department_has_an_entry():
    assert set(PERMISSIONS) == set(Department)


def test_only_president_and_tech_can_manage_access_and_read_the_log():
    for permission in (
        Permission.ACCESS_MANAGE,
        Permission.AUDIT_READ,
        Permission.SYSTEM_STATUS,
        Permission.PRICING_WRITE,
        Permission.SALES_CONTROL,
        Permission.CAMPAIGNS_APPROVE,
    ):
        holders = {d for d, granted in PERMISSIONS.items() if permission in granted}
        assert holders == set(FULL_ACCESS), permission


def test_a_person_with_two_departments_has_the_union():
    both = permissions_for({Department.TESOUREIRO, Department.MESA})

    assert both == PERMISSIONS[Department.TESOUREIRO] | PERMISSIONS[Department.MESA]
    assert Permission.PAYMENTS_REFUND in both
    assert Permission.CERTIFICATES_MANAGE in both


def test_nobody_without_a_department_has_anything():
    assert permissions_for(set()) == frozenset()


def test_the_cashier_cannot_touch_prices_or_open_the_sales():
    granted = PERMISSIONS[Department.TESOUREIRO]

    assert Permission.PRICING_WRITE not in granted
    assert Permission.SALES_CONTROL not in granted
    assert Permission.PRICING_READ in granted


def test_the_door_staff_cannot_see_the_tax_number_or_money():
    for department in (Department.MESA, Department.LOGISTICA):
        granted = PERMISSIONS[department]
        assert Permission.BILLING_READ not in granted
        assert Permission.PAYMENTS_READ not in granted
        assert Permission.PAYMENTS_REFUND not in granted


def test_only_the_cashier_and_the_full_access_cancel_a_ticket():
    holders = {
        department
        for department, granted in PERMISSIONS.items()
        if Permission.TICKETS_CANCEL in granted
    }

    assert holders == {Department.TESOUREIRO} | set(FULL_ACCESS)


def test_has_full_access():
    assert has_full_access({Department.TECH})
    assert has_full_access({Department.MESA, Department.PRESIDENTE})
    assert not has_full_access({Department.TESOUREIRO, Department.MESA})
    assert not has_full_access(set())


# --- what the panel may change -------------------------------------------------------

# Independent copy, like ``TABLE``: making one of these editable (or the opposite)
# changes this file, on purpose, in a reviewed PR.
CHANGEABLE = {
    "people.search",
    "people.contact",
    "people.fix_name",
    "people.resend_email",
    "students.review",
    "tickets.read",
    "tickets.courtesy",
    "stats.read",
    "seats.read",
    "pricing.read",
    "codes.read",
    "codes.write",
    "shirts.read",
    "shirts.manage",
    "shirts.ask",
    "participants.read",
    "lodging.read",
    "lists.export",
    "checkin.scan",
    "attendance.read",
    "badges.manage",
    "certificates.manage",
    "content.agenda",
    "content.site",
    "content.partners",
    "content.files",
    "content.cfp",
    "support.manage",
    "campaigns.write",
}


def _on_lines(lines) -> list[str]:
    return [p.value for boxes in lines.values() for box in boxes for p in box]


def test_the_panel_changes_exactly_the_permissions_of_the_copy():
    assert sorted(_on_lines(EDITABLE)) == sorted(CHANGEABLE)


def test_no_permission_is_on_two_lines():
    listed = _on_lines(EDITABLE) + _on_lines(FIXED)

    assert len(listed) == len(set(listed))
    assert not set(EDITABLE) & set(FIXED)


@pytest.mark.parametrize("department", EDITABLE_DEPARTMENTS)
def test_every_default_can_be_drawn_with_the_boxes(department):
    """A default that covered only part of a box would show as unticked and be lost
    on the first save of that line."""
    for item, boxes in (EDITABLE | FIXED).items():
        on_line = frozenset().union(*boxes)
        level = level_of(PERMISSIONS[department], boxes)

        assert PERMISSIONS[department] & on_line == frozenset().union(*boxes[:level]), (
            item
        )


def test_nothing_stored_changes_what_is_not_on_an_editable_line():
    everything_stored = {item: 9 for item in [*EDITABLE, *FIXED, "access.manage"]}
    nothing_stored = {item: 0 for item in [*EDITABLE, *FIXED]}
    for department in EDITABLE_DEPARTMENTS:
        for levels in (everything_stored, nothing_stored):
            granted = department_permissions(department, levels)

            assert {p.value for p in granted} - CHANGEABLE == {
                p.value for p in PERMISSIONS[department]
            } - CHANGEABLE, department


def test_president_and_tech_ignore_anything_stored():
    nothing = {item: 0 for item in EDITABLE}

    for department in FULL_ACCESS:
        assert department_permissions(department, nothing) == frozenset(Permission)

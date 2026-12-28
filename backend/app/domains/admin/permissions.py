"""Who can do what in the admin area: the departments and their permissions.

The **defaults** are code: ``tests/test_admin_permissions.py`` carries the table of
``painel-admin-permissoes.md`` as an independent copy and fails if this map drifts
from it, so a default cannot change by accident. President and Tech may change, from
the panel, what each of the other departments has on the lines of ``EDITABLE``; the
database keeps only what differs from the default (``permission_levels``). Everything
outside ``EDITABLE`` (access, the log, money, tax numbers, meals, prices, the sales,
approving campaigns) is code only: no row can give or take it.

* A **department** is what a person is given (``staff_access`` rows); one person can
  hold several, and the permissions are the union.
* **President and Tech** have every permission, including the ones nobody else has
  (``access.manage``, ``audit.read``, ``system.status``, ``campaigns.approve`` ...).
* Read and write are separate keys when a department can see but not change.
"""

from collections.abc import Mapping
from enum import StrEnum


class Department(StrEnum):
    PRESIDENTE = "presidente"
    TECH = "tech"
    TESOUREIRO = "tesoureiro"
    COMERCIAL = "comercial"
    MARKETING = "marketing"
    LOGISTICA = "logistica"
    MESA = "mesa"


# Whoever holds one of these has everything and is the only one who gives or takes
# access. The panel can never be left without at least one such person.
FULL_ACCESS = frozenset({Department.PRESIDENTE, Department.TECH})


class Permission(StrEnum):
    # Overview
    OVERVIEW_FULL = "overview.full"
    STATS_READ = "stats.read"
    SEATS_READ = "seats.read"
    # People and tickets
    PEOPLE_SEARCH = "people.search"
    PEOPLE_CONTACT = "people.contact"
    BILLING_READ = "billing.read"
    PEOPLE_FIX_NAME = "people.fix_name"
    PEOPLE_RESEND_EMAIL = "people.resend_email"
    TICKETS_READ = "tickets.read"
    TICKETS_CANCEL = "tickets.cancel"
    TICKETS_COURTESY = "tickets.courtesy"
    # Payments and money
    PAYMENTS_READ = "payments.read"
    PAYMENTS_REFUND = "payments.refund"
    PAYMENTS_RECONCILE = "payments.reconcile"
    SALES_MANUAL = "sales.manual"
    BILLING_EXPORT = "billing.export"
    REPORTS_REVENUE = "reports.revenue"
    # Prices and sales
    PRICING_READ = "pricing.read"
    PRICING_WRITE = "pricing.write"
    SALES_CONTROL = "sales.control"
    CODES_READ = "codes.read"
    CODES_WRITE = "codes.write"
    # Students
    STUDENTS_REVIEW = "students.review"
    # Participants and logistics
    PARTICIPANTS_READ = "participants.read"
    SHIRTS_READ = "shirts.read"
    SHIRTS_ASK = "shirts.ask"
    SHIRTS_MANAGE = "shirts.manage"
    MEALS_READ = "meals.read"
    MEALS_MANAGE = "meals.manage"
    LODGING_READ = "lodging.read"
    LISTS_EXPORT = "lists.export"
    # At the event
    CHECKIN_SCAN = "checkin.scan"
    ATTENDANCE_READ = "attendance.read"
    BADGES_MANAGE = "badges.manage"
    CERTIFICATES_MANAGE = "certificates.manage"
    # Site content
    CONTENT_AGENDA = "content.agenda"
    CONTENT_SITE = "content.site"
    CONTENT_PARTNERS = "content.partners"
    CONTENT_FILES = "content.files"
    CONTENT_CFP = "content.cfp"
    # Communication
    SUPPORT_MANAGE = "support.manage"
    CAMPAIGNS_WRITE = "campaigns.write"
    CAMPAIGNS_APPROVE = "campaigns.approve"
    # System
    SYSTEM_STATUS = "system.status"
    AUDIT_READ = "audit.read"
    ACCESS_MANAGE = "access.manage"


# A route that any person with access may open (``GET /admin/me``): it names no
# permission, but it still has to say so.
ANY_STAFF = "staff.any"

_D = Department
_P = Permission

# Permission -> the departments besides President and Tech that have it.
_GRANTED: dict[Permission, frozenset[Department]] = {
    _P.OVERVIEW_FULL: frozenset(),
    _P.STATS_READ: frozenset({_D.TESOUREIRO, _D.COMERCIAL, _D.MARKETING, _D.MESA}),
    _P.SEATS_READ: frozenset(
        {_D.TESOUREIRO, _D.COMERCIAL, _D.MARKETING, _D.LOGISTICA, _D.MESA}
    ),
    _P.PEOPLE_SEARCH: frozenset({_D.TESOUREIRO, _D.LOGISTICA, _D.MESA}),
    _P.PEOPLE_CONTACT: frozenset({_D.TESOUREIRO, _D.LOGISTICA, _D.MESA}),
    _P.BILLING_READ: frozenset({_D.TESOUREIRO}),
    _P.PEOPLE_FIX_NAME: frozenset({_D.MESA}),
    _P.PEOPLE_RESEND_EMAIL: frozenset({_D.MESA}),
    _P.TICKETS_READ: frozenset({_D.TESOUREIRO, _D.COMERCIAL, _D.LOGISTICA, _D.MESA}),
    _P.TICKETS_CANCEL: frozenset({_D.TESOUREIRO}),
    _P.TICKETS_COURTESY: frozenset({_D.COMERCIAL}),
    _P.PAYMENTS_READ: frozenset({_D.TESOUREIRO}),
    _P.PAYMENTS_REFUND: frozenset({_D.TESOUREIRO}),
    _P.PAYMENTS_RECONCILE: frozenset({_D.TESOUREIRO}),
    _P.SALES_MANUAL: frozenset({_D.TESOUREIRO}),
    _P.BILLING_EXPORT: frozenset({_D.TESOUREIRO}),
    _P.REPORTS_REVENUE: frozenset({_D.TESOUREIRO}),
    _P.PRICING_READ: frozenset({_D.TESOUREIRO, _D.COMERCIAL, _D.MARKETING}),
    _P.PRICING_WRITE: frozenset(),
    _P.SALES_CONTROL: frozenset(),
    _P.CODES_READ: frozenset({_D.TESOUREIRO, _D.COMERCIAL, _D.MARKETING}),
    _P.CODES_WRITE: frozenset({_D.COMERCIAL}),
    _P.STUDENTS_REVIEW: frozenset({_D.TESOUREIRO, _D.MESA}),
    _P.PARTICIPANTS_READ: frozenset({_D.LOGISTICA, _D.MESA}),
    _P.SHIRTS_READ: frozenset({_D.LOGISTICA, _D.MESA}),
    _P.SHIRTS_ASK: frozenset({_D.LOGISTICA}),
    _P.SHIRTS_MANAGE: frozenset({_D.LOGISTICA}),
    _P.MEALS_READ: frozenset({_D.LOGISTICA, _D.MESA}),
    _P.MEALS_MANAGE: frozenset({_D.LOGISTICA}),
    _P.LODGING_READ: frozenset({_D.LOGISTICA, _D.MESA}),
    _P.LISTS_EXPORT: frozenset({_D.LOGISTICA, _D.MESA}),
    _P.CHECKIN_SCAN: frozenset({_D.LOGISTICA, _D.MESA}),
    _P.ATTENDANCE_READ: frozenset({_D.LOGISTICA, _D.MESA}),
    _P.BADGES_MANAGE: frozenset({_D.LOGISTICA, _D.MESA}),
    _P.CERTIFICATES_MANAGE: frozenset({_D.MESA}),
    _P.CONTENT_AGENDA: frozenset({_D.MARKETING, _D.MESA}),
    _P.CONTENT_SITE: frozenset({_D.MARKETING}),
    # Only President and Tech, so that the logos of the site stay in their hands.
    _P.CONTENT_PARTNERS: frozenset(),
    # Public files (brochure, partners guide): only President and Tech.
    _P.CONTENT_FILES: frozenset(),
    _P.CONTENT_CFP: frozenset({_D.MARKETING, _D.MESA}),
    _P.SUPPORT_MANAGE: frozenset({_D.MESA}),
    _P.CAMPAIGNS_WRITE: frozenset({_D.MARKETING}),
    _P.CAMPAIGNS_APPROVE: frozenset(),
    _P.SYSTEM_STATUS: frozenset(),
    _P.AUDIT_READ: frozenset(),
    _P.ACCESS_MANAGE: frozenset(),
}


def _boxes(*boxes: Permission | tuple[Permission, ...]) -> tuple[frozenset, ...]:
    return tuple(frozenset(box if isinstance(box, tuple) else (box,)) for box in boxes)


# The lines of the «Permissões» screen that can be changed per department. Each entry
# is one box, in the order of the screen, and a box includes the ones before it
# («Alterar» includes «Ver»): what a department has on a line is a **level**, the
# number of boxes ticked from the first. A permission is on one line only.
EDITABLE: dict[str, tuple[frozenset[Permission], ...]] = {
    # People and tickets
    "people": _boxes(
        (_P.PEOPLE_SEARCH, _P.PEOPLE_CONTACT),
        (_P.PEOPLE_FIX_NAME, _P.PEOPLE_RESEND_EMAIL),
    ),
    "students": _boxes(_P.STUDENTS_REVIEW),
    "tickets": _boxes(_P.TICKETS_READ),
    "courtesy": _boxes(_P.TICKETS_COURTESY),
    # Sales
    "stats": _boxes(_P.STATS_READ),
    "seats": _boxes(_P.SEATS_READ),
    "pricing": _boxes(_P.PRICING_READ),
    "codes": _boxes(_P.CODES_READ, _P.CODES_WRITE),
    # Logistics
    "shirts": _boxes(_P.SHIRTS_READ, (_P.SHIRTS_MANAGE, _P.SHIRTS_ASK)),
    "participants": _boxes(_P.PARTICIPANTS_READ),
    "lodging": _boxes(_P.LODGING_READ),
    "export": _boxes(_P.LISTS_EXPORT),
    # At the event
    "checkin": _boxes(_P.CHECKIN_SCAN),
    "attendance": _boxes(_P.ATTENDANCE_READ),
    "badges": _boxes(_P.BADGES_MANAGE),
    "certificates": _boxes(_P.CERTIFICATES_MANAGE),
    # Site content
    "agenda": _boxes(_P.CONTENT_AGENDA),
    "team": _boxes(_P.CONTENT_SITE),
    "partners": _boxes(_P.CONTENT_PARTNERS),
    "files": _boxes(_P.CONTENT_FILES),
    "cfp": _boxes(_P.CONTENT_CFP),
    # Communication (approving a campaign stays with President and Tech)
    "support": _boxes(_P.SUPPORT_MANAGE),
    "emails": _boxes(_P.CAMPAIGNS_WRITE),
}

# Lines the screen shows, ticked as the code says, that nobody changes there.
FIXED: dict[str, tuple[frozenset[Permission], ...]] = {
    "payments": _boxes(
        _P.PAYMENTS_READ,
        (_P.PAYMENTS_REFUND, _P.PAYMENTS_RECONCILE, _P.SALES_MANUAL),
    ),
    "billing": _boxes(_P.BILLING_READ),
    "meals": _boxes(_P.MEALS_READ, _P.MEALS_MANAGE),
}

# The departments whose lines can be changed (President and Tech always have all).
EDITABLE_DEPARTMENTS = tuple(d for d in Department if d not in FULL_ACCESS)


def level_of(granted: frozenset[Permission], boxes: tuple[frozenset, ...]) -> int:
    """How many boxes of a line, from the first, ``granted`` covers."""
    level = 0
    for box in boxes:
        if not box <= granted:
            break
        level += 1
    return level


def _build() -> dict[Department, frozenset[Permission]]:
    everything = frozenset(Permission)
    result = {department: everything for department in FULL_ACCESS}
    for department in Department:
        if department in FULL_ACCESS:
            continue
        result[department] = frozenset(
            permission
            for permission, departments in _GRANTED.items()
            if department in departments
        )
    return result


PERMISSIONS: dict[Department, frozenset[Permission]] = _build()


def department_permissions(
    department: Department, levels: Mapping[str, int] | None = None
) -> frozenset[Permission]:
    """What ``department`` has: its default, with each line in ``levels`` replacing the
    default of that line. A line that is not editable is ignored, whatever it says, and
    so is anything for President or Tech."""
    granted = set(PERMISSIONS[department])
    if department in FULL_ACCESS:
        return frozenset(granted)
    for item, level in (levels or {}).items():
        boxes = EDITABLE.get(item)
        if boxes is None:
            continue
        for box in boxes:
            granted -= box
        for box in boxes[: max(level, 0)]:
            granted |= box
    return frozenset(granted)


def permissions_for(
    departments: set[Department] | frozenset[Department],
    levels: Mapping[Department, Mapping[str, int]] | None = None,
) -> frozenset[Permission]:
    """The permissions of a person who holds ``departments`` (their union). ``levels``
    is what the panel changed (``permission_levels.stored_levels``)."""
    granted: set[Permission] = set()
    for department in departments:
        granted |= department_permissions(department, (levels or {}).get(department))
    return frozenset(granted)


def has_full_access(departments: set[Department] | frozenset[Department]) -> bool:
    return bool(FULL_ACCESS & set(departments))

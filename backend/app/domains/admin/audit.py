"""The log of what people do in the admin area (and of what the command line does).

Rules every caller gets for free:

* ``record`` writes in the **same transaction** as the change it describes: if the
  change is rolled back the entry goes with it, and if the entry cannot be written
  (``flush`` raises) the action fails. An action that cannot be recorded is not done.
* The ``action`` comes from a closed list (``AuditAction``). A route that changes
  something declares its action with ``openapi_extra=audited(...)``, and
  ``tests/test_admin_audit.py`` fails for any ``POST``, ``PUT``, ``PATCH`` or
  ``DELETE`` under ``/api/admin`` that does not.
* ``detail`` holds ids and what changed, **never personal data**: ``check_detail``
  refuses keys such as ``nif`` or ``email``, and values that look like an email address
  or a nine-digit number. Reading a tax number is recorded as "field read", not as its
  value.
"""

import getpass
import json
import math
import re
from datetime import UTC, datetime, timedelta
from enum import StrEnum

from fastapi import APIRouter, FastAPI
from fastapi.routing import APIRoute
from sqlalchemy import delete, text
from sqlalchemy.orm import Session
from starlette.routing import BaseRoute

from app.domains.admin.models import AdminAuditLog
from app.domains.users.models import User

RETENTION_DAYS = 730
MIN_RETENTION_DAYS = 365
MAX_DETAIL_CHARS = 2000
MAX_STRING_CHARS = 200
MAX_LIST_ITEMS = 20
MAX_DEPTH = 3
CLI_PREFIX = "cli:"
ADMIN_PATH_PREFIX = "/api/admin"
WRITE_METHODS = {"post", "put", "patch", "delete"}
AUDIT_OPENAPI_KEY = "x-audit-action"
READ_ONLY_OPENAPI_KEY = "x-read-only-post"

FORBIDDEN_KEY_PARTS = {
    "password",
    "passwd",
    "token",
    "secret",
    "nif",
    "email",
    "phone",
    "telefone",
    "telemovel",
    "address",
    "morada",
    "street",
    "postal",
    "iban",
    "cvv",
    "card",
}
EMAIL_LIKE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
# The reference of a payment (ENEI- and ten digits) is an id, not a phone number.
PAYMENT_REFERENCE = re.compile(r"ENEI-\d{10}")
# A tax or phone number once the spaces, dots and dashes between its digits are gone.
SEPARATOR_BETWEEN_DIGITS = re.compile(r"(?<=\d)[ .\-](?=\d)")
LONG_NUMBER = re.compile(r"(?<!\d)\d{9,15}(?!\d)")


class AuditAction(StrEnum):
    """Every action that can be recorded; a route that adds one adds it here."""

    ACCESS_GRANT = "access.grant"
    ACCESS_REVOKE = "access.revoke"
    ACCESS_PERMISSIONS = "access.permissions"
    SETTINGS_UPDATE = "settings.update"
    CFP_COMMITTEE_ADD = "cfp.committee_add"
    CFP_COMMITTEE_UPDATE = "cfp.committee_update"
    CFP_COMMITTEE_REMOVE = "cfp.committee_remove"
    CONTENT_PARTNER_ADD = "content.partner_add"
    CONTENT_PARTNER_UPDATE = "content.partner_update"
    CONTENT_PARTNER_REMOVE = "content.partner_remove"
    CONTENT_PARTNER_REORDER = "content.partner_reorder"
    CONTENT_MEMBER_ADD = "content.member_add"
    CONTENT_MEMBER_UPDATE = "content.member_update"
    CONTENT_MEMBER_REMOVE = "content.member_remove"
    CONTENT_MEMBER_REORDER = "content.member_reorder"
    CONTENT_TEAM_ORDER = "content.team_order"
    CONTENT_AGENDA_ADD = "content.agenda_add"
    CONTENT_AGENDA_UPDATE = "content.agenda_update"
    CONTENT_AGENDA_REMOVE = "content.agenda_remove"
    PEOPLE_FIX_NAME = "people.fix_name"
    PEOPLE_RESEND_EMAIL = "people.resend_email"
    PAYMENT_REFUND = "payments.refund"
    PAYMENT_REFUND_FAILED = "payments.refund_failed"
    PAYMENT_PARTIAL_REFUND = "payments.partial_refund"
    PAYMENT_PARTIAL_REFUND_FAILED = "payments.partial_refund_failed"
    STUDENT_PROOF_APPROVE = "students.proof_approve"
    STUDENT_PROOF_REJECT = "students.proof_reject"
    BILLING_EXPORT = "billing.export"
    TICKET_CANCEL = "tickets.cancel"
    PAYMENT_RECONCILE = "payments.reconcile"
    PAYMENT_SYNC = "payments.sync"
    FILE_UPLOAD = "files.upload"
    FILE_REPLACE = "files.replace"
    FILE_RENAME = "files.rename"
    FILE_DELETE = "files.delete"
    REAUTH_FAILED = "session.reauth_failed"
    SESSION_LOGIN = "session.login"
    SESSION_LOGIN_FAILED = "session.login_failed"
    SESSION_LOGIN_DENIED = "session.login_denied"
    SENSITIVE_READ = "data.sensitive_read"


class AuditDetailError(ValueError):
    """The ``detail`` of an entry would hold personal data or is not plain data."""


def audited(action: AuditAction) -> dict[str, str]:
    """``openapi_extra`` of a route that changes something: names its action."""
    return {AUDIT_OPENAPI_KEY: AuditAction(action).value}


def iter_routes(routes: list[BaseRoute], prefix: str = ""):
    """Every route with its full path, looking inside the routers that were included.

    ``app.routes`` does not list the routes of an included router one by one (FastAPI
    keeps the router and its prefix), so they are walked here. A canary test checks
    that ``/api/admin/me`` is found, so a FastAPI change that breaks this cannot make
    the audit rule pass for lack of routes.
    """
    for route in routes:
        if hasattr(route, "original_router") and hasattr(route, "include_context"):
            yield from iter_routes(
                route.original_router.routes, prefix + route.include_context.prefix
            )
        else:
            yield prefix + getattr(route, "path", ""), route


def _writes_without_action(route: APIRoute) -> list[str]:
    methods = {method.upper() for method in route.methods}
    writes = methods & {method.upper() for method in WRITE_METHODS}
    if not writes or _declares_audit(writes, route.openapi_extra):
        return []
    return sorted(writes)


def read_only_post() -> dict[str, bool]:
    """``openapi_extra`` of a ``POST`` that changes nothing: a search whose terms must
    not travel in the URL. It is an explicit, greppable exception, and only a ``POST``
    can have it."""
    return {READ_ONLY_OPENAPI_KEY: True}


def _declares_audit(methods: set[str], openapi_extra: dict | None) -> bool:
    """True when a route that writes says what it records (or is a read-only POST)."""
    extra = openapi_extra or {}
    valid = {action.value for action in AuditAction}
    if extra.get(AUDIT_OPENAPI_KEY) in valid:
        return True
    return methods == {"POST"} and extra.get(READ_ONLY_OPENAPI_KEY) is True


def routes_without_audit(app: FastAPI) -> list[str]:
    """What under ``/api/admin`` writes without declaring an audit action.

    Walks the real routes, not the OpenAPI schema: a route with
    ``include_in_schema=False`` is still a route. A mount or a websocket under the
    admin prefix cannot declare an action, so it is reported too.
    """
    missing = []
    for path, route in iter_routes(app.routes):
        if not path.startswith(ADMIN_PATH_PREFIX):
            continue
        if not isinstance(route, APIRoute):
            missing.append(f"{type(route).__name__} {path}")
            continue
        missing.extend(f"{method} {path}" for method in _writes_without_action(route))
    return missing


class AuditedRouter(APIRouter):
    """A router that refuses, when the app starts, a writing route with no action.

    Every ``POST``, ``PUT``, ``PATCH`` or ``DELETE`` on it must carry
    ``openapi_extra=audited(...)``. The check is in ``add_api_route``, so it also
    covers routes hidden from the schema, and a route that forgets it stops the
    server from starting instead of reaching production.
    """

    def add_api_route(self, path, endpoint, **kwargs):
        methods = {method.upper() for method in (kwargs.get("methods") or ["GET"])}
        writes = methods & {method.upper() for method in WRITE_METHODS}
        if writes and not _declares_audit(writes, kwargs.get("openapi_extra")):
            raise RuntimeError(
                f"{sorted(writes)} {self.prefix}{path} changes data but declares no "
                "audit action: add openapi_extra=audited(AuditAction.X)"
            )
        return super().add_api_route(path, endpoint, **kwargs)


def _looks_personal(text_value: str) -> bool:
    """An email address, or a run of 9 to 15 digits (a tax or phone number, with or
    without spaces, dots, dashes or a country prefix). A heuristic and a last line of
    defence: the first one is that the caller never passes such data."""
    if EMAIL_LIKE.search(text_value):
        return True
    digits = PAYMENT_REFERENCE.sub("", text_value)
    digits = SEPARATOR_BETWEEN_DIGITS.sub("", digits)
    return bool(LONG_NUMBER.search(digits))


def _check_value(key: str, value: object, depth: int) -> None:
    if value is None or isinstance(value, bool | int):
        return
    if isinstance(value, float):
        if not math.isfinite(value):
            raise AuditDetailError(f"{key!r} is not a finite number")
        return
    if isinstance(value, str):
        if len(value) > MAX_STRING_CHARS:
            raise AuditDetailError(f"{key!r} is longer than {MAX_STRING_CHARS}")
        if _looks_personal(value):
            raise AuditDetailError(f"{key!r} looks like personal data")
        return
    if depth >= MAX_DEPTH:
        raise AuditDetailError(f"{key!r} is nested too deep")
    if isinstance(value, list | tuple):
        if len(value) > MAX_LIST_ITEMS:
            raise AuditDetailError(f"{key!r} has more than {MAX_LIST_ITEMS} items")
        for item in value:
            _check_value(key, item, depth + 1)
        return
    if isinstance(value, dict):
        _check_mapping(value, depth + 1)
        return
    raise AuditDetailError(f"{key!r} is not plain data ({type(value).__name__})")


def _check_mapping(detail: dict, depth: int) -> None:
    for key, value in detail.items():
        if not isinstance(key, str):
            raise AuditDetailError("detail keys must be strings")
        parts = set(re.split(r"[^a-z0-9]+", key.lower()))
        if parts & FORBIDDEN_KEY_PARTS:
            raise AuditDetailError(f"{key!r} may hold personal data or a secret")
        _check_value(key, value, depth)


def check_detail(detail: dict | None) -> dict:
    """Return ``detail`` if it is safe to store, or raise ``AuditDetailError``."""
    detail = {} if detail is None else detail
    if not isinstance(detail, dict):
        raise AuditDetailError("detail must be a dict")
    _check_mapping(detail, 0)
    if len(json.dumps(detail, default=str)) > MAX_DETAIL_CHARS:
        raise AuditDetailError(f"detail is longer than {MAX_DETAIL_CHARS} characters")
    return detail


def cli_actor_label() -> str:
    """Who is logged in on the server when a command line tool changes something."""
    try:
        name = getpass.getuser()
    except (KeyError, OSError):
        name = "unknown"
    return f"{CLI_PREFIX}{name}"[:80]


def record(
    db: Session,
    action: AuditAction,
    *,
    actor: User | str,
    target_type: str | None = None,
    target_id: int | str | None = None,
    detail: dict | None = None,
) -> AdminAuditLog:
    """Add an entry to the transaction of ``db``; it is committed with the change.

    ``actor`` is the ``User`` who did it, or ``cli_actor_label()`` for a command line.
    """
    if isinstance(actor, User):
        if actor.id is None:
            raise ValueError("the actor must be saved (it has no id yet)")
        actor_user_id, actor_label = actor.id, f"user:{actor.id}"
    elif isinstance(actor, str) and actor.startswith(CLI_PREFIX):
        actor_user_id, actor_label = None, actor[:80]
    else:
        raise ValueError("actor must be a User or a 'cli:<name>' label")

    entry = AdminAuditLog(
        # The moment it is written, not the start of the transaction (``now()``).
        at=datetime.now(UTC),
        actor_user_id=actor_user_id,
        actor_label=actor_label,
        action=AuditAction(action).value,
        target_type=target_type,
        target_id=None if target_id is None else str(target_id),
        detail=check_detail(detail),
    )
    db.add(entry)
    # Written now, not at the commit: if it cannot be stored the action fails here.
    db.flush()
    return entry


def record_sensitive_read(
    db: Session,
    *,
    actor: User,
    target_type: str,
    target_id: int | str,
    fields: list[str],
) -> AdminAuditLog:
    """Record that ``fields`` (names, never values) of a person were opened, and
    commit at once.

    A read has no change to commit with it, and the session dependency has already
    ended its transaction, so the entry is committed here, before the route answers.
    """
    if db.new or db.dirty or db.deleted:
        raise RuntimeError(
            "record_sensitive_read commits: the session has changes pending"
        )
    entry = record(
        db,
        AuditAction.SENSITIVE_READ,
        actor=actor,
        target_type=target_type,
        target_id=target_id,
        detail={"fields": sorted(fields)},
    )
    db.commit()
    return entry


def purge_old_entries(
    db: Session, retention_days: int = RETENTION_DAYS, now: datetime | None = None
) -> int:
    """Delete the entries older than ``retention_days``; returns how many.

    The only place that deletes from the log: it sets the flag that lets the trigger
    pass a delete, for this transaction only. The trigger itself still refuses entries
    younger than a year, whatever is asked here.
    """
    if retention_days < MIN_RETENTION_DAYS:
        raise ValueError(f"retention cannot be under {MIN_RETENTION_DAYS} days")
    cutoff = (now or datetime.now(UTC)) - timedelta(days=retention_days)
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SET LOCAL app.audit_purge = 'on'"))
    result = db.execute(delete(AdminAuditLog).where(AdminAuditLog.at < cutoff))
    db.commit()
    return result.rowcount

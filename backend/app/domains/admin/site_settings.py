"""Values the team changes from the panel, from a closed list written in code.

``SETTINGS`` is the whole list: a key that is not there cannot be read, written or
stored. Each entry says what the value is (a whole number, a yes/no, a date, one of a
few words), its limits, which permission reads it and which changes it. **Secrets, the
payment gateway and the keys of the payment provider are never settings.**

A value is looked up in this order: the row in ``site_settings``, then the environment
variable (``env``), then ``default``. Taking the row away (``reset``) gives the previous
behaviour back, so a wrong value is never a one-way door.

Several processes may serve the site, so what one of them writes reaches the others
through the database: values are cached for ``CACHE_SECONDS`` (and the writer's own
cache is cleared at once), except the keys marked ``immediate``, which are read from the
database every time (the emergency stop of the payments is one: a few seconds of
delay would be too many).
"""

import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.locks import lock_until_commit
from app.domains.admin.audit import AuditAction, record
from app.domains.admin.models import SiteSetting
from app.domains.admin.permissions import Permission
from app.domains.users.models import User

CACHE_SECONDS = 10
KEY_FORMAT = re.compile(r"[a-z][a-z0-9_]{0,63}")
DATETIME_FORMAT = "%Y-%m-%dT%H:%M:%SZ"
Kind = Literal["int", "bool", "datetime", "choice"]
Source = Literal["database", "environment", "default"]


class SettingError(Exception):
    """A refused change; ``code`` is stable, ``message`` is for people."""

    def __init__(self, code: str, message: str, status_code: int = 422):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.status_code = status_code


@dataclass(frozen=True)
class SettingSpec:
    key: str
    kind: Kind
    read: Permission
    write: Permission
    label: str
    # ``env`` names an attribute of ``app.core.config.settings``; ``default`` is used
    # when there is none.
    env: str | None = None
    default: object = None
    minimum: int | datetime | None = None
    maximum: int | datetime | None = None
    choices: tuple[str, ...] = ()
    nullable: bool = False
    # Read from the database on every call instead of every ``CACHE_SECONDS``.
    immediate: bool = False
    # Changing it needs the password again (enforced by the route).
    sensitive: bool = False

    def __post_init__(self) -> None:
        if not KEY_FORMAT.fullmatch(self.key):
            raise ValueError(f"bad setting key {self.key!r}")
        if self.kind == "int" and (self.minimum is None or self.maximum is None):
            raise ValueError(f"{self.key}: a number needs a minimum and a maximum")
        if self.kind == "choice" and not self.choices:
            raise ValueError(f"{self.key}: a choice needs its words")
        if self.kind in {"bool", "choice"} and (
            self.minimum is not None or self.maximum is not None
        ):
            raise ValueError(f"{self.key}: limits do not apply to a {self.kind}")
        if self.kind != "choice" and self.choices:
            raise ValueError(f"{self.key}: only a choice has words")


def _cfp_date(
    key: str, label: str, *, default: datetime | None = None, nullable: bool = False
) -> SettingSpec:
    """A date of the Call for Papers page (``GET /api/cfp/dates``). The limits only
    catch a mistyped year."""
    return SettingSpec(
        key,
        "datetime",
        read=Permission.CONTENT_CFP,
        write=Permission.CONTENT_CFP,
        label=f"Call for Papers: {label}",
        default=default,
        nullable=nullable,
        minimum=datetime(2026, 1, 1, tzinfo=UTC),
        maximum=datetime(2027, 12, 31, 23, 59, 59, tzinfo=UTC),
    )


# The closed list. A setting is added together with the feature that reads it (a key
# nobody reads would only be a field that does nothing).
# The Call for Papers opens and closes on a date that always exists; the others are
# empty until decided (the page then says "To be announced").
SETTINGS: dict[str, SettingSpec] = {
    entry.key: entry
    for entry in (
        _cfp_date(
            "cfp_opens_at",
            "abertura das submissões",
            default=datetime(2027, 1, 1, tzinfo=UTC),
        ),
        _cfp_date(
            "cfp_closes_at",
            "prazo das submissões",
            default=datetime(2027, 1, 31, 23, 59, 59, tzinfo=UTC),
        ),
        _cfp_date("cfp_notification_at", "resposta aos autores", nullable=True),
        _cfp_date("cfp_camera_ready_at", "versão final (camera-ready)", nullable=True),
        _cfp_date("cfp_registration_at", "inscrição dos autores", nullable=True),
        # Depois do evento já não há refeições: o limite é o último dia.
        SettingSpec(
            "dietary_closes_at",
            "datetime",
            read=Permission.MEALS_READ,
            write=Permission.MEALS_MANAGE,
            label="Refeições: data limite das restrições alimentares",
            default=datetime(2027, 3, 18, 23, 59, 59, tzinfo=UTC),
            minimum=datetime(2026, 1, 1, tzinfo=UTC),
            maximum=datetime(2027, 4, 4, 22, 59, 59, tzinfo=UTC),
        ),
        # Sem valor no painel vale a variável de ambiente (ou o início do evento).
        SettingSpec(
            "shirt_size_change_until",
            "datetime",
            read=Permission.SHIRTS_READ,
            write=Permission.SHIRTS_MANAGE,
            label="Camisolas: data limite para mudar o tamanho",
            env="SHIRT_SIZE_CHANGE_UNTIL",
            minimum=datetime(2026, 1, 1, tzinfo=UTC),
            maximum=datetime(2027, 4, 4, 22, 59, 59, tzinfo=UTC),
        ),
    )
}

# The dates of the Call for Papers that must come one after the other; one that is not
# decided yet is skipped. The registration of the authors has no place in this order.
CFP_DATE_ORDER = (
    "cfp_opens_at",
    "cfp_closes_at",
    "cfp_notification_at",
    "cfp_camera_ready_at",
)

_MISSING = object()
_lock = threading.Lock()
_cache: dict[str, tuple[float, object]] = {}
_clock: Callable[[], float] = time.monotonic


def clear_cache() -> None:
    with _lock:
        _cache.clear()


def spec_for(key: str) -> SettingSpec:
    spec = SETTINGS.get(key)
    if spec is None:
        raise SettingError("unknown_setting", "No such setting.", status_code=404)
    return spec


def _format_datetime(value: datetime) -> str:
    return value.astimezone(UTC).strftime(DATETIME_FORMAT)


def validate(spec: SettingSpec, value: object) -> object:
    """The value in the form it is stored (JSON), or ``SettingError``."""
    if value is None:
        if spec.nullable:
            return None
        raise SettingError("invalid_value", f"{spec.label} cannot be empty.")
    if spec.kind == "bool":
        if type(value) is not bool:
            raise SettingError("invalid_value", f"{spec.label} must be true or false.")
        return value
    if spec.kind == "int":
        # ``True`` is an ``int`` in Python and a float with no decimals is not a count.
        if type(value) is not int:
            raise SettingError("invalid_value", f"{spec.label} must be a whole number.")
        if not spec.minimum <= value <= spec.maximum:
            raise SettingError(
                "invalid_value",
                f"{spec.label} must be between {spec.minimum} and {spec.maximum}.",
            )
        return value
    if spec.kind == "choice":
        if not isinstance(value, str) or value not in spec.choices:
            raise SettingError(
                "invalid_value",
                f"{spec.label} must be one of: {', '.join(spec.choices)}.",
            )
        return value
    # datetime: ISO text with a timezone, stored in UTC down to the second.
    if not isinstance(value, str) or len(value) > 40:
        raise SettingError("invalid_value", f"{spec.label} must be a date and time.")
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        raise SettingError(
            "invalid_value", f"{spec.label} must be a date and time."
        ) from None
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise SettingError("invalid_value", f"{spec.label} must include its time zone.")
    try:
        parsed = parsed.astimezone(UTC).replace(microsecond=0)
    except OverflowError:  # year 1 or 9999 with an offset leaves the calendar
        raise SettingError(
            "invalid_value", f"{spec.label} must be a date and time."
        ) from None
    if spec.minimum is not None and parsed < spec.minimum:
        raise SettingError("invalid_value", f"{spec.label} is too early.")
    if spec.maximum is not None and parsed > spec.maximum:
        raise SettingError("invalid_value", f"{spec.label} is too late.")
    return _format_datetime(parsed)


def _typed(spec: SettingSpec, stored: object) -> object:
    """A stored JSON value as the program uses it (a date becomes a ``datetime``)."""
    if stored is not None and spec.kind == "datetime":
        return datetime.strptime(stored, DATETIME_FORMAT).replace(tzinfo=UTC)
    return stored


def _to_json(spec: SettingSpec, value: object) -> object:
    if isinstance(value, datetime):
        return _format_datetime(value)
    return value


def _fallback(spec: SettingSpec) -> tuple[object, Source]:
    if spec.env is not None:
        return getattr(settings, spec.env), "environment"
    return spec.default, "default"


def _stored_value(db: Session, spec: SettingSpec) -> object:
    """The stored JSON value, or ``_MISSING`` when there is no row (cached unless the
    key is immediate)."""
    if not spec.immediate:
        with _lock:
            hit = _cache.get(spec.key)
        if hit is not None and hit[0] > _clock():
            return hit[1]
    row = db.get(SiteSetting, spec.key, populate_existing=True)
    value = _MISSING if row is None else row.value
    if not spec.immediate:
        with _lock:
            _cache[spec.key] = (_clock() + CACHE_SECONDS, value)
    return value


def resolve(db: Session, key: str) -> tuple[object, Source]:
    """The value the site uses now and where it comes from."""
    spec = spec_for(key)
    stored = _stored_value(db, spec)
    if stored is not _MISSING:
        return _typed(spec, stored), "database"
    return _fallback(spec)


def get_setting(db: Session, key: str):
    """The value the site uses now: the row, else the environment, else the default."""
    return resolve(db, key)[0]


def describe(db: Session, spec: SettingSpec) -> dict:
    """What the panel shows for a setting (values as JSON). It reads the database, not
    the cache, so the panel always shows the stored value and when it was changed."""
    row = db.get(SiteSetting, spec.key, populate_existing=True)
    fallback, fallback_source = _fallback(spec)
    value, source = (
        (_typed(spec, row.value), "database")
        if row is not None
        else (fallback, fallback_source)
    )
    return {
        "key": spec.key,
        "label": spec.label,
        "kind": spec.kind,
        "value": _to_json(spec, value),
        "source": source,
        "fallback": _to_json(spec, fallback),
        "minimum": _to_json(spec, spec.minimum),
        "maximum": _to_json(spec, spec.maximum),
        "choices": list(spec.choices),
        "nullable": spec.nullable,
        "immediate": spec.immediate,
        "sensitive": spec.sensitive,
        "read_permission": spec.read.value,
        "write_permission": spec.write.value,
        "updated_at": row.updated_at if row else None,
        "updated_by_user_id": row.updated_by_user_id if row else None,
    }


def _lock_cfp_dates(db: Session, key: str) -> None:
    """Two people changing two different dates at once would each check against the
    other's old value: these changes wait for one another. Taken before the row."""
    if key in CFP_DATE_ORDER:
        lock_until_commit(db, "cfp_dates")


def _check_cfp_order(db: Session, key: str, stored: str | None) -> None:
    """Refuses a date of the Call for Papers that would not come after the ones before
    it and before the ones after it. Only the pairs with ``key`` are compared, so two
    wrong dates can be put right one at a time."""
    if key not in CFP_DATE_ORDER or stored is None:
        return
    position = CFP_DATE_ORDER.index(key)
    for index, other in enumerate(CFP_DATE_ORDER):
        if index == position:
            continue
        row = db.get(SiteSetting, other, populate_existing=True)
        spec = spec_for(other)
        value = _to_json(spec, _fallback(spec)[0]) if row is None else row.value
        if value is None:
            continue
        # One format and one time zone on both sides: the order of the text is the
        # order of the dates.
        if (value >= stored) if index < position else (value <= stored):
            raise SettingError(
                "dates_out_of_order",
                "The dates must follow the order: opening, deadline, notification, "
                "camera-ready.",
            )


def _locked_row(db: Session, key: str) -> SiteSetting | None:
    return db.scalar(
        select(SiteSetting)
        .where(SiteSetting.key == key)
        .with_for_update()
        .execution_options(populate_existing=True)
    )


def _audit_detail(spec: SettingSpec, old: object, new: object, **extra) -> dict:
    # Only plain values go in: numbers, yes/no, dates written with a ``T`` and a ``Z``
    # (which ``check_detail`` does not mistake for a phone number) and the words of a
    # choice. Never free text.
    return {"key": spec.key, "old": old, "new": new, **extra}


def set_setting(db: Session, *, actor: User, key: str, value: object) -> SettingSpec:
    """Store a value and write the audit entry in the same transaction. The caller
    commits and then calls ``clear_cache``."""
    spec = spec_for(key)
    stored = validate(spec, value)
    _lock_cfp_dates(db, key)
    row = _locked_row(db, key)
    current, source = (
        (row.value, "database") if row is not None else (_fallback(spec)[0], None)
    )
    current = _to_json(spec, current)
    if row is not None and row.value == stored:
        return spec
    _check_cfp_order(db, key, stored)
    if row is None:
        try:
            with db.begin_nested():
                db.add(SiteSetting(key=key, value=stored, updated_by_user_id=actor.id))
                db.flush()
        except IntegrityError:
            # Someone created it between our read and our insert: update theirs.
            row = _locked_row(db, key)
            if row is None:
                raise
            row.value = stored
            row.updated_by_user_id = actor.id
            row.updated_at = datetime.now(UTC)
    else:
        row.value = stored
        row.updated_by_user_id = actor.id
        row.updated_at = datetime.now(UTC)
    record(
        db,
        AuditAction.SETTINGS_UPDATE,
        actor=actor,
        target_type="setting",
        target_id=key,
        detail=_audit_detail(spec, current, stored, was=source or "fallback"),
    )
    return spec


def reset_setting(db: Session, *, actor: User, key: str) -> SettingSpec:
    """Remove the row so the environment variable (or the default) rules again."""
    spec = spec_for(key)
    _lock_cfp_dates(db, key)
    row = _locked_row(db, key)
    if row is None:
        return spec
    old = row.value
    _check_cfp_order(db, key, _to_json(spec, _fallback(spec)[0]))
    db.delete(row)
    db.flush()
    record(
        db,
        AuditAction.SETTINGS_UPDATE,
        actor=actor,
        target_type="setting",
        target_id=key,
        detail=_audit_detail(spec, old, _to_json(spec, _fallback(spec)[0]), reset=True),
    )
    return spec

from datetime import date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    func,
    text,
)
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, deferred, mapped_column

from app.db.base import Base
from app.domains.admin.permissions import Department

# SQLite only autoincrements a column declared exactly as INTEGER, and the tests run
# on it by default; Postgres gets a bigint and JSONB.
_ID_TYPE = BigInteger().with_variant(Integer, "sqlite")
_DETAIL_TYPE = JSON().with_variant(JSONB, "postgresql")


class AdminAuditLog(Base):
    """What each person did in the admin area, and what the command line did.

    Append-only: on Postgres a trigger refuses ``UPDATE``, ``DELETE`` and
    ``TRUNCATE`` (the migration creates it), so a bug or a hijacked route cannot
    rewrite history. A transaction that sets ``app.audit_purge`` may delete entries
    older than a year (never newer ones, never ``TRUNCATE``): that is how
    ``audit.purge_old_entries`` applies the retention. Anyone who owns the database
    can still drop the trigger or the table: the log protects against bugs and
    against code that only reaches the data through the application's own role,
    not against whoever administers the database.

    It holds ids and what changed, never personal data (see ``audit.record``).
    """

    __tablename__ = "admin_audit_log"
    __table_args__ = (
        CheckConstraint("length(trim(action)) > 0", name="ck_admin_audit_action"),
        # A user entry names its user, a command line entry has none, and the label
        # says which of the two it is.
        CheckConstraint(
            "(actor_user_id IS NOT NULL AND actor_label LIKE 'user:%')"
            " OR (actor_user_id IS NULL AND actor_label LIKE 'cli:%')",
            name="ck_admin_audit_actor",
        ),
        Index("ix_admin_audit_log_target", "target_type", "target_id"),
    )

    id: Mapped[int] = mapped_column(_ID_TYPE, primary_key=True)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    # Null when the command line did it (``actor_label`` then says who was logged in
    # on the server). RESTRICT: a person with history cannot be deleted, and a
    # ``SET NULL`` would be an UPDATE that the trigger refuses.
    actor_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    actor_label: Mapped[str] = mapped_column(String(80))
    action: Mapped[str] = mapped_column(String(64), index=True)
    target_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    detail: Mapped[dict] = mapped_column(
        _DETAIL_TYPE, nullable=False, default=dict, server_default="{}"
    )


class StaffAccess(Base):
    """A department given to a person: what lets them into the admin area.

    A person can hold several, and only the rows with ``revoked_at`` null count. A
    revoked row stays as history. ``granted_by_user_id`` is null for what the migration
    or the command line gave; the audit log says who did it.
    """

    __tablename__ = "staff_access"
    __table_args__ = (
        # One active row per person and department; a revoked one does not count.
        Index(
            "uq_staff_access_active",
            "user_id",
            "department",
            unique=True,
            postgresql_where=text("revoked_at IS NULL"),
            sqlite_where=text("revoked_at IS NULL"),
        ),
        CheckConstraint(
            "revoked_at IS NOT NULL OR"
            " (revoked_by_user_id IS NULL AND revoke_reason IS NULL)",
            name="ck_staff_access_revocation",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), index=True
    )
    department: Mapped[Department] = mapped_column(
        SAEnum(
            Department,
            name="ck_staff_access_department",
            native_enum=False,
            create_constraint=True,
            values_callable=lambda enum: [member.value for member in enum],
            length=20,
        )
    )
    granted_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )
    granted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    revoked_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    revoke_reason: Mapped[str | None] = mapped_column(String(200), nullable=True)


class DepartmentPermission(Base):
    """What President or Tech changed, from the panel, of what a department may do.

    One row per department and line of ``permissions.EDITABLE`` **that differs from the
    default in code**; ``level`` is how many boxes of the line are ticked. Going back to
    the default deletes the row, so a later change of the default applies again. A row
    for a line that is not editable (or no longer exists) is ignored when read.
    """

    __tablename__ = "department_permissions"
    __table_args__ = (
        CheckConstraint("level >= 0", name="ck_department_permissions_level"),
    )

    department: Mapped[Department] = mapped_column(
        SAEnum(
            Department,
            name="ck_department_permissions_department",
            native_enum=False,
            create_constraint=True,
            values_callable=lambda enum: [member.value for member in enum],
            length=20,
        ),
        primary_key=True,
    )
    item: Mapped[str] = mapped_column(String(32), primary_key=True)
    level: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    updated_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class SiteSetting(Base):
    """A value the team changes from the panel instead of from the server.

    Only the keys listed in ``site_settings.SETTINGS`` (in code) may exist: the row
    stores the value, the code says what it means, its limits and who may change it.
    A key without a row falls back to the environment variable and then to the
    default, so removing the row (``reset``) gives the old behaviour back. The value
    is plain JSON (a number, a boolean, a text); dates are UTC text.
    """

    __tablename__ = "site_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[object] = mapped_column(_DETAIL_TYPE, nullable=False)
    updated_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class AdminReauth(Base):
    """The moment an admin typed their password again in a given session.

    Bound to the ``jti`` of the session token: another session (a stolen cookie, a
    second browser) has none, and a new login starts without one. It counts for a few
    minutes (``reauth.REAUTH_VALID_FOR``); logout deletes it and the cleanup removes
    what is left over.
    """

    __tablename__ = "admin_reauth"

    jti: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class ReconcileRun(Base):
    """One run of «Conferir com o Stripe»: what did not match, kept to read again.

    Only the problems and the information rows are stored (the thousands of payments
    that match are not), as small JSON objects of references, ids, states and amounts.
    **Never a name, an email, a phone or a tax number**: the page of the panel reads
    this without asking for ``people.contact``. ``user_id`` is cleared (not the run)
    if the account is deleted.
    """

    __tablename__ = "reconcile_runs"

    id: Mapped[int] = mapped_column(_ID_TYPE, primary_key=True)
    ran_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Counts and sums of each side (see ``reconcile.totals``), in cents.
    totals: Mapped[dict] = mapped_column(_DETAIL_TYPE, nullable=False)
    problem_count: Mapped[int] = mapped_column(Integer, nullable=False)
    info_count: Mapped[int] = mapped_column(Integer, nullable=False)
    findings: Mapped[list] = mapped_column(_DETAIL_TYPE, nullable=False)
    # Findings beyond the cap that were not stored (the counts above are complete).
    findings_left_out: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )


class PaymentRefund(Base):
    """Each time money went back to a person: how much, why, when it was asked and who
    did it. The state of a payment cannot say this (a partial refund leaves the payment
    ``refunded`` with only a part of the money paid back), and the revenue report needs
    «how much was returned, and when».

    ``kind``: ``full`` (the 2.1 refund of the whole payment), ``partial`` (a part, asked
    for by the person; the ticket is taken away) or ``registered`` (one already done in
    the Stripe dashboard, read back from Stripe). ``status``: ``started`` (written and
    committed **before** Stripe is called, so money never leaves without a record),
    ``done`` or ``failed``. ``client_key`` is what the screen generated for this try:
    repeating the same request finds the same row. **No name, email, phone or free
    text**: ``reason`` is from a closed list.
    """

    __tablename__ = "payment_refunds"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('full', 'partial', 'registered')", name="ck_payment_refunds_kind"
        ),
        CheckConstraint(
            "status IN ('started', 'done', 'failed')", name="ck_payment_refunds_status"
        ),
        CheckConstraint("amount_cents > 0", name="ck_payment_refunds_amount"),
        # One refund being made per payment at a time (a second «started» is refused).
        Index(
            "uq_payment_refunds_one_started",
            "reference",
            unique=True,
            postgresql_where=text("status = 'started'"),
            sqlite_where=text("status = 'started'"),
        ),
    )

    id: Mapped[int] = mapped_column(_ID_TYPE, primary_key=True)
    reference: Mapped[str] = mapped_column(String(15), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str] = mapped_column(String(32), nullable=False)
    # The day the person asked (the email), which is what the deadline counts.
    requested_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    provider_refund_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    client_key: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    done_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class PublicFile(Base):
    """A file the site hands out at its own address (``/brochura.pdf``), sent from the
    panel by President or Tech. The bytes live here, in the database: no volume to
    keep writable and backed up, the replacement is one transaction, and the cheap
    answer (``304``) never reads them (``data`` is only loaded to serve the file).

    ``name`` is the part before the ``.pdf`` (letters, numbers and hyphens, lowercase),
    with at most one folder in front (``documentos/guia``); only PDFs for now. The
    brochure and the partners guide are rows too (a migration imports them).
    """

    __tablename__ = "public_files"

    id: Mapped[int] = mapped_column(_ID_TYPE, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    data: Mapped[bytes] = deferred(mapped_column(LargeBinary, nullable=False))
    uploaded_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

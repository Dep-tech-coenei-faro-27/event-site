import os

os.environ.setdefault("ENVIRONMENT", "dev")
os.environ.setdefault(
    "JWT_SECRET_KEY",
    "test-only-jwt-secret-that-is-at-least-32-bytes-long",
)
os.environ.setdefault("PAYMENTS_MODE", "simulated")
os.environ.setdefault("EMAIL_OUTBOX_WORKER", "0")
# Tests never send email: no SMTP server is configured, even if the developer's own
# backend/.env has one (the environment wins over that file).
os.environ["SMTP_HOST"] = ""
os.environ["SMTP_USER"] = ""
os.environ["SMTP_PASSWORD"] = ""
os.environ["EMAIL_SENDER"] = ""
os.environ["SMTP2_HOST"] = ""
os.environ["SMTP2_USER"] = ""
os.environ["SMTP2_PASSWORD"] = ""
# Tests ask the provider every time; the throttle has its own tests.
os.environ.setdefault("PAYMENT_PROVIDER_MIN_INTERVAL_SECONDS", "0")

import smtplib

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.email import EmailSender, get_email_sender
from app.db import models  # noqa: F401
from app.db.base import Base
from app.db.session import get_db
from app.domains.admin import site_settings
from app.domains.admin.audit_search import register_sqlite_functions
from app.main import app

# Tests hash hundreds of passwords: at the production cost (12) that is ~0.2 s each and
# most of the time of the whole suite. Hashes made at any cost still verify. It is set
# on the object, not in the environment, so tests that build a production Settings
# still see the real default.
settings.BCRYPT_ROUNDS = 4

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")


class FakeEmailSender(EmailSender):
    def __init__(self) -> None:
        self.sent: list[dict] = []

    def send_html(
        self,
        to_email: str,
        subject: str,
        html_body: str,
        inline_images: dict[str, bytes] | None = None,
        text_body: str | None = None,
    ) -> None:
        self.sent.append(
            {
                "to_email": to_email,
                "subject": subject,
                "html_body": html_body,
                "text_body": text_body,
            }
        )


def build_test_engine():
    if TEST_DATABASE_URL:
        return create_engine(TEST_DATABASE_URL, pool_pre_ping=True)
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    # The audit search asks the database for the minute of the day in Lisbon; SQLite
    # has no time zones, so it gets a function that does the same.
    event.listen(
        engine,
        "connect",
        lambda connection, _record: register_sqlite_functions(connection),
    )
    return engine


@pytest.fixture(autouse=True)
def no_smtp_connection(monkeypatch):
    """A tripwire: no test may open a connection to an SMTP server.

    The tests of the SMTP sender replace these two with their own fakes (their
    ``monkeypatch.setattr`` runs after this one), so only a real attempt trips it.
    """

    def refuse(*args, **kwargs):
        raise AssertionError("a test tried to connect to an SMTP server")

    monkeypatch.setattr(smtplib, "SMTP", refuse)
    monkeypatch.setattr(smtplib, "SMTP_SSL", refuse)


@pytest.fixture
def email_sender():
    sender = FakeEmailSender()
    app.dependency_overrides[get_email_sender] = lambda: sender
    yield sender
    app.dependency_overrides.clear()


@pytest.fixture
def client(email_sender):
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture(scope="session")
def test_engine():
    engine = build_test_engine()
    Base.metadata.create_all(engine)
    yield engine
    Base.metadata.drop_all(engine)
    engine.dispose()


@pytest.fixture
def db_session(test_engine):
    with test_engine.begin() as conn:
        if conn.dialect.name == "postgresql":
            # A database that was migrated has the append-only trigger, which refuses
            # this delete: off for this transaction only (the tests own the database).
            conn.execute(text("ALTER TABLE admin_audit_log DISABLE TRIGGER USER"))
        # These two go first: they point at users.
        conn.execute(text("DELETE FROM admin_audit_log"))
        conn.execute(text("DELETE FROM staff_access"))
        conn.execute(text("DELETE FROM site_settings"))
        conn.execute(text("DELETE FROM department_permissions"))
        conn.execute(text("DELETE FROM admin_reauth"))
        conn.execute(text("DELETE FROM reconcile_runs"))
        conn.execute(text("DELETE FROM payment_refunds"))
        conn.execute(text("DELETE FROM public_files"))
        conn.execute(text("DELETE FROM cfp_committee_members"))
        conn.execute(text("DELETE FROM content_items"))
        conn.execute(text("DELETE FROM media_assets"))
        if conn.dialect.name == "postgresql":
            conn.execute(text("ALTER TABLE admin_audit_log ENABLE TRIGGER USER"))
        conn.execute(text("DELETE FROM email_outbox"))
        conn.execute(text("DELETE FROM email_reminders"))
        conn.execute(text("DELETE FROM email_transport_usage"))
        conn.execute(text("DELETE FROM one_off_emails"))
        conn.execute(text("DELETE FROM student_proof_events"))
        conn.execute(text("DELETE FROM institution_nipcs"))
        conn.execute(text("DELETE FROM student_proofs"))
        conn.execute(text("DELETE FROM transactions"))
        conn.execute(text("DELETE FROM tickets"))
        conn.execute(text("DELETE FROM ticket_tiers"))
        conn.execute(text("DELETE FROM dietary_preferences"))
        conn.execute(text("DELETE FROM reset_password_tokens"))
        conn.execute(text("DELETE FROM revoked_tokens"))
        conn.execute(text("DELETE FROM users"))
        conn.execute(text("DELETE FROM rate_limits"))
    site_settings.clear_cache()
    session = Session(bind=test_engine)
    yield session
    session.rollback()
    session.close()


@pytest.fixture
def auth_client(db_session, email_sender):
    def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app, base_url="https://testserver") as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture(autouse=True)
def _restore_ticket_stock_limit(monkeypatch):
    """A test may set ``settings.TICKET_STOCK_LIMIT`` directly: it is put back after."""
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", settings.TICKET_STOCK_LIMIT)


@pytest.fixture(autouse=True)
def _early_bird_does_not_end_with_the_calendar(monkeypatch):
    """The early bird ends by date in production; a test must not depend on today.

    Without this, every test that expects an early-bird price would start to fail the
    day ``EARLY_BIRD_ENDS_AT`` passes. A test about the end sets the date itself.
    """
    monkeypatch.setattr(settings, "EARLY_BIRD_ENDS_AT", None)

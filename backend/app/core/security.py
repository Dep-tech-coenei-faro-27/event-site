import hashlib
import re
import uuid
from datetime import UTC, datetime, timedelta

import bcrypt
import jwt
from pydantic_core import PydanticCustomError

import app.core.config as config

BCRYPT_MAX_PASSWORD_BYTES = 72

ACCESS_TOKEN_TYPE = "access"
ACCESS_COOKIE_NAME = "__Host-access_token"
EMAIL_VERIFICATION_TOKEN_TYPE = "email_verification"
PASSWORD_RESET_TOKEN_TYPE = "password_reset"


def validate_password(value: str) -> str:
    """Check every password rule and report all the failures at once."""
    rules: list[str] = []
    if len(value.encode("utf-8")) > BCRYPT_MAX_PASSWORD_BYTES:
        rules.append("too_long")
    if not any(char.isupper() for char in value):
        rules.append("missing_uppercase")
    if not any(char.isdigit() for char in value):
        rules.append("missing_digit")
    if not re.search(r"[^a-zA-Z0-9]", value):
        rules.append("missing_symbol")

    if rules:
        raise PydanticCustomError(
            "password_invalid",
            "Password does not meet the requirements",
            {"rules": rules},
        )
    return value


def password_fingerprint(password_hash: str) -> str:
    """A short value that changes whenever the password changes."""
    return hashlib.sha256(password_hash.encode("utf-8")).hexdigest()[:16]


def hash_password(password: str) -> str:
    if len(password.encode("utf-8")) > BCRYPT_MAX_PASSWORD_BYTES:
        raise ValueError("Password exceeds the maximum length supported by bcrypt")
    hashed = bcrypt.hashpw(
        password.encode("utf-8"),
        bcrypt.gensalt(rounds=config.settings.BCRYPT_ROUNDS),
    )
    return hashed.decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def create_access_token(
    user_id: int,
    token_version: int,
    expires_delta: timedelta | None = None,
    *,
    admin: bool = False,
) -> str:
    """``admin`` marks a token issued by the admin entry (``POST /admin/session``):
    password typed again, department checked. The admin area refuses any token
    without it. It grants nothing by itself: the departments are read from the
    database on every request."""
    issued_at = datetime.now(UTC)

    if expires_delta:
        expire = datetime.now(UTC) + expires_delta
    else:
        expire = datetime.now(UTC) + timedelta(
            minutes=config.settings.JWT_ACCESS_TOKEN_EXPIRE_MINUTES
        )

    payload = {
        "sub": str(user_id),
        "type": ACCESS_TOKEN_TYPE,
        "jti": str(uuid.uuid4()),
        "tv": token_version,
        "iat": issued_at,
        "exp": expire,
    }
    if admin:
        payload["adm"] = True

    return jwt.encode(
        payload,
        config.settings.JWT_SECRET_KEY,
        algorithm=config.settings.JWT_ALGORITHM,
    )


def create_email_verification_token(email: str, password_hash: str) -> str:
    issued_at = datetime.now(UTC)

    expire = datetime.now(UTC) + timedelta(
        minutes=config.settings.JWT_EMAIL_VERIFICATION_EXPIRE_MINUTES
    )

    payload = {
        "sub": email,
        "type": EMAIL_VERIFICATION_TOKEN_TYPE,
        "pwh": password_fingerprint(password_hash),
        "iat": issued_at,
        "exp": expire,
    }

    return jwt.encode(
        payload,
        config.settings.JWT_SECRET_KEY,
        algorithm=config.settings.JWT_ALGORITHM,
    )


def create_password_reset_token(email: str) -> str:
    expire = datetime.now(UTC) + timedelta(
        minutes=config.settings.PASSWORD_RESET_TOKEN_EXPIRE_MINUTES
    )

    jti = str(uuid.uuid4())

    payload = {
        "sub": email,
        "type": PASSWORD_RESET_TOKEN_TYPE,
        "jti": jti,
        "iat": datetime.now(UTC),
        "exp": expire,
    }

    token = jwt.encode(
        payload,
        config.settings.JWT_SECRET_KEY,
        algorithm=config.settings.JWT_ALGORITHM,
    )

    return token, jti, expire


def decode_email_verification_token(token: str) -> tuple[str, str]:
    """Return the email and password fingerprint of a valid verification token.

    Raises ``jwt.ExpiredSignatureError`` for expired tokens and
    ``jwt.InvalidTokenError`` for anything else (bad signature, wrong
    claim type, missing subject).
    """
    payload = jwt.decode(
        token,
        config.settings.JWT_SECRET_KEY,
        algorithms=[config.settings.JWT_ALGORITHM],
    )

    if payload.get("type") != EMAIL_VERIFICATION_TOKEN_TYPE:
        raise jwt.InvalidTokenError("Not an email verification token")

    email = payload.get("sub")
    if not email:
        raise jwt.InvalidTokenError("Verification token missing subject")

    fingerprint = payload.get("pwh")
    if not fingerprint:
        raise jwt.InvalidTokenError("Verification token missing password fingerprint")

    return email, fingerprint


def decode_password_reset_token(token: str) -> dict:

    payload = jwt.decode(
        token,
        config.settings.JWT_SECRET_KEY,
        algorithms=[config.settings.JWT_ALGORITHM],
    )

    if payload.get("type") != PASSWORD_RESET_TOKEN_TYPE:
        raise jwt.InvalidTokenError("Not a password reset token")

    email = payload.get("sub")
    jti = payload.get("jti")

    if not email:
        raise jwt.InvalidTokenError("Password reset token missing subject")

    if not jti:
        raise jwt.InvalidTokenError("Password reset token missing jti")

    return payload

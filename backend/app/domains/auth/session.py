"""The session cookie, set in one place for the login and the admin entry."""

from datetime import timedelta

from fastapi import Response

from app.core.security import ACCESS_COOKIE_NAME


def set_session_cookie(response: Response, token: str, lifetime: timedelta) -> None:
    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=True,
        samesite="lax",
        path="/",
        max_age=int(lifetime.total_seconds()),
    )

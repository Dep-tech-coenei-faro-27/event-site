import logging

from starlette.datastructures import Headers, MutableHeaders
from starlette.exceptions import HTTPException
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import settings

logger = logging.getLogger(__name__)

AUTH_PATH_PREFIX = f"{settings.API_V1_PREFIX}/auth"
ADMIN_PATH_PREFIX = f"{settings.API_V1_PREFIX}/admin"
# Never cached by the browser or a proxy: sessions, and the admin area (personal data).
# Health data: no browser or proxy keeps the answer.
DIETARY_PATH = f"{settings.API_V1_PREFIX}/users/me/dietary"
NO_STORE_PREFIXES = (AUTH_PATH_PREFIX, ADMIN_PATH_PREFIX, DIETARY_PATH)
STUDENT_PROOF_PATH = f"{settings.API_V1_PREFIX}/users/me/student-proof"
# The public files of the panel: a ``POST`` to create and a ``PUT /<name>`` to replace.
ADMIN_FILES_PATH = f"{ADMIN_PATH_PREFIX}/files"
# The form fields and boundaries around the file in a multipart body.
MULTIPART_OVERHEAD_BYTES = 16_384


class UnhandledExceptionMiddleware:
    """Turn unexpected errors into a JSON 500 that still goes through CORS.

    Starlette answers uncaught errors outside the CORS middleware, so the
    browser would report a CORS error instead of the real failure. With
    ``DEBUG`` on the error is left to Starlette to show the traceback.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or settings.DEBUG:
            await self.app(scope, receive, send)
            return

        started = False

        async def send_wrapper(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            logger.exception("Unhandled error on %s %r", scope["method"], scope["path"])
            if started:
                raise
            response = JSONResponse(
                {"detail": "Internal Server Error"}, status_code=500
            )
            await response(scope, receive, send)


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        no_store = scope["path"].startswith(NO_STORE_PREFIXES)

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "no-referrer"
                if no_store:
                    headers["Cache-Control"] = "no-store"
            await send(message)

        await self.app(scope, receive, send_wrapper)


class RequestSizeLimitMiddleware:
    """Refuse request bodies bigger than ``MAX_REQUEST_BYTES`` with a 413.

    A declared ``Content-Length`` is checked up front. Bodies sent in chunks
    are counted while they are read, so the limit also holds without it.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        limit = settings.MAX_REQUEST_BYTES
        if scope["path"] == STUDENT_PROOF_PATH:
            limit = max(
                limit, settings.STUDENT_PROOF_MAX_BYTES + MULTIPART_OVERHEAD_BYTES
            )
        if scope["method"] in ("POST", "PUT") and (
            scope["path"] == ADMIN_FILES_PATH
            or scope["path"].startswith(f"{ADMIN_FILES_PATH}/")
        ):
            limit = max(
                limit, settings.PUBLIC_FILE_MAX_BYTES + MULTIPART_OVERHEAD_BYTES
            )
        declared = Headers(scope=scope).get("content-length")
        if declared and declared.isdigit() and int(declared) > limit:
            response = JSONResponse(
                {"detail": "Request body too large"}, status_code=413
            )
            await response(scope, receive, send)
            return

        received = 0

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise HTTPException(
                        status_code=413, detail="Request body too large"
                    )
            return message

        await self.app(scope, limited_receive, send)

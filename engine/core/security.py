"""Bearer token authentication middleware for the local FastAPI sidecar."""

from __future__ import annotations

import hmac
import os
from fastapi import Request
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware


def resolve_session_token() -> str:
    """Resolve the session bearer token from environment or test configuration."""
    token = os.environ.get("DM_PDF_SESSION_TOKEN", "").strip()
    if token:
        return token
    if os.environ.get("DM_PDF_TEST_MODE") == "1":
        return "dm-pdf-test-token"
    raise RuntimeError(
        "DM_PDF_SESSION_TOKEN environment variable must be set before starting the engine."
    )


class BearerAuthMiddleware(BaseHTTPMiddleware):
    """Rejects any non-OPTIONS HTTP request without a valid per-session bearer token."""

    def __init__(self, app, expected_token: str) -> None:
        super().__init__(app)
        self._expected_token = expected_token

    async def dispatch(self, request: Request, call_next):
        if request.method == "OPTIONS":
            return await call_next(request)

        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return JSONResponse(status_code=401, content={"detail": "Unauthorized"})

        provided = auth_header[7:].strip()
        if not provided or not hmac.compare_digest(provided, self._expected_token):
            return JSONResponse(status_code=401, content={"detail": "Unauthorized"})

        return await call_next(request)

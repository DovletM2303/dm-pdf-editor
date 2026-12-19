"""Fast ASGI bootstrap for DM PDF Editor Python sidecar.

Binds the HTTP port and answers /health immediately using minimal stdlib + uvicorn,
while loading FastAPI, Pydantic, and all 7 API routers concurrently in a background thread.
"""

from __future__ import annotations

import asyncio
import hmac
import json
import os
import platform
import sys
import threading
from pathlib import Path
from typing import Any

import uvicorn

ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from core.security import resolve_session_token
from core.watchdog import start_parent_watchdog

_CORS_HEADERS: list[tuple[bytes, bytes]] = [
    (b"access-control-allow-origin", b"*"),
    (b"access-control-allow-methods", b"GET, POST, PUT, DELETE, OPTIONS"),
    (b"access-control-allow-headers", b"*"),
]


def _parse_host_port(argv: list[str]) -> tuple[str, int]:
    host = "127.0.0.1"
    port = 0
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == "--host" and i + 1 < len(argv):
            host = argv[i + 1]
            i += 2
            continue
        if arg == "--port" and i + 1 < len(argv):
            port = int(argv[i + 1])
            i += 2
            continue
        i += 1
    if port <= 0:
        raise SystemExit("--port <number> is required")
    return host, port


def main() -> None:
    host, port = _parse_host_port(sys.argv[1:])
    token = resolve_session_token()
    health_body = json.dumps(
        {
            "status": "ok",
            "engine": "dm-pdf-editor",
            "python_version": platform.python_version(),
        }
    ).encode("utf-8")
    shutdown_body = b'{"status":"shutting_down"}'

    app_ready = threading.Event()
    real_app: Any = None
    app_error: BaseException | None = None

    def _cleanup_all() -> None:
        if real_app is not None:
            temp_mgr = getattr(getattr(real_app, "state", None), "temp_manager", None)
            if temp_mgr is not None:
                temp_mgr.cleanup_all()

    stop_watchdog = start_parent_watchdog(_cleanup_all)

    def _preload_real_app() -> None:
        nonlocal real_app, app_error
        try:
            from main import create_app

            real_app = create_app(session_token=token)
        except BaseException as exc:
            app_error = exc
            print(f"[bootstrap] Failed to load engine app: {exc!r}", file=sys.stderr, flush=True)
        finally:
            app_ready.set()

    def _is_authorized(headers: list[tuple[bytes, bytes]]) -> bool:
        expected = f"Bearer {token}".encode("latin-1")
        for key, value in headers:
            if key.lower() == b"authorization":
                return hmac.compare_digest(value, expected)
        return False

    async def _send_json(send: Any, status: int, body: bytes) -> None:
        headers = [
            (b"content-type", b"application/json"),
            (b"content-length", str(len(body)).encode("ascii")),
            *_CORS_HEADERS,
        ]
        await send({"type": "http.response.start", "status": status, "headers": headers})
        await send({"type": "http.response.body", "body": body})

    async def asgi_app(scope: dict[str, Any], receive: Any, send: Any) -> None:
        scope_type = scope["type"]
        if scope_type == "lifespan":
            while True:
                msg = await receive()
                if msg["type"] == "lifespan.startup":
                    await send({"type": "lifespan.startup.complete"})
                elif msg["type"] == "lifespan.shutdown":
                    stop_watchdog.set()
                    _cleanup_all()
                    await send({"type": "lifespan.shutdown.complete"})
                    return
            return

        if scope_type != "http":
            return

        path: str = scope.get("path", "")
        method: str = scope.get("method", "GET")

        if path == "/health":
            if method == "OPTIONS":
                await send(
                    {
                        "type": "http.response.start",
                        "status": 200,
                        "headers": [
                            (b"content-length", b"0"),
                            *_CORS_HEADERS,
                        ],
                    }
                )
                await send({"type": "http.response.body", "body": b""})
                return
            if method == "GET":
                if not _is_authorized(scope.get("headers", [])):
                    await _send_json(send, 401, b'{"detail":"Invalid or missing bearer token"}')
                    return
                await _send_json(send, 200, health_body)
                return

        if path == "/shutdown" and method == "POST":
            if not _is_authorized(scope.get("headers", [])):
                await _send_json(send, 401, b'{"detail":"Invalid or missing bearer token"}')
                return
            stop_watchdog.set()
            _cleanup_all()
            await _send_json(send, 200, shutdown_body)

            async def _exit_soon() -> None:
                await asyncio.sleep(0.05)
                os._exit(0)

            asyncio.create_task(_exit_soon())
            return

        if not app_ready.is_set():
            await asyncio.to_thread(app_ready.wait)
        if app_error is not None:
            raise app_error
        await real_app(scope, receive, send)

    class ReadyServer(uvicorn.Server):
        async def startup(self, sockets: list[Any] | None = None) -> None:
            await super().startup(sockets=sockets)
            if self.started:
                threading.Thread(
                    target=_preload_real_app,
                    name="dm-app-preload",
                    daemon=True,
                ).start()
                print("DM_ENGINE_READY", flush=True)

    config = uvicorn.Config(
        asgi_app,
        host=host,
        port=port,
        http="h11",
        loop="asyncio",
        ws="none",
        lifespan="on",
        access_log=False,
        log_config=None,
    )
    server = ReadyServer(config)
    asyncio.run(server.serve())


if __name__ == "__main__":
    main()

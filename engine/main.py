"""FastAPI entrypoint for the DM PDF Editor local Python sidecar."""

from __future__ import annotations

import asyncio
import json
import os
import platform
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel

# Ensure engine/ directory is on sys.path regardless of invocation cwd
ENGINE_DIR = Path(__file__).resolve().parent
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from core.jobs import JobManager
from core.security import BearerAuthMiddleware, resolve_session_token
from core.temp_manager import TempWorkspaceManager
from core.watchdog import start_parent_watchdog
from routers.convert_from_router import router as convert_from_router
from routers.convert_to_router import router as convert_to_router
from routers.intelligence_router import router as intelligence_router
from routers.edit_router import router as edit_router
from routers.optimize_router import router as optimize_router
from routers.organize_router import router as organize_router
from routers.security_router import router as security_router


class InspectRequest(BaseModel):
    file_path: str
    password: str | None = None


class XrayJobRequest(BaseModel):
    file_path: str
    password: str | None = None
    step_delay_ms: int = 0


def create_app(session_token: str | None = None) -> FastAPI:
    token = session_token or resolve_session_token()
    temp_manager = TempWorkspaceManager()
    job_manager = JobManager(temp_manager=temp_manager)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        stop_watchdog = start_parent_watchdog(temp_manager.cleanup_all)
        try:
            yield
        finally:
            stop_watchdog.set()
            temp_manager.cleanup_all()

    app = FastAPI(title="DM PDF Editor Engine", version="1.0.2", lifespan=lifespan)
    app.state.temp_manager = temp_manager
    app.state.job_manager = job_manager
    app.state.scans_dir = temp_manager.create_job_dir("_scan_captures")
    app.include_router(organize_router)
    app.include_router(optimize_router)
    app.include_router(edit_router)
    app.include_router(security_router)
    app.include_router(convert_to_router)
    app.include_router(convert_from_router)
    app.include_router(intelligence_router)

    app.add_middleware(BearerAuthMiddleware, expected_token=token)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {
            "status": "ok",
            "engine": "dm-pdf-editor",
            "python_version": platform.python_version(),
        }

    @app.post("/api/pdf/inspect")
    async def api_inspect_pdf(payload: InspectRequest):
        def _run():
            from services.inspector import inspect_pdf

            return inspect_pdf(payload.file_path, payload.password)

        try:
            return await asyncio.to_thread(_run)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/pdf/stream")
    async def api_stream_pdf(path: str = Query(..., description="Absolute path to PDF")):
        target = Path(path)
        if not target.exists() or not target.is_file():
            raise HTTPException(status_code=404, detail="PDF file not found.")
        if target.suffix.lower() != ".pdf":
            raise HTTPException(status_code=400, detail="Only .pdf files can be streamed.")
        return FileResponse(
            path=str(target),
            media_type="application/pdf",
            filename=target.name,
        )

    @app.post("/api/jobs/xray")
    async def api_start_xray(payload: XrayJobRequest):
        target = Path(payload.file_path)
        if not target.exists() or not target.is_file():
            raise HTTPException(status_code=404, detail="PDF file not found.")

        def _worker(ctx):
            from services.inspector import run_deep_xray_job

            return run_deep_xray_job(
                ctx,
                file_path=payload.file_path,
                password=payload.password,
                step_delay_ms=payload.step_delay_ms,
            )

        state = job_manager.submit(
            job_type="deep_xray",
            worker=_worker,
        )
        return state.to_dict()

    @app.get("/api/jobs/{job_id}")
    async def api_get_job(job_id: str):
        state = job_manager.get_job(job_id)
        if not state:
            raise HTTPException(status_code=404, detail="Job not found.")
        return state.to_dict()

    @app.post("/api/jobs/{job_id}/cancel")
    async def api_cancel_job(job_id: str):
        state = job_manager.cancel(job_id)
        if not state:
            raise HTTPException(status_code=404, detail="Job not found.")
        return state.to_dict()

    @app.get("/api/jobs/{job_id}/events")
    async def api_job_events(job_id: str):
        state = job_manager.get_job(job_id)
        if not state:
            raise HTTPException(status_code=404, detail="Job not found.")

        queue = job_manager.subscribe(job_id)

        async def event_stream():
            try:
                while True:
                    snapshot = await queue.get()
                    yield f"data: {json.dumps(snapshot)}\n\n"
                    if snapshot["status"] in ("completed", "failed", "cancelled"):
                        break
            finally:
                job_manager.unsubscribe(job_id, queue)

        return StreamingResponse(
            event_stream(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
            },
        )

    @app.post("/shutdown")
    async def shutdown():
        temp_manager.cleanup_all()

        async def _exit_soon() -> None:
            await asyncio.sleep(0.05)
            os._exit(0)

        asyncio.create_task(_exit_soon())
        return {"status": "shutting_down"}

    return app


app = create_app()

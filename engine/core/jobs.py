"""Async job runner with real-time SSE progress streaming and mid-flight cancellation."""

from __future__ import annotations

import asyncio
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from core.temp_manager import TempWorkspaceManager


class JobCancelledError(Exception):
    """Raised inside a worker when the user cancels an active job."""


@dataclass
class JobState:
    """Serializable snapshot of a background job."""

    job_id: str
    job_type: str
    status: str = "queued"  # queued | running | completed | failed | cancelled
    progress: int = 0
    message: str = "Queued"
    result: dict[str, Any] | None = None
    error: str | None = None
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "job_type": self.job_type,
            "status": self.status,
            "progress": self.progress,
            "message": self.message,
            "result": self.result,
            "error": self.error,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }


class JobContext:
    """Context handed to worker functions for progress updates and cooperative cancellation."""

    def __init__(
        self,
        job_id: str,
        temp_dir: Path,
        cancel_event: threading.Event,
        on_progress: Callable[[int, str], None],
    ) -> None:
        self.job_id = job_id
        self.temp_dir = temp_dir
        self._cancel_event = cancel_event
        self._on_progress = on_progress

    def check_cancelled(self) -> None:
        """Raise JobCancelledError immediately if cancellation was requested."""
        if self._cancel_event.is_set():
            raise JobCancelledError("Job cancelled by user.")

    def update_progress(self, percent: int, message: str) -> None:
        """Emit a clamped 0..100 progress update and check cancellation."""
        self.check_cancelled()
        clamped = max(0, min(100, int(percent)))
        self._on_progress(clamped, message)


class JobManager:
    """Coordinates background PDF tasks, SSE subscribers, and temp cleanup."""

    def __init__(self, temp_manager: TempWorkspaceManager) -> None:
        self.temp_manager = temp_manager
        self._jobs: dict[str, JobState] = {}
        self._cancel_events: dict[str, threading.Event] = {}
        self._subscribers: dict[str, list[asyncio.Queue[dict[str, Any]]]] = {}
        self._tasks: set[asyncio.Task[Any]] = set()

    def get_job(self, job_id: str) -> JobState | None:
        return self._jobs.get(job_id)

    def subscribe(self, job_id: str) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._subscribers.setdefault(job_id, []).append(queue)
        if job_id in self._jobs:
            queue.put_nowait(self._jobs[job_id].to_dict())
        return queue

    def unsubscribe(self, job_id: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        listeners = self._subscribers.get(job_id)
        if listeners and queue in listeners:
            listeners.remove(queue)

    def _notify(self, job_id: str) -> None:
        state = self._jobs.get(job_id)
        if not state:
            return
        payload = state.to_dict()
        for queue in list(self._subscribers.get(job_id, [])):
            queue.put_nowait(payload)

    def submit(
        self,
        job_type: str,
        worker: Callable[[JobContext], dict[str, Any]],
    ) -> JobState:
        """Schedule a synchronous PDF worker function on a background thread."""
        job_id = uuid.uuid4().hex[:12]
        state = JobState(job_id=job_id, job_type=job_type)
        cancel_event = threading.Event()
        self._jobs[job_id] = state
        self._cancel_events[job_id] = cancel_event
        temp_dir = self.temp_manager.create_job_dir(job_id)
        loop = asyncio.get_running_loop()

        def _thread_progress(percent: int, message: str) -> None:
            def _apply() -> None:
                if state.status in ("completed", "failed", "cancelled"):
                    return
                state.progress = percent
                state.message = message
                state.updated_at = time.time()
                self._notify(job_id)

            loop.call_soon_threadsafe(_apply)

        ctx = JobContext(
            job_id=job_id,
            temp_dir=temp_dir,
            cancel_event=cancel_event,
            on_progress=_thread_progress,
        )

        async def _runner() -> None:
            if cancel_event.is_set():
                state.status = "cancelled"
                state.message = "Cancelled before start"
                state.updated_at = time.time()
                self.temp_manager.cleanup_job_dir(job_id)
                self._notify(job_id)
                return

            state.status = "running"
            state.progress = 1
            state.message = "Starting..."
            state.updated_at = time.time()
            self._notify(job_id)

            try:
                result = await asyncio.to_thread(worker, ctx)
                if cancel_event.is_set():
                    raise JobCancelledError("Job cancelled by user.")
                state.status = "completed"
                state.progress = 100
                state.message = "Completed"
                state.result = result
            except JobCancelledError:
                state.status = "cancelled"
                state.message = "Cancelled"
                state.error = None
            except Exception as exc:
                state.status = "failed"
                state.error = str(exc)
                state.message = f"Failed: {exc}"
            finally:
                state.updated_at = time.time()
                # Always clean staging temp directory when job finishes/cancels/fails
                self.temp_manager.cleanup_job_dir(job_id)
                self._notify(job_id)

        task = asyncio.create_task(_runner())
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return state

    def cancel(self, job_id: str) -> JobState | None:
        """Request cancellation of a queued or running job."""
        state = self._jobs.get(job_id)
        if not state:
            return None
        cancel_event = self._cancel_events.get(job_id)
        if cancel_event:
            cancel_event.set()
        if state.status == "queued":
            state.status = "cancelled"
            state.message = "Cancelled"
            state.updated_at = time.time()
            self.temp_manager.cleanup_job_dir(job_id)
            self._notify(job_id)
        elif state.status == "running":
            state.message = "Cancelling..."
            state.updated_at = time.time()
            self._notify(job_id)
        return state

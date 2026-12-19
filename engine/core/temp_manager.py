"""Isolated temporary workspace manager for background PDF jobs."""

from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path


class TempWorkspaceManager:
    """Creates per-job staging directories and guarantees clean session teardown."""

    def __init__(self, root_name: str | None = None) -> None:
        folder = root_name or f"dm_pdf_editor_session_{os.getpid()}"
        self.root = Path(tempfile.gettempdir()) / folder
        self.root.mkdir(parents=True, exist_ok=True)

    def create_job_dir(self, job_id: str) -> Path:
        """Create and return an isolated staging directory for a single job."""
        job_dir = self.root / job_id
        job_dir.mkdir(parents=True, exist_ok=True)
        return job_dir

    def get_job_dir(self, job_id: str) -> Path:
        """Return the path of a job's staging directory without creating it."""
        return self.root / job_id

    def cleanup_job_dir(self, job_id: str) -> None:
        """Remove a job's staging directory safely."""
        job_dir = self.root / job_id
        if job_dir.exists():
            shutil.rmtree(job_dir, ignore_errors=True)

    def cleanup_all(self) -> None:
        """Remove the entire session temporary directory tree."""
        if self.root.exists():
            shutil.rmtree(self.root, ignore_errors=True)

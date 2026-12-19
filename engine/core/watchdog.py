"""Parent process watchdog to prevent orphan Python sidecar processes on Windows."""

from __future__ import annotations

import ctypes
from ctypes import wintypes
import os
import sys
import threading
import time
from typing import Callable

_SYNCHRONIZE = 0x00100000
_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
_STILL_ACTIVE = 259

if sys.platform == "win32":
    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    _kernel32.OpenProcess.restype = wintypes.HANDLE
    _kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    _kernel32.GetExitCodeProcess.restype = wintypes.BOOL
    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    _kernel32.CloseHandle.restype = wintypes.BOOL
else:
    _kernel32 = None


def _is_parent_alive_windows(parent_pid: int) -> bool:
    """Check if the Windows parent process is still active."""
    if _kernel32 is None:
        return False
    handle = _kernel32.OpenProcess(
        _PROCESS_QUERY_LIMITED_INFORMATION | _SYNCHRONIZE, False, parent_pid
    )
    if not handle:
        return False
    try:
        exit_code = wintypes.DWORD()
        if not _kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
            return False
        return exit_code.value == _STILL_ACTIVE
    finally:
        _kernel32.CloseHandle(handle)


def _is_parent_alive(parent_pid: int) -> bool:
    if sys.platform == "win32":
        return _is_parent_alive_windows(parent_pid)
    try:
        os.kill(parent_pid, 0)
        return True
    except OSError:
        return False


def start_parent_watchdog(on_parent_exit: Callable[[], None], poll_seconds: float = 3.0) -> threading.Event:
    """Start a daemon thread that exits the engine if DM_PDF_PARENT_PID terminates."""
    stop_event = threading.Event()
    raw_pid = os.environ.get("DM_PDF_PARENT_PID", "").strip()
    if not raw_pid.isdigit():
        return stop_event

    parent_pid = int(raw_pid)
    if parent_pid <= 0:
        return stop_event

    def _watch() -> None:
        while not stop_event.wait(poll_seconds):
            if not _is_parent_alive(parent_pid):
                try:
                    on_parent_exit()
                finally:
                    os._exit(0)

    thread = threading.Thread(target=_watch, name="dm-parent-watchdog", daemon=True)
    thread.start()
    return stop_event

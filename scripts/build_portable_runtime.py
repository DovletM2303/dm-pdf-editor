"""Stage a completely self-contained, zero-prerequisite Python 3.13 + VC++ runtime for Windows."""

from __future__ import annotations

import compileall
import shutil
import sys
from pathlib import Path


def _safe_rmtree(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path, ignore_errors=False)


def _ignore_dlls(directory: str, names: list[str]) -> set[str]:
    ignored: set[str] = set()
    for name in names:
        low = name.lower()
        if (
            low.startswith("tcl")
            or low.startswith("tk")
            or low == "_tkinter.pyd"
            or low.endswith(".pdb")
        ):
            ignored.add(name)
    return ignored


def _ignore_stdlib(directory: str, names: list[str]) -> set[str]:
    rel = Path(directory)
    ignored: set[str] = set()
    for name in names:
        low = name.lower()
        if low == "__pycache__" or low.endswith((".pyc", ".pyo")):
            ignored.add(name)
            continue
        # Only prune top-level folders in Lib/
        if rel == _BASE_LIB_DIR and low in {
            "site-packages",
            "test",
            "idlelib",
            "tkinter",
            "turtledemo",
            "ensurepip",
            "venv",
        }:
            ignored.add(name)
    return ignored


def _ignore_site_packages(directory: str, names: list[str]) -> set[str]:
    rel = Path(directory)
    ignored: set[str] = set()
    for name in names:
        low = name.lower()
        if low == "__pycache__" or low.endswith((".pyc", ".pyo")):
            ignored.add(name)
            continue
        if rel == _VENV_SITE_PACKAGES and (
            low.startswith("pytest")
            or low.startswith("_pytest")
            or low.startswith("pluggy")
            or low.startswith("iniconfig")
            or low.startswith("pip")
        ):
            ignored.add(name)
    return ignored


_BASE_PREFIX = Path(sys.base_prefix).resolve()
_BASE_LIB_DIR = (_BASE_PREFIX / "Lib").resolve()
_VENV_SITE_PACKAGES = (Path(sys.prefix) / "Lib" / "site-packages").resolve()
_PROJECT_ROOT = Path(__file__).resolve().parents[1]
_TARGET_DIR = _PROJECT_ROOT / "build-runtime" / "python"


def main() -> None:
    print(f"[build_portable_runtime] Base Python: {_BASE_PREFIX}")
    print(f"[build_portable_runtime] Site-packages: {_VENV_SITE_PACKAGES}")
    print(f"[build_portable_runtime] Target: {_TARGET_DIR}")

    if not (_BASE_PREFIX / "python313.dll").exists():
        raise RuntimeError(f"python313.dll not found under {_BASE_PREFIX}")
    if not _VENV_SITE_PACKAGES.exists():
        raise RuntimeError(f"site-packages not found under {_VENV_SITE_PACKAGES}")

    _safe_rmtree(_TARGET_DIR)
    _TARGET_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Core Python binaries & root DLLs (explicitly omit pyvenv.cfg)
    for fname in (
        "python.exe",
        "python3.dll",
        "python313.dll",
        "vcruntime140.dll",
        "vcruntime140_1.dll",
        "LICENSE.txt",
    ):
        src = _BASE_PREFIX / fname
        if src.exists():
            shutil.copy2(src, _TARGET_DIR / fname)

    # 2. Bundle MSVC C++ runtime DLLs alongside python.exe
    system32 = Path(r"C:\Windows\System32")
    for dll_name in (
        "msvcp140.dll",
        "msvcp140_1.dll",
        "concrt140.dll",
        "vcruntime140.dll",
        "vcruntime140_1.dll",
    ):
        dst = _TARGET_DIR / dll_name
        src = system32 / dll_name
        if not dst.exists() and src.exists():
            shutil.copy2(src, dst)

    # 3. Copy DLLs/
    shutil.copytree(
        _BASE_PREFIX / "DLLs",
        _TARGET_DIR / "DLLs",
        ignore=_ignore_dlls,
    )

    # 4. Copy stdlib Lib/
    shutil.copytree(
        _BASE_LIB_DIR,
        _TARGET_DIR / "Lib",
        ignore=_ignore_stdlib,
    )

    # 5. Copy installed packages into Lib/site-packages/
    target_site = _TARGET_DIR / "Lib" / "site-packages"
    shutil.copytree(
        _VENV_SITE_PACKAGES,
        target_site,
        ignore=_ignore_site_packages,
    )

    # 6. Copy pywin32 COM DLLs directly next to python.exe
    pywin_sys32 = target_site / "pywin32_system32"
    for dll_name in ("pythoncom313.dll", "pywintypes313.dll"):
        src = pywin_sys32 / dll_name
        if not src.exists():
            raise RuntimeError(f"Missing required pywin32 DLL: {src}")
        shutil.copy2(src, _TARGET_DIR / dll_name)

    # 7. Pre-compile startup-critical Python modules to .pyc so cold boot inside
    #    read-only Program Files skips parsing/compiling stdlib + FastAPI + Uvicorn.
    target_lib = _TARGET_DIR / "Lib"
    compileall.compile_dir(str(target_lib), maxlevels=0, quiet=1, optimize=0)
    for rel_sub in (
        "asyncio",
        "collections",
        "concurrent",
        "ctypes",
        "email",
        "encodings",
        "http",
        "importlib",
        "json",
        "logging",
        "multiprocessing",
        "re",
        "urllib",
    ):
        sub_path = target_lib / rel_sub
        if sub_path.exists():
            compileall.compile_dir(str(sub_path), quiet=1, optimize=0)

    for pkg_name in (
        "fastapi",
        "starlette",
        "pydantic",
        "pydantic_core",
        "uvicorn",
        "anyio",
        "sniffio",
        "idna",
        "h11",
        "typing_extensions",
        "annotated_types",
        "click",
        "typing_inspection",
    ):
        pkg_path = target_site / pkg_name
        if pkg_path.exists():
            compileall.compile_dir(str(pkg_path), quiet=1, optimize=0)

    total_files = 0
    total_bytes = 0
    for item in _TARGET_DIR.rglob("*"):
        if item.is_file():
            total_files += 1
            total_bytes += item.stat().st_size

    mb = total_bytes / (1024 * 1024)
    print(f"[build_portable_runtime] Staged {total_files} files ({mb:.2f} MB) cleanly.")


if __name__ == "__main__":
    main()

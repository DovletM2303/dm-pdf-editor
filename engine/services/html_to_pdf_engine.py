"""Shared HTML-to-PDF rendering engine using headless Edge/Chromium with PyMuPDF Story fallback."""

from __future__ import annotations

import base64
import mimetypes
import os
import re
import shutil
import subprocess
import uuid
from pathlib import Path
from typing import Any, Literal
from urllib.parse import unquote, urlparse

import pymupdf as fitz
from bs4 import BeautifulSoup

PROJECT_ROOT = Path(__file__).resolve().parents[2]

PAGE_DIMENSIONS_PT: dict[str, tuple[float, float]] = {
    "A4": (595.28, 841.89),
    "LETTER": (612.0, 792.0),
    "LEGAL": (612.0, 1008.0),
    "A5": (419.53, 595.28),
}

PAGE_CSS_SIZE: dict[str, str] = {
    "A4": "A4",
    "LETTER": "letter",
    "LEGAL": "legal",
    "A5": "148mm 210mm",
}


def find_headless_browser() -> Path | None:
    """Locate Microsoft Edge or Google Chrome on Windows for offline HTML rendering."""
    env_override = os.environ.get("DM_PDF_BROWSER_PATH", "").strip()
    candidates: list[Path] = []
    if env_override:
        candidates.append(Path(env_override))

    candidates.extend(
        [
            Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
            Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
            Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
            Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
        ]
    )

    for exe in ("msedge", "chrome", "chromium"):
        resolved = shutil.which(exe)
        if resolved:
            candidates.append(Path(resolved))

    for candidate in candidates:
        if candidate.exists() and candidate.is_file():
            return candidate
    return None


def _resolve_katex_dir() -> Path | None:
    """Locate bundled KaTeX dist assets across dev and packaged builds."""
    candidates: list[Path] = []
    env_dir = os.environ.get("DM_PDF_KATEX_DIR", "").strip()
    if env_dir:
        candidates.append(Path(env_dir))

    candidates.extend(
        [
            Path(__file__).resolve().parents[2] / "katex",
            Path(__file__).resolve().parents[1] / "assets" / "katex",
            PROJECT_ROOT / "node_modules" / "katex" / "dist",
        ]
    )

    for candidate in candidates:
        if (candidate / "katex.min.css").exists() and (candidate / "katex.min.js").exists():
            return candidate
    return None


def get_local_katex_head_tags() -> tuple[str, str]:
    """Return offline <head> CSS and synchronous <body> render tags from bundled KaTeX."""
    katex_dir = _resolve_katex_dir()
    if katex_dir is None:
        return ("", "")

    css_file = katex_dir / "katex.min.css"
    js_file = katex_dir / "katex.min.js"
    auto_file = katex_dir / "contrib" / "auto-render.min.js"

    if not (css_file.exists() and js_file.exists() and auto_file.exists()):
        return ("", "")

    head_html = (
        f'<link rel="stylesheet" href="{css_file.resolve().as_uri()}">\n'
        f'<script src="{js_file.resolve().as_uri()}"></script>\n'
        f'<script src="{auto_file.resolve().as_uri()}"></script>'
    )
    body_end_html = (
        "<script>\n"
        "if (typeof renderMathInElement === 'function') {\n"
        "  renderMathInElement(document.body, {\n"
        "    delimiters: [\n"
        "      {left: '$$', right: '$$', display: true},\n"
        "      {left: '\\\\[', right: '\\\\]', display: true},\n"
        "      {left: '\\\\(', right: '\\\\)', display: false},\n"
        "      {left: '$', right: '$', display: false}\n"
        "    ],\n"
        "    throwOnError: false,\n"
        "    strict: false\n"
        "  });\n"
        "}\n"
        "</script>"
    )
    return (head_html, body_end_html)


def _normalize_page_size(page_size: str) -> str:
    key = (page_size or "A4").strip().upper()
    return key if key in PAGE_DIMENSIONS_PT else "A4"


def _normalize_orientation(orientation: str) -> str:
    val = (orientation or "portrait").strip().lower()
    return "landscape" if val == "landscape" else "portrait"


def _inject_print_wrapper(
    html_content: str,
    *,
    page_size: str,
    orientation: str,
    margin_mm: float,
    base_dir: Path | None,
    print_background: bool,
) -> str:
    """Ensure valid UTF-8 HTML document structure with @page CSS and optional <base href>."""
    size_key = _normalize_page_size(page_size)
    orient_val = _normalize_orientation(orientation)
    size_css = PAGE_CSS_SIZE[size_key]
    clamped_margin = max(0.0, min(50.0, float(margin_mm)))

    print_bg_css = (
        "html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }"
        if print_background
        else ""
    )
    page_style = (
        "<style id=\"dm-pdf-page-rules\">\n"
        f"@page {{ size: {size_css} {orient_val}; margin: {clamped_margin:.2f}mm; }}\n"
        f"{print_bg_css}\n"
        "</style>"
    )
    base_tag = (
        f'<base href="{base_dir.resolve().as_uri()}/">\n'
        if base_dir is not None and base_dir.exists()
        else ""
    )
    meta_charset = '<meta charset="utf-8">\n'

    raw = html_content or ""
    if "<html" not in raw.lower():
        return (
            "<!DOCTYPE html>\n"
            "<html>\n<head>\n"
            f"{meta_charset}{base_tag}{page_style}\n"
            "</head>\n<body>\n"
            f"{raw}\n"
            "</body>\n</html>"
        )

    injection = f"{meta_charset}{base_tag}{page_style}\n"
    if re.search(r"<head[^>]*>", raw, flags=re.IGNORECASE):
        # Remove duplicate <base> or charset? Keep additive at start of <head> if no <meta charset>
        if "charset=" in raw.lower():
            injection = f"{base_tag}{page_style}\n"
        return re.sub(
            r"(<head[^>]*>)",
            lambda m: f"{m.group(1)}\n{injection}",
            raw,
            count=1,
            flags=re.IGNORECASE,
        )

    return re.sub(
        r"(<html[^>]*>)",
        lambda m: f"{m.group(1)}\n<head>\n{injection}</head>\n",
        raw,
        count=1,
        flags=re.IGNORECASE,
    )


def _render_via_chromium(
    browser_exe: Path,
    wrapped_html: str,
    output_path: Path,
    temp_dir: Path,
) -> bool:
    """Render wrapped HTML via headless Edge/Chrome using an isolated profile directory."""
    run_id = uuid.uuid4().hex[:10]
    html_file = temp_dir / f"render_{run_id}.html"
    profile_dir = temp_dir / f"edge_profile_{run_id}"
    html_file.write_text(wrapped_html, encoding="utf-8")

    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    out_resolved = output_path.resolve()
    out_resolved.parent.mkdir(parents=True, exist_ok=True)
    if out_resolved.exists():
        out_resolved.unlink()

    html_uri = html_file.resolve().as_uri()

    try:
        for headless_flag in ("--headless=new", "--headless"):
            profile_dir.mkdir(parents=True, exist_ok=True)
            cmd = [
                str(browser_exe),
                headless_flag,
                "--disable-gpu",
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-extensions",
                "--allow-file-access-from-files",
                "--no-pdf-header-footer",
                f"--user-data-dir={profile_dir}",
                f"--print-to-pdf={out_resolved}",
                html_uri,
            ]
            try:
                proc = subprocess.run(
                    cmd,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    timeout=60,
                    creationflags=creationflags,
                )
            except (subprocess.SubprocessError, OSError):
                shutil.rmtree(profile_dir, ignore_errors=True)
                continue

            if proc.returncode == 0 and out_resolved.exists() and out_resolved.stat().st_size > 0:
                return True
            shutil.rmtree(profile_dir, ignore_errors=True)
        return False
    finally:
        shutil.rmtree(profile_dir, ignore_errors=True)
        if html_file.exists():
            try:
                html_file.unlink()
            except OSError:
                pass


def _resolve_story_archive_assets(
    html_content: str,
    archive_dir: Path,
    base_dir: Path | None,
) -> str:
    """Stage local/data-URI images into archive_dir so fitz.Story embeds them cleanly."""
    archive_dir.mkdir(parents=True, exist_ok=True)
    soup = BeautifulSoup(html_content, "html.parser")
    for script_tag in soup.find_all("script"):
        script_tag.decompose()

    img_idx = 0
    for img in soup.find_all("img"):
        src = (img.get("src") or "").strip()
        if not src:
            continue

        staged_name: str | None = None
        if src.startswith("data:"):
            match = re.match(r"^data:([^;,]+)?(?:;base64)?,(.*)$", src, flags=re.DOTALL)
            if match:
                mime = (match.group(1) or "image/png").strip()
                payload_str = match.group(2)
                ext = mimetypes.guess_extension(mime) or ".png"
                if ext == ".jpe":
                    ext = ".jpg"
                staged_name = f"_asset_{img_idx}{ext}"
                try:
                    raw_bytes = base64.b64decode(payload_str)
                    (archive_dir / staged_name).write_bytes(raw_bytes)
                    img_idx += 1
                except Exception:
                    staged_name = None
        else:
            candidate: Path | None = None
            if src.lower().startswith("file://"):
                parsed = urlparse(src)
                path_str = unquote(parsed.path)
                if os.name == "nt" and path_str.startswith("/") and len(path_str) > 2 and path_str[2] == ":":
                    path_str = path_str[1:]
                candidate = Path(path_str)
            elif base_dir is not None:
                candidate = (base_dir / unquote(src)).resolve()
            elif Path(src).exists():
                candidate = Path(src).resolve()

            if candidate is not None and candidate.exists() and candidate.is_file():
                ext = candidate.suffix or ".png"
                staged_name = f"_asset_{img_idx}{ext}"
                shutil.copy2(candidate, archive_dir / staged_name)
                img_idx += 1

        if staged_name:
            img["src"] = staged_name

    return str(soup)


def _render_via_story(
    wrapped_html: str,
    output_path: Path,
    temp_dir: Path,
    *,
    page_size: str,
    orientation: str,
    margin_mm: float,
    base_dir: Path | None,
) -> None:
    """Pure-Python offline HTML-to-PDF rendering using PyMuPDF Story + DocumentWriter."""
    size_key = _normalize_page_size(page_size)
    orient_val = _normalize_orientation(orientation)
    w_pt, h_pt = PAGE_DIMENSIONS_PT[size_key]
    if orient_val == "landscape":
        w_pt, h_pt = h_pt, w_pt

    margin_pt = max(0.0, min(144.0, float(margin_mm) * 72.0 / 25.4))
    mediabox = fitz.Rect(0, 0, w_pt, h_pt)
    where = fitz.Rect(margin_pt, margin_pt, w_pt - margin_pt, h_pt - margin_pt)

    archive_dir = temp_dir / f"story_assets_{uuid.uuid4().hex[:8]}"
    staged_html = _resolve_story_archive_assets(wrapped_html, archive_dir, base_dir)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    archive = fitz.Archive(str(archive_dir))
    user_css = (
        "body { font-family: sans-serif; font-size: 11pt; line-height: 1.45; color: #0f172a; }\n"
        "table { border-collapse: collapse; width: 100%; }\n"
        "th, td { border: 1px solid #cbd5e1; padding: 4px 6px; }\n"
        "img { max-width: 100%; height: auto; }\n"
    )
    try:
        story = fitz.Story(html=staged_html, user_css=user_css, archive=archive)
        writer = fitz.DocumentWriter(str(output_path))
        try:
            more = True
            while more:
                device = writer.begin_page(mediabox)
                more, _filled = story.place(where)
                story.draw(device, None)
                writer.end_page()
        finally:
            writer.close()
    finally:
        shutil.rmtree(archive_dir, ignore_errors=True)


def render_html_to_pdf(
    html_content: str,
    output_path: Path,
    temp_dir: Path,
    *,
    page_size: str = "A4",
    orientation: str = "portrait",
    margin_mm: float = 14.0,
    base_dir: Path | None = None,
    prefer_engine: Literal["auto", "chromium", "story"] = "auto",
    print_background: bool = True,
) -> dict[str, Any]:
    """Render HTML into a multi-page PDF via headless Edge/Chrome or MuPDF Story fallback."""
    wrapped_html = _inject_print_wrapper(
        html_content,
        page_size=page_size,
        orientation=orientation,
        margin_mm=margin_mm,
        base_dir=base_dir,
        print_background=print_background,
    )

    renderer_used = "mupdf-story"
    browser_exe = find_headless_browser() if prefer_engine != "story" else None

    if prefer_engine in ("auto", "chromium") and browser_exe is not None:
        ok = _render_via_chromium(browser_exe, wrapped_html, output_path, temp_dir)
        if ok:
            renderer_used = "chromium-headless"
        elif prefer_engine == "chromium":
            raise RuntimeError("Headless Edge/Chrome failed to render HTML to PDF.")
        else:
            _render_via_story(
                wrapped_html,
                output_path,
                temp_dir,
                page_size=page_size,
                orientation=orientation,
                margin_mm=margin_mm,
                base_dir=base_dir,
            )
    else:
        _render_via_story(
            wrapped_html,
            output_path,
            temp_dir,
            page_size=page_size,
            orientation=orientation,
            margin_mm=margin_mm,
            base_dir=base_dir,
        )

    with fitz.open(str(output_path)) as doc:
        page_count = doc.page_count

    return {
        "renderer": renderer_used,
        "page_count": page_count,
    }

"""Convert-to-PDF backend services: Images (JPG/PNG/WebP/HEIC/SVG), HTML, Markdown, TXT, EPUB, LaTeX, Email."""

from __future__ import annotations

import base64
import datetime as dt
import email
import email.policy
import html
import io
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any, Literal

import ebooklib
import extract_msg
import markdown as md_lib
import pillow_heif
import pymupdf as fitz
from bs4 import BeautifulSoup
from ebooklib import epub
from PIL import Image, ImageOps

from core.jobs import JobContext
from services.html_to_pdf_engine import (
    PAGE_DIMENSIONS_PT,
    get_local_katex_head_tags,
    render_html_to_pdf,
)
from services.office_to_pdf import _attach_heading_toc_if_missing, _decode_text_bytes

# Register HEIC/HEIF codec with Pillow once at module load.
pillow_heif.register_heif_opener()


# ---------------------------------------------------------------------------
# M6.1 Images to PDF (JPG, PNG, WebP, HEIC, SVG)
# ---------------------------------------------------------------------------

def _flatten_alpha_to_rgb(img: Image.Image) -> Image.Image:
    """Composite transparent RGBA/LA/palette images onto a clean white RGB canvas."""
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[3])
        return bg
    if img.mode != "RGB":
        return img.convert("RGB")
    return img


def _crop_cover(img: Image.Image, target_w: float, target_h: float) -> Image.Image:
    """Center-crop image to match target box aspect ratio cleanly for cover fit."""
    if target_w <= 0 or target_h <= 0:
        return img
    src_ratio = img.width / max(1, img.height)
    dst_ratio = target_w / target_h
    if abs(src_ratio - dst_ratio) < 0.01:
        return img
    if src_ratio > dst_ratio:
        new_w = max(1, int(round(img.height * dst_ratio)))
        left = (img.width - new_w) // 2
        return img.crop((left, 0, left + new_w, img.height))
    new_h = max(1, int(round(img.width / dst_ratio)))
    top = (img.height - new_h) // 2
    return img.crop((0, top, img.width, top + new_h))


def _resolve_image_page_box(
    page_size: str,
    orientation: str,
    natural_w_pt: float,
    natural_h_pt: float,
    margin_pt: float,
) -> tuple[float, float]:
    key = (page_size or "A4").strip().upper()
    if key == "FIT":
        return (
            max(72.0, natural_w_pt + margin_pt * 2.0),
            max(72.0, natural_h_pt + margin_pt * 2.0),
        )
    w_pt, h_pt = PAGE_DIMENSIONS_PT.get(key, PAGE_DIMENSIONS_PT["A4"])
    orient = (orientation or "auto").strip().lower()
    if orient == "landscape" or (orient == "auto" and natural_w_pt > natural_h_pt):
        return (max(w_pt, h_pt), min(w_pt, h_pt))
    return (min(w_pt, h_pt), max(w_pt, h_pt))


def images_to_pdf_job(
    ctx: JobContext,
    *,
    file_paths: list[str],
    output_path: str,
    page_size: str = "A4",
    orientation: Literal["auto", "portrait", "landscape"] = "auto",
    margin_mm: float = 10.0,
    image_fit: Literal["contain", "cover"] = "contain",
    auto_orient_exif: bool = True,
) -> dict[str, Any]:
    """Convert raster images (JPG, PNG, WebP, HEIC) and vector SVGs into a paginated PDF."""
    if not file_paths:
        raise ValueError("Provide at least one image file.")

    margin_pt = max(0.0, min(100.0, float(margin_mm) * 72.0 / 25.4))
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    pdf = fitz.open()
    vector_svg_count = 0
    total = len(file_paths)

    try:
        for idx, raw_path in enumerate(file_paths, start=1):
            ctx.check_cancelled()
            src = Path(raw_path)
            if not src.exists() or not src.is_file():
                raise FileNotFoundError(f"Image file not found: {raw_path}")

            ctx.update_progress(
                int((idx - 1) / total * 88) + 5,
                f"Processing image {idx}/{total}: {src.name}",
            )

            ext = src.suffix.lower()
            if ext == ".svg":
                svg_bytes = src.read_bytes()
                with fitz.open(stream=svg_bytes, filetype="svg") as svg_doc:
                    vec_bytes = svg_doc.convert_to_pdf()
                with fitz.open("pdf", vec_bytes) as vec_pdf:
                    src_rect = vec_pdf[0].rect
                    pw, ph = _resolve_image_page_box(
                        page_size,
                        orientation,
                        max(72.0, src_rect.width),
                        max(72.0, src_rect.height),
                        margin_pt,
                    )
                    page = pdf.new_page(width=pw, height=ph)
                    inner = fitz.Rect(
                        margin_pt,
                        margin_pt,
                        max(margin_pt + 10.0, pw - margin_pt),
                        max(margin_pt + 10.0, ph - margin_pt),
                    )
                    page.show_pdf_page(inner, vec_pdf, 0, keep_proportion=True)
                vector_svg_count += 1
            else:
                with Image.open(str(src)) as opened:
                    img = ImageOps.exif_transpose(opened) if auto_orient_exif else opened
                    img = _flatten_alpha_to_rgb(img)
                    dpi_info = opened.info.get("dpi")
                    dpi_x = float(dpi_info[0]) if isinstance(dpi_info, tuple) and dpi_info[0] > 1 else 96.0
                    natural_w_pt = img.width * 72.0 / dpi_x
                    natural_h_pt = img.height * 72.0 / dpi_x

                    pw, ph = _resolve_image_page_box(
                        page_size,
                        orientation,
                        natural_w_pt,
                        natural_h_pt,
                        margin_pt,
                    )
                    page = pdf.new_page(width=pw, height=ph)
                    inner = fitz.Rect(
                        margin_pt,
                        margin_pt,
                        max(margin_pt + 10.0, pw - margin_pt),
                        max(margin_pt + 10.0, ph - margin_pt),
                    )
                    if image_fit == "cover":
                        img = _crop_cover(img, inner.width, inner.height)

                    buf = io.BytesIO()
                    img_format = "JPEG" if ext in (".jpg", ".jpeg", ".heic", ".heif") else "PNG"
                    if img_format == "JPEG":
                        img.save(buf, format="JPEG", quality=92, optimize=True)
                    else:
                        img.save(buf, format="PNG", optimize=True)
                    page.insert_image(inner, stream=buf.getvalue(), keep_proportion=True)

        ctx.update_progress(95, "Saving PDF...")
        pdf.save(str(out), garbage=3, deflate=True)
        page_count = pdf.page_count
    finally:
        pdf.close()

    ctx.update_progress(100, "Images to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": page_count,
        "images_converted": total,
        "vector_svg_count": vector_svg_count,
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M6.5 HTML to PDF
# ---------------------------------------------------------------------------

def html_to_pdf_job(
    ctx: JobContext,
    *,
    output_path: str,
    file_path: str | None = None,
    raw_html: str | None = None,
    page_size: str = "A4",
    orientation: str = "portrait",
    margin_mm: float = 12.0,
    print_background: bool = True,
    prefer_engine: Literal["auto", "chromium", "story"] = "auto",
) -> dict[str, Any]:
    """Render an .html/.htm file or HTML markup snippet to a paginated PDF."""
    base_dir: Path | None = None
    if file_path:
        src = Path(file_path)
        if not src.exists() or not src.is_file():
            raise FileNotFoundError(f"HTML file not found: {file_path}")
        html_str = _decode_text_bytes(src.read_bytes())
        base_dir = src.resolve().parent
    elif raw_html is not None and raw_html.strip():
        html_str = raw_html
    else:
        raise ValueError("Provide either file_path or non-empty raw_html.")

    out = Path(output_path)
    ctx.update_progress(35, "Rendering HTML to PDF...")
    res = render_html_to_pdf(
        html_str,
        out,
        ctx.temp_dir,
        page_size=page_size,
        orientation=orientation,
        margin_mm=margin_mm,
        base_dir=base_dir,
        prefer_engine=prefer_engine,
        print_background=print_background,
    )
    ctx.update_progress(100, "HTML to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": res["page_count"],
        "renderer": res["renderer"],
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M6.6 Markdown to PDF (Extended — Syntax Highlight + KaTeX)
# ---------------------------------------------------------------------------

_MD_THEMES: dict[str, str] = {
    "modern": """
body { font-family: 'Segoe UI', system-ui, sans-serif; font-size: 10.5pt; line-height: 1.65; color: #0f172a; }
h1, h2, h3, h4 { color: #1e293b; font-weight: 700; margin-top: 1.3em; margin-bottom: 0.45em; }
h1 { font-size: 20pt; border-bottom: 2px solid #e2e8f0; padding-bottom: 6px; }
h2 { font-size: 15pt; border-bottom: 1px solid #f1f5f9; padding-bottom: 4px; }
code { font-family: Consolas, 'Cascadia Code', monospace; background: #f1f5f9; padding: 1px 5px; border-radius: 4px; font-size: 0.9em; color: #334155; }
pre { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; overflow-x: auto; font-size: 9pt; line-height: 1.45; }
blockquote { border-left: 3px solid #4f46e5; margin: 12px 0; padding: 6px 14px; background: #eef2ff; color: #312e81; border-radius: 0 6px 6px 0; }
table { border-collapse: collapse; width: 100%; margin: 14px 0; font-size: 9.5pt; }
th, td { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; }
th { background: #f1f5f9; font-weight: 600; }
""",
    "academic": """
body { font-family: Georgia, 'Times New Roman', serif; font-size: 11pt; line-height: 1.6; color: #111827; }
h1, h2, h3, h4 { color: #0f172a; margin-top: 1.3em; margin-bottom: 0.4em; }
h1 { font-size: 19pt; text-align: center; }
code { font-family: Consolas, monospace; background: #f3f4f6; padding: 1px 4px; font-size: 0.9em; }
pre { background: #f9fafb; border: 1px solid #d1d5db; padding: 10px; font-size: 9pt; }
blockquote { border-left: 2px solid #6b7280; margin: 10px 16px; padding-left: 12px; color: #374151; font-style: italic; }
table { border-collapse: collapse; width: 100%; margin: 12px 0; }
th, td { border-top: 1px solid #374151; border-bottom: 1px solid #d1d5db; padding: 5px 8px; text-align: left; }
th { border-bottom: 2px solid #111827; font-weight: 700; }
""",
    "github": """
body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif; font-size: 10.5pt; line-height: 1.58; color: #1f2328; }
h1, h2 { border-bottom: 1px solid #d0d7de; padding-bottom: 4px; }
code { font-family: ui-monospace, Consolas, monospace; background: #eff1f3; padding: 2px 5px; border-radius: 6px; font-size: 85%; }
pre { background: #f6f8fa; border-radius: 6px; padding: 12px; border: 1px solid #d0d7de; font-size: 9pt; }
blockquote { border-left: 4px solid #d0d7de; padding: 0 14px; color: #656d76; margin: 10px 0; }
table { border-collapse: collapse; width: 100%; margin: 12px 0; }
th, td { border: 1px solid #d0d7de; padding: 6px 10px; }
tr:nth-child(even) { background: #f6f8fa; }
""",
}


def _convert_markdown_with_protected_math(md_text: str, include_toc: bool) -> tuple[str, list[tuple[int, str]]]:
    """Convert Markdown to HTML while keeping LaTeX math delimiters intact for KaTeX."""
    code_store: list[str] = []
    math_store: list[str] = []

    def _stash_code(match: re.Match[str]) -> str:
        idx = len(code_store)
        code_store.append(match.group(0))
        return f"DMCODETOKEN{idx}ENDCODE"

    def _stash_math(match: re.Match[str]) -> str:
        idx = len(math_store)
        math_store.append(match.group(0))
        return f"DMMATHTOKEN{idx}ENDMATH"

    # Protect fenced and inline code first so literal $ inside code is untouched.
    staged = re.sub(r"(?s)```.*?```|~~~.*?~~~|`[^`\n]+`", _stash_code, md_text)
    staged = re.sub(r"(?s)\$\$.*?\$\$|\\\[.*?\\\]", _stash_math, staged)
    staged = re.sub(r"\\\(.*?\\\)|(?<!\\)\$(?!\s)([^\n$]+?)(?<!\s)(?<!\\)\$", _stash_math, staged)

    for idx, code_raw in enumerate(code_store):
        staged = staged.replace(f"DMCODETOKEN{idx}ENDCODE", code_raw)

    if include_toc and "[TOC]" not in staged:
        staged = "[TOC]\n\n" + staged

    html_body = md_lib.markdown(
        staged,
        extensions=["tables", "fenced_code", "codehilite", "toc", "sane_lists", "nl2br"],
        extension_configs={"codehilite": {"noclasses": True, "guess_lang": False}},
    )

    for idx, math_raw in enumerate(math_store):
        html_body = html_body.replace(
            f"DMMATHTOKEN{idx}ENDMATH",
            html.escape(math_raw, quote=False),
        )

    # Collect headings for PDF bookmarks
    soup = BeautifulSoup(html_body, "html.parser")
    headings: list[tuple[int, str]] = []
    for h_tag in soup.find_all(["h1", "h2", "h3"]):
        lvl = int(h_tag.name[1])
        txt = h_tag.get_text(" ", strip=True)
        if txt:
            headings.append((lvl, txt))

    return html_body, headings


def markdown_to_pdf_job(
    ctx: JobContext,
    *,
    output_path: str,
    file_path: str | None = None,
    raw_markdown: str | None = None,
    theme: str = "modern",
    page_size: str = "A4",
    orientation: str = "portrait",
    margin_mm: float = 16.0,
    include_toc: bool = False,
    prefer_engine: Literal["auto", "chromium", "story"] = "auto",
) -> dict[str, Any]:
    """Typeset Markdown with tables, code highlighting, and KaTeX math into PDF."""
    base_dir: Path | None = None
    if file_path:
        src = Path(file_path)
        if not src.exists() or not src.is_file():
            raise FileNotFoundError(f"Markdown file not found: {file_path}")
        md_text = _decode_text_bytes(src.read_bytes())
        base_dir = src.resolve().parent
    elif raw_markdown is not None and raw_markdown.strip():
        md_text = raw_markdown
    else:
        raise ValueError("Provide either file_path or non-empty raw_markdown.")

    ctx.update_progress(35, "Compiling Markdown and math blocks...")
    body_html, headings = _convert_markdown_with_protected_math(md_text, include_toc=include_toc)
    katex_head, katex_end = get_local_katex_head_tags()
    theme_css = _MD_THEMES.get(theme, _MD_THEMES["modern"])

    full_html = (
        "<!DOCTYPE html><html><head><meta charset='utf-8'>\n"
        f"{katex_head}\n"
        f"<style>{theme_css}</style>\n"
        "</head><body>\n"
        f"{body_html}\n"
        f"{katex_end}\n"
        "</body></html>"
    )

    out = Path(output_path)
    ctx.update_progress(70, "Rendering Markdown PDF...")
    res = render_html_to_pdf(
        full_html,
        out,
        ctx.temp_dir,
        page_size=page_size,
        orientation=orientation,
        margin_mm=margin_mm,
        base_dir=base_dir,
        prefer_engine=prefer_engine,
    )
    _attach_heading_toc_if_missing(out, headings)

    ctx.update_progress(100, "Markdown to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": res["page_count"],
        "theme": theme,
        "renderer": res["renderer"],
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M6.7 TXT to PDF (Extended)
# ---------------------------------------------------------------------------

def _detect_encoding_and_decode(raw: bytes) -> tuple[str, str]:
    for enc in ("utf-8-sig", "utf-16", "utf-8", "cp1254", "latin-1"):
        try:
            return enc, raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return "utf-8", raw.decode("utf-8", errors="replace")


def txt_to_pdf_job(
    ctx: JobContext,
    *,
    output_path: str,
    file_path: str | None = None,
    raw_text: str | None = None,
    font_family: Literal["sans", "serif", "mono"] = "sans",
    font_size_pt: float = 10.5,
    line_height: float = 1.5,
    page_size: str = "A4",
    orientation: str = "portrait",
    margin_mm: float = 18.0,
    show_line_numbers: bool = False,
) -> dict[str, Any]:
    """Convert plain text (.txt/.log) with automatic UTF-8/cp1254 detection to PDF."""
    if file_path:
        src = Path(file_path)
        if not src.exists() or not src.is_file():
            raise FileNotFoundError(f"Text file not found: {file_path}")
        encoding_used, text = _detect_encoding_and_decode(src.read_bytes())
    elif raw_text is not None:
        encoding_used, text = "utf-8", raw_text
    else:
        raise ValueError("Provide either file_path or raw_text.")

    font_stacks = {
        "sans": "'Segoe UI', Arial, sans-serif",
        "serif": "Georgia, 'Times New Roman', serif",
        "mono": "Consolas, 'Courier New', monospace",
    }
    stack = font_stacks.get(font_family, font_stacks["sans"])
    lines = text.splitlines() or [""]
    clamped_size = max(7.0, min(28.0, float(font_size_pt)))
    clamped_lh = max(1.1, min(2.5, float(line_height)))

    if show_line_numbers:
        rows = "".join(
            f"<tr><td class='ln'>{i}</td><td class='code'>{html.escape(line) or '&nbsp;'}</td></tr>"
            for i, line in enumerate(lines, start=1)
        )
        body = f"<table class='txt-lines'><tbody>{rows}</tbody></table>"
    else:
        body = f"<pre class='txt-body'>{html.escape(text)}</pre>"

    doc_html = (
        "<!DOCTYPE html><html><head><meta charset='utf-8'><style>"
        f"body{{font-family:{stack};font-size:{clamped_size:.1f}pt;line-height:{clamped_lh:.2f};color:#0f172a;margin:0;}}"
        "pre.txt-body{font-family:inherit;white-space:pre-wrap;word-break:break-word;margin:0;}"
        "table.txt-lines{width:100%;border-collapse:collapse;}"
        "td.ln{width:38px;text-align:right;padding:1px 10px 1px 0;color:#94a3b8;user-select:none;vertical-align:top;border:none;font-family:Consolas,monospace;font-size:0.88em;}"
        "td.code{white-space:pre-wrap;word-break:break-word;padding:1px 0;border:none;}"
        "</style></head><body>"
        f"{body}"
        "</body></html>"
    )

    out = Path(output_path)
    ctx.update_progress(45, "Typesetting text pages...")
    res = render_html_to_pdf(
        doc_html,
        out,
        ctx.temp_dir,
        page_size=page_size,
        orientation=orientation,
        margin_mm=margin_mm,
    )
    ctx.update_progress(100, "TXT to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": res["page_count"],
        "encoding": encoding_used,
        "line_count": len(lines),
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M6.8 EPUB to PDF (Extended — Chapter Bookmarks + Embedded Images)
# ---------------------------------------------------------------------------

def _flatten_epub_toc(toc_nodes: Any, lookup: dict[str, str]) -> None:
    if not toc_nodes:
        return
    if isinstance(toc_nodes, (list, tuple)):
        for node in toc_nodes:
            if isinstance(node, epub.Link):
                href = (node.href or "").split("#")[0].lstrip("/")
                if href and node.title and href not in lookup:
                    lookup[href] = node.title.strip()
            elif isinstance(node, tuple) and len(node) == 2:
                section, children = node
                href = (getattr(section, "href", "") or "").split("#")[0].lstrip("/")
                title = (getattr(section, "title", "") or "").strip()
                if href and title and href not in lookup:
                    lookup[href] = title
                _flatten_epub_toc(children, lookup)
            else:
                href = (getattr(node, "href", "") or "").split("#")[0].lstrip("/")
                title = (getattr(node, "title", "") or "").strip()
                if href and title and href not in lookup:
                    lookup[href] = title


def epub_to_pdf_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    page_size: str = "A4",
    margin_mm: float = 16.0,
    font_scale_pct: int = 100,
) -> dict[str, Any]:
    """Convert .epub e-books into paginated PDFs with embedded images and chapter bookmarks."""
    src = Path(file_path)
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"EPUB file not found: {file_path}")

    ctx.update_progress(15, f"Unpacking {src.name}...")
    book = epub.read_epub(str(src))
    meta_title = book.get_metadata("DC", "title")
    meta_creator = book.get_metadata("DC", "creator")
    book_title = (meta_title[0][0] if meta_title else src.stem).strip() or src.stem
    author = (meta_creator[0][0] if meta_creator else "").strip()

    stage_dir = ctx.temp_dir / "epub_unpacked"
    stage_dir.mkdir(parents=True, exist_ok=True)
    for item in book.get_items():
        rel_name = (item.get_name() or "").lstrip("/\\")
        if not rel_name:
            continue
        dest = (stage_dir / rel_name).resolve()
        if stage_dir.resolve() not in dest.parents and dest != stage_dir.resolve():
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(item.get_content())

    toc_lookup: dict[str, str] = {}
    _flatten_epub_toc(book.toc, toc_lookup)

    chapters_html: list[str] = []
    chapter_probes: list[tuple[str, str]] = []  # (title, needle_snippet)

    for spine_entry in book.spine:
        item_id = spine_entry[0] if isinstance(spine_entry, tuple) else spine_entry
        item = book.get_item_with_id(item_id)
        if item is None or item.get_type() != ebooklib.ITEM_DOCUMENT:
            continue

        rel_name = (item.get_name() or "").lstrip("/")
        item_dir = (stage_dir / rel_name).resolve().parent
        raw_xhtml = _decode_text_bytes(item.get_content())
        soup = BeautifulSoup(raw_xhtml, "html.parser")
        for s_tag in soup.find_all("script"):
            s_tag.decompose()

        for img in soup.find_all("img"):
            src_attr = (img.get("src") or "").strip()
            if src_attr and not src_attr.startswith(("data:", "http://", "https://", "file://")):
                resolved_img = (item_dir / src_attr).resolve()
                if resolved_img.exists():
                    img["src"] = resolved_img.as_uri()

        for svg_img in soup.find_all("image"):
            href_attr = (svg_img.get("xlink:href") or svg_img.get("href") or "").strip()
            if href_attr and not href_attr.startswith(("data:", "file://")):
                resolved_img = (item_dir / href_attr).resolve()
                if resolved_img.exists():
                    svg_img["href"] = resolved_img.as_uri()

        body_node = soup.body or soup
        title = toc_lookup.get(rel_name) or toc_lookup.get(Path(rel_name).name)
        if not title:
            heading = body_node.find(["h1", "h2", "h3"])
            title = heading.get_text(" ", strip=True) if heading else f"Chapter {len(chapters_html) + 1}"

        plain_txt = " ".join(body_node.get_text(" ", strip=True).split())
        probe = plain_txt[:60] if plain_txt else title

        inner = "".join(str(c) for c in body_node.contents) if soup.body else str(body_node)
        chapters_html.append(f"<section class='epub-chapter'>{inner}</section>")
        chapter_probes.append((title[:140], probe))

    if not chapters_html:
        raise ValueError("No readable XHTML chapters found in EPUB spine.")

    scale = max(70, min(160, int(font_scale_pct)))
    font_pt = 11.0 * (scale / 100.0)
    combined_html = (
        "<!DOCTYPE html><html><head><meta charset='utf-8'><style>"
        f"body{{font-family:Georgia,'Times New Roman',serif;font-size:{font_pt:.1f}pt;line-height:1.65;color:#0f172a;}}"
        "section.epub-chapter + section.epub-chapter{page-break-before:always;}"
        "h1,h2,h3{font-family:'Segoe UI',Arial,sans-serif;color:#1e293b;line-height:1.25;}"
        "img{max-width:100%;height:auto;display:block;margin:10px auto;}"
        "p{margin:0.55em 0;text-align:justify;}"
        "</style></head><body>"
        f"{''.join(chapters_html)}"
        "</body></html>"
    )

    out = Path(output_path)
    ctx.update_progress(60, f"Rendering {len(chapters_html)} chapters to PDF...")
    render_html_to_pdf(
        combined_html,
        out,
        ctx.temp_dir,
        page_size=page_size,
        orientation="portrait",
        margin_mm=margin_mm,
        base_dir=stage_dir,
    )

    # Inject chapter outline TOC & book metadata
    ctx.update_progress(85, "Building chapter bookmarks...")
    with fitz.open(str(out)) as pdf_doc:
        toc_entries: list[list[Any]] = []
        search_page = 0
        for ch_title, probe in chapter_probes:
            found_p = search_page
            needle = " ".join((ch_title or probe).split())[:42]
            if needle:
                for p_idx in range(search_page, pdf_doc.page_count):
                    txt = " ".join(pdf_doc[p_idx].get_text("text").replace("\xa0", " ").split())
                    if needle in txt:
                        found_p = p_idx
                        search_page = p_idx
                        break
            toc_entries.append([1, ch_title, found_p + 1])

        if toc_entries:
            pdf_doc.set_toc(toc_entries)
        pdf_doc.set_metadata({"title": book_title, "author": author, "creator": "DM PDF Editor"})
        tmp_toc = out.with_suffix(".epub_toc.tmp.pdf")
        pdf_doc.save(str(tmp_toc), garbage=3, deflate=True)
        page_count = pdf_doc.page_count
    tmp_toc.replace(out)

    ctx.update_progress(100, "EPUB to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": page_count,
        "chapter_count": len(chapters_html),
        "book_title": book_title,
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M6.9 LaTeX to PDF (Extended — Native TeX or Built-In Academic KaTeX Compiler)
# ---------------------------------------------------------------------------

def _strip_tex_comments(src: str) -> str:
    lines: list[str] = []
    for line in src.splitlines():
        out_chars: list[str] = []
        i = 0
        while i < len(line):
            ch = line[i]
            if ch == "\\" and i + 1 < len(line):
                out_chars.append(line[i : i + 2])
                i += 2
                continue
            if ch == "%":
                break
            out_chars.append(ch)
            i += 1
        lines.append("".join(out_chars))
    return "\n".join(lines)


def _extract_balanced_braces(text: str, open_idx: int) -> tuple[str, int] | None:
    if open_idx >= len(text) or text[open_idx] != "{":
        return None
    depth = 0
    i = open_idx
    while i < len(text):
        if text[i] == "\\" and i + 1 < len(text):
            i += 2
            continue
        if text[i] == "{":
            depth += 1
        elif text[i] == "}":
            depth -= 1
            if depth == 0:
                return text[open_idx + 1 : i], i + 1
        i += 1
    return None


def _extract_macro_value(text: str, macro_name: str) -> str:
    m = re.search(rf"\\{re.escape(macro_name)}\s*\{{", text)
    if not m:
        return ""
    res = _extract_balanced_braces(text, m.end() - 1)
    return res[0].strip() if res else ""


def _replace_macro_balanced(
    text: str,
    macro_name: str,
    formatter: Any,
    *,
    allow_star: bool = False,
) -> str:
    star_pat = r"\*?" if allow_star else ""
    pattern = re.compile(rf"\\{re.escape(macro_name)}({star_pat})\s*\{{")
    pos = 0
    chunks: list[str] = []
    while True:
        m = pattern.search(text, pos)
        if not m:
            chunks.append(text[pos:])
            break
        chunks.append(text[pos : m.start()])
        res = _extract_balanced_braces(text, m.end() - 1)
        if not res:
            chunks.append(m.group(0))
            pos = m.end()
            continue
        inner, next_pos = res
        is_star = m.group(1) == "*"
        chunks.append(formatter(inner, is_star))
        pos = next_pos
    return "".join(chunks)


def _convert_latex_table(tabular_body: str) -> str:
    cleaned = re.sub(
        r"\\(?:hline|toprule|midrule|bottomrule|centering|cline\{[^}]*\})",
        "",
        tabular_body,
    ).strip()
    rows = [r.strip() for r in re.split(r"\\\\(?:\[[^\]]*\])?", cleaned) if r.strip()]
    if not rows:
        return ""
    html_rows: list[str] = []
    for idx, row in enumerate(rows):
        tag = "th" if idx == 0 else "td"
        cells = [f"<{tag}>{_inline_latex_to_html(c.strip())}</{tag}>" for c in row.split("&")]
        html_rows.append(f"<tr>{''.join(cells)}</tr>")
    return f"<table class='latex-table'><tbody>{''.join(html_rows)}</tbody></table>"


def _inline_latex_to_html(fragment: str) -> str:
    """Convert inline LaTeX text macros to HTML while keeping math expressions safe for KaTeX."""
    math_bag: list[str] = []

    def _hold_math(m: re.Match[str]) -> str:
        idx = len(math_bag)
        math_bag.append(m.group(0))
        return f"DMLATEXMATH{idx}Z"

    staged = re.sub(r"(?s)\$\$.*?\$\$|\\\[.*?\\\]", _hold_math, fragment)
    staged = re.sub(r"\\\(.*?\\\)|(?<!\\)\$(?!\s)([^\n$]+?)(?<!\s)(?<!\\)\$", _hold_math, staged)

    staged = html.escape(staged, quote=False)
    staged = staged.replace("---", "&mdash;").replace("--", "&ndash;")
    staged = staged.replace("``", "&ldquo;").replace("''", "&rdquo;")
    staged = staged.replace("~", "&nbsp;")
    staged = staged.replace(r"\%", "%").replace(r"\&", "&amp;").replace(r"\#", "#").replace(r"\_", "_")

    for macro, wrap_open, wrap_close in (
        ("textbf", "<strong>", "</strong>"),
        ("textit", "<em>", "</em>"),
        ("emph", "<em>", "</em>"),
        ("texttt", "<code>", "</code>"),
        ("underline", "<u>", "</u>"),
        ("textsc", '<span style="font-variant:small-caps;">', "</span>"),
        ("footnote", '<span class="footnote">[', "]</span>"),
    ):
        staged = _replace_macro_balanced(
            staged,
            macro,
            lambda inner, _star, o=wrap_open, c=wrap_close: f"{o}{inner}{c}",
        )

    # \href{url}{label} and \url{url}
    href_pat = re.compile(r"\\href\s*\{([^}]*)\}\s*\{([^}]*)\}")
    staged = href_pat.sub(r'<a href="\1">\2</a>', staged)
    url_pat = re.compile(r"\\url\s*\{([^}]*)\}")
    staged = url_pat.sub(r'<code>\1</code>', staged)
    staged = re.sub(r"\\(?:quad|qquad|medskip|smallskip|bigskip|noindent)", " ", staged)
    staged = staged.replace("\\\\", "<br/>")

    for idx, m_raw in enumerate(math_bag):
        staged = staged.replace(f"DMLATEXMATH{idx}Z", html.escape(m_raw, quote=False))
    return staged


def _compile_latex_to_html(tex_src: str, base_dir: Path | None) -> tuple[str, list[tuple[int, str]]]:
    """Translate LaTeX academic documents into semantic HTML + KaTeX math blocks."""
    cleaned = _strip_tex_comments(tex_src)
    title_raw = _extract_macro_value(cleaned, "title")
    author_raw = _extract_macro_value(cleaned, "author")
    date_raw = _extract_macro_value(cleaned, "date")
    if r"\today" in date_raw:
        date_raw = date_raw.replace(r"\today", dt.date.today().strftime("%B %d, %Y"))

    doc_match = re.search(r"(?s)\\begin\{document\}(.*?)\\end\{document\}", cleaned)
    body = doc_match.group(1) if doc_match else cleaned

    # Hold math/code environments before inline macro expansion
    env_bag: list[str] = []

    def _stash_env(html_block: str) -> str:
        idx = len(env_bag)
        env_bag.append(html_block)
        return f"\n\nDMLATEXENV{idx}Z\n\n"

    # 1. Verbatim / lstlisting
    def _verb_sub(m: re.Match[str]) -> str:
        return _stash_env(f"<pre class='latex-code'>{html.escape(m.group(1).strip())}</pre>")

    body = re.sub(r"(?s)\\begin\{verbatim\}(.*?)\\end\{verbatim\}", _verb_sub, body)
    body = re.sub(r"(?s)\\begin\{lstlisting\}(?:\[[^\]]*\])?(.*?)\\end\{lstlisting\}", _verb_sub, body)

    # 2. Math display environments
    eq_counter = 0

    def _eq_sub(m: re.Match[str]) -> str:
        nonlocal eq_counter
        env = m.group(1)
        inner = m.group(2).strip()
        if env == "align":
            tex = f"\\begin{{aligned}}{inner}\\end{{aligned}}"
        elif env == "align*":
            tex = f"\\begin{{aligned}}{inner}\\end{{aligned}}"
        elif env in ("gather", "gather*"):
            tex = f"\\begin{{gathered}}{inner}\\end{{gathered}}"
        else:
            tex = inner

        escaped_tex = html.escape(tex, quote=False)
        if env.endswith("*"):
            return _stash_env(f"<div class='math-display'>$$\n{escaped_tex}\n$$</div>")
        eq_counter += 1
        return _stash_env(
            "<div class='eq-row'>"
            f"<div class='eq-expr'>$$\n{escaped_tex}\n$$</div>"
            f"<div class='eq-num'>({eq_counter})</div>"
            "</div>"
        )

    body = re.sub(
        r"(?s)\\begin\{(equation\*?|align\*?|gather\*?)\}(.*?)\\end\{\1\}",
        _eq_sub,
        body,
    )

    # 3. Tables & Tabular
    body = re.sub(
        r"(?s)\\begin\{table\}(?:\[[^\]]*\])?(.*?)\\end\{table\}",
        lambda m: _stash_env(
            "<figure class='latex-figure'>"
            + (
                f"<figcaption>{_inline_latex_to_html(_extract_macro_value(m.group(1), 'caption'))}</figcaption>"
                if _extract_macro_value(m.group(1), "caption")
                else ""
            )
            + "".join(
                _convert_latex_table(tm.group(1))
                for tm in re.finditer(r"(?s)\\begin\{tabular\}\{[^}]*\}(.*?)\\end\{tabular\}", m.group(1))
            )
            + "</figure>"
        ),
        body,
    )
    body = re.sub(
        r"(?s)\\begin\{tabular\}\{[^}]*\}(.*?)\\end\{tabular\}",
        lambda m: _stash_env(_convert_latex_table(m.group(1))),
        body,
    )

    # 4. Images (\includegraphics)
    def _img_sub(m: re.Match[str]) -> str:
        img_ref = m.group(1).strip()
        if base_dir is not None:
            candidate = (base_dir / img_ref).resolve()
            if candidate.exists():
                return _stash_env(f"<div style='text-align:center;margin:10px 0;'><img src='{candidate.as_uri()}' style='max-width:85%;height:auto;'/></div>")
        return _stash_env(f"<div class='missing-fig'>[Figure: {html.escape(img_ref)}]</div>")

    body = re.sub(r"\\includegraphics(?:\[[^\]]*\])?\{([^}]*)\}", _img_sub, body)

    # 5. Abstract & Quote
    body = re.sub(
        r"(?s)\\begin\{abstract\}(.*?)\\end\{abstract\}",
        lambda m: _stash_env(
            "<div class='latex-abstract'><strong>Abstract</strong><p>"
            + _inline_latex_to_html(m.group(1).strip())
            + "</p></div>"
        ),
        body,
    )
    body = re.sub(
        r"(?s)\\begin\{(?:quote|quotation)\}(.*?)\\end\{(?:quote|quotation)\}",
        lambda m: _stash_env(
            f"<blockquote>{_inline_latex_to_html(m.group(1).strip())}</blockquote>"
        ),
        body,
    )

    # 6. Lists (itemize / enumerate)
    def _list_sub(m: re.Match[str]) -> str:
        tag = "ul" if m.group(1) == "itemize" else "ol"
        items = [it.strip() for it in re.split(r"\\item\b", m.group(2)) if it.strip()]
        li_html = "".join(f"<li>{_inline_latex_to_html(it)}</li>" for it in items)
        return _stash_env(f"<{tag}>{li_html}</{tag}>")

    body = re.sub(r"(?s)\\begin\{(itemize|enumerate)\}(.*?)\\end\{\1\}", _list_sub, body)

    # 7. Title block
    if r"\maketitle" in body:
        title_block = "<header class='latex-title'>"
        if title_raw:
            title_block += f"<h1>{_inline_latex_to_html(title_raw)}</h1>"
        if author_raw:
            title_block += f"<div class='author'>{_inline_latex_to_html(author_raw.replace(r'\and', ' &bull; '))}</div>"
        if date_raw:
            title_block += f"<div class='date'>{_inline_latex_to_html(date_raw)}</div>"
        title_block += "</header>"
        body = body.replace(r"\maketitle", _stash_env(title_block))

    # 8. Sections -> headings + PDF bookmarks
    sec_num = 0
    sub_num = 0
    subsub_num = 0
    headings: list[tuple[int, str]] = []
    if title_raw:
        headings.append((1, re.sub(r"\\[a-zA-Z]+|\{|\}", "", title_raw).strip() or "Document"))

    def _sec_fmt(inner: str, is_star: bool) -> str:
        nonlocal sec_num, sub_num, subsub_num
        label = _inline_latex_to_html(inner.strip())
        if is_star:
            headings.append((1, inner.strip()))
            return _stash_env(f"<h2>{label}</h2>")
        sec_num += 1
        sub_num = 0
        subsub_num = 0
        headings.append((1, f"{sec_num}. {inner.strip()}"))
        return _stash_env(f"<h2>{sec_num}. {label}</h2>")

    def _subsec_fmt(inner: str, is_star: bool) -> str:
        nonlocal sub_num, subsub_num
        label = _inline_latex_to_html(inner.strip())
        if is_star:
            headings.append((2, inner.strip()))
            return _stash_env(f"<h3>{label}</h3>")
        sub_num += 1
        subsub_num = 0
        headings.append((2, f"{sec_num}.{sub_num} {inner.strip()}"))
        return _stash_env(f"<h3>{sec_num}.{sub_num} {label}</h3>")

    def _subsubsec_fmt(inner: str, is_star: bool) -> str:
        nonlocal subsub_num
        label = _inline_latex_to_html(inner.strip())
        if is_star:
            headings.append((3, inner.strip()))
            return _stash_env(f"<h4>{label}</h4>")
        subsub_num += 1
        headings.append((3, f"{sec_num}.{sub_num}.{subsub_num} {inner.strip()}"))
        return _stash_env(f"<h4>{sec_num}.{sub_num}.{subsub_num} {label}</h4>")

    body = _replace_macro_balanced(body, "section", _sec_fmt, allow_star=True)
    body = _replace_macro_balanced(body, "subsection", _subsec_fmt, allow_star=True)
    body = _replace_macro_balanced(body, "subsubsection", _subsubsec_fmt, allow_star=True)
    body = body.replace(r"\newpage", _stash_env('<div style="page-break-before:always;"></div>'))
    body = body.replace(r"\clearpage", _stash_env('<div style="page-break-before:always;"></div>'))

    # 9. Paragraphs & restore environments
    blocks = re.split(r"\n\s*\n", body)
    html_parts: list[str] = []
    for blk in blocks:
        stripped = blk.strip()
        if not stripped:
            continue
        if re.fullmatch(r"DMLATEXENV\d+Z", stripped):
            html_parts.append(stripped)
        else:
            rendered = _inline_latex_to_html(stripped)
            html_parts.append(f"<p>{rendered}</p>")

    final_body = "\n".join(html_parts)
    for idx, env_html in enumerate(env_bag):
        final_body = final_body.replace(f"DMLATEXENV{idx}Z", env_html)

    katex_head, katex_end = get_local_katex_head_tags()
    doc_html = (
        "<!DOCTYPE html><html><head><meta charset='utf-8'>\n"
        f"{katex_head}\n"
        "<style>"
        "body{font-family:Georgia,'Times New Roman',serif;font-size:10.8pt;line-height:1.58;color:#111827;}"
        "header.latex-title{text-align:center;margin:0 0 18px;padding-bottom:12px;border-bottom:1px solid #cbd5e1;}"
        "header.latex-title h1{font-size:19pt;margin:0 0 8px;color:#0f172a;}"
        "header.latex-title .author{font-size:11pt;color:#334155;}"
        "header.latex-title .date{font-size:10pt;color:#64748b;margin-top:4px;}"
        "div.latex-abstract{margin:12px 24px 18px;padding:10px 14px;background:#f8fafc;border-left:3px solid #4f46e5;font-size:10pt;}"
        "h2{font-size:13.5pt;margin:1.2em 0 0.45em;color:#0f172a;}"
        "h3{font-size:11.5pt;margin:1em 0 0.35em;color:#1e293b;}"
        "h4{font-size:10.8pt;margin:0.8em 0 0.3em;color:#334155;}"
        "p{margin:0.5em 0;text-align:justify;}"
        "div.eq-row{display:flex;align-items:center;justify-content:space-between;margin:12px 0;gap:12px;}"
        "div.eq-expr{flex:1;text-align:center;}"
        "div.eq-num{font-size:10pt;color:#475569;min-width:36px;text-align:right;}"
        "table.latex-table{width:100%;border-collapse:collapse;margin:12px 0;font-size:10pt;}"
        "table.latex-table th,table.latex-table td{border-top:1px solid #94a3b8;border-bottom:1px solid #cbd5e1;padding:5px 8px;text-align:left;}"
        "table.latex-table th{border-top:2px solid #0f172a;border-bottom:1.5px solid #0f172a;font-weight:700;}"
        "pre.latex-code{background:#f8fafc;border:1px solid #e2e8f0;padding:8px 10px;border-radius:6px;font-family:Consolas,monospace;font-size:9pt;white-space:pre-wrap;}"
        "blockquote{margin:10px 20px;padding-left:12px;border-left:2px solid #94a3b8;color:#334155;font-style:italic;}"
        "figure.latex-figure{margin:12px 0;text-align:center;}"
        "figcaption{font-size:9.5pt;color:#475569;margin-bottom:6px;font-style:italic;}"
        "</style></head><body>\n"
        f"{final_body}\n"
        f"{katex_end}\n"
        "</body></html>"
    )
    return doc_html, headings


def latex_to_pdf_job(
    ctx: JobContext,
    *,
    output_path: str,
    file_path: str | None = None,
    raw_latex: str | None = None,
    page_size: str = "A4",
    margin_mm: float = 20.0,
    prefer_native_tex: bool = True,
) -> dict[str, Any]:
    """Compile a .tex document via xelatex/pdflatex or the offline KaTeX Academic LaTeX compiler."""
    base_dir: Path | None = None
    if file_path:
        src = Path(file_path)
        if not src.exists() or not src.is_file():
            raise FileNotFoundError(f"LaTeX file not found: {file_path}")
        tex_source = _decode_text_bytes(src.read_bytes())
        base_dir = src.resolve().parent
    elif raw_latex is not None and raw_latex.strip():
        tex_source = raw_latex
    else:
        raise ValueError("Provide either file_path or non-empty raw_latex.")

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    engine_used = "academic-katex"

    tex_bin = (shutil.which("xelatex") or shutil.which("pdflatex")) if prefer_native_tex else None
    if tex_bin:
        ctx.update_progress(35, f"Compiling via {Path(tex_bin).name}...")
        work_tex_dir = ctx.temp_dir / "tex_build"
        work_tex_dir.mkdir(parents=True, exist_ok=True)
        tex_file = work_tex_dir / "document.tex"
        tex_file.write_text(tex_source, encoding="utf-8")
        creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        compiled_ok = True
        for _ in range(2):
            proc = subprocess.run(
                [tex_bin, "-interaction=nonstopmode", "-halt-on-error", tex_file.name],
                cwd=str(base_dir or work_tex_dir),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=45,
                creationflags=creationflags,
            )
            if proc.returncode != 0:
                compiled_ok = False
                break
        built_pdf = (base_dir or work_tex_dir) / "document.pdf"
        if compiled_ok and built_pdf.exists():
            shutil.copy2(built_pdf, out)
            engine_used = Path(tex_bin).stem

    if engine_used == "academic-katex":
        ctx.update_progress(40, "Translating LaTeX document and equations...")
        doc_html, headings = _compile_latex_to_html(tex_source, base_dir)
        ctx.update_progress(75, "Rendering academic PDF...")
        res = render_html_to_pdf(
            doc_html,
            out,
            ctx.temp_dir,
            page_size=page_size,
            orientation="portrait",
            margin_mm=margin_mm,
            base_dir=base_dir,
        )
        engine_used = f"academic-katex+{res['renderer']}"
        _attach_heading_toc_if_missing(out, headings)

    with fitz.open(str(out)) as pdf:
        page_count = pdf.page_count

    ctx.update_progress(100, "LaTeX to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": page_count,
        "engine_used": engine_used,
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M6.10 Email to PDF (.eml / .msg)
# ---------------------------------------------------------------------------

def _parse_eml_file(src: Path) -> dict[str, Any]:
    msg = email.message_from_bytes(src.read_bytes(), policy=email.policy.default)
    subject = str(msg.get("Subject") or "(No Subject)")
    sender = str(msg.get("From") or "")
    to_addr = str(msg.get("To") or "")
    cc_addr = str(msg.get("Cc") or "")
    date_str = str(msg.get("Date") or "")
    raw_headers = "\n".join(f"{k}: {v}" for k, v in msg.items())

    html_body = ""
    plain_body = ""
    cid_map: dict[str, str] = {}
    attachments: list[dict[str, Any]] = []

    if msg.is_multipart():
        for part in msg.walk():
            if part.is_multipart():
                continue
            ctype = (part.get_content_type() or "").lower()
            disp = (part.get_content_disposition() or "").lower()
            cid = (part.get("Content-ID") or "").strip().strip("<>")
            filename = part.get_filename()
            payload = part.get_payload(decode=True) or b""

            if cid and ctype.startswith("image/"):
                b64 = base64.b64encode(payload).decode("ascii")
                cid_map[cid] = f"data:{ctype};base64,{b64}"
                continue

            if disp == "attachment" or filename:
                attachments.append(
                    {
                        "name": filename or f"attachment_{len(attachments) + 1}",
                        "content_type": ctype or "application/octet-stream",
                        "size_bytes": len(payload),
                    }
                )
                continue

            if ctype == "text/html" and not html_body:
                html_body = _decode_text_bytes(payload)
            elif ctype == "text/plain" and not plain_body:
                plain_body = _decode_text_bytes(payload)
    else:
        ctype = (msg.get_content_type() or "").lower()
        payload = msg.get_payload(decode=True) or b""
        if ctype == "text/html":
            html_body = _decode_text_bytes(payload)
        else:
            plain_body = _decode_text_bytes(payload)

    return {
        "format": "eml",
        "subject": subject,
        "sender": sender,
        "to": to_addr,
        "cc": cc_addr,
        "date": date_str,
        "html_body": html_body,
        "plain_body": plain_body,
        "cid_map": cid_map,
        "attachments": attachments,
        "raw_headers": raw_headers,
    }


def _parse_msg_file(src: Path) -> dict[str, Any]:
    msg = extract_msg.openMsg(str(src))
    try:
        subject = str(msg.subject or "(No Subject)")
        sender = str(msg.sender or "")
        to_addr = str(msg.to or "")
        cc_addr = str(msg.cc or "")
        date_str = str(msg.date or "")

        html_raw = msg.htmlBody
        if isinstance(html_raw, bytes):
            html_body = _decode_text_bytes(html_raw)
        else:
            html_body = str(html_raw or "")
        plain_body = str(msg.body or "")

        cid_map: dict[str, str] = {}
        attachments: list[dict[str, Any]] = []
        for att in getattr(msg, "attachments", []) or []:
            att_name = getattr(att, "longFilename", None) or getattr(att, "shortFilename", None) or "attachment"
            att_data = getattr(att, "data", b"") or b""
            cid = (getattr(att, "cid", None) or "").strip().strip("<>")
            mime = getattr(att, "mimetype", None) or "application/octet-stream"
            if cid and isinstance(att_data, (bytes, bytearray)) and mime.startswith("image/"):
                b64 = base64.b64encode(bytes(att_data)).decode("ascii")
                cid_map[cid] = f"data:{mime};base64,{b64}"
            else:
                attachments.append(
                    {
                        "name": str(att_name),
                        "content_type": str(mime),
                        "size_bytes": len(att_data) if isinstance(att_data, (bytes, bytearray)) else 0,
                    }
                )

        header_dict = getattr(msg, "headerDict", None) or {}
        raw_headers = "\n".join(f"{k}: {v}" for k, v in header_dict.items())
        return {
            "format": "msg",
            "subject": subject,
            "sender": sender,
            "to": to_addr,
            "cc": cc_addr,
            "date": date_str,
            "html_body": html_body,
            "plain_body": plain_body,
            "cid_map": cid_map,
            "attachments": attachments,
            "raw_headers": raw_headers,
        }
    finally:
        msg.close()


def email_to_pdf_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    page_size: str = "A4",
    include_attachment_list: bool = True,
    include_raw_headers: bool = False,
) -> dict[str, Any]:
    """Archive RFC-822 .eml and Outlook .msg emails with headers, inline cid images, and attachments."""
    src = Path(file_path)
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"Email file not found: {file_path}")
    ext = src.suffix.lower()
    if ext not in (".eml", ".msg"):
        raise ValueError(f"Unsupported email extension '{ext}'. Expected .eml or .msg.")

    ctx.update_progress(25, f"Parsing {src.name}...")
    parsed = _parse_eml_file(src) if ext == ".eml" else _parse_msg_file(src)

    # Render sanitized body with cid: images resolved
    raw_html_body = parsed["html_body"]
    if raw_html_body:
        for cid, data_uri in parsed["cid_map"].items():
            raw_html_body = raw_html_body.replace(f"cid:{cid}", data_uri)
        soup = BeautifulSoup(raw_html_body, "html.parser")
        for s_tag in soup.find_all("script"):
            s_tag.decompose()
        body_inner = "".join(str(c) for c in soup.body.contents) if soup.body else str(soup)
    else:
        body_inner = f"<pre class='plain-mail'>{html.escape(parsed['plain_body'] or '(Empty message)')}</pre>"

    att_html = ""
    if include_attachment_list and parsed["attachments"]:
        badges = "".join(
            f"<span class='att-chip'>{html.escape(a['name'])} ({max(1, a['size_bytes'] // 1024)} KB)</span>"
            for a in parsed["attachments"]
        )
        att_html = f"<div class='att-row'><strong>Attachments ({len(parsed['attachments'])}):</strong> {badges}</div>"

    raw_hdr_html = ""
    if include_raw_headers and parsed["raw_headers"]:
        raw_hdr_html = (
            "<details open class='raw-hdr'><summary>MIME Headers</summary>"
            f"<pre>{html.escape(parsed['raw_headers'])}</pre></details>"
        )

    cc_row = (
        f"<tr><td class='lbl'>CC</td><td>{html.escape(parsed['cc'])}</td></tr>"
        if parsed["cc"]
        else ""
    )

    archival_html = (
        "<!DOCTYPE html><html><head><meta charset='utf-8'><style>"
        "body{font-family:'Segoe UI',Arial,sans-serif;font-size:10.5pt;line-height:1.5;color:#0f172a;}"
        ".mail-card{background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:14px 16px;margin-bottom:16px;}"
        ".mail-card h1{font-size:15pt;margin:0 0 10px;color:#0f172a;}"
        ".meta-tbl{width:100%;border-collapse:collapse;font-size:9.5pt;}"
        ".meta-tbl td{padding:3px 4px;border:none;vertical-align:top;}"
        ".meta-tbl td.lbl{width:64px;font-weight:700;color:#475569;}"
        ".att-row{margin-top:10px;padding-top:8px;border-top:1px solid #e2e8f0;font-size:9pt;color:#334155;}"
        ".att-chip{display:inline-block;background:#eef2ff;color:#3730a3;border:1px solid #c7d2fe;border-radius:6px;padding:2px 7px;margin:2px 4px 2px 0;}"
        ".mail-body img{max-width:100%;height:auto;}"
        "pre.plain-mail{font-family:'Segoe UI',Arial,sans-serif;white-space:pre-wrap;word-break:break-word;margin:0;}"
        ".raw-hdr{margin-top:16px;padding:10px;background:#f1f5f9;border-radius:8px;font-size:8.5pt;}"
        ".raw-hdr pre{white-space:pre-wrap;word-break:break-all;margin:6px 0 0;}"
        "</style></head><body>"
        "<div class='mail-card'>"
        f"<h1>{html.escape(parsed['subject'])}</h1>"
        "<table class='meta-tbl'>"
        f"<tr><td class='lbl'>From</td><td>{html.escape(parsed['sender'])}</td></tr>"
        f"<tr><td class='lbl'>To</td><td>{html.escape(parsed['to'])}</td></tr>"
        f"{cc_row}"
        f"<tr><td class='lbl'>Date</td><td>{html.escape(parsed['date'])}</td></tr>"
        "</table>"
        f"{att_html}"
        "</div>"
        f"<div class='mail-body'>{body_inner}</div>"
        f"{raw_hdr_html}"
        "</body></html>"
    )

    out = Path(output_path)
    ctx.update_progress(65, "Rendering email archive PDF...")
    res = render_html_to_pdf(
        archival_html,
        out,
        ctx.temp_dir,
        page_size=page_size,
        orientation="portrait",
        margin_mm=14.0,
    )
    ctx.update_progress(100, "Email to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": res["page_count"],
        "subject": parsed["subject"],
        "sender": parsed["sender"],
        "attachment_count": len(parsed["attachments"]),
        "format": parsed["format"],
        "output_bytes": out.stat().st_size,
    }

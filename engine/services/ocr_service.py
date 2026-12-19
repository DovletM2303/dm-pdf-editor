"""Offline ONNX OCR PDF service powered by RapidOCR."""

from __future__ import annotations

import html
import re
import shutil
import threading
from pathlib import Path
from typing import Any, Literal

import markdown as md_lib
import numpy as np
import pymupdf as fitz

from core.jobs import JobContext
from services.html_to_pdf_engine import render_html_to_pdf
from services.organize import _open_authenticated, parse_page_ranges

_ocr_lock = threading.Lock()
_ocr_engine: Any = None


def _get_ocr_engine() -> Any:
    global _ocr_engine
    with _ocr_lock:
        if _ocr_engine is None:
            from rapidocr_onnxruntime import RapidOCR

            _ocr_engine = RapidOCR()
        return _ocr_engine


def _resolve_unicode_font_path() -> str | None:
    candidates = [
        Path(r"C:\Windows\Fonts\arial.ttf"),
        Path(r"C:\Windows\Fonts\segoeui.ttf"),
        Path(r"C:\Windows\Fonts\calibri.ttf"),
    ]
    for path in candidates:
        if path.exists():
            return str(path)
    return None


def ocr_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    page_range: str = "all",
    ocr_mode: str = "auto_skip_text",
    render_dpi: int = 200,
    min_confidence: float = 0.45,
    password: str | None = None,
) -> dict[str, Any]:
    """Inject an invisible, searchable OCR text layer onto scanned PDF pages offline."""
    src_path = Path(file_path)
    if not src_path.exists() or not src_path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    if ocr_mode not in ("auto_skip_text", "force_all_pages"):
        raise ValueError(f"Unsupported ocr_mode: '{ocr_mode}'")

    ctx.update_progress(3, "Loading offline ONNX OCR models...")
    engine = _get_ocr_engine()
    font_path = _resolve_unicode_font_path()
    font_obj = fitz.Font(fontfile=font_path) if font_path else fitz.Font("helv")

    doc = fitz.open(str(src_path))
    try:
        if doc.needs_pass:
            if not password or not doc.authenticate(password):
                raise ValueError(f"Invalid or missing password for '{src_path.name}'.")

        total_pages = len(doc)
        target_indices = parse_page_ranges(page_range, total_pages)
        if not target_indices:
            raise ValueError("No pages selected for OCR.")

        pages_ocred = 0
        pages_skipped = 0
        total_words = 0
        confidences: list[float] = []
        preview_snippets: list[str] = []

        total_targets = len(target_indices)
        for step, page_idx in enumerate(target_indices):
            ctx.check_cancelled()
            page = doc[page_idx]
            existing_text = (page.get_text("text") or "").strip()

            if ocr_mode == "auto_skip_text" and len(existing_text) >= 25:
                pages_skipped += 1
                pct = 8 + int(((step + 1) / total_targets) * 84)
                ctx.update_progress(
                    pct, f"Skipped page {page_idx + 1} (searchable text already present)"
                )
                continue

            if page.rotation != 0:
                page.remove_rotation()

            pix = page.get_pixmap(dpi=render_dpi, colorspace=fitz.csRGB, alpha=False)

            if ocr_mode == "force_all_pages" and len(existing_text) > 0:
                # Replace content stream with clean rasterized image before injecting OCR layer
                rect = page.rect
                img_bytes = pix.tobytes("png")
                doc.delete_page(page_idx)
                page = doc.new_page(pno=page_idx, width=rect.width, height=rect.height)
                page.insert_image(rect, stream=img_bytes)

            img_arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
                pix.height, pix.width, 3
            )
            ocr_result, _elapse = engine(img_arr)

            if ocr_result:
                font_name = "dm_ocr" if font_path else "helv"
                if font_path:
                    page.insert_font(fontname=font_name, fontfile=font_path)

                scale_x = float(page.rect.width) / float(max(1, pix.width))
                scale_y = float(page.rect.height) / float(max(1, pix.height))

                for entry in ocr_result:
                    box, text_val, score = entry[0], str(entry[1]), float(entry[2])
                    clean_text = text_val.strip()
                    if not clean_text or score < min_confidence:
                        continue

                    xs = [float(pt[0]) * scale_x for pt in box]
                    ys = [float(pt[1]) * scale_y for pt in box]
                    x0, x1 = min(xs), max(xs)
                    y0, y1 = min(ys), max(ys)
                    box_w = max(6.0, x1 - x0)
                    box_h = max(6.0, y1 - y0)

                    fontsize = max(5.0, min(72.0, box_h * 0.85))
                    measured_w = font_obj.text_length(clean_text, fontsize=fontsize)
                    if measured_w > 0:
                        fontsize = max(4.0, fontsize * (box_w / measured_w))

                    baseline_y = y1 - (box_h * 0.15)
                    page.insert_text(
                        (x0, baseline_y),
                        clean_text,
                        fontname=font_name,
                        fontsize=fontsize,
                        render_mode=3,  # Invisible searchable text
                    )
                    total_words += len(clean_text.split())
                    confidences.append(score)
                    if len(preview_snippets) < 12:
                        preview_snippets.append(clean_text)

            pages_ocred += 1
            pct = 8 + int(((step + 1) / total_targets) * 84)
            ctx.update_progress(pct, f"OCR completed on page {page_idx + 1}")

        ctx.update_progress(95, "Saving searchable PDF...")
        staging = ctx.temp_dir / "ocr_output.pdf"
        doc.save(str(staging), garbage=3, deflate=True)
        dest = Path(output_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(staging), str(dest))

        avg_conf = (
            round((sum(confidences) / len(confidences)) * 100.0, 1)
            if confidences
            else 0.0
        )

        return {
            "output_path": str(dest.resolve()),
            "total_pages": total_pages,
            "pages_ocred": pages_ocred,
            "pages_skipped_existing_text": pages_skipped,
            "total_words_recognized": total_words,
            "average_confidence": avg_conf,
            "sample_text_preview": "\n".join(preview_snippets[:8]),
            "size_bytes": dest.stat().st_size,
        }
    finally:
        doc.close()


_WEB_OCR_PAGE_RE = re.compile(
    r"^\s*(?:===+\s*)?(?:#+\s*)?(?:\[\s*(?:p\.?|page|sayfa)\s*(\d+)\s*\]|(?:page|sayfa)\s+(\d+))\s*(?:===+)?\s*[:\-]?\s*$",
    re.IGNORECASE,
)


def prepare_web_ocr_prompt(
    file_path: str,
    page_range: str = "all",
    language: str = "Turkish",
    password: str | None = None,
) -> dict[str, Any]:
    """Generate an accurate multi-page OCR transcription prompt for Gemini/Claude/ChatGPT web."""
    doc = _open_authenticated(file_path, password)
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        if not indices:
            raise ValueError("No pages selected for OCR.")
        page_nums = [idx + 1 for idx in indices]
        fname = Path(file_path).name
    finally:
        doc.close()

    span = (
        f"all pages ({page_nums[0]}-{page_nums[-1]})"
        if len(page_nums) > 1
        else f"page {page_nums[0]}"
    )
    lang_hint = (
        "Preserve all Turkish characters accurately (ç, ğ, ı, İ, ö, ş, ü, Ç, Ğ, Ö, Ş, Ü)."
        if language.lower() in ("turkish", "auto")
        else f"Preserve all {language} spelling and diacritics accurately."
    )

    prompt = (
        f"I am attaching the scanned PDF file '{fname}'. Transcribe {span} accurately.\n"
        f"- {lang_hint}\n"
        "- Format each page starting with an exact header line: `=== [p. X] ===` (where X is the PDF page number).\n"
        "- Keep paragraphs, headings, and lists clean without inventing words or summarizing.\n"
        "- Return ONLY the transcribed text so I can import it back into my PDF."
    )

    return {
        "prompt": prompt,
        "page_numbers": page_nums,
        "page_count_included": len(page_nums),
        "truncated": False,
    }


def _parse_web_ocr_pages(raw_text: str, total_pages: int) -> dict[int, str]:
    pages: dict[int, list[str]] = {}
    current_page = 1
    saw_header = False

    for line in (raw_text or "").splitlines():
        m = _WEB_OCR_PAGE_RE.match(line)
        if m:
            num_str = m.group(1) or m.group(2)
            p_num = int(num_str)
            if 1 <= p_num <= max(1, total_pages):
                current_page = p_num
                saw_header = True
                pages.setdefault(current_page, [])
                continue
        pages.setdefault(current_page, []).append(line)

    if not saw_header and raw_text.strip():
        return {1: raw_text.strip()}

    return {
        p: "\n".join(lines).strip()
        for p, lines in sorted(pages.items())
        if "\n".join(lines).strip()
    }


def _wrap_text_lines(text: str, max_chars: int = 92) -> list[str]:
    wrapped: list[str] = []
    for para in text.splitlines():
        clean = para.strip()
        if not clean:
            wrapped.append("")
            continue
        words = clean.split()
        cur: list[str] = []
        cur_len = 0
        for w in words:
            add_len = len(w) + (1 if cur else 0)
            if cur and cur_len + add_len > max_chars:
                wrapped.append(" ".join(cur))
                cur = [w]
                cur_len = len(w)
            else:
                cur.append(w)
                cur_len += add_len
        if cur:
            wrapped.append(" ".join(cur))
    return wrapped


def apply_web_ocr_text(
    file_path: str,
    output_path: str,
    transcribed_text: str,
    *,
    output_format: Literal["searchable_pdf", "clean_pdf", "txt", "md"] = "searchable_pdf",
    temp_dir: Path | None = None,
    password: str | None = None,
) -> dict[str, Any]:
    """Build a searchable PDF, clean PDF, TXT, or Markdown file from web AI OCR transcription."""
    text_body = (transcribed_text or "").strip()
    if not text_body:
        raise ValueError("Transcribed text is empty.")

    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)

    src = Path(file_path)
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    doc = _open_authenticated(str(src), password)
    try:
        total_pages = doc.page_count
        parsed_pages = _parse_web_ocr_pages(text_body, total_pages)
        total_words = sum(len(t.split()) for t in parsed_pages.values())

        if output_format in ("txt", "md"):
            if output_format == "md":
                chunks = [f"## [p. {p}]\n\n{t}" for p, t in parsed_pages.items()]
            else:
                chunks = [f"=== Page {p} ===\n{t}" for p, t in parsed_pages.items()]
            dest.write_text("\n\n".join(chunks), encoding="utf-8")
            return {
                "output_path": str(dest.resolve()),
                "output_format": output_format,
                "pages_updated": len(parsed_pages),
                "total_words": total_words,
                "size_bytes": dest.stat().st_size,
            }

        if output_format == "clean_pdf":
            html_sections: list[str] = []
            for idx, (p_num, p_text) in enumerate(parsed_pages.items()):
                body_html = md_lib.markdown(html.escape(p_text))
                break_cls = ' style="page-break-before: always;"' if idx > 0 else ""
                html_sections.append(
                    f'<section{break_cls}><h3>Page {p_num}</h3>{body_html}</section>'
                )
            full_html = (
                "<!doctype html><html><head><meta charset='utf-8'>"
                "<style>body{font-family:'Segoe UI',Arial,sans-serif;font-size:11pt;line-height:1.55;color:#0f172a;} "
                "h3{color:#475569;font-size:10pt;border-bottom:1px solid #e2e8f0;padding-bottom:4px;}</style>"
                f"</head><body>{''.join(html_sections)}</body></html>"
            )
            work_dir = temp_dir or dest.parent
            render_html_to_pdf(
                full_html,
                dest,
                temp_dir=work_dir,
                page_size="A4",
                margin_mm=16.0,
            )
            return {
                "output_path": str(dest.resolve()),
                "output_format": output_format,
                "pages_updated": len(parsed_pages),
                "total_words": total_words,
                "size_bytes": dest.stat().st_size,
            }

        # searchable_pdf: inject accurate UTF-8 invisible searchable text onto scan pages
        font_path = _resolve_unicode_font_path()
        font_name = "dm_web_ocr" if font_path else "helv"

        for p_num, p_text in parsed_pages.items():
            page_idx = p_num - 1
            if not (0 <= page_idx < len(doc)):
                continue
            page = doc[page_idx]
            if page.rotation != 0:
                page.remove_rotation()

            existing = (page.get_text("text") or "").strip()
            if existing:
                rect = page.rect
                pix = page.get_pixmap(dpi=180, colorspace=fitz.csRGB, alpha=False)
                img_bytes = pix.tobytes("png")
                doc.delete_page(page_idx)
                page = doc.new_page(pno=page_idx, width=rect.width, height=rect.height)
                page.insert_image(rect, stream=img_bytes)

            if font_path:
                page.insert_font(fontname=font_name, fontfile=font_path)

            lines = _wrap_text_lines(p_text, max_chars=92)
            usable_h = max(120.0, float(page.rect.height) - 48.0)
            line_step = min(14.0, usable_h / max(1, len(lines)))
            fontsize = max(6.0, min(11.0, line_step * 0.78))
            y = 28.0
            for ln in lines:
                if ln:
                    page.insert_text(
                        (24.0, y),
                        ln,
                        fontname=font_name,
                        fontsize=fontsize,
                        render_mode=3,
                    )
                y += line_step
                if y > float(page.rect.height) - 14.0:
                    break

        staging = (temp_dir / "web_ocr_out.pdf") if temp_dir else (dest.parent / f".tmp_{dest.name}")
        doc.save(str(staging), garbage=3, deflate=True)
        shutil.move(str(staging), str(dest))
        return {
            "output_path": str(dest.resolve()),
            "output_format": output_format,
            "pages_updated": len(parsed_pages),
            "total_words": total_words,
            "size_bytes": dest.stat().st_size,
        }
    finally:
        doc.close()

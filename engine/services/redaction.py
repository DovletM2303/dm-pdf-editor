"""Permanent cryptographic/structural PDF redaction & regex pattern finder."""

from __future__ import annotations

import re
import shutil
from pathlib import Path
from typing import Any

import pymupdf as fitz

from core.jobs import JobContext
from services.edit_page_ops import hex_to_rgb_float

BUILTIN_PATTERNS: dict[str, re.Pattern[str]] = {
    "emails": re.compile(r"[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+"),
    "phones": re.compile(
        r"(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{2}[\s.-]?\d{2}\b"
    ),
    "credit_cards": re.compile(r"\b(?:\d[ -]*?){13,16}\b"),
    "id_numbers": re.compile(r"\b\d{3}-\d{2}-\d{4}\b|\b[1-9]\d{10}\b"),
}


def _dedup_rects(rects: list[fitz.Rect], tol: float = 2.0) -> list[fitz.Rect]:
    unique: list[fitz.Rect] = []
    for r in rects:
        if any(
            abs(r.x0 - u.x0) < tol
            and abs(r.y0 - u.y0) < tol
            and abs(r.x1 - u.x1) < tol
            and abs(r.y1 - u.y1) < tol
            for u in unique
        ):
            continue
        unique.append(r)
    return unique


def _collect_matches_in_doc(
    doc: fitz.Document,
    presets: list[str],
    keywords: list[str],
    custom_regex: str | None = None,
) -> list[dict[str, Any]]:
    compiled_custom: re.Pattern[str] | None = None
    if custom_regex and custom_regex.strip():
        try:
            compiled_custom = re.compile(custom_regex.strip())
        except re.error as exc:
            raise ValueError(f"Invalid custom regex pattern: {exc}") from exc

    matches: list[dict[str, Any]] = []
    match_idx = 0

    for page_idx in range(len(doc)):
        page = doc[page_idx]
        if page.rotation != 0:
            page.remove_rotation()
        pw = max(1.0, float(page.rect.width))
        ph = max(1.0, float(page.rect.height))
        page_text = page.get_text("text") or ""

        search_terms: list[tuple[str, str]] = []
        for kw in keywords:
            cleaned = (kw or "").strip()
            if cleaned:
                search_terms.append(("keyword", cleaned))

        for preset_name in presets:
            pat = BUILTIN_PATTERNS.get(preset_name)
            if not pat:
                continue
            for found in pat.findall(page_text):
                found_str = found.strip()
                if found_str:
                    search_terms.append((preset_name, found_str))

        if compiled_custom:
            for m in compiled_custom.finditer(page_text):
                found_str = m.group(0).strip()
                if found_str:
                    search_terms.append(("custom_regex", found_str))

        seen_rects: list[fitz.Rect] = []
        for category, term in search_terms:
            rects = _dedup_rects(page.search_for(term))
            for r in rects:
                if any(
                    abs(r.x0 - s.x0) < 1.5
                    and abs(r.y0 - s.y0) < 1.5
                    and abs(r.x1 - s.x1) < 1.5
                    and abs(r.y1 - s.y1) < 1.5
                    for s in seen_rects
                ):
                    continue
                seen_rects.append(r)
                match_idx += 1
                matches.append(
                    {
                        "id": f"red-{page_idx + 1}-{match_idx}",
                        "page_number": page_idx + 1,
                        "category": category,
                        "matched_text": term,
                        "rect_norm": [
                            round(float(r.x0) / pw, 5),
                            round(float(r.y0) / ph, 5),
                            round(float(r.x1) / pw, 5),
                            round(float(r.y1) / ph, 5),
                        ],
                    }
                )

    return matches


def find_redaction_matches(
    file_path: str,
    presets: list[str],
    keywords: list[str],
    custom_regex: str | None = None,
    password: str | None = None,
) -> dict[str, Any]:
    """Find bounding boxes of sensitive keywords and regex patterns across a PDF."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    doc = fitz.open(str(path))
    try:
        if doc.needs_pass and (not password or not doc.authenticate(password)):
            raise ValueError("Invalid or missing PDF password.")
        matches = _collect_matches_in_doc(doc, presets, keywords, custom_regex)
        return {
            "total_matches": len(matches),
            "matches": matches,
        }
    finally:
        doc.close()


def redact_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    boxes: list[dict[str, Any]],
    presets: list[str] | None = None,
    keywords: list[str] | None = None,
    custom_regex: str | None = None,
    fill_color_hex: str = "#000000",
    overlay_text: str = "",
    strip_metadata: bool = True,
    password: str | None = None,
) -> dict[str, Any]:
    """Permanently scrub text, vectors, and underlying raster pixels in redaction regions."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    fill_rgb = hex_to_rgb_float(fill_color_hex, default=(0.0, 0.0, 0.0))
    luminance = 0.299 * fill_rgb[0] + 0.587 * fill_rgb[1] + 0.114 * fill_rgb[2]
    txt_rgb = (0.0, 0.0, 0.0) if luminance > 0.55 else (1.0, 1.0, 1.0)

    doc = fitz.open(str(path))
    try:
        if doc.needs_pass and (not password or not doc.authenticate(password)):
            raise ValueError("Invalid or missing PDF password.")

        all_boxes = list(boxes)
        if presets or keywords or (custom_regex and custom_regex.strip()):
            auto_matches = _collect_matches_in_doc(
                doc,
                presets=presets or [],
                keywords=keywords or [],
                custom_regex=custom_regex,
            )
            all_boxes.extend(auto_matches)

        if not all_boxes:
            raise ValueError("Select at least one redaction box or matching term.")

        by_page: dict[int, list[list[float]]] = {}
        for item in all_boxes:
            p_num = int(item["page_number"])
            if 1 <= p_num <= len(doc):
                by_page.setdefault(p_num, []).append(
                    [float(v) for v in item["rect_norm"]]
                )

        if not by_page:
            raise ValueError("No valid redaction regions mapped to PDF pages.")

        total_applied = 0
        affected_pages = sorted(by_page.keys())
        for step, p_num in enumerate(affected_pages):
            ctx.check_cancelled()
            page = doc[p_num - 1]
            if page.rotation != 0:
                page.remove_rotation()
            pw, ph = float(page.rect.width), float(page.rect.height)

            for nx0, ny0, nx1, ny1 in by_page[p_num]:
                rect = fitz.Rect(nx0 * pw, ny0 * ph, nx1 * pw, ny1 * ph)
                page.add_redact_annot(
                    rect,
                    text=overlay_text.strip() or None,
                    fill=fill_rgb,
                    text_color=txt_rgb,
                    fontsize=8.5,
                )
                total_applied += 1

            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_PIXELS,
                graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                text=fitz.PDF_REDACT_TEXT_REMOVE,
            )
            ctx.update_progress(
                15 + int(((step + 1) / len(affected_pages)) * 70),
                f"Permanently scrubbed page {p_num}",
            )

        if strip_metadata:
            doc.set_metadata({})
            try:
                doc.del_xml_metadata()
            except Exception:
                pass

        ctx.update_progress(92, "Purging unreferenced streams and history...")
        staging = ctx.temp_dir / "redacted.pdf"
        doc.save(str(staging), garbage=4, deflate=True, clean=True)

        dest = Path(output_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(staging), str(dest))

        return {
            "output_path": str(dest.resolve()),
            "redactions_applied": total_applied,
            "pages_affected": len(affected_pages),
            "metadata_stripped": strip_metadata,
            "size_bytes": dest.stat().st_size,
        }
    finally:
        doc.close()

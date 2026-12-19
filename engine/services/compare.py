"""Compare PDF service: structured text diff + visual pixel difference overlay."""

from __future__ import annotations

import base64
import difflib
import io
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf as fitz
from PIL import Image

from core.jobs import JobContext


def _open_doc(file_path: str, password: str | None = None) -> fitz.Document:
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")
    doc = fitz.open(str(path))
    if doc.needs_pass:
        if not password or not doc.authenticate(password):
            doc.close()
            raise ValueError(f"Invalid or missing password for '{path.name}'.")
    return doc


def _render_rgb_array(doc: fitz.Document, page_index: int, dpi: int) -> np.ndarray | None:
    if page_index >= len(doc):
        return None
    pix = doc[page_index].get_pixmap(dpi=dpi, colorspace=fitz.csRGB, alpha=False)
    return np.frombuffer(pix.samples, dtype=np.uint8).reshape(
        pix.height, pix.width, 3
    ).copy()


def _pad_pair(
    arr_a: np.ndarray | None, arr_b: np.ndarray | None
) -> tuple[np.ndarray, np.ndarray]:
    if arr_a is None and arr_b is None:
        blank = np.full((100, 100, 3), 255, dtype=np.uint8)
        return blank, blank.copy()
    ha, wa = arr_a.shape[:2] if arr_a is not None else (0, 0)
    hb, wb = arr_b.shape[:2] if arr_b is not None else (0, 0)
    h, w = max(ha, hb, 1), max(wa, wb, 1)

    out_a = np.full((h, w, 3), 255, dtype=np.uint8)
    out_b = np.full((h, w, 3), 255, dtype=np.uint8)
    if arr_a is not None:
        out_a[:ha, :wa, :] = arr_a
    if arr_b is not None:
        out_b[:hb, :wb, :] = arr_b
    return out_a, out_b


def _arr_to_png_data_url(arr: np.ndarray) -> str:
    buf = io.BytesIO()
    Image.fromarray(arr, mode="RGB").save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{b64}"


def compare_pdfs_job(
    ctx: JobContext,
    file_path_a: str,
    file_path_b: str,
    password_a: str | None = None,
    password_b: str | None = None,
) -> dict[str, Any]:
    """Compare two PDFs page-by-page across visual pixels and structured text lines."""
    doc_a = _open_doc(file_path_a, password_a)
    doc_b = _open_doc(file_path_b, password_b)
    try:
        total_a = len(doc_a)
        total_b = len(doc_b)
        max_pages = max(total_a, total_b)
        if max_pages == 0:
            raise ValueError("Both PDFs contain zero pages.")

        pages_report: list[dict[str, Any]] = []
        changed_pages: list[int] = []
        total_added_lines = 0
        total_removed_lines = 0

        for idx in range(max_pages):
            ctx.check_cancelled()
            p_num = idx + 1

            lines_a = (
                (doc_a[idx].get_text("text") or "").replace("\xa0", " ").splitlines()
                if idx < total_a
                else []
            )
            lines_b = (
                (doc_b[idx].get_text("text") or "").replace("\xa0", " ").splitlines()
                if idx < total_b
                else []
            )

            matcher = difflib.SequenceMatcher(None, lines_a, lines_b)
            diff_chunks: list[dict[str, Any]] = []
            added = 0
            removed = 0
            for tag, i1, i2, j1, j2 in matcher.get_opcodes():
                if tag == "equal":
                    diff_chunks.append({"op": "equal", "lines": lines_a[i1:i2]})
                elif tag == "delete":
                    chunk = lines_a[i1:i2]
                    removed += len(chunk)
                    diff_chunks.append({"op": "delete", "lines": chunk})
                elif tag == "insert":
                    chunk = lines_b[j1:j2]
                    added += len(chunk)
                    diff_chunks.append({"op": "insert", "lines": chunk})
                elif tag == "replace":
                    del_chunk = lines_a[i1:i2]
                    ins_chunk = lines_b[j1:j2]
                    removed += len(del_chunk)
                    added += len(ins_chunk)
                    diff_chunks.append({"op": "delete", "lines": del_chunk})
                    diff_chunks.append({"op": "insert", "lines": ins_chunk})

            arr_a = _render_rgb_array(doc_a, idx, dpi=72)
            arr_b = _render_rgb_array(doc_b, idx, dpi=72)
            pad_a, pad_b = _pad_pair(arr_a, arr_b)
            max_diff = np.max(
                np.abs(pad_a.astype(np.int16) - pad_b.astype(np.int16)), axis=2
            )
            diff_pct = round(
                (float(np.count_nonzero(max_diff > 24)) / float(max_diff.size)) * 100.0,
                3,
            )

            if idx >= total_a:
                status = "added_page"
            elif idx >= total_b:
                status = "removed_page"
            elif diff_pct > 0.01 or added > 0 or removed > 0:
                status = "modified"
            else:
                status = "identical"

            if status != "identical":
                changed_pages.append(p_num)

            total_added_lines += added
            total_removed_lines += removed

            pages_report.append(
                {
                    "page_number": p_num,
                    "status": status,
                    "visual_diff_pct": diff_pct,
                    "added_lines": added,
                    "removed_lines": removed,
                    "text_diff": diff_chunks,
                }
            )
            ctx.update_progress(
                10 + int(((idx + 1) / max_pages) * 85),
                f"Compared page {p_num} of {max_pages}",
            )

        return {
            "file_name_a": Path(file_path_a).name,
            "file_name_b": Path(file_path_b).name,
            "total_pages_a": total_a,
            "total_pages_b": total_b,
            "max_pages": max_pages,
            "identical": len(changed_pages) == 0,
            "changed_pages": changed_pages,
            "total_added_lines": total_added_lines,
            "total_removed_lines": total_removed_lines,
            "pages": pages_report,
        }
    finally:
        doc_a.close()
        doc_b.close()


def render_compare_page_overlay(
    file_path_a: str,
    file_path_b: str,
    page_number: int = 1,
    dpi: int = 120,
    password_a: str | None = None,
    password_b: str | None = None,
) -> dict[str, Any]:
    """Render synchronized A/B images plus a color-coded visual pixel diff overlay."""
    doc_a = _open_doc(file_path_a, password_a)
    doc_b = _open_doc(file_path_b, password_b)
    try:
        max_pages = max(len(doc_a), len(doc_b))
        if page_number < 1 or page_number > max_pages:
            raise ValueError(f"Page {page_number} out of bounds (1..{max_pages}).")

        idx = page_number - 1
        arr_a = _render_rgb_array(doc_a, idx, dpi=dpi)
        arr_b = _render_rgb_array(doc_b, idx, dpi=dpi)
        pad_a, pad_b = _pad_pair(arr_a, arr_b)

        lum_a = np.mean(pad_a.astype(np.float32), axis=2)
        lum_b = np.mean(pad_b.astype(np.float32), axis=2)

        # Faded neutral base so colored diff highlights stand out clearly
        base_gray = np.clip(((lum_a + lum_b) * 0.5) * 0.35 + 255.0 * 0.65, 0, 255).astype(
            np.uint8
        )
        overlay = np.stack([base_gray, base_gray, base_gray], axis=-1)

        removed_mask = (lum_b - lum_a) > 28.0  # Darker ink present in A, absent in B
        added_mask = (lum_a - lum_b) > 28.0  # Darker ink present in B, absent in A
        color_shift_mask = (
            np.max(np.abs(pad_a.astype(np.int16) - pad_b.astype(np.int16)), axis=2) > 32
        ) & (~removed_mask) & (~added_mask)

        overlay[removed_mask] = [225, 29, 72]  # Crimson Rose = removed
        overlay[added_mask] = [16, 185, 129]  # Emerald = added
        overlay[color_shift_mask] = [79, 70, 229]  # Indigo = color/style change

        changed_pixels = int(
            np.count_nonzero(removed_mask | added_mask | color_shift_mask)
        )
        diff_pct = round((changed_pixels / float(max(1, lum_a.size))) * 100.0, 3)

        return {
            "page_number": page_number,
            "visual_diff_pct": diff_pct,
            "left_data_url": _arr_to_png_data_url(pad_a),
            "right_data_url": _arr_to_png_data_url(pad_b),
            "overlay_data_url": _arr_to_png_data_url(overlay),
        }
    finally:
        doc_a.close()
        doc_b.close()

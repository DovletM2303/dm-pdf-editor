"""Edit PDF page geometry operations: Rotate PDF, Add Page Numbers, and Crop PDF."""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

import pymupdf as fitz

from core.jobs import JobContext
from services.organize import parse_page_ranges


def hex_to_rgb_float(hex_str: str, default: tuple[float, float, float] = (0.12, 0.16, 0.23)) -> tuple[float, float, float]:
    """Convert '#RRGGBB' hex color string to normalized (r, g, b) floats in 0..1."""
    cleaned = (hex_str or "").strip().lstrip("#")
    if len(cleaned) == 3:
        cleaned = "".join(c * 2 for c in cleaned)
    if len(cleaned) != 6:
        return default
    try:
        r = int(cleaned[0:2], 16) / 255.0
        g = int(cleaned[2:4], 16) / 255.0
        b = int(cleaned[4:6], 16) / 255.0
        return (r, g, b)
    except ValueError:
        return default


def resolve_unicode_font(bold: bool = False) -> str | None:
    """Resolve an installed Windows TrueType font with full Turkish/Unicode coverage."""
    candidates = (
        [
            Path(r"C:\Windows\Fonts\arialbd.ttf"),
            Path(r"C:\Windows\Fonts\segoeuib.ttf"),
            Path(r"C:\Windows\Fonts\calibrib.ttf"),
        ]
        if bold
        else [
            Path(r"C:\Windows\Fonts\arial.ttf"),
            Path(r"C:\Windows\Fonts\segoeui.ttf"),
            Path(r"C:\Windows\Fonts\calibri.ttf"),
        ]
    )
    for path in candidates:
        if path.exists():
            return str(path)
    return None


def to_roman(n: int) -> str:
    """Convert a positive integer into uppercase Roman numerals."""
    if n <= 0:
        return str(n)
    table = [
        (1000, "M"),
        (900, "CM"),
        (500, "D"),
        (400, "CD"),
        (100, "C"),
        (90, "XC"),
        (50, "L"),
        (40, "XL"),
        (10, "X"),
        (9, "IX"),
        (5, "V"),
        (4, "IV"),
        (1, "I"),
    ]
    val = n
    parts: list[str] = []
    for numeral, sym in table:
        while val >= numeral:
            parts.append(sym)
            val -= numeral
    return "".join(parts)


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


def _atomic_save(doc: fitz.Document, staging: Path, output_path: str) -> int:
    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(staging), garbage=3, deflate=True)
    shutil.move(str(staging), str(dest))
    return dest.stat().st_size


def _resolve_scope_indices(
    doc: fitz.Document, scope: str, page_range: str
) -> list[int]:
    total = len(doc)
    if scope == "all":
        return list(range(total))
    if scope == "odd":
        return [i for i in range(total) if (i + 1) % 2 == 1]
    if scope == "even":
        return [i for i in range(total) if (i + 1) % 2 == 0]
    if scope == "portrait":
        return [i for i in range(total) if doc[i].rect.height >= doc[i].rect.width]
    if scope == "landscape":
        return [i for i in range(total) if doc[i].rect.width > doc[i].rect.height]
    if scope == "custom":
        return parse_page_ranges(page_range, total)
    raise ValueError(f"Unsupported page scope: '{scope}'")


def rotate_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    angle_delta: int = 90,
    scope: str = "all",
    page_range: str = "all",
    per_page_deltas: dict[str, int] | None = None,
    password: str | None = None,
) -> dict[str, Any]:
    """Rotate PDF pages by scope or explicit per-page rotation overrides."""
    doc = _open_doc(file_path, password)
    try:
        total_pages = len(doc)
        if total_pages == 0:
            raise ValueError("PDF has zero pages.")

        overrides: dict[int, int] = {}
        if per_page_deltas:
            for k, v in per_page_deltas.items():
                p_idx = int(k) - 1
                if 0 <= p_idx < total_pages and int(v) % 360 != 0:
                    overrides[p_idx] = int(v)

        rotated_pages = 0
        if overrides:
            for p_idx, delta in overrides.items():
                ctx.check_cancelled()
                page = doc[p_idx]
                page.set_rotation((page.rotation + delta) % 360)
                rotated_pages += 1
        elif int(angle_delta) % 360 != 0:
            targets = _resolve_scope_indices(doc, scope, page_range)
            for step, p_idx in enumerate(targets):
                ctx.check_cancelled()
                page = doc[p_idx]
                page.set_rotation((page.rotation + int(angle_delta)) % 360)
                rotated_pages += 1
                ctx.update_progress(
                    15 + int(((step + 1) / max(1, len(targets))) * 75),
                    f"Rotated page {p_idx + 1}",
                )

        size_bytes = _atomic_save(doc, ctx.temp_dir / "rotated.pdf", output_path)
        return {
            "output_path": str(Path(output_path).resolve()),
            "total_pages": total_pages,
            "rotated_pages": rotated_pages,
            "size_bytes": size_bytes,
        }
    finally:
        doc.close()


def add_page_numbers_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    position: str = "bottom-center",
    format_template: str = "page_n_of_total",
    custom_format: str = "",
    start_number: int = 1,
    skip_first_n: int = 0,
    page_range: str = "all",
    font_size: float = 11.0,
    color_hex: str = "#1E293B",
    margin_pt: float = 28.0,
    background_pill: bool = False,
    password: str | None = None,
) -> dict[str, Any]:
    """Stamp customizable page numbers with cover-skip and outside-margin support."""
    doc = _open_doc(file_path, password)
    try:
        total_pages = len(doc)
        if total_pages == 0:
            raise ValueError("PDF has zero pages.")

        raw_indices = parse_page_ranges(page_range, total_pages)
        target_indices = [idx for idx in raw_indices if idx >= max(0, int(skip_first_n))]
        if not target_indices:
            raise ValueError("No pages remain to number after applying skip/range.")

        font_path = resolve_unicode_font(bold=False)
        font_obj = fitz.Font(fontfile=font_path) if font_path else fitz.Font("helv")
        font_name = "dm_pgnum" if font_path else "helv"
        rgb = hex_to_rgb_float(color_hex)

        numbered_span = max(1, total_pages - max(0, int(skip_first_n)))
        end_num = int(start_number) + numbered_span - 1
        numbered_count = 0

        for step, page_idx in enumerate(target_indices):
            ctx.check_cancelled()
            page = doc[page_idx]
            if page.rotation != 0:
                page.remove_rotation()

            seq_offset = page_idx - max(0, int(skip_first_n))
            num = int(start_number) + max(0, seq_offset)

            if format_template == "n":
                label = str(num)
            elif format_template == "n_of_total":
                label = f"{num} / {end_num}"
            elif format_template == "page_n":
                label = f"Page {num}"
            elif format_template == "page_n_of_total":
                label = f"Page {num} of {end_num}"
            elif format_template == "roman_lower":
                label = to_roman(num).lower()
            elif format_template == "roman_upper":
                label = to_roman(num)
            elif format_template == "custom":
                tmpl = custom_format.strip() or "{n}"
                label = tmpl.replace("{n}", str(num)).replace("{total}", str(end_num))
            else:
                raise ValueError(f"Unsupported page number format: '{format_template}'")

            if font_path:
                page.insert_font(fontname=font_name, fontfile=font_path)

            text_w = font_obj.text_length(label, fontsize=font_size)
            rect = page.rect
            pw, ph = float(rect.width), float(rect.height)

            eff_pos = position
            if position == "bottom-outside":
                eff_pos = "bottom-right" if (page_idx + 1) % 2 == 1 else "bottom-left"
            elif position == "top-outside":
                eff_pos = "top-right" if (page_idx + 1) % 2 == 1 else "top-left"

            if eff_pos.endswith("-left"):
                x = rect.x0 + margin_pt
            elif eff_pos.endswith("-right"):
                x = max(rect.x0 + 8.0, rect.x1 - margin_pt - text_w)
            else:
                x = rect.x0 + (pw - text_w) / 2.0

            if eff_pos.startswith("top-"):
                baseline_y = rect.y0 + margin_pt + font_size * 0.8
            else:
                baseline_y = rect.y1 - margin_pt

            if background_pill:
                pill_rect = fitz.Rect(
                    x - 6.0,
                    baseline_y - font_size * 0.95,
                    x + text_w + 6.0,
                    baseline_y + font_size * 0.3,
                )
                page.draw_rect(
                    pill_rect,
                    color=None,
                    fill=(1.0, 1.0, 1.0),
                    fill_opacity=0.85,
                    overlay=True,
                )

            page.insert_text(
                (x, baseline_y),
                label,
                fontname=font_name,
                fontsize=font_size,
                color=rgb,
                overlay=True,
            )
            numbered_count += 1
            ctx.update_progress(
                10 + int(((step + 1) / len(target_indices)) * 82),
                f"Numbered page {page_idx + 1}",
            )

        size_bytes = _atomic_save(doc, ctx.temp_dir / "numbered.pdf", output_path)
        return {
            "output_path": str(Path(output_path).resolve()),
            "numbered_pages": numbered_count,
            "total_pages": total_pages,
            "size_bytes": size_bytes,
        }
    finally:
        doc.close()


def crop_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    margins_pct: dict[str, float],
    scope: str = "all",
    page_range: str = "all",
    password: str | None = None,
) -> dict[str, Any]:
    """Crop PDF page margins by percentage offsets from Top, Right, Bottom, and Left."""
    top = max(0.0, min(0.45, float(margins_pct.get("top", 0.0))))
    right = max(0.0, min(0.45, float(margins_pct.get("right", 0.0))))
    bottom = max(0.0, min(0.45, float(margins_pct.get("bottom", 0.0))))
    left = max(0.0, min(0.45, float(margins_pct.get("left", 0.0))))

    if left + right >= 0.9 or top + bottom >= 0.9:
        raise ValueError("Crop margins leave too little visible page area.")

    doc = _open_doc(file_path, password)
    try:
        total_pages = len(doc)
        targets = _resolve_scope_indices(doc, scope, page_range)
        if not targets:
            raise ValueError("No pages selected for cropping.")

        cropped_count = 0
        for step, page_idx in enumerate(targets):
            ctx.check_cancelled()
            page = doc[page_idx]
            if page.rotation != 0:
                page.remove_rotation()

            cur = page.cropbox
            new_rect = fitz.Rect(
                cur.x0 + cur.width * left,
                cur.y0 + cur.height * top,
                cur.x1 - cur.width * right,
                cur.y1 - cur.height * bottom,
            )
            page.set_cropbox(new_rect)
            cropped_count += 1
            ctx.update_progress(
                10 + int(((step + 1) / len(targets)) * 82),
                f"Cropped page {page_idx + 1}",
            )

        size_bytes = _atomic_save(doc, ctx.temp_dir / "cropped.pdf", output_path)
        return {
            "output_path": str(Path(output_path).resolve()),
            "cropped_pages": cropped_count,
            "total_pages": total_pages,
            "size_bytes": size_bytes,
        }
    finally:
        doc.close()

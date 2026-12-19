"""WYSIWYG Edit PDF canvas & interactive AcroForm backend service."""

from __future__ import annotations

import math
import shutil
from pathlib import Path
from typing import Any

import pymupdf as fitz

from core.jobs import JobContext
from services.edit_page_ops import hex_to_rgb_float, resolve_unicode_font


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


def _srgb_int_to_hex(color_int: int) -> str:
    r = (color_int >> 16) & 0xFF
    g = (color_int >> 8) & 0xFF
    b = color_int & 0xFF
    return f"#{r:02x}{g:02x}{b:02x}"


def extract_page_text_blocks(
    file_path: str, page_number: int, password: str | None = None
) -> dict[str, Any]:
    """Extract editable text lines with normalized bounding boxes for WYSIWYG editing."""
    doc = _open_doc(file_path, password)
    try:
        if page_number < 1 or page_number > len(doc):
            raise ValueError(f"Page {page_number} out of bounds (1..{len(doc)}).")

        page = doc[page_number - 1]
        if page.rotation != 0:
            # Measure coordinates in upright visual space
            page.remove_rotation()

        rect = page.rect
        pw = max(1.0, float(rect.width))
        ph = max(1.0, float(rect.height))
        blocks_out: list[dict[str, Any]] = []

        text_dict = page.get_text("dict")
        line_counter = 0
        for block in text_dict.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                spans = line.get("spans", [])
                line_text = "".join(str(s.get("text", "")) for s in spans).strip()
                if not line_text:
                    continue
                bbox = line.get("bbox")
                if not bbox or len(bbox) != 4:
                    continue
                x0, y0, x1, y1 = [float(v) for v in bbox]
                first_span = spans[0]
                font_size = round(float(first_span.get("size", 11.0)), 1)
                color_hex = _srgb_int_to_hex(int(first_span.get("color", 0)))
                flags = int(first_span.get("flags", 0))
                font_name = str(first_span.get("font", "")).lower()
                is_bold = bool(flags & 16) or ("bold" in font_name)

                line_counter += 1
                blocks_out.append(
                    {
                        "id": f"p{page_number}-ln-{line_counter}",
                        "text": line_text,
                        "bbox_norm": [
                            round(x0 / pw, 5),
                            round(y0 / ph, 5),
                            round(x1 / pw, 5),
                            round(y1 / ph, 5),
                        ],
                        "font_size": font_size,
                        "color_hex": color_hex,
                        "is_bold": is_bold,
                    }
                )

        return {
            "page_number": page_number,
            "width_pt": pw,
            "height_pt": ph,
            "blocks": blocks_out,
        }
    finally:
        doc.close()


def edit_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    text_replacements: list[dict[str, Any]],
    elements: list[dict[str, Any]],
    password: str | None = None,
) -> dict[str, Any]:
    """Apply WYSIWYG text replacements, new text, images, shapes, highlights, and ink strokes."""
    doc = _open_doc(file_path, password)
    try:
        total_pages = len(doc)
        repl_by_page: dict[int, list[dict[str, Any]]] = {}
        elem_by_page: dict[int, list[dict[str, Any]]] = {}

        for rep in text_replacements:
            p_num = int(rep["page_number"])
            if 1 <= p_num <= total_pages:
                repl_by_page.setdefault(p_num, []).append(rep)

        for el in elements:
            p_num = int(el["page_number"])
            if 1 <= p_num <= total_pages:
                elem_by_page.setdefault(p_num, []).append(el)

        affected_pages = sorted(set(repl_by_page.keys()) | set(elem_by_page.keys()))
        if not affected_pages:
            raise ValueError("No edits or annotations were provided.")

        regular_font = resolve_unicode_font(bold=False)
        bold_font = resolve_unicode_font(bold=True) or regular_font

        for step, p_num in enumerate(affected_pages):
            ctx.check_cancelled()
            page = doc[p_num - 1]
            if page.rotation != 0:
                page.remove_rotation()

            pw, ph = float(page.rect.width), float(page.rect.height)
            reps = repl_by_page.get(p_num, [])

            # 1. Remove old text spans cleanly without painting white rectangles
            if reps:
                for rep in reps:
                    nx0, ny0, nx1, ny1 = [float(v) for v in rep["bbox_norm"]]
                    orig_rect = fitz.Rect(nx0 * pw, ny0 * ph, nx1 * pw, ny1 * ph)
                    page.add_redact_annot(orig_rect, fill=False)
                page.apply_redactions(
                    images=fitz.PDF_REDACT_IMAGE_NONE,
                    graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                    text=fitz.PDF_REDACT_TEXT_REMOVE,
                )

                for rep in reps:
                    new_text = str(rep.get("new_text", ""))
                    if not new_text.strip():
                        continue
                    nx0, ny0, _nx1, _ny1 = [float(v) for v in rep["bbox_norm"]]
                    fsize = float(rep.get("font_size", 11.0))
                    is_bold = bool(rep.get("is_bold", False))
                    rgb = hex_to_rgb_float(str(rep.get("color_hex", "#0F172A")))
                    f_path = bold_font if is_bold else regular_font
                    f_name = "dm_edit_b" if is_bold else "dm_edit_r"
                    if f_path:
                        page.insert_font(fontname=f_name, fontfile=f_path)
                    else:
                        f_name = "helv"

                    baseline_y = ny0 * ph + fsize * 0.88
                    page.insert_text(
                        (nx0 * pw, baseline_y),
                        new_text,
                        fontname=f_name,
                        fontsize=fsize,
                        color=rgb,
                        overlay=True,
                    )

            # 2. Render added canvas elements
            for el in elem_by_page.get(p_num, []):
                kind = str(el.get("kind", ""))
                opacity = max(0.05, min(1.0, float(el.get("opacity", 1.0))))

                if kind == "text":
                    txt = str(el.get("text", "")).strip()
                    if not txt:
                        continue
                    nx0, ny0, _nx1, _ny1 = [float(v) for v in el["rect_norm"]]
                    fsize = float(el.get("font_size", 14.0))
                    is_bold = bool(el.get("is_bold", False))
                    rgb = hex_to_rgb_float(str(el.get("color_hex", "#0F172A")))
                    f_path = bold_font if is_bold else regular_font
                    f_name = "dm_edit_b" if is_bold else "dm_edit_r"
                    if f_path:
                        page.insert_font(fontname=f_name, fontfile=f_path)
                    else:
                        f_name = "helv"

                    for line_idx, line_str in enumerate(txt.splitlines()):
                        page.insert_text(
                            (nx0 * pw, ny0 * ph + fsize * (0.9 + line_idx * 1.28)),
                            line_str,
                            fontname=f_name,
                            fontsize=fsize,
                            color=rgb,
                            fill_opacity=opacity,
                            overlay=True,
                        )

                elif kind == "image":
                    img_path = str(el.get("image_path", ""))
                    if not img_path or not Path(img_path).exists():
                        raise FileNotFoundError(f"Inserted image not found: {img_path}")
                    nx0, ny0, nx1, ny1 = [float(v) for v in el["rect_norm"]]
                    target_rect = fitz.Rect(nx0 * pw, ny0 * ph, nx1 * pw, ny1 * ph)
                    page.insert_image(target_rect, filename=img_path, overlay=True)

                elif kind == "highlight":
                    nx0, ny0, nx1, ny1 = [float(v) for v in el["rect_norm"]]
                    target_rect = fitz.Rect(nx0 * pw, ny0 * ph, nx1 * pw, ny1 * ph)
                    fill_rgb = hex_to_rgb_float(
                        str(el.get("fill_color", "#FDE047")), default=(0.99, 0.88, 0.28)
                    )
                    hl_opacity = max(0.1, min(0.75, float(el.get("opacity", 0.35))))
                    shape = page.new_shape()
                    shape.draw_rect(target_rect)
                    shape.finish(
                        color=None,
                        fill=fill_rgb,
                        width=0,
                        fill_opacity=hl_opacity,
                    )
                    shape.commit(overlay=True)

                elif kind in ("rect", "ellipse"):
                    nx0, ny0, nx1, ny1 = [float(v) for v in el["rect_norm"]]
                    target_rect = fitz.Rect(nx0 * pw, ny0 * ph, nx1 * pw, ny1 * ph)
                    stroke_rgb = hex_to_rgb_float(
                        str(el.get("stroke_color", "#4F46E5")), default=(0.31, 0.27, 0.90)
                    )
                    fill_hex = str(el.get("fill_color") or "").strip()
                    fill_rgb = hex_to_rgb_float(fill_hex) if fill_hex else None
                    stroke_w = max(0.5, float(el.get("stroke_width", 2.0)))

                    shape = page.new_shape()
                    if kind == "rect":
                        shape.draw_rect(target_rect)
                    else:
                        shape.draw_oval(target_rect)
                    shape.finish(
                        color=stroke_rgb,
                        fill=fill_rgb,
                        width=stroke_w,
                        stroke_opacity=opacity,
                        fill_opacity=opacity * 0.35 if fill_rgb else 1.0,
                    )
                    shape.commit(overlay=True)

                elif kind in ("line", "arrow"):
                    pts_norm = el.get("points_norm") or []
                    if len(pts_norm) < 2:
                        continue
                    p1 = fitz.Point(pts_norm[0][0] * pw, pts_norm[0][1] * ph)
                    p2 = fitz.Point(pts_norm[1][0] * pw, pts_norm[1][1] * ph)
                    stroke_rgb = hex_to_rgb_float(
                        str(el.get("stroke_color", "#4F46E5")), default=(0.31, 0.27, 0.90)
                    )
                    stroke_w = max(1.0, float(el.get("stroke_width", 2.5)))

                    shape = page.new_shape()
                    shape.draw_line(p1, p2)
                    if kind == "arrow":
                        angle = math.atan2(p2.y - p1.y, p2.x - p1.x)
                        head_len = max(8.0, stroke_w * 4.2)
                        left_pt = fitz.Point(
                            p2.x - head_len * math.cos(angle - math.pi / 6.5),
                            p2.y - head_len * math.sin(angle - math.pi / 6.5),
                        )
                        right_pt = fitz.Point(
                            p2.x - head_len * math.cos(angle + math.pi / 6.5),
                            p2.y - head_len * math.sin(angle + math.pi / 6.5),
                        )
                        shape.draw_polyline([left_pt, p2, right_pt])
                    shape.finish(
                        color=stroke_rgb,
                        width=stroke_w,
                        stroke_opacity=opacity,
                    )
                    shape.commit(overlay=True)

                elif kind == "ink":
                    pts_norm = el.get("points_norm") or []
                    if len(pts_norm) < 2:
                        continue
                    pts = [fitz.Point(pt[0] * pw, pt[1] * ph) for pt in pts_norm]
                    stroke_rgb = hex_to_rgb_float(
                        str(el.get("stroke_color", "#4F46E5")), default=(0.31, 0.27, 0.90)
                    )
                    stroke_w = max(1.0, float(el.get("stroke_width", 2.5)))
                    shape = page.new_shape()
                    shape.draw_polyline(pts)
                    shape.finish(
                        color=stroke_rgb,
                        width=stroke_w,
                        stroke_opacity=opacity,
                        closePath=False,
                    )
                    shape.commit(overlay=True)

            ctx.update_progress(
                10 + int(((step + 1) / len(affected_pages)) * 82),
                f"Applied edits to page {p_num}",
            )

        staging = ctx.temp_dir / "edited.pdf"
        doc.save(str(staging), garbage=3, deflate=True)
        dest = Path(output_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(staging), str(dest))

        return {
            "output_path": str(dest.resolve()),
            "replacements_applied": len(text_replacements),
            "elements_added": len(elements),
            "size_bytes": dest.stat().st_size,
        }
    finally:
        doc.close()


def _widget_type_label(field_type: int) -> str:
    if field_type == fitz.PDF_WIDGET_TYPE_TEXT:
        return "text"
    if field_type == fitz.PDF_WIDGET_TYPE_CHECKBOX:
        return "checkbox"
    if field_type == fitz.PDF_WIDGET_TYPE_RADIOBUTTON:
        return "radio"
    if field_type == fitz.PDF_WIDGET_TYPE_COMBOBOX:
        return "combobox"
    if field_type == fitz.PDF_WIDGET_TYPE_LISTBOX:
        return "listbox"
    return "other"


def inspect_form_fields(
    file_path: str, password: str | None = None
) -> dict[str, Any]:
    """Return all interactive AcroForm fields with normalized coordinates."""
    doc = _open_doc(file_path, password)
    try:
        fields: list[dict[str, Any]] = []
        for idx in range(len(doc)):
            page = doc[idx]
            pw = max(1.0, float(page.rect.width))
            ph = max(1.0, float(page.rect.height))

            for w in page.widgets() or []:
                f_type = _widget_type_label(int(w.field_type))
                r = w.rect
                val: Any = w.field_value
                if f_type == "checkbox":
                    val = bool(val) if not isinstance(val, str) else val.lower() not in ("", "off", "false", "0")
                elif val is None:
                    val = ""
                else:
                    val = str(val)

                choices = []
                for ch in (w.choice_values or []):
                    choices.append(str(ch[0] if isinstance(ch, (list, tuple)) else ch))

                fields.append(
                    {
                        "field_name": str(w.field_name or f"field_{len(fields) + 1}"),
                        "field_label": str(w.field_label or w.field_name or ""),
                        "field_type": f_type,
                        "field_value": val,
                        "choices": choices,
                        "page_number": idx + 1,
                        "rect_norm": [
                            round(float(r.x0) / pw, 5),
                            round(float(r.y0) / ph, 5),
                            round(float(r.x1) / pw, 5),
                            round(float(r.y1) / ph, 5),
                        ],
                        "read_only": bool(w.field_flags & fitz.PDF_FIELD_IS_READ_ONLY),
                    }
                )

        return {
            "file_path": str(Path(file_path).resolve()),
            "page_count": len(doc),
            "fields": fields,
        }
    finally:
        doc.close()


def apply_form_changes_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    field_updates: dict[str, Any],
    new_fields: list[dict[str, Any]],
    flatten: bool = False,
    password: str | None = None,
) -> dict[str, Any]:
    """Update existing AcroForm fields, create new fields, and optionally flatten forms."""
    doc = _open_doc(file_path, password)
    try:
        total_pages = len(doc)
        updated_count = 0

        ctx.update_progress(20, "Updating existing form field values...")
        if field_updates:
            for page in doc:
                ctx.check_cancelled()
                for w in page.widgets() or []:
                    fname = str(w.field_name or "")
                    if fname in field_updates:
                        new_val = field_updates[fname]
                        if w.field_type == fitz.PDF_WIDGET_TYPE_CHECKBOX:
                            w.field_value = bool(new_val)
                        else:
                            w.field_value = str(new_val)
                        w.update()
                        updated_count += 1

        ctx.update_progress(55, "Adding new interactive form fields...")
        created_count = 0
        for item in new_fields:
            ctx.check_cancelled()
            p_num = int(item["page_number"])
            if p_num < 1 or p_num > total_pages:
                continue
            page = doc[p_num - 1]
            pw, ph = float(page.rect.width), float(page.rect.height)
            nx0, ny0, nx1, ny1 = [float(v) for v in item["rect_norm"]]
            rect = fitz.Rect(nx0 * pw, ny0 * ph, nx1 * pw, ny1 * ph)

            widget = fitz.Widget()
            widget.field_name = str(item["field_name"])
            widget.rect = rect
            widget.border_color = (0.31, 0.27, 0.90)
            widget.border_width = 1.0
            widget.fill_color = (0.97, 0.98, 1.0)
            widget.text_fontsize = 11.0

            ftype = str(item.get("field_type", "text"))
            if ftype == "checkbox":
                widget.field_type = fitz.PDF_WIDGET_TYPE_CHECKBOX
                widget.field_value = bool(item.get("default_value", False))
            elif ftype == "combobox":
                widget.field_type = fitz.PDF_WIDGET_TYPE_COMBOBOX
                choices = [str(c) for c in (item.get("choices") or ["Option 1", "Option 2"])]
                widget.choice_values = choices
                default_val = str(item.get("default_value") or (choices[0] if choices else ""))
                widget.field_value = default_val
            else:
                widget.field_type = fitz.PDF_WIDGET_TYPE_TEXT
                widget.field_value = str(item.get("default_value", ""))

            page.add_widget(widget)
            created_count += 1

        if flatten:
            ctx.update_progress(80, "Flattening form fields into static page content...")
            doc.bake(annots=False, widgets=True)

        staging = ctx.temp_dir / "forms_saved.pdf"
        doc.save(str(staging), garbage=3, deflate=True)
        dest = Path(output_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(staging), str(dest))

        return {
            "output_path": str(dest.resolve()),
            "updated_fields": updated_count,
            "created_fields": created_count,
            "flattened": flatten,
            "size_bytes": dest.stat().st_size,
        }
    finally:
        doc.close()

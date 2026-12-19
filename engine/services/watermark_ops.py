"""Watermark Add & Multi-Strategy Watermark Removal service."""

from __future__ import annotations

import base64
import io
import shutil
from pathlib import Path
from typing import Any

import pikepdf
import pymupdf as fitz
from PIL import Image

from core.jobs import JobContext
from services.edit_page_ops import hex_to_rgb_float, resolve_unicode_font
from services.organize import parse_page_ranges


def render_page_preview(
    file_path: str, page_number: int = 1, dpi: int = 110, password: str | None = None
) -> dict[str, Any]:
    """Render a single PDF page to PNG base64 data URL for live before/after inspection."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")
    doc = fitz.open(str(path))
    try:
        if doc.needs_pass and (not password or not doc.authenticate(password)):
            raise ValueError("Invalid or missing PDF password.")
        if page_number < 1 or page_number > len(doc):
            raise ValueError(f"Page {page_number} out of bounds (1..{len(doc)}).")
        pix = doc[page_number - 1].get_pixmap(dpi=dpi, alpha=False)
        b64 = base64.b64encode(pix.tobytes("png")).decode("ascii")
        return {
            "page_number": page_number,
            "page_count": len(doc),
            "data_url": f"data:image/png;base64,{b64}",
        }
    finally:
        doc.close()


def _anchor_points(
    pw: float, ph: float, position: str, margin: float = 48.0
) -> list[tuple[float, float]]:
    if position == "tiled":
        xs = [pw * 0.22, pw * 0.5, pw * 0.78]
        ys = [ph * 0.2, ph * 0.4, ph * 0.6, ph * 0.8]
        return [(x, y) for y in ys for x in xs]

    col = (
        margin + 60.0
        if position.endswith("-left")
        else (pw - margin - 60.0 if position.endswith("-right") else pw / 2.0)
    )
    row = (
        margin + 40.0
        if position.startswith("top-")
        else (ph - margin - 40.0 if position.startswith("bottom-") else ph / 2.0)
    )
    return [(col, row)]


def add_watermark_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    watermark_type: str = "text",
    text: str = "CONFIDENTIAL",
    image_path: str | None = None,
    font_size: float = 48.0,
    color_hex: str = "#DC2626",
    opacity: float = 0.25,
    rotation: float = 45.0,
    position: str = "center",
    scale: float = 0.35,
    layer: str = "over",
    add_as_ocg: bool = True,
    page_range: str = "all",
    password: str | None = None,
) -> dict[str, Any]:
    """Stamp vector text or transparent image watermarks across selected PDF pages."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    opacity_clamped = max(0.05, min(1.0, float(opacity)))
    overlay = layer != "under"

    prepared_png: bytes | None = None
    img_aspect = 1.0
    if watermark_type == "image":
        if not image_path or not Path(image_path).exists():
            raise FileNotFoundError("Select a valid watermark image file.")
        with Image.open(image_path) as raw:
            rgba = raw.convert("RGBA")
            r_ch, g_ch, b_ch, a_ch = rgba.split()
            a_scaled = a_ch.point(lambda px: int(px * opacity_clamped))
            rgba = Image.merge("RGBA", (r_ch, g_ch, b_ch, a_scaled))
            if abs(rotation) > 0.1:
                rgba = rgba.rotate(
                    rotation,
                    resample=Image.Resampling.BICUBIC,
                    expand=True,
                    fillcolor=(255, 255, 255, 0),
                )
            img_aspect = float(rgba.width) / float(max(1, rgba.height))
            buf = io.BytesIO()
            rgba.save(buf, format="PNG")
            prepared_png = buf.getvalue()
    elif watermark_type == "text":
        if not (text or "").strip():
            raise ValueError("Watermark text cannot be empty.")
    else:
        raise ValueError(f"Unsupported watermark_type: '{watermark_type}'")

    doc = fitz.open(str(path))
    try:
        if doc.needs_pass and (not password or not doc.authenticate(password)):
            raise ValueError(f"Invalid or missing password for '{path.name}'.")

        targets = parse_page_ranges(page_range, len(doc))
        if not targets:
            raise ValueError("No pages selected for watermarking.")

        ocg_xref = doc.add_ocg("DM_WATERMARK", on=True) if add_as_ocg else 0
        font_path = resolve_unicode_font(bold=True)
        font_obj = fitz.Font(fontfile=font_path) if font_path else fitz.Font("helv")
        font_name = "dm_wm" if font_path else "helv"
        rgb = hex_to_rgb_float(color_hex, default=(0.86, 0.15, 0.15))

        for step, page_idx in enumerate(targets):
            ctx.check_cancelled()
            page = doc[page_idx]
            if page.rotation != 0:
                page.remove_rotation()

            pw, ph = float(page.rect.width), float(page.rect.height)
            anchors = _anchor_points(pw, ph, position)

            if watermark_type == "text":
                if font_path:
                    page.insert_font(fontname=font_name, fontfile=font_path)
                eff_size = font_size * (0.55 if position == "tiled" else 1.0)
                text_w = font_obj.text_length(text, fontsize=eff_size)
                mat = fitz.Matrix(rotation) if abs(rotation) > 0.1 else None

                for cx, cy in anchors:
                    insert_pt = fitz.Point(cx - text_w / 2.0, cy + eff_size * 0.3)
                    pivot = fitz.Point(cx, cy)
                    page.insert_text(
                        insert_pt,
                        text,
                        fontname=font_name,
                        fontsize=eff_size,
                        color=rgb,
                        fill_opacity=opacity_clamped,
                        stroke_opacity=opacity_clamped,
                        overlay=overlay,
                        oc=ocg_xref,
                        morph=(pivot, mat) if mat else None,
                    )
            else:
                assert prepared_png is not None
                eff_scale = max(0.08, min(0.9, float(scale))) * (
                    0.45 if position == "tiled" else 1.0
                )
                target_w = pw * eff_scale
                target_h = target_w / max(0.1, img_aspect)
                for cx, cy in anchors:
                    rect = fitz.Rect(
                        cx - target_w / 2.0,
                        cy - target_h / 2.0,
                        cx + target_w / 2.0,
                        cy + target_h / 2.0,
                    )
                    page.insert_image(
                        rect,
                        stream=prepared_png,
                        overlay=overlay,
                        oc=ocg_xref,
                    )

            ctx.update_progress(
                10 + int(((step + 1) / len(targets)) * 82),
                f"Watermarked page {page_idx + 1}",
            )

        staging = ctx.temp_dir / "watermarked.pdf"
        doc.save(str(staging), garbage=3, deflate=True)
        dest = Path(output_path)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(staging), str(dest))

        return {
            "output_path": str(dest.resolve()),
            "watermarked_pages": len(targets),
            "watermark_type": watermark_type,
            "ocg_added": add_as_ocg,
            "size_bytes": dest.stat().st_size,
        }
    finally:
        doc.close()


def inspect_watermark_candidates(
    file_path: str, password: str | None = None
) -> dict[str, Any]:
    """Analyze a PDF for removable watermark annotations, OCG layers, repeated XObjects, and text spans."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    doc = fitz.open(str(path))
    try:
        if doc.needs_pass and (not password or not doc.authenticate(password)):
            raise ValueError("Invalid or missing PDF password.")

        total_pages = len(doc)
        annot_groups: dict[str, dict[str, Any]] = {}
        xobject_pages: dict[int, dict[str, Any]] = {}
        span_occurrences: dict[str, dict[str, Any]] = {}
        total_chars = 0
        total_images = 0

        for idx in range(total_pages):
            page = doc[idx]
            p_num = idx + 1
            total_images += len(page.get_images(full=False))
            text = (page.get_text("text") or "").strip()
            total_chars += len(text)

            for annot in page.annots() or []:
                subtype = (annot.type[1] if annot.type else "") or ""
                if subtype in ("Watermark", "Stamp"):
                    content = (annot.info.get("content") or "").strip()
                    key = f"{subtype}:{content}"
                    entry = annot_groups.setdefault(
                        key,
                        {
                            "id": f"annot-{key}",
                            "kind": "annotation",
                            "subtype": subtype,
                            "label": f"{subtype} annotation"
                            + (f" ('{content}')" if content else ""),
                            "count": 0,
                            "pages": [],
                        },
                    )
                    entry["count"] += 1
                    if p_num not in entry["pages"]:
                        entry["pages"].append(p_num)

            for xo in page.get_xobjects():
                xref = int(xo[0])
                name = str(xo[1] or f"XObj_{xref}")
                info = xobject_pages.setdefault(
                    xref,
                    {
                        "id": f"xobj-{xref}",
                        "kind": "xobject",
                        "xref": xref,
                        "name": name,
                        "pages": set(),
                    },
                )
                info["pages"].add(p_num)

            for img in page.get_images(full=False):
                xref = int(img[0])
                name = str(img[7] or f"Img_{xref}")
                info = xobject_pages.setdefault(
                    xref,
                    {
                        "id": f"xobj-{xref}",
                        "kind": "xobject",
                        "xref": xref,
                        "name": name,
                        "pages": set(),
                    },
                )
                info["pages"].add(p_num)

            try:
                tdict = page.get_text("dict")
                for block in tdict.get("blocks", []):
                    if block.get("type") != 0:
                        continue
                    for line in block.get("lines", []):
                        spans = line.get("spans", [])
                        line_txt = "".join(s.get("text", "") for s in spans).strip()
                        if not line_txt or len(line_txt) < 3 or len(line_txt) > 55:
                            continue
                        if line_txt.isdigit():
                            continue
                        max_sz = max(float(s.get("size", 10.0)) for s in spans)
                        entry = span_occurrences.setdefault(
                            line_txt,
                            {
                                "text": line_txt,
                                "font_size": round(max_sz, 1),
                                "pages": set(),
                            },
                        )
                        entry["font_size"] = max(entry["font_size"], round(max_sz, 1))
                        entry["pages"].add(p_num)
            except Exception:
                pass

        ocgs = doc.get_ocgs() or {}
        ocg_layers = []
        for xref, info in ocgs.items():
            name = str(info.get("name", f"Layer_{xref}"))
            lowered = name.lower()
            auto_sel = any(
                kw in lowered for kw in ("watermark", "confidential", "draft", "stamp")
            )
            ocg_layers.append(
                {
                    "id": f"ocg-{xref}",
                    "kind": "ocg_layer",
                    "xref": int(xref),
                    "name": name,
                    "auto_selected": auto_sel,
                }
            )

        repeated_xobjects = []
        for xo in xobject_pages.values():
            pages_sorted = sorted(xo["pages"])
            is_wm_name = "wm" in xo["name"].lower() or "water" in xo["name"].lower()
            if (total_pages >= 2 and len(pages_sorted) >= 2) or is_wm_name:
                repeated_xobjects.append(
                    {
                        "id": xo["id"],
                        "kind": "xobject",
                        "xref": xo["xref"],
                        "name": xo["name"],
                        "pages": pages_sorted,
                    }
                )

        text_patterns = []
        for item in span_occurrences.values():
            pages_sorted = sorted(item["pages"])
            upper = item["text"].upper()
            is_kw = any(
                kw in upper
                for kw in ("CONFIDENTIAL", "WATERMARK", "DRAFT", "DO NOT COPY", "SAMPLE")
            )
            is_large = item["font_size"] >= 22.0
            is_repeated_multi = total_pages >= 2 and len(pages_sorted) >= max(2, total_pages // 2)
            if is_kw or is_large or is_repeated_multi:
                text_patterns.append(
                    {
                        "id": f"txt-{abs(hash(item['text']))}",
                        "kind": "text_pattern",
                        "text": item["text"],
                        "font_size": item["font_size"],
                        "pages": pages_sorted,
                        "auto_selected": is_kw or is_large,
                    }
                )

        is_raster_only_scan = (
            total_images > 0
            and total_chars == 0
            and len(ocg_layers) == 0
            and len(annot_groups) == 0
        )

        return {
            "file_name": path.name,
            "page_count": total_pages,
            "annotations": list(annot_groups.values()),
            "ocg_layers": ocg_layers,
            "xobjects": repeated_xobjects,
            "text_patterns": text_patterns,
            "is_raster_only_scan": is_raster_only_scan,
        }
    finally:
        doc.close()


def _filter_pikepdf_streams(
    pdf_path: Path,
    out_path: Path,
    ocg_xrefs: set[int],
    xobj_xrefs: set[int],
) -> tuple[int, int]:
    """Filter OCG marked-content blocks and XObject Do operators via pikepdf."""
    ocg_removed = 0
    xobj_removed = 0

    with pikepdf.open(str(pdf_path)) as pk:
        for page in pk.pages:
            resources = page.get("/Resources")
            prop_xrefs: dict[str, int] = {}
            xo_map: dict[str, int] = {}

            if isinstance(resources, pikepdf.Dictionary):
                props = resources.get("/Properties")
                if isinstance(props, pikepdf.Dictionary):
                    for key, val in props.items():
                        if hasattr(val, "objgen") and val.objgen[0] > 0:
                            prop_xrefs[str(key)] = int(val.objgen[0])

                xobjs = resources.get("/XObject")
                if isinstance(xobjs, pikepdf.Dictionary):
                    for key, val in xobjs.items():
                        if hasattr(val, "objgen") and val.objgen[0] > 0:
                            xo_map[str(key)] = int(val.objgen[0])

            instructions = pikepdf.parse_content_stream(page)
            kept: list[Any] = []
            mc_stack: list[bool] = []  # True == currently skipping OC block
            page_modified = False

            for operands, operator in instructions:
                op_name = str(operator)
                if op_name == "BDC":
                    should_skip = False
                    if (
                        len(operands) >= 2
                        and str(operands[0]) == "/OC"
                        and prop_xrefs.get(str(operands[1])) in ocg_xrefs
                    ):
                        should_skip = True
                        ocg_removed += 1
                        page_modified = True
                    mc_stack.append(should_skip)
                    if should_skip or any(mc_stack[:-1]):
                        continue
                    kept.append((operands, operator))
                    continue

                if op_name == "BMC":
                    mc_stack.append(False)
                    if any(mc_stack):
                        continue
                    kept.append((operands, operator))
                    continue

                if op_name == "EMC":
                    was_skipping = any(mc_stack)
                    if mc_stack:
                        mc_stack.pop()
                    if was_skipping:
                        continue
                    kept.append((operands, operator))
                    continue

                if any(mc_stack):
                    continue

                if op_name == "Do" and len(operands) >= 1:
                    target_xref = xo_map.get(str(operands[0]))
                    if target_xref in xobj_xrefs:
                        xobj_removed += 1
                        page_modified = True
                        continue

                kept.append((operands, operator))

            if page_modified:
                page.Contents = pk.make_stream(pikepdf.unparse_content_stream(kept))
                if isinstance(resources, pikepdf.Dictionary) and xobj_xrefs:
                    xobjs = resources.get("/XObject")
                    if isinstance(xobjs, pikepdf.Dictionary):
                        for k in list(xobjs.keys()):
                            v = xobjs[k]
                            if hasattr(v, "objgen") and int(v.objgen[0]) in xobj_xrefs:
                                del xobjs[k]

        # Clean OCG entries from /OCProperties if all references were removed
        if ocg_xrefs and "/OCProperties" in pk.Root:
            oc_props = pk.Root["/OCProperties"]
            if isinstance(oc_props, pikepdf.Dictionary):
                if "/OCGs" in oc_props and isinstance(oc_props["/OCGs"], pikepdf.Array):
                    oc_props["/OCGs"] = pikepdf.Array(
                        [
                            obj
                            for obj in oc_props["/OCGs"]
                            if not (
                                hasattr(obj, "objgen") and int(obj.objgen[0]) in ocg_xrefs
                            )
                        ]
                    )
                if "/D" in oc_props and isinstance(oc_props["/D"], pikepdf.Dictionary):
                    for key in ("/ON", "/OFF", "/Order"):
                        if key in oc_props["/D"] and isinstance(
                            oc_props["/D"][key], pikepdf.Array
                        ):
                            oc_props["/D"][key] = pikepdf.Array(
                                [
                                    obj
                                    for obj in oc_props["/D"][key]
                                    if not (
                                        hasattr(obj, "objgen")
                                        and int(obj.objgen[0]) in ocg_xrefs
                                    )
                                ]
                            )

        pk.remove_unreferenced_resources()
        pk.save(str(out_path))

    return ocg_removed, xobj_removed


def remove_watermark_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    strip_annotations: bool = True,
    remove_ocg_xrefs: list[int] | None = None,
    remove_xobject_xrefs: list[int] | None = None,
    remove_text_patterns: list[str] | None = None,
    password: str | None = None,
) -> dict[str, Any]:
    """Multi-strategy removal of watermark annotations, OCG layers, XObjects, and text patterns."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    annotations_removed = 0
    ocg_blocks_removed = 0
    xobjects_removed = 0
    text_instances_removed = 0

    stage_a = ctx.temp_dir / "wm_stage_a.pdf"
    stage_b = ctx.temp_dir / "wm_stage_b.pdf"
    stage_c = ctx.temp_dir / "wm_stage_c.pdf"

    ctx.update_progress(15, "Strategy A: Stripping watermark & stamp annotations...")
    doc = fitz.open(str(path))
    try:
        if doc.needs_pass and (not password or not doc.authenticate(password)):
            raise ValueError(f"Invalid or missing password for '{path.name}'.")
        if strip_annotations:
            for page in doc:
                ctx.check_cancelled()
                to_delete = [
                    a
                    for a in (page.annots() or [])
                    if ((a.type[1] if a.type else "") in ("Watermark", "Stamp"))
                ]
                for annot in to_delete:
                    page.delete_annot(annot)
                    annotations_removed += 1
        doc.save(str(stage_a), garbage=2, deflate=True)
    finally:
        doc.close()

    ocg_set = {int(x) for x in (remove_ocg_xrefs or [])}
    xo_set = {int(x) for x in (remove_xobject_xrefs or [])}

    ctx.update_progress(45, "Strategy B/C: Filtering OCG layers and repeated XObjects...")
    if ocg_set or xo_set:
        ocg_blocks_removed, xobjects_removed = _filter_pikepdf_streams(
            stage_a, stage_b, ocg_set, xo_set
        )
    else:
        shutil.copy2(stage_a, stage_b)

    patterns = [p.strip() for p in (remove_text_patterns or []) if p and p.strip()]
    ctx.update_progress(75, "Strategy D: Removing matched watermark text patterns...")
    doc2 = fitz.open(str(stage_b))
    try:
        if patterns:
            for page in doc2:
                ctx.check_cancelled()
                page_hits = 0
                for pat in patterns:
                    rects = page.search_for(pat)
                    for r in rects:
                        page.add_redact_annot(r, fill=False)
                        page_hits += 1
                if page_hits > 0:
                    page.apply_redactions(
                        images=fitz.PDF_REDACT_IMAGE_NONE,
                        graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                        text=fitz.PDF_REDACT_TEXT_REMOVE,
                    )
                    text_instances_removed += page_hits

        doc2.save(str(stage_c), garbage=4, deflate=True, clean=True)
    finally:
        doc2.close()

    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(stage_c), str(dest))

    return {
        "output_path": str(dest.resolve()),
        "annotations_removed": annotations_removed,
        "ocg_blocks_removed": ocg_blocks_removed,
        "xobjects_removed": xobjects_removed,
        "text_instances_removed": text_instances_removed,
        "size_bytes": dest.stat().st_size,
    }

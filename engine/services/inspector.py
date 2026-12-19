"""PDF structural inspection and Deep Document X-Ray audit service."""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any

import pymupdf as fitz
import pikepdf

from core.jobs import JobContext


def _validate_pdf_path(file_path: str) -> Path:
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")
    return path


def inspect_pdf(file_path: str, password: str | None = None) -> dict[str, Any]:
    """Inspect metadata, page geometry, fonts, forms, OCG layers, and encryption state."""
    path = _validate_pdf_path(file_path)
    file_size = path.stat().st_size

    doc = fitz.open(str(path))
    try:
        needs_password = bool(doc.needs_pass)
        is_encrypted = bool(doc.is_encrypted)
        if needs_password:
            if not password or not doc.authenticate(password):
                return {
                    "file_name": path.name,
                    "file_path": str(path.resolve()),
                    "file_size_bytes": file_size,
                    "page_count": 0,
                    "is_encrypted": True,
                    "needs_password": True,
                    "pdf_version": "Encrypted",
                    "title": "",
                    "author": "",
                    "subject": "",
                    "creator": "",
                    "producer": "",
                    "has_acroform": False,
                    "form_field_count": 0,
                    "bookmark_count": 0,
                    "has_text_layer": False,
                    "total_images": 0,
                    "ocg_layers": [],
                    "pages": [],
                }

        meta = doc.metadata or {}
        toc = doc.get_toc(simple=True)
        ocgs_raw = doc.get_ocgs() or {}
        ocg_layers = [
            {
                "xref": int(xref),
                "name": str(info.get("name", f"Layer {xref}")),
                "on": bool(info.get("on", True)),
            }
            for xref, info in ocgs_raw.items()
        ]

        pages_summary: list[dict[str, Any]] = []
        total_images = 0
        total_chars = 0
        form_field_count = 0

        for idx in range(len(doc)):
            page = doc[idx]
            rect = page.rect
            images = page.get_images(full=False)
            text = page.get_text("text") or ""
            char_count = len(text.strip())
            annots = list(page.annots() or [])
            widgets = list(page.widgets() or [])

            total_images += len(images)
            total_chars += char_count
            form_field_count += len(widgets)

            pages_summary.append(
                {
                    "page_number": idx + 1,
                    "width_pt": round(float(rect.width), 2),
                    "height_pt": round(float(rect.height), 2),
                    "rotation": int(page.rotation),
                    "image_count": len(images),
                    "char_count": char_count,
                    "annotation_count": len(annots),
                    "widget_count": len(widgets),
                }
            )

        pdf_version = "1.7"
        try:
            with pikepdf.open(str(path), password=password or "") as pk_doc:
                pdf_version = str(pk_doc.pdf_version)
        except Exception:
            pass

        return {
            "file_name": path.name,
            "file_path": str(path.resolve()),
            "file_size_bytes": file_size,
            "page_count": len(doc),
            "is_encrypted": is_encrypted,
            "needs_password": False,
            "pdf_version": pdf_version,
            "title": meta.get("title") or "",
            "author": meta.get("author") or "",
            "subject": meta.get("subject") or "",
            "creator": meta.get("creator") or "",
            "producer": meta.get("producer") or "",
            "has_acroform": bool(doc.is_form_pdf or form_field_count > 0),
            "form_field_count": form_field_count,
            "bookmark_count": len(toc),
            "has_text_layer": total_chars > 0,
            "total_images": total_images,
            "ocg_layers": ocg_layers,
            "pages": pages_summary,
        }
    finally:
        doc.close()


def run_deep_xray_job(
    ctx: JobContext,
    file_path: str,
    password: str | None = None,
    step_delay_ms: int = 0,
) -> dict[str, Any]:
    """Perform a full per-page structural X-Ray audit with live SSE progress and cancellation."""
    path = _validate_pdf_path(file_path)
    ctx.update_progress(2, f"Opening {path.name}...")

    doc = fitz.open(str(path))
    try:
        if doc.needs_pass and (not password or not doc.authenticate(password)):
            raise ValueError("PDF requires a valid password before inspection.")

        page_count = len(doc)
        if page_count == 0:
            raise ValueError("PDF contains zero pages.")

        fonts_seen: dict[str, dict[str, Any]] = {}
        watermark_hints: list[dict[str, Any]] = []
        searchable_pages = 0
        image_only_pages = 0
        total_images = 0
        large_images = 0
        total_annots = 0
        total_widgets = 0

        # Create a small staging heartbeat artifact inside temp_dir to verify cleanup
        staging_log = ctx.temp_dir / "xray_audit.log"
        staging_log.write_text(f"Auditing {path.name}\n", encoding="utf-8")

        for idx in range(page_count):
            ctx.check_cancelled()
            if step_delay_ms > 0:
                time.sleep(step_delay_ms / 1000.0)
                ctx.check_cancelled()

            page = doc[idx]
            page_num = idx + 1

            text = (page.get_text("text") or "").strip()
            images = page.get_images(full=True)
            if len(text) > 0:
                searchable_pages += 1
            elif len(images) > 0:
                image_only_pages += 1

            total_images += len(images)
            for img in images:
                xref = img[0]
                width, height = img[2], img[3]
                if width * height >= 1_500_000:
                    large_images += 1
                try:
                    info = doc.extract_image(xref)
                    if info and len(info.get("image", b"")) > 400_000:
                        large_images += 1
                except Exception:
                    pass

            for font in page.get_fonts(full=True):
                font_name = str(font[3] or "Unknown")
                embedded = bool(font[0])
                fonts_seen[font_name] = {
                    "name": font_name,
                    "type": str(font[2] or "Font"),
                    "embedded": embedded,
                }

            for annot in page.annots() or []:
                total_annots += 1
                subtype = (annot.type[1] if annot.type else "") or ""
                if subtype.lower() in ("watermark", "stamp"):
                    watermark_hints.append(
                        {"page": page_num, "kind": "annotation", "detail": subtype}
                    )

            total_widgets += len(list(page.widgets() or []))

            pct = 5 + int((page_num / page_count) * 90)
            ctx.update_progress(pct, f"Audited page {page_num} of {page_count}")

        ocgs_raw = doc.get_ocgs() or {}
        for xref, info in ocgs_raw.items():
            layer_name = str(info.get("name", ""))
            if "watermark" in layer_name.lower() or "confidential" in layer_name.lower():
                watermark_hints.append(
                    {"page": 0, "kind": "ocg_layer", "detail": f"{layer_name} (xref {xref})"}
                )

        recommendations: list[str] = []
        if image_only_pages > 0:
            recommendations.append(
                f"{image_only_pages} image-only page(s) detected — OCR PDF can make them searchable."
            )
        if large_images > 0:
            recommendations.append(
                f"{large_images} high-resolution image asset(s) found — Compress PDF can shrink file size."
            )
        if watermark_hints:
            recommendations.append(
                f"{len(watermark_hints)} potential watermark annotation/layer hint(s) detected."
            )
        if total_widgets > 0:
            recommendations.append(
                f"{total_widgets} interactive AcroForm field(s) present."
            )
        if not recommendations:
            recommendations.append("Document structure is clean and well-formed.")

        ctx.update_progress(98, "Finalizing X-Ray report...")

        return {
            "file_name": path.name,
            "file_size_bytes": path.stat().st_size,
            "page_count": page_count,
            "searchable_pages": searchable_pages,
            "image_only_pages": image_only_pages,
            "searchable_coverage_pct": round((searchable_pages / page_count) * 100, 1),
            "total_images": total_images,
            "large_images": large_images,
            "total_annotations": total_annots,
            "total_form_widgets": total_widgets,
            "font_count": len(fonts_seen),
            "fonts": list(fonts_seen.values()),
            "ocg_layer_count": len(ocgs_raw),
            "watermark_hints": watermark_hints,
            "recommendations": recommendations,
        }
    finally:
        doc.close()

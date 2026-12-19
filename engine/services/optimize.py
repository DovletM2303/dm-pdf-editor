"""Optimize PDF service: Compress PDF and Repair PDF."""

from __future__ import annotations

import io
import math
import shutil
from pathlib import Path
from typing import Any

import pikepdf
import pymupdf as fitz
from PIL import Image

from core.jobs import JobContext

COMPRESSION_PRESETS: dict[str, dict[str, Any]] = {
    "lossless": {"recompress_images": False, "dpi": 300, "quality": 95},
    "standard": {"recompress_images": True, "dpi": 150, "quality": 75},
    "extreme": {"recompress_images": True, "dpi": 96, "quality": 55},
}


def _open_fitz_authenticated(file_path: str, password: str | None = None) -> fitz.Document:
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")
    doc = fitz.open(str(path))
    if doc.needs_pass:
        if not password or not doc.authenticate(password):
            doc.close()
            raise ValueError(f"Invalid or missing password for '{path.name}'.")
    return doc


def compress_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    preset: str = "standard",
    target_dpi: int | None = None,
    jpeg_quality: int | None = None,
    grayscale_images: bool = False,
    strip_metadata: bool = False,
    password: str | None = None,
) -> dict[str, Any]:
    """Compress a PDF using lossless structure packing and optional image downsampling."""
    src_path = Path(file_path)
    if not src_path.exists() or not src_path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")
    original_bytes = src_path.stat().st_size

    if preset == "custom":
        recompress_images = True
        dpi = max(50, min(300, int(target_dpi or 150)))
        quality = max(25, min(95, int(jpeg_quality or 75)))
    elif preset in COMPRESSION_PRESETS:
        cfg = COMPRESSION_PRESETS[preset]
        recompress_images = bool(cfg["recompress_images"])
        dpi = int(cfg["dpi"])
        quality = int(cfg["quality"])
    else:
        raise ValueError(f"Unsupported compression preset: '{preset}'")

    ctx.update_progress(5, f"Inspecting {src_path.name}...")
    doc = _open_fitz_authenticated(file_path, password)

    images_inspected = 0
    images_recompressed = 0

    try:
        page_count = len(doc)
        if page_count == 0:
            raise ValueError("PDF contains zero pages.")

        if recompress_images or grayscale_images:
            # Map each unique image xref -> (first_page_idx, max_display_width_in, max_display_height_in)
            xref_usage: dict[int, tuple[int, float, float]] = {}
            for page_idx in range(page_count):
                ctx.check_cancelled()
                page = doc[page_idx]
                for img_info in page.get_images(full=True):
                    xref = int(img_info[0])
                    rects = page.get_image_rects(xref)
                    max_w_in = 0.0
                    max_h_in = 0.0
                    for r in rects:
                        max_w_in = max(max_w_in, float(r.width) / 72.0)
                        max_h_in = max(max_h_in, float(r.height) / 72.0)
                    if xref not in xref_usage:
                        xref_usage[xref] = (page_idx, max_w_in, max_h_in)
                    else:
                        prev_p, prev_w, prev_h = xref_usage[xref]
                        xref_usage[xref] = (
                            prev_p,
                            max(prev_w, max_w_in),
                            max(prev_h, max_h_in),
                        )

            unique_xrefs = list(xref_usage.items())
            images_inspected = len(unique_xrefs)

            for step, (xref, (first_page_idx, w_in, h_in)) in enumerate(unique_xrefs):
                ctx.check_cancelled()
                try:
                    extracted = doc.extract_image(xref)
                    if not extracted or not extracted.get("image"):
                        continue
                    img_w = int(extracted["width"])
                    img_h = int(extracted["height"])
                    smask_xref = int(extracted.get("smask") or 0)
                    raw_stream = doc.xref_stream_raw(xref)
                    existing_len = len(raw_stream) if raw_stream else len(extracted["image"])

                    if smask_xref > 0:
                        # Preserve alpha channel cleanly via RGBA PNG
                        base_pix = fitz.Pixmap(doc, xref)
                        mask_pix = fitz.Pixmap(doc, smask_xref)
                        combined = fitz.Pixmap(base_pix, mask_pix)
                        pil_img = Image.frombytes(
                            "RGBA", (combined.width, combined.height), combined.samples
                        )
                        has_alpha = True
                    else:
                        pil_img = Image.open(io.BytesIO(extracted["image"]))
                        has_alpha = pil_img.mode in ("RGBA", "LA")
                        if not has_alpha and pil_img.mode not in ("RGB", "L"):
                            pil_img = pil_img.convert("RGB")

                    if grayscale_images:
                        pil_img = pil_img.convert("LA" if has_alpha else "L")

                    cur_w, cur_h = pil_img.size
                    if w_in > 0.05 and h_in > 0.05:
                        eff_dpi = max(cur_w / w_in, cur_h / h_in)
                        if eff_dpi > dpi * 1.1:
                            scale = dpi / eff_dpi
                            new_w = max(16, int(math.floor(cur_w * scale)))
                            new_h = max(16, int(math.floor(cur_h * scale)))
                            pil_img = pil_img.resize(
                                (new_w, new_h), Image.Resampling.LANCZOS
                            )
                    elif max(cur_w, cur_h) > dpi * 11:
                        scale = (dpi * 11.0) / float(max(cur_w, cur_h))
                        pil_img = pil_img.resize(
                            (max(16, int(cur_w * scale)), max(16, int(cur_h * scale))),
                            Image.Resampling.LANCZOS,
                        )

                    buf = io.BytesIO()
                    if has_alpha:
                        pil_img.save(buf, format="PNG", optimize=True)
                    else:
                        if pil_img.mode not in ("RGB", "L"):
                            pil_img = pil_img.convert("RGB")
                        pil_img.save(
                            buf,
                            format="JPEG",
                            quality=quality,
                            optimize=True,
                            progressive=True,
                        )
                    candidate_bytes = buf.getvalue()

                    if len(candidate_bytes) < existing_len or grayscale_images:
                        doc[first_page_idx].replace_image(xref, stream=candidate_bytes)
                        images_recompressed += 1
                except Exception:
                    # Skip exotic colorspace/inline image edge cases safely
                    pass

                pct = 10 + int(((step + 1) / max(1, len(unique_xrefs))) * 65)
                ctx.update_progress(
                    pct, f"Optimized image {step + 1} of {len(unique_xrefs)}"
                )

        if strip_metadata:
            doc.set_metadata({})
            try:
                doc.del_xml_metadata()
            except Exception:
                pass

        ctx.update_progress(80, "Running lossless stream & font deduplication...")
        stage1 = ctx.temp_dir / "stage1.pdf"
        doc.save(
            str(stage1),
            garbage=4,
            deflate=True,
            deflate_images=True,
            deflate_fonts=True,
            clean=True,
        )
    finally:
        doc.close()

    ctx.update_progress(90, "Packing PDF object streams...")
    stage2 = ctx.temp_dir / "stage2.pdf"
    best_candidate = stage1
    try:
        with pikepdf.open(str(stage1)) as pk:
            pk.save(
                str(stage2),
                object_stream_mode=pikepdf.ObjectStreamMode.generate,
                compress_streams=True,
                recompress_flate=True,
            )
        if stage2.exists() and stage2.stat().st_size < stage1.stat().st_size:
            best_candidate = stage2
    except Exception:
        pass

    # For lossless / standard without forced transforms, avoid bloating an already-optimal PDF
    if (
        preset == "lossless"
        and not grayscale_images
        and not strip_metadata
        and best_candidate.stat().st_size > original_bytes
    ):
        shutil.copy2(src_path, best_candidate)

    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(best_candidate), str(dest))
    compressed_bytes = dest.stat().st_size
    saved_bytes = max(0, original_bytes - compressed_bytes)
    savings_pct = (
        round((saved_bytes / float(original_bytes)) * 100.0, 1)
        if original_bytes > 0
        else 0.0
    )

    return {
        "output_path": str(dest.resolve()),
        "preset": preset,
        "original_bytes": original_bytes,
        "compressed_bytes": compressed_bytes,
        "saved_bytes": saved_bytes,
        "savings_pct": savings_pct,
        "images_inspected": images_inspected,
        "images_recompressed": images_recompressed,
        "page_count": page_count,
    }


def probe_raw_pdf(file_path: str) -> dict[str, Any]:
    """Safely inspect a potentially damaged PDF without trusting its xref table."""
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    size_bytes = path.stat().st_size
    with path.open("rb") as fh:
        head = fh.read(1024)
    has_pdf_header = b"%PDF-" in head

    strict_valid = True
    strict_error: str | None = None
    try:
        with pikepdf.open(str(path), attempt_recovery=False) as pk:
            warnings = pk.check_pdf_syntax()
            if warnings:
                strict_valid = False
                strict_error = "; ".join(str(w) for w in warnings[:3])
    except Exception as exc:
        strict_valid = False
        strict_error = str(exc)

    return {
        "file_name": path.name,
        "file_path": str(path.resolve()),
        "file_size_bytes": size_bytes,
        "has_pdf_header": has_pdf_header,
        "strict_valid": strict_valid,
        "strict_error": strict_error,
    }


def repair_pdf_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    allow_page_salvage: bool = True,
    password: str | None = None,
) -> dict[str, Any]:
    """Recover corrupted xref tables, broken streams, and salvageable pages."""
    src_path = Path(file_path)
    if not src_path.exists() or not src_path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")

    original_bytes = src_path.stat().st_size
    issues_detected: list[str] = []
    repairs_applied: list[str] = []
    had_damage = False

    ctx.update_progress(10, "Checking PDF structural integrity...")
    try:
        with pikepdf.open(
            str(src_path), attempt_recovery=False, password=password or ""
        ) as strict_pk:
            syntax_warnings = strict_pk.check_pdf_syntax()
            if syntax_warnings:
                had_damage = True
                issues_detected.extend(str(w) for w in syntax_warnings[:8])
    except Exception as exc:
        had_damage = True
        issues_detected.append(f"Strict open failed: {exc}")

    ctx.check_cancelled()
    ctx.update_progress(35, "Pass 1: Rebuilding cross-reference table via QPDF...")
    pass1_path = ctx.temp_dir / "pass1_qpdf.pdf"
    strategy_used = "qpdf_plus_pymupdf"

    try:
        with pikepdf.open(
            str(src_path), attempt_recovery=True, password=password or ""
        ) as pk:
            pk.remove_unreferenced_resources()
            pk.save(str(pass1_path))
        repairs_applied.append("Rebuilt cross-reference (xref) table and trailer.")
    except Exception as exc:
        issues_detected.append(f"QPDF pass warning: {exc}")
        pass1_path = src_path
        strategy_used = "pymupdf_direct_salvage"

    ctx.check_cancelled()
    ctx.update_progress(65, "Pass 2: Validating and sanitizing page streams...")
    pass2_path = ctx.temp_dir / "pass2_repaired.pdf"
    recovered_pages = 0

    src_doc = fitz.open(str(pass1_path))
    try:
        if src_doc.needs_pass:
            if not password or not src_doc.authenticate(password):
                raise ValueError("Invalid or missing password for encrypted PDF.")

        total_pages = len(src_doc)
        if total_pages == 0:
            raise ValueError("No recoverable pages found in damaged PDF.")

        broken_pages: list[int] = []
        for idx in range(total_pages):
            ctx.check_cancelled()
            try:
                _ = src_doc[idx].get_pixmap(dpi=18)
            except Exception as exc:
                broken_pages.append(idx)
                issues_detected.append(f"Page {idx + 1} stream error: {exc}")

        if not broken_pages:
            src_doc.save(str(pass2_path), garbage=4, deflate=True, clean=True)
            recovered_pages = total_pages
            repairs_applied.append("Sanitized object streams and content dictionaries.")
        else:
            if not allow_page_salvage:
                raise ValueError(
                    f"Page stream corruption on page(s) {[p + 1 for p in broken_pages]}."
                )
            salvaged = fitz.open()
            try:
                for idx in range(total_pages):
                    if idx not in broken_pages:
                        salvaged.insert_pdf(src_doc, from_page=idx, to_page=idx)
                        recovered_pages += 1
                if recovered_pages == 0:
                    raise ValueError("All pages are unrecoverable.")
                salvaged.save(str(pass2_path), garbage=4, deflate=True, clean=True)
                repairs_applied.append(
                    f"Salvaged {recovered_pages} of {total_pages} readable page(s)."
                )
            finally:
                salvaged.close()
    finally:
        src_doc.close()

    ctx.update_progress(90, "Verifying repaired PDF opens strictly...")
    with pikepdf.open(str(pass2_path), attempt_recovery=False) as verify_pk:
        _ = len(verify_pk.pages)

    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(pass2_path), str(dest))

    if not issues_detected:
        issues_detected.append("No structural damage detected; normalized PDF streams.")

    return {
        "output_path": str(dest.resolve()),
        "had_damage": had_damage,
        "recovered_pages": recovered_pages,
        "original_bytes": original_bytes,
        "repaired_bytes": dest.stat().st_size,
        "strategy_used": strategy_used,
        "issues_detected": issues_detected,
        "repairs_applied": repairs_applied,
    }

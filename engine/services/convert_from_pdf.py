"""Convert-from-PDF core services: Images (JPG/PNG), Word, PowerPoint, Excel, TXT, EPUB."""

from __future__ import annotations

import csv
import html
import io
import re
import statistics
import unicodedata
import uuid
import zipfile
from pathlib import Path
from typing import Any, Literal

import openpyxl
import pymupdf as fitz
from docx import Document as DocxDocument
from docx.shared import Inches, Pt, RGBColor as DocxRGBColor
from ebooklib import epub
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor as PptxRGBColor
from pptx.util import Emu, Pt as PptxPt

from core.jobs import JobContext
from services.organize import _open_authenticated, parse_page_ranges
from services.text_cleaning import (
    clean_block_text,
    detect_repeating_margin_texts,
    extract_clean_pages,
    is_page_number_line,
    normalize_margin_candidate,
)

_MIN_DPI = 72
_MAX_DPI = 600
_MIN_JPEG_QUALITY = 30
_MAX_JPEG_QUALITY = 100
_PPTX_MAX_EMU = 51206400


def _clamp_dpi(dpi: int) -> int:
    """Clamp export DPI into supported 72..600 range."""
    return max(_MIN_DPI, min(_MAX_DPI, int(dpi)))


def _clamp_jpeg_quality(quality: int) -> int:
    """Clamp JPEG quality into supported 30..100 range."""
    return max(_MIN_JPEG_QUALITY, min(_MAX_JPEG_QUALITY, int(quality)))


def _strip_subset_prefix(font_name: str | None) -> str:
    if not font_name:
        return "Arial"
    cleaned = re.sub(r"^[A-Z]{6}\+", "", font_name).strip()
    return cleaned or "Arial"


def _rect_overlap_ratio(inner: fitz.Rect, outer: fitz.Rect) -> float:
    area = inner.get_area()
    if area <= 0:
        return 0.0
    inter = inner & outer
    if inter.is_empty:
        return 0.0
    return inter.get_area() / area


# ---------------------------------------------------------------------------
# M7.1 / M7.2 PDF to JPG & PDF to PNG
# ---------------------------------------------------------------------------

def _save_pixmap_jpg(pix: fitz.Pixmap, out_file: Path, quality: int) -> None:
    rgb_pix = pix if (pix.colorspace == fitz.csRGB and not pix.alpha) else fitz.Pixmap(fitz.csRGB, pix)
    try:
        rgb_pix.pil_save(str(out_file), format="JPEG", quality=quality, optimize=True)
    except Exception:
        img = Image.frombytes("RGB", (rgb_pix.width, rgb_pix.height), rgb_pix.samples)
        img.save(str(out_file), format="JPEG", quality=quality, optimize=True)
    finally:
        if rgb_pix is not pix:
            rgb_pix = None


def pdf_to_images_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_dir: str,
    image_format: Literal["jpg", "png"] = "jpg",
    mode: Literal["pages", "extract_images"] = "pages",
    page_range: str = "all",
    dpi: int = 150,
    jpeg_quality: int = 90,
    transparent_background: bool = False,
    make_zip: bool = False,
    password: str | None = None,
) -> dict[str, Any]:
    """Export PDF pages or embedded raster images to JPG or PNG files (and optional ZIP)."""
    fmt = image_format.lower()
    if fmt not in ("jpg", "png"):
        raise ValueError("image_format must be 'jpg' or 'png'.")

    clamped_dpi = _clamp_dpi(dpi)
    clamped_quality = _clamp_jpeg_quality(jpeg_quality)

    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = Path(file_path).stem

    doc = _open_authenticated(file_path, password)
    output_paths: list[str] = []
    seen_xrefs: set[int] = set()

    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        total = len(indices)

        for idx_pos, p_idx in enumerate(indices, start=1):
            ctx.update_progress(
                int((idx_pos - 1) / max(1, total) * 85) + 5,
                f"Exporting page {p_idx + 1} ({idx_pos}/{total})...",
            )
            page = doc[p_idx]

            if mode == "pages":
                alpha = fmt == "png" and bool(transparent_background)
                pix = page.get_pixmap(dpi=clamped_dpi, alpha=alpha)
                out_file = out_dir / f"{stem}_p{p_idx + 1:03d}.{fmt}"
                if fmt == "png":
                    pix.save(str(out_file))
                else:
                    _save_pixmap_jpg(pix, out_file, clamped_quality)
                output_paths.append(str(out_file))
            else:
                img_infos = page.get_images(full=True)
                img_counter = 0
                for info in img_infos:
                    xref = int(info[0])
                    if xref <= 0 or xref in seen_xrefs:
                        continue
                    seen_xrefs.add(xref)
                    smask = int(info[1]) if len(info) > 1 else 0
                    pix = fitz.Pixmap(doc, xref)
                    try:
                        if smask > 0 and fmt == "png":
                            mask_pix = fitz.Pixmap(doc, smask)
                            if pix.colorspace != fitz.csRGB:
                                pix = fitz.Pixmap(fitz.csRGB, pix)
                            if not pix.alpha:
                                pix = fitz.Pixmap(pix, mask_pix)
                        elif pix.colorspace is None or pix.colorspace.n > 3 or (fmt == "jpg" and pix.alpha):
                            pix = fitz.Pixmap(fitz.csRGB, pix)

                        img_counter += 1
                        out_file = out_dir / f"{stem}_p{p_idx + 1}_img{img_counter}.{fmt}"
                        if fmt == "png":
                            pix.save(str(out_file))
                        else:
                            _save_pixmap_jpg(pix, out_file, clamped_quality)
                        output_paths.append(str(out_file))
                    finally:
                        pix = None

        if not output_paths:
            if mode == "extract_images":
                raise ValueError("No embedded images found in the selected pages.")
            raise ValueError("No pages were exported.")

        zip_path: str | None = None
        if make_zip:
            ctx.update_progress(92, "Creating ZIP archive...")
            zip_file = out_dir / f"{stem}_{fmt}_images.zip"
            with zipfile.ZipFile(str(zip_file), "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for p_str in output_paths:
                    p_obj = Path(p_str)
                    zf.write(str(p_obj), arcname=p_obj.name)
            zip_path = str(zip_file)

        total_bytes = sum(Path(p).stat().st_size for p in output_paths)
        ctx.update_progress(100, "Image export completed.")
        return {
            "output_dir": str(out_dir),
            "output_paths": output_paths,
            "zip_path": zip_path,
            "image_count": len(output_paths),
            "format": fmt,
            "mode": mode,
            "dpi": clamped_dpi,
            "total_bytes": total_bytes,
        }
    finally:
        doc.close()


# ---------------------------------------------------------------------------
# M7.3 PDF to Word (.docx)
# ---------------------------------------------------------------------------

def _pdf_to_word_basic(
    ctx: JobContext,
    doc: fitz.Document,
    indices: list[int],
    out_path: Path,
    warnings: list[str],
) -> None:
    word_doc = DocxDocument()
    first_rect = doc[indices[0]].rect
    section = word_doc.sections[0]
    section.page_width = Inches(max(2.0, float(first_rect.width) / 72.0))
    section.page_height = Inches(max(2.0, float(first_rect.height) / 72.0))

    skipped_images = 0
    total = len(indices)

    for idx_pos, p_idx in enumerate(indices):
        ctx.update_progress(
            int(idx_pos / max(1, total) * 80) + 15,
            f"Converting page {p_idx + 1} (basic layout)...",
        )
        page = doc[p_idx]

        # 1. Extract tables first and mark bounding boxes
        table_rects: list[fitz.Rect] = []
        try:
            found_tables = page.find_tables().tables
        except Exception:
            found_tables = []

        for tab in found_tables:
            rows = tab.extract() or []
            if not rows:
                continue
            max_cols = max((len(r) for r in rows), default=0)
            if max_cols == 0:
                continue
            table_rects.append(fitz.Rect(tab.bbox))
            tbl = word_doc.add_table(rows=len(rows), cols=max_cols, style="Table Grid")
            for r_i, row in enumerate(rows):
                for c_i in range(max_cols):
                    cell_val = row[c_i] if c_i < len(row) and row[c_i] is not None else ""
                    tbl.cell(r_i, c_i).text = clean_block_text(str(cell_val), dehyphenate=False)

        # 2. Extract text and image blocks outside tables
        page_dict = page.get_text("dict", sort=True)
        span_sizes: list[float] = []
        for blk in page_dict.get("blocks", []):
            if blk.get("type") == 0:
                for line in blk.get("lines", []):
                    for sp in line.get("spans", []):
                        if str(sp.get("text", "")).strip():
                            span_sizes.append(float(sp.get("size", 11.0)))
        body_size = statistics.median(span_sizes) if span_sizes else 11.0

        for blk in page_dict.get("blocks", []):
            btype = blk.get("type")
            bbox = fitz.Rect(blk.get("bbox", (0, 0, 0, 0)))

            if btype == 0:
                if any(_rect_overlap_ratio(bbox, tr) > 0.5 for tr in table_rects):
                    continue

                lines = blk.get("lines", [])
                blk_spans = [
                    sp
                    for ln in lines
                    for sp in ln.get("spans", [])
                    if str(sp.get("text", ""))
                ]
                blk_text = "".join(str(sp.get("text", "")) for sp in blk_spans).strip()
                if not blk_text:
                    continue

                max_sp_size = max(
                    (float(sp.get("size", body_size)) for sp in blk_spans if str(sp.get("text", "")).strip()),
                    default=body_size,
                )

                if max_sp_size >= body_size * 1.35:
                    para = word_doc.add_heading("", level=1)
                elif max_sp_size >= body_size * 1.15:
                    para = word_doc.add_heading("", level=2)
                else:
                    para = word_doc.add_paragraph()

                for ln_idx, ln in enumerate(lines):
                    if ln_idx > 0:
                        para.add_run(" ")
                    for sp in ln.get("spans", []):
                        raw_sp_txt = unicodedata.normalize("NFKC", str(sp.get("text", ""))).replace("\xa0", " ")
                        if not raw_sp_txt:
                            continue
                        run = para.add_run(raw_sp_txt)
                        flags = int(sp.get("flags", 0))
                        run.bold = bool(flags & 16)
                        run.italic = bool(flags & 2)
                        run.font.size = Pt(max(6.0, min(72.0, float(sp.get("size", body_size)))))
                        try:
                            color_int = int(sp.get("color", 0)) & 0xFFFFFF
                            run.font.color.rgb = DocxRGBColor.from_string(f"{color_int:06X}")
                        except Exception:
                            pass

            elif btype == 1:
                img_bytes = blk.get("image")
                if not img_bytes:
                    continue
                width_pt = max(24.0, float(bbox.width or 72.0))
                try:
                    word_doc.add_picture(
                        io.BytesIO(img_bytes),
                        width=Inches(min(6.0, width_pt / 72.0)),
                    )
                except Exception:
                    skipped_images += 1

        if idx_pos < total - 1:
            word_doc.add_page_break()

    if skipped_images > 0:
        warnings.append(f"Skipped {skipped_images} image(s) with unsupported embedding format.")

    word_doc.save(str(out_path))


def pdf_to_word_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    page_range: str = "all",
    engine: Literal["auto", "pdf2docx", "basic"] = "auto",
    password: str | None = None,
) -> dict[str, Any]:
    """Convert PDF pages into editable .docx using pdf2docx or built-in basic layout engine."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    warnings: list[str] = []

    doc = _open_authenticated(file_path, password)
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        is_encrypted = doc.is_encrypted
        decrypted_src = ctx.temp_dir / "decrypted_word_src.pdf"
        if is_encrypted:
            doc.save(str(decrypted_src))
    finally:
        if engine != "basic":
            doc.close()

    engine_used = "basic"
    if engine in ("auto", "pdf2docx"):
        src_for_pdf2docx = str(decrypted_src) if is_encrypted else file_path
        ctx.update_progress(25, "Reconstructing Word document via pdf2docx...")
        try:
            from pdf2docx import Converter

            cv = Converter(src_for_pdf2docx)
            try:
                cv.convert(str(out), pages=indices)
            finally:
                cv.close()
            engine_used = "pdf2docx"
        except Exception as exc:
            if engine == "pdf2docx":
                raise ValueError(f"pdf2docx conversion failed: {exc}") from exc
            warnings.append(f"pdf2docx failed ({exc}); used built-in basic layout converter.")

    if engine_used != "pdf2docx":
        if engine != "basic":
            doc = _open_authenticated(file_path, password)
        try:
            _pdf_to_word_basic(ctx, doc, indices, out, warnings)
        finally:
            doc.close()
    elif engine == "basic":
        doc.close()

    ctx.update_progress(100, "PDF to Word completed.")
    return {
        "output_path": str(out),
        "engine_used": engine_used,
        "page_count": len(indices),
        "warnings": warnings,
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M7.4 PDF to PowerPoint (.pptx)
# ---------------------------------------------------------------------------

def pdf_to_powerpoint_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    page_range: str = "all",
    mode: Literal["editable", "image"] = "editable",
    dpi: int = 150,
    password: str | None = None,
) -> dict[str, Any]:
    """Convert PDF pages into editable or raster-image .pptx presentation slides."""
    clamped_dpi = _clamp_dpi(dpi)
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    doc = _open_authenticated(file_path, password)
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        first_rect = doc[indices[0]].rect
        raw_w_emu = float(first_rect.width) * 12700.0
        raw_h_emu = float(first_rect.height) * 12700.0
        scale = min(1.0, float(_PPTX_MAX_EMU) / max(1.0, raw_w_emu, raw_h_emu))
        slide_w_emu = int(round(raw_w_emu * scale))
        slide_h_emu = int(round(raw_h_emu * scale))

        prs = Presentation()
        prs.slide_width = Emu(slide_w_emu)
        prs.slide_height = Emu(slide_h_emu)
        blank_layout = prs.slide_layouts[6]

        total = len(indices)
        for idx_pos, p_idx in enumerate(indices, start=1):
            ctx.update_progress(
                int((idx_pos - 1) / max(1, total) * 85) + 5,
                f"Building slide {idx_pos}/{total}...",
            )
            page = doc[p_idx]
            slide = prs.slides.add_slide(blank_layout)

            p_w_emu = float(page.rect.width) * 12700.0 * scale
            p_h_emu = float(page.rect.height) * 12700.0 * scale

            if mode == "image":
                pix = page.get_pixmap(dpi=clamped_dpi)
                png_bytes = pix.tobytes("png")
                slide.shapes.add_picture(
                    io.BytesIO(png_bytes),
                    Emu(0),
                    Emu(0),
                    width=Emu(int(round(p_w_emu))),
                    height=Emu(int(round(p_h_emu))),
                )
            else:
                page_dict = page.get_text("dict", sort=True)
                tmp = fitz.open()
                try:
                    tmp.insert_pdf(doc, from_page=p_idx, to_page=p_idx)
                    tmp_page = tmp[0]
                    for blk in page_dict.get("blocks", []):
                        if blk.get("type") != 0:
                            continue
                        for ln in blk.get("lines", []):
                            for sp in ln.get("spans", []):
                                if str(sp.get("text", "")).strip():
                                    tmp_page.add_redact_annot(fitz.Rect(sp["bbox"]))
                    tmp_page.apply_redactions(
                        images=fitz.PDF_REDACT_IMAGE_NONE,
                        graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                    )
                    bg_bytes = tmp_page.get_pixmap(dpi=clamped_dpi).tobytes("png")
                finally:
                    tmp.close()

                slide.shapes.add_picture(
                    io.BytesIO(bg_bytes),
                    Emu(0),
                    Emu(0),
                    width=Emu(int(round(p_w_emu))),
                    height=Emu(int(round(p_h_emu))),
                )

                for blk in page_dict.get("blocks", []):
                    if blk.get("type") != 0:
                        continue
                    lines = blk.get("lines", [])
                    has_text = any(
                        str(sp.get("text", "")).strip()
                        for ln in lines
                        for sp in ln.get("spans", [])
                    )
                    if not has_text:
                        continue

                    x0, y0, x1, y1 = blk["bbox"]
                    left = max(0, int(round(x0 * 12700.0 * scale)))
                    top = max(0, int(round(y0 * 12700.0 * scale)))
                    width = max(12700 * 12, int(round((x1 - x0) * 12700.0 * scale)) + 12700 * 6)
                    height = max(12700 * 8, int(round((y1 - y0) * 12700.0 * scale)) + 12700 * 4)

                    tb = slide.shapes.add_textbox(
                        Emu(left), Emu(top), Emu(width), Emu(height)
                    )
                    tf = tb.text_frame
                    tf.word_wrap = True
                    tf.margin_left = Emu(0)
                    tf.margin_right = Emu(0)
                    tf.margin_top = Emu(0)
                    tf.margin_bottom = Emu(0)

                    first_para = True
                    for ln in lines:
                        spans = [
                            sp
                            for sp in ln.get("spans", [])
                            if str(sp.get("text", ""))
                        ]
                        if not spans:
                            continue
                        p = tf.paragraphs[0] if first_para else tf.add_paragraph()
                        first_para = False
                        for sp in spans:
                            sp_txt = unicodedata.normalize("NFKC", str(sp.get("text", ""))).replace("\xa0", " ")
                            if not sp_txt:
                                continue
                            run = p.add_run()
                            run.text = sp_txt
                            flags = int(sp.get("flags", 0))
                            run.font.size = PptxPt(max(6.0, min(96.0, float(sp.get("size", 11.0)) * scale)))
                            run.font.bold = bool(flags & 16)
                            run.font.italic = bool(flags & 2)
                            run.font.name = _strip_subset_prefix(sp.get("font"))
                            try:
                                c_int = int(sp.get("color", 0)) & 0xFFFFFF
                                run.font.color.rgb = PptxRGBColor(
                                    (c_int >> 16) & 0xFF,
                                    (c_int >> 8) & 0xFF,
                                    c_int & 0xFF,
                                )
                            except Exception:
                                pass

        ctx.update_progress(95, "Saving PowerPoint presentation...")
        prs.save(str(out))
        ctx.update_progress(100, "PDF to PowerPoint completed.")
        return {
            "output_path": str(out),
            "slide_count": len(indices),
            "mode": mode,
            "output_bytes": out.stat().st_size,
        }
    finally:
        doc.close()


# ---------------------------------------------------------------------------
# M7.5 PDF to Excel (.xlsx + optional CSV)
# ---------------------------------------------------------------------------

def _parse_numeric_token(raw: str) -> int | float | None:
    s = raw.strip().replace("\u00a0", "").replace(" ", "")
    if not s:
        return None
    # Strip common leading currency symbols
    s = re.sub(r"^[$\u20ac\u00a3\u20ba]+", "", s)
    if not re.fullmatch(r"[+-]?[\d.,]+", s):
        return None

    has_dot = "." in s
    has_comma = "," in s

    if has_dot and has_comma:
        # Whichever separator appears last is the decimal point
        if s.rfind(",") > s.rfind("."):
            normalized = s.replace(".", "").replace(",", ".")
        else:
            normalized = s.replace(",", "")
    elif has_comma:
        # 1,234,567 -> US thousands; 12,50 -> decimal comma
        if re.fullmatch(r"[+-]?\d{1,3}(?:,\d{3})+", s):
            normalized = s.replace(",", "")
        elif s.count(",") == 1:
            normalized = s.replace(",", ".")
        else:
            return None
    elif has_dot:
        if re.fullmatch(r"[+-]?\d{1,3}(?:\.\d{3}){2,}", s):
            normalized = s.replace(".", "")
        else:
            normalized = s
    else:
        normalized = s

    try:
        if "." not in normalized:
            return int(normalized)
        val = float(normalized)
        return int(val) if val.is_integer() and "." not in raw else val
    except ValueError:
        return None


def _convert_excel_cell(raw_val: Any) -> tuple[Any, str | None]:
    if raw_val is None:
        return ("", None)
    txt = unicodedata.normalize("NFKC", str(raw_val)).replace("\xa0", " ")
    txt = re.sub(r"\s*\r?\n\s*", " ", txt).strip()
    if not txt:
        return ("", None)

    if txt.endswith("%"):
        num = _parse_numeric_token(txt[:-1])
        if num is not None:
            return (float(num) / 100.0, "0.00%")

    num = _parse_numeric_token(txt)
    if num is not None:
        return (num, None)
    return (txt, None)


def pdf_to_excel_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    page_range: str = "all",
    layout: Literal["sheet_per_table", "single_sheet"] = "sheet_per_table",
    detection: Literal["auto", "lines", "text"] = "auto",
    export_csv: bool = False,
    password: str | None = None,
) -> dict[str, Any]:
    """Extract structured tables from PDF pages into formatted .xlsx sheets (and optional CSVs)."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    stem = out.stem

    doc = _open_authenticated(file_path, password)
    extracted_tables: list[tuple[int, int, list[list[str]]]] = []
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        total = len(indices)

        for idx_pos, p_idx in enumerate(indices, start=1):
            ctx.update_progress(
                int((idx_pos - 1) / max(1, total) * 70) + 5,
                f"Detecting tables on page {p_idx + 1}...",
            )
            page = doc[p_idx]
            tables = []
            if detection in ("auto", "lines"):
                try:
                    tables = list(page.find_tables(strategy="lines").tables)
                except Exception:
                    tables = []
            if (detection == "text") or (detection == "auto" and not tables):
                try:
                    tables = list(page.find_tables(strategy="text").tables)
                except Exception:
                    tables = []

            t_counter = 0
            for tab in tables:
                rows = tab.extract() or []
                cleaned_rows = [
                    [
                        unicodedata.normalize("NFKC", str(c or "")).replace("\xa0", " ").strip()
                        for c in row
                    ]
                    for row in rows
                ]
                # Skip tables with zero non-empty cells
                if not any(any(cell for cell in r) for r in cleaned_rows):
                    continue
                t_counter += 1
                extracted_tables.append((p_idx + 1, t_counter, cleaned_rows))
    finally:
        doc.close()

    if not extracted_tables:
        raise ValueError("No tables detected in the selected pages. Try detection='text'.")

    ctx.update_progress(80, f"Formatting {len(extracted_tables)} table(s) into Excel...")
    wb = openpyxl.Workbook()
    default_ws = wb.active

    header_fill = PatternFill("solid", fgColor="E0E7FF")
    header_font = Font(bold=True, color="1E1B4B")
    caption_font = Font(bold=True, size=11, color="312E81")
    thin_side = Side(style="thin", color="CBD5E1")
    cell_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    csv_paths: list[str] = []

    if layout == "sheet_per_table":
        wb.remove(default_ws)
        for p_num, t_num, raw_rows in extracted_tables:
            ws = wb.create_sheet(title=f"P{p_num}_T{t_num}"[:31])
            ws.freeze_panes = "A2"
            col_widths: dict[int, int] = {}

            for r_i, row in enumerate(raw_rows, start=1):
                for c_i, raw_cell in enumerate(row, start=1):
                    val, num_fmt = _convert_excel_cell(raw_cell)
                    cell = ws.cell(row=r_i, column=c_i, value=val)
                    cell.border = cell_border
                    if num_fmt:
                        cell.number_format = num_fmt
                    if r_i == 1:
                        cell.fill = header_fill
                        cell.font = header_font
                        cell.alignment = Alignment(vertical="center")
                    col_widths[c_i] = min(60, max(col_widths.get(c_i, 8), len(str(val)) + 3))

            for c_i, width in col_widths.items():
                ws.column_dimensions[get_column_letter(c_i)].width = width
    else:
        ws = default_ws
        ws.title = "Tables"
        cursor_row = 1
        col_widths = {}
        for p_num, t_num, raw_rows in extracted_tables:
            cap = ws.cell(row=cursor_row, column=1, value=f"Page {p_num} \u00b7 Table {t_num}")
            cap.font = caption_font
            cursor_row += 1
            for r_i, row in enumerate(raw_rows, start=1):
                for c_i, raw_cell in enumerate(row, start=1):
                    val, num_fmt = _convert_excel_cell(raw_cell)
                    cell = ws.cell(row=cursor_row, column=c_i, value=val)
                    cell.border = cell_border
                    if num_fmt:
                        cell.number_format = num_fmt
                    if r_i == 1:
                        cell.fill = header_fill
                        cell.font = header_font
                    col_widths[c_i] = min(60, max(col_widths.get(c_i, 8), len(str(val)) + 3))
                cursor_row += 1
            cursor_row += 1

        for c_i, width in col_widths.items():
            ws.column_dimensions[get_column_letter(c_i)].width = width

    wb.save(str(out))
    sheet_count = len(wb.sheetnames)
    wb.close()

    if export_csv:
        for p_num, t_num, raw_rows in extracted_tables:
            csv_file = out.parent / f"{stem}_P{p_num}_T{t_num}.csv"
            with open(csv_file, "w", encoding="utf-8-sig", newline="") as f:
                writer = csv.writer(f)
                for row in raw_rows:
                    writer.writerow([_convert_excel_cell(c)[0] for c in row])
            csv_paths.append(str(csv_file))

    ctx.update_progress(100, "PDF to Excel completed.")
    return {
        "output_path": str(out),
        "table_count": len(extracted_tables),
        "sheet_count": sheet_count,
        "csv_paths": csv_paths,
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M7.7 PDF to TXT (Extended)
# ---------------------------------------------------------------------------

def _extract_columns_page_text(
    page: fitz.Page,
    *,
    strip_headers_footers: bool,
    repeating_margins: set[str],
) -> str:
    mid_x = float(page.rect.width) * 0.5
    tol = float(page.rect.width) * 0.05
    blocks = page.get_text("blocks", sort=True, flags=getattr(fitz, "TEXT_DEHYPHENATE", 0))

    items: list[tuple[float, float, str, str]] = []  # (y0, x0, lane, text)
    for blk in blocks:
        if len(blk) < 7 or blk[6] != 0:
            continue
        raw_txt = str(blk[4] or "")
        if strip_headers_footers:
            if is_page_number_line(raw_txt) or normalize_margin_candidate(raw_txt) in repeating_margins:
                continue
        cleaned = clean_block_text(raw_txt, dehyphenate=True)
        if not cleaned:
            continue
        x0, y0, x1 = float(blk[0]), float(blk[1]), float(blk[2])
        if x1 <= mid_x + tol:
            lane = "left"
        elif x0 >= mid_x - tol:
            lane = "right"
        else:
            lane = "full"
        items.append((y0, x0, lane, cleaned))

    col_ys = [it[0] for it in items if it[2] in ("left", "right")]
    first_col_y = min(col_ys) if col_ys else float("inf")

    top_full = [it for it in items if it[2] == "full" and it[0] < first_col_y]
    left_col = sorted([it for it in items if it[2] == "left"], key=lambda x: (x[0], x[1]))
    right_col = sorted([it for it in items if it[2] == "right"], key=lambda x: (x[0], x[1]))
    bot_full = [it for it in items if it[2] == "full" and it[0] >= first_col_y]

    ordered = top_full + left_col + right_col + bot_full
    return "\n\n".join(it[3] for it in ordered)


def pdf_to_txt_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    page_range: str = "all",
    layout: Literal["reading", "raw", "columns"] = "reading",
    page_markers: bool = True,
    strip_headers_footers: bool = False,
    utf8_bom: bool = False,
    password: str | None = None,
) -> dict[str, Any]:
    """Extract clean UTF-8 plain text with layout mode and optional header/footer stripping."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    doc = _open_authenticated(file_path, password)
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        ctx.update_progress(25, f"Extracting text from {len(indices)} page(s)...")

        page_chunks: list[tuple[int, str]] = []
        if layout == "reading" and strip_headers_footers:
            page_chunks = extract_clean_pages(doc, indices, strip_headers_footers=True)
        elif layout == "columns":
            repeating = detect_repeating_margin_texts(doc, indices) if strip_headers_footers else set()
            for idx_pos, p_idx in enumerate(indices, start=1):
                ctx.update_progress(int(idx_pos / max(1, len(indices)) * 65) + 25, f"Sorting columns p.{p_idx + 1}...")
                txt = _extract_columns_page_text(
                    doc[p_idx],
                    strip_headers_footers=strip_headers_footers,
                    repeating_margins=repeating,
                )
                page_chunks.append((p_idx + 1, txt))
        else:
            repeating = detect_repeating_margin_texts(doc, indices) if strip_headers_footers else set()
            sort_mode = layout == "reading"
            for idx_pos, p_idx in enumerate(indices, start=1):
                ctx.update_progress(int(idx_pos / max(1, len(indices)) * 65) + 25, f"Extracting page {p_idx + 1}...")
                page = doc[p_idx]
                if strip_headers_footers:
                    blocks = page.get_text("blocks", sort=sort_mode)
                    parts: list[str] = []
                    for blk in blocks:
                        if len(blk) < 7 or blk[6] != 0:
                            continue
                        raw_txt = str(blk[4] or "")
                        if is_page_number_line(raw_txt) or normalize_margin_candidate(raw_txt) in repeating:
                            continue
                        parts.append(unicodedata.normalize("NFKC", raw_txt).replace("\xa0", " ").strip())
                    txt = "\n\n".join(p for p in parts if p)
                else:
                    txt = unicodedata.normalize("NFKC", page.get_text("text", sort=sort_mode)).replace("\xa0", " ").strip()
                page_chunks.append((p_idx + 1, txt))

        rendered_parts: list[str] = []
        for p_num, body_txt in page_chunks:
            if page_markers:
                rendered_parts.append(f"===== Page {p_num} =====\n\n{body_txt}" if body_txt else f"===== Page {p_num} =====")
            elif body_txt:
                rendered_parts.append(body_txt)

        full_text = unicodedata.normalize("NFKC", "\n\n".join(rendered_parts).strip())
        encoding = "utf-8-sig" if utf8_bom else "utf-8"
        out.write_text(full_text, encoding=encoding)

        words = len(full_text.split())
        ctx.update_progress(100, "PDF to TXT completed.")
        return {
            "output_path": str(out),
            "page_count": len(indices),
            "char_count": len(full_text),
            "word_count": words,
            "preview": full_text[:4000],
            "output_bytes": out.stat().st_size,
        }
    finally:
        doc.close()


# ---------------------------------------------------------------------------
# M7.8 PDF to EPUB (Extended)
# ---------------------------------------------------------------------------

def _mime_for_image_ext(ext: str) -> tuple[str, str]:
    e = ext.lower().lstrip(".")
    if e in ("jpg", "jpeg"):
        return ("jpg", "image/jpeg")
    if e == "webp":
        return ("webp", "image/webp")
    return ("png", "image/png")


def pdf_to_epub_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    chapter_mode: Literal["toc", "pages"] = "toc",
    pages_per_chapter: int = 10,
    include_images: bool = True,
    strip_headers_footers: bool = True,
    title: str | None = None,
    author: str | None = None,
    language: str = "en",
    password: str | None = None,
) -> dict[str, Any]:
    """Reflow PDF pages into a structured EPUB e-book with chapters, images, and TOC."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    warnings: list[str] = []

    doc = _open_authenticated(file_path, password)
    try:
        if doc.page_count < 1:
            raise ValueError("PDF has zero pages.")

        meta = doc.metadata or {}
        book_title = (title or meta.get("title") or Path(file_path).stem).strip() or Path(file_path).stem
        book_author = (author or meta.get("author") or "DM PDF Editor").strip() or "DM PDF Editor"
        chunk_size = max(1, int(pages_per_chapter))

        # Plan chapter page slices
        chapter_specs: list[tuple[str, list[int]]] = []
        if chapter_mode == "toc":
            toc_entries = [entry for entry in doc.get_toc() if entry[0] == 1]
            if not toc_entries:
                warnings.append("No level-1 bookmarks found in PDF; fell back to page-chunk chapters.")
            else:
                # Sort by 1-based start page
                starts: list[tuple[str, int]] = []
                for _lvl, ch_title, p1 in toc_entries:
                    p0 = max(0, min(doc.page_count - 1, int(p1) - 1))
                    if not starts or p0 >= starts[-1][1]:
                        starts.append(((ch_title or f"Chapter {len(starts) + 1}").strip(), p0))

                if starts and starts[0][1] > 0:
                    chapter_specs.append(("Introduction", list(range(0, starts[0][1]))))
                for idx, (ch_title, start_p) in enumerate(starts):
                    end_p = starts[idx + 1][1] if idx + 1 < len(starts) else doc.page_count
                    if end_p <= start_p:
                        end_p = start_p + 1
                    chapter_specs.append((ch_title, list(range(start_p, min(doc.page_count, end_p)))))

        if not chapter_specs:
            for i in range(0, doc.page_count, chunk_size):
                end = min(doc.page_count, i + chunk_size)
                ch_label = f"Pages {i + 1}-{end}" if end > i + 1 else f"Page {i + 1}"
                chapter_specs.append((ch_label, list(range(i, end))))

        all_indices = list(range(doc.page_count))
        repeating = detect_repeating_margin_texts(doc, all_indices) if strip_headers_footers else set()

        # Estimate global median body font size across sampled pages
        sample_sizes: list[float] = []
        for p_idx in all_indices[:25]:
            for blk in doc[p_idx].get_text("dict").get("blocks", []):
                if blk.get("type") == 0:
                    for ln in blk.get("lines", []):
                        for sp in ln.get("spans", []):
                            if str(sp.get("text", "")).strip():
                                sample_sizes.append(float(sp.get("size", 11.0)))
        body_size = statistics.median(sample_sizes) if sample_sizes else 11.0

        book = epub.EpubBook()
        book.set_identifier(f"urn:uuid:{uuid.uuid4()}")
        book.set_title(book_title)
        book.set_language((language or "en").strip()[:10])
        book.add_author(book_author)

        css_item = epub.EpubItem(
            uid="style_main",
            file_name="style/main.css",
            media_type="text/css",
            content=(
                "body{font-family:Georgia,serif;line-height:1.6;margin:5%;color:#1e293b;}\n"
                "h1,h2,h3{font-family:sans-serif;color:#0f172a;margin-top:1.2em;}\n"
                "p{margin:0.55em 0;text-align:justify;}\n"
                "img{max-width:100%;height:auto;display:block;margin:12px auto;}\n"
            ).encode("utf-8"),
        )
        book.add_item(css_item)

        chapters: list[epub.EpubHtml] = []
        image_count = 0
        total_ch = len(chapter_specs)

        for ch_idx, (ch_title, p_list) in enumerate(chapter_specs, start=1):
            ctx.update_progress(
                int((ch_idx - 1) / max(1, total_ch) * 80) + 10,
                f"Building EPUB chapter {ch_idx}/{total_ch}...",
            )
            html_parts = [f"<h1>{html.escape(ch_title)}</h1>"]

            for p_idx in p_list:
                page = doc[p_idx]
                page_dict = page.get_text("dict", sort=True)
                img_idx_on_page = 0

                for blk in page_dict.get("blocks", []):
                    btype = blk.get("type")
                    if btype == 0:
                        lines = blk.get("lines", [])
                        raw_blk = "\n".join(
                            "".join(str(sp.get("text", "")) for sp in ln.get("spans", []))
                            for ln in lines
                        )
                        if strip_headers_footers:
                            if is_page_number_line(raw_blk) or normalize_margin_candidate(raw_blk) in repeating:
                                continue
                        cleaned = clean_block_text(raw_blk, dehyphenate=True)
                        if not cleaned:
                            continue

                        max_sz = max(
                            (
                                float(sp.get("size", body_size))
                                for ln in lines
                                for sp in ln.get("spans", [])
                                if str(sp.get("text", "")).strip()
                            ),
                            default=body_size,
                        )
                        escaped = html.escape(cleaned)
                        if max_sz >= body_size * 1.35:
                            html_parts.append(f"<h2>{escaped}</h2>")
                        elif max_sz >= body_size * 1.15:
                            html_parts.append(f"<h3>{escaped}</h3>")
                        else:
                            html_parts.append(f"<p>{escaped}</p>")

                    elif btype == 1 and include_images:
                        img_bytes = blk.get("image")
                        if not img_bytes:
                            continue
                        img_idx_on_page += 1
                        ext_norm, media_type = _mime_for_image_ext(str(blk.get("ext", "png")))
                        rel_img_path = f"images/p{p_idx + 1}_{img_idx_on_page}.{ext_norm}"
                        img_item = epub.EpubItem(
                            uid=f"img_p{p_idx + 1}_{img_idx_on_page}_{image_count}",
                            file_name=rel_img_path,
                            media_type=media_type,
                            content=bytes(img_bytes),
                        )
                        book.add_item(img_item)
                        image_count += 1
                        html_parts.append(f'<img src="{rel_img_path}" alt="Figure"/>')

            ch_item = epub.EpubHtml(
                title=ch_title,
                file_name=f"chap_{ch_idx:03d}.xhtml",
                lang=(language or "en")[:10],
            )
            ch_item.content = (
                "<html><head><title>"
                + html.escape(ch_title)
                + "</title></head><body>"
                + "".join(html_parts)
                + "</body></html>"
            )
            ch_item.add_item(css_item)
            book.add_item(ch_item)
            chapters.append(ch_item)

        book.toc = tuple(
            epub.Link(ch.file_name, ch.title, f"ch_{idx}")
            for idx, ch in enumerate(chapters, start=1)
        )
        book.add_item(epub.EpubNcx())
        book.add_item(epub.EpubNav())
        book.spine = ["nav", *chapters]

        ctx.update_progress(95, "Writing EPUB package...")
        epub.write_epub(str(out), book)
        ctx.update_progress(100, "PDF to EPUB completed.")
        return {
            "output_path": str(out),
            "chapter_count": len(chapters),
            "image_count": image_count,
            "book_title": book_title,
            "warnings": warnings,
            "output_bytes": out.stat().st_size,
        }
    finally:
        doc.close()

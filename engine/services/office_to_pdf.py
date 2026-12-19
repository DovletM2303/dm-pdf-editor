"""Office-to-PDF services (Word, PowerPoint, Excel/CSV) with MS Office COM & pure-Python fallbacks."""

from __future__ import annotations

import base64
import csv
import html
import io
import json
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

import openpyxl
import pptx
import pymupdf as fitz
from docx import Document as DocxDocument
from docx.oxml.ns import qn
from docx.oxml.table import CT_Tbl
from docx.oxml.text.paragraph import CT_P
from docx.table import Table
from docx.text.paragraph import Paragraph
from pptx.enum.shapes import MSO_SHAPE_TYPE

from core.jobs import JobContext
from services.html_to_pdf_engine import render_html_to_pdf

# Serialize Office COM automation calls so hidden Office instances never contend or deadlock.
_OFFICE_COM_LOCK = threading.Lock()


def _run_office_com_subprocess(mode: str, src_abs: str, dst_abs: str, extra: dict[str, Any] | None = None) -> bool:
    """Execute optional Microsoft Office COM export in a timeout-bounded subprocess."""
    script = """
import gc, json, sys
from pathlib import Path
import pythoncom, win32com.client

cfg = json.loads(sys.argv[1])
mode, src_abs, dst_abs = cfg["mode"], cfg["src"], cfg["dst"]
pythoncom.CoInitialize()
ok = False
try:
    if mode == "word":
        word = win32com.client.DispatchEx("Word.Application")
        word.Visible = False
        word.DisplayAlerts = 0
        doc = None
        try:
            doc = word.Documents.Open(src_abs, ConfirmConversions=False, ReadOnly=True, AddToRecentFiles=False, Visible=False, NoEncodingDialog=True)
            doc.ExportAsFixedFormat(OutputFileName=dst_abs, ExportFormat=17, OpenAfterExport=False, OptimizeFor=0, CreateBookmarks=1)
        finally:
            if doc is not None:
                try: doc.Close(False)
                except Exception: pass
            try: word.Quit()
            except Exception: pass
    elif mode == "ppt":
        ppt = win32com.client.DispatchEx("PowerPoint.Application")
        pres = None
        try:
            pres = ppt.Presentations.Open(src_abs, ReadOnly=True, Untitled=False, WithWindow=False)
            pres.SaveAs(dst_abs, 32)
        finally:
            if pres is not None:
                try: pres.Close()
                except Exception: pass
            try: ppt.Quit()
            except Exception: pass
    elif mode == "excel":
        excel = win32com.client.DispatchEx("Excel.Application")
        excel.Visible = False
        excel.DisplayAlerts = False
        wb = None
        try:
            wb = excel.Workbooks.Open(src_abs, UpdateLinks=0, ReadOnly=True)
            orient_const = 2 if cfg.get("orientation") == "landscape" else 1
            for ws in wb.Worksheets:
                try:
                    ws.PageSetup.Orientation = orient_const
                    ws.PageSetup.PrintGridlines = bool(cfg.get("include_gridlines", True))
                    if cfg.get("fit_to_width", True):
                        ws.PageSetup.Zoom = False
                        ws.PageSetup.FitToPagesWide = 1
                        ws.PageSetup.FitToPagesTall = False
                except Exception:
                    pass
            wb.ExportAsFixedFormat(0, dst_abs)
        finally:
            if wb is not None:
                try: wb.Close(False)
                except Exception: pass
            try: excel.Quit()
            except Exception: pass
    ok = Path(dst_abs).exists() and Path(dst_abs).stat().st_size > 0
except Exception:
    ok = False
finally:
    gc.collect()
    pythoncom.CoUninitialize()
sys.exit(0 if ok else 2)
"""
    cfg = {"mode": mode, "src": src_abs, "dst": dst_abs, **(extra or {})}
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    with _OFFICE_COM_LOCK:
        try:
            proc = subprocess.run(
                [sys.executable, "-c", script, json.dumps(cfg)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=15,
                creationflags=creationflags,
            )
            return proc.returncode == 0 and Path(dst_abs).exists() and Path(dst_abs).stat().st_size > 0
        except (subprocess.SubprocessError, OSError):
            return False


# ---------------------------------------------------------------------------
# M6.2 Word to PDF (.doc, .docx)
# ---------------------------------------------------------------------------

def _word_com_export(src_abs: str, dst_abs: str) -> bool:
    """Export .doc/.docx to PDF using installed Microsoft Word via isolated COM subprocess."""
    return _run_office_com_subprocess("word", src_abs, dst_abs)


def _extract_docx_run_html(run: Any, doc: DocxDocument) -> str:
    """Convert a python-docx Run (text formatting, breaks, inline images) to HTML."""
    parts: list[str] = []

    # Check inline drawings inside the run XML
    blip_ns = "{http://schemas.openxmlformats.org/drawingml/2006/main}blip"
    for blip in run._element.iter(blip_ns):
        rel_id = blip.get(qn("r:embed"))
        if rel_id and rel_id in doc.part.related_parts:
            image_part = doc.part.related_parts[rel_id]
            mime = getattr(image_part, "content_type", "image/png") or "image/png"
            b64 = base64.b64encode(image_part.blob).decode("ascii")
            parts.append(
                f'<img src="data:{mime};base64,{b64}" style="max-width:100%;height:auto;margin:6px 0;" />'
            )

    # Check explicit page or line breaks
    for br in run._element.findall(qn("w:br")):
        br_type = br.get(qn("w:type"))
        if br_type == "page":
            parts.append('<div style="page-break-before: always;"></div>')
        else:
            parts.append("<br/>")

    text = run.text or ""
    if text:
        escaped = html.escape(text)
        if run.bold:
            escaped = f"<strong>{escaped}</strong>"
        if run.italic:
            escaped = f"<em>{escaped}</em>"
        if run.underline:
            escaped = f"<u>{escaped}</u>"
        parts.append(escaped)

    return "".join(parts)


def _docx_to_html(src_path: Path) -> tuple[str, list[tuple[int, str]]]:
    """Convert a .docx file to semantic UTF-8 HTML and extract heading outline tuples."""
    doc = DocxDocument(str(src_path))
    body_blocks: list[str] = []
    headings: list[tuple[int, str]] = []

    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            para = Paragraph(child, doc)
            style_name = (para.style.name if para.style else "") or ""
            inner_html = "".join(_extract_docx_run_html(r, doc) for r in para.runs)
            if not inner_html and para.text:
                inner_html = html.escape(para.text)

            align_css = ""
            if para.alignment is not None:
                align_name = str(para.alignment).lower()
                if "center" in align_name:
                    align_css = "text-align:center;"
                elif "right" in align_name:
                    align_css = "text-align:right;"
                elif "justify" in align_name:
                    align_css = "text-align:justify;"

            lower_style = style_name.lower()
            if lower_style.startswith("heading "):
                try:
                    level = max(1, min(6, int(lower_style.split()[-1])))
                except ValueError:
                    level = 2
                plain_heading = (para.text or "").strip()
                if plain_heading:
                    headings.append((level, plain_heading))
                body_blocks.append(f'<h{level} style="{align_css}">{inner_html or "&nbsp;"}</h{level}>')
            elif lower_style == "title":
                plain_title = (para.text or "").strip()
                if plain_title:
                    headings.append((1, plain_title))
                body_blocks.append(f'<h1 class="doc-title" style="{align_css}">{inner_html}</h1>')
            elif child.find(f".//{qn('w:numPr')}") is not None or "list" in lower_style:
                body_blocks.append(f'<p class="list-item" style="{align_css}">&bull; {inner_html}</p>')
            else:
                body_blocks.append(f'<p style="{align_css}">{inner_html or "&nbsp;"}</p>')

        elif isinstance(child, CT_Tbl):
            tbl = Table(child, doc)
            rows_html: list[str] = []
            for r_idx, row in enumerate(tbl.rows):
                tag = "th" if r_idx == 0 else "td"
                cells_html = []
                for cell in row.cells:
                    cell_text = "<br/>".join(
                        html.escape(p.text) for p in cell.paragraphs if p.text.strip()
                    )
                    cells_html.append(f"<{tag}>{cell_text or '&nbsp;'}</{tag}>")
                rows_html.append(f"<tr>{''.join(cells_html)}</tr>")
            body_blocks.append(f"<table><tbody>{''.join(rows_html)}</tbody></table>")

    doc_html = (
        "<!DOCTYPE html><html><head><meta charset='utf-8'><style>"
        "body{font-family:'Segoe UI',Arial,sans-serif;font-size:11pt;line-height:1.55;color:#0f172a;}"
        "h1,h2,h3,h4{color:#1e293b;margin:1.1em 0 0.45em;line-height:1.25;}"
        "h1.doc-title{font-size:20pt;border-bottom:2px solid #e2e8f0;padding-bottom:6px;}"
        "p{margin:0.35em 0;}"
        "p.list-item{padding-left:16px;}"
        "table{width:100%;border-collapse:collapse;margin:12px 0;font-size:10pt;}"
        "th,td{border:1px solid #cbd5e1;padding:6px 8px;vertical-align:top;text-align:left;}"
        "th{background:#f1f5f9;font-weight:600;}"
        "</style></head><body>"
        f"{''.join(body_blocks)}"
        "</body></html>"
    )
    return doc_html, headings


def _attach_heading_toc_if_missing(pdf_path: Path, headings: list[tuple[int, str]]) -> None:
    """Populate PDF outline bookmarks from parsed document headings when empty."""
    if not headings:
        return
    with fitz.open(str(pdf_path)) as doc:
        if doc.get_toc() or doc.page_count == 0:
            return
        toc: list[list[Any]] = []
        search_page = 0
        min_level = min(lvl for lvl, _ in headings)
        for lvl, title in headings:
            found_page = search_page
            needle = " ".join(title.split())
            if needle:
                for p_idx in range(search_page, doc.page_count):
                    page_txt = " ".join(doc[p_idx].get_text("text").replace("\xa0", " ").split())
                    if needle in page_txt:
                        found_page = p_idx
                        search_page = p_idx
                        break
            norm_lvl = max(1, (lvl - min_level) + 1)
            if toc and norm_lvl > toc[-1][0] + 1:
                norm_lvl = toc[-1][0] + 1
            toc.append([norm_lvl, title[:140], found_page + 1])
        if toc:
            doc.set_toc(toc)
            tmp_out = pdf_path.with_suffix(".toc.tmp.pdf")
            doc.save(str(tmp_out), garbage=2, deflate=True)
        else:
            return
    tmp_out.replace(pdf_path)


def word_to_pdf_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    allow_native_office: bool = True,
    page_size: str = "A4",
    margin_mm: float = 18.0,
) -> dict[str, Any]:
    """Convert .doc/.docx into a PDF using Microsoft Word COM or python-docx offline fallback."""
    src = Path(file_path)
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"Word file not found: {file_path}")
    ext = src.suffix.lower()
    if ext not in (".doc", ".docx"):
        raise ValueError(f"Unsupported Word extension '{ext}'. Expected .doc or .docx.")

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    ctx.update_progress(15, f"Preparing {src.name}...")

    engine_used = "python-docx"
    if allow_native_office:
        ctx.update_progress(35, "Exporting via Microsoft Word...")
        if _word_com_export(str(src.resolve()), str(out.resolve())):
            engine_used = "ms-word-com"

    if engine_used != "ms-word-com":
        if ext == ".doc":
            raise ValueError(
                "Legacy binary .doc files require Microsoft Word on this PC (use .docx for standalone conversion)."
            )
        ctx.update_progress(45, "Converting .docx layout offline...")
        html_doc, headings = _docx_to_html(src)
        ctx.update_progress(70, "Rendering PDF pages...")
        render_res = render_html_to_pdf(
            html_doc,
            out,
            ctx.temp_dir,
            page_size=page_size,
            orientation="portrait",
            margin_mm=margin_mm,
            base_dir=src.resolve().parent,
        )
        engine_used = f"python-docx+{render_res['renderer']}"
        _attach_heading_toc_if_missing(out, headings)

    ctx.check_cancelled()
    with fitz.open(str(out)) as pdf:
        page_count = pdf.page_count

    ctx.update_progress(100, "Word to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": page_count,
        "engine_used": engine_used,
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M6.3 PowerPoint to PDF (.ppt, .pptx)
# ---------------------------------------------------------------------------

def _ppt_com_export(src_abs: str, dst_abs: str) -> bool:
    """Export .ppt/.pptx to PDF using installed Microsoft PowerPoint via isolated COM subprocess."""
    return _run_office_com_subprocess("ppt", src_abs, dst_abs)


def _render_pptx_shape_to_page(page: fitz.Page, shape: Any, slide_w: float, slide_h: float) -> None:
    """Render an individual python-pptx shape onto a PyMuPDF slide page."""
    if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
        for sub_shape in shape.shapes:
            _render_pptx_shape_to_page(page, sub_shape, slide_w, slide_h)
        return

    left = float(getattr(shape, "left", 0) or 0) / 12700.0
    top = float(getattr(shape, "top", 0) or 0) / 12700.0
    width = float(getattr(shape, "width", 0) or 0) / 12700.0
    height = float(getattr(shape, "height", 0) or 0) / 12700.0

    x0 = max(0.0, min(slide_w - 4.0, left))
    y0 = max(0.0, min(slide_h - 4.0, top))
    x1 = max(x0 + 8.0, min(slide_w, left + max(width, 8.0)))
    y1 = max(y0 + 8.0, min(slide_h, top + max(height, 8.0)))
    rect = fitz.Rect(x0, y0, x1, y1)

    # Picture or picture placeholder
    try:
        image_obj = getattr(shape, "image", None)
        if image_obj is not None and image_obj.blob:
            page.insert_image(rect, stream=image_obj.blob, keep_proportion=True)
            return
    except ValueError:
        pass

    # Table shape
    if getattr(shape, "has_table", False):
        rows_html: list[str] = []
        for r_idx, row in enumerate(shape.table.rows):
            tag = "th" if r_idx == 0 else "td"
            cells = [
                f"<{tag}>{html.escape(c.text or '') or '&nbsp;'}</{tag}>"
                for c in row.cells
            ]
            rows_html.append(f"<tr>{''.join(cells)}</tr>")
        tbl_html = (
            "<style>table{width:100%;border-collapse:collapse;font-family:sans-serif;font-size:10pt;}"
            "th,td{border:1px solid #94a3b8;padding:4px 6px;}"
            "th{background:#e2e8f0;font-weight:bold;}</style>"
            f"<table>{''.join(rows_html)}</table>"
        )
        page.insert_htmlbox(rect, tbl_html)
        return

    # Text frame
    if getattr(shape, "has_text_frame", False):
        para_htmls: list[str] = []
        is_title = "title" in (getattr(shape, "name", "") or "").lower()
        for p in shape.text_frame.paragraphs:
            run_chunks: list[str] = []
            for r in p.runs:
                txt = html.escape(r.text or "")
                if not txt:
                    continue
                styles: list[str] = []
                if r.font.size is not None:
                    styles.append(f"font-size:{r.font.size.pt:.1f}pt;")
                elif is_title:
                    styles.append("font-size:24pt;")
                if r.font.bold or is_title:
                    styles.append("font-weight:bold;")
                if r.font.italic:
                    styles.append("font-style:italic;")
                try:
                    if r.font.color and r.font.color.rgb is not None:
                        styles.append(f"color:#{r.font.color.rgb};")
                except Exception:
                    pass
                run_chunks.append(f"<span style=\"{''.join(styles)}\">{txt}</span>")

            if not run_chunks and p.text:
                default_size = "24pt;font-weight:bold;" if is_title else "13pt;"
                run_chunks.append(
                    f"<span style=\"font-size:{default_size}\">{html.escape(p.text)}</span>"
                )
            if run_chunks:
                indent_px = (p.level or 0) * 14
                bullet = "&bull; " if (p.level or 0) > 0 else ""
                para_htmls.append(
                    f"<p style=\"margin:2px 0 6px {indent_px}px;font-family:sans-serif;font-variant-ligatures:none;line-height:1.3;color:#0f172a;\">"
                    f"{bullet}{''.join(run_chunks)}</p>"
                )

        if para_htmls:
            page.insert_htmlbox(rect, "".join(para_htmls))


def _pptx_fallback_render(src_path: Path, out_path: Path, *, include_notes: bool) -> int:
    """Render .pptx slides natively using python-pptx coordinates + PyMuPDF HTMLBoxes."""
    prs = pptx.Presentation(str(src_path))
    w_pt = float(prs.slide_width or 9144000) / 12700.0
    h_pt = float(prs.slide_height or 5143500) / 12700.0

    pdf = fitz.open()
    try:
        for idx, slide in enumerate(prs.slides, start=1):
            page = pdf.new_page(width=w_pt, height=h_pt)
            page.draw_rect(fitz.Rect(0, 0, w_pt, h_pt), color=None, fill=(0.99, 0.99, 1.0))
            for shape in slide.shapes:
                _render_pptx_shape_to_page(page, shape, w_pt, h_pt)

            if include_notes and slide.has_notes_slide:
                notes_txt = (slide.notes_slide.notes_text_frame.text or "").strip()
                if notes_txt:
                    notes_rect = fitz.Rect(28, h_pt - 84, w_pt - 28, h_pt - 14)
                    notes_html = (
                        "<div style=\"font-family:sans-serif;font-variant-ligatures:none;font-size:9pt;color:#334155;"
                        "background:#f1f5f9;border-top:1px solid #cbd5e1;padding:6px;\">"
                        f"<strong>Slide {idx} Notes:</strong> {html.escape(notes_txt)}"
                        "</div>"
                    )
                    page.insert_htmlbox(notes_rect, notes_html)

        pdf.save(str(out_path), garbage=3, deflate=True)
        return len(prs.slides)
    finally:
        pdf.close()


def powerpoint_to_pdf_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    allow_native_office: bool = True,
    include_notes: bool = False,
) -> dict[str, Any]:
    """Convert .ppt/.pptx presentation decks into PDF pages."""
    src = Path(file_path)
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"PowerPoint file not found: {file_path}")
    ext = src.suffix.lower()
    if ext not in (".ppt", ".pptx"):
        raise ValueError(f"Unsupported presentation extension '{ext}'. Expected .ppt or .pptx.")

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    ctx.update_progress(20, f"Loading {src.name}...")

    engine_used = "python-pptx"
    slide_count = 0
    if allow_native_office and not include_notes:
        ctx.update_progress(40, "Exporting via Microsoft PowerPoint...")
        if _ppt_com_export(str(src.resolve()), str(out.resolve())):
            engine_used = "ms-powerpoint-com"

    if engine_used != "ms-powerpoint-com":
        if ext == ".ppt":
            raise ValueError(
                "Legacy binary .ppt files require Microsoft PowerPoint on this PC (use .pptx for offline conversion)."
            )
        ctx.update_progress(55, "Rendering slides offline...")
        slide_count = _pptx_fallback_render(src, out, include_notes=include_notes)

    ctx.check_cancelled()
    with fitz.open(str(out)) as pdf:
        page_count = pdf.page_count
        if slide_count == 0:
            slide_count = page_count

    ctx.update_progress(100, "PowerPoint to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": page_count,
        "slide_count": slide_count,
        "engine_used": engine_used,
        "output_bytes": out.stat().st_size,
    }


# ---------------------------------------------------------------------------
# M6.4 Excel / CSV to PDF (.xls, .xlsx, .csv)
# ---------------------------------------------------------------------------

def _excel_com_export(
    src_abs: str,
    dst_abs: str,
    *,
    orientation: str,
    fit_to_width: bool,
    include_gridlines: bool,
) -> bool:
    """Export .xls/.xlsx to PDF using installed Microsoft Excel via isolated COM subprocess."""
    return _run_office_com_subprocess(
        "excel",
        src_abs,
        dst_abs,
        {
            "orientation": orientation,
            "fit_to_width": fit_to_width,
            "include_gridlines": include_gridlines,
        },
    )


def _decode_text_bytes(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16", "utf-8", "cp1254", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _spreadsheet_to_html(
    src_path: Path,
    *,
    include_gridlines: bool,
    sheet_names: list[str] | None,
) -> tuple[str, int]:
    """Convert CSV or XLSX workbook sheets into styled print-ready HTML tables."""
    ext = src_path.suffix.lower()
    sections: list[str] = []

    if ext == ".csv":
        text = _decode_text_bytes(src_path.read_bytes())
        sample = text[:4096]
        try:
            dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
        except csv.Error:
            dialect = csv.excel
        rows = list(csv.reader(io.StringIO(text), dialect=dialect))
        rows_html: list[str] = []
        for idx, row in enumerate(rows):
            tag = "th" if idx == 0 else "td"
            cells = [f"<{tag}>{html.escape(str(c))}</{tag}>" for c in row]
            rows_html.append(f"<tr>{''.join(cells)}</tr>")
        table_body = "".join(rows_html) if rows_html else "<tr><td>(Empty CSV)</td></tr>"
        sections.append(
            f"<section class='sheet'><h2>{html.escape(src_path.stem)}</h2>"
            f"<table>{table_body}</table></section>"
        )
    else:
        wb = openpyxl.load_workbook(str(src_path), data_only=True)
        try:
            target_sheets = [
                wb[name] for name in wb.sheetnames if not sheet_names or name in sheet_names
            ]
            if not target_sheets:
                raise ValueError("No matching worksheets found in workbook.")

            for ws in target_sheets:
                max_row = ws.max_row or 1
                max_col = ws.max_column or 1

                # Precompute merged cell anchor spans & skipped coordinates
                merge_anchors: dict[tuple[int, int], tuple[int, int]] = {}
                merge_skipped: set[tuple[int, int]] = set()
                for m_range in ws.merged_cells.ranges:
                    rspan = m_range.max_row - m_range.min_row + 1
                    cspan = m_range.max_col - m_range.min_col + 1
                    merge_anchors[(m_range.min_row, m_range.min_col)] = (rspan, cspan)
                    for rr in range(m_range.min_row, m_range.max_row + 1):
                        for cc in range(m_range.min_col, m_range.max_col + 1):
                            if (rr, cc) != (m_range.min_row, m_range.min_col):
                                merge_skipped.add((rr, cc))

                rows_html = []
                for r in range(1, max_row + 1):
                    cells_html: list[str] = []
                    for c in range(1, max_col + 1):
                        if (r, c) in merge_skipped:
                            continue
                        cell = ws.cell(r, c)
                        val = "" if cell.value is None else str(cell.value)
                        styles: list[str] = []
                        if cell.font and cell.font.bold:
                            styles.append("font-weight:700;")
                        if isinstance(cell.value, (int, float)):
                            styles.append("text-align:right;font-variant-numeric:tabular-nums;")
                        if (
                            cell.fill
                            and cell.fill.fill_type == "solid"
                            and cell.fill.fgColor
                            and cell.fill.fgColor.type == "rgb"
                            and cell.fill.fgColor.rgb
                            and cell.fill.fgColor.rgb != "00000000"
                        ):
                            rgb = str(cell.fill.fgColor.rgb)
                            hex_bg = rgb[2:] if len(rgb) == 8 else rgb
                            if len(hex_bg) == 6 and hex_bg.lower() != "000000":
                                styles.append(f"background:#{hex_bg};")

                        span_attrs = ""
                        if (r, c) in merge_anchors:
                            rs, cs = merge_anchors[(r, c)]
                            if rs > 1:
                                span_attrs += f" rowspan='{rs}'"
                            if cs > 1:
                                span_attrs += f" colspan='{cs}'"

                        tag = "th" if r == 1 else "td"
                        cells_html.append(
                            f"<{tag}{span_attrs} style=\"{''.join(styles)}\">"
                            f"{html.escape(val) if val else '&nbsp;'}</{tag}>"
                        )
                    rows_html.append(f"<tr>{''.join(cells_html)}</tr>")

                sections.append(
                    f"<section class='sheet'><h2>{html.escape(ws.title)}</h2>"
                    f"<table>{''.join(rows_html)}</table></section>"
                )
        finally:
            wb.close()

    border_rule = "1px solid #cbd5e1" if include_gridlines else "1px solid transparent"
    doc_html = (
        "<!DOCTYPE html><html><head><meta charset='utf-8'><style>"
        "body{font-family:'Segoe UI',Arial,sans-serif;font-size:9pt;color:#0f172a;}"
        "section.sheet{margin-bottom:18px;}"
        "section.sheet + section.sheet{page-break-before:always;}"
        "h2{font-size:12pt;margin:0 0 8px;color:#1e293b;border-bottom:1.5px solid #cbd5e1;padding-bottom:4px;}"
        "table{width:100%;border-collapse:collapse;table-layout:auto;}"
        f"th,td{{border:{border_rule};padding:4px 6px;vertical-align:middle;word-break:break-word;}}"
        "th{background:#f1f5f9;font-weight:700;text-align:left;}"
        "</style></head><body>"
        f"{''.join(sections)}"
        "</body></html>"
    )
    return doc_html, len(sections)


def excel_to_pdf_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    allow_native_office: bool = True,
    orientation: str = "landscape",
    page_size: str = "A4",
    fit_to_width: bool = True,
    include_gridlines: bool = True,
    sheet_names: list[str] | None = None,
) -> dict[str, Any]:
    """Convert .xls/.xlsx/.csv spreadsheets into clean paginated PDF tables."""
    src = Path(file_path)
    if not src.exists() or not src.is_file():
        raise FileNotFoundError(f"Spreadsheet file not found: {file_path}")
    ext = src.suffix.lower()
    if ext not in (".xls", ".xlsx", ".csv"):
        raise ValueError(f"Unsupported spreadsheet extension '{ext}'. Expected .xls, .xlsx, or .csv.")

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    ctx.update_progress(20, f"Loading {src.name}...")

    engine_used = "openpyxl" if ext != ".csv" else "csv-html"
    sheets_converted = 1

    if allow_native_office and ext in (".xls", ".xlsx") and not sheet_names:
        ctx.update_progress(40, "Exporting via Microsoft Excel...")
        if _excel_com_export(
            str(src.resolve()),
            str(out.resolve()),
            orientation=orientation,
            fit_to_width=fit_to_width,
            include_gridlines=include_gridlines,
        ):
            engine_used = "ms-excel-com"
            try:
                wb = openpyxl.load_workbook(str(src), read_only=True)
                sheets_converted = len(wb.sheetnames)
                wb.close()
            except Exception:
                pass

    if engine_used != "ms-excel-com":
        if ext == ".xls":
            raise ValueError(
                "Legacy binary .xls files require Microsoft Excel on this PC (save as .xlsx or .csv for standalone conversion)."
            )
        ctx.update_progress(50, "Formatting worksheet tables...")
        html_doc, sheets_converted = _spreadsheet_to_html(
            src,
            include_gridlines=include_gridlines,
            sheet_names=sheet_names,
        )
        ctx.update_progress(75, "Rendering spreadsheet to PDF...")
        render_res = render_html_to_pdf(
            html_doc,
            out,
            ctx.temp_dir,
            page_size=page_size,
            orientation=orientation,
            margin_mm=10.0,
        )
        engine_used = f"{engine_used}+{render_res['renderer']}"

    ctx.check_cancelled()
    with fitz.open(str(out)) as pdf:
        page_count = pdf.page_count

    ctx.update_progress(100, "Excel to PDF completed.")
    return {
        "output_path": str(out),
        "page_count": page_count,
        "sheets_converted": sheets_converted,
        "engine_used": engine_used,
        "output_bytes": out.stat().st_size,
    }

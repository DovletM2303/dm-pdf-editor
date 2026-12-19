"""Deterministic programmatic PDF fixture generators for DM PDF Editor pytest suite."""

from __future__ import annotations

import io
import os
import sys
from pathlib import Path

import pymupdf as fitz
from PIL import Image, ImageDraw
import pytest

ENGINE_DIR = Path(__file__).resolve().parents[1]
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

os.environ["DM_PDF_TEST_MODE"] = "1"
TEST_TOKEN = "dm-pdf-test-token"
os.environ["DM_PDF_SESSION_TOKEN"] = TEST_TOKEN


def _find_unicode_font() -> str | None:
    candidates = [
        Path(r"C:\Windows\Fonts\arial.ttf"),
        Path(r"C:\Windows\Fonts\segoeui.ttf"),
        Path(r"C:\Windows\Fonts\calibri.ttf"),
    ]
    for candidate in candidates:
        if candidate.exists():
            return str(candidate)
    return None


@pytest.fixture(scope="session")
def pdf_fixtures(tmp_path_factory: pytest.TempPathFactory) -> dict[str, Path]:
    """Generate all 8 core test fixture PDFs deterministically in temp storage."""
    out = tmp_path_factory.mktemp("pdf_fixtures")
    unicode_font = _find_unicode_font()

    # 1. multipage_doc.pdf (10 pages with bookmarks)
    multipage_path = out / "multipage_doc.pdf"
    doc = fitz.open()
    toc = []
    for i in range(1, 11):
        page = doc.new_page(width=595, height=842)
        page.insert_text((72, 72), f"Chapter {i}: DM PDF Editor Test Document", fontsize=16)
        page.insert_text(
            (72, 110),
            f"Body paragraph on page {i}. Verifying multi-page structure, TOC, and X-Ray.",
            fontsize=11,
        )
        if i % 3 == 1:
            toc.append([1, f"Section {i}", i])
    doc.set_toc(toc)
    doc.set_metadata({"title": "Multipage Sample", "author": "DM PDF Editor Suite"})
    doc.save(str(multipage_path))
    doc.close()

    # 2. turkish_utf8_doc.pdf (UTF-8 Turkish characters)
    turkish_path = out / "turkish_utf8_doc.pdf"
    doc = fitz.open()
    page = doc.new_page()
    turkish_sample = "Öğrenci Paketi Türkçe Karakter Testi: ç ğ ı İ ö ş ü Ç Ğ Ö Ş Ü"
    if unicode_font:
        page.insert_font(fontname="turkfont", fontfile=unicode_font)
        page.insert_text((50, 80), turkish_sample, fontname="turkfont", fontsize=14)
    else:
        page.insert_text((50, 80), turkish_sample, fontsize=14)
    doc.save(str(turkish_path))
    doc.close()

    # 3. image_heavy_doc.pdf (3 pages with uncompressed/large raster images)
    image_heavy_path = out / "image_heavy_doc.pdf"
    doc = fitz.open()
    for idx in range(3):
        page = doc.new_page(width=595, height=842)
        img = Image.new("RGB", (1400, 1100), color=(240, 244, 248))
        draw = ImageDraw.Draw(img)
        draw.rectangle([100, 100, 1300, 1000], fill=(79, 70, 229), outline=(15, 23, 42), width=8)
        draw.ellipse([350, 250, 1050, 850], fill=(224, 231, 255))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        page.insert_image(fitz.Rect(60, 100, 535, 520), stream=buf.getvalue())
    doc.save(str(image_heavy_path))
    doc.close()

    # 4. table_doc.pdf (clean tabular data)
    table_path = out / "table_doc.pdf"
    doc = fitz.open()
    page = doc.new_page()
    rows = [
        ["Course", "Credits", "Grade"],
        ["Algorithms", "4", "AA"],
        ["Operating Systems", "4", "BA"],
        ["Computer Networks", "3", "AA"],
    ]
    x0, y0 = 60, 80
    col_w, row_h = 150, 28
    for r_idx, row in enumerate(rows):
        for c_idx, cell in enumerate(row):
            rect = fitz.Rect(
                x0 + c_idx * col_w,
                y0 + r_idx * row_h,
                x0 + (c_idx + 1) * col_w,
                y0 + (r_idx + 1) * row_h,
            )
            page.draw_rect(rect, color=(0.2, 0.2, 0.2), width=0.8)
            page.insert_text((rect.x0 + 8, rect.y0 + 18), cell, fontsize=11)
    doc.save(str(table_path))
    doc.close()

    # 5. acroform_doc.pdf (interactive text + checkbox form fields)
    acroform_path = out / "acroform_doc.pdf"
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((50, 60), "Student Registration Form", fontsize=15)

    txt_widget = fitz.Widget()
    txt_widget.field_name = "student_name"
    txt_widget.field_type = fitz.PDF_WIDGET_TYPE_TEXT
    txt_widget.rect = fitz.Rect(50, 90, 300, 118)
    txt_widget.field_value = "Dovlet Mommadov"
    page.add_widget(txt_widget)

    chk_widget = fitz.Widget()
    chk_widget.field_name = "terms_accepted"
    chk_widget.field_type = fitz.PDF_WIDGET_TYPE_CHECKBOX
    chk_widget.rect = fitz.Rect(50, 140, 70, 160)
    chk_widget.field_value = True
    page.add_widget(chk_widget)
    doc.save(str(acroform_path))
    doc.close()

    # 6. watermarked_doc.pdf (annotation stamp + OCG layer)
    watermarked_path = out / "watermarked_doc.pdf"
    doc = fitz.open()
    ocg_xref = doc.add_ocg("CONFIDENTIAL_WATERMARK", on=True)
    for idx in range(2):
        page = doc.new_page()
        page.insert_text((72, 100), f"Primary contract text on page {idx + 1}.", fontsize=12)
        page.insert_text(
            (180, 420),
            "CONFIDENTIAL WATERMARK",
            fontsize=28,
            color=(0.8, 0.2, 0.2),
            oc=ocg_xref,
        )
        annot = page.add_stamp_annot(fitz.Rect(350, 60, 520, 110), stamp=0)
        annot.set_info(content="DRAFT WATERMARK")
        annot.update()
    doc.save(str(watermarked_path))
    doc.close()

    # 7. math_formula_doc.pdf (STEM formulas)
    math_path = out / "math_formula_doc.pdf"
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((72, 80), "Calculus & Linear Algebra Reference", fontsize=16)
    page.insert_text((72, 130), "Gaussian Integral: I = int(-inf..inf) exp(-x^2) dx = sqrt(pi)", fontsize=12)
    page.insert_text((72, 165), "Quadratic Formula: x = (-b +/- sqrt(b^2 - 4ac)) / (2a)", fontsize=12)
    doc.save(str(math_path))
    doc.close()

    # 8. corrupted_xref_doc.pdf (deliberately corrupted xref & startxref)
    corrupted_path = out / "corrupted_xref_doc.pdf"
    raw = bytearray(multipage_path.read_bytes())
    xref_idx = raw.rfind(b"xref")
    if xref_idx != -1:
        raw[xref_idx:] = b"xref\n0 999\nCORRUPTED_XREF_TABLE\nstartxref\n99999999\n%%EOF\n"
    corrupted_path.write_bytes(bytes(raw))

    return {
        "multipage": multipage_path,
        "turkish": turkish_path,
        "image_heavy": image_heavy_path,
        "table": table_path,
        "acroform": acroform_path,
        "watermarked": watermarked_path,
        "math": math_path,
        "corrupted": corrupted_path,
    }

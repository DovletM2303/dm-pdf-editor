"""Milestone 7 automated verification tests for all 9 Convert-from-PDF tools."""

from __future__ import annotations

import io
import json
import unicodedata
import wave
import zipfile
from pathlib import Path

import ebooklib
import httpx
import openpyxl
import pikepdf
import pymupdf as fitz
import pytest
from docx import Document as DocxDocument
from ebooklib import epub
from PIL import Image
from pptx import Presentation

from main import create_app
from tests.conftest import TEST_TOKEN


async def _run_job(
    client: httpx.AsyncClient,
    endpoint: str,
    payload: dict,
    headers: dict[str, str],
) -> dict:
    r = await client.post(endpoint, headers=headers, json=payload)
    assert r.status_code == 200, r.text
    job_id = r.json()["job_id"]

    terminal = None
    async with client.stream(
        "GET", f"/api/jobs/{job_id}/events", headers=headers
    ) as resp:
        assert resp.status_code == 200
        async for line in resp.aiter_lines():
            if line.startswith("data: "):
                evt = json.loads(line[6:])
                if evt["status"] in ("completed", "failed", "cancelled"):
                    terminal = evt
                    break
    assert terminal is not None
    return terminal


def _build_rich_fixture(tmp_path: Path) -> Path:
    """Create a 3-page PDF with headers, footers, heading, table grid, image, and TOC."""
    pdf_path = tmp_path / "m7_fixture.pdf"
    doc = fitz.open()

    png_buf = io.BytesIO()
    Image.new("RGB", (140, 90), (79, 70, 229)).save(png_buf, format="PNG")
    png_bytes = png_buf.getvalue()

    for page_num in range(1, 4):
        page = doc.new_page(width=595, height=842)
        # Repeating header & bare page number footer (within top/bottom 8%)
        page.insert_text((72, 32), "DM Course Notes", fontsize=9, fontname="helv")
        page.insert_text((292, 815), str(page_num), fontsize=9, fontname="helv")

        if page_num == 1:
            page.insert_text((72, 110), "Introduction to Numerical Methods", fontsize=22, fontname="helv")
            page.insert_text(
                (72, 155),
                "Linear systems arise in finite element approximations across engineering.",
                fontsize=11,
                fontname="helv",
            )
            page.insert_image(fitz.Rect(72, 195, 240, 305), stream=png_bytes)
        elif page_num == 2:
            page.insert_text((72, 110), "Quarterly Budget Table", fontsize=20, fontname="helv")
            # Ruled 3x3 table grid
            cols_x = [72, 220, 360, 500]
            rows_y = [150, 185, 220, 255]
            for x in cols_x:
                page.draw_line((x, rows_y[0]), (x, rows_y[-1]), width=1.0)
            for y in rows_y:
                page.draw_line((cols_x[0], y), (cols_x[-1], y), width=1.0)
            grid_data = [
                ["Category", "Amount", "Growth"],
                ["Compute", "1,250.50", "12.5%"],
                ["Storage", "340", "5%"],
            ]
            for r_i, row in enumerate(grid_data):
                for c_i, cell_txt in enumerate(row):
                    page.insert_text(
                        (cols_x[c_i] + 8, rows_y[r_i] + 22),
                        cell_txt,
                        fontsize=11,
                        fontname="helv",
                    )
        else:
            page.insert_text((72, 110), "Closing Remarks and Summary", fontsize=20, fontname="helv")
            page.insert_text(
                (72, 155),
                "Regularization guarantees stability under small perturbations of input data.",
                fontsize=11,
                fontname="helv",
            )

    doc.set_toc(
        [
            [1, "Chapter One: Overview", 1],
            [1, "Chapter Two: Budget Tables", 2],
            [1, "Chapter Three: Summary", 3],
        ]
    )
    doc.set_metadata({"title": "M7 Study Guide", "author": "Dovlet Mommadov"})
    doc.save(str(pdf_path))
    doc.close()
    return pdf_path


@pytest.mark.asyncio
async def test_pdf_to_jpg_and_png_pages_extract_zip(tmp_path: Path):
    """M7.1/M7.2: Render JPG + ZIP, transparent RGBA PNG, and extract embedded images."""
    pdf_path = _build_rich_fixture(tmp_path)
    jpg_dir = tmp_path / "jpg_out"
    png_dir = tmp_path / "png_out"
    ext_dir = tmp_path / "extracted_out"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        t_jpg = await _run_job(
            client,
            "/api/convert-from-pdf/images",
            {
                "file_path": str(pdf_path),
                "output_dir": str(jpg_dir),
                "image_format": "jpg",
                "mode": "pages",
                "dpi": 100,
                "jpeg_quality": 85,
                "make_zip": True,
            },
            headers,
        )
        t_png = await _run_job(
            client,
            "/api/convert-from-pdf/images",
            {
                "file_path": str(pdf_path),
                "output_dir": str(png_dir),
                "image_format": "png",
                "mode": "pages",
                "page_range": "1",
                "dpi": 100,
                "transparent_background": True,
            },
            headers,
        )
        t_ext = await _run_job(
            client,
            "/api/convert-from-pdf/images",
            {
                "file_path": str(pdf_path),
                "output_dir": str(ext_dir),
                "image_format": "png",
                "mode": "extract_images",
            },
            headers,
        )

    assert t_jpg["status"] == "completed", t_jpg
    assert t_jpg["result"]["image_count"] == 3
    zip_p = Path(t_jpg["result"]["zip_path"])
    assert zip_p.exists()
    with zipfile.ZipFile(zip_p, "r") as zf:
        assert len(zf.namelist()) == 3

    assert t_png["status"] == "completed", t_png
    with Image.open(t_png["result"]["output_paths"][0]) as im:
        assert im.mode == "RGBA"

    assert t_ext["status"] == "completed", t_ext
    assert t_ext["result"]["image_count"] >= 1


@pytest.mark.asyncio
async def test_pdf_to_word_pdf2docx_and_basic(tmp_path: Path):
    """M7.3: Verify both pdf2docx and built-in basic engines reconstruct valid DOCX files."""
    pdf_path = _build_rich_fixture(tmp_path)
    out_p2d = tmp_path / "word_p2d.docx"
    out_basic = tmp_path / "word_basic.docx"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        t1 = await _run_job(
            client,
            "/api/convert-from-pdf/word",
            {"file_path": str(pdf_path), "output_path": str(out_p2d), "engine": "pdf2docx"},
            headers,
        )
        t2 = await _run_job(
            client,
            "/api/convert-from-pdf/word",
            {"file_path": str(pdf_path), "output_path": str(out_basic), "engine": "basic"},
            headers,
        )

    assert t1["status"] == "completed", t1
    assert t1["result"]["engine_used"] == "pdf2docx"
    assert t2["status"] == "completed", t2
    assert t2["result"]["engine_used"] == "basic"

    d1 = DocxDocument(str(out_p2d))
    txt1 = unicodedata.normalize("NFKC", "\n".join(p.text for p in d1.paragraphs))
    assert "Numerical Methods" in txt1

    d2 = DocxDocument(str(out_basic))
    assert len(d2.tables) >= 1
    assert any(p.style and p.style.name.startswith("Heading") for p in d2.paragraphs)
    txt2 = unicodedata.normalize("NFKC", "\n".join(p.text for p in d2.paragraphs))
    assert "Regularization guarantees stability" in txt2


@pytest.mark.asyncio
async def test_pdf_to_powerpoint_editable_and_image(tmp_path: Path):
    """M7.4: Editable PPTX has native textboxes with heading; image mode has picture shapes."""
    pdf_path = _build_rich_fixture(tmp_path)
    out_edit = tmp_path / "slides_edit.pptx"
    out_img = tmp_path / "slides_img.pptx"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        t_edit = await _run_job(
            client,
            "/api/convert-from-pdf/powerpoint",
            {"file_path": str(pdf_path), "output_path": str(out_edit), "mode": "editable"},
            headers,
        )
        t_img = await _run_job(
            client,
            "/api/convert-from-pdf/powerpoint",
            {"file_path": str(pdf_path), "output_path": str(out_img), "mode": "image"},
            headers,
        )

    assert t_edit["status"] == "completed", t_edit
    assert t_edit["result"]["slide_count"] == 3
    prs_e = Presentation(str(out_edit))
    assert len(prs_e.slides) == 3
    s1_texts = unicodedata.normalize(
        "NFKC",
        "\n".join(sh.text_frame.text for sh in prs_e.slides[0].shapes if sh.has_text_frame),
    )
    assert "Introduction to Numerical Methods" in s1_texts

    assert t_img["status"] == "completed", t_img
    prs_i = Presentation(str(out_img))
    assert len(prs_i.slides) == 3
    assert any(sh.shape_type == 13 for sh in prs_i.slides[0].shapes)


@pytest.mark.asyncio
async def test_pdf_to_excel_tables_and_csv(tmp_path: Path):
    """M7.5: Extract ruled table into typed numeric Excel cells plus UTF-8 CSV."""
    pdf_path = _build_rich_fixture(tmp_path)
    out_xlsx = tmp_path / "tables.xlsx"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-from-pdf/excel",
            {
                "file_path": str(pdf_path),
                "output_path": str(out_xlsx),
                "layout": "sheet_per_table",
                "detection": "auto",
                "export_csv": True,
            },
            headers,
        )

    assert term["status"] == "completed", term
    assert term["result"]["table_count"] >= 1
    assert len(term["result"]["csv_paths"]) >= 1
    assert Path(term["result"]["csv_paths"][0]).exists()

    wb = openpyxl.load_workbook(str(out_xlsx), data_only=True)
    ws = wb.active
    values = [[ws.cell(r, c).value for c in range(1, ws.max_column + 1)] for r in range(1, ws.max_row + 1)]
    flat = [v for row in values for v in row]
    assert "Compute" in flat
    assert any(isinstance(v, (int, float)) and abs(float(v) - 1250.5) < 0.01 for v in flat)
    wb.close()


@pytest.mark.asyncio
async def test_pdf_to_pdfa_structure_and_font_embedding(tmp_path: Path):
    """M7.6: Decrypt AES input, embed fonts & sRGB ICC, set XMP PDF/A-2b, preserve text."""
    raw_pdf = _build_rich_fixture(tmp_path)
    enc_pdf = tmp_path / "aes_input.pdf"
    out_pdfa = tmp_path / "archival_pdfa2b.pdf"

    with pikepdf.open(str(raw_pdf)) as p_in:
        p_in.save(
            str(enc_pdf),
            encryption=pikepdf.Encryption(owner="o", user="u", R=6),
        )

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-from-pdf/pdfa",
            {
                "file_path": str(enc_pdf),
                "output_path": str(out_pdfa),
                "embed_missing_fonts": True,
                "password": "u",
            },
            headers,
        )

    assert term["status"] == "completed", term
    res = term["result"]
    assert res["fully_compliant"] is True, res
    assert res["fonts_embedded"] >= 1

    with pikepdf.open(str(out_pdfa)) as out_p:
        assert not out_p.is_encrypted
        intents = out_p.Root.get(pikepdf.Name.OutputIntents)
        assert intents and intents[0].get(pikepdf.Name.S) == pikepdf.Name("/GTS_PDFA1")
        with out_p.open_metadata(set_pikepdf_as_editor=False) as meta:
            assert str(meta.get("pdfaid:part")) == "2"
            assert str(meta.get("pdfaid:conformance")) == "B"

    with fitz.open(str(out_pdfa)) as fitz_out:
        p1_txt = unicodedata.normalize("NFKC", fitz_out[0].get_text("text")).replace("\xa0", " ")
        assert "Introduction to Numerical Methods" in p1_txt


@pytest.mark.asyncio
async def test_pdf_to_txt_layouts_and_header_strip(tmp_path: Path):
    """M7.7: Page markers present and repeating headers/bare page numbers stripped cleanly."""
    pdf_path = _build_rich_fixture(tmp_path)
    out_txt = tmp_path / "extracted.txt"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-from-pdf/txt",
            {
                "file_path": str(pdf_path),
                "output_path": str(out_txt),
                "layout": "reading",
                "page_markers": True,
                "strip_headers_footers": True,
            },
            headers,
        )

    assert term["status"] == "completed", term
    content = out_txt.read_text(encoding="utf-8")
    assert "===== Page 1 =====" in content
    assert "===== Page 3 =====" in content
    assert "DM Course Notes" not in content
    assert "\n2\n" not in content
    assert "Introduction to Numerical Methods" in content


@pytest.mark.asyncio
async def test_pdf_to_epub_chapters_images(tmp_path: Path):
    """M7.8: Convert PDF with TOC into EPUB preserving chapters, images, and metadata."""
    pdf_path = _build_rich_fixture(tmp_path)
    out_epub = tmp_path / "guide.epub"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-from-pdf/epub",
            {
                "file_path": str(pdf_path),
                "output_path": str(out_epub),
                "chapter_mode": "toc",
                "include_images": True,
                "strip_headers_footers": True,
            },
            headers,
        )

    assert term["status"] == "completed", term
    res = term["result"]
    assert res["chapter_count"] == 3
    assert res["image_count"] >= 1
    assert res["book_title"] == "M7 Study Guide"

    book = epub.read_epub(str(out_epub))
    titles = book.get_metadata("DC", "title")
    assert titles and titles[0][0] == "M7 Study Guide"
    img_items = list(book.get_items_of_type(ebooklib.ITEM_IMAGE))
    assert len(img_items) >= 1


@pytest.mark.asyncio
async def test_tts_preview_and_sapi_wav(tmp_path: Path):
    """M7.9a: Script preview strips headers/footers and Windows SAPI5 synthesizes WAV."""
    pdf_path = _build_rich_fixture(tmp_path)
    out_wav = tmp_path / "spoken.wav"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        prev_res = await client.post(
            "/api/convert-from-pdf/audio/preview-script",
            headers=headers,
            json={"file_path": str(pdf_path), "strip_headers_footers": True},
        )
        assert prev_res.status_code == 200, prev_res.text
        prev_json = prev_res.json()
        joined_prev = "\n".join(p["text"] for p in prev_json["pages"])
        assert "DM Course Notes" not in joined_prev
        assert prev_json["total_chars"] > 30

        term = await _run_job(
            client,
            "/api/convert-from-pdf/audio",
            {
                "output_path": str(out_wav),
                "script_text": "DM PDF Editor local voice test completed successfully.",
                "engine": "sapi",
                "rate": 1,
            },
            headers,
        )

    assert term["status"] == "completed", term
    assert term["result"]["duration_seconds"] > 0.3
    assert out_wav.exists()
    with wave.open(str(out_wav), "rb") as wf:
        assert wf.getnframes() > 0


@pytest.mark.asyncio
async def test_tts_neural_requires_consent(tmp_path: Path):
    """M7.9b: Neural TTS rejects synthesis cleanly unless allow_cloud=True."""
    out_mp3 = tmp_path / "blocked.mp3"
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-from-pdf/audio",
            {
                "output_path": str(out_mp3),
                "script_text": "Should fail offline gate",
                "engine": "neural",
                "allow_cloud": False,
            },
            headers,
        )

    assert term["status"] == "failed"
    assert "consent" in (term.get("error") or "").lower()
    assert not out_mp3.exists()


@pytest.mark.asyncio
async def test_media_endpoint_serves_and_rejects(tmp_path: Path):
    """Verify /api/convert-from-pdf/media streams valid PNGs and blocks .pdf files."""
    png_file = tmp_path / "preview.png"
    pdf_file = tmp_path / "blocked.pdf"
    Image.new("RGB", (32, 32), (16, 185, 129)).save(png_file, format="PNG")
    pdf_file.write_bytes(b"%PDF-1.4\n%%EOF\n")

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        ok_res = await client.get(
            "/api/convert-from-pdf/media",
            headers=headers,
            params={"path": str(png_file)},
        )
        assert ok_res.status_code == 200
        assert ok_res.headers["content-type"].startswith("image/png")

        bad_res = await client.get(
            "/api/convert-from-pdf/media",
            headers=headers,
            params={"path": str(pdf_file)},
        )
        assert bad_res.status_code == 400

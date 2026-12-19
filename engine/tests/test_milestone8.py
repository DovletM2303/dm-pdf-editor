"""Milestone 8 automated verification tests for PDF to Markdown & Math/Equation OCR."""

from __future__ import annotations

import io
import json
import unicodedata
from pathlib import Path

import httpx
import pymupdf as fitz
import pytest
from PIL import Image, ImageDraw, ImageFont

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


def _build_md_fixture(tmp_path: Path) -> Path:
    pdf_path = tmp_path / "md_rich.pdf"
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)

    font_path = Path(r"C:\Windows\Fonts\arial.ttf")
    if font_path.exists():
        page.insert_font(fontname="tr_sans", fontfile=str(font_path))
        fn = "tr_sans"
    else:
        fn = "helv"

    page.insert_text((72, 80), "Algorithms and Complexity Study Guide", fontsize=20, fontname=fn)
    page.insert_text(
        (72, 120),
        "Turkish UTF-8 verification: Öğrenci Çözümü ve Özet Notlar.",
        fontsize=11,
        fontname=fn,
    )

    cols_x = [72, 230, 390]
    rows_y = [155, 185, 215, 245]
    for x in cols_x:
        page.draw_line((x, rows_y[0]), (x, rows_y[-1]), width=1.0)
    for y in rows_y:
        page.draw_line((cols_x[0], y), (cols_x[-1], y), width=1.0)
    grid = [
        ["Algorithm", "Runtime"],
        ["QuickSort", "O(n log n)"],
        ["BinarySearch", "O(log n)"],
    ]
    for r_i, row in enumerate(grid):
        for c_i, cell in enumerate(row):
            page.insert_text((cols_x[c_i] + 8, rows_y[r_i] + 20), cell, fontsize=10, fontname=fn)

    buf = io.BytesIO()
    img = Image.new("RGB", (260, 140), (238, 242, 255))
    draw = ImageDraw.Draw(img)
    draw.rectangle([12, 12, 248, 128], outline=(79, 70, 229), width=4)
    img.save(buf, format="PNG")
    page.insert_image(fitz.Rect(72, 280, 332, 420), stream=buf.getvalue())

    doc.save(str(pdf_path))
    doc.close()
    return pdf_path


def _build_scanned_equation_pdf(tmp_path: Path) -> Path:
    pdf_path = tmp_path / "scanned_eq.pdf"
    img = Image.new("RGB", (700, 180), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    font_path = Path(r"C:\Windows\Fonts\arial.ttf")
    if font_path.exists():
        font = ImageFont.truetype(str(font_path), 58)
    else:
        font = ImageFont.load_default()
    draw.text((60, 55), "E = mc^2 + a", fill=(10, 15, 30), font=font)
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    doc = fitz.open()
    page = doc.new_page(width=595, height=400)
    page.insert_image(fitz.Rect(50, 60, 545, 210), stream=buf.getvalue())
    doc.save(str(pdf_path))
    doc.close()
    return pdf_path


@pytest.mark.asyncio
async def test_pdf_to_markdown_structure_tables_and_images(tmp_path: Path):
    """M8.1: Convert structured PDF to Markdown with headings, tables, Turkish text, and PNG figures."""
    pdf_path = _build_md_fixture(tmp_path)
    out_md = tmp_path / "guide.md"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/intelligence/pdf-to-markdown",
            {
                "file_path": str(pdf_path),
                "output_path": str(out_md),
                "extract_images": True,
                "image_dpi": 150,
            },
            headers,
        )

    assert term["status"] == "completed", term
    res = term["result"]
    assert out_md.exists()
    md_txt = unicodedata.normalize("NFKC", out_md.read_text(encoding="utf-8"))
    assert "Algorithms and Complexity" in md_txt
    assert "QuickSort" in md_txt
    assert res["heading_count"] >= 1
    assert res["table_count"] >= 1
    assert res["image_count"] >= 1
    assert len(res["extracted_images"]) >= 1
    assert Path(res["extracted_images"][0]).exists()
    assert f"({Path(res['images_dir']).name}/" in md_txt


@pytest.mark.asyncio
async def test_math_ocr_status_endpoint():
    """M8.2a: Status endpoint reports ONNX package state and offline fallback readiness."""
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        res = await client.get("/api/intelligence/math-ocr/status", headers=headers)

    assert res.status_code == 200
    data = res.json()
    assert data["onnx_package_installed"] is True
    assert data["offline_fallback_ready"] is True


@pytest.mark.asyncio
async def test_math_ocr_region_snip_vector_and_scanned(pdf_fixtures, tmp_path: Path):
    """M8.2b: Interactive region snip handles vector math symbols and scanned equation crops."""
    scanned_pdf = _build_scanned_equation_pdf(tmp_path)
    vector_math_pdf = pdf_fixtures["math"]

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        r_vec = await client.post(
            "/api/intelligence/math-ocr/snip",
            headers=headers,
            json={
                "file_path": str(vector_math_pdf),
                "page_number": 1,
                "rect_norm": [0.05, 0.12, 0.95, 0.35],
                "engine": "auto",
            },
        )
        assert r_vec.status_code == 200, r_vec.text
        vec_data = r_vec.json()
        assert vec_data["crop_data_url"].startswith("data:image/png;base64,")
        assert len(vec_data["latex"]) > 10
        assert (
            r"\int" in vec_data["latex"]
            or r"\sqrt" in vec_data["latex"]
            or r"\pi" in vec_data["latex"]
        )

        r_fast = await client.post(
            "/api/intelligence/math-ocr/snip",
            headers=headers,
            json={
                "file_path": str(vector_math_pdf),
                "page_number": 1,
                "rect_norm": [0.05, 0.12, 0.95, 0.35],
                "engine": "fast_text",
            },
        )
        assert r_fast.status_code == 200, r_fast.text
        assert r_fast.json()["engine_used"] == "vector-math-parser"

        r_scan = await client.post(
            "/api/intelligence/math-ocr/snip",
            headers=headers,
            json={
                "file_path": str(scanned_pdf),
                "page_number": 1,
                "rect_norm": [0.05, 0.10, 0.95, 0.58],
                "engine": "auto",
            },
        )
        assert r_scan.status_code == 200, r_scan.text
        scan_data = r_scan.json()
        assert scan_data["engine_used"] == "rapidocr-math-fallback"
        assert "mc" in scan_data["latex"].lower() or "e" in scan_data["latex"].lower()


@pytest.mark.asyncio
async def test_math_ocr_cloud_vision_requires_consent(pdf_fixtures):
    """M8.2c: Cloud Vision refinement refuses when allow_cloud=False."""
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        res = await client.post(
            "/api/intelligence/math-ocr/snip",
            headers=headers,
            json={
                "file_path": str(pdf_fixtures["math"]),
                "page_number": 1,
                "rect_norm": [0.05, 0.1, 0.95, 0.35],
                "vision_mode": "cloud",
                "allow_cloud": False,
            },
        )

    assert res.status_code == 400
    assert "consent" in res.json()["detail"].lower()


@pytest.mark.asyncio
async def test_math_ocr_full_page_document_md_and_tex(pdf_fixtures, tmp_path: Path):
    """M8.2d: Full-page STEM extractor outputs equation blocks in both .md and .tex."""
    out_md = tmp_path / "stem.md"
    out_tex = tmp_path / "stem.tex"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        t_md = await _run_job(
            client,
            "/api/intelligence/math-ocr/document",
            {
                "file_path": str(pdf_fixtures["math"]),
                "output_path": str(out_md),
                "output_format": "md",
            },
            headers,
        )
        t_tex = await _run_job(
            client,
            "/api/intelligence/math-ocr/document",
            {
                "file_path": str(pdf_fixtures["math"]),
                "output_path": str(out_tex),
                "output_format": "tex",
            },
            headers,
        )

    assert t_md["status"] == "completed", t_md
    assert t_md["result"]["equations_detected"] >= 1
    assert "$$" in out_md.read_text(encoding="utf-8")

    assert t_tex["status"] == "completed", t_tex
    assert t_tex["result"]["equations_detected"] >= 1
    tex_txt = out_tex.read_text(encoding="utf-8")
    assert r"\begin{document}" in tex_txt
    assert r"\begin{equation*}" in tex_txt


@pytest.mark.asyncio
async def test_math_ocr_export_snips(tmp_path: Path):
    """M8.2e: Exporting collected snips generates valid .tex and .md formula documents."""
    out_tex = tmp_path / "snips.tex"
    out_md = tmp_path / "snips.md"
    snips = [
        {"page_number": 1, "latex": r"E = mc^2", "label": "Energy-Mass"},
        {"page_number": 2, "latex": r"\int_0^1 x^2\,dx = \frac{1}{3}"},
    ]

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        r_tex = await client.post(
            "/api/intelligence/math-ocr/export-snips",
            headers=headers,
            json={"snips": snips, "output_path": str(out_tex), "output_format": "tex"},
        )
        r_md = await client.post(
            "/api/intelligence/math-ocr/export-snips",
            headers=headers,
            json={"snips": snips, "output_path": str(out_md), "output_format": "md"},
        )

    assert r_tex.status_code == 200
    assert r_tex.json()["snip_count"] == 2
    assert r"E = mc^2" in out_tex.read_text(encoding="utf-8")

    assert r_md.status_code == 200
    assert r_md.json()["snip_count"] == 2
    assert "$$" in out_md.read_text(encoding="utf-8")

"""Milestone 3 automated verification tests for Compress PDF, Repair PDF, and Offline OCR PDF."""

from __future__ import annotations

import io
import json
from pathlib import Path

import httpx
import numpy as np
import pikepdf
import pymupdf as fitz
import pytest
from PIL import Image, ImageDraw, ImageFont

from main import create_app
from tests.conftest import TEST_TOKEN


async def _run_job_and_wait(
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
    assert terminal is not None, "SSE stream ended without terminal state"
    assert terminal["status"] == "completed", f"Job failed: {terminal}"
    return terminal["result"]


@pytest.mark.asyncio
async def test_compress_pdf_presets_shrink_images(tmp_path):
    # Create a 3-page PDF with large 1600x1200 photographic/smooth-noise RGB PNG images
    heavy_pdf = tmp_path / "uncompressed_photos.pdf"
    doc = fitz.open()
    rng = np.random.default_rng(123)
    for page_idx in range(3):
        page = doc.new_page(width=595, height=842)
        page.insert_text((60, 50), f"Photo Page {page_idx + 1}", fontsize=14)
        # Smooth gradient + fine texture so PNG is large while JPEG compression shrinks dramatically
        y_grid, x_grid = np.mgrid[0:1200, 0:1600]
        r_ch = ((x_grid / 1600.0) * 200 + rng.integers(0, 35, (1200, 1600))).clip(0, 255).astype(np.uint8)
        g_ch = ((y_grid / 1200.0) * 200 + rng.integers(0, 35, (1200, 1600))).clip(0, 255).astype(np.uint8)
        b_ch = rng.integers(40, 110, (1200, 1600), dtype=np.uint8)
        arr = np.stack([r_ch, g_ch, b_ch], axis=-1)
        buf = io.BytesIO()
        Image.fromarray(arr, mode="RGB").save(buf, format="PNG")
        page.insert_image(fitz.Rect(60, 80, 535, 440), stream=buf.getvalue())
    doc.save(str(heavy_pdf))
    doc.close()

    original_bytes = heavy_pdf.stat().st_size
    assert original_bytes > 1_000_000

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)

    out_lossless = tmp_path / "out_lossless.pdf"
    out_standard = tmp_path / "out_standard.pdf"
    out_extreme = tmp_path / "out_extreme.pdf"

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_lossless = await _run_job_and_wait(
            client,
            "/api/optimize/compress",
            {
                "file_path": str(heavy_pdf),
                "output_path": str(out_lossless),
                "preset": "lossless",
            },
            headers,
        )
        r_std = await _run_job_and_wait(
            client,
            "/api/optimize/compress",
            {
                "file_path": str(heavy_pdf),
                "output_path": str(out_standard),
                "preset": "standard",
            },
            headers,
        )
        r_ext = await _run_job_and_wait(
            client,
            "/api/optimize/compress",
            {
                "file_path": str(heavy_pdf),
                "output_path": str(out_extreme),
                "preset": "extreme",
            },
            headers,
        )

    assert r_lossless["compressed_bytes"] <= original_bytes
    assert r_std["compressed_bytes"] < original_bytes
    assert r_std["savings_pct"] > 50.0
    assert r_ext["compressed_bytes"] < r_std["compressed_bytes"]
    assert r_std["images_recompressed"] == 3

    with fitz.open(str(out_extreme)) as check_doc:
        assert len(check_doc) == 3
        assert "Photo Page 1" in check_doc[0].get_text()


@pytest.mark.asyncio
async def test_repair_corrupted_xref_pdf(pdf_fixtures, tmp_path):
    corrupted = pdf_fixtures["corrupted"]
    repaired_out = tmp_path / "repaired_output.pdf"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_probe = await client.post(
            "/api/optimize/probe-raw",
            headers=headers,
            json={"file_path": str(corrupted)},
        )
        assert r_probe.status_code == 200
        probe_json = r_probe.json()
        assert probe_json["has_pdf_header"] is True
        assert probe_json["strict_valid"] is False

        r_repair = await _run_job_and_wait(
            client,
            "/api/optimize/repair",
            {
                "file_path": str(corrupted),
                "output_path": str(repaired_out),
                "allow_page_salvage": True,
            },
            headers,
        )

    assert r_repair["had_damage"] is True
    assert r_repair["recovered_pages"] == 10
    assert len(r_repair["repairs_applied"]) >= 1
    assert repaired_out.exists()

    # Repaired PDF must now open cleanly WITHOUT attempt_recovery
    with pikepdf.open(str(repaired_out), attempt_recovery=False) as strict_pk:
        assert len(strict_pk.pages) == 10


@pytest.mark.asyncio
async def test_offline_onnx_ocr_injects_searchable_text_and_auto_skips(tmp_path):
    # Generate a 2-page raster-only scanned PDF with zero text layer
    scanned_pdf = tmp_path / "raster_only_scan.pdf"
    ocr_out_1 = tmp_path / "ocr_searchable.pdf"
    ocr_out_2 = tmp_path / "ocr_second_pass.pdf"

    font_path = Path(r"C:\Windows\Fonts\arial.ttf")
    pil_font = (
        ImageFont.truetype(str(font_path), 46)
        if font_path.exists()
        else ImageFont.load_default()
    )

    page_texts = [
        "DM PDF Editor Offline OCR 2026",
        "Binary Search Complexity Analysis",
    ]
    doc = fitz.open()
    for text_line in page_texts:
        img = Image.new("RGB", (1400, 600), (255, 255, 255))
        draw = ImageDraw.Draw(img)
        draw.text((90, 220), text_line, fill=(15, 15, 20), font=pil_font)
        buf = io.BytesIO()
        img.save(buf, format="PNG")

        page = doc.new_page(width=595, height=255)
        page.insert_image(page.rect, stream=buf.getvalue())
    doc.save(str(scanned_pdf))
    doc.close()

    with fitz.open(str(scanned_pdf)) as check_src:
        assert check_src[0].get_text().strip() == ""
        assert check_src[1].get_text().strip() == ""

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_ocr = await _run_job_and_wait(
            client,
            "/api/optimize/ocr",
            {
                "file_path": str(scanned_pdf),
                "output_path": str(ocr_out_1),
                "page_range": "all",
                "ocr_mode": "auto_skip_text",
                "render_dpi": 200,
                "min_confidence": 0.45,
            },
            headers,
        )
        assert r_ocr["pages_ocred"] == 2
        assert r_ocr["pages_skipped_existing_text"] == 0
        assert r_ocr["total_words_recognized"] >= 6

        with fitz.open(str(ocr_out_1)) as out_doc:
            p1_txt = out_doc[0].get_text("text").lower()
            p2_txt = out_doc[1].get_text("text").lower()
            assert "offline" in p1_txt and "ocr" in p1_txt
            assert "binary" in p2_txt and "search" in p2_txt

        # Second pass with auto_skip_text must skip both already-searchable pages
        r_skip = await _run_job_and_wait(
            client,
            "/api/optimize/ocr",
            {
                "file_path": str(ocr_out_1),
                "output_path": str(ocr_out_2),
                "page_range": "all",
                "ocr_mode": "auto_skip_text",
                "render_dpi": 200,
            },
            headers,
        )
        assert r_skip["pages_skipped_existing_text"] == 2
        assert r_skip["pages_ocred"] == 0


@pytest.mark.asyncio
async def test_web_subscription_ocr_turkish_searchable_pdf_and_exports(tmp_path):
    """Verify Web AI OCR prompt generation and applying Turkish UTF-8 text to searchable PDF & exports."""
    scanned_pdf = tmp_path / "turkish_scan.pdf"
    searchable_out = tmp_path / "turkish_searchable.pdf"
    clean_out = tmp_path / "turkish_clean.pdf"
    txt_out = tmp_path / "turkish_transcript.txt"

    doc = fitz.open()
    for i in range(2):
        img = Image.new("RGB", (800, 400), (255, 255, 255))
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        page = doc.new_page(width=595, height=420)
        page.insert_image(page.rect, stream=buf.getvalue())
    doc.save(str(scanned_pdf))
    doc.close()

    turkish_reply = (
        "=== [p. 1] ===\n"
        "Kırım ateşi — öğrenci, güneş, şehir, çiğdem, İstanbul.\n\n"
        "=== [p. 2] ===\n"
        "İkinci sayfa: Türkçe karakterler (Ç, Ğ, İ, Ö, Ş, Ü) eksiksiz korundu."
    )

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        r_prep = await client.post(
            "/api/optimize/ocr/prepare-web-ocr",
            headers=headers,
            json={"file_path": str(scanned_pdf), "page_range": "all", "language": "Turkish"},
        )
        assert r_prep.status_code == 200, r_prep.text
        prep_data = r_prep.json()
        assert prep_data["page_count_included"] == 2
        assert "ç, ğ, ı, İ, ö, ş, ü" in prep_data["prompt"]

        r_pdf = await client.post(
            "/api/optimize/ocr/apply-web-text",
            headers=headers,
            json={
                "file_path": str(scanned_pdf),
                "output_path": str(searchable_out),
                "transcribed_text": turkish_reply,
                "output_format": "searchable_pdf",
            },
        )
        assert r_pdf.status_code == 200, r_pdf.text
        assert r_pdf.json()["pages_updated"] == 2

        with fitz.open(str(searchable_out)) as out_doc:
            p1_text = out_doc[0].get_text("text").replace("\xa0", " ")
            p2_text = out_doc[1].get_text("text").replace("\xa0", " ")
            assert "Kırım ateşi" in p1_text and "İstanbul" in p1_text
            assert "Türkçe karakterler" in p2_text

        r_clean = await client.post(
            "/api/optimize/ocr/apply-web-text",
            headers=headers,
            json={
                "file_path": str(scanned_pdf),
                "output_path": str(clean_out),
                "transcribed_text": turkish_reply,
                "output_format": "clean_pdf",
            },
        )
        assert r_clean.status_code == 200, r_clean.text
        assert clean_out.exists()

        r_txt = await client.post(
            "/api/optimize/ocr/apply-web-text",
            headers=headers,
            json={
                "file_path": str(scanned_pdf),
                "output_path": str(txt_out),
                "transcribed_text": turkish_reply,
                "output_format": "txt",
            },
        )
        assert r_txt.status_code == 200, r_txt.text
        assert "Kırım ateşi" in txt_out.read_text(encoding="utf-8")

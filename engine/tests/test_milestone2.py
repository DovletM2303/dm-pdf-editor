"""Milestone 2 automated verification tests for all 6 Organize PDF tools."""

from __future__ import annotations

import base64
import io
import json
import zipfile
from pathlib import Path

import httpx
import numpy as np
import pymupdf as fitz
import pytest
from PIL import Image, ImageDraw

from main import create_app
from services.organize import parse_page_ranges
from tests.conftest import TEST_TOKEN


async def _run_job_and_wait(
    client: httpx.AsyncClient,
    method_path: str,
    payload: dict,
    headers: dict[str, str],
) -> dict:
    r = await client.post(method_path, headers=headers, json=payload)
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


def test_parse_page_ranges():
    assert parse_page_ranges("", 5) == [0, 1, 2, 3, 4]
    assert parse_page_ranges("all", 4) == [0, 1, 2, 3]
    assert parse_page_ranges("odd", 5) == [0, 2, 4]
    assert parse_page_ranges("even", 5) == [1, 3]
    assert parse_page_ranges("1, 3-5, 2", 6) == [0, 2, 3, 4, 1]
    assert parse_page_ranges("5-3", 5) == [4, 3, 2]
    assert parse_page_ranges("4-end", 6) == [3, 4, 5]

    with pytest.raises(ValueError):
        parse_page_ranges("0-2", 5)
    with pytest.raises(ValueError):
        parse_page_ranges("7", 5)
    with pytest.raises(ValueError):
        parse_page_ranges("abc", 5)


@pytest.mark.asyncio
async def test_merge_pdfs_with_ranges_bookmarks_and_separators(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    out_pdf = tmp_path / "merged_output.pdf"

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        result = await _run_job_and_wait(
            client,
            "/api/organize/merge",
            {
                "items": [
                    {"file_path": str(pdf_fixtures["multipage"]), "page_range": "1-3"},
                    {"file_path": str(pdf_fixtures["turkish"]), "page_range": "all"},
                    {"file_path": str(pdf_fixtures["table"]), "page_range": "1"},
                ],
                "output_path": str(out_pdf),
                "preserve_bookmarks": True,
                "add_file_bookmarks": True,
                "insert_blank_separator": True,
            },
            headers,
        )

    # 3 + 1 (blank) + 1 + 1 (blank) + 1 = 7 pages
    assert result["total_pages"] == 7
    assert out_pdf.exists()
    with fitz.open(str(out_pdf)) as doc:
        assert len(doc) == 7
        toc = doc.get_toc()
        assert len(toc) >= 3
        assert "ç ğ ı İ" in doc[4].get_text("text").replace("\xa0", " ")


@pytest.mark.asyncio
async def test_split_pdf_all_four_modes(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        # 1. Ranges
        dir_ranges = tmp_path / "split_ranges"
        r1 = await _run_job_and_wait(
            client,
            "/api/organize/split",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "mode": "ranges",
                "output_dir": str(dir_ranges),
                "ranges_spec": "1-3, 4-7, 8-10",
            },
            headers,
        )
        assert r1["part_count"] == 3
        assert [f["page_count"] for f in r1["files"]] == [3, 4, 3]

        # 2. Every N pages
        dir_n = tmp_path / "split_every_n"
        r2 = await _run_job_and_wait(
            client,
            "/api/organize/split",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "mode": "every_n",
                "output_dir": str(dir_n),
                "every_n": 4,
            },
            headers,
        )
        assert r2["part_count"] == 3
        assert [f["page_count"] for f in r2["files"]] == [4, 4, 2]

        # 3. Bookmarks
        dir_bm = tmp_path / "split_bookmarks"
        r3 = await _run_job_and_wait(
            client,
            "/api/organize/split",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "mode": "bookmarks",
                "output_dir": str(dir_bm),
                "bookmark_level": 1,
            },
            headers,
        )
        assert r3["part_count"] == 4
        assert sum(f["page_count"] for f in r3["files"]) == 10

        # 4. Max Size MB + ZIP packaging on a genuinely heavy multi-page PDF
        heavy_pdf = tmp_path / "heavy_noise.pdf"
        hd = fitz.open()
        rng = np.random.default_rng(42)
        for _ in range(4):
            hp = hd.new_page()
            noise = rng.integers(0, 256, (600, 500, 3), dtype=np.uint8)
            buf = io.BytesIO()
            Image.fromarray(noise, "RGB").save(buf, format="JPEG", quality=92)
            hp.insert_image(fitz.Rect(40, 40, 555, 760), stream=buf.getvalue())
        hd.save(str(heavy_pdf))
        hd.close()

        zip_path = tmp_path / "split_size.zip"
        r4 = await _run_job_and_wait(
            client,
            "/api/organize/split",
            {
                "file_path": str(heavy_pdf),
                "mode": "max_size_mb",
                "package_as_zip": True,
                "output_zip_path": str(zip_path),
                "max_size_mb": 0.35,
            },
            headers,
        )
        assert r4["part_count"] >= 2
        assert zip_path.exists()
        with zipfile.ZipFile(zip_path, "r") as zf:
            assert len(zf.namelist()) == r4["part_count"]


@pytest.mark.asyncio
async def test_detect_blank_and_remove_pages(tmp_path):
    src_pdf = tmp_path / "with_blanks.pdf"
    out_pdf = tmp_path / "cleaned.pdf"

    doc = fitz.open()
    for i in range(1, 6):
        p = doc.new_page()
        if i not in (2, 4):
            p.insert_text((72, 72), f"Content on page {i}", fontsize=12)
    doc.save(str(src_pdf))
    doc.close()

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_blank = await client.post(
            "/api/organize/detect-blank-pages",
            headers=headers,
            json={"file_path": str(src_pdf)},
        )
        assert r_blank.status_code == 200
        assert r_blank.json()["blank_pages"] == [2, 4]

        r_rem = await _run_job_and_wait(
            client,
            "/api/organize/remove-pages",
            {
                "file_path": str(src_pdf),
                "output_path": str(out_pdf),
                "pages_to_remove": [2, 4],
            },
            headers,
        )
        assert r_rem["remaining_pages"] == 3
        with fitz.open(str(out_pdf)) as cleaned:
            assert len(cleaned) == 3
            assert "Content on page 1" in cleaned[0].get_text()
            assert "Content on page 3" in cleaned[1].get_text()
            assert "Content on page 5" in cleaned[2].get_text()


@pytest.mark.asyncio
async def test_extract_pages_combined_and_zip(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)

    combined_out = tmp_path / "extracted_combined.pdf"
    zip_out = tmp_path / "extracted_single.zip"

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r1 = await _run_job_and_wait(
            client,
            "/api/organize/extract-pages",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "pages_to_extract": "2, 5, 9",
                "combine_into_single_pdf": True,
                "output_path": str(combined_out),
            },
            headers,
        )
        assert r1["extracted_count"] == 3
        with fitz.open(str(combined_out)) as d1:
            assert len(d1) == 3
            assert "Chapter 2" in d1[0].get_text()
            assert "Chapter 9" in d1[2].get_text()

        r2 = await _run_job_and_wait(
            client,
            "/api/organize/extract-pages",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "pages_to_extract": [1, 4],
                "combine_into_single_pdf": False,
                "package_as_zip": True,
                "output_path": str(zip_out),
            },
            headers,
        )
        assert r2["extracted_count"] == 2
        with zipfile.ZipFile(zip_out, "r") as zf:
            assert len(zf.namelist()) == 2


@pytest.mark.asyncio
async def test_organize_pdf_reorder_rotate_duplicate_blank_and_external(
    pdf_fixtures, tmp_path
):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    out_pdf = tmp_path / "organized.pdf"

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        res = await _run_job_and_wait(
            client,
            "/api/organize/organize-pages",
            {
                "sources": [
                    {"file_path": str(pdf_fixtures["multipage"])},
                    {"file_path": str(pdf_fixtures["turkish"])},
                ],
                "operations": [
                    {"kind": "source_page", "source_index": 0, "page_number": 3, "rotation_delta": 90},
                    {"kind": "blank_page", "width_pt": 595, "height_pt": 842, "rotation_delta": 0},
                    {"kind": "source_page", "source_index": 1, "page_number": 1, "rotation_delta": 0},
                    {"kind": "source_page", "source_index": 0, "page_number": 3, "rotation_delta": 180},
                ],
                "output_path": str(out_pdf),
            },
            headers,
        )

    assert res["total_pages"] == 4
    assert res["blank_pages_added"] == 1
    assert res["sources_used"] == 2

    with fitz.open(str(out_pdf)) as out_doc:
        assert len(out_doc) == 4
        assert out_doc[0].rotation == 90
        assert out_doc[1].get_text().strip() == ""
        assert "Öğrenci Paketi" in out_doc[2].get_text().replace("\xa0", " ")
        assert out_doc[3].rotation == 180


@pytest.mark.asyncio
async def test_scan_to_pdf_deskew_magic_clean_and_wia_endpoint(tmp_path):
    # Create a skewed synthetic scanned document (rotated -7.5 deg so +7.5 deg restores it)
    w, h = 1100, 1500
    paper = Image.new("RGB", (w, h), (225, 225, 228))
    draw = ImageDraw.Draw(paper)

    # Apply uneven gray illumination gradient across paper
    arr = np.asarray(paper, dtype=np.int16)
    grad = np.linspace(-35, 10, w, dtype=np.int16)[None, :, None]
    arr = np.clip(arr + grad, 0, 255).astype(np.uint8)
    paper = Image.fromarray(arr, mode="RGB")
    draw = ImageDraw.Draw(paper)

    # Horizontal ruled text lines on clean paper
    for y in range(180, 1320, 48):
        draw.rectangle([140, y, 940, y + 8], fill=(28, 32, 42))

    # Skew by -7.5 deg and paste inside dark desk border
    skewed = paper.rotate(-7.5, resample=Image.Resampling.BICUBIC, expand=False, fillcolor=(200, 200, 205))
    framed = Image.new("RGB", (w + 80, h + 80), (25, 25, 30))
    framed.paste(skewed, (40, 40))

    scan_img_path = tmp_path / "skewed_shadow_scan.png"
    framed.save(scan_img_path)

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    out_pdf = tmp_path / "scanned_clean.pdf"
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_wia = await client.get("/api/organize/scanners", headers=headers)
        assert r_wia.status_code == 200
        assert "scanners" in r_wia.json()

        r_prev = await client.post(
            "/api/organize/scan-preview",
            headers=headers,
            json={
                "image_path": str(scan_img_path),
                "auto_deskew": True,
                "enhancement_mode": "magic_clean",
                "auto_trim_borders": True,
                "rotation": 0,
            },
        )
        assert r_prev.status_code == 200
        prev_json = r_prev.json()
        assert prev_json["enhanced_data_url"].startswith("data:image/jpeg;base64,")
        assert abs(prev_json["detected_skew_deg"] - 7.5) < 1.5

        # Test webcam capture saving
        b64_png = base64.b64encode(scan_img_path.read_bytes()).decode("ascii")
        r_cap = await client.post(
            "/api/organize/scan-capture",
            headers=headers,
            json={"data_url": f"data:image/png;base64,{b64_png}"},
        )
        assert r_cap.status_code == 200
        assert Path(r_cap.json()["file_path"]).exists()

        # Run full scan-to-pdf job
        res = await _run_job_and_wait(
            client,
            "/api/organize/scan-to-pdf",
            {
                "items": [{"image_path": str(scan_img_path)}],
                "output_path": str(out_pdf),
                "page_size": "A4",
                "default_auto_deskew": True,
                "default_enhancement_mode": "magic_clean",
                "default_auto_trim": True,
            },
            headers,
        )
        assert res["page_count"] == 1
        assert abs(res["detected_angles"][0] - 7.5) < 1.5

    # Verify output PDF page background has been whitened cleanly
    with fitz.open(str(out_pdf)) as pdf_doc:
        assert len(pdf_doc) == 1
        pix = pdf_doc[0].get_pixmap(dpi=72)
        rendered = Image.open(io.BytesIO(pix.tobytes("png"))).convert("L")
        corner_mean = float(np.asarray(rendered.crop((25, 25, 65, 65))).mean())
        assert corner_mean > 240.0

"""Milestone 4 automated verification tests for all 7 Edit PDF & Watermark tools."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
import pymupdf as fitz
import pytest
from PIL import Image, ImageDraw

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
async def test_rotate_pdf_scopes_and_overrides(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    out1 = tmp_path / "rot_odd.pdf"
    out2 = tmp_path / "rot_custom.pdf"

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r1 = await _run_job_and_wait(
            client,
            "/api/edit/rotate",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "output_path": str(out1),
                "angle_delta": 90,
                "scope": "odd",
            },
            headers,
        )
        assert r1["rotated_pages"] == 5

        with fitz.open(str(out1)) as d1:
            assert d1[0].rotation == 90
            assert d1[1].rotation == 0
            assert d1[2].rotation == 90

        r2 = await _run_job_and_wait(
            client,
            "/api/edit/rotate",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "output_path": str(out2),
                "angle_delta": 0,
                "per_page_deltas": {"2": 180, "5": 270},
            },
            headers,
        )
        assert r2["rotated_pages"] == 2
        with fitz.open(str(out2)) as d2:
            assert d2[1].rotation == 180
            assert d2[4].rotation == 270


@pytest.mark.asyncio
async def test_add_page_numbers_with_skip_cover(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    out_pdf = tmp_path / "numbered.pdf"

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        res = await _run_job_and_wait(
            client,
            "/api/edit/page-numbers",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "output_path": str(out_pdf),
                "position": "bottom-center",
                "format_template": "page_n_of_total",
                "start_number": 1,
                "skip_first_n": 1,
                "background_pill": True,
            },
            headers,
        )

    assert res["numbered_pages"] == 9
    with fitz.open(str(out_pdf)) as doc:
        p1_txt = doc[0].get_text("text").replace("\xa0", " ")
        p2_txt = doc[1].get_text("text").replace("\xa0", " ")
        p10_txt = doc[9].get_text("text").replace("\xa0", " ")
        assert "Page 1 of 9" not in p1_txt
        assert "Page 1 of 9" in p2_txt
        assert "Page 9 of 9" in p10_txt


@pytest.mark.asyncio
async def test_add_and_remove_watermark_multi_strategy(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)

    # 1. Clean PDF -> Add diagonal OCG text watermark -> Remove via OCG inspection
    wm_added = tmp_path / "with_added_wm.pdf"
    wm_cleaned = tmp_path / "cleaned_added_wm.pdf"

    # Also test image watermark creation
    wm_img = tmp_path / "wm_logo.png"
    logo = Image.new("RGBA", (180, 80), (79, 70, 229, 200))
    ImageDraw.Draw(logo).text((20, 25), "DM", fill=(255, 255, 255, 255))
    logo.save(wm_img)
    wm_img_pdf = tmp_path / "with_img_wm.pdf"

    # Fixture watermarked_doc.pdf already has Stamp annot + OCG layer + text
    fixture_cleaned = tmp_path / "cleaned_fixture_wm.pdf"

    # Also build a PDF with an XObject image watermark + standalone text watermark (no OCG)
    xo_wm_src = tmp_path / "xobject_and_text_wm.pdf"
    d_xo = fitz.open()
    for i in range(2):
        p = d_xo.new_page()
        p.insert_text((72, 90), f"Primary contract clause {i + 1}.", fontsize=12)
        p.insert_image(fitz.Rect(200, 320, 380, 400), filename=str(wm_img))
        p.insert_text((180, 500), "INTERNAL_DRAFT_STAMP", fontsize=24, color=(0.8, 0.1, 0.1))
    d_xo.save(str(xo_wm_src))
    d_xo.close()
    xo_cleaned = tmp_path / "cleaned_xo_wm.pdf"

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_add = await _run_job_and_wait(
            client,
            "/api/edit/add-watermark",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "output_path": str(wm_added),
                "watermark_type": "text",
                "text": "DO_NOT_DISTRIBUTE",
                "rotation": 45,
                "opacity": 0.28,
                "position": "center",
                "add_as_ocg": True,
            },
            headers,
        )
        assert r_add["watermarked_pages"] == 10

        r_add_img = await _run_job_and_wait(
            client,
            "/api/edit/add-watermark",
            {
                "file_path": str(pdf_fixtures["table"]),
                "output_path": str(wm_img_pdf),
                "watermark_type": "image",
                "image_path": str(wm_img),
                "position": "tiled",
                "opacity": 0.25,
            },
            headers,
        )
        assert r_add_img["watermarked_pages"] == 1

        # Inspect watermarked_doc.pdf fixture
        r_cand1 = await client.post(
            "/api/edit/watermark-candidates",
            headers=headers,
            json={"file_path": str(pdf_fixtures["watermarked"])},
        )
        assert r_cand1.status_code == 200
        c1 = r_cand1.json()
        assert len(c1["annotations"]) >= 1
        assert len(c1["ocg_layers"]) >= 1
        ocg_xrefs = [o["xref"] for o in c1["ocg_layers"]]

        r_rem1 = await _run_job_and_wait(
            client,
            "/api/edit/remove-watermark",
            {
                "file_path": str(pdf_fixtures["watermarked"]),
                "output_path": str(fixture_cleaned),
                "strip_annotations": True,
                "remove_ocg_xrefs": ocg_xrefs,
            },
            headers,
        )
        assert r_rem1["annotations_removed"] >= 2
        assert r_rem1["ocg_blocks_removed"] >= 2

        with fitz.open(str(fixture_cleaned)) as doc_f:
            assert len(list(doc_f[0].annots())) == 0
            p1 = doc_f[0].get_text("text").replace("\xa0", " ")
            assert "Primary contract text on page 1" in p1
            assert "CONFIDENTIAL WATERMARK" not in p1

        # Inspect and strip added OCG watermark from wm_added
        r_cand2 = await client.post(
            "/api/edit/watermark-candidates",
            headers=headers,
            json={"file_path": str(wm_added)},
        )
        ocg_xrefs2 = [o["xref"] for o in r_cand2.json()["ocg_layers"]]
        await _run_job_and_wait(
            client,
            "/api/edit/remove-watermark",
            {
                "file_path": str(wm_added),
                "output_path": str(wm_cleaned),
                "strip_annotations": False,
                "remove_ocg_xrefs": ocg_xrefs2,
            },
            headers,
        )
        with fitz.open(str(wm_cleaned)) as doc_w:
            t0 = doc_w[0].get_text("text").replace("\xa0", " ")
            assert "Chapter 1" in t0
            assert "DO_NOT_DISTRIBUTE" not in t0

        # Inspect and strip repeated XObject + text pattern from xo_wm_src
        r_cand3 = await client.post(
            "/api/edit/watermark-candidates",
            headers=headers,
            json={"file_path": str(xo_wm_src)},
        )
        c3 = r_cand3.json()
        xo_xrefs = [x["xref"] for x in c3["xobjects"]]
        assert len(xo_xrefs) >= 1
        r_rem3 = await _run_job_and_wait(
            client,
            "/api/edit/remove-watermark",
            {
                "file_path": str(xo_wm_src),
                "output_path": str(xo_cleaned),
                "strip_annotations": False,
                "remove_xobject_xrefs": xo_xrefs,
                "remove_text_patterns": ["INTERNAL_DRAFT_STAMP"],
            },
            headers,
        )
        assert r_rem3["xobjects_removed"] >= 2
        assert r_rem3["text_instances_removed"] >= 2
        with fitz.open(str(xo_cleaned)) as doc_x:
            assert len(doc_x[0].get_images()) == 0
            txt0 = doc_x[0].get_text("text").replace("\xa0", " ")
            assert "Primary contract clause 1" in txt0
            assert "INTERNAL_DRAFT_STAMP" not in txt0


@pytest.mark.asyncio
async def test_crop_pdf_updates_cropbox(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    out_pdf = tmp_path / "cropped.pdf"

    with fitz.open(str(pdf_fixtures["multipage"])) as orig:
        orig_w = float(orig[0].rect.width)
        orig_h = float(orig[0].rect.height)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        res = await _run_job_and_wait(
            client,
            "/api/edit/crop",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "output_path": str(out_pdf),
                "margins_pct": {"top": 0.1, "right": 0.1, "bottom": 0.1, "left": 0.1},
                "scope": "all",
            },
            headers,
        )
    assert res["cropped_pages"] == 10
    with fitz.open(str(out_pdf)) as cropped:
        assert abs(float(cropped[0].rect.width) - orig_w * 0.8) < 1.0
        assert abs(float(cropped[0].rect.height) - orig_h * 0.8) < 1.0


@pytest.mark.asyncio
async def test_wysiwyg_edit_pdf_text_replacement_and_elements(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    out_pdf = tmp_path / "wysiwyg_edited.pdf"

    stamp_img = tmp_path / "badge.png"
    Image.new("RGB", (120, 60), (79, 70, 229)).save(stamp_img)

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_blocks = await client.post(
            "/api/edit/page-text-blocks",
            headers=headers,
            json={"file_path": str(pdf_fixtures["multipage"]), "page_number": 1},
        )
        assert r_blocks.status_code == 200
        blocks = r_blocks.json()["blocks"]
        assert len(blocks) >= 1
        target_block = blocks[0]

        res = await _run_job_and_wait(
            client,
            "/api/edit/apply-edits",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "output_path": str(out_pdf),
                "text_replacements": [
                    {
                        "page_number": 1,
                        "bbox_norm": target_block["bbox_norm"],
                        "new_text": "Güncel Başlık ğüşiöç",
                        "font_size": target_block["font_size"],
                        "color_hex": "#1E293B",
                        "is_bold": True,
                    }
                ],
                "elements": [
                    {
                        "page_number": 1,
                        "kind": "text",
                        "rect_norm": [0.1, 0.35, 0.6, 0.42],
                        "text": "Added WYSIWYG Note",
                        "font_size": 14,
                        "color_hex": "#4F46E5",
                    },
                    {
                        "page_number": 1,
                        "kind": "highlight",
                        "rect_norm": [0.1, 0.45, 0.45, 0.50],
                        "fill_color": "#FDE047",
                        "opacity": 0.35,
                    },
                    {
                        "page_number": 1,
                        "kind": "rect",
                        "rect_norm": [0.1, 0.55, 0.35, 0.65],
                        "stroke_color": "#4F46E5",
                        "stroke_width": 2,
                    },
                    {
                        "page_number": 1,
                        "kind": "ellipse",
                        "rect_norm": [0.4, 0.55, 0.6, 0.65],
                        "stroke_color": "#10B981",
                        "stroke_width": 2,
                    },
                    {
                        "page_number": 1,
                        "kind": "arrow",
                        "points_norm": [[0.15, 0.72], [0.45, 0.72]],
                        "stroke_color": "#DC2626",
                        "stroke_width": 2.5,
                    },
                    {
                        "page_number": 1,
                        "kind": "ink",
                        "points_norm": [[0.5, 0.72], [0.58, 0.75], [0.68, 0.70]],
                        "stroke_color": "#0F172A",
                        "stroke_width": 2,
                    },
                    {
                        "page_number": 1,
                        "kind": "image",
                        "rect_norm": [0.7, 0.55, 0.88, 0.64],
                        "image_path": str(stamp_img),
                    },
                ],
            },
            headers,
        )

    assert res["replacements_applied"] == 1
    assert res["elements_added"] == 7
    with fitz.open(str(out_pdf)) as doc:
        p1 = doc[0].get_text("text").replace("\xa0", " ")
        assert "Güncel Başlık ğüşiöç" in p1
        assert "Added WYSIWYG Note" in p1
        assert "Chapter 1" not in p1
        assert len(doc[0].get_images()) == 1


@pytest.mark.asyncio
async def test_pdf_forms_fill_create_and_flatten(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    filled_pdf = tmp_path / "forms_filled.pdf"
    flattened_pdf = tmp_path / "forms_flattened.pdf"

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_insp = await client.post(
            "/api/edit/form-fields",
            headers=headers,
            json={"file_path": str(pdf_fixtures["acroform"])},
        )
        assert r_insp.status_code == 200
        fields = r_insp.json()["fields"]
        assert len(fields) == 2

        # Fill existing fields + create 2 new fields (unflattened)
        r_fill = await _run_job_and_wait(
            client,
            "/api/edit/apply-forms",
            {
                "file_path": str(pdf_fixtures["acroform"]),
                "output_path": str(filled_pdf),
                "field_updates": {
                    "student_name": "Updated Student",
                    "terms_accepted": False,
                },
                "new_fields": [
                    {
                        "page_number": 1,
                        "field_name": "department",
                        "field_type": "text",
                        "rect_norm": [0.1, 0.3, 0.5, 0.35],
                        "default_value": "Computer Engineering",
                    },
                    {
                        "page_number": 1,
                        "field_name": "semester",
                        "field_type": "combobox",
                        "rect_norm": [0.1, 0.38, 0.4, 0.43],
                        "choices": ["Fall", "Spring"],
                        "default_value": "Spring",
                    },
                ],
                "flatten": False,
            },
            headers,
        )
        assert r_fill["updated_fields"] == 2
        assert r_fill["created_fields"] == 2

        with fitz.open(str(filled_pdf)) as doc_u:
            widgets = {w.field_name: w.field_value for w in doc_u[0].widgets()}
            assert widgets["student_name"] == "Updated Student"
            assert widgets["department"] == "Computer Engineering"
            assert widgets["semester"] == "Spring"

        # Flatten filled PDF permanently
        r_flat = await _run_job_and_wait(
            client,
            "/api/edit/apply-forms",
            {
                "file_path": str(filled_pdf),
                "output_path": str(flattened_pdf),
                "field_updates": {},
                "new_fields": [],
                "flatten": True,
            },
            headers,
        )
        assert r_flat["flattened"] is True
        with fitz.open(str(flattened_pdf)) as doc_f:
            assert len(list(doc_f[0].widgets())) == 0
            text_flat = doc_f[0].get_text("text").replace("\xa0", " ")
            assert "Updated Student" in text_flat
            assert "Computer Engineering" in text_flat

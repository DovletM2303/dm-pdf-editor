"""Milestone 5 automated verification tests for all 5 PDF Security tools."""

from __future__ import annotations

import io
import json
from pathlib import Path

import httpx
import numpy as np
import pikepdf
import pymupdf as fitz
import pytest
from PIL import Image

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


@pytest.mark.asyncio
async def test_protect_aes256_and_unlock_pdf(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    protected_pdf = tmp_path / "protected_aes256.pdf"
    unlocked_pdf = tmp_path / "unlocked.pdf"

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        term_p = await _run_job(
            client,
            "/api/security/protect",
            {
                "file_path": str(pdf_fixtures["multipage"]),
                "output_path": str(protected_pdf),
                "user_password": "open123",
                "owner_password": "admin456",
                "allow_print": True,
                "allow_copy": False,
                "allow_modify": False,
                "allow_annotate": False,
            },
            headers,
        )
        assert term_p["status"] == "completed"
        assert term_p["result"]["algorithm"] == "AES-256 (R=6)"

        r_probe = await client.post(
            "/api/security/probe",
            headers=headers,
            json={"file_path": str(protected_pdf)},
        )
        assert r_probe.status_code == 200
        assert r_probe.json()["is_encrypted"] is True
        assert r_probe.json()["needs_open_password"] is True

        with pytest.raises(pikepdf.PasswordError):
            pikepdf.open(str(protected_pdf))

        with pikepdf.open(str(protected_pdf), password="open123") as pk:
            assert pk.encryption.R == 6
            assert pk.encryption.bits == 256
            assert pk.allow.extract is False
            assert pk.allow.print_highres is True

        # Wrong password must fail gracefully
        term_bad = await _run_job(
            client,
            "/api/security/unlock",
            {
                "file_path": str(protected_pdf),
                "output_path": str(unlocked_pdf),
                "password": "wrong",
            },
            headers,
        )
        assert term_bad["status"] == "failed"

        # Correct password unlocks cleanly
        term_ok = await _run_job(
            client,
            "/api/security/unlock",
            {
                "file_path": str(protected_pdf),
                "output_path": str(unlocked_pdf),
                "password": "open123",
            },
            headers,
        )
        assert term_ok["status"] == "completed"
        assert term_ok["result"]["was_encrypted"] is True

    with pikepdf.open(str(unlocked_pdf)) as pk_open:
        assert pk_open.is_encrypted is False
        assert len(pk_open.pages) == 10


@pytest.mark.asyncio
async def test_sign_pdf_visual_and_pkcs12_verification(pdf_fixtures, tmp_path):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    p12_path = tmp_path / "signer_cert.p12"
    signed_pdf = tmp_path / "signed_contract.pdf"

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_cert = await client.post(
            "/api/security/generate-p12",
            headers=headers,
            json={
                "output_p12_path": str(p12_path),
                "common_name": "Dovlet Mommadov",
                "passphrase": "certpass",
                "email": "dovlet@example.com",
            },
        )
        assert r_cert.status_code == 200
        assert p12_path.exists()

        term = await _run_job(
            client,
            "/api/security/sign",
            {
                "file_path": str(pdf_fixtures["table"]),
                "output_path": str(signed_pdf),
                "page_number": 1,
                "rect_norm": [0.55, 0.76, 0.90, 0.90],
                "visual_mode": "type",
                "typed_text": "D. Mommadov",
                "signer_name": "Dovlet Mommadov",
                "reason": "Academic Verification",
                "pfx_path": str(p12_path),
                "pfx_passphrase": "certpass",
            },
            headers,
        )
        assert term["status"] == "completed"
        assert term["result"]["visual_applied"] is True
        assert term["result"]["cryptographic_signed"] is True

        r_ver = await client.post(
            "/api/security/verify-signatures",
            headers=headers,
            json={"file_path": str(signed_pdf)},
        )
        assert r_ver.status_code == 200
        ver = r_ver.json()
        assert ver["signature_count"] == 1
        assert ver["signatures"][0]["intact"] is True
        assert ver["signatures"][0]["valid"] is True
        assert "Dovlet Mommadov" in ver["signatures"][0]["signer_subject"]


@pytest.mark.asyncio
async def test_permanent_redact_scrubs_text_and_pixels(tmp_path):
    src_pdf = tmp_path / "sensitive.pdf"
    redacted_pdf = tmp_path / "redacted.pdf"

    # Build PDF with sensitive email, SSN, and a dark raster image block
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    page.insert_text((60, 80), "Public Header Info", fontsize=13)
    page.insert_text(
        (60, 120),
        "Private Email: ceo@acmecorp.com | ID: 123-45-6789",
        fontsize=12,
    )
    img_buf = io.BytesIO()
    Image.new("RGB", (200, 100), (15, 20, 25)).save(img_buf, format="PNG")
    page.insert_image(fitz.Rect(60, 180, 260, 280), stream=img_buf.getvalue())
    doc.set_metadata({"author": "Secret Author", "title": "Confidential"})
    doc.save(str(src_pdf))
    doc.close()

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_find = await client.post(
            "/api/security/find-redactions",
            headers=headers,
            json={
                "file_path": str(src_pdf),
                "presets": ["emails", "id_numbers"],
                "keywords": [],
            },
        )
        assert r_find.status_code == 200
        matches = r_find.json()["matches"]
        assert len(matches) >= 2

        # Also redact inside the raster image with pure white so we can assert pixel wipe
        img_box = {
            "page_number": 1,
            "rect_norm": [60.0 / 595.0, 180.0 / 842.0, 260.0 / 595.0, 280.0 / 842.0],
        }
        term = await _run_job(
            client,
            "/api/security/redact",
            {
                "file_path": str(src_pdf),
                "output_path": str(redacted_pdf),
                "boxes": [*matches, img_box],
                "fill_color_hex": "#FFFFFF",
                "strip_metadata": True,
            },
            headers,
        )
        assert term["status"] == "completed"
        assert term["result"]["redactions_applied"] >= 3

    with fitz.open(str(redacted_pdf)) as clean:
        full_txt = clean[0].get_text("text")
        raw_json = json.dumps(clean[0].get_text("rawdict"))
        assert "Public Header Info" in full_txt.replace("\xa0", " ")
        assert "ceo@acmecorp.com" not in full_txt
        assert "123-45-6789" not in full_txt
        assert "ceo@acmecorp.com" not in raw_json
        assert "123-45-6789" not in raw_json
        assert (clean.metadata or {}).get("author", "") == ""

        # Verify image pixel region was physically wiped to white
        pix = clean[0].get_pixmap(dpi=72)
        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
        patch = arr[190:270, 70:250]
        assert float(patch.mean()) > 250.0


@pytest.mark.asyncio
async def test_compare_pdfs_text_and_visual_overlay(tmp_path):
    rev_a = tmp_path / "rev_a.pdf"
    rev_b = tmp_path / "rev_b.pdf"

    d1 = fitz.open()
    d1.new_page().insert_text((72, 72), "Page 1 Identical Clause", fontsize=12)
    d1.new_page().insert_text((72, 72), "Original Price: $100", fontsize=12)
    d1.save(str(rev_a))
    d1.close()

    d2 = fitz.open()
    d2.new_page().insert_text((72, 72), "Page 1 Identical Clause", fontsize=12)
    d2.new_page().insert_text((72, 72), "Revised Price: $250", fontsize=12)
    d2.new_page().insert_text((72, 72), "New Appendix Page 3", fontsize=12)
    d2.save(str(rev_b))
    d2.close()

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        term = await _run_job(
            client,
            "/api/security/compare",
            {"file_path_a": str(rev_a), "file_path_b": str(rev_b)},
            headers,
        )
        assert term["status"] == "completed"
        res = term["result"]
        assert res["identical"] is False
        assert res["changed_pages"] == [2, 3]
        assert res["pages"][0]["status"] == "identical"
        assert res["pages"][1]["status"] == "modified"
        assert res["pages"][2]["status"] == "added_page"

        r_ov = await client.post(
            "/api/security/compare-overlay",
            headers=headers,
            json={
                "file_path_a": str(rev_a),
                "file_path_b": str(rev_b),
                "page_number": 2,
                "dpi": 100,
            },
        )
        assert r_ov.status_code == 200
        ov = r_ov.json()
        assert ov["visual_diff_pct"] > 0
        assert ov["overlay_data_url"].startswith("data:image/png;base64,")

"""Milestone 1 automated verification tests for DM PDF Editor engine."""

from __future__ import annotations

import asyncio
import json

import pymupdf as fitz
import httpx
import pikepdf
import pytest

from main import create_app
from tests.conftest import TEST_TOKEN


def test_fixtures_generated_accurately(pdf_fixtures):
    assert len(pdf_fixtures) == 8
    for name, path in pdf_fixtures.items():
        assert path.exists(), f"Missing fixture: {name}"
        assert path.stat().st_size > 0, f"Empty fixture: {name}"

    with fitz.open(str(pdf_fixtures["multipage"])) as doc:
        assert len(doc) == 10
        assert len(doc.get_toc()) >= 3

    with fitz.open(str(pdf_fixtures["turkish"])) as doc:
        extracted = doc[0].get_text("text")
        for ch in ["ç", "ğ", "ı", "İ", "ö", "ş", "ü", "Ç", "Ğ", "Ö", "Ş", "Ü"]:
            assert ch in extracted

    with fitz.open(str(pdf_fixtures["acroform"])) as doc:
        widgets = list(doc[0].widgets())
        assert len(widgets) == 2

    with fitz.open(str(pdf_fixtures["watermarked"])) as doc:
        ocgs = doc.get_ocgs()
        assert any("CONFIDENTIAL_WATERMARK" in str(v.get("name", "")) for v in ocgs.values())
        assert len(list(doc[0].annots())) >= 1

    with pytest.raises(pikepdf.PdfError):
        pikepdf.open(str(pdf_fixtures["corrupted"]), attempt_recovery=False)


@pytest.mark.asyncio
async def test_bearer_auth_enforced(pdf_fixtures):
    app = create_app(session_token=TEST_TOKEN)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_unauth = await client.get("/health")
        assert r_unauth.status_code == 401

        r_bad = await client.post(
            "/api/pdf/inspect",
            headers={"Authorization": "Bearer wrong-token"},
            json={"file_path": str(pdf_fixtures["multipage"])},
        )
        assert r_bad.status_code == 401

        r_ok = await client.get(
            "/health", headers={"Authorization": f"Bearer {TEST_TOKEN}"}
        )
        assert r_ok.status_code == 200
        assert r_ok.json()["engine"] == "dm-pdf-editor"


@pytest.mark.asyncio
async def test_inspect_and_stream_pdf(pdf_fixtures):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_inspect = await client.post(
            "/api/pdf/inspect",
            headers=headers,
            json={"file_path": str(pdf_fixtures["acroform"])},
        )
        assert r_inspect.status_code == 200
        data = r_inspect.json()
        assert data["page_count"] == 1
        assert data["has_acroform"] is True
        assert data["form_field_count"] == 2

        r_stream = await client.get(
            "/api/pdf/stream",
            headers=headers,
            params={"path": str(pdf_fixtures["multipage"])},
        )
        assert r_stream.status_code == 200
        assert r_stream.content.startswith(b"%PDF-")


@pytest.mark.asyncio
async def test_xray_job_sse_stream_and_cleanup(pdf_fixtures):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_start = await client.post(
            "/api/jobs/xray",
            headers=headers,
            json={"file_path": str(pdf_fixtures["watermarked"]), "step_delay_ms": 0},
        )
        assert r_start.status_code == 200
        job_id = r_start.json()["job_id"]

        events = []
        async with client.stream(
            "GET", f"/api/jobs/{job_id}/events", headers=headers
        ) as response:
            assert response.status_code == 200
            async for line in response.aiter_lines():
                if line.startswith("data: "):
                    payload = json.loads(line[6:])
                    events.append(payload)
                    if payload["status"] in ("completed", "failed", "cancelled"):
                        break

        assert events[-1]["status"] == "completed"
        assert events[-1]["progress"] == 100
        result = events[-1]["result"]
        assert result["page_count"] == 2
        assert result["ocg_layer_count"] >= 1
        assert len(result["watermark_hints"]) >= 2
        assert not app.state.temp_manager.get_job_dir(job_id).exists()


@pytest.mark.asyncio
async def test_xray_job_midflight_cancellation(pdf_fixtures):
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        r_start = await client.post(
            "/api/jobs/xray",
            headers=headers,
            json={"file_path": str(pdf_fixtures["multipage"]), "step_delay_ms": 60},
        )
        assert r_start.status_code == 200
        job_id = r_start.json()["job_id"]

        # Let worker enter page loop briefly, then cancel mid-flight
        await asyncio.sleep(0.08)
        r_cancel = await client.post(f"/api/jobs/{job_id}/cancel", headers=headers)
        assert r_cancel.status_code == 200

        terminal = None
        async with client.stream(
            "GET", f"/api/jobs/{job_id}/events", headers=headers
        ) as response:
            async for line in response.aiter_lines():
                if line.startswith("data: "):
                    payload = json.loads(line[6:])
                    if payload["status"] in ("completed", "failed", "cancelled"):
                        terminal = payload
                        break

        assert terminal is not None
        assert terminal["status"] == "cancelled"
        assert not app.state.temp_manager.get_job_dir(job_id).exists()

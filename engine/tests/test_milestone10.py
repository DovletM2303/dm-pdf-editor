"""Milestone 10 hardening & stress tests: 520-page PDFs, Unicode paths, error edge cases & temp cleanup."""

from __future__ import annotations

import json
import os
from pathlib import Path

import httpx
import pymupdf as fitz
import pytest

from core.temp_manager import TempWorkspaceManager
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


def _build_520_page_pdf(out_path: Path) -> Path:
    doc = fitz.open()
    toc: list[list] = []
    for i in range(1, 521):
        page = doc.new_page(width=595, height=842)
        page.insert_text(
            (72, 72),
            f"Section {i}: DM PDF Studio Stress Benchmark",
            fontsize=14,
            fontname="helv",
        )
        page.insert_text(
            (72, 110),
            (
                f"Page {i} of 520. Performance evaluation validates memory streaming, "
                "chunked splits, rotation filters, and offline summarization."
            ),
            fontsize=10,
            fontname="helv",
        )
        if i in (1, 101, 201, 301, 401, 501):
            toc.append([1, f"Part starting page {i}", i])
    doc.set_toc(toc)
    doc.set_metadata({"title": "520-Page Stress Fixture", "author": "DM PDF Editor"})
    doc.save(str(out_path))
    doc.close()
    return out_path


@pytest.mark.asyncio
async def test_520_page_stress_suite(tmp_path: Path):
    """Verify inspect, 100-page split, odd-page rotate, TXT export, and offline summarize on 520 pages."""
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    big_pdf = _build_520_page_pdf(tmp_path / "stress_520_pages.pdf")

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://127.0.0.1",
    ) as client:
        # 1. Inspect 520 pages
        r_inspect = await client.post(
            "/api/pdf/inspect",
            headers=headers,
            json={"file_path": str(big_pdf)},
        )
        assert r_inspect.status_code == 200, r_inspect.text
        assert r_inspect.json()["page_count"] == 520

        # 2. Split every 100 pages -> 6 output chunks totaling 520 pages
        split_dir = tmp_path / "split_out"
        split_dir.mkdir(parents=True, exist_ok=True)
        res_split = await _run_job(
            client,
            "/api/organize/split",
            {
                "file_path": str(big_pdf),
                "mode": "every_n",
                "every_n": 100,
                "output_dir": str(split_dir),
            },
            headers,
        )
        assert res_split["status"] == "completed", res_split
        split_files = sorted(split_dir.glob("*.pdf"))
        assert len(split_files) == 6
        total_split_pages = 0
        for sf in split_files:
            with fitz.open(str(sf)) as d:
                total_split_pages += len(d)
        assert total_split_pages == 520

        # 3. Rotate odd pages by 90 deg
        rotated_pdf = tmp_path / "stress_rotated_odd.pdf"
        res_rot = await _run_job(
            client,
            "/api/edit/rotate",
            {
                "file_path": str(big_pdf),
                "output_path": str(rotated_pdf),
                "angle_delta": 90,
                "scope": "odd",
            },
            headers,
        )
        assert res_rot["status"] == "completed", res_rot
        with fitz.open(str(rotated_pdf)) as d:
            assert len(d) == 520
            assert d[0].rotation == 90
            assert d[1].rotation == 0
            assert d[518].rotation == 90
            assert d[519].rotation == 0

        # 4. Extract TXT across 520 pages
        txt_out = tmp_path / "stress_520.txt"
        res_txt = await _run_job(
            client,
            "/api/convert-from-pdf/txt",
            {
                "file_path": str(big_pdf),
                "output_path": str(txt_out),
                "page_markers": True,
            },
            headers,
        )
        assert res_txt["status"] == "completed", res_txt
        txt_content = txt_out.read_text(encoding="utf-8")
        assert "Section 1:" in txt_content
        assert "Section 520:" in txt_content

        # 5. Offline AI Summarizer over 520 pages (sampled safely without cloud)
        res_sum = await _run_job(
            client,
            "/api/intelligence/summarize",
            {
                "file_path": str(big_pdf),
                "style": "executive",
                "max_points": 8,
                "ai_config": {
                    "ai_mode": "offline",
                    "cloud_consent_granted": False,
                    "prefer_provider": "offline_builtin",
                },
            },
            headers,
        )
        assert res_sum["status"] == "completed", res_sum
        assert res_sum["result"]["engine_used"] == "offline-builtin"
        assert len(res_sum["result"]["summary_markdown"]) > 40


@pytest.mark.asyncio
async def test_unicode_paths_and_security_roundtrip(
    tmp_path: Path, pdf_fixtures: dict[str, Path]
):
    """Verify non-ASCII Turkish/Unicode paths with punctuation work across inspect, rotate, protect, and unlock."""
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}

    src_bytes = pdf_fixtures["turkish"].read_bytes()
    unicode_dir = tmp_path / "Türkçe Belgeler — [2026]"
    unicode_dir.mkdir(parents=True, exist_ok=True)
    unicode_pdf = unicode_dir / "Rapor (İstanbul & Öğrenci).pdf"
    unicode_pdf.write_bytes(src_bytes)

    rotated_out = unicode_dir / "Döndürülmüş — (Çıktı).pdf"
    protected_out = unicode_dir / "Korumalı [Şifreli].pdf"
    unlocked_out = unicode_dir / "Açılmış — Final.pdf"

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://127.0.0.1",
    ) as client:
        r_insp = await client.post(
            "/api/pdf/inspect",
            headers=headers,
            json={"file_path": str(unicode_pdf)},
        )
        assert r_insp.status_code == 200, r_insp.text
        assert r_insp.json()["page_count"] >= 1

        res_rot = await _run_job(
            client,
            "/api/edit/rotate",
            {
                "file_path": str(unicode_pdf),
                "output_path": str(rotated_out),
                "angle_delta": 90,
                "scope": "all",
            },
            headers,
        )
        assert res_rot["status"] == "completed", res_rot
        assert rotated_out.exists()

        res_prot = await _run_job(
            client,
            "/api/security/protect",
            {
                "file_path": str(rotated_out),
                "output_path": str(protected_out),
                "user_password": "sifre-2026",
                "owner_password": "owner-2026",
            },
            headers,
        )
        assert res_prot["status"] == "completed", res_prot

        res_unlock = await _run_job(
            client,
            "/api/security/unlock",
            {
                "file_path": str(protected_out),
                "output_path": str(unlocked_out),
                "password": "sifre-2026",
            },
            headers,
        )
        assert res_unlock["status"] == "completed", res_unlock
        with fitz.open(str(unlocked_out)) as d:
            assert not d.needs_pass
            assert d[0].rotation == 90


@pytest.mark.asyncio
async def test_error_edge_cases_never_500(
    tmp_path: Path, pdf_fixtures: dict[str, Path]
):
    """Missing files, zero-byte files, and wrong passwords return structured client/job errors, never 500."""
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}

    missing_path = tmp_path / "does_not_exist.pdf"
    zero_byte_path = tmp_path / "empty_corrupt.pdf"
    zero_byte_path.write_bytes(b"")

    encrypted_path = tmp_path / "encrypted_fixture.pdf"
    with fitz.open(str(pdf_fixtures["multipage"])) as d:
        d.save(
            str(encrypted_path),
            encryption=fitz.PDF_ENCRYPT_AES_256,
            user_pw="correct-secret-2026",
            owner_pw="owner-secret-2026",
        )

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://127.0.0.1",
    ) as client:
        # Missing file on inspect -> 404
        r_missing = await client.post(
            "/api/pdf/inspect",
            headers=headers,
            json={"file_path": str(missing_path)},
        )
        assert r_missing.status_code == 404

        # Zero-byte corrupt file on inspect -> 400
        r_zero = await client.post(
            "/api/pdf/inspect",
            headers=headers,
            json={"file_path": str(zero_byte_path)},
        )
        assert r_zero.status_code == 400

        # Encrypted PDF with wrong password -> never 500
        r_wrong_pw = await client.post(
            "/api/pdf/inspect",
            headers=headers,
            json={
                "file_path": str(encrypted_path),
                "password": "definitely-wrong-password",
            },
        )
        assert r_wrong_pw.status_code < 500
        if r_wrong_pw.status_code == 200:
            assert r_wrong_pw.json().get("is_encrypted") is True

        # Unlock job with wrong password -> graceful failed SSE event
        res_bad_pw_job = await _run_job(
            client,
            "/api/security/unlock",
            {
                "file_path": str(encrypted_path),
                "output_path": str(tmp_path / "bad_unlock.pdf"),
                "password": "definitely-wrong-password",
            },
            headers,
        )
        assert res_bad_pw_job["status"] == "failed"
        assert res_bad_pw_job.get("error")

        # Job endpoint on zero-byte PDF -> graceful "failed" SSE event with message
        res_bad_job = await _run_job(
            client,
            "/api/edit/rotate",
            {
                "file_path": str(zero_byte_path),
                "output_path": str(tmp_path / "should_not_exist.pdf"),
                "angle_delta": 90,
                "scope": "all",
            },
            headers,
        )
        assert res_bad_job["status"] == "failed"
        assert res_bad_job.get("error")


def test_temp_workspace_manager_hygiene():
    """Verify per-job staging directories are created and removed cleanly."""
    mgr = TempWorkspaceManager(root_name=f"dm_pdf_test_hygiene_{os.getpid()}")
    job_dir = mgr.create_job_dir("job-alpha")
    sample = job_dir / "temp.bin"
    sample.write_bytes(b"scratch")
    assert sample.exists()

    mgr.cleanup_job_dir("job-alpha")
    assert not job_dir.exists()

    mgr.create_job_dir("job-beta")
    mgr.cleanup_all()
    assert not mgr.root.exists()

"""Milestone 9 automated verification tests: Hybrid AI gate, Summarizer, Translate PDF, Flashcards & Quiz."""

from __future__ import annotations

import io
import json
import unicodedata
import zipfile
from pathlib import Path

import httpx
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


def _build_study_pdf(tmp_path: Path) -> Path:
    pdf_path = tmp_path / "study_pack.pdf"
    doc = fitz.open()

    png_buf = io.BytesIO()
    Image.new("RGB", (140, 80), (79, 70, 229)).save(png_buf, format="PNG")
    png_bytes = png_buf.getvalue()

    p1 = doc.new_page()
    p1.insert_text((72, 72), "Executive Summary & Introduction", fontsize=18, fontname="helv")
    p1.insert_text(
        (72, 115),
        "Merge Sort: A divide-and-conquer sorting algorithm guaranteeing O(n log n) worst-case runtime.",
        fontsize=11,
        fontname="helv",
    )
    p1.insert_text(
        (72, 150),
        "Hash Table is a dictionary structure providing amortized constant-time lookups via hashing.",
        fontsize=11,
        fontname="helv",
    )
    p1.insert_image(fitz.Rect(72, 195, 220, 280), stream=png_bytes)

    p2 = doc.new_page()
    p2.insert_text((72, 72), "Graph Traversal & Dynamic Programming", fontsize=18, fontname="helv")
    p2.insert_text(
        (72, 115),
        "Dijkstra Algorithm: Computes single-source shortest paths on graphs with non-negative edge weights.",
        fontsize=11,
        fontname="helv",
    )
    p2.insert_text(
        (72, 150),
        "Memoization means caching overlapping subproblem solutions to avoid redundant recursive work.",
        fontsize=11,
        fontname="helv",
    )

    p3 = doc.new_page()
    p3.insert_text((72, 72), "Conclusion & Optimization Results", fontsize=18, fontname="helv")
    p3.insert_text(
        (72, 115),
        "Dynamic Programming solves optimization problems by combining optimal substructure decisions.",
        fontsize=11,
        fontname="helv",
    )
    p3.insert_text(
        (72, 150),
        "Binary Search reduces sorted search intervals by half at every step.",
        fontsize=11,
        fontname="helv",
    )

    doc.set_toc(
        [
            [1, "Sorting & Hashing", 1],
            [1, "Graphs & Memoization", 2],
            [1, "Conclusion", 3],
        ]
    )
    doc.set_metadata({"title": "Algorithms Study Pack"})
    doc.save(str(pdf_path))
    doc.close()
    return pdf_path


@pytest.mark.asyncio
async def test_ai_provider_privacy_gate_and_offline_default(tmp_path: Path):
    """M9.1: Cloud AI is blocked unless hybrid mode + explicit consent + API key are all set."""
    pdf_path = _build_study_pdf(tmp_path)
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        probe_res = await client.post(
            "/api/intelligence/ai/probe",
            headers=headers,
            json={"ai_mode": "offline", "prefer_provider": "offline_builtin"},
        )
        assert probe_res.status_code == 200
        assert probe_res.json()["active_tier"] == "offline_builtin"
        assert probe_res.json()["cloud_consented"] is False

        # Offline mode + cloud request -> blocked
        t1 = await _run_job(
            client,
            "/api/intelligence/summarize",
            {
                "file_path": str(pdf_path),
                "ai_config": {"ai_mode": "offline", "prefer_provider": "cloud"},
            },
            headers,
        )
        assert t1["status"] == "failed"
        assert "consent" in (t1.get("error") or "").lower()

        # Hybrid + key present, but consent=False -> still blocked
        t2 = await _run_job(
            client,
            "/api/intelligence/summarize",
            {
                "file_path": str(pdf_path),
                "ai_config": {
                    "ai_mode": "hybrid",
                    "cloud_consent_granted": False,
                    "cloud_api_key": "fake-key-should-never-run",
                    "prefer_provider": "cloud",
                },
            },
            headers,
        )
        assert t2["status"] == "failed"
        assert "consent" in (t2.get("error") or "").lower()


@pytest.mark.asyncio
async def test_ai_summarizer_styles_citations_and_export(tmp_path: Path):
    """M9.2: Summarizer produces cited Markdown across all 4 styles and exports .md/.pdf."""
    pdf_path = _build_study_pdf(tmp_path)
    out_md = tmp_path / "summary.md"
    out_pdf = tmp_path / "summary.pdf"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    last_md = ""

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        for style in ("executive", "bullets", "chapters", "study_notes"):
            term = await _run_job(
                client,
                "/api/intelligence/summarize",
                {
                    "file_path": str(pdf_path),
                    "style": style,
                    "max_points": 6,
                    "ai_config": {"ai_mode": "offline", "prefer_provider": "offline_builtin"},
                },
                headers,
            )
            assert term["status"] == "completed", term
            res = term["result"]
            assert res["engine_used"] == "offline-builtin"
            assert len(res["cited_pages"]) >= 2
            assert "[p." in res["summary_markdown"]
            last_md = res["summary_markdown"]

        r_md = await client.post(
            "/api/intelligence/summarize/export",
            headers=headers,
            json={
                "summary_markdown": last_md,
                "output_path": str(out_md),
                "output_format": "md",
            },
        )
        assert r_md.status_code == 200
        assert out_md.exists() and "[p." in out_md.read_text(encoding="utf-8")

        r_pdf = await client.post(
            "/api/intelligence/summarize/export",
            headers=headers,
            json={
                "summary_markdown": last_md,
                "output_path": str(out_pdf),
                "output_format": "pdf",
            },
        )
        assert r_pdf.status_code == 200
        assert out_pdf.exists()
        with fitz.open(str(out_pdf)) as sum_pdf:
            assert sum_pdf.page_count >= 1


@pytest.mark.asyncio
async def test_translate_pdf_layout_preserving_and_bilingual_md(tmp_path: Path):
    """M9.3: Layout-preserving translation keeps embedded images and produces bilingual MD."""
    pdf_path = _build_study_pdf(tmp_path)
    out_pdf = tmp_path / "translated_tr.pdf"
    out_md = tmp_path / "bilingual_tr.md"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        t_pdf = await _run_job(
            client,
            "/api/intelligence/translate",
            {
                "file_path": str(pdf_path),
                "output_path": str(out_pdf),
                "target_language": "Turkish",
                "output_mode": "pdf",
                "ai_config": {"ai_mode": "offline", "prefer_provider": "offline_builtin"},
            },
            headers,
        )
        assert t_pdf["status"] == "completed", t_pdf
        assert t_pdf["result"]["blocks_translated"] >= 4
        assert out_pdf.exists()

        with fitz.open(str(out_pdf)) as tr_doc:
            assert tr_doc.page_count == 3
            assert len(tr_doc[0].get_images()) >= 1  # Embedded image preserved!
            p1_txt = unicodedata.normalize("NFKC", tr_doc[0].get_text("text")).replace("\xa0", " ")
            assert "Yönetici Özeti" in p1_txt or "Algoritma" in p1_txt.lower() or "algoritma" in p1_txt.lower()

        t_md = await _run_job(
            client,
            "/api/intelligence/translate",
            {
                "file_path": str(pdf_path),
                "output_path": str(out_md),
                "target_language": "Turkish",
                "output_mode": "bilingual_md",
                "ai_config": {"ai_mode": "offline", "prefer_provider": "offline_builtin"},
            },
            headers,
        )
        assert t_md["status"] == "completed", t_md
        md_txt = out_md.read_text(encoding="utf-8")
        assert "| Source | Translation (Turkish) |" in md_txt

        t_blocked = await _run_job(
            client,
            "/api/intelligence/translate",
            {
                "file_path": str(pdf_path),
                "output_path": str(tmp_path / "blocked.pdf"),
                "target_language": "Turkish",
                "ai_config": {"ai_mode": "offline", "prefer_provider": "cloud"},
            },
            headers,
        )
        assert t_blocked["status"] == "failed"
        assert "consent" in (t_blocked.get("error") or "").lower()


@pytest.mark.asyncio
async def test_flashcards_quiz_generation_anki_apkg_and_quiz_pdf(tmp_path: Path):
    """M9.4: Generate flashcards & mixed quiz offline; export Anki .apkg, CSV, JSON, and Quiz PDF."""
    pdf_path = _build_study_pdf(tmp_path)
    out_apkg = tmp_path / "deck.apkg"
    out_csv = tmp_path / "deck.csv"
    out_json = tmp_path / "deck.json"
    out_quiz_pdf = tmp_path / "quiz.pdf"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/intelligence/study-deck/generate",
            {
                "file_path": str(pdf_path),
                "mode": "both",
                "num_flashcards": 8,
                "num_questions": 6,
                "difficulty": "intermediate",
                "ai_config": {"ai_mode": "offline", "prefer_provider": "offline_builtin"},
            },
            headers,
        )
        assert term["status"] == "completed", term
        deck = term["result"]
        assert len(deck["flashcards"]) >= 4
        assert len(deck["quiz"]) >= 4
        q_types = {q["type"] for q in deck["quiz"]}
        assert {"mcq", "tf", "short"}.issubset(q_types)

        r_apkg = await client.post(
            "/api/intelligence/study-deck/export-flashcards",
            headers=headers,
            json={
                "flashcards": deck["flashcards"],
                "output_path": str(out_apkg),
                "export_format": "apkg",
                "deck_name": "Algorithms Pack",
            },
        )
        assert r_apkg.status_code == 200, r_apkg.text
        assert out_apkg.exists()
        with zipfile.ZipFile(out_apkg, "r") as zf:
            names = zf.namelist()
            assert any("collection.anki2" in n for n in names)

        r_csv = await client.post(
            "/api/intelligence/study-deck/export-flashcards",
            headers=headers,
            json={
                "flashcards": deck["flashcards"],
                "output_path": str(out_csv),
                "export_format": "csv",
            },
        )
        assert r_csv.status_code == 200
        assert "Front,Back" in out_csv.read_text(encoding="utf-8-sig")

        r_json = await client.post(
            "/api/intelligence/study-deck/export-flashcards",
            headers=headers,
            json={
                "flashcards": deck["flashcards"],
                "output_path": str(out_json),
                "export_format": "json",
            },
        )
        assert r_json.status_code == 200
        assert len(json.loads(out_json.read_text(encoding="utf-8"))) == len(deck["flashcards"])

        r_qpdf = await client.post(
            "/api/intelligence/study-deck/export-quiz-pdf",
            headers=headers,
            json={
                "quiz": deck["quiz"],
                "output_path": str(out_quiz_pdf),
                "title": "Algorithms Exam",
                "include_answer_key": True,
            },
        )
        assert r_qpdf.status_code == 200, r_qpdf.text
        with fitz.open(str(out_quiz_pdf)) as q_doc:
            assert q_doc.page_count >= 2
            full_q_txt = "\n".join(p.get_text("text") for p in q_doc)
            assert "Answer Key" in full_q_txt


@pytest.mark.asyncio
async def test_anthropic_provider_and_web_subscription_bridge(tmp_path: Path):
    """M9.5: Anthropic provider schema & privacy gate plus Web Subscription Bridge prompt/import."""
    pdf_path = _build_study_pdf(tmp_path)
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        # 1. Anthropic probe with hybrid + consent + key accepted cleanly
        r_probe = await client.post(
            "/api/intelligence/ai/probe",
            headers=headers,
            json={
                "ai_mode": "hybrid",
                "cloud_consent_granted": True,
                "cloud_provider": "anthropic",
                "cloud_api_key": "sk-ant-test-key",
                "cloud_model": "claude-sonnet-4-5",
                "prefer_provider": "cloud",
            },
        )
        assert r_probe.status_code == 200, r_probe.text
        assert r_probe.json()["active_tier"] == "cloud"
        assert r_probe.json()["engine_label"] == "anthropic:claude-sonnet-4-5"

        # 2. Anthropic still blocked when consent=False
        t_blocked = await _run_job(
            client,
            "/api/intelligence/summarize",
            {
                "file_path": str(pdf_path),
                "ai_config": {
                    "ai_mode": "hybrid",
                    "cloud_consent_granted": False,
                    "cloud_provider": "anthropic",
                    "cloud_api_key": "sk-ant-test-key",
                    "prefer_provider": "cloud",
                },
            },
            headers,
        )
        assert t_blocked["status"] == "failed"
        assert "consent" in (t_blocked.get("error") or "").lower()

        # 3. Prepare prompts for all 3 Web Bridge tasks
        for task in ("summarize", "translate", "study_deck"):
            r_prep = await client.post(
                "/api/intelligence/web-bridge/prepare",
                headers=headers,
                json={"file_path": str(pdf_path), "task": task},
            )
            assert r_prep.status_code == 200, r_prep.text
            pdata = r_prep.json()
            assert pdata["page_count_included"] >= 2
            assert "[p. 1]" in pdata["prompt"]

        # 4. Import JSON study deck pasted from Gemini/Claude/ChatGPT
        fenced_reply = """Here is your study set:
```json
{
  "flashcards": [
    {"front": "Merge Sort worst-case runtime?", "back": "O(n log n)", "page_number": 1, "tag": "Sorting"}
  ],
  "quiz": [
    {
      "type": "mcq",
      "question": "Which data structure gives O(1) amortized lookup?",
      "options": ["Linked List", "Hash Table", "Binary Tree"],
      "correct_answer": "Hash Table",
      "explanation": "Hashing maps keys directly to buckets.",
      "page_number": 1
    }
  ]
}
```"""
        r_imp = await client.post(
            "/api/intelligence/web-bridge/import-study-deck",
            headers=headers,
            json={"raw_reply": fenced_reply},
        )
        assert r_imp.status_code == 200, r_imp.text
        imported = r_imp.json()
        assert len(imported["flashcards"]) == 1
        assert imported["flashcards"][0]["id"] == "fc-1"
        assert len(imported["quiz"]) == 1
        assert imported["quiz"][0]["correct_answer"] == "Hash Table"

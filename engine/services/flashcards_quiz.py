"""M9.4 PDF to Flashcards & Quiz service: deck generator, Anki .apkg export, and printable Quiz PDF."""

from __future__ import annotations

import csv
import html
import json
import random
import re
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any, Literal

import genanki

from core.jobs import JobContext
from services.ai_provider import (
    AiConfig,
    extract_json_payload,
    generate_text,
    resolve_active_provider,
)
from services.html_to_pdf_engine import render_html_to_pdf
from services.organize import _open_authenticated, parse_page_ranges
from services.text_cleaning import extract_clean_pages

_ANKI_MODEL = genanki.Model(
    1607392319,
    "DM PDF Study Card",
    fields=[
        {"name": "Front"},
        {"name": "Back"},
        {"name": "Page"},
        {"name": "Tag"},
    ],
    templates=[
        {
            "name": "Card 1",
            "qfmt": "<div class='card-tag'>{{Tag}} • Page {{Page}}</div><div class='front'>{{Front}}</div>",
            "afmt": "{{FrontSide}}<hr id='answer'><div class='back'>{{Back}}</div>",
        }
    ],
    css=(
        ".card { font-family: 'Segoe UI', Arial, sans-serif; font-size: 18px; text-align: center; color: #0f172a; background: #ffffff; padding: 20px; }"
        ".card-tag { font-size: 12px; color: #4f46e5; text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 12px; }"
        ".front { font-weight: 600; margin-bottom: 14px; }"
        ".back { font-size: 16px; color: #1e293b; line-height: 1.5; }"
    ),
)

_STOPWORDS = frozenset(
    {
        "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
        "have", "has", "had", "not", "but", "can", "will", "into", "their", "they",
        "which", "when", "where", "what", "who", "also", "more", "than", "then",
        "such", "only", "been", "being", "about", "each", "other", "some", "these",
        "bir", "ve", "ile", "icin", "için", "olan", "olarak", "daha", "çok", "bu",
    }
)


def _mine_offline_concepts(
    clean_pages: list[tuple[int, str]],
) -> list[dict[str, Any]]:
    """Extract candidate (term, definition/fact, sentence, page_number, tag) tuples offline."""
    concepts: list[dict[str, Any]] = []
    seen_fronts: set[str] = set()

    def_re = re.compile(
        r"^([A-ZÇĞİÖŞÜa-zçğıöşü0-9][A-ZÇĞİÖŞÜa-zçğıöşü0-9\s\-/()]{2,55}?)\s*(?::|—|\s+is\s+|\s+are\s+|\s+means\s+|\s+refers to\s+|\s+denotes\s+|\s+nedir\s+)\s*(.{15,240})$"
    )

    for p_num, txt in clean_pages:
        sents = re.split(r"(?<=[.!?])\s+|\n{2,}", unicodedata.normalize("NFKC", txt))
        for raw_s in sents:
            s = re.sub(r"\s+", " ", raw_s).strip()
            if len(s) < 20:
                continue

            m = def_re.match(s)
            if m:
                term = m.group(1).strip(" .:-")
                desc = m.group(2).strip()
                key = term.lower()
                if key not in seen_fronts and term.lower() not in _STOPWORDS:
                    seen_fronts.add(key)
                    concepts.append(
                        {
                            "term": term,
                            "answer": desc,
                            "sentence": s,
                            "page": p_num,
                            "tag": "Definition",
                        }
                    )
                continue

            # Fallback cloze/fact mining from strong informational sentences
            cap_words = re.findall(r"\b[A-ZÇĞİÖŞÜ][a-zçğıöşüA-ZÇĞİÖŞÜ0-9\-]{3,}\b", s)
            candidates = [w for w in cap_words if w.lower() not in _STOPWORDS]
            if candidates:
                target = max(candidates, key=len)
                t_key = target.lower()
                if t_key not in seen_fronts:
                    seen_fronts.add(t_key)
                    cloze = re.sub(rf"\b{re.escape(target)}\b", "_____", s, count=1)
                    concepts.append(
                        {
                            "term": target,
                            "answer": target,
                            "cloze_prompt": f"Fill in the key term: {cloze}",
                            "sentence": s,
                            "page": p_num,
                            "tag": "Concept",
                        }
                    )

    return concepts


def _generate_offline_deck(
    doc_title: str,
    clean_pages: list[tuple[int, str]],
    *,
    mode: str,
    num_flashcards: int,
    num_questions: int,
    difficulty: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    concepts = _mine_offline_concepts(clean_pages)
    full_text = "\n".join(t for _p, t in clean_pages)
    vocab_pool = [
        w
        for w, _c in Counter(
            w for w in re.findall(r"\b[A-Za-zÇĞİÖŞÜçğıöşü]{5,}\b", full_text) if w.lower() not in _STOPWORDS
        ).most_common(30)
    ]
    if not vocab_pool:
        vocab_pool = ["Algorithm", "Analysis", "Matrix", "Theorem", "Invariant", "System"]

    flashcards: list[dict[str, Any]] = []
    if mode in ("both", "flashcards"):
        for idx, c in enumerate(concepts[:num_flashcards], start=1):
            if c.get("cloze_prompt"):
                front = c["cloze_prompt"]
                back = f"{c['answer']} — {c['sentence']}"
            else:
                front = f"Define or explain: {c['term']}"
                back = c["answer"]
            flashcards.append(
                {
                    "id": f"fc_{idx}",
                    "front": front,
                    "back": back,
                    "page_number": c["page"],
                    "tag": c["tag"],
                }
            )

        # Top up from page sentences if document had very few explicit patterns
        if len(flashcards) < min(num_flashcards, len(clean_pages)):
            for p_num, txt in clean_pages:
                if len(flashcards) >= num_flashcards:
                    break
                sents = [s.strip() for s in re.split(r"(?<=[.!?])\s+", txt) if len(s.strip()) >= 25]
                if sents:
                    idx = len(flashcards) + 1
                    flashcards.append(
                        {
                            "id": f"fc_{idx}",
                            "front": f"Key takeaway from page {p_num} of {doc_title}?",
                            "back": sents[0][:240],
                            "page_number": p_num,
                            "tag": "Takeaway",
                        }
                    )

    quiz: list[dict[str, Any]] = []
    if mode in ("both", "quiz") and concepts:
        term_pool = [c["term"] for c in concepts] + vocab_pool
        rng = random.Random(42)

        for q_idx in range(num_questions):
            c = concepts[q_idx % len(concepts)]
            q_num = q_idx + 1
            q_type = ["mcq", "tf", "short"][q_idx % 3]

            if q_type == "mcq":
                correct = c["term"]
                distractors = [t for t in term_pool if t.lower() != correct.lower()]
                # Deduplicate distractors cleanly
                unique_dist: list[str] = []
                for d in distractors:
                    if d.lower() not in {u.lower() for u in unique_dist}:
                        unique_dist.append(d)
                    if len(unique_dist) >= 3:
                        break
                while len(unique_dist) < 3:
                    unique_dist.append(f"Option {len(unique_dist) + 2}")
                options = [correct] + unique_dist[:3]
                rng.shuffle(options)

                prompt_q = c.get("cloze_prompt") or f"Which concept matches: {c['answer']}"
                quiz.append(
                    {
                        "id": f"q_{q_num}",
                        "type": "mcq",
                        "question": prompt_q,
                        "options": options,
                        "correct_answer": correct,
                        "explanation": f"Source (p. {c['page']}): {c['sentence']}",
                        "page_number": c["page"],
                    }
                )
            elif q_type == "tf":
                make_true = (q_idx // 3) % 2 == 0
                stmt = c["sentence"]
                if not make_true:
                    alt = next((t for t in term_pool if t.lower() != c["term"].lower()), "unrelated concept")
                    stmt = re.sub(rf"\b{re.escape(c['term'])}\b", alt, stmt, count=1)
                    if stmt == c["sentence"]:
                        make_true = True
                quiz.append(
                    {
                        "id": f"q_{q_num}",
                        "type": "tf",
                        "question": f"True or False: {stmt}",
                        "options": ["True", "False"],
                        "correct_answer": "True" if make_true else "False",
                        "explanation": f"Document states on p. {c['page']}: {c['sentence']}",
                        "page_number": c["page"],
                    }
                )
            else:
                quiz.append(
                    {
                        "id": f"q_{q_num}",
                        "type": "short",
                        "question": f"What key concept is described here ({difficulty})? \"{c['answer'][:140]}\"",
                        "options": [],
                        "correct_answer": c["term"],
                        "explanation": f"Expected term: {c['term']} (p. {c['page']}).",
                        "page_number": c["page"],
                    }
                )

    return flashcards, quiz


def generate_study_deck_job(
    ctx: JobContext,
    *,
    file_path: str,
    page_range: str = "all",
    mode: Literal["both", "flashcards", "quiz"] = "both",
    num_flashcards: int = 12,
    num_questions: int = 8,
    difficulty: Literal["beginner", "intermediate", "advanced"] = "intermediate",
    ai_config: AiConfig | None = None,
    password: str | None = None,
) -> dict[str, Any]:
    """Generate flashcards and a multi-format practice quiz from PDF study material."""
    cfg = ai_config or AiConfig()
    tier, engine_label = resolve_active_provider(cfg)
    warnings: list[str] = []

    fc_count = max(1, min(40, int(num_flashcards)))
    q_count = max(1, min(30, int(num_questions)))

    doc = _open_authenticated(file_path, password)
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        ctx.update_progress(15, f"Extracting study content from {len(indices)} page(s)...")
        clean_pages = extract_clean_pages(doc, indices, strip_headers_footers=True)
        doc_title = (
            (doc.metadata or {}).get("title") or Path(file_path).stem
        ).strip() or Path(file_path).stem
    finally:
        doc.close()

    non_empty = [(p, t) for p, t in clean_pages if t.strip()]
    if not non_empty:
        raise ValueError("No readable text found in selected PDF pages. Run OCR first on scanned documents.")

    if tier == "offline_builtin":
        ctx.update_progress(55, "Mining concepts & constructing study deck offline...")
        flashcards, quiz = _generate_offline_deck(
            doc_title,
            non_empty,
            mode=mode,
            num_flashcards=fc_count,
            num_questions=q_count,
            difficulty=difficulty,
        )
    else:
        ctx.update_progress(45, f"Generating study deck via {engine_label}...")
        excerpt = "\n\n".join(f"[Page {p}]\n{t}" for p, t in non_empty)[:18000]
        sys_prompt = (
            "You are an expert educator creating study decks and practice quizzes from PDF text. "
            "Output ONLY valid JSON matching schema: "
            "{\"flashcards\": [{\"front\": str, \"back\": str, \"page_number\": int, \"tag\": str}], "
            "\"quiz\": [{\"type\": \"mcq\"|\"tf\"|\"short\", \"question\": str, \"options\": [str], "
            "\"correct_answer\": str, \"explanation\": str, \"page_number\": int}]}"
        )
        want_fc = fc_count if mode in ("both", "flashcards") else 0
        want_q = q_count if mode in ("both", "quiz") else 0
        user_prompt = (
            f"Document: {doc_title}\nDifficulty: {difficulty}\n"
            f"Generate {want_fc} flashcards and {want_q} mixed quiz questions (mcq, tf, short) "
            f"grounded accurately in the text below:\n\n{excerpt}"
        )
        raw, engine_label = generate_text(
            cfg, system_prompt=sys_prompt, user_prompt=user_prompt, json_mode=True, temperature=0.3, max_tokens=3500
        )
        parsed = extract_json_payload(raw)
        if not isinstance(parsed, dict):
            raise ValueError("AI study deck output was not a JSON object.")

        flashcards = []
        for idx, fc in enumerate(parsed.get("flashcards") or [], start=1):
            if isinstance(fc, dict) and fc.get("front") and fc.get("back"):
                flashcards.append(
                    {
                        "id": f"fc_{idx}",
                        "front": str(fc["front"]).strip(),
                        "back": str(fc["back"]).strip(),
                        "page_number": int(fc.get("page_number") or 1),
                        "tag": str(fc.get("tag") or "Concept").strip(),
                    }
                )

        quiz = []
        for idx, q in enumerate(parsed.get("quiz") or [], start=1):
            if isinstance(q, dict) and q.get("question") and q.get("correct_answer"):
                q_t = q.get("type") if q.get("type") in ("mcq", "tf", "short") else "mcq"
                opts = [str(o) for o in (q.get("options") or [])]
                if q_t == "tf" and not opts:
                    opts = ["True", "False"]
                quiz.append(
                    {
                        "id": f"q_{idx}",
                        "type": q_t,
                        "question": str(q["question"]).strip(),
                        "options": opts,
                        "correct_answer": str(q["correct_answer"]).strip(),
                        "explanation": str(q.get("explanation") or "").strip(),
                        "page_number": int(q.get("page_number") or 1),
                    }
                )

    ctx.update_progress(100, "Study deck generated.")
    return {
        "deck_title": doc_title,
        "flashcards": flashcards,
        "quiz": quiz,
        "page_count": len(indices),
        "engine_used": engine_label,
        "warnings": warnings,
    }


def export_flashcards_file(
    flashcards: list[dict[str, Any]],
    output_path: str,
    export_format: Literal["apkg", "csv", "json"],
    deck_name: str = "DM PDF Study Deck",
) -> dict[str, Any]:
    """Export flashcards natively as Anki .apkg package, UTF-8 BOM CSV, or JSON."""
    if not flashcards:
        raise ValueError("No flashcards to export.")
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    if export_format == "apkg":
        deck = genanki.Deck(2059400110, deck_name or "DM PDF Study Deck")
        for fc in flashcards:
            note = genanki.Note(
                model=_ANKI_MODEL,
                fields=[
                    html.escape(str(fc.get("front") or "")),
                    html.escape(str(fc.get("back") or "")),
                    html.escape(str(fc.get("page_number") or 1)),
                    html.escape(str(fc.get("tag") or "Concept")),
                ],
            )
            deck.add_note(note)
        genanki.Package(deck).write_to_file(str(out))
    elif export_format == "csv":
        with open(out, "w", encoding="utf-8-sig", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(["Front", "Back", "Page", "Tag"])
            for fc in flashcards:
                writer.writerow(
                    [
                        str(fc.get("front") or ""),
                        str(fc.get("back") or ""),
                        fc.get("page_number", 1),
                        str(fc.get("tag") or "Concept"),
                    ]
                )
    else:
        out.write_text(json.dumps(flashcards, indent=2, ensure_ascii=False), encoding="utf-8")

    return {
        "output_path": str(out),
        "export_format": export_format,
        "card_count": len(flashcards),
        "output_bytes": out.stat().st_size,
    }


def export_quiz_pdf(
    quiz: list[dict[str, Any]],
    output_path: str,
    temp_dir: Path,
    *,
    title: str = "Practice Quiz",
    include_answer_key: bool = True,
) -> dict[str, Any]:
    """Render an exam-ready printable Quiz PDF with optional separated Answer Key."""
    if not quiz:
        raise ValueError("No quiz questions to export.")
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    q_blocks: list[str] = []
    ans_rows: list[str] = []

    for idx, q in enumerate(quiz, start=1):
        q_type = q.get("type", "mcq")
        q_text = html.escape(str(q.get("question") or ""))
        opts = q.get("options") or []
        ans = html.escape(str(q.get("correct_answer") or ""))
        exp = html.escape(str(q.get("explanation") or ""))
        p_num = q.get("page_number", 1)

        if q_type == "mcq" and opts:
            letters = ["A", "B", "C", "D", "E"]
            opts_html = "".join(
                f"<div class='opt'>&#9744; <strong>{letters[i] if i < len(letters) else i + 1}.</strong> {html.escape(str(o))}</div>"
                for i, o in enumerate(opts)
            )
        elif q_type == "tf":
            opts_html = "<div class='opt'>&#9744; True &nbsp;&nbsp;&nbsp; &#9744; False</div>"
        else:
            opts_html = "<div class='short-line'>Answer: ______________________________________________________________</div>"

        q_blocks.append(
            "<div class='q-card'>"
            f"<div class='q-title'><span class='q-num'>Q{idx}.</span> {q_text}</div>"
            f"{opts_html}"
            "</div>"
        )
        ans_rows.append(
            f"<tr><td>Q{idx}</td><td><strong>{ans}</strong></td><td>p. {p_num}</td><td>{exp}</td></tr>"
        )

    key_html = ""
    if include_answer_key:
        key_html = (
            "<section class='answer-key'>"
            "<h2>Answer Key &amp; Explanations</h2>"
            "<table><thead><tr><th>#</th><th>Correct Answer</th><th>Ref</th><th>Explanation</th></tr></thead>"
            f"<tbody>{''.join(ans_rows)}</tbody></table>"
            "</section>"
        )

    exam_html = (
        "<!DOCTYPE html><html><head><meta charset='utf-8'><style>"
        "body{font-family:'Segoe UI',Arial,sans-serif;font-size:10.5pt;line-height:1.5;color:#0f172a;}"
        "header{border-bottom:2px solid #4f46e5;padding-bottom:8px;margin-bottom:16px;}"
        "h1{font-size:17pt;margin:0;color:#1e1b4b;}"
        ".meta{font-size:9.5pt;color:#64748b;margin-top:4px;}"
        ".q-card{margin-bottom:14px;padding:10px 12px;border:1px solid #e2e8f0;border-radius:8px;break-inside:avoid;}"
        ".q-title{font-weight:600;margin-bottom:6px;}"
        ".q-num{color:#4f46e5;margin-right:4px;}"
        ".opt{margin:3px 0 3px 16px;font-size:10pt;}"
        ".short-line{margin:10px 0 4px 16px;color:#475569;font-size:9.5pt;}"
        ".answer-key{page-break-before:always;}"
        ".answer-key h2{font-size:14pt;color:#1e1b4b;border-bottom:1px solid #cbd5e1;padding-bottom:4px;}"
        "table{width:100%;border-collapse:collapse;margin-top:10px;font-size:9pt;}"
        "th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left;vertical-align:top;}"
        "th{background:#eef2ff;font-weight:700;}"
        "</style></head><body>"
        f"<header><h1>{html.escape(title)}</h1>"
        f"<div class='meta'>Questions: {len(quiz)} &bull; Generated by DM PDF Editor</div></header>"
        f"{''.join(q_blocks)}"
        f"{key_html}"
        "</body></html>"
    )

    render_html_to_pdf(exam_html, out, temp_dir, page_size="A4", margin_mm=15.0)
    return {
        "output_path": str(out),
        "question_count": len(quiz),
        "output_bytes": out.stat().st_size,
    }

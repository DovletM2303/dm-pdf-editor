"""Zero-ban-risk Web Subscription Bridge for Gemini, Claude, and ChatGPT."""

from __future__ import annotations

from typing import Any, Literal

from services.ai_provider import extract_json_payload
from services.organize import _open_authenticated, parse_page_ranges
from services.text_cleaning import extract_clean_pages

MAX_BRIDGE_CHARS = 60_000


def prepare_web_bridge_prompt(
    file_path: str,
    task: Literal["summarize", "translate", "study_deck"],
    *,
    page_range: str = "all",
    style: str = "executive",
    max_points: int = 10,
    output_language: str = "Same as document",
    target_language: str = "Turkish",
    mode: str = "both",
    num_flashcards: int = 12,
    num_questions: int = 8,
    difficulty: str = "intermediate",
    password: str | None = None,
) -> dict[str, Any]:
    """Extract clean page-marked PDF text and build a ready-to-paste prompt for web AI subscriptions."""
    doc = _open_authenticated(file_path, password)
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        pages = extract_clean_pages(
            doc, indices, strip_headers_footers=True, dehyphenate=True
        )
    finally:
        doc.close()

    sections: list[str] = []
    total_chars = 0
    truncated = False
    included_pages = 0

    for p_num, text in pages:
        clean = (text or "").strip()
        if not clean:
            continue
        block = f"=== [p. {p_num}] ===\n{clean}"
        if total_chars + len(block) > MAX_BRIDGE_CHARS and sections:
            truncated = True
            break
        if len(block) > MAX_BRIDGE_CHARS:
            block = block[:MAX_BRIDGE_CHARS] + "\n...[truncated]"
            truncated = True
        sections.append(block)
        total_chars += len(block) + 2
        included_pages += 1

    if not sections:
        raise ValueError(
            "No readable text was found in the selected pages. Run OCR PDF first for scanned pages."
        )

    doc_body = "\n\n".join(sections)

    if task == "summarize":
        lang_rule = (
            f"Write the entire response in {output_language}."
            if output_language and output_language != "Same as document"
            else "Write in the same language as the document."
        )
        style_map = {
            "executive": "a crisp executive summary with an overview paragraph followed by key takeaways",
            "bullets": f"up to {max_points} concise bullet points covering the core facts",
            "chapters": "structured section-by-section notes with Markdown headings",
            "study_notes": "clear study notes highlighting definitions, formulas, and key arguments",
        }
        style_desc = style_map.get(style, style_map["executive"])
        prompt = (
            f"Summarize the PDF excerpt below as {style_desc}.\n"
            f"- {lang_rule}\n"
            f"- Keep inline page citations using exact `[p. X]` notation (for example `[p. 3]`).\n"
            f"- Return clean Markdown ready to paste.\n\n"
            f"DOCUMENT EXCERPT:\n{doc_body}"
        )
    elif task == "translate":
        prompt = (
            f"Translate the PDF pages below accurately into {target_language}.\n"
            f"- Preserve Markdown headings, lists, tables, and meaning naturally.\n"
            f"- Keep each page header as `## [p. X]` so I can navigate pages.\n"
            f"- Return ONLY the translated Markdown without extra preamble.\n\n"
            f"DOCUMENT EXCERPT:\n{doc_body}"
        )
    else:
        want_cards = mode in ("both", "flashcards")
        want_quiz = mode in ("both", "quiz")
        prompt = (
            "Create a study deck from the PDF excerpt below and return ONLY valid JSON "
            "(no extra text outside a ```json code block).\n"
            f"- Difficulty: {difficulty}\n"
            + (
                f"- Include {num_flashcards} concise flashcards (`front`, `back`, `page_number`, `tag`).\n"
                if want_cards
                else "- Set `flashcards` to `[]`.\n"
            )
            + (
                f"- Include {num_questions} quiz questions (`type`: \"mcq\" | \"tf\" | \"short\", "
                "`question`, `options` array, `correct_answer`, `explanation`, `page_number`).\n"
                if want_quiz
                else "- Set `quiz` to `[]`.\n"
            )
            + "Exact JSON schema:\n"
            "```json\n"
            '{\n'
            '  "flashcards": [{"front": "...", "back": "...", "page_number": 1, "tag": "Topic"}],\n'
            '  "quiz": [{"type": "mcq", "question": "...", "options": ["A", "B", "C", "D"], "correct_answer": "A", "explanation": "...", "page_number": 1}]\n'
            '}\n'
            "```\n\n"
            f"DOCUMENT EXCERPT:\n{doc_body}"
        )

    return {
        "prompt": prompt,
        "char_count": len(prompt),
        "page_count_included": included_pages,
        "truncated": truncated,
    }


def import_web_study_deck(raw_reply: str) -> dict[str, Any]:
    """Parse pasted Gemini/Claude/ChatGPT JSON reply into normalized flashcards & quiz items."""
    payload = extract_json_payload(raw_reply)
    if isinstance(payload, list):
        payload = {"flashcards": payload, "quiz": []}
    if not isinstance(payload, dict):
        raise ValueError("Pasted reply must contain a JSON object with flashcards or quiz.")

    raw_cards = payload.get("flashcards") or []
    raw_quiz = payload.get("quiz") or []

    flashcards: list[dict[str, Any]] = []
    for idx, c in enumerate(raw_cards, start=1):
        if not isinstance(c, dict):
            continue
        front = str(c.get("front") or "").strip()
        back = str(c.get("back") or "").strip()
        if not front or not back:
            continue
        flashcards.append(
            {
                "id": f"fc-{idx}",
                "front": front,
                "back": back,
                "page_number": int(c.get("page_number") or 1),
                "tag": str(c.get("tag") or "Study").strip(),
            }
        )

    quiz: list[dict[str, Any]] = []
    for idx, q in enumerate(raw_quiz, start=1):
        if not isinstance(q, dict):
            continue
        question = str(q.get("question") or "").strip()
        if not question:
            continue
        qtype = str(q.get("type") or "mcq").strip().lower()
        if qtype not in ("mcq", "tf", "short"):
            qtype = "mcq"
        raw_opts = q.get("options") or ([] if qtype == "short" else (["True", "False"] if qtype == "tf" else []))
        options = [str(o) for o in raw_opts] if isinstance(raw_opts, list) else []
        quiz.append(
            {
                "id": f"q-{idx}",
                "type": qtype,
                "question": question,
                "options": options,
                "correct_answer": str(q.get("correct_answer") or "").strip(),
                "explanation": str(q.get("explanation") or "").strip(),
                "page_number": int(q.get("page_number") or 1),
            }
        )

    if not flashcards and not quiz:
        raise ValueError("No valid flashcards or quiz questions were found in the pasted JSON.")

    return {
        "flashcards": flashcards,
        "quiz": quiz,
    }

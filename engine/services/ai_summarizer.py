"""M9.2 AI Summarizer service: map-reduce LLM + offline extractive summarizer with [p. X] citations."""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter
from pathlib import Path
from typing import Any, Literal

import markdown as md_lib

from core.jobs import JobContext
from services.ai_provider import AiConfig, generate_text, resolve_active_provider
from services.html_to_pdf_engine import get_local_katex_head_tags, render_html_to_pdf
from services.organize import _open_authenticated, parse_page_ranges
from services.text_cleaning import extract_clean_pages

_STOPWORDS = frozenset(
    {
        "the", "and", "for", "that", "this", "with", "from", "are", "was", "were",
        "have", "has", "had", "not", "but", "can", "will", "into", "their", "they",
        "which", "when", "where", "what", "who", "also", "more", "than", "then",
        "such", "only", "been", "being", "about", "each", "other", "some", "these",
        "those", "there", "here", "over", "under", "between", "through", "during",
        "bir", "ve", "ile", "icin", "için", "olan", "olarak", "daha", "çok", "bu",
        "şu", "gibi", "kadar", "sonra", "önce", "veya", "ama", "fakat", "ancak",
    }
)

_CITATION_RE = re.compile(r"\[p\.\s*(\d+)\]", re.IGNORECASE)


def _split_sentences_for_page(page_num: int, text: str) -> list[tuple[int, int, str]]:
    """Return list of (page_num, position_idx, sentence_text)."""
    norm = unicodedata.normalize("NFKC", text or "").replace("\xa0", " ")
    raw_sents = re.split(r"(?<=[.!?])\s+|\n{2,}", norm)
    out: list[tuple[int, int, str]] = []
    for idx, s in enumerate(raw_sents):
        clean = re.sub(r"\s+", " ", s).strip()
        if len(clean) >= 24 and any(ch.isalpha() for ch in clean):
            out.append((page_num, idx, clean))
    return out


def _score_sentences(
    sentences: list[tuple[int, int, str]],
) -> list[tuple[float, int, int, str]]:
    """Score sentences by TF-IDF-weighted term importance plus definition/position boosts."""
    if not sentences:
        return []

    doc_freq: Counter[str] = Counter()
    sent_tokens: list[list[str]] = []
    for _p, _pos, sent in sentences:
        toks = [
            t.lower()
            for t in re.findall(r"[^\W\d_]{3,}", sent, flags=re.UNICODE)
            if t.lower() not in _STOPWORDS
        ]
        sent_tokens.append(toks)
        for t in set(toks):
            doc_freq[t] += 1

    total_sents = max(1, len(sentences))
    global_tf: Counter[str] = Counter(t for toks in sent_tokens for t in toks)

    scored: list[tuple[float, int, int, str]] = []
    for (p_num, pos, sent), toks in zip(sentences, sent_tokens):
        if not toks:
            scored.append((0.1, p_num, pos, sent))
            continue
        score = 0.0
        for tok in set(toks):
            tf = toks.count(tok)
            idf = math.log(1.0 + total_sents / (1.0 + doc_freq[tok]))
            score += tf * idf * (1.0 + min(2.0, global_tf[tok] / 10.0))
        score /= max(3.0, math.sqrt(len(toks)))

        lower = sent.lower()
        if pos == 0:
            score *= 1.25
        if any(
            marker in lower
            for marker in (" is ", " are ", " means ", " defined as ", " theorem", " conclusion", " summary", " nedir", " olarak")
        ):
            score *= 1.22
        scored.append((score, p_num, pos, sent))

    return scored


def _pick_top_sentences(
    scored: list[tuple[float, int, int, str]],
    count: int,
) -> list[tuple[int, int, str]]:
    ranked = sorted(scored, key=lambda x: x[0], reverse=True)[: max(1, count)]
    # Re-sort chosen highlights back into natural reading order
    ranked.sort(key=lambda x: (x[1], x[2]))
    return [(p, pos, s) for _sc, p, pos, s in ranked]


def _extract_key_terms(text: str, limit: int = 8) -> list[str]:
    words = re.findall(r"\b[A-ZÇĞİÖŞÜ][a-zçğıöşüA-ZÇĞİÖŞÜ0-9\-]{2,}\b", text)
    counts = Counter(w for w in words if w.lower() not in _STOPWORDS)
    return [term for term, _cnt in counts.most_common(limit)]


def _summarize_offline(
    title: str,
    clean_pages: list[tuple[int, str]],
    toc: list[list[Any]],
    *,
    style: str,
    max_points: int,
) -> str:
    all_sents: list[tuple[int, int, str]] = []
    for p_num, txt in clean_pages:
        all_sents.extend(_split_sentences_for_page(p_num, txt))

    if not all_sents:
        first_p = clean_pages[0][0] if clean_pages else 1
        return f"# {title}\n\nNo extractable text was found on the selected pages [p. {first_p}]."

    scored = _score_sentences(all_sents)
    full_text = "\n\n".join(txt for _p, txt in clean_pages)
    key_terms = _extract_key_terms(full_text, limit=10)
    top_n = max(3, min(25, int(max_points)))

    lines: list[str] = [f"# {title}", ""]

    if style == "executive":
        chosen = _pick_top_sentences(scored, min(top_n, max(4, len(clean_pages) + 2)))
        overview = " ".join(f"{s} [p. {p}]" for p, _pos, s in chosen[:3])
        lines.extend(["## Executive Overview", "", overview, ""])
        if len(chosen) > 3:
            lines.append("## Key Findings")
            lines.append("")
            for p, _pos, s in chosen[3:]:
                lines.append(f"- {s} [p. {p}]")
            lines.append("")
        if key_terms:
            lines.append(f"**Core Concepts:** {', '.join(key_terms)}")

    elif style == "bullets":
        chosen = _pick_top_sentences(scored, top_n)
        lines.extend(["## Key Takeaways", ""])
        for p, _pos, s in chosen:
            lines.append(f"- {s} [p. {p}]")

    elif style == "chapters":
        lines.extend(["## Section-by-Section Summary", ""])
        lvl1_toc = [t for t in toc if t[0] == 1] if toc else []
        page_map = dict(clean_pages)
        if lvl1_toc:
            selected_set = {p for p, _ in clean_pages}
            for idx, entry in enumerate(lvl1_toc):
                ch_title = str(entry[1]).strip() or f"Section {idx + 1}"
                start_p = int(entry[2])
                end_p = int(lvl1_toc[idx + 1][2]) - 1 if idx + 1 < len(lvl1_toc) else max(selected_set)
                ch_sents: list[tuple[int, int, str]] = []
                for p in range(start_p, max(start_p, end_p) + 1):
                    if p in page_map:
                        ch_sents.extend(_split_sentences_for_page(p, page_map[p]))
                if not ch_sents:
                    continue
                ch_top = _pick_top_sentences(_score_sentences(ch_sents), max(2, top_n // max(1, len(lvl1_toc))))
                lines.append(f"### {ch_title} [p. {start_p}]")
                lines.append("")
                for p, _pos, s in ch_top:
                    lines.append(f"- {s} [p. {p}]")
                lines.append("")
        else:
            for p_num, p_txt in clean_pages:
                p_sents = _split_sentences_for_page(p_num, p_txt)
                if not p_sents:
                    continue
                p_top = _pick_top_sentences(_score_sentences(p_sents), max(1, min(3, top_n)))
                lines.append(f"### Page {p_num}")
                lines.append("")
                for p, _pos, s in p_top:
                    lines.append(f"- {s} [p. {p}]")
                lines.append("")

    else:  # study_notes
        chosen = _pick_top_sentences(scored, top_n)
        lines.extend(["## Study Notes & Review Sheet", ""])
        if key_terms:
            lines.extend(["### Key Vocabulary & Topics", ""])
            lines.append("- " + ", ".join(key_terms))
            lines.append("")
        lines.extend(["### Essential Concepts", ""])
        for p, _pos, s in chosen:
            lines.append(f"- {s} [p. {p}]")
        lines.extend(["", "### Quick Self-Check Prompts", ""])
        for idx, (p, _pos, s) in enumerate(chosen[: min(4, len(chosen))], start=1):
            snippet = s[:90].rstrip(".,;:")
            lines.append(f"{idx}. Explain why or how: *{snippet}...* [p. {p}]")

    return "\n".join(lines).strip()


def summarize_pdf_job(
    ctx: JobContext,
    *,
    file_path: str,
    style: Literal["executive", "bullets", "chapters", "study_notes"] = "executive",
    page_range: str = "all",
    max_points: int = 10,
    output_language: str = "Same as document",
    ai_config: AiConfig | None = None,
    password: str | None = None,
) -> dict[str, Any]:
    """Summarize PDF pages with [p. X] page citations using Hybrid AI or offline extractive engine."""
    cfg = ai_config or AiConfig()
    tier, engine_label = resolve_active_provider(cfg)
    warnings: list[str] = []

    doc = _open_authenticated(file_path, password)
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        ctx.update_progress(12, f"Extracting clean text from {len(indices)} page(s)...")
        clean_pages = extract_clean_pages(
            doc, indices, strip_headers_footers=True, dehyphenate=True
        )
        toc = doc.get_toc() or []
        doc_title = (
            (doc.metadata or {}).get("title") or Path(file_path).stem
        ).strip() or Path(file_path).stem
    finally:
        doc.close()

    non_empty_pages = [(p, t) for p, t in clean_pages if t.strip()]
    if not non_empty_pages:
        raise ValueError("No readable text found in selected PDF pages. Run OCR first on scanned PDFs.")

    if tier == "offline_builtin":
        ctx.update_progress(55, "Running offline extractive summarization...")
        summary_md = _summarize_offline(
            doc_title,
            non_empty_pages,
            toc,
            style=style,
            max_points=max_points,
        )
        if output_language not in ("Same as document", "Auto", "English") and not any(
            w in summary_md for w in ("[p.",)
        ):
            pass
    else:
        # Map-reduce LLM summarization across ~9000-character page batches
        batches: list[str] = []
        current_buf: list[str] = []
        cur_chars = 0
        for p_num, p_txt in non_empty_pages:
            tagged = f"[Page {p_num}]\n{p_txt}"
            if cur_chars + len(tagged) > 9000 and current_buf:
                batches.append("\n\n".join(current_buf))
                current_buf = [tagged]
                cur_chars = len(tagged)
            else:
                current_buf.append(tagged)
                cur_chars += len(tagged)
        if current_buf:
            batches.append("\n\n".join(current_buf))

        lang_directive = (
            f"Write the entire response in {output_language}."
            if output_language and output_language != "Same as document"
            else "Write in the same language as the source document."
        )
        style_guides = {
            "executive": "an Executive Summary with an Overview paragraph and bullet Key Findings.",
            "bullets": f"up to {max_points} concise bullet-point Key Takeaways.",
            "chapters": "a Section-by-Section / Page-by-Page structured Markdown summary.",
            "study_notes": "structured Study Notes with Key Terms, Core Concepts, and 3-5 Review Prompts.",
        }
        sys_prompt = (
            "You are an accurate academic and technical document summarizer. "
            "Preserve exact page citations formatted strictly as [p. X] (for example [p. 1], [p. 4]) "
            "next to every claim or bullet. Never invent facts not present in the source text. "
            f"{lang_directive}"
        )

        partials: list[str] = []
        for idx, batch in enumerate(batches, start=1):
            ctx.update_progress(
                20 + int((idx - 1) / max(1, len(batches)) * 55),
                f"Summarizing chunk {idx}/{len(batches)} via {engine_label}...",
            )
            prompt = (
                f"Document Title: {doc_title}\n"
                f"Task: Produce {style_guides.get(style, style_guides['executive'])}\n\n"
                f"Source Pages:\n{batch}"
            )
            chunk_md, engine_label = generate_text(
                cfg, system_prompt=sys_prompt, user_prompt=prompt, temperature=0.2, max_tokens=2048
            )
            partials.append(chunk_md.strip())

        if len(partials) == 1:
            summary_md = partials[0]
        else:
            ctx.update_progress(82, "Synthesizing final multi-chunk summary...")
            reduce_prompt = (
                f"Combine these partial summaries of '{doc_title}' into {style_guides.get(style, style_guides['executive'])} "
                f"Keep up to {max_points} key points and preserve accurate [p. X] page citations.\n\n"
                + "\n\n---\n\n".join(partials)
            )
            summary_md, engine_label = generate_text(
                cfg, system_prompt=sys_prompt, user_prompt=reduce_prompt, temperature=0.2, max_tokens=2500
            )

    cited_pages = sorted({int(m.group(1)) for m in _CITATION_RE.finditer(summary_md)})
    ctx.update_progress(100, "Summary completed.")
    return {
        "summary_markdown": summary_md.strip(),
        "style": style,
        "engine_used": engine_label,
        "page_count": len(indices),
        "cited_pages": cited_pages,
        "word_count": len(summary_md.split()),
        "warnings": warnings,
    }


def export_summary_file(
    summary_markdown: str,
    output_path: str,
    output_format: Literal["md", "pdf"],
    temp_dir: Path,
) -> dict[str, Any]:
    """Export generated summary Markdown directly to .md or typeset into a clean .pdf."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    text = (summary_markdown or "").strip()
    if not text:
        raise ValueError("Summary content is empty.")

    if output_format == "md":
        out.write_text(text, encoding="utf-8")
    else:
        body_html = md_lib.markdown(
            text, extensions=["tables", "fenced_code", "sane_lists", "nl2br"]
        )
        katex_head, katex_end = get_local_katex_head_tags()
        full_html = (
            "<!DOCTYPE html><html><head><meta charset='utf-8'>\n"
            f"{katex_head}\n"
            "<style>"
            "body{font-family:'Segoe UI',Arial,sans-serif;font-size:10.5pt;line-height:1.6;color:#0f172a;}"
            "h1{font-size:18pt;border-bottom:2px solid #e2e8f0;padding-bottom:6px;}"
            "h2{font-size:13.5pt;margin-top:1.2em;color:#1e293b;}"
            "h3{font-size:11.5pt;color:#334155;}"
            "ul,ol{padding-left:20px;} li{margin:4px 0;}"
            "code{background:#f1f5f9;padding:1px 4px;border-radius:4px;font-family:Consolas,monospace;font-size:0.9em;}"
            "</style></head><body>\n"
            f"{body_html}\n{katex_end}\n</body></html>"
        )
        render_html_to_pdf(full_html, out, temp_dir, page_size="A4", margin_mm=16.0)

    return {
        "output_path": str(out),
        "output_format": output_format,
        "output_bytes": out.stat().st_size,
    }

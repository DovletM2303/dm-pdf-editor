"""M9.3 Translate PDF service: layout-preserving in-place PDF translation & bilingual Markdown."""

from __future__ import annotations

import html
import json
import re
import statistics
import unicodedata
from pathlib import Path
from typing import Any, Literal

import pymupdf as fitz

from core.jobs import JobContext
from services.ai_provider import (
    AiConfig,
    extract_json_payload,
    generate_text,
    resolve_active_provider,
)
from services.organize import _open_authenticated, parse_page_ranges

# Offline bilingual academic/document glossary fallback when running strictly offline without Ollama
_OFFLINE_GLOSSARY: dict[str, dict[str, str]] = {
    "turkish": {
        "executive summary": "yönetici özeti",
        "table of contents": "içindekiler",
        "introduction": "giriş",
        "conclusion": "sonuç",
        "methodology": "yöntem",
        "references": "kaynaklar",
        "abstract": "özet",
        "chapter": "bölüm",
        "section": "kısım",
        "page": "sayfa",
        "summary": "özet",
        "overview": "genel bakış",
        "algorithm": "algoritma",
        "algorithms": "algoritmalar",
        "complexity": "karmaşıklık",
        "theorem": "teorem",
        "proof": "kanıt",
        "example": "örnek",
        "definition": "tanım",
        "solution": "çözüm",
        "problem": "problem",
        "method": "yöntem",
        "analysis": "analiz",
        "results": "sonuçlar",
        "data": "veri",
        "system": "sistem",
        "model": "model",
        "document": "belge",
        "report": "rapor",
        "student": "öğrenci",
        "project": "proje",
        "important": "önemli",
        "note": "not",
        "notes": "notlar",
        "table": "tablo",
        "figure": "şekil",
    },
    "german": {
        "executive summary": "zusammenfassung",
        "introduction": "einführung",
        "conclusion": "fazit",
        "abstract": "zusammenfassung",
        "chapter": "kapitel",
        "section": "abschnitt",
        "summary": "zusammenfassung",
        "method": "methode",
        "analysis": "analyse",
        "results": "ergebnisse",
        "document": "dokument",
        "report": "bericht",
        "table": "tabelle",
        "figure": "abbildung",
    },
    "french": {
        "executive summary": "résumé exécutif",
        "introduction": "introduction",
        "conclusion": "conclusion",
        "abstract": "résumé",
        "chapter": "chapitre",
        "section": "section",
        "summary": "résumé",
        "method": "méthode",
        "analysis": "analyse",
        "results": "résultats",
        "document": "document",
        "report": "rapport",
        "table": "tableau",
        "figure": "figure",
    },
    "spanish": {
        "executive summary": "resumen ejecutivo",
        "introduction": "introducción",
        "conclusion": "conclusión",
        "abstract": "resumen",
        "chapter": "capítulo",
        "section": "sección",
        "summary": "resumen",
        "method": "método",
        "analysis": "análisis",
        "results": "resultados",
        "document": "documento",
        "report": "informe",
        "table": "tabla",
        "figure": "figura",
    },
    "english": {
        "giriş": "introduction",
        "sonuç": "conclusion",
        "özet": "summary",
        "bölüm": "chapter",
        "sayfa": "page",
        "yöntem": "method",
        "kaynaklar": "references",
        "tablo": "table",
        "şekil": "figure",
        "öğrenci": "student",
        "belge": "document",
        "rapor": "report",
        "çözüm": "solution",
    },
}


def _match_case(src_word: str, replacement: str) -> str:
    if src_word.isupper() and len(src_word) > 1:
        return replacement.upper()
    if src_word[:1].isupper():
        return replacement[:1].upper() + replacement[1:]
    return replacement


def _translate_block_offline_glossary(text: str, target_language: str) -> str:
    """Translate known academic/technical terms offline while keeping layout untouched."""
    glossary = _OFFLINE_GLOSSARY.get(target_language.strip().lower(), {})
    if not glossary:
        return text

    out = text
    # Replace longer multi-word phrases first cleanly at word boundaries
    sorted_terms = sorted(glossary.items(), key=lambda kv: len(kv[0]), reverse=True)
    for src_term, dst_term in sorted_terms:
        pat = re.compile(rf"\b{re.escape(src_term)}\b", flags=re.IGNORECASE)
        out = pat.sub(lambda m: _match_case(m.group(0), dst_term), out)
    return out


def _translate_blocks_llm(
    cfg: AiConfig,
    texts: list[str],
    *,
    source_language: str,
    target_language: str,
) -> tuple[list[str], str]:
    """Translate a page's text blocks as a structured JSON array via Cloud or Ollama."""
    payload_items = [{"id": i, "text": t} for i, t in enumerate(texts)]
    sys_prompt = (
        f"You are an expert technical translator. Translate each JSON item's 'text' from "
        f"{source_language} to {target_language}. Preserve numbers, equations, symbols, and proper acronyms. "
        "Return ONLY a JSON array of objects [{\"id\": 0, \"translation\": \"...\"}] matching every input id."
    )
    user_prompt = json.dumps(payload_items, ensure_ascii=False)
    raw, label = generate_text(
        cfg,
        system_prompt=sys_prompt,
        user_prompt=user_prompt,
        json_mode=True,
        temperature=0.1,
        max_tokens=3000,
    )

    try:
        parsed = extract_json_payload(raw)
        if isinstance(parsed, dict) and "items" in parsed:
            parsed = parsed["items"]
        if isinstance(parsed, list):
            by_id: dict[int, str] = {}
            for entry in parsed:
                if isinstance(entry, dict) and "id" in entry:
                    val = entry.get("translation") or entry.get("text") or ""
                    if str(val).strip():
                        by_id[int(entry["id"])] = str(val).strip()
            if len(by_id) > 0:
                return ([by_id.get(i, texts[i]) for i in range(len(texts))], label)
    except Exception:
        pass

    # Fallback: translate block-by-block if batch JSON was malformed
    out_list: list[str] = []
    for t in texts:
        single_raw, label = generate_text(
            cfg,
            system_prompt=f"Translate faithfully to {target_language}. Output ONLY the translated text.",
            user_prompt=t,
            temperature=0.1,
            max_tokens=1024,
        )
        out_list.append(single_raw.strip() or t)
    return (out_list, label)


def _insert_translated_htmlbox_fit(
    page: fitz.Page,
    rect: fitz.Rect,
    text: str,
    *,
    base_size: float,
    bold: bool,
    italic: bool,
    color_hex: str,
) -> None:
    """Insert translated UTF-8 HTML into the block bbox, allowing modest downward expansion if needed."""
    weight = "font-weight:bold;" if bold else ""
    style = "font-style:italic;" if italic else ""
    escaped = html.escape(text).replace("\n", "<br/>")
    cur_size = max(7.0, min(36.0, float(base_size)))
    # Pad rect slightly right/downward so expanded translations never clip inside tight glyphs
    target_rect = fitz.Rect(
        rect.x0,
        rect.y0,
        min(float(page.rect.width) - 6.0, rect.x1 + 10.0),
        min(float(page.rect.height) - 6.0, rect.y1 + max(8.0, cur_size * 0.6)),
    )
    snippet = (
        "<div style=\"font-family:'Segoe UI',Arial,sans-serif;font-variant-ligatures:none;"
        f"font-size:{cur_size:.1f}pt;line-height:1.18;color:#{color_hex};{weight}{style}\">"
        f"{escaped}</div>"
    )
    page.insert_htmlbox(target_rect, snippet)


def translate_pdf_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    target_language: str = "Turkish",
    source_language: str = "Auto",
    output_mode: Literal["pdf", "bilingual_md"] = "pdf",
    page_range: str = "all",
    ai_config: AiConfig | None = None,
    password: str | None = None,
) -> dict[str, Any]:
    """Translate PDF text blocks in-place (preserving figures/layout) or to bilingual Markdown."""
    cfg = ai_config or AiConfig()
    tier, engine_label = resolve_active_provider(cfg)

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    warnings: list[str] = []

    if tier == "offline_builtin":
        warnings.append(
            "Used offline glossary fallback (no local Ollama or consented Cloud API configured). "
            "Enable Ollama or Hybrid Cloud API in Settings for full neural translation."
        )

    doc = _open_authenticated(file_path, password)
    out_doc = fitz.open() if output_mode == "pdf" else None
    bilingual_sections: list[str] = []
    blocks_translated = 0

    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        total = len(indices)

        for idx_pos, p_idx in enumerate(indices, start=1):
            ctx.update_progress(
                int((idx_pos - 1) / max(1, total) * 85) + 8,
                f"Translating page {p_idx + 1} ({idx_pos}/{total})...",
            )
            src_page = doc[p_idx]
            page_dict = src_page.get_text("dict", sort=True)

            block_records: list[dict[str, Any]] = []
            for blk in page_dict.get("blocks", []):
                if blk.get("type") != 0:
                    continue
                spans = [
                    sp
                    for ln in blk.get("lines", [])
                    for sp in ln.get("spans", [])
                    if str(sp.get("text", "")).strip()
                ]
                if not spans:
                    continue
                raw_txt = " ".join(
                    "".join(str(sp.get("text", "")) for sp in ln.get("spans", []))
                    for ln in blk.get("lines", [])
                )
                cleaned = re.sub(
                    r"\s+",
                    " ",
                    unicodedata.normalize("NFKC", raw_txt).replace("\xa0", " "),
                ).strip()
                if not cleaned:
                    continue

                sizes = [float(sp.get("size", 11.0)) for sp in spans]
                flags = int(spans[0].get("flags", 0))
                color_int = int(spans[0].get("color", 0)) & 0xFFFFFF
                block_records.append(
                    {
                        "rect": fitz.Rect(blk["bbox"]),
                        "text": cleaned,
                        "size": statistics.median(sizes) if sizes else 11.0,
                        "bold": bool(flags & 16),
                        "italic": bool(flags & 2),
                        "color_hex": f"{color_int:06X}",
                    }
                )

            if not block_records:
                if out_doc is not None:
                    out_doc.insert_pdf(doc, from_page=p_idx, to_page=p_idx)
                continue

            src_texts = [b["text"] for b in block_records]
            if tier == "offline_builtin":
                translated_texts = [
                    _translate_block_offline_glossary(t, target_language)
                    for t in src_texts
                ]
            else:
                translated_texts, engine_label = _translate_blocks_llm(
                    cfg,
                    src_texts,
                    source_language=source_language,
                    target_language=target_language,
                )

            blocks_translated += len(translated_texts)

            if out_doc is not None:
                out_doc.insert_pdf(doc, from_page=p_idx, to_page=p_idx)
                dst_page = out_doc[-1]
                for rec in block_records:
                    dst_page.add_redact_annot(rec["rect"])
                dst_page.apply_redactions(
                    images=fitz.PDF_REDACT_IMAGE_NONE,
                    graphics=fitz.PDF_REDACT_LINE_ART_NONE,
                )
                for rec, tr_txt in zip(block_records, translated_texts):
                    _insert_translated_htmlbox_fit(
                        dst_page,
                        rec["rect"],
                        tr_txt,
                        base_size=rec["size"],
                        bold=rec["bold"],
                        italic=rec["italic"],
                        color_hex=rec["color_hex"],
                    )

            rows = [
                f"| {s.replace('|', '\\|')} | {t.replace('|', '\\|')} |"
                for s, t in zip(src_texts, translated_texts)
            ]
            bilingual_sections.append(
                f"### Page {p_idx + 1}\n\n"
                f"| Source | Translation ({target_language}) |\n"
                "| --- | --- |\n"
                + "\n".join(rows)
            )

        bilingual_md = "\n\n".join(bilingual_sections).strip()
        if out_doc is not None:
            ctx.update_progress(95, "Saving translated PDF...")
            out_doc.save(str(out), garbage=3, deflate=True)
        else:
            out.write_text(bilingual_md, encoding="utf-8")

        ctx.update_progress(100, "Translation completed.")
        return {
            "output_path": str(out),
            "output_mode": output_mode,
            "target_language": target_language,
            "page_count": len(indices),
            "blocks_translated": blocks_translated,
            "engine_used": engine_label,
            "bilingual_preview": bilingual_md[:60000],
            "warnings": warnings,
            "output_bytes": out.stat().st_size,
        }
    finally:
        if out_doc is not None:
            out_doc.close()
        doc.close()

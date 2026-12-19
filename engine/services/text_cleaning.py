"""Shared text extraction, header/footer removal, and chunking for TXT, EPUB, and TTS."""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter

import pymupdf as fitz

_PAGE_NUM_PATTERNS = [
    re.compile(r"^\s*[-–—]?\s*\d{1,4}\s*[-–—]?\s*$"),
    re.compile(r"^\s*(?:page|sayfa)\s+\d+(?:\s+(?:of|/)\s+\d+)?\s*$", re.IGNORECASE),
    re.compile(r"^\s*\d+\s*/\s*\d+\s*$"),
]

_HYPHEN_BREAK_RE = re.compile(r"([^\W\d_])-\s*\r?\n\s*([^\W\d_])", re.UNICODE)


def normalize_margin_candidate(text: str) -> str:
    """Normalize text for repeating header/footer detection across pages."""
    norm = unicodedata.normalize("NFKC", text or "").replace("\xa0", " ").strip().lower()
    norm = re.sub(r"\d", "#", norm)
    return re.sub(r"\s+", " ", norm).strip()


def is_page_number_line(text: str) -> bool:
    """Return True if a block consists solely of a standalone page-number marker."""
    cleaned = unicodedata.normalize("NFKC", text or "").replace("\xa0", " ").strip()
    if not cleaned:
        return False
    return any(pat.match(cleaned) for pat in _PAGE_NUM_PATTERNS)


def _is_margin_bbox(bbox: tuple[float, float, float, float], page_height: float) -> bool:
    if page_height <= 0:
        return False
    mid_y = (float(bbox[1]) + float(bbox[3])) * 0.5
    return mid_y <= page_height * 0.08 or mid_y >= page_height * 0.92


def detect_repeating_margin_texts(doc: fitz.Document, page_indices: list[int]) -> set[str]:
    """Find normalized texts appearing in top/bottom 8% margins on >=50% of pages (min 2)."""
    if len(page_indices) < 2:
        return set()

    page_hits: Counter[str] = Counter()
    for p_idx in page_indices:
        page = doc[p_idx]
        p_h = float(page.rect.height or 0.0)
        seen_on_page: set[str] = set()
        for blk in page.get_text("blocks", sort=True):
            if len(blk) < 7 or blk[6] != 0:
                continue
            bbox = (float(blk[0]), float(blk[1]), float(blk[2]), float(blk[3]))
            if not _is_margin_bbox(bbox, p_h):
                continue
            norm = normalize_margin_candidate(str(blk[4]))
            if norm and norm not in seen_on_page:
                seen_on_page.add(norm)
                page_hits[norm] += 1

    threshold = max(2, math.ceil(len(page_indices) * 0.5))
    return {txt for txt, cnt in page_hits.items() if cnt >= threshold}


def clean_block_text(raw_text: str, *, dehyphenate: bool = True) -> str:
    """Normalize ligatures, optionally re-join hyphenated breaks, and collapse line wraps."""
    txt = unicodedata.normalize("NFKC", raw_text or "").replace("\xa0", " ")
    if dehyphenate:
        txt = _HYPHEN_BREAK_RE.sub(r"\1\2", txt)
    lines = [re.sub(r"\s+", " ", ln).strip() for ln in txt.splitlines()]
    joined = " ".join(ln for ln in lines if ln)
    return re.sub(r"\s+", " ", joined).strip()


def extract_clean_pages(
    doc: fitz.Document,
    page_indices: list[int],
    *,
    strip_headers_footers: bool = True,
    dehyphenate: bool = True,
) -> list[tuple[int, str]]:
    """Extract cleaned reading-order text per selected 0-based page index."""
    repeating = (
        detect_repeating_margin_texts(doc, page_indices)
        if strip_headers_footers
        else set()
    )
    flags = getattr(fitz, "TEXT_DEHYPHENATE", 0) if dehyphenate else 0

    results: list[tuple[int, str]] = []
    for p_idx in page_indices:
        page = doc[p_idx]
        blocks = page.get_text("blocks", sort=True, flags=flags)
        paragraphs: list[str] = []
        for blk in blocks:
            if len(blk) < 7 or blk[6] != 0:
                continue
            raw_txt = str(blk[4] or "")
            if strip_headers_footers:
                if is_page_number_line(raw_txt):
                    continue
                if normalize_margin_candidate(raw_txt) in repeating:
                    continue
            cleaned = clean_block_text(raw_txt, dehyphenate=dehyphenate)
            if cleaned:
                paragraphs.append(cleaned)
        results.append((p_idx + 1, "\n\n".join(paragraphs)))
    return results


def _split_long_sentence(sentence: str, max_chars: int) -> list[str]:
    words = sentence.split()
    if not words:
        return []
    chunks: list[str] = []
    cur = ""
    for word in words:
        candidate = word if not cur else f"{cur} {word}"
        if len(candidate) <= max_chars:
            cur = candidate
        else:
            if cur:
                chunks.append(cur)
                cur = word
            else:
                # Single unbroken token longer than max_chars: hard-slice only as last resort
                for i in range(0, len(word), max_chars):
                    chunks.append(word[i : i + max_chars])
                cur = ""
    if cur:
        chunks.append(cur)
    return chunks


def split_into_chunks(text: str, max_chars: int = 1800) -> list[str]:
    """Split text cleanly at paragraph, then sentence, then word boundaries."""
    limit = max(200, int(max_chars))
    cleaned = unicodedata.normalize("NFKC", text or "").strip()
    if not cleaned:
        return []

    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", cleaned) if p.strip()]
    chunks: list[str] = []
    current = ""

    for para in paragraphs:
        candidate = para if not current else f"{current}\n\n{para}"
        if len(candidate) <= limit:
            current = candidate
            continue

        if current:
            chunks.append(current)
            current = ""

        if len(para) <= limit:
            current = para
            continue

        sentences = [s.strip() for s in re.split(r"(?<=[.!?…])\s+", para) if s.strip()]
        for sent in sentences:
            s_cand = sent if not current else f"{current} {sent}"
            if len(s_cand) <= limit:
                current = s_cand
            else:
                if current:
                    chunks.append(current)
                    current = ""
                if len(sent) <= limit:
                    current = sent
                else:
                    sub_chunks = _split_long_sentence(sent, limit)
                    if sub_chunks:
                        chunks.extend(sub_chunks[:-1])
                        current = sub_chunks[-1]

    if current:
        chunks.append(current)
    return chunks

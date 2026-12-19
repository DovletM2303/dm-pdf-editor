"""Organize PDF domain service: Merge, Split, Remove, Extract, Organize, and Blank Detection."""

from __future__ import annotations

import re
import shutil
import zipfile
from pathlib import Path
from typing import Any

import numpy as np
import pymupdf as fitz

from core.jobs import JobContext


def parse_page_ranges(spec: str | None, max_pages: int) -> list[int]:
    """Parse human page ranges ('1, 3-5, odd, 8-end, 5-3') into 0-based indices."""
    if max_pages < 1:
        raise ValueError("PDF has zero pages.")

    if spec is None or not spec.strip():
        return list(range(max_pages))

    cleaned = spec.strip().lower()
    if cleaned == "all":
        return list(range(max_pages))
    if cleaned == "odd":
        return [i for i in range(max_pages) if (i + 1) % 2 == 1]
    if cleaned == "even":
        return [i for i in range(max_pages) if (i + 1) % 2 == 0]

    indices: list[int] = []
    tokens = [t.strip() for t in re.split(r"[,;]+", cleaned) if t.strip()]
    if not tokens:
        raise ValueError("Page range specification is empty or invalid.")

    for token in tokens:
        if token == "odd":
            indices.extend(i for i in range(max_pages) if (i + 1) % 2 == 1)
            continue
        if token == "even":
            indices.extend(i for i in range(max_pages) if (i + 1) % 2 == 0)
            continue

        if "-" in token:
            parts = token.split("-", 1)
            if len(parts) != 2:
                raise ValueError(f"Invalid range token: '{token}'")
            left, right = parts[0].strip(), parts[1].strip()
            if not left.isdigit():
                raise ValueError(f"Invalid start page in range: '{token}'")
            start_p = int(left)
            if right in ("", "end"):
                end_p = max_pages
            elif right.isdigit():
                end_p = int(right)
            else:
                raise ValueError(f"Invalid end page in range: '{token}'")

            if start_p < 1 or start_p > max_pages or end_p < 1 or end_p > max_pages:
                raise ValueError(
                    f"Page range '{token}' is out of bounds (1..{max_pages})."
                )

            step = 1 if end_p >= start_p else -1
            for p in range(start_p, end_p + step, step):
                indices.append(p - 1)
        else:
            if not token.isdigit():
                raise ValueError(f"Invalid page number: '{token}'")
            p = int(token)
            if p < 1 or p > max_pages:
                raise ValueError(f"Page {p} is out of bounds (1..{max_pages}).")
            indices.append(p - 1)

    return indices


def _sanitize_filename(name: str, fallback: str = "part") -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "_", name).strip(" ._")
    return cleaned[:64] if cleaned else fallback


def _open_authenticated(file_path: str, password: str | None = None) -> fitz.Document:
    path = Path(file_path)
    if not path.exists() or not path.is_file():
        raise FileNotFoundError(f"PDF file not found: {file_path}")
    doc = fitz.open(str(path))
    if doc.needs_pass:
        if not password or not doc.authenticate(password):
            doc.close()
            raise ValueError(f"Invalid or missing password for '{path.name}'.")
    return doc


def _atomic_save_pdf(doc: fitz.Document, staging_file: Path, output_path: Path) -> int:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(staging_file), garbage=3, deflate=True)
    shutil.move(str(staging_file), str(output_path))
    return output_path.stat().st_size


def detect_blank_pages(
    file_path: str,
    password: str | None = None,
    ink_ratio_threshold: float = 0.0015,
) -> dict[str, Any]:
    """Detect visually blank pages (no text and negligible non-white pixels)."""
    doc = _open_authenticated(file_path, password)
    try:
        blank_pages: list[int] = []
        for idx in range(len(doc)):
            page = doc[idx]
            text = (page.get_text("text") or "").strip()
            if text:
                continue

            pix = page.get_pixmap(dpi=36, colorspace=fitz.csGRAY, alpha=False)
            samples = np.frombuffer(pix.samples, dtype=np.uint8)
            if samples.size == 0:
                blank_pages.append(idx + 1)
                continue
            dark_ratio = float(np.count_nonzero(samples < 245)) / float(samples.size)
            if dark_ratio < ink_ratio_threshold:
                blank_pages.append(idx + 1)

        return {
            "file_path": str(Path(file_path).resolve()),
            "page_count": len(doc),
            "blank_pages": blank_pages,
        }
    finally:
        doc.close()


def merge_pdfs_job(
    ctx: JobContext,
    items: list[dict[str, Any]],
    output_path: str,
    preserve_bookmarks: bool = True,
    add_file_bookmarks: bool = True,
    insert_blank_separator: bool = False,
) -> dict[str, Any]:
    """Merge multiple PDFs with per-file page ranges, TOC mapping, and blank separators."""
    if not items:
        raise ValueError("Select at least one PDF file to merge.")

    out_doc = fitz.open()
    merged_toc: list[list[Any]] = []
    last_width, last_height = 595.0, 842.0

    try:
        total_items = len(items)
        for item_idx, item in enumerate(items):
            ctx.check_cancelled()
            file_path = item["file_path"]
            page_range = item.get("page_range")
            password = item.get("password")

            src_doc = _open_authenticated(file_path, password)
            try:
                indices = parse_page_ranges(page_range, len(src_doc))
                if not indices:
                    continue

                if insert_blank_separator and len(out_doc) > 0:
                    out_doc.new_page(width=last_width, height=last_height)

                start_page_1based = len(out_doc) + 1
                page_map: dict[int, int] = {}

                for target_offset, src_idx in enumerate(indices):
                    out_doc.insert_pdf(
                        src_doc,
                        from_page=src_idx,
                        to_page=src_idx,
                        links=True,
                        annots=True,
                    )
                    # Map first occurrence of 1-based source page to 1-based target page
                    page_map.setdefault(src_idx + 1, start_page_1based + target_offset)

                last_page = out_doc[-1]
                last_width = float(last_page.rect.width)
                last_height = float(last_page.rect.height)

                file_title = Path(file_path).stem
                if add_file_bookmarks:
                    merged_toc.append([1, file_title, start_page_1based])

                if preserve_bookmarks:
                    src_toc = src_doc.get_toc(simple=True) or []
                    level_shift = 1 if add_file_bookmarks else 0
                    for lvl, title, src_p in src_toc:
                        if src_p in page_map:
                            merged_toc.append(
                                [max(1, int(lvl) + level_shift), str(title), page_map[src_p]]
                            )
            finally:
                src_doc.close()

            pct = 10 + int(((item_idx + 1) / total_items) * 80)
            ctx.update_progress(pct, f"Merged {item_idx + 1} of {total_items} file(s)")

        if len(out_doc) == 0:
            raise ValueError("No pages were selected across the input files.")

        if merged_toc:
            out_doc.set_toc(merged_toc)

        ctx.update_progress(95, "Writing merged PDF...")
        dest = Path(output_path)
        size_bytes = _atomic_save_pdf(out_doc, ctx.temp_dir / "merged.pdf", dest)

        return {
            "output_path": str(dest.resolve()),
            "total_pages": len(out_doc),
            "source_count": total_items,
            "bookmark_count": len(merged_toc),
            "size_bytes": size_bytes,
        }
    finally:
        out_doc.close()


def _serialize_subset_size(src_doc: fitz.Document, start_idx: int, end_idx: int) -> int:
    sub = fitz.open()
    try:
        sub.insert_pdf(src_doc, from_page=start_idx, to_page=end_idx)
        data = sub.tobytes(garbage=3, deflate=True)
        return len(data)
    finally:
        sub.close()


def split_pdf_job(
    ctx: JobContext,
    file_path: str,
    mode: str,
    output_dir: str | None = None,
    package_as_zip: bool = False,
    output_zip_path: str | None = None,
    ranges_spec: str = "",
    every_n: int = 1,
    bookmark_level: int = 1,
    max_size_mb: float = 5.0,
    password: str | None = None,
) -> dict[str, Any]:
    """Split a PDF by ranges, every N pages, bookmarks, or target max MB size."""
    doc = _open_authenticated(file_path, password)
    stem = _sanitize_filename(Path(file_path).stem, "document")
    warnings: list[str] = []

    try:
        total_pages = len(doc)
        if total_pages == 0:
            raise ValueError("PDF has zero pages.")

        # Each chunk is (part_label, list_of_0_based_page_indices)
        chunks: list[tuple[str, list[int]]] = []

        if mode == "ranges":
            segments = [
                s.strip() for s in re.split(r"[,;]+", ranges_spec or "") if s.strip()
            ]
            if not segments:
                raise ValueError("Provide at least one page range (e.g. '1-3, 4-6').")
            for idx, seg in enumerate(segments, start=1):
                pages = parse_page_ranges(seg, total_pages)
                chunks.append((f"part_{idx:02d}_r{_sanitize_filename(seg)}", pages))

        elif mode == "every_n":
            if every_n < 1:
                raise ValueError("Pages per split must be at least 1.")
            for idx, start in enumerate(range(0, total_pages, every_n), start=1):
                end = min(total_pages, start + every_n)
                chunks.append((f"part_{idx:02d}_p{start + 1}-{end}", list(range(start, end))))

        elif mode == "bookmarks":
            toc = doc.get_toc(simple=True) or []
            filtered = [
                (int(lvl), str(title), int(p))
                for lvl, title, p in toc
                if int(lvl) <= max(1, bookmark_level) and 1 <= int(p) <= total_pages
            ]
            if not filtered:
                raise ValueError("This PDF does not contain any bookmarks at the selected level.")

            # Deduplicate starting pages preserving earliest title
            starts: list[tuple[int, str]] = []
            seen_pages: set[int] = set()
            for _lvl, title, p in sorted(filtered, key=lambda x: x[2]):
                if p not in seen_pages:
                    seen_pages.add(p)
                    starts.append((p, title))

            part_idx = 1
            if starts[0][0] > 1:
                pre_end = starts[0][0] - 1
                chunks.append((f"{part_idx:02d}_preface", list(range(0, pre_end))))
                part_idx += 1

            for idx, (start_p, title) in enumerate(starts):
                end_p = (
                    starts[idx + 1][0] - 1 if idx + 1 < len(starts) else total_pages
                )
                if end_p >= start_p:
                    safe_title = _sanitize_filename(title, f"section_{part_idx}")
                    chunks.append(
                        (f"{part_idx:02d}_{safe_title}", list(range(start_p - 1, end_p)))
                    )
                    part_idx += 1

        elif mode == "max_size_mb":
            if max_size_mb <= 0:
                raise ValueError("Target max size (MB) must be positive.")
            limit_bytes = int(max_size_mb * 1024 * 1024)
            start = 0
            part_idx = 1
            while start < total_pages:
                ctx.check_cancelled()
                single_size = _serialize_subset_size(doc, start, start)
                if single_size > limit_bytes:
                    warnings.append(
                        f"Page {start + 1} alone ({single_size / (1024 * 1024):.2f} MB) exceeds {max_size_mb:.2f} MB limit."
                    )
                    chunks.append((f"part_{part_idx:02d}_p{start + 1}", [start]))
                    start += 1
                    part_idx += 1
                    continue

                lo, hi = start, total_pages - 1
                best = start
                while lo <= hi:
                    mid = (lo + hi) // 2
                    sz = _serialize_subset_size(doc, start, mid)
                    if sz <= limit_bytes:
                        best = mid
                        lo = mid + 1
                    else:
                        hi = mid - 1
                chunks.append(
                    (f"part_{part_idx:02d}_p{start + 1}-{best + 1}", list(range(start, best + 1)))
                )
                start = best + 1
                part_idx += 1
        else:
            raise ValueError(f"Unsupported split mode: '{mode}'")

        target_dir = (
            ctx.temp_dir / "split_parts" if package_as_zip else Path(output_dir or "")
        )
        if not package_as_zip and not output_dir:
            raise ValueError("Provide an output folder when not packaging as ZIP.")
        target_dir.mkdir(parents=True, exist_ok=True)

        written_files: list[dict[str, Any]] = []
        total_chunks = len(chunks)
        for idx, (label, page_indices) in enumerate(chunks):
            ctx.check_cancelled()
            part_name = f"{stem}_{label}.pdf"
            part_path = target_dir / part_name

            out_part = fitz.open()
            try:
                for p_idx in page_indices:
                    out_part.insert_pdf(doc, from_page=p_idx, to_page=p_idx)
                size_bytes = _atomic_save_pdf(
                    out_part, ctx.temp_dir / f"tmp_part_{idx}.pdf", part_path
                )
            finally:
                out_part.close()

            written_files.append(
                {
                    "file_name": part_name,
                    "file_path": str(part_path.resolve()),
                    "page_count": len(page_indices),
                    "size_bytes": size_bytes,
                }
            )
            pct = 15 + int(((idx + 1) / max(1, total_chunks)) * 75)
            ctx.update_progress(pct, f"Created split part {idx + 1} of {total_chunks}")

        zip_result_path: str | None = None
        if package_as_zip:
            if not output_zip_path:
                raise ValueError("Provide output_zip_path when package_as_zip is enabled.")
            zip_dest = Path(output_zip_path)
            zip_dest.parent.mkdir(parents=True, exist_ok=True)
            tmp_zip = ctx.temp_dir / "split_bundle.zip"
            with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for item in written_files:
                    zf.write(item["file_path"], arcname=item["file_name"])
            shutil.move(str(tmp_zip), str(zip_dest))
            zip_result_path = str(zip_dest.resolve())

        return {
            "mode": mode,
            "part_count": len(written_files),
            "output_dir": None if package_as_zip else str(target_dir.resolve()),
            "output_path": zip_result_path or str(target_dir.resolve()),
            "zip_path": zip_result_path,
            "files": written_files,
            "warnings": warnings,
        }
    finally:
        doc.close()


def _resolve_pages_input(pages_input: list[int] | str, max_pages: int) -> list[int]:
    if isinstance(pages_input, str):
        return parse_page_ranges(pages_input, max_pages)
    indices: list[int] = []
    for p in pages_input:
        if not isinstance(p, int) or p < 1 or p > max_pages:
            raise ValueError(f"Page {p} is out of bounds (1..{max_pages}).")
        indices.append(p - 1)
    return indices


def remove_pages_job(
    ctx: JobContext,
    file_path: str,
    output_path: str,
    pages_to_remove: list[int] | str,
    password: str | None = None,
) -> dict[str, Any]:
    """Delete specified pages from a PDF while preserving remaining pages and structure."""
    doc = _open_authenticated(file_path, password)
    try:
        original_pages = len(doc)
        raw_indices = _resolve_pages_input(pages_to_remove, original_pages)
        unique_indices = sorted(set(raw_indices), reverse=True)

        if not unique_indices:
            raise ValueError("Select at least one page to remove.")
        if len(unique_indices) >= original_pages:
            raise ValueError("Cannot remove every page from a PDF.")

        ctx.update_progress(25, f"Removing {len(unique_indices)} page(s)...")
        for step, idx in enumerate(unique_indices):
            ctx.check_cancelled()
            doc.delete_page(idx)
            pct = 25 + int(((step + 1) / len(unique_indices)) * 60)
            ctx.update_progress(pct, f"Removed {step + 1} of {len(unique_indices)} page(s)")

        dest = Path(output_path)
        size_bytes = _atomic_save_pdf(doc, ctx.temp_dir / "removed.pdf", dest)

        return {
            "output_path": str(dest.resolve()),
            "original_pages": original_pages,
            "removed_count": len(unique_indices),
            "remaining_pages": len(doc),
            "size_bytes": size_bytes,
        }
    finally:
        doc.close()


def extract_pages_job(
    ctx: JobContext,
    file_path: str,
    pages_to_extract: list[int] | str,
    combine_into_single_pdf: bool = True,
    output_path: str | None = None,
    output_dir: str | None = None,
    package_as_zip: bool = False,
    password: str | None = None,
) -> dict[str, Any]:
    """Extract selected pages into one PDF or individual single-page PDFs (folder/ZIP)."""
    doc = _open_authenticated(file_path, password)
    stem = _sanitize_filename(Path(file_path).stem, "extracted")
    try:
        indices = _resolve_pages_input(pages_to_extract, len(doc))
        if not indices:
            raise ValueError("Select at least one page to extract.")

        if combine_into_single_pdf:
            if not output_path:
                raise ValueError("Provide output_path for combined extracted PDF.")
            out_doc = fitz.open()
            try:
                for step, idx in enumerate(indices):
                    ctx.check_cancelled()
                    out_doc.insert_pdf(doc, from_page=idx, to_page=idx)
                    pct = 15 + int(((step + 1) / len(indices)) * 75)
                    ctx.update_progress(pct, f"Extracted page {idx + 1}")
                dest = Path(output_path)
                size_bytes = _atomic_save_pdf(out_doc, ctx.temp_dir / "extracted.pdf", dest)
                return {
                    "combined": True,
                    "extracted_count": len(indices),
                    "output_path": str(dest.resolve()),
                    "files": [
                        {
                            "file_name": dest.name,
                            "file_path": str(dest.resolve()),
                            "page_count": len(out_doc),
                            "size_bytes": size_bytes,
                        }
                    ],
                    "size_bytes": size_bytes,
                }
            finally:
                out_doc.close()

        # Separate single-page PDFs
        target_dir = (
            ctx.temp_dir / "extracted_pages" if package_as_zip else Path(output_dir or "")
        )
        if not package_as_zip and not output_dir:
            raise ValueError("Provide output_dir for separate extracted pages.")
        target_dir.mkdir(parents=True, exist_ok=True)

        written: list[dict[str, Any]] = []
        for step, idx in enumerate(indices):
            ctx.check_cancelled()
            file_name = f"{stem}_page_{idx + 1:03d}.pdf"
            part_path = target_dir / file_name
            out_single = fitz.open()
            try:
                out_single.insert_pdf(doc, from_page=idx, to_page=idx)
                sz = _atomic_save_pdf(
                    out_single, ctx.temp_dir / f"tmp_extract_{step}.pdf", part_path
                )
            finally:
                out_single.close()
            written.append(
                {
                    "file_name": file_name,
                    "file_path": str(part_path.resolve()),
                    "page_count": 1,
                    "size_bytes": sz,
                }
            )
            pct = 15 + int(((step + 1) / len(indices)) * 75)
            ctx.update_progress(pct, f"Exported page {idx + 1}")

        if package_as_zip:
            if not output_path:
                raise ValueError("Provide output_path (.zip) when package_as_zip is enabled.")
            zip_dest = Path(output_path)
            zip_dest.parent.mkdir(parents=True, exist_ok=True)
            tmp_zip = ctx.temp_dir / "extracted_bundle.zip"
            with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                for item in written:
                    zf.write(item["file_path"], arcname=item["file_name"])
            shutil.move(str(tmp_zip), str(zip_dest))
            return {
                "combined": False,
                "extracted_count": len(written),
                "output_path": str(zip_dest.resolve()),
                "zip_path": str(zip_dest.resolve()),
                "files": written,
                "size_bytes": zip_dest.stat().st_size,
            }

        return {
            "combined": False,
            "extracted_count": len(written),
            "output_dir": str(target_dir.resolve()),
            "output_path": str(target_dir.resolve()),
            "files": written,
            "size_bytes": sum(f["size_bytes"] for f in written),
        }
    finally:
        doc.close()


def organize_pdf_job(
    ctx: JobContext,
    sources: list[dict[str, Any]],
    operations: list[dict[str, Any]],
    output_path: str,
) -> dict[str, Any]:
    """Compose a PDF from reordered/rotated/duplicated pages across sources and blank inserts."""
    if not operations:
        raise ValueError("Organized document must contain at least one page.")

    opened_docs: list[fitz.Document] = []
    out_doc = fitz.open()
    blank_pages_added = 0
    sources_used: set[int] = set()

    try:
        for src in sources:
            opened_docs.append(
                _open_authenticated(src["file_path"], src.get("password"))
            )

        total_ops = len(operations)
        for step, op in enumerate(operations):
            ctx.check_cancelled()
            kind = op.get("kind")
            rotation_delta = int(op.get("rotation_delta", 0)) % 360

            if kind == "source_page":
                src_idx = int(op["source_index"])
                page_num = int(op["page_number"])
                if src_idx < 0 or src_idx >= len(opened_docs):
                    raise ValueError(f"Invalid source_index: {src_idx}")
                src_doc = opened_docs[src_idx]
                if page_num < 1 or page_num > len(src_doc):
                    raise ValueError(
                        f"Page {page_num} out of bounds for source {src_idx} (1..{len(src_doc)})."
                    )
                out_doc.insert_pdf(
                    src_doc,
                    from_page=page_num - 1,
                    to_page=page_num - 1,
                    links=True,
                    annots=True,
                )
                target_page = out_doc[-1]
                if rotation_delta:
                    target_page.set_rotation((target_page.rotation + rotation_delta) % 360)
                sources_used.add(src_idx)

            elif kind == "blank_page":
                width_pt = float(op.get("width_pt", 595.0))
                height_pt = float(op.get("height_pt", 842.0))
                new_p = out_doc.new_page(width=width_pt, height=height_pt)
                if rotation_delta:
                    new_p.set_rotation(rotation_delta)
                blank_pages_added += 1
            else:
                raise ValueError(f"Unknown organize operation kind: '{kind}'")

            pct = 10 + int(((step + 1) / total_ops) * 82)
            ctx.update_progress(pct, f"Assembled page {step + 1} of {total_ops}")

        dest = Path(output_path)
        size_bytes = _atomic_save_pdf(out_doc, ctx.temp_dir / "organized.pdf", dest)

        return {
            "output_path": str(dest.resolve()),
            "total_pages": len(out_doc),
            "sources_used": len(sources_used),
            "blank_pages_added": blank_pages_added,
            "size_bytes": size_bytes,
        }
    finally:
        out_doc.close()
        for doc in opened_docs:
            doc.close()

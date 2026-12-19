"""M8.1 PDF to Markdown service powered by pymupdf4llm with local image extraction."""

from __future__ import annotations

import re
import shutil
import unicodedata
from pathlib import Path
from typing import Any, Literal

import pymupdf4llm

from core.jobs import JobContext
from services.organize import _open_authenticated, parse_page_ranges

_HEADING_RE = re.compile(r"^#{1,6}\s+\S", re.MULTILINE)
_MD_TABLE_SEP_RE = re.compile(r"^\s*\|?[\s:-]+\|[\s|:-]+\s*$", re.MULTILINE)
_HTML_TABLE_RE = re.compile(r"<table\b", re.IGNORECASE)
_MD_IMAGE_LINK_RE = re.compile(r"!\[([^\]]*)\]\(([^)]+)\)")


def pdf_to_markdown_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    page_range: str = "all",
    extract_images: bool = True,
    image_dpi: int = 150,
    include_headers: bool = False,
    include_footers: bool = False,
    page_separators: bool = True,
    table_output: Literal["markdown", "html"] = "markdown",
    password: str | None = None,
) -> dict[str, Any]:
    """Convert PDF pages into structured Markdown preserving headings, tables, and local images."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    clamped_dpi = max(72, min(300, int(image_dpi)))

    images_dir: Path | None = None
    if extract_images:
        images_dir = out.parent / f"{out.stem}_images"
        images_dir.mkdir(parents=True, exist_ok=True)

    doc = _open_authenticated(file_path, password)
    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        ctx.update_progress(15, f"Analyzing structure across {len(indices)} page(s)...")

        common_kwargs: dict[str, Any] = {
            "pages": indices,
            "write_images": extract_images,
            "image_path": str(images_dir) if images_dir else "",
            "image_format": "png",
            "dpi": clamped_dpi,
            "header": include_headers,
            "footer": include_footers,
            "page_separators": page_separators,
            "use_ocr": False,
            "show_progress": False,
        }

        try:
            md_raw = pymupdf4llm.to_markdown(
                doc,
                **common_kwargs,
                render_html_tables=(table_output == "html"),
            )
        except TypeError:
            md_raw = pymupdf4llm.to_markdown(doc, **common_kwargs)

        ctx.check_cancelled()
        ctx.update_progress(75, "Normalizing Markdown and local image links...")

        md_text = unicodedata.normalize("NFKC", str(md_raw or "")).replace("\xa0", " ")

        extracted_images: list[str] = []
        if images_dir is not None and images_dir.exists():
            saved_files = sorted(
                p for p in images_dir.iterdir() if p.is_file() and p.suffix.lower() == ".png"
            )
            extracted_images = [str(p) for p in saved_files]
            saved_names = {p.name for p in saved_files}

            if saved_files:
                def _rewrite_img(m: re.Match[str]) -> str:
                    alt = m.group(1)
                    raw_target = m.group(2).strip().strip("<>").replace("\\", "/")
                    base_name = raw_target.rsplit("/", 1)[-1]
                    if base_name in saved_names:
                        return f"![{alt}]({images_dir.name}/{base_name})"
                    return m.group(0)

                md_text = _MD_IMAGE_LINK_RE.sub(_rewrite_img, md_text)
            else:
                shutil.rmtree(images_dir, ignore_errors=True)
                images_dir = None

        ctx.update_progress(92, "Writing Markdown file...")
        out.write_text(md_text, encoding="utf-8")

        heading_count = len(_HEADING_RE.findall(md_text))
        table_count = (
            len(_HTML_TABLE_RE.findall(md_text))
            if table_output == "html"
            else len(_MD_TABLE_SEP_RE.findall(md_text))
        )

        ctx.update_progress(100, "PDF to Markdown completed.")
        return {
            "output_path": str(out),
            "images_dir": str(images_dir) if images_dir else None,
            "extracted_images": extracted_images,
            "page_count": len(indices),
            "image_count": len(extracted_images),
            "heading_count": heading_count,
            "table_count": table_count,
            "char_count": len(md_text),
            "word_count": len(md_text.split()),
            "markdown_preview": md_text[:60000],
            "output_bytes": out.stat().st_size,
        }
    finally:
        doc.close()

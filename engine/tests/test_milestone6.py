"""Milestone 6 automated verification tests for all 10 Convert-to-PDF tools."""

from __future__ import annotations

import json
import unicodedata
from email.message import EmailMessage
from pathlib import Path

import httpx
import openpyxl
import pillow_heif
import pptx
import pymupdf as fitz
import pytest
from docx import Document as DocxDocument
from ebooklib import epub
from PIL import Image
from pptx.util import Inches

from main import create_app
from tests.conftest import TEST_TOKEN

pillow_heif.register_heif_opener()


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


@pytest.mark.asyncio
async def test_images_to_pdf_all_formats(tmp_path: Path):
    """M6.1: Convert JPG, transparent PNG, WebP, HEIC, and vector SVG into one PDF."""
    jpg_p = tmp_path / "photo.jpg"
    png_p = tmp_path / "alpha.png"
    webp_p = tmp_path / "graphic.webp"
    heic_p = tmp_path / "iphone.heic"
    svg_p = tmp_path / "diagram.svg"
    out_pdf = tmp_path / "images_combined.pdf"

    Image.new("RGB", (320, 200), (220, 70, 50)).save(jpg_p, format="JPEG")
    Image.new("RGBA", (240, 240), (79, 70, 229, 140)).save(png_p, format="PNG")
    Image.new("RGB", (300, 180), (16, 185, 129)).save(webp_p, format="WEBP")
    Image.new("RGB", (260, 180), (245, 158, 11)).save(heic_p, format="HEIF")
    svg_p.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150">'
        '<rect width="300" height="150" fill="#eef2ff" stroke="#4f46e5" stroke-width="3"/>'
        '<circle cx="60" cy="75" r="30" fill="#4f46e5"/>'
        '<text x="115" y="82" font-family="Arial" font-size="18" fill="#1e293b">VectorSVG</text>'
        "</svg>",
        encoding="utf-8",
    )

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-to-pdf/images",
            {
                "file_paths": [str(jpg_p), str(png_p), str(webp_p), str(heic_p), str(svg_p)],
                "output_path": str(out_pdf),
                "page_size": "A4",
                "orientation": "auto",
            },
            headers,
        )

    assert term["status"] == "completed", term
    assert term["result"]["page_count"] == 5
    assert term["result"]["vector_svg_count"] == 1
    assert out_pdf.exists()

    with fitz.open(str(out_pdf)) as doc:
        assert doc.page_count == 5
        # Last page came from vector SVG -> preserves text + vector drawings
        svg_page = doc[4]
        assert "VectorSVG" in svg_page.get_text("text")
        assert len(svg_page.get_drawings()) > 0


@pytest.mark.asyncio
async def test_word_docx_to_pdf_fallback_and_auto(tmp_path: Path):
    """M6.2: Convert .docx with headings, Turkish UTF-8 characters, and tables."""
    docx_path = tmp_path / "report.docx"
    out_offline = tmp_path / "word_offline.pdf"
    out_auto = tmp_path / "word_auto.pdf"

    d = DocxDocument()
    d.add_heading("Öğrenci Raporu Başlığı", level=1)
    d.add_paragraph("Türkçe karakter testi: ç, ğ, ı, İ, ö, ş, ü — Şüphe Yok.")
    tbl = d.add_table(rows=2, cols=2)
    tbl.cell(0, 0).text = "Module"
    tbl.cell(0, 1).text = "Status"
    tbl.cell(1, 0).text = "WordConverter"
    tbl.cell(1, 1).text = "Operational"
    d.save(str(docx_path))

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term_off = await _run_job(
            client,
            "/api/convert-to-pdf/word",
            {
                "file_path": str(docx_path),
                "output_path": str(out_offline),
                "allow_native_office": False,
            },
            headers,
        )
        term_auto = await _run_job(
            client,
            "/api/convert-to-pdf/word",
            {
                "file_path": str(docx_path),
                "output_path": str(out_auto),
                "allow_native_office": True,
            },
            headers,
        )

    assert term_off["status"] == "completed", term_off
    assert "python-docx" in term_off["result"]["engine_used"]
    assert term_auto["status"] == "completed", term_auto

    with fitz.open(str(out_offline)) as pdf:
        txt = pdf[0].get_text("text").replace("\xa0", " ")
        assert "Öğrenci Raporu" in txt
        assert "Operational" in txt
        assert len(pdf.get_toc()) >= 1


@pytest.mark.asyncio
async def test_powerpoint_pptx_to_pdf(tmp_path: Path):
    """M6.3: Convert multi-slide .pptx deck with embedded image and notes."""
    pptx_path = tmp_path / "slides.pptx"
    img_path = tmp_path / "chart.png"
    out_pdf = tmp_path / "slides.pdf"

    Image.new("RGB", (180, 120), (79, 70, 229)).save(img_path, format="PNG")
    prs = pptx.Presentation()
    s1 = prs.slides.add_slide(prs.slide_layouts[1])
    s1.shapes.title.text = "Milestone Six Presentation"
    s1.placeholders[1].text = "Offline slide conversion check"
    s1.notes_slide.notes_text_frame.text = "Remember to highlight offline fidelity."

    s2 = prs.slides.add_slide(prs.slide_layouts[5])
    s2.shapes.title.text = "Visual Slide Two"
    s2.shapes.add_picture(str(img_path), Inches(1.2), Inches(1.8), width=Inches(3.0))
    prs.save(str(pptx_path))

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-to-pdf/powerpoint",
            {
                "file_path": str(pptx_path),
                "output_path": str(out_pdf),
                "allow_native_office": False,
                "include_notes": True,
            },
            headers,
        )

    assert term["status"] == "completed", term
    assert term["result"]["slide_count"] == 2
    with fitz.open(str(out_pdf)) as pdf:
        assert pdf.page_count == 2
        p1_txt = unicodedata.normalize("NFKC", pdf[0].get_text("text")).replace("\xa0", " ")
        assert "Milestone Six Presentation" in p1_txt
        assert "offline fidelity" in p1_txt
        assert len(pdf[1].get_images()) >= 1


@pytest.mark.asyncio
async def test_excel_xlsx_and_csv_to_pdf(tmp_path: Path):
    """M6.4: Convert multi-sheet .xlsx and UTF-8 .csv into PDF tables."""
    xlsx_path = tmp_path / "budget.xlsx"
    csv_path = tmp_path / "grades.csv"
    out_xlsx = tmp_path / "budget.pdf"
    out_csv = tmp_path / "grades.pdf"

    wb = openpyxl.Workbook()
    ws1 = wb.active
    ws1.title = "Expenses"
    ws1.append(["Item", "Quarter", "Cost"])
    ws1.append(["Cloud Hosting", "Q1", 420])
    ws2 = wb.create_sheet("Summary")
    ws2.append(["Metric", "Value"])
    ws2.append(["Total", 420])
    wb.save(str(xlsx_path))
    wb.close()

    csv_path.write_text("Student,Score\nÖğrenci Bir,98\n", encoding="utf-8")

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term_x = await _run_job(
            client,
            "/api/convert-to-pdf/excel",
            {
                "file_path": str(xlsx_path),
                "output_path": str(out_xlsx),
                "allow_native_office": False,
                "orientation": "landscape",
            },
            headers,
        )
        term_c = await _run_job(
            client,
            "/api/convert-to-pdf/excel",
            {
                "file_path": str(csv_path),
                "output_path": str(out_csv),
                "orientation": "landscape",
            },
            headers,
        )

    assert term_x["status"] == "completed", term_x
    assert term_x["result"]["sheets_converted"] == 2
    assert term_c["status"] == "completed", term_c

    with fitz.open(str(out_xlsx)) as pdf_x:
        all_txt = "\n".join(p.get_text("text").replace("\xa0", " ") for p in pdf_x)
        assert "Cloud Hosting" in all_txt
        assert "Summary" in all_txt
        assert pdf_x[0].rect.width > pdf_x[0].rect.height  # landscape

    with fitz.open(str(out_csv)) as pdf_c:
        assert "Öğrenci Bir" in pdf_c[0].get_text("text").replace("\xa0", " ")


@pytest.mark.asyncio
async def test_html_to_pdf_chromium_and_story(tmp_path: Path):
    """M6.5: Verify HTML to PDF renders cleanly under both Chromium/Edge and Story fallback."""
    logo = tmp_path / "logo.png"
    Image.new("RGB", (64, 64), (79, 70, 229)).save(logo, format="PNG")
    html_file = tmp_path / "page.html"
    html_file.write_text(
        "<html><body><h1>HTML Render Test</h1>"
        "<img src='logo.png' width='64' height='64'/>"
        "<p>Turkish glyph check: ğüşiöç İĞÜŞÖÇ</p></body></html>",
        encoding="utf-8",
    )
    out_auto = tmp_path / "html_auto.pdf"
    out_story = tmp_path / "html_story.pdf"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        t1 = await _run_job(
            client,
            "/api/convert-to-pdf/html",
            {"file_path": str(html_file), "output_path": str(out_auto), "prefer_engine": "auto"},
            headers,
        )
        t2 = await _run_job(
            client,
            "/api/convert-to-pdf/html",
            {"file_path": str(html_file), "output_path": str(out_story), "prefer_engine": "story"},
            headers,
        )

    assert t1["status"] == "completed", t1
    assert t2["status"] == "completed", t2
    assert t2["result"]["renderer"] == "mupdf-story"
    with fitz.open(str(out_auto)) as d1, fitz.open(str(out_story)) as d2:
        assert "HTML Render Test" in d1[0].get_text("text").replace("\xa0", " ")
        assert "HTML Render Test" in d2[0].get_text("text").replace("\xa0", " ")
        assert len(d2[0].get_images()) >= 1


@pytest.mark.asyncio
async def test_markdown_to_pdf_gfm_code_and_katex(tmp_path: Path):
    """M6.6: Markdown to PDF with GFM tables, code blocks, and KaTeX math formulas."""
    out_pdf = tmp_path / "notes.pdf"
    md_sample = (
        "# Linear Algebra Notes\n\n"
        "Inline identity $e^{i\\pi} + 1 = 0$.\n\n"
        "$$\n\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}\n$$\n\n"
        "```python\ndef norm_sq(v):\n    return sum(x * x for x in v)\n```\n\n"
        "| Method | Accuracy |\n| --- | --- |\n| RK4 | High |\n"
    )

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-to-pdf/markdown",
            {
                "raw_markdown": md_sample,
                "output_path": str(out_pdf),
                "theme": "academic",
                "include_toc": True,
            },
            headers,
        )

    assert term["status"] == "completed", term
    with fitz.open(str(out_pdf)) as pdf:
        txt = pdf[0].get_text("text").replace("\xa0", " ")
        assert "Linear Algebra Notes" in txt
        assert "norm_sq" in txt
        assert "RK4" in txt


@pytest.mark.asyncio
async def test_txt_to_pdf_turkish_encodings(tmp_path: Path):
    """M6.7: TXT to PDF handles UTF-8 and cp1254 Turkish text with optional line numbers."""
    txt_cp1254 = tmp_path / "turkish_ansi.txt"
    txt_cp1254.write_bytes("Öğrenci Paketi: Çağıl Şahin ğüşıöç\nİkinci satır".encode("cp1254"))
    out_pdf = tmp_path / "txt_out.pdf"

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-to-pdf/txt",
            {
                "file_path": str(txt_cp1254),
                "output_path": str(out_pdf),
                "font_family": "mono",
                "show_line_numbers": True,
            },
            headers,
        )

    assert term["status"] == "completed", term
    assert term["result"]["encoding"] == "cp1254"
    assert term["result"]["line_count"] == 2
    with fitz.open(str(out_pdf)) as pdf:
        txt = pdf[0].get_text("text").replace("\xa0", " ")
        assert "Öğrenci Paketi" in txt
        assert "İkinci satır" in txt


@pytest.mark.asyncio
async def test_epub_to_pdf_with_bookmarks(tmp_path: Path):
    """M6.8: EPUB to PDF preserves chapters, embedded images, and builds outline bookmarks."""
    epub_path = tmp_path / "sample.epub"
    out_pdf = tmp_path / "book.pdf"

    book = epub.EpubBook()
    book.set_identifier("dm-pdf-test-book-1")
    book.set_title("Geometry Essentials")
    book.set_language("en")
    book.add_author("Dovlet Mommadov")

    import io as _io
    buf = _io.BytesIO()
    Image.new("RGB", (120, 90), (14, 165, 233)).save(buf, format="PNG")
    img_item = epub.EpubItem(
        uid="img_fig1",
        file_name="images/fig1.png",
        media_type="image/png",
        content=buf.getvalue(),
    )
    book.add_item(img_item)

    c1 = epub.EpubHtml(title="Chapter 1: Foundations", file_name="chap_01.xhtml", lang="en")
    c1.content = (
        "<html><body><h1>Chapter 1: Foundations</h1>"
        "<p>Euclidean geometry begins cleanly here.</p>"
        "<img src='images/fig1.png' alt='Figure 1'/></body></html>"
    )
    c2 = epub.EpubHtml(title="Chapter 2: Projections", file_name="chap_02.xhtml", lang="en")
    c2.content = (
        "<html><body><h1>Chapter 2: Projections</h1>"
        "<p>Orthogonal projections preserve subspaces.</p></body></html>"
    )
    book.add_item(c1)
    book.add_item(c2)
    book.toc = (epub.Link("chap_01.xhtml", "Chapter 1: Foundations", "c1"), epub.Link("chap_02.xhtml", "Chapter 2: Projections", "c2"))
    book.add_item(epub.EpubNcx())
    book.add_item(epub.EpubNav())
    book.spine = [c1, c2]
    epub.write_epub(str(epub_path), book)

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-to-pdf/epub",
            {"file_path": str(epub_path), "output_path": str(out_pdf)},
            headers,
        )

    assert term["status"] == "completed", term
    assert term["result"]["chapter_count"] == 2
    assert term["result"]["book_title"] == "Geometry Essentials"
    with fitz.open(str(out_pdf)) as pdf:
        assert pdf.page_count >= 2
        toc = pdf.get_toc()
        assert len(toc) >= 2
        all_txt = "\n".join(p.get_text("text").replace("\xa0", " ") for p in pdf)
        assert "Foundations" in all_txt
        assert "Orthogonal projections" in all_txt


@pytest.mark.asyncio
async def test_latex_to_pdf_academic_katex(tmp_path: Path):
    """M6.9: Compile .tex document offline with equations, lists, tables, and bookmarks."""
    tex_src = r"""
\documentclass{article}
\title{Compact Operators in Numerical Analysis}
\author{DM PDF Lab}
\begin{document}
\maketitle
\begin{abstract}
Offline LaTeX typesetting verification for quadratic functionals.
\end{abstract}
\section{Energy Functional}
Consider the minimizer of:
\begin{equation}
E(u) = \int_\Omega |\nabla u|^2 \, dx
\end{equation}
\begin{itemize}
  \item Coercivity holds on $H_0^1(\Omega)$.
  \item Unique weak solution exists.
\end{itemize}
\section{Benchmark Table}
\begin{tabular}{ll}
Solver & Error \\
\hline
FEM-P1 & $1.2 \times 10^{-3}$ \\
\end{tabular}
\end{document}
"""
    out_pdf = tmp_path / "academic.pdf"
    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-to-pdf/latex",
            {"raw_latex": tex_src, "output_path": str(out_pdf)},
            headers,
        )

    assert term["status"] == "completed", term
    with fitz.open(str(out_pdf)) as pdf:
        txt = pdf[0].get_text("text").replace("\xa0", " ")
        assert "Compact Operators in Numerical Analysis" in txt
        assert "1. Energy Functional" in txt
        assert "FEM-P1" in txt
        assert "(1)" in txt
        assert len(pdf.get_toc()) >= 2


@pytest.mark.asyncio
async def test_email_eml_to_pdf_with_inline_cid_and_attachment(tmp_path: Path):
    """M6.10: Convert multipart .eml email with inline cid: image and attachment manifest."""
    import io as _io

    eml_path = tmp_path / "message.eml"
    out_pdf = tmp_path / "email_archive.pdf"

    msg = EmailMessage()
    msg["Subject"] = "Quarterly Project Review"
    msg["From"] = "alice@dm-pdf.local"
    msg["To"] = "dovlet@dm-pdf.local"
    msg["Date"] = "Sun, 13 Dec 2026 10:00:00 +0300"
    msg.set_content("Plain fallback body")

    png_buf = _io.BytesIO()
    Image.new("RGB", (80, 40), (79, 70, 229)).save(png_buf, format="PNG")
    msg.add_alternative(
        "<html><body><p>Hello Dovlet,</p>"
        "<p>See embedded badge: <img src='cid:badge01'/></p></body></html>",
        subtype="html",
    )
    html_part = msg.get_payload()[1]
    html_part.add_related(
        png_buf.getvalue(),
        maintype="image",
        subtype="png",
        cid="badge01",
    )
    msg.add_attachment(
        b"PDF-REPORT-BYTES",
        maintype="application",
        subtype="pdf",
        filename="summary_2026.pdf",
    )
    eml_path.write_bytes(msg.as_bytes())

    app = create_app(session_token=TEST_TOKEN)
    headers = {"Authorization": f"Bearer {TEST_TOKEN}"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        term = await _run_job(
            client,
            "/api/convert-to-pdf/email",
            {
                "file_path": str(eml_path),
                "output_path": str(out_pdf),
                "include_attachment_list": True,
            },
            headers,
        )

    assert term["status"] == "completed", term
    assert term["result"]["attachment_count"] == 1
    assert term["result"]["subject"] == "Quarterly Project Review"
    with fitz.open(str(out_pdf)) as pdf:
        txt = pdf[0].get_text("text").replace("\xa0", " ")
        assert "Quarterly Project Review" in txt
        assert "alice@dm-pdf.local" in txt
        assert "summary_2026.pdf" in txt
        assert len(pdf[0].get_images()) >= 1

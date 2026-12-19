"""API routes for Convert to PDF Suite (Milestone 6 — 10 Core & Extended Formats)."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel

router = APIRouter(prefix="/api/convert-to-pdf", tags=["convert-to-pdf"])


class ImagesToPdfRequest(BaseModel):
    file_paths: list[str]
    output_path: str
    page_size: str = "A4"
    orientation: Literal["auto", "portrait", "landscape"] = "auto"
    margin_mm: float = 10.0
    image_fit: Literal["contain", "cover"] = "contain"
    auto_orient_exif: bool = True


class WordToPdfRequest(BaseModel):
    file_path: str
    output_path: str
    allow_native_office: bool = True
    page_size: str = "A4"
    margin_mm: float = 18.0


class PowerPointToPdfRequest(BaseModel):
    file_path: str
    output_path: str
    allow_native_office: bool = True
    include_notes: bool = False


class ExcelToPdfRequest(BaseModel):
    file_path: str
    output_path: str
    allow_native_office: bool = True
    orientation: Literal["portrait", "landscape"] = "landscape"
    page_size: str = "A4"
    fit_to_width: bool = True
    include_gridlines: bool = True
    sheet_names: list[str] | None = None


class HtmlToPdfRequest(BaseModel):
    output_path: str
    file_path: str | None = None
    raw_html: str | None = None
    page_size: str = "A4"
    orientation: Literal["portrait", "landscape"] = "portrait"
    margin_mm: float = 12.0
    print_background: bool = True
    prefer_engine: Literal["auto", "chromium", "story"] = "auto"


class MarkdownToPdfRequest(BaseModel):
    output_path: str
    file_path: str | None = None
    raw_markdown: str | None = None
    theme: Literal["modern", "academic", "github"] = "modern"
    page_size: str = "A4"
    orientation: Literal["portrait", "landscape"] = "portrait"
    margin_mm: float = 16.0
    include_toc: bool = False
    prefer_engine: Literal["auto", "chromium", "story"] = "auto"


class TxtToPdfRequest(BaseModel):
    output_path: str
    file_path: str | None = None
    raw_text: str | None = None
    font_family: Literal["sans", "serif", "mono"] = "sans"
    font_size_pt: float = 10.5
    line_height: float = 1.5
    page_size: str = "A4"
    orientation: Literal["portrait", "landscape"] = "portrait"
    margin_mm: float = 18.0
    show_line_numbers: bool = False


class EpubToPdfRequest(BaseModel):
    file_path: str
    output_path: str
    page_size: str = "A4"
    margin_mm: float = 16.0
    font_scale_pct: int = 100


class LatexToPdfRequest(BaseModel):
    output_path: str
    file_path: str | None = None
    raw_latex: str | None = None
    page_size: str = "A4"
    margin_mm: float = 20.0
    prefer_native_tex: bool = True


class EmailToPdfRequest(BaseModel):
    file_path: str
    output_path: str
    page_size: str = "A4"
    include_attachment_list: bool = True
    include_raw_headers: bool = False


@router.post("/images")
async def api_images_to_pdf(request: Request, payload: ImagesToPdfRequest):
    def _worker(ctx):
        from services.convert_to_pdf import images_to_pdf_job

        return images_to_pdf_job(
            ctx,
            file_paths=payload.file_paths,
            output_path=payload.output_path,
            page_size=payload.page_size,
            orientation=payload.orientation,
            margin_mm=payload.margin_mm,
            image_fit=payload.image_fit,
            auto_orient_exif=payload.auto_orient_exif,
        )

    state = request.app.state.job_manager.submit(job_type="images_to_pdf", worker=_worker)
    return state.to_dict()


@router.post("/word")
async def api_word_to_pdf(request: Request, payload: WordToPdfRequest):
    def _worker(ctx):
        from services.office_to_pdf import word_to_pdf_job

        return word_to_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            allow_native_office=payload.allow_native_office,
            page_size=payload.page_size,
            margin_mm=payload.margin_mm,
        )

    state = request.app.state.job_manager.submit(job_type="word_to_pdf", worker=_worker)
    return state.to_dict()


@router.post("/powerpoint")
async def api_powerpoint_to_pdf(request: Request, payload: PowerPointToPdfRequest):
    def _worker(ctx):
        from services.office_to_pdf import powerpoint_to_pdf_job

        return powerpoint_to_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            allow_native_office=payload.allow_native_office,
            include_notes=payload.include_notes,
        )

    state = request.app.state.job_manager.submit(job_type="powerpoint_to_pdf", worker=_worker)
    return state.to_dict()


@router.post("/excel")
async def api_excel_to_pdf(request: Request, payload: ExcelToPdfRequest):
    def _worker(ctx):
        from services.office_to_pdf import excel_to_pdf_job

        return excel_to_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            allow_native_office=payload.allow_native_office,
            orientation=payload.orientation,
            page_size=payload.page_size,
            fit_to_width=payload.fit_to_width,
            include_gridlines=payload.include_gridlines,
            sheet_names=payload.sheet_names,
        )

    state = request.app.state.job_manager.submit(job_type="excel_to_pdf", worker=_worker)
    return state.to_dict()


@router.post("/html")
async def api_html_to_pdf(request: Request, payload: HtmlToPdfRequest):
    def _worker(ctx):
        from services.convert_to_pdf import html_to_pdf_job

        return html_to_pdf_job(
            ctx,
            output_path=payload.output_path,
            file_path=payload.file_path,
            raw_html=payload.raw_html,
            page_size=payload.page_size,
            orientation=payload.orientation,
            margin_mm=payload.margin_mm,
            print_background=payload.print_background,
            prefer_engine=payload.prefer_engine,
        )

    state = request.app.state.job_manager.submit(job_type="html_to_pdf", worker=_worker)
    return state.to_dict()


@router.post("/markdown")
async def api_markdown_to_pdf(request: Request, payload: MarkdownToPdfRequest):
    def _worker(ctx):
        from services.convert_to_pdf import markdown_to_pdf_job

        return markdown_to_pdf_job(
            ctx,
            output_path=payload.output_path,
            file_path=payload.file_path,
            raw_markdown=payload.raw_markdown,
            theme=payload.theme,
            page_size=payload.page_size,
            orientation=payload.orientation,
            margin_mm=payload.margin_mm,
            include_toc=payload.include_toc,
            prefer_engine=payload.prefer_engine,
        )

    state = request.app.state.job_manager.submit(job_type="markdown_to_pdf", worker=_worker)
    return state.to_dict()


@router.post("/txt")
async def api_txt_to_pdf(request: Request, payload: TxtToPdfRequest):
    def _worker(ctx):
        from services.convert_to_pdf import txt_to_pdf_job

        return txt_to_pdf_job(
            ctx,
            output_path=payload.output_path,
            file_path=payload.file_path,
            raw_text=payload.raw_text,
            font_family=payload.font_family,
            font_size_pt=payload.font_size_pt,
            line_height=payload.line_height,
            page_size=payload.page_size,
            orientation=payload.orientation,
            margin_mm=payload.margin_mm,
            show_line_numbers=payload.show_line_numbers,
        )

    state = request.app.state.job_manager.submit(job_type="txt_to_pdf", worker=_worker)
    return state.to_dict()


@router.post("/epub")
async def api_epub_to_pdf(request: Request, payload: EpubToPdfRequest):
    def _worker(ctx):
        from services.convert_to_pdf import epub_to_pdf_job

        return epub_to_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_size=payload.page_size,
            margin_mm=payload.margin_mm,
            font_scale_pct=payload.font_scale_pct,
        )

    state = request.app.state.job_manager.submit(job_type="epub_to_pdf", worker=_worker)
    return state.to_dict()


@router.post("/latex")
async def api_latex_to_pdf(request: Request, payload: LatexToPdfRequest):
    def _worker(ctx):
        from services.convert_to_pdf import latex_to_pdf_job

        return latex_to_pdf_job(
            ctx,
            output_path=payload.output_path,
            file_path=payload.file_path,
            raw_latex=payload.raw_latex,
            page_size=payload.page_size,
            margin_mm=payload.margin_mm,
            prefer_native_tex=payload.prefer_native_tex,
        )

    state = request.app.state.job_manager.submit(job_type="latex_to_pdf", worker=_worker)
    return state.to_dict()


@router.post("/email")
async def api_email_to_pdf(request: Request, payload: EmailToPdfRequest):
    def _worker(ctx):
        from services.convert_to_pdf import email_to_pdf_job

        return email_to_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_size=payload.page_size,
            include_attachment_list=payload.include_attachment_list,
            include_raw_headers=payload.include_raw_headers,
        )

    state = request.app.state.job_manager.submit(job_type="email_to_pdf", worker=_worker)
    return state.to_dict()

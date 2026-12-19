"""API routes for Convert from PDF Suite (Milestone 7 — 9 Core & Extended Formats)."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel

router = APIRouter(prefix="/api/convert-from-pdf", tags=["convert-from-pdf"])

_ALLOWED_MEDIA_TYPES: dict[str, str] = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
}


class PdfToImagesRequest(BaseModel):
    file_path: str
    output_dir: str
    image_format: Literal["jpg", "png"] = "jpg"
    mode: Literal["pages", "extract_images"] = "pages"
    page_range: str = "all"
    dpi: int = 150
    jpeg_quality: int = 90
    transparent_background: bool = False
    make_zip: bool = False
    password: str | None = None


class PdfToWordRequest(BaseModel):
    file_path: str
    output_path: str
    page_range: str = "all"
    engine: Literal["auto", "pdf2docx", "basic"] = "auto"
    password: str | None = None


class PdfToPowerPointRequest(BaseModel):
    file_path: str
    output_path: str
    page_range: str = "all"
    mode: Literal["editable", "image"] = "editable"
    dpi: int = 150
    password: str | None = None


class PdfToExcelRequest(BaseModel):
    file_path: str
    output_path: str
    page_range: str = "all"
    layout: Literal["sheet_per_table", "single_sheet"] = "sheet_per_table"
    detection: Literal["auto", "lines", "text"] = "auto"
    export_csv: bool = False
    password: str | None = None


class PdfToPdfaRequest(BaseModel):
    file_path: str
    output_path: str
    embed_missing_fonts: bool = True
    password: str | None = None


class PdfToTxtRequest(BaseModel):
    file_path: str
    output_path: str
    page_range: str = "all"
    layout: Literal["reading", "raw", "columns"] = "reading"
    page_markers: bool = True
    strip_headers_footers: bool = False
    utf8_bom: bool = False
    password: str | None = None


class PdfToEpubRequest(BaseModel):
    file_path: str
    output_path: str
    chapter_mode: Literal["toc", "pages"] = "toc"
    pages_per_chapter: int = 10
    include_images: bool = True
    strip_headers_footers: bool = True
    title: str | None = None
    author: str | None = None
    language: str = "en"
    password: str | None = None


class PdfToAudioRequest(BaseModel):
    output_path: str
    file_path: str | None = None
    script_text: str | None = None
    page_range: str = "all"
    strip_headers_footers: bool = True
    engine: Literal["sapi", "neural"] = "sapi"
    voice: str | None = None
    rate: int = 0
    allow_cloud: bool = False
    password: str | None = None


class TtsPreviewRequest(BaseModel):
    file_path: str
    page_range: str = "all"
    strip_headers_footers: bool = True
    password: str | None = None


@router.post("/images")
async def api_pdf_to_images(request: Request, payload: PdfToImagesRequest):
    def _worker(ctx):
        from services.convert_from_pdf import pdf_to_images_job

        return pdf_to_images_job(
            ctx,
            file_path=payload.file_path,
            output_dir=payload.output_dir,
            image_format=payload.image_format,
            mode=payload.mode,
            page_range=payload.page_range,
            dpi=payload.dpi,
            jpeg_quality=payload.jpeg_quality,
            transparent_background=payload.transparent_background,
            make_zip=payload.make_zip,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="pdf_to_images", worker=_worker)
    return state.to_dict()


@router.post("/word")
async def api_pdf_to_word(request: Request, payload: PdfToWordRequest):
    def _worker(ctx):
        from services.convert_from_pdf import pdf_to_word_job

        return pdf_to_word_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_range=payload.page_range,
            engine=payload.engine,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="pdf_to_word", worker=_worker)
    return state.to_dict()


@router.post("/powerpoint")
async def api_pdf_to_powerpoint(request: Request, payload: PdfToPowerPointRequest):
    def _worker(ctx):
        from services.convert_from_pdf import pdf_to_powerpoint_job

        return pdf_to_powerpoint_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_range=payload.page_range,
            mode=payload.mode,
            dpi=payload.dpi,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="pdf_to_powerpoint", worker=_worker)
    return state.to_dict()


@router.post("/excel")
async def api_pdf_to_excel(request: Request, payload: PdfToExcelRequest):
    def _worker(ctx):
        from services.convert_from_pdf import pdf_to_excel_job

        return pdf_to_excel_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_range=payload.page_range,
            layout=payload.layout,
            detection=payload.detection,
            export_csv=payload.export_csv,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="pdf_to_excel", worker=_worker)
    return state.to_dict()


@router.post("/pdfa")
async def api_pdf_to_pdfa(request: Request, payload: PdfToPdfaRequest):
    def _worker(ctx):
        from services.pdfa import pdf_to_pdfa_job

        return pdf_to_pdfa_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            embed_missing_fonts=payload.embed_missing_fonts,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="pdf_to_pdfa", worker=_worker)
    return state.to_dict()


@router.post("/txt")
async def api_pdf_to_txt(request: Request, payload: PdfToTxtRequest):
    def _worker(ctx):
        from services.convert_from_pdf import pdf_to_txt_job

        return pdf_to_txt_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_range=payload.page_range,
            layout=payload.layout,
            page_markers=payload.page_markers,
            strip_headers_footers=payload.strip_headers_footers,
            utf8_bom=payload.utf8_bom,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="pdf_to_txt", worker=_worker)
    return state.to_dict()


@router.post("/epub")
async def api_pdf_to_epub(request: Request, payload: PdfToEpubRequest):
    def _worker(ctx):
        from services.convert_from_pdf import pdf_to_epub_job

        return pdf_to_epub_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            chapter_mode=payload.chapter_mode,
            pages_per_chapter=payload.pages_per_chapter,
            include_images=payload.include_images,
            strip_headers_footers=payload.strip_headers_footers,
            title=payload.title,
            author=payload.author,
            language=payload.language,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="pdf_to_epub", worker=_worker)
    return state.to_dict()


@router.post("/audio")
async def api_pdf_to_audio(request: Request, payload: PdfToAudioRequest):
    def _worker(ctx):
        from services.tts_service import pdf_to_audio_job

        return pdf_to_audio_job(
            ctx,
            output_path=payload.output_path,
            file_path=payload.file_path,
            script_text=payload.script_text,
            page_range=payload.page_range,
            strip_headers_footers=payload.strip_headers_footers,
            engine=payload.engine,
            voice=payload.voice,
            rate=payload.rate,
            allow_cloud=payload.allow_cloud,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="pdf_to_audio", worker=_worker)
    return state.to_dict()


@router.post("/audio/preview-script")
async def api_preview_tts_script(payload: TtsPreviewRequest):
    def _run():
        from services.tts_service import preview_tts_script

        return preview_tts_script(
            payload.file_path,
            payload.page_range,
            payload.strip_headers_footers,
            payload.password,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/audio/voices")
async def api_list_audio_voices():
    def _run_sapi():
        from services.tts_service import list_sapi_voices

        return list_sapi_voices()

    from services.tts_service import NEURAL_VOICES

    sapi: list[dict[str, str]] = []
    sapi_error: str | None = None
    try:
        sapi = await asyncio.to_thread(_run_sapi)
    except Exception as exc:
        sapi_error = str(exc)
    res: dict[str, object] = {"sapi": sapi, "neural": NEURAL_VOICES}
    if sapi_error:
        res["sapi_error"] = sapi_error
    return res


@router.get("/media")
async def api_stream_media(
    path: str = Query(..., description="Absolute path to generated image or audio file"),
):
    target = Path(path)
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found.")
    mime = _ALLOWED_MEDIA_TYPES.get(target.suffix.lower())
    if not mime:
        raise HTTPException(
            status_code=400,
            detail="Unsupported media type. Only .wav, .mp3, .png, .jpg, .jpeg files can be streamed.",
        )
    return FileResponse(path=str(target), media_type=mime, filename=target.name)

"""API routes for Optimize PDF Suite (Milestone 3)."""

from __future__ import annotations

import asyncio
import uuid
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

router = APIRouter(prefix="/api/optimize", tags=["optimize"])


class CompressRequest(BaseModel):
    file_path: str
    output_path: str
    preset: Literal["lossless", "standard", "extreme", "custom"] = "standard"
    target_dpi: int | None = None
    jpeg_quality: int | None = None
    grayscale_images: bool = False
    strip_metadata: bool = False
    password: str | None = None


class ProbeRawRequest(BaseModel):
    file_path: str


class RepairRequest(BaseModel):
    file_path: str
    output_path: str
    allow_page_salvage: bool = True
    password: str | None = None


class OcrRequest(BaseModel):
    file_path: str
    output_path: str
    page_range: str = "all"
    ocr_mode: Literal["auto_skip_text", "force_all_pages"] = "auto_skip_text"
    render_dpi: int = 200
    min_confidence: float = 0.45
    password: str | None = None


class WebOcrPrepareRequest(BaseModel):
    file_path: str
    page_range: str = "all"
    language: str = "Turkish"
    password: str | None = None


class WebOcrApplyRequest(BaseModel):
    file_path: str
    output_path: str
    transcribed_text: str
    output_format: Literal["searchable_pdf", "clean_pdf", "txt", "md"] = "searchable_pdf"
    password: str | None = None


@router.post("/compress")
async def api_compress_pdf(request: Request, payload: CompressRequest):
    job_manager = request.app.state.job_manager

    def _worker(ctx):
        from services.optimize import compress_pdf_job

        return compress_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            preset=payload.preset,
            target_dpi=payload.target_dpi,
            jpeg_quality=payload.jpeg_quality,
            grayscale_images=payload.grayscale_images,
            strip_metadata=payload.strip_metadata,
            password=payload.password,
        )

    state = job_manager.submit(job_type="compress_pdf", worker=_worker)
    return state.to_dict()


@router.post("/probe-raw")
async def api_probe_raw(payload: ProbeRawRequest):
    def _run():
        from services.optimize import probe_raw_pdf

        return probe_raw_pdf(payload.file_path)

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/repair")
async def api_repair_pdf(request: Request, payload: RepairRequest):
    job_manager = request.app.state.job_manager

    def _worker(ctx):
        from services.optimize import repair_pdf_job

        return repair_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            allow_page_salvage=payload.allow_page_salvage,
            password=payload.password,
        )

    state = job_manager.submit(job_type="repair_pdf", worker=_worker)
    return state.to_dict()


@router.post("/ocr")
async def api_ocr_pdf(request: Request, payload: OcrRequest):
    job_manager = request.app.state.job_manager

    def _worker(ctx):
        from services.ocr_service import ocr_pdf_job

        return ocr_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_range=payload.page_range,
            ocr_mode=payload.ocr_mode,
            render_dpi=payload.render_dpi,
            min_confidence=payload.min_confidence,
            password=payload.password,
        )

    state = job_manager.submit(job_type="ocr_pdf", worker=_worker)
    return state.to_dict()


@router.post("/ocr/prepare-web-ocr")
async def api_prepare_web_ocr(payload: WebOcrPrepareRequest):
    def _run():
        from services.ocr_service import prepare_web_ocr_prompt

        return prepare_web_ocr_prompt(
            payload.file_path,
            page_range=payload.page_range,
            language=payload.language,
            password=payload.password,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/ocr/apply-web-text")
async def api_apply_web_ocr_text(request: Request, payload: WebOcrApplyRequest):
    temp_mgr = request.app.state.temp_manager
    job_id = f"web_ocr_{uuid.uuid4().hex[:8]}"
    temp_dir = temp_mgr.create_job_dir(job_id)

    def _run():
        from services.ocr_service import apply_web_ocr_text

        return apply_web_ocr_text(
            payload.file_path,
            payload.output_path,
            payload.transcribed_text,
            output_format=payload.output_format,
            temp_dir=temp_dir,
            password=payload.password,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        temp_mgr.cleanup_job_dir(job_id)

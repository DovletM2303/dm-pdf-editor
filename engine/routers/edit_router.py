"""API routes for Edit PDF & Watermark Suite (Milestone 4)."""

from __future__ import annotations

import asyncio
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

router = APIRouter(prefix="/api/edit", tags=["edit"])


class RotateRequest(BaseModel):
    file_path: str
    output_path: str
    angle_delta: int = 90
    scope: Literal["all", "odd", "even", "portrait", "landscape", "custom"] = "all"
    page_range: str = "all"
    per_page_deltas: dict[str, int] | None = None
    password: str | None = None


class PageNumbersRequest(BaseModel):
    file_path: str
    output_path: str
    position: str = "bottom-center"
    format_template: Literal[
        "n",
        "n_of_total",
        "page_n",
        "page_n_of_total",
        "roman_lower",
        "roman_upper",
        "custom",
    ] = "page_n_of_total"
    custom_format: str = ""
    start_number: int = 1
    skip_first_n: int = 0
    page_range: str = "all"
    font_size: float = 11.0
    color_hex: str = "#1E293B"
    margin_pt: float = 28.0
    background_pill: bool = False
    password: str | None = None


class CropRequest(BaseModel):
    file_path: str
    output_path: str
    margins_pct: dict[str, float]
    scope: Literal["all", "odd", "even", "custom"] = "all"
    page_range: str = "all"
    password: str | None = None


class AddWatermarkRequest(BaseModel):
    file_path: str
    output_path: str
    watermark_type: Literal["text", "image"] = "text"
    text: str = "CONFIDENTIAL"
    image_path: str | None = None
    font_size: float = 48.0
    color_hex: str = "#DC2626"
    opacity: float = 0.25
    rotation: float = 45.0
    position: str = "center"
    scale: float = 0.35
    layer: Literal["over", "under"] = "over"
    add_as_ocg: bool = True
    page_range: str = "all"
    password: str | None = None


class InspectFileRequest(BaseModel):
    file_path: str
    password: str | None = None


class RenderPreviewRequest(BaseModel):
    file_path: str
    page_number: int = 1
    dpi: int = 110
    password: str | None = None


class RemoveWatermarkRequest(BaseModel):
    file_path: str
    output_path: str
    strip_annotations: bool = True
    remove_ocg_xrefs: list[int] | None = None
    remove_xobject_xrefs: list[int] | None = None
    remove_text_patterns: list[str] | None = None
    password: str | None = None


class PageTextBlocksRequest(BaseModel):
    file_path: str
    page_number: int
    password: str | None = None


class ApplyEditsRequest(BaseModel):
    file_path: str
    output_path: str
    text_replacements: list[dict[str, Any]] = []
    elements: list[dict[str, Any]] = []
    password: str | None = None


class ApplyFormsRequest(BaseModel):
    file_path: str
    output_path: str
    field_updates: dict[str, Any] = {}
    new_fields: list[dict[str, Any]] = []
    flatten: bool = False
    password: str | None = None


@router.post("/rotate")
async def api_rotate(request: Request, payload: RotateRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.edit_page_ops import rotate_pdf_job

        return rotate_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            angle_delta=payload.angle_delta,
            scope=payload.scope,
            page_range=payload.page_range,
            per_page_deltas=payload.per_page_deltas,
            password=payload.password,
        )

    return jm.submit("rotate_pdf", _worker).to_dict()


@router.post("/page-numbers")
async def api_page_numbers(request: Request, payload: PageNumbersRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.edit_page_ops import add_page_numbers_job

        return add_page_numbers_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            position=payload.position,
            format_template=payload.format_template,
            custom_format=payload.custom_format,
            start_number=payload.start_number,
            skip_first_n=payload.skip_first_n,
            page_range=payload.page_range,
            font_size=payload.font_size,
            color_hex=payload.color_hex,
            margin_pt=payload.margin_pt,
            background_pill=payload.background_pill,
            password=payload.password,
        )

    return jm.submit("add_page_numbers", _worker).to_dict()


@router.post("/crop")
async def api_crop(request: Request, payload: CropRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.edit_page_ops import crop_pdf_job

        return crop_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            margins_pct=payload.margins_pct,
            scope=payload.scope,
            page_range=payload.page_range,
            password=payload.password,
        )

    return jm.submit("crop_pdf", _worker).to_dict()


@router.post("/add-watermark")
async def api_add_watermark(request: Request, payload: AddWatermarkRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.watermark_ops import add_watermark_job

        return add_watermark_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            watermark_type=payload.watermark_type,
            text=payload.text,
            image_path=payload.image_path,
            font_size=payload.font_size,
            color_hex=payload.color_hex,
            opacity=payload.opacity,
            rotation=payload.rotation,
            position=payload.position,
            scale=payload.scale,
            layer=payload.layer,
            add_as_ocg=payload.add_as_ocg,
            page_range=payload.page_range,
            password=payload.password,
        )

    return jm.submit("add_watermark", _worker).to_dict()


@router.post("/watermark-candidates")
async def api_watermark_candidates(payload: InspectFileRequest):
    def _run():
        from services.watermark_ops import inspect_watermark_candidates

        return inspect_watermark_candidates(payload.file_path, payload.password)

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/remove-watermark")
async def api_remove_watermark(request: Request, payload: RemoveWatermarkRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.watermark_ops import remove_watermark_job

        return remove_watermark_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            strip_annotations=payload.strip_annotations,
            remove_ocg_xrefs=payload.remove_ocg_xrefs,
            remove_xobject_xrefs=payload.remove_xobject_xrefs,
            remove_text_patterns=payload.remove_text_patterns,
            password=payload.password,
        )

    return jm.submit("remove_watermark", _worker).to_dict()


@router.post("/render-preview")
async def api_render_preview(payload: RenderPreviewRequest):
    def _run():
        from services.watermark_ops import render_page_preview

        return render_page_preview(
            payload.file_path,
            payload.page_number,
            payload.dpi,
            payload.password,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/page-text-blocks")
async def api_page_text_blocks(payload: PageTextBlocksRequest):
    def _run():
        from services.wysiwyg_and_forms import extract_page_text_blocks

        return extract_page_text_blocks(
            payload.file_path,
            payload.page_number,
            payload.password,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/apply-edits")
async def api_apply_edits(request: Request, payload: ApplyEditsRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.wysiwyg_and_forms import edit_pdf_job

        return edit_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            text_replacements=payload.text_replacements,
            elements=payload.elements,
            password=payload.password,
        )

    return jm.submit("edit_pdf", _worker).to_dict()


@router.post("/form-fields")
async def api_form_fields(payload: InspectFileRequest):
    def _run():
        from services.wysiwyg_and_forms import inspect_form_fields

        return inspect_form_fields(payload.file_path, payload.password)

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/apply-forms")
async def api_apply_forms(request: Request, payload: ApplyFormsRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.wysiwyg_and_forms import apply_form_changes_job

        return apply_form_changes_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            field_updates=payload.field_updates,
            new_fields=payload.new_fields,
            flatten=payload.flatten,
            password=payload.password,
        )

    return jm.submit("apply_forms", _worker).to_dict()

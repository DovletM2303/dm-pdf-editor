"""API routes for Organize PDF Suite (Milestone 2)."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/organize", tags=["organize"])


class BlankDetectionRequest(BaseModel):
    file_path: str
    password: str | None = None
    ink_ratio_threshold: float = 0.0015


class MergeItem(BaseModel):
    file_path: str
    page_range: str | None = None
    password: str | None = None


class MergeRequest(BaseModel):
    items: list[MergeItem]
    output_path: str
    preserve_bookmarks: bool = True
    add_file_bookmarks: bool = True
    insert_blank_separator: bool = False


class SplitRequest(BaseModel):
    file_path: str
    mode: Literal["ranges", "every_n", "bookmarks", "max_size_mb"]
    output_dir: str | None = None
    package_as_zip: bool = False
    output_zip_path: str | None = None
    ranges_spec: str = ""
    every_n: int = 1
    bookmark_level: int = 1
    max_size_mb: float = 5.0
    password: str | None = None


class RemovePagesRequest(BaseModel):
    file_path: str
    output_path: str
    pages_to_remove: list[int] | str
    password: str | None = None


class ExtractPagesRequest(BaseModel):
    file_path: str
    pages_to_extract: list[int] | str
    combine_into_single_pdf: bool = True
    output_path: str | None = None
    output_dir: str | None = None
    package_as_zip: bool = False
    password: str | None = None


class OrganizeSource(BaseModel):
    file_path: str
    password: str | None = None


class OrganizeOperation(BaseModel):
    kind: Literal["source_page", "blank_page"]
    source_index: int = 0
    page_number: int = 1
    rotation_delta: int = 0
    width_pt: float = 595.0
    height_pt: float = 842.0


class OrganizePagesRequest(BaseModel):
    sources: list[OrganizeSource]
    operations: list[OrganizeOperation]
    output_path: str


class ScanWiaRequest(BaseModel):
    device_id: str | None = None


class ScanCaptureRequest(BaseModel):
    data_url: str


class ScanPreviewRequest(BaseModel):
    image_path: str
    auto_deskew: bool = True
    enhancement_mode: Literal["original", "magic_clean", "grayscale", "bw_high_contrast"] = "magic_clean"
    auto_trim_borders: bool = False
    rotation: int = 0


class ScanItem(BaseModel):
    image_path: str
    rotation: int = 0
    auto_deskew: bool | None = None
    enhancement_mode: Literal["original", "magic_clean", "grayscale", "bw_high_contrast"] | None = None
    auto_trim_borders: bool | None = None


class ScanToPdfRequest(BaseModel):
    items: list[ScanItem] = Field(min_length=1)
    output_path: str
    page_size: Literal["A4", "Letter", "Fit"] = "A4"
    margin_pt: float = 18.0
    default_auto_deskew: bool = True
    default_enhancement_mode: Literal["original", "magic_clean", "grayscale", "bw_high_contrast"] = "magic_clean"
    default_auto_trim: bool = False
    jpeg_quality: int = 88


@router.post("/detect-blank-pages")
async def api_detect_blank_pages(payload: BlankDetectionRequest):
    def _run():
        from services.organize import detect_blank_pages

        return detect_blank_pages(
            payload.file_path,
            payload.password,
            payload.ink_ratio_threshold,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/merge")
async def api_merge_pdfs(request: Request, payload: MergeRequest):
    job_manager = request.app.state.job_manager
    items_raw: list[dict[str, Any]] = [item.model_dump() for item in payload.items]

    def _worker(ctx):
        from services.organize import merge_pdfs_job

        return merge_pdfs_job(
            ctx,
            items=items_raw,
            output_path=payload.output_path,
            preserve_bookmarks=payload.preserve_bookmarks,
            add_file_bookmarks=payload.add_file_bookmarks,
            insert_blank_separator=payload.insert_blank_separator,
        )

    state = job_manager.submit(job_type="merge_pdf", worker=_worker)
    return state.to_dict()


@router.post("/split")
async def api_split_pdf(request: Request, payload: SplitRequest):
    job_manager = request.app.state.job_manager

    def _worker(ctx):
        from services.organize import split_pdf_job

        return split_pdf_job(
            ctx,
            file_path=payload.file_path,
            mode=payload.mode,
            output_dir=payload.output_dir,
            package_as_zip=payload.package_as_zip,
            output_zip_path=payload.output_zip_path,
            ranges_spec=payload.ranges_spec,
            every_n=payload.every_n,
            bookmark_level=payload.bookmark_level,
            max_size_mb=payload.max_size_mb,
            password=payload.password,
        )

    state = job_manager.submit(job_type="split_pdf", worker=_worker)
    return state.to_dict()


@router.post("/remove-pages")
async def api_remove_pages(request: Request, payload: RemovePagesRequest):
    job_manager = request.app.state.job_manager

    def _worker(ctx):
        from services.organize import remove_pages_job

        return remove_pages_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            pages_to_remove=payload.pages_to_remove,
            password=payload.password,
        )

    state = job_manager.submit(job_type="remove_pages", worker=_worker)
    return state.to_dict()


@router.post("/extract-pages")
async def api_extract_pages(request: Request, payload: ExtractPagesRequest):
    job_manager = request.app.state.job_manager

    def _worker(ctx):
        from services.organize import extract_pages_job

        return extract_pages_job(
            ctx,
            file_path=payload.file_path,
            pages_to_extract=payload.pages_to_extract,
            combine_into_single_pdf=payload.combine_into_single_pdf,
            output_path=payload.output_path,
            output_dir=payload.output_dir,
            package_as_zip=payload.package_as_zip,
            password=payload.password,
        )

    state = job_manager.submit(job_type="extract_pages", worker=_worker)
    return state.to_dict()


@router.post("/organize-pages")
async def api_organize_pages(request: Request, payload: OrganizePagesRequest):
    job_manager = request.app.state.job_manager
    sources_raw = [s.model_dump() for s in payload.sources]
    ops_raw = [o.model_dump() for o in payload.operations]

    def _worker(ctx):
        from services.organize import organize_pdf_job

        return organize_pdf_job(
            ctx,
            sources=sources_raw,
            operations=ops_raw,
            output_path=payload.output_path,
        )

    state = job_manager.submit(job_type="organize_pages", worker=_worker)
    return state.to_dict()


@router.get("/scanners")
async def api_list_scanners():
    def _run():
        from services.scan_enhancer import list_wia_scanners

        return list_wia_scanners()

    return await asyncio.to_thread(_run)


@router.post("/scan-wia")
async def api_acquire_wia(request: Request, payload: ScanWiaRequest):
    scans_dir: Path = request.app.state.scans_dir

    def _run():
        from services.scan_enhancer import acquire_wia_scan

        return acquire_wia_scan(scans_dir, payload.device_id)

    return await asyncio.to_thread(_run)


@router.post("/scan-capture")
async def api_save_capture(request: Request, payload: ScanCaptureRequest):
    scans_dir: Path = request.app.state.scans_dir

    def _run():
        from services.scan_enhancer import save_base64_capture

        return save_base64_capture(payload.data_url, scans_dir)

    try:
        return await asyncio.to_thread(_run)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/scan-preview")
async def api_scan_preview(payload: ScanPreviewRequest):
    def _run():
        from services.scan_enhancer import generate_scan_preview

        return generate_scan_preview(
            payload.image_path,
            payload.auto_deskew,
            payload.enhancement_mode,
            payload.auto_trim_borders,
            payload.rotation,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/scan-to-pdf")
async def api_scan_to_pdf(request: Request, payload: ScanToPdfRequest):
    job_manager = request.app.state.job_manager
    items_raw = [i.model_dump() for i in payload.items]

    def _worker(ctx):
        from services.scan_enhancer import scan_to_pdf_job

        return scan_to_pdf_job(
            ctx,
            items=items_raw,
            output_path=payload.output_path,
            page_size=payload.page_size,
            margin_pt=payload.margin_pt,
            default_auto_deskew=payload.default_auto_deskew,
            default_enhancement_mode=payload.default_enhancement_mode,
            default_auto_trim=payload.default_auto_trim,
            jpeg_quality=payload.jpeg_quality,
        )

    state = job_manager.submit(job_type="scan_to_pdf", worker=_worker)
    return state.to_dict()

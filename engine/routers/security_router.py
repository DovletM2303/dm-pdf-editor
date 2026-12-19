"""API routes for PDF Security Suite (Milestone 5)."""

from __future__ import annotations

import asyncio
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

router = APIRouter(prefix="/api/security", tags=["security"])


class ProbeRequest(BaseModel):
    file_path: str
    password: str | None = None


class UnlockRequest(BaseModel):
    file_path: str
    output_path: str
    password: str | None = None


class ProtectRequest(BaseModel):
    file_path: str
    output_path: str
    user_password: str = ""
    owner_password: str = ""
    allow_print: bool = True
    allow_copy: bool = False
    allow_modify: bool = False
    allow_annotate: bool = True
    encrypt_metadata: bool = True
    source_password: str | None = None


class GenerateP12Request(BaseModel):
    output_p12_path: str
    common_name: str
    passphrase: str = ""
    email: str = ""
    organization: str = "DM PDF Editor"
    valid_days: int = 365


class VerifySignaturesRequest(BaseModel):
    file_path: str


class SignRequest(BaseModel):
    file_path: str
    output_path: str
    page_number: int = 1
    rect_norm: list[float] | None = None
    visual_mode: Literal["draw", "type", "image", "none"] = "draw"
    signature_data_url: str | None = None
    signature_image_path: str | None = None
    typed_text: str = ""
    color_hex: str = "#1E3A8A"
    include_stamp_meta: bool = True
    signer_name: str = ""
    reason: str = "Document Approval"
    location: str = ""
    pfx_path: str | None = None
    pfx_passphrase: str = ""
    password: str | None = None


class FindRedactionsRequest(BaseModel):
    file_path: str
    presets: list[str] = []
    keywords: list[str] = []
    custom_regex: str | None = None
    password: str | None = None


class RedactRequest(BaseModel):
    file_path: str
    output_path: str
    boxes: list[dict[str, Any]] = []
    presets: list[str] = []
    keywords: list[str] = []
    custom_regex: str | None = None
    fill_color_hex: str = "#000000"
    overlay_text: str = ""
    strip_metadata: bool = True
    password: str | None = None


class CompareRequest(BaseModel):
    file_path_a: str
    file_path_b: str
    password_a: str | None = None
    password_b: str | None = None


class CompareOverlayRequest(BaseModel):
    file_path_a: str
    file_path_b: str
    page_number: int = 1
    dpi: int = 120
    password_a: str | None = None
    password_b: str | None = None


@router.post("/probe")
async def api_probe_security(payload: ProbeRequest):
    def _run():
        from services.security import probe_pdf_security

        return probe_pdf_security(payload.file_path, payload.password)

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/unlock")
async def api_unlock(request: Request, payload: UnlockRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.security import unlock_pdf_job

        return unlock_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            password=payload.password,
        )

    return jm.submit("unlock_pdf", _worker).to_dict()


@router.post("/protect")
async def api_protect(request: Request, payload: ProtectRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.security import protect_pdf_job

        return protect_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            user_password=payload.user_password,
            owner_password=payload.owner_password,
            allow_print=payload.allow_print,
            allow_copy=payload.allow_copy,
            allow_modify=payload.allow_modify,
            allow_annotate=payload.allow_annotate,
            encrypt_metadata=payload.encrypt_metadata,
            source_password=payload.source_password,
        )

    return jm.submit("protect_pdf", _worker).to_dict()


@router.post("/generate-p12")
async def api_generate_p12(payload: GenerateP12Request):
    def _run():
        from services.signing import generate_self_signed_p12

        return generate_self_signed_p12(
            payload.output_p12_path,
            payload.common_name,
            payload.passphrase,
            payload.email,
            payload.organization,
            payload.valid_days,
        )

    try:
        return await asyncio.to_thread(_run)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/verify-signatures")
async def api_verify_signatures(payload: VerifySignaturesRequest):
    def _run():
        from services.signing import verify_pdf_signatures

        return verify_pdf_signatures(payload.file_path)

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/sign")
async def api_sign(request: Request, payload: SignRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.signing import sign_pdf_job

        return sign_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_number=payload.page_number,
            rect_norm=payload.rect_norm,
            visual_mode=payload.visual_mode,
            signature_data_url=payload.signature_data_url,
            signature_image_path=payload.signature_image_path,
            typed_text=payload.typed_text,
            color_hex=payload.color_hex,
            include_stamp_meta=payload.include_stamp_meta,
            signer_name=payload.signer_name,
            reason=payload.reason,
            location=payload.location,
            pfx_path=payload.pfx_path,
            pfx_passphrase=payload.pfx_passphrase,
            password=payload.password,
        )

    return jm.submit("sign_pdf", _worker).to_dict()


@router.post("/find-redactions")
async def api_find_redactions(payload: FindRedactionsRequest):
    def _run():
        from services.redaction import find_redaction_matches

        return find_redaction_matches(
            payload.file_path,
            payload.presets,
            payload.keywords,
            payload.custom_regex,
            payload.password,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/redact")
async def api_redact(request: Request, payload: RedactRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.redaction import redact_pdf_job

        return redact_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            boxes=payload.boxes,
            presets=payload.presets,
            keywords=payload.keywords,
            custom_regex=payload.custom_regex,
            fill_color_hex=payload.fill_color_hex,
            overlay_text=payload.overlay_text,
            strip_metadata=payload.strip_metadata,
            password=payload.password,
        )

    return jm.submit("redact_pdf", _worker).to_dict()


@router.post("/compare")
async def api_compare(request: Request, payload: CompareRequest):
    jm = request.app.state.job_manager

    def _worker(ctx):
        from services.compare import compare_pdfs_job

        return compare_pdfs_job(
            ctx,
            file_path_a=payload.file_path_a,
            file_path_b=payload.file_path_b,
            password_a=payload.password_a,
            password_b=payload.password_b,
        )

    return jm.submit("compare_pdf", _worker).to_dict()


@router.post("/compare-overlay")
async def api_compare_overlay(payload: CompareOverlayRequest):
    def _run():
        from services.compare import render_compare_page_overlay

        return render_compare_page_overlay(
            payload.file_path_a,
            payload.file_path_b,
            payload.page_number,
            payload.dpi,
            payload.password_a,
            payload.password_b,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

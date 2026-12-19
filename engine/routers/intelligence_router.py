"""API routes for PDF Intelligence I (Milestone 8 — PDF to Markdown & Math/Equation OCR)."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

router = APIRouter(prefix="/api/intelligence", tags=["intelligence"])


class PdfToMarkdownRequest(BaseModel):
    file_path: str
    output_path: str
    page_range: str = "all"
    extract_images: bool = True
    image_dpi: int = 150
    include_headers: bool = False
    include_footers: bool = False
    page_separators: bool = True
    table_output: Literal["markdown", "html"] = "markdown"
    password: str | None = None


class MathSnipRequest(BaseModel):
    file_path: str
    page_number: int
    rect_norm: list[float]
    dpi: int = 250
    engine: Literal["auto", "onnx", "fast_text"] = "auto"
    vision_mode: Literal["none", "ollama", "cloud"] = "none"
    allow_cloud: bool = False
    cloud_provider: str = "gemini"
    cloud_api_key: str = ""
    cloud_model: str = "gemini-2.5-flash"
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "gemma4:e4b"
    password: str | None = None


class MathDocumentRequest(BaseModel):
    file_path: str
    output_path: str
    page_range: str = "all"
    output_format: Literal["md", "tex"] = "md"
    engine: Literal["auto", "onnx", "fast_text"] = "auto"
    dpi: int = 220
    password: str | None = None


class ExportSnipsRequest(BaseModel):
    snips: list[dict[str, Any]]
    output_path: str
    output_format: Literal["tex", "md"] = "tex"
    document_title: str = "Extracted Math Formulas"


class AiConfigPayload(BaseModel):
    ai_mode: Literal["offline", "hybrid"] = "offline"
    cloud_consent_granted: bool = False
    cloud_provider: Literal["gemini", "openai", "anthropic", "openrouter"] = "gemini"
    cloud_api_key: str = ""
    cloud_model: str = "gemini-2.5-flash"
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "gemma4:e4b"
    prefer_provider: Literal["auto", "cloud", "ollama", "offline_builtin"] = "auto"

    def to_config(self):
        from services.ai_provider import AiConfig

        return AiConfig(
            ai_mode=self.ai_mode,
            cloud_consent_granted=self.cloud_consent_granted,
            cloud_provider=self.cloud_provider,
            cloud_api_key=self.cloud_api_key,
            cloud_model=self.cloud_model,
            ollama_base_url=self.ollama_base_url,
            ollama_model=self.ollama_model,
            prefer_provider=self.prefer_provider,
        )


class SummarizeRequest(BaseModel):
    file_path: str
    style: Literal["executive", "bullets", "chapters", "study_notes"] = "executive"
    page_range: str = "all"
    max_points: int = 10
    output_language: str = "Same as document"
    ai_config: AiConfigPayload = AiConfigPayload()
    password: str | None = None


class ExportSummaryRequest(BaseModel):
    summary_markdown: str
    output_path: str
    output_format: Literal["md", "pdf"] = "md"


class TranslatePdfRequest(BaseModel):
    file_path: str
    output_path: str
    target_language: str = "Turkish"
    source_language: str = "Auto"
    output_mode: Literal["pdf", "bilingual_md"] = "pdf"
    page_range: str = "all"
    ai_config: AiConfigPayload = AiConfigPayload()
    password: str | None = None


class StudyDeckRequest(BaseModel):
    file_path: str
    page_range: str = "all"
    mode: Literal["both", "flashcards", "quiz"] = "both"
    num_flashcards: int = 12
    num_questions: int = 8
    difficulty: Literal["beginner", "intermediate", "advanced"] = "intermediate"
    ai_config: AiConfigPayload = AiConfigPayload()
    password: str | None = None


class ExportFlashcardsRequest(BaseModel):
    flashcards: list[dict[str, Any]]
    output_path: str
    export_format: Literal["apkg", "csv", "json"] = "apkg"
    deck_name: str = "DM PDF Study Deck"


class ExportQuizPdfRequest(BaseModel):
    quiz: list[dict[str, Any]]
    output_path: str
    title: str = "Practice Quiz"
    include_answer_key: bool = True


class WebBridgePrepareRequest(BaseModel):
    file_path: str
    task: Literal["summarize", "translate", "study_deck"]
    page_range: str = "all"
    style: str = "executive"
    max_points: int = 10
    output_language: str = "Same as document"
    target_language: str = "Turkish"
    mode: str = "both"
    num_flashcards: int = 12
    num_questions: int = 8
    difficulty: str = "intermediate"
    password: str | None = None


class WebBridgeImportStudyDeckRequest(BaseModel):
    raw_reply: str


@router.post("/pdf-to-markdown")
async def api_pdf_to_markdown(request: Request, payload: PdfToMarkdownRequest):
    def _worker(ctx):
        from services.pdf_to_markdown import pdf_to_markdown_job

        return pdf_to_markdown_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_range=payload.page_range,
            extract_images=payload.extract_images,
            image_dpi=payload.image_dpi,
            include_headers=payload.include_headers,
            include_footers=payload.include_footers,
            page_separators=payload.page_separators,
            table_output=payload.table_output,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="pdf_to_markdown", worker=_worker)
    return state.to_dict()


@router.get("/math-ocr/status")
async def api_math_ocr_status():
    def _run():
        from services.math_ocr import get_math_ocr_status

        return get_math_ocr_status()

    return await asyncio.to_thread(_run)


@router.post("/math-ocr/snip")
async def api_math_ocr_snip(payload: MathSnipRequest):
    def _run():
        from services.math_ocr import recognize_math_snip

        return recognize_math_snip(
            payload.file_path,
            payload.page_number,
            payload.rect_norm,
            dpi=payload.dpi,
            engine=payload.engine,
            vision_mode=payload.vision_mode,
            allow_cloud=payload.allow_cloud,
            cloud_provider=payload.cloud_provider,
            cloud_api_key=payload.cloud_api_key,
            cloud_model=payload.cloud_model,
            ollama_base_url=payload.ollama_base_url,
            ollama_model=payload.ollama_model,
            password=payload.password,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/math-ocr/document")
async def api_math_ocr_document(request: Request, payload: MathDocumentRequest):
    def _worker(ctx):
        from services.math_ocr import math_ocr_document_job

        return math_ocr_document_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            page_range=payload.page_range,
            output_format=payload.output_format,
            engine=payload.engine,
            dpi=payload.dpi,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="math_ocr_document", worker=_worker)
    return state.to_dict()


@router.post("/math-ocr/export-snips")
async def api_export_math_snips(payload: ExportSnipsRequest):
    def _run():
        from services.math_ocr import export_math_snips

        return export_math_snips(
            payload.snips,
            payload.output_path,
            output_format=payload.output_format,
            document_title=payload.document_title,
        )

    try:
        return await asyncio.to_thread(_run)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/ai/probe")
async def api_probe_ai(payload: AiConfigPayload):
    def _run():
        from services.ai_provider import probe_ai_provider

        return probe_ai_provider(payload.to_config())

    return await asyncio.to_thread(_run)


@router.post("/summarize")
async def api_summarize_pdf(request: Request, payload: SummarizeRequest):
    cfg = payload.ai_config.to_config()

    def _worker(ctx):
        from services.ai_summarizer import summarize_pdf_job

        return summarize_pdf_job(
            ctx,
            file_path=payload.file_path,
            style=payload.style,
            page_range=payload.page_range,
            max_points=payload.max_points,
            output_language=payload.output_language,
            ai_config=cfg,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="ai_summarize", worker=_worker)
    return state.to_dict()


@router.post("/summarize/export")
async def api_export_summary(request: Request, payload: ExportSummaryRequest):
    temp_mgr = request.app.state.temp_manager
    exp_id = f"sum_exp_{uuid.uuid4().hex[:8]}"
    temp_dir = temp_mgr.create_job_dir(exp_id)

    def _run():
        from services.ai_summarizer import export_summary_file

        return export_summary_file(
            payload.summary_markdown,
            payload.output_path,
            payload.output_format,
            temp_dir,
        )

    try:
        return await asyncio.to_thread(_run)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        temp_mgr.cleanup_job_dir(exp_id)


@router.post("/web-bridge/prepare")
async def api_web_bridge_prepare(payload: WebBridgePrepareRequest):
    def _run():
        from services.web_bridge import prepare_web_bridge_prompt

        return prepare_web_bridge_prompt(
            payload.file_path,
            payload.task,
            page_range=payload.page_range,
            style=payload.style,
            max_points=payload.max_points,
            output_language=payload.output_language,
            target_language=payload.target_language,
            mode=payload.mode,
            num_flashcards=payload.num_flashcards,
            num_questions=payload.num_questions,
            difficulty=payload.difficulty,
            password=payload.password,
        )

    try:
        return await asyncio.to_thread(_run)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/web-bridge/import-study-deck")
async def api_web_bridge_import_study_deck(payload: WebBridgeImportStudyDeckRequest):
    def _run():
        from services.web_bridge import import_web_study_deck

        return import_web_study_deck(payload.raw_reply)

    try:
        return await asyncio.to_thread(_run)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/translate")
async def api_translate_pdf(request: Request, payload: TranslatePdfRequest):
    cfg = payload.ai_config.to_config()

    def _worker(ctx):
        from services.translate_pdf import translate_pdf_job

        return translate_pdf_job(
            ctx,
            file_path=payload.file_path,
            output_path=payload.output_path,
            target_language=payload.target_language,
            source_language=payload.source_language,
            output_mode=payload.output_mode,
            page_range=payload.page_range,
            ai_config=cfg,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="translate_pdf", worker=_worker)
    return state.to_dict()


@router.post("/study-deck/generate")
async def api_generate_study_deck(request: Request, payload: StudyDeckRequest):
    cfg = payload.ai_config.to_config()

    def _worker(ctx):
        from services.flashcards_quiz import generate_study_deck_job

        return generate_study_deck_job(
            ctx,
            file_path=payload.file_path,
            page_range=payload.page_range,
            mode=payload.mode,
            num_flashcards=payload.num_flashcards,
            num_questions=payload.num_questions,
            difficulty=payload.difficulty,
            ai_config=cfg,
            password=payload.password,
        )

    state = request.app.state.job_manager.submit(job_type="study_deck", worker=_worker)
    return state.to_dict()


@router.post("/study-deck/export-flashcards")
async def api_export_flashcards(payload: ExportFlashcardsRequest):
    def _run():
        from services.flashcards_quiz import export_flashcards_file

        return export_flashcards_file(
            payload.flashcards,
            payload.output_path,
            payload.export_format,
            payload.deck_name,
        )

    try:
        return await asyncio.to_thread(_run)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/study-deck/export-quiz-pdf")
async def api_export_quiz_pdf(request: Request, payload: ExportQuizPdfRequest):
    temp_mgr = request.app.state.temp_manager
    exp_id = f"quiz_exp_{uuid.uuid4().hex[:8]}"
    temp_dir = temp_mgr.create_job_dir(exp_id)

    def _run():
        from services.flashcards_quiz import export_quiz_pdf

        return export_quiz_pdf(
            payload.quiz,
            payload.output_path,
            temp_dir,
            title=payload.title,
            include_answer_key=payload.include_answer_key,
        )

    try:
        return await asyncio.to_thread(_run)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        temp_mgr.cleanup_job_dir(exp_id)

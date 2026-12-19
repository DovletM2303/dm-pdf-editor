"""M8.2 Math / Equation OCR (PDF to LaTeX) — region snip & full-page STEM extraction."""

from __future__ import annotations

import base64
import io
import json
import re
import statistics
import threading
import unicodedata
from pathlib import Path
from typing import Any, Literal

import httpx
import numpy as np
import pymupdf as fitz
from PIL import Image

from core.jobs import JobContext
from services.ocr_service import _get_ocr_engine
from services.organize import _open_authenticated, parse_page_ranges

_REQUIRED_ONNX_FILES = (
    "decoder.onnx",
    "encoder.onnx",
    "image_resizer.onnx",
    "tokenizer.json",
)

_math_lock = threading.Lock()
_latex_ocr_engine: Any = None

_UNICODE_MATH_MAP: dict[str, str] = {
    "∫": r"\int ",
    "∬": r"\iint ",
    "∭": r"\iiint ",
    "∮": r"\oint ",
    "∑": r"\sum ",
    "∏": r"\prod ",
    "√": r"\sqrt",
    "∞": r"\infty",
    "π": r"\pi",
    "α": r"\alpha",
    "β": r"\beta",
    "γ": r"\gamma",
    "δ": r"\delta",
    "ε": r"\epsilon",
    "ζ": r"\zeta",
    "η": r"\eta",
    "θ": r"\theta",
    "κ": r"\kappa",
    "λ": r"\lambda",
    "μ": r"\mu",
    "ν": r"\nu",
    "ξ": r"\xi",
    "ρ": r"\rho",
    "σ": r"\sigma",
    "τ": r"\tau",
    "φ": r"\phi",
    "χ": r"\chi",
    "ψ": r"\psi",
    "ω": r"\omega",
    "Γ": r"\Gamma",
    "Δ": r"\Delta",
    "Θ": r"\Theta",
    "Λ": r"\Lambda",
    "Σ": r"\Sigma",
    "Φ": r"\Phi",
    "Ψ": r"\Psi",
    "Ω": r"\Omega",
    "≤": r"\le ",
    "≥": r"\ge ",
    "≠": r"\neq ",
    "≈": r"\approx ",
    "≡": r"\equiv ",
    "±": r"\pm ",
    "∓": r"\mp ",
    "×": r"\times ",
    "·": r"\cdot ",
    "÷": r"\div ",
    "→": r"\to ",
    "←": r"\leftarrow ",
    "↔": r"\leftrightarrow ",
    "⇒": r"\Rightarrow ",
    "⇔": r"\Leftrightarrow ",
    "∂": r"\partial ",
    "∇": r"\nabla ",
    "∈": r"\in ",
    "∉": r"\notin ",
    "⊂": r"\subset ",
    "⊆": r"\subseteq ",
    "∪": r"\cup ",
    "∩": r"\cap ",
    "∀": r"\forall ",
    "∃": r"\exists ",
    "∅": r"\emptyset ",
    "ℝ": r"\mathbb{R}",
    "ℕ": r"\mathbb{N}",
    "ℤ": r"\mathbb{Z}",
    "ℂ": r"\mathbb{C}",
    "°": r"^{\circ}",
}

_FUNC_NAMES_RE = re.compile(
    r"(?<![\\a-zA-Z])(exp|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|lim|sup|inf|max|min|det|dim|ker)(?=\s*[\(\[_^a-zA-Z0-9])"
)
_FORMULA_DETECT_RE = re.compile(
    r"[∫∬∭∮∑∏√∞≤≥≠≈≡±×·÷→←↔⇒⇔∂∇∈∉⊂⊆∪∩∀∃∅ℝℕℤℂ]|[=^]|\b(?:int|sqrt|sum|lim|frac)\s*\(|\\frac\b"
)


def _get_models_dir() -> Path | None:
    try:
        import rapid_latex_ocr

        return Path(rapid_latex_ocr.__file__).resolve().parent / "models"
    except Exception:
        return None


def _are_onnx_models_cached() -> bool:
    mdir = _get_models_dir()
    if mdir is None or not mdir.exists():
        return False
    return all((mdir / name).exists() for name in _REQUIRED_ONNX_FILES)


def get_math_ocr_status() -> dict[str, Any]:
    """Report availability of local rapid-latex-ocr ONNX weights and fallback parser."""
    installed = False
    try:
        import rapid_latex_ocr  # noqa: F401

        installed = True
    except Exception:
        installed = False

    mdir = _get_models_dir()
    cached = _are_onnx_models_cached() if installed else False
    return {
        "onnx_package_installed": installed,
        "models_downloaded": cached,
        "model_dir": str(mdir) if mdir else "",
        "offline_fallback_ready": True,
    }


def _get_latex_ocr_engine() -> Any:
    """Return cached LaTeXOCR instance only when weights are already cached offline."""
    global _latex_ocr_engine
    if not _are_onnx_models_cached():
        return None
    with _math_lock:
        if _latex_ocr_engine is None:
            from rapid_latex_ocr import LaTeXOCR

            _latex_ocr_engine = LaTeXOCR()
        return _latex_ocr_engine


def _normalize_stem_text_to_latex(raw: str) -> str:
    """Convert raw STEM text and Unicode math symbols into clean KaTeX-ready LaTeX."""
    txt = unicodedata.normalize("NFKC", raw or "").replace("\xa0", " ").strip()
    if not txt:
        return ""

    # Replace common ASCII integral intervals before symbol expansion
    txt = re.sub(
        r"\bint\s*\(\s*-inf\s*\.\.\s*inf\s*\)",
        r"\\int_{-\\infty}^{\\infty}",
        txt,
        flags=re.IGNORECASE,
    )
    txt = re.sub(
        r"\bsum\s*\(\s*([^,\)]+?)\s*\.\.\s*([^\)]+?)\s*\)",
        r"\\sum_{\1}^{\2}",
        txt,
        flags=re.IGNORECASE,
    )

    # Convert simple sqrt(...) calls cleanly (nested single level)
    for _ in range(3):
        nxt = re.sub(r"\bsqrt\(([^()]+)\)", r"\\sqrt{\1}", txt)
        if nxt == txt:
            break
        txt = nxt

    for sym, macro in _UNICODE_MATH_MAP.items():
        txt = txt.replace(sym, macro)

    txt = txt.replace("<=", r"\le ").replace(">=", r"\ge ").replace("!=", r"\neq ")
    txt = re.sub(r"-\s*inf\b", r"-\\infty", txt)
    txt = re.sub(r"(?<![\\a-zA-Z])\binf\b", r"\\infty", txt)
    txt = _FUNC_NAMES_RE.sub(r"\\\1", txt)
    return re.sub(r"\s+", " ", txt).strip()


def _reconstruct_vector_spans_to_latex(page: fitz.Page, clip_rect: fitz.Rect) -> str:
    """Reconstruct text + superscripts/subscripts from vector spans inside a PDF clip box."""
    page_dict = page.get_text("dict", clip=clip_rect, sort=True)
    line_strings: list[str] = []

    for blk in page_dict.get("blocks", []):
        if blk.get("type") != 0:
            continue
        for ln in blk.get("lines", []):
            spans = [sp for sp in ln.get("spans", []) if str(sp.get("text", ""))]
            if not spans:
                continue
            sizes = [float(sp.get("size", 11.0)) for sp in spans if str(sp.get("text", "")).strip()]
            ys = [float(sp["origin"][1]) for sp in spans if "origin" in sp]
            if not sizes or not ys:
                continue
            body_sz = statistics.median(sizes)
            base_y = statistics.median(ys)

            tokens: list[str] = []
            for sp in spans:
                sp_txt = str(sp.get("text", ""))
                if not sp_txt:
                    continue
                sp_sz = float(sp.get("size", body_sz))
                sp_y = float(sp.get("origin", (0.0, base_y))[1])
                dy = sp_y - base_y
                clean = sp_txt.strip()
                if clean and sp_sz <= body_sz * 0.88 and dy < -0.18 * body_sz:
                    tokens.append(f"^{{{clean}}}")
                elif clean and sp_sz <= body_sz * 0.88 and dy > 0.18 * body_sz:
                    tokens.append(f"_{{{clean}}}")
                else:
                    tokens.append(sp_txt)
            joined = "".join(tokens).strip()
            if joined:
                line_strings.append(_normalize_stem_text_to_latex(joined))

    return r" \\ ".join(line_strings) if len(line_strings) > 1 else (line_strings[0] if line_strings else "")


def _extract_region_fallback_latex(
    page: fitz.Page,
    pdf_rect: fitz.Rect,
    crop_png_bytes: bytes,
) -> tuple[str, str]:
    """Recognize math via embedded vector spans first, or offline RapidOCR on scanned regions."""
    vector_latex = _reconstruct_vector_spans_to_latex(page, pdf_rect)
    if vector_latex:
        return (vector_latex, "vector-math-parser")

    ocr_engine = _get_ocr_engine()
    with Image.open(io.BytesIO(crop_png_bytes)) as img:
        img_rgb = np.array(img.convert("RGB"))
    result, _elapse = ocr_engine(img_rgb)
    lines: list[str] = []
    if result:
        for item in result:
            if len(item) >= 2 and str(item[1]).strip():
                lines.append(str(item[1]).strip())
    ocr_raw = " ".join(lines).strip()
    return (_normalize_stem_text_to_latex(ocr_raw), "rapidocr-math-fallback")


def _strip_latex_fences(raw: str) -> str:
    txt = (raw or "").strip()
    txt = re.sub(r"^```(?:latex|tex|math)?\s*", "", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\s*```$", "", txt)
    txt = txt.strip()
    if txt.startswith("$$") and txt.endswith("$$") and len(txt) > 4:
        txt = txt[2:-2].strip()
    elif txt.startswith("$") and txt.endswith("$") and len(txt) > 2:
        txt = txt[1:-1].strip()
    return txt.strip()


def _refine_with_vision_ai(
    crop_png_bytes: bytes,
    draft_latex: str,
    *,
    vision_mode: Literal["none", "ollama", "cloud"],
    allow_cloud: bool,
    cloud_provider: str,
    cloud_api_key: str,
    cloud_model: str,
    ollama_base_url: str,
    ollama_model: str,
) -> tuple[str, str]:
    """Optionally refine equation crop via local Ollama or consent-gated Cloud Vision API."""
    prompt = (
        "Transcribe the mathematical expression in this image into clean KaTeX-compatible LaTeX. "
        "Output ONLY the raw LaTeX formula with no markdown fences, no dollar delimiters, and no prose."
    )
    if draft_latex:
        prompt += f"\nInitial OCR draft: {draft_latex}"

    b64_png = base64.b64encode(crop_png_bytes).decode("ascii")

    if vision_mode == "cloud":
        key = (cloud_api_key or "").strip()
        if not allow_cloud or not key:
            raise ValueError(
                "Cloud Vision refinement requires Hybrid mode, explicit cloud consent, and an API key in Settings."
            )
        prov = (cloud_provider or "gemini").strip().lower()
        model = (cloud_model or "gemini-2.5-flash").strip()

        with httpx.Client(timeout=45.0) as client:
            if prov == "gemini":
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}"
                body = {
                    "contents": [
                        {
                            "parts": [
                                {"text": prompt},
                                {"inline_data": {"mime_type": "image/png", "data": b64_png}},
                            ]
                        }
                    ]
                }
                resp = client.post(url, json=body)
                if resp.status_code >= 400:
                    raise ValueError(f"Gemini Vision API error ({resp.status_code}): {resp.text[:250]}")
                data = resp.json()
                text_out = data["candidates"][0]["content"]["parts"][0]["text"]
            elif prov == "anthropic":
                resp = client.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": key,
                        "anthropic-version": "2023-06-01",
                        "content-type": "application/json",
                    },
                    json={
                        "model": model if "claude" in model.lower() else "claude-sonnet-4-5",
                        "max_tokens": 1024,
                        "messages": [
                            {
                                "role": "user",
                                "content": [
                                    {
                                        "type": "image",
                                        "source": {
                                            "type": "base64",
                                            "media_type": "image/png",
                                            "data": b64_png,
                                        },
                                    },
                                    {"type": "text", "text": prompt},
                                ],
                            }
                        ],
                    },
                )
                if resp.status_code >= 400:
                    raise ValueError(f"Anthropic Vision API error ({resp.status_code}): {resp.text[:250]}")
                data = resp.json()
                blocks = data.get("content") or []
                text_out = "\n".join(
                    str(b.get("text") or "")
                    for b in blocks
                    if isinstance(b, dict) and b.get("type") == "text"
                ).strip()
            else:
                endpoint = (
                    "https://openrouter.ai/api/v1/chat/completions"
                    if prov == "openrouter"
                    else "https://api.openai.com/v1/chat/completions"
                )
                body = {
                    "model": model,
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": prompt},
                                {
                                    "type": "image_url",
                                    "image_url": {"url": f"data:image/png;base64,{b64_png}"},
                                },
                            ],
                        }
                    ],
                }
                resp = client.post(
                    endpoint,
                    headers={"Authorization": f"Bearer {key}"},
                    json=body,
                )
                if resp.status_code >= 400:
                    raise ValueError(f"Vision API error ({resp.status_code}): {resp.text[:250]}")
                data = resp.json()
                text_out = data["choices"][0]["message"]["content"]

        return (_strip_latex_fences(text_out), f"vision-{prov}")

    if vision_mode == "ollama":
        base = (ollama_base_url or "http://127.0.0.1:11434").rstrip("/")
        model = (ollama_model or "gemma4:e4b").strip()
        with httpx.Client(timeout=60.0) as client:
            resp = client.post(
                f"{base}/api/generate",
                json={
                    "model": model,
                    "prompt": prompt,
                    "images": [b64_png],
                    "stream": False,
                },
            )
            if resp.status_code >= 400:
                raise ValueError(f"Ollama Vision error ({resp.status_code}): {resp.text[:250]}")
            data = resp.json()
            text_out = str(data.get("response") or "")
        return (_strip_latex_fences(text_out), "vision-ollama")

    raise ValueError(f"Unsupported vision_mode: {vision_mode}")


def recognize_math_snip(
    file_path: str,
    page_number: int,
    rect_norm: list[float],
    *,
    dpi: int = 250,
    engine: Literal["auto", "onnx", "fast_text"] = "auto",
    vision_mode: Literal["none", "ollama", "cloud"] = "none",
    allow_cloud: bool = False,
    cloud_provider: str = "gemini",
    cloud_api_key: str = "",
    cloud_model: str = "gemini-2.5-flash",
    ollama_base_url: str = "http://127.0.0.1:11434",
    ollama_model: str = "gemma4:e4b",
    password: str | None = None,
) -> dict[str, Any]:
    """Crop a normalized PDF region and recognize math formulas into KaTeX LaTeX."""
    if len(rect_norm) != 4:
        raise ValueError("rect_norm must contain [x0, y0, x1, y1].")
    x0, y0, x1, y1 = [max(0.0, min(1.0, float(v))) for v in rect_norm]
    if x1 <= x0 + 0.005 or y1 <= y0 + 0.005:
        raise ValueError("Selected snip region is too small.")

    # Fail fast on cloud consent violation before doing OCR work
    if vision_mode == "cloud" and (not allow_cloud or not (cloud_api_key or "").strip()):
        raise ValueError(
            "Cloud Vision refinement requires Hybrid mode, explicit cloud consent, and an API key in Settings."
        )

    clamped_dpi = max(150, min(400, int(dpi)))
    warnings: list[str] = []

    doc = _open_authenticated(file_path, password)
    try:
        if page_number < 1 or page_number > doc.page_count:
            raise ValueError(f"page_number {page_number} is out of bounds (1..{doc.page_count}).")
        page = doc[page_number - 1]
        pw = float(page.rect.width)
        ph = float(page.rect.height)
        pdf_rect = fitz.Rect(x0 * pw, y0 * ph, x1 * pw, y1 * ph)
        crop_png_bytes = page.get_pixmap(clip=pdf_rect, dpi=clamped_dpi).tobytes("png")

        latex_str = ""
        engine_used = ""

        if engine in ("auto", "onnx"):
            ocr_model = _get_latex_ocr_engine()
            if ocr_model is not None:
                try:
                    pred, _elapsed = ocr_model(crop_png_bytes)
                    if str(pred or "").strip():
                        latex_str = _strip_latex_fences(str(pred))
                        engine_used = "rapid-latex-ocr-onnx"
                except Exception as exc:
                    if engine == "onnx":
                        raise ValueError(f"ONNX LaTeX OCR failed: {exc}") from exc
                    warnings.append(f"ONNX inference failed ({exc}); fell back to local parser.")
            elif engine == "onnx":
                raise ValueError(
                    "Offline ONNX math weights (decoder.onnx, encoder.onnx, image_resizer.onnx, tokenizer.json) "
                    "are not cached in rapid_latex_ocr/models. Use Auto or Fast Local mode."
                )

        if not latex_str:
            latex_str, engine_used = _extract_region_fallback_latex(page, pdf_rect, crop_png_bytes)
            if not latex_str:
                warnings.append("No text or formula detected in the selected region.")

        if vision_mode != "none":
            refined, v_engine = _refine_with_vision_ai(
                crop_png_bytes,
                latex_str,
                vision_mode=vision_mode,
                allow_cloud=allow_cloud,
                cloud_provider=cloud_provider,
                cloud_api_key=cloud_api_key,
                cloud_model=cloud_model,
                ollama_base_url=ollama_base_url,
                ollama_model=ollama_model,
            )
            if refined:
                latex_str = refined
                engine_used = v_engine

        crop_b64 = base64.b64encode(crop_png_bytes).decode("ascii")
        return {
            "page_number": page_number,
            "rect_norm": [x0, y0, x1, y1],
            "latex": latex_str,
            "engine_used": engine_used,
            "crop_data_url": f"data:image/png;base64,{crop_b64}",
            "warnings": warnings,
        }
    finally:
        doc.close()


def _is_formula_block(text: str, page_width: float, bbox: tuple[float, float, float, float]) -> bool:
    clean = text.strip()
    if not clean:
        return False
    if _FORMULA_DETECT_RE.search(clean):
        return True
    # Centered short equation-like block with operators
    x0, _y0, x1, _y1 = bbox
    left_margin = x0
    right_margin = page_width - x1
    centered = abs(left_margin - right_margin) < page_width * 0.12 and left_margin > page_width * 0.15
    if centered and len(clean) < 120 and any(op in clean for op in ("=", "+", "-", "*", "/")):
        return True
    return False


def math_ocr_document_job(
    ctx: JobContext,
    *,
    file_path: str,
    output_path: str,
    page_range: str = "all",
    output_format: Literal["md", "tex"] = "md",
    engine: Literal["auto", "onnx", "fast_text"] = "auto",
    dpi: int = 220,
    password: str | None = None,
) -> dict[str, Any]:
    """Extract STEM pages into structured Markdown or compilable LaTeX with detected equations."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    clamped_dpi = max(150, min(350, int(dpi)))
    warnings: list[str] = []

    onnx_model = _get_latex_ocr_engine() if engine in ("auto", "onnx") else None
    if engine == "onnx" and onnx_model is None:
        raise ValueError(
            "Offline ONNX math weights are not cached locally in rapid_latex_ocr/models."
        )

    doc = _open_authenticated(file_path, password)
    equations_detected = 0
    used_engines: set[str] = set()
    page_sections: list[str] = []

    try:
        indices = parse_page_ranges(page_range, doc.page_count)
        total = len(indices)

        for idx_pos, p_idx in enumerate(indices, start=1):
            ctx.update_progress(
                int((idx_pos - 1) / max(1, total) * 85) + 8,
                f"Extracting STEM content on page {p_idx + 1} ({idx_pos}/{total})...",
            )
            page = doc[p_idx]
            page_dict = page.get_text("dict", sort=True)

            span_sizes = [
                float(sp.get("size", 11.0))
                for blk in page_dict.get("blocks", [])
                if blk.get("type") == 0
                for ln in blk.get("lines", [])
                for sp in ln.get("spans", [])
                if str(sp.get("text", "")).strip()
            ]
            body_size = statistics.median(span_sizes) if span_sizes else 11.0

            blocks_out: list[str] = []
            for blk in page_dict.get("blocks", []):
                btype = blk.get("type")
                bbox = tuple(float(v) for v in blk.get("bbox", (0, 0, 0, 0)))

                if btype == 0:
                    lines = blk.get("lines", [])
                    raw_txt = " ".join(
                        "".join(str(sp.get("text", "")) for sp in ln.get("spans", []))
                        for ln in lines
                    ).strip()
                    if not raw_txt:
                        continue
                    norm_txt = unicodedata.normalize("NFKC", raw_txt).replace("\xa0", " ").strip()
                    max_sz = max(
                        (
                            float(sp.get("size", body_size))
                            for ln in lines
                            for sp in ln.get("spans", [])
                            if str(sp.get("text", "")).strip()
                        ),
                        default=body_size,
                    )

                    if _is_formula_block(norm_txt, float(page.rect.width), bbox):
                        clip_rect = fitz.Rect(bbox)
                        latex_eq = ""
                        if onnx_model is not None:
                            try:
                                png_b = page.get_pixmap(clip=clip_rect, dpi=clamped_dpi).tobytes("png")
                                pred, _ = onnx_model(png_b)
                                if str(pred or "").strip():
                                    latex_eq = _strip_latex_fences(str(pred))
                                    used_engines.add("rapid-latex-ocr-onnx")
                            except Exception:
                                latex_eq = ""
                        if not latex_eq:
                            latex_eq = _reconstruct_vector_spans_to_latex(page, clip_rect) or _normalize_stem_text_to_latex(norm_txt)
                            used_engines.add("vector-math-parser")

                        if latex_eq:
                            equations_detected += 1
                            if output_format == "tex":
                                blocks_out.append(f"\\begin{{equation*}}\n{latex_eq}\n\\end{{equation*}}")
                            else:
                                blocks_out.append(f"$$\n{latex_eq}\n$$")
                        continue

                    if max_sz >= body_size * 1.3:
                        if output_format == "tex":
                            blocks_out.append(f"\\section{{{norm_txt}}}")
                        else:
                            blocks_out.append(f"## {norm_txt}")
                    else:
                        blocks_out.append(norm_txt)

                elif btype == 1 and onnx_model is not None:
                    img_bytes = blk.get("image")
                    if not img_bytes:
                        continue
                    try:
                        pred, _ = onnx_model(bytes(img_bytes))
                        cleaned_eq = _strip_latex_fences(str(pred or ""))
                        if cleaned_eq:
                            equations_detected += 1
                            used_engines.add("rapid-latex-ocr-onnx")
                            if output_format == "tex":
                                blocks_out.append(f"\\begin{{equation*}}\n{cleaned_eq}\n\\end{{equation*}}")
                            else:
                                blocks_out.append(f"$$\n{cleaned_eq}\n$$")
                    except Exception:
                        pass

            # Scanned STEM page fallback if zero vector text blocks yielded anything
            if not blocks_out:
                page_png = page.get_pixmap(dpi=clamped_dpi).tobytes("png")
                if onnx_model is not None:
                    try:
                        pred, _ = onnx_model(page_png)
                        cleaned_eq = _strip_latex_fences(str(pred or ""))
                        if cleaned_eq:
                            equations_detected += 1
                            used_engines.add("rapid-latex-ocr-onnx")
                            blocks_out.append(
                                f"\\begin{{equation*}}\n{cleaned_eq}\n\\end{{equation*}}"
                                if output_format == "tex"
                                else f"$$\n{cleaned_eq}\n$$"
                            )
                    except Exception:
                        pass
                if not blocks_out:
                    fb_latex, fb_eng = _extract_region_fallback_latex(page, page.rect, page_png)
                    if fb_latex:
                        equations_detected += 1
                        used_engines.add(fb_eng)
                        blocks_out.append(
                            f"\\begin{{equation*}}\n{fb_latex}\n\\end{{equation*}}"
                            if output_format == "tex"
                            else f"$$\n{fb_latex}\n$$"
                        )

            if blocks_out:
                page_sections.append("\n\n".join(blocks_out))

        body = "\n\n".join(page_sections).strip()
        if output_format == "tex":
            doc_title = Path(file_path).stem.replace("_", " ")
            final_content = (
                "\\documentclass{article}\n"
                "\\usepackage{amsmath,amssymb}\n"
                f"\\title{{{doc_title}}}\n"
                "\\begin{document}\n"
                "\\maketitle\n\n"
                f"{body}\n\n"
                "\\end{document}\n"
            )
        else:
            final_content = body

        out.write_text(final_content, encoding="utf-8")
        engine_summary = ", ".join(sorted(used_engines)) if used_engines else "vector-math-parser"

        ctx.update_progress(100, "STEM Math extraction completed.")
        return {
            "output_path": str(out),
            "output_format": output_format,
            "page_count": len(indices),
            "equations_detected": equations_detected,
            "engine_used": engine_summary,
            "content_preview": final_content[:60000],
            "warnings": warnings,
            "output_bytes": out.stat().st_size,
        }
    finally:
        doc.close()


def export_math_snips(
    snips: list[dict[str, Any]],
    output_path: str,
    output_format: Literal["tex", "md"] = "tex",
    document_title: str = "Extracted Math Formulas",
) -> dict[str, Any]:
    """Write a collection of recognized & edited LaTeX snips to a .tex or .md file."""
    if not snips:
        raise ValueError("No snips provided to export.")
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)

    if output_format == "tex":
        lines = [
            r"\documentclass{article}",
            r"\usepackage{amsmath,amssymb}",
            f"\\title{{{document_title}}}",
            r"\begin{document}",
            r"\maketitle",
            "",
        ]
        for idx, item in enumerate(snips, start=1):
            label = str(item.get("label") or f"Formula {idx} (Page {item.get('page_number', 1)})")
            latex = str(item.get("latex") or "").strip()
            lines.append(f"% {label}")
            lines.append(r"\begin{equation}")
            lines.append(latex)
            lines.append(r"\end{equation}")
            lines.append("")
        lines.append(r"\end{document}")
        content = "\n".join(lines)
    else:
        lines = [f"# {document_title}", ""]
        for idx, item in enumerate(snips, start=1):
            label = str(item.get("label") or f"Formula {idx} (Page {item.get('page_number', 1)})")
            latex = str(item.get("latex") or "").strip()
            lines.append(f"### {label}")
            lines.append("")
            lines.append("$$")
            lines.append(latex)
            lines.append("$$")
            lines.append("")
        content = "\n".join(lines)

    out.write_text(content, encoding="utf-8")
    return {
        "output_path": str(out),
        "snip_count": len(snips),
        "output_bytes": out.stat().st_size,
    }

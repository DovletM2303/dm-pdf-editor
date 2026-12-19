# DM PDF Editor — Architecture & Implementation Plan

> **Status:** Completed — All 10 Milestones Delivered (45/45 Tools, Windows x64 Packaged)  
> **Project Root:** `c:\Users\DM\Desktop\pdf-studio\`  
> **Application Name:** **DM PDF Editor**  
> **Visual Theme:** **Palette A — Modern Slate & Indigo** (`#4F46E5` primary accent, clean Light & Dark modes)  
> **AI & Privacy Mode:** **Hybrid with Strict Offline Default** (100% offline by default; Cloud APIs used only when user enters an API key AND explicitly grants consent in Settings; Local Ollama & offline ONNX supported)  
> **UI Language:** English  
> **Target Platform:** Windows PC Desktop Application (x64)

---

## 1. Complete Feature Scope

### Category 1: Organize PDF (6 Tools)
1. **Merge PDF** — Combine multiple PDFs with drag-and-drop file ordering, per-file page range selection, optional TOC/bookmark preservation, and blank separator insertion.
2. **Split PDF** — Split by fixed page ranges, extract every N pages, split by bookmarks/chapters, or split by target max MB file size.
3. **Remove Pages** — Interactive thumbnail grid with multi-select, range input (`1, 3-5, 8`), odd/even/blank detection, and instant deletion.
4. **Extract Pages** — Pull selected pages into a single new PDF or individual per-page PDFs (exported as folder or ZIP).
5. **Organize PDF** — Full visual workspace to reorder via drag-and-drop, rotate individual pages, duplicate pages, insert blank pages, or merge in pages from another PDF.
6. **Scan to PDF** — Native Windows WIA scanner acquisition (when hardware scanner is present) + webcam capture + batch photo import with automatic deskew, perspective crop, contrast enhancement, and background whitening.

### Category 2: Optimize PDF (3 Tools)
7. **Compress PDF** — Lossless structure/stream optimization plus configurable image downsampling & JPEG quality presets (*Lossless*, *Standard / Balanced*, *Extreme*), reporting real before/after byte sizes and savings %.
8. **Repair PDF** — Recover damaged xref tables, truncated streams, and malformed dictionaries using a dual `pikepdf` (`libqpdf`) + `PyMuPDF` repair pipeline, with diagnostic repair logs.
9. **OCR PDF** — Convert scanned/image-only PDFs into searchable PDFs by injecting an invisible, accurately positioned text layer via offline ONNX (`rapidocr-onnxruntime`), supporting multi-language packs (English, Turkish, etc.) without requiring external Tesseract installation.

### Category 3: Convert to PDF (5 Core + 5 Extended = 10 Tools)
10. **Images to PDF (Core JPG + Extended PNG, WebP, HEIC, SVG)** — Batch convert `JPG`, `PNG`, `WebP`, `HEIC`, and vector `SVG` to PDF with page size (Auto / A4 / Letter), orientation, margins, and image-fit controls.
11. **Word to PDF** (`.doc`, `.docx`) — High-fidelity conversion using native Microsoft Office COM automation when Office is installed, with a pure-Python (`python-docx` → HTML → Chromium `printToPDF`) fallback.
12. **PowerPoint to PDF** (`.ppt`, `.pptx`) — Native Office COM slide export + pure-Python (`python-pptx`) fallback with notes/handout layout options.
13. **Excel to PDF** (`.xls`, `.xlsx`, `.csv`) — Native Office COM export + `openpyxl` styled-table HTML → Chromium `printToPDF` fallback with fit-to-page-width and gridline controls.
14. **HTML to PDF** (`.html`, `.htm`, URL/paste) — Vector-sharp rendering via Electron's built-in Chromium `webContents.printToPDF()` with custom page size, margins, and background graphics toggle.
15. **Markdown to PDF** *(Extended)* — GitHub Flavored Markdown + syntax-highlighted code blocks + KaTeX math rendering + clean print typography.
16. **TXT to PDF** *(Extended)* — UTF-8 & Turkish-character-safe (`ç, ğ, ı, İ, ö, ş, ü`) plain text typesetting with configurable font, size, line spacing, and margins.
17. **EPUB to PDF** *(Extended)* — Parse EPUB spine & CSS via `ebooklib` + `beautifulsoup4`, render chapters via Chromium `printToPDF()`, and generate PDF outline bookmarks.
18. **LaTeX to PDF** *(Extended)* — Detect local TeX distribution (`pdflatex`/`xelatex`) when available, plus a built-in zero-install academic LaTeX/KaTeX document renderer for equations, sections, and bibliographies.
19. **Email to PDF** *(Extended — `.eml` & `.msg`)* — Parse RFC-822 `.eml` and Outlook `.msg` headers (From/To/CC/Date/Subject), HTML/plain body, inline CID images, and attachment manifest into a clean archival PDF.

### Category 4: Convert from PDF (5 Core + 4 Extended = 9 Tools)
20. **PDF to JPG** — Export pages or embedded images at selectable DPI (72–600) and JPEG quality, with single-page or ZIP batch output.
21. **PDF to PNG** *(Extended)* — Lossless PNG export with configurable DPI and transparent-background option for crisp diagrams and lecture slides.
22. **PDF to Word** (`.docx`) — Layout-preserving `.docx` reconstruction via `pdf2docx` with paragraph, table, and image extraction.
23. **PDF to PowerPoint** (`.pptx`) — Slide-by-slide editable `.pptx` generation preserving text boxes, background graphics, and embedded figures via `python-pptx` + `PyMuPDF`.
24. **PDF to Excel** (`.xlsx`) — Multi-page table detection and extraction via `pdfplumber` into formatted `openpyxl` workbooks (one sheet per table or merged sheet) + CSV export.
25. **PDF to PDF/A** — ISO-compliant PDF/A-2b archival conversion embedding sRGB ICC color profile, XMP metadata, and font subset checks via `pikepdf`.
26. **PDF to TXT** *(Extended)* — Clean reading-order UTF-8 text extraction with optional column-aware sorting and page-break markers.
27. **PDF to EPUB** *(Extended)* — Reflowable e-reader EPUB generation extracting chapters/headings, paragraphs, and figures with generated NCX/Nav TOC.
28. **PDF to Audio (TTS)** *(Extended)* — Strip headers/footers/page numbers, preview cleaned script, and synthesize MP3/WAV audiobook tracks using offline Windows SAPI5 (`pyttsx3`) or optional neural voices (`edge-tts`), complete with in-app audio player.

### Category 5: Edit PDF (6 Core + 1 Extended = 7 Tools)
29. **Rotate PDF** — Rotate all pages, odd/even, or individually selected pages by 90°/180°/270° with instant thumbnail preview.
30. **Add Page Numbers** — Customizable position (6-grid anchors), format (`1`, `1 / N`, `Page 1 of N`, Roman), start number, skip-cover-page toggle, font, size, and color.
31. **Add Watermark** — Text or image watermark with opacity, rotation angle, scale/tile repeat, page range, and foreground/background layer placement.
32. **Remove Watermark** *(Extended)* — Multi-strategy removal engine:
    - Strategy A: Strip `/Watermark` and `/Stamp` annotations.
    - Strategy B: Detect and delete watermark Optional Content Groups (`/OCG` layers).
    - Strategy C: Identify repeated Form/Image XObjects or matching watermark text spans across pages via `pikepdf` + content-stream inspection, showing live before/after preview (and explicitly warning when a watermark is flattened into scanned raster pixels).
33. **Crop PDF** — Interactive visual drag-handle crop box on live PDF canvas with numeric margin inputs and "apply to all / odd / even / selected pages".
34. **Edit PDF (WYSIWYG Canvas)** — Interactive editor to modify/replace existing text spans (matching font, size, color), add new text boxes, insert images, draw rectangles/arrows/lines, highlight text, and sketch freehand ink annotations.
35. **PDF Forms** — Detect, fill, and save existing AcroForm fields (text, checkbox, radio, dropdown), create new interactive form fields on any page, and optionally flatten forms into static content.

### Category 6: PDF Security (5 Tools)
36. **Unlock PDF** — Decrypt password-protected PDFs (user/owner password) and remove restriction flags when authorized.
37. **Protect PDF** — Encrypt with AES-256 (`pikepdf`), setting separate user (open) and owner (permissions) passwords plus granular flags (allow/disallow printing, copying, editing, annotations).
38. **Sign PDF** — Place visual signatures (freehand draw pad, typed signature fonts, or PNG upload) AND optionally apply real cryptographic PKCS#12 (`.pfx`/`.p12`) digital signatures via `pyHanko`.
39. **Redact PDF** — True permanent cryptographic/structural removal of sensitive text, vectors, and underlying raster pixels via `PyMuPDF.apply_redactions()`, featuring visual box selection + automated regex search-and-redact (emails, phone numbers, IDs, custom terms).
40. **Compare PDF** — Synchronized dual-pane side-by-side reader, pixel-diff visual overlay mode (highlighting moved/altered content), and structured line-by-line text diff report.

### Category 7: PDF Intelligence (3 Core + 2 Extended = 5 Tools)
41. **PDF to Markdown** — High-accuracy structural conversion via `pymupdf4llm` preserving headings, tables, code blocks, reading order, and exported local images with live split Markdown preview.
42. **Math / Equation OCR (PDF to LaTeX)** *(Extended)* — Interactive region-snip selector on any PDF page OR full-page STEM extraction converting complex formulas and tables into clean `.tex` / `.md`, powered offline by `rapid-latex-ocr` (ONNX) with optional Vision LLM refinement (when consent + API configured) and live KaTeX rendered preview.
43. **AI Summarizer** — Chunked map-reduce summarization (Executive Summary, Bullet Key Takeaways, Chapter-by-Chapter, Study Notes) with clickable page citations (`[p. 4]`) via local Ollama or user-consented Cloud API.
44. **Translate PDF** — Layout-preserving in-place PDF block translation (preserving font sizing, bounding boxes, and images) plus bilingual side-by-side Markdown export.
45. **PDF to Flashcards / Quiz** *(Extended)* —
    - **Flashcards:** Interactive flip-card study mode inside the app + native Anki `.apkg` export (`genanki`), CSV, and JSON.
    - **Quiz:** Interactive graded Multiple-Choice, True/False, and Short-Answer practice quiz with instant explanations, page citations, score tracking, and printable Quiz PDF export.

---

## 2. Recommended Tech Stack & Architecture

```text
+-------------------------------------------------------------------+
|                   Electron Desktop Shell (Main)                   |
|  - Native File Dialogs, Drag-Drop Paths, WIA/Print Bridges        |
|  - Offscreen Chromium webContents.printToPDF() Engine             |
|  - Sidecar Lifecycle Supervisor (Taskkill Tree + Parent Watchdog) |
+-----------------------------+-------------------------------------+
                              | IPC (contextBridge) + Local HTTP/SSE
                              v
+-------------------------------------------------------------------+
|               React 19 + TypeScript + Tailwind UI                 |
|  - Zustand State Store + PDF.js Interactive Canvas + KaTeX        |
|  - Palette A (Slate & Indigo #4F46E5) Light / Dark Mode           |
+-----------------------------+-------------------------------------+
                              | 127.0.0.1:<ephemeral_port> + Bearer Token
                              v
+-------------------------------------------------------------------+
|              Python 3.13 FastAPI Local PDF Engine                 |
|  - Async Job Manager + SSE Progress & Mid-Flight Cancellation     |
|  - PyMuPDF (fitz) | pikepdf (QPDF) | Pillow | pyHanko | rapidocr  |
|  - Hybrid Consent-Gated AI Client (Offline Default + Cloud Opt-In)|
+-------------------------------------------------------------------+
```

### Trade-offs Summary
- **Electron + React + Python Sidecar vs. Tauri:** `Node 26` and `Python 3.13` are already installed; Electron includes Chromium `webContents.printToPDF()` out of the box and avoids installing Rust + 6 GB MSVC Build Tools. Trade-off is a larger packaged footprint (~220–300 MB) and ~180 MB RAM.
- **Electron + React vs. PySide6/PyQt6:** React + PDF.js + `@dnd-kit` + KaTeX delivers 60fps interactive canvases (WYSIWYG text/shape editing, crop handles, equation snipping, synchronized PDF compare, flashcard flip cards) cleanly, while the Python sidecar keeps heavy C++/Cython PDF processing isolated from UI rendering.

---

## 3. Numbered Milestones & "Done" Criteria

1. **Milestone 1: Core Desktop Shell, Engine Supervisor, Shared UI Primitives & Test Harness** — App launches, spawns authenticated Python FastAPI sidecar, renders multi-page PDFs with PDF.js + thumbnails, streams real SSE X-Ray inspection jobs with mid-flight cancel, exits with zero orphan processes, and passes `pytest` + TS/Vite/Electron build.
2. **Milestone 2: Organize PDF Suite (6 Tools)** — Merge, Split, Remove Pages, Extract Pages, Organize PDF, Scan to PDF.
3. **Milestone 3: Optimize PDF Suite (3 Tools)** — Compress PDF, Repair PDF, OCR PDF (`rapidocr-onnxruntime`).
4. **Milestone 4: Edit PDF & Watermark Suite (7 Tools)** — Rotate, Page Numbers, Add Watermark, Remove Watermark, Crop, WYSIWYG Edit PDF, PDF Forms.
5. **Milestone 5: PDF Security Suite (5 Tools)** — Unlock, Protect (AES-256), Sign (Visual + PKCS#12), Redact (Permanent), Compare PDF.
6. **Milestone 6: Convert to PDF (10 Formats)** — JPG/PNG/WebP/HEIC/SVG, Word, PowerPoint, Excel, HTML, Markdown, TXT, EPUB, LaTeX, Email (`.eml`/`.msg`).
7. **Milestone 7: Convert from PDF (9 Formats)** — JPG, PNG, Word, PowerPoint, Excel, PDF/A-2b, TXT, EPUB, Audio (TTS).
8. **Milestone 8: PDF Intelligence I (2 Tools)** — PDF to Markdown (`pymupdf4llm`), Math/Equation OCR (PDF to LaTeX snip + full page).
9. **Milestone 9: PDF Intelligence II (3 Tools + Hybrid AI Core)** — Consent-gated Hybrid AI provider (Offline default / Ollama / Cloud opt-in), AI Summarizer, Translate PDF, Flashcards/Quiz (`.apkg` + graded Quiz).
10. **Milestone 10: Stress Testing, Hardening & Windows Packaging** — 500+ page stress tests, theme/shortcut polish, standalone Windows `.exe` installer.

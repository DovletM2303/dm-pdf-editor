# DM PDF Editor — Milestone & Feature Checklist

> **Rule:** Complete and test every task in a milestone (no `TODO` stubs, no mock outputs, no silent failures) before moving to the next milestone.

## Progress Summary

| Milestone | Focus Area | Tools Covered | Status |
| :--- | :--- | :---: | :--- |
| **Milestone 1** | Core Shell, Python Sidecar, Shared UI Primitives & Test Harness | Foundation | Completed |
| **Milestone 2** | Organize PDF Suite | 6 | Completed |
| **Milestone 3** | Optimize PDF Suite | 3 | Completed |
| **Milestone 4** | Edit PDF & Watermark Suite | 7 | Completed |
| **Milestone 5** | PDF Security Suite | 5 | Completed |
| **Milestone 6** | Convert to PDF (Core + Extended) | 10 | Pending |
| **Milestone 7** | Convert from PDF (Core + Extended) | 9 | Pending |
| **Milestone 8** | PDF Intelligence I (Markdown & Math/LaTeX OCR) | 2 | Pending |
| **Milestone 9** | PDF Intelligence II (AI Summary, Translate, Flashcards/Quiz) | 3 | Pending |
| **Milestone 10** | Stress Testing, Hardening & Windows Packaging | Release | Pending |

---

## Milestone 1: Core Desktop Shell, Engine Supervisor & Shared UI Primitives

- [x] **M1.1 Project & Environment Bootstrap**
  - [x] Initialize `c:\Users\DM\Desktop\pdf-studio\` with `package.json`, TypeScript, Vite, Electron, Tailwind CSS (Palette A: Slate & Indigo `#4F46E5`), Zustand, `pdfjs-dist`, `katex`, `@dnd-kit`, and `lucide-react`.
  - [x] Initialize `engine/` Python 3.13 virtual environment, `requirements.txt`, FastAPI, Uvicorn, `PyMuPDF`, `pikepdf`, `Pillow`, `httpx`, and `pytest`.
  - **Done when:** `npm run build` and `pytest` run cleanly with zero missing dependencies.
- [x] **M1.2 Electron Main, Preload & Python Sidecar Supervisor**
  - [x] Implement `electron/sidecar.ts` to find an ephemeral localhost port, generate a per-session bearer token, spawn Python FastAPI, poll `/health`, and kill the entire process tree on app exit.
  - [x] Implement `electron/preload.ts` `contextBridge` for file/folder pickers, save dialogs, drag-and-drop paths (`webUtils.getPathForFile`), and `printToPDF` IPC.
  - **Done when:** Closing the app leaves zero lingering Python processes in Windows Task Manager, and unauthorized requests to the sidecar return `401`.
- [x] **M1.3 FastAPI Job Queue, SSE Progress & Temp Manager**
  - [x] Build async job runner supporting progress percentages, step messages, mid-flight cancellation, structured error responses, and automatic temp workspace cleanup.
  - **Done when:** A sample Deep Document X-Ray job streams real-time SSE progress events to React and cleanly aborts & cleans temp storage when canceled mid-flight.
- [x] **M1.4 Reusable UI Shell & PDF Primitives**
  - [x] Build `AppShell`, `Sidebar`, `ToolDashboard` (7 color-coded categories + quick search + recent files), `ToolWorkspaceLayout`, `FileDropzone`, `JobProgressDrawer`, `ResultSummaryCard`, and `SettingsModal` (with Hybrid AI consent toggle defaulting to Offline).
  - [x] Build `PdfCanvasViewport` (PDF.js zoom, page jump, rotation view) and `PageThumbnailGrid` (`@dnd-kit` drag-and-drop reorder, multi-select).
  - **Done when:** Opening any multi-page PDF renders crisp pages and thumbnails smoothly in the viewport.
- [x] **M1.5 Programmatic Test Fixture Generator**
  - [x] Write `engine/tests/conftest.py` generating multi-page PDFs, Turkish UTF-8 text PDFs, image PDFs, table PDFs, AcroForm PDFs, watermarked PDFs, math-formula PDFs, and corrupted-xref PDFs.
  - **Done when:** Running `pytest` generates all 8 fixtures in temp storage and passes all security, inspection, streaming, SSE, and cancellation checks.

---

## Milestone 2: Organize PDF Suite (6 Tools)

- [x] **M2.1 Merge PDF** (`M2`) — Drag-to-reorder queue, per-file page ranges, bookmark preservation, blank separator option.
- [x] **M2.2 Split PDF** (`M2`) — Custom ranges, every-N pages, by bookmark, or by max MB file size.
- [x] **M2.3 Remove Pages** (`M2`) — Thumbnail multi-select, range syntax, odd/even/blank detection.
- [x] **M2.4 Extract Pages** (`M2`) — Combined PDF or individual single-page PDFs.
- [x] **M2.5 Organize PDF** (`M2`) — Visual reorder, rotate, duplicate, insert blank or external PDF pages.
- [x] **M2.6 Scan to PDF** (`M2`) — Windows WIA scanner + webcam capture + image batch deskew & background cleanup.

---

## Milestone 3: Optimize PDF Suite (3 Tools)

- [x] **M3.1 Compress PDF** (`M3`) — Lossless / Standard / Extreme presets with genuine byte reduction reporting.
- [x] **M3.2 Repair PDF** (`M3`) — Dual `pikepdf` + `PyMuPDF` xref/stream recovery with diagnostic log.
- [x] **M3.3 OCR PDF** (`M3`) — Offline `rapidocr-onnxruntime` searchable text layer injection.

---

## Milestone 4: Edit PDF & Watermark Suite (7 Tools)

- [x] **M4.1 Rotate PDF** (`M4`)
- [x] **M4.2 Add Page Numbers** (`M4`)
- [x] **M4.3 Add Watermark** (`M4`)
- [x] **M4.4 Remove Watermark *(Extended)*** (`M4`) — Annotations, OCG layers, repeated XObjects & content-stream stripping.
- [x] **M4.5 Crop PDF** (`M4`)
- [x] **M4.6 Edit PDF (WYSIWYG Canvas)** (`M4`)
- [x] **M4.7 PDF Forms** (`M4`)

---

## Milestone 5: PDF Security Suite (5 Tools)

- [x] **M5.1 Unlock PDF** (`M5`)
- [x] **M5.2 Protect PDF (AES-256)** (`M5`)
- [x] **M5.3 Sign PDF (Visual + PKCS#12)** (`M5`)
- [x] **M5.4 Redact PDF (Permanent)** (`M5`)
- [x] **M5.5 Compare PDF** (`M5`)

---

## Milestone 6: Convert to PDF — Core & Extended (10 Tools)

- [x] **M6.1 Images to PDF (`JPG` + `PNG`, `WebP`, `HEIC`, `SVG`)** (`M6`)
- [x] **M6.2 Word to PDF** (`M6`)
- [x] **M6.3 PowerPoint to PDF** (`M6`)
- [x] **M6.4 Excel to PDF** (`M6`)
- [x] **M6.5 HTML to PDF** (`M6`)
- [x] **M6.6 Markdown to PDF *(Extended)*** (`M6`)
- [x] **M6.7 TXT to PDF *(Extended)*** (`M6`)
- [x] **M6.8 EPUB to PDF *(Extended)*** (`M6`)
- [x] **M6.9 LaTeX to PDF *(Extended)*** (`M6`)
- [x] **M6.10 Email to PDF *(Extended — `.eml` & `.msg`)*** (`M6`)

---

## Milestone 7: Convert from PDF — Core & Extended (9 Tools)

- [x] **M7.1 PDF to JPG** (`M7`)
- [x] **M7.2 PDF to PNG *(Extended)*** (`M7`)
- [x] **M7.3 PDF to Word** (`M7`)
- [x] **M7.4 PDF to PowerPoint** (`M7`)
- [x] **M7.5 PDF to Excel** (`M7`)
- [x] **M7.6 PDF to PDF/A-2b** (`M7`)
- [x] **M7.7 PDF to TXT *(Extended)*** (`M7`)
- [x] **M7.8 PDF to EPUB *(Extended)*** (`M7`)
- [x] **M7.9 PDF to Audio / TTS *(Extended)*** (`M7`)

---

## Milestone 8: PDF Intelligence I — Markdown & Math/Equation OCR (2 Tools)

- [x] **M8.1 PDF to Markdown** (`M8`)
- [x] **M8.2 Math / Equation OCR (PDF to LaTeX) *(Extended)*** (`M8`)

---

## Milestone 9: PDF Intelligence II — AI Summary, Translate & Flashcards/Quiz (3 Tools)

- [x] **M9.1 Unified Hybrid Consent-Gated AI Provider** (`M9`)
- [x] **M9.2 AI Summarizer** (`M9`)
- [x] **M9.3 Translate PDF** (`M9`)
- [x] **M9.4 PDF to Flashcards & Quiz *(Extended)*** (`M9`)

---

## Milestone 10: Stress Testing, Hardening & Windows Packaging

- [x] **M10.1 Large-Document & Edge-Case Hardening** (`M10`)
- [x] **M10.2 Theme, Shortcuts & Accessibility Polish** (`M10`)
- [x] **M10.3 Standalone Windows Installer Packaging** (`M10`)

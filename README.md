# DM PDF Editor

**DM PDF Editor** is a Windows desktop PDF studio built with **Electron**, **React 19 + Tailwind CSS**, and a local **Python 3.13 + FastAPI** engine (`PyMuPDF`, `pikepdf`, `pdf2docx`, `python-docx`, `python-pptx`, `openpyxl`, `pdfplumber`, `RapidOCR`, `picosvg`/`edge`/`Story`, and offline AI/NLP).

- **Offline-First & Privacy-Safe:** All 45 tools run locally on your PC by default. Cloud AI providers (Gemini, OpenAI, OpenRouter) remain strictly disabled unless you explicitly enable Hybrid mode, grant cloud consent, and enter your API key in Settings. Local Ollama models (`http://127.0.0.1:11434`) are also supported.
- **Palette A Theme:** Modern Slate & Indigo (`#4F46E5`) with instant Light and Dark modes.

---

## Download (Windows 10/11 x64)

- **[Download DM PDF Editor v1.0.2 Installer (Windows .exe)](https://github.com/DovletM2303/dm-pdf-editor/releases/latest/download/DM.PDF.Editor.Setup.1.0.2.exe)** — direct 1-click download (~286 MB)
- [View all releases & notes](https://github.com/DovletM2303/dm-pdf-editor/releases/latest)

Completely standalone installer — bundles the Electron app, a portable Python 3.13 + FastAPI runtime, and offline KaTeX assets. No Python, Node.js, or Visual C++ Redistributable installation is required. *(Because the installer is not commercially code-signed, click **More info → Run anyway** if Windows SmartScreen prompts on first launch.)*

---

## Tool Suite (45 Tools Across 7 Categories)

| Category | Tools |
|---|---|
| **Organize PDF (6)** | Merge PDF, Split PDF, Remove Pages, Extract Pages, Organize Pages, Scan to PDF |
| **Optimize PDF (3)** | Compress PDF, Repair PDF, OCR PDF (searchable text layer) |
| **Edit PDF (7)** | Rotate PDF, Add Page Numbers, Add Watermark, Remove Watermark, Crop PDF, Edit PDF (WYSIWYG), PDF Forms |
| **PDF Security (5)** | Unlock PDF, Protect PDF (AES-256), Sign PDF (X.509 / PFX + drawn/typed), Redact PDF (permanent content burn-in), Compare PDF |
| **Convert to PDF (10)** | Images (`JPG`/`PNG`/`WEBP`/`TIFF`/`BMP`), Word, PowerPoint, Excel, HTML, Markdown (with KaTeX), TXT, EPUB, LaTeX, Email (`.eml`/`.msg`) |
| **Convert from PDF (9)** | PDF to JPG, PDF to PNG, PDF to Word, PDF to PowerPoint, PDF to Excel, PDF to PDF/A, PDF to TXT, PDF to EPUB, PDF to Audio (`.wav`/`.mp3`) |
| **PDF Intelligence (5)** | PDF to Markdown, Math & Equation OCR (`LaTeX`), AI Summarizer, Translate PDF, PDF to Flashcards & Quiz (`.apkg` / printable PDF) |

---

## Keyboard Shortcuts

- `Ctrl + K` — Open Quick Jump Command Palette (search all 45 tools & actions)
- `Ctrl + O` — Open a PDF document into Workspace & X-Ray
- `Ctrl + ,` — Open Settings & Hybrid AI Privacy Configuration
- `Alt + D` — Toggle Light Slate / Dark Slate theme
- `Esc` — Close open palette or settings modal

---

## Development & Build

### Prerequisites
- Windows 10/11 x64
- Node.js 22+ & npm
- Python 3.13 virtual environment at `engine/.venv` (`pip install -r engine/requirements.txt`)
- Optional for Office conversions: Microsoft Office or LibreOffice (`soffice`); optional for neural voices/AI: Ollama

### Commands
```powershell
# Development (Vite + Electron + Python FastAPI sidecar)
npm run dev

# Production frontend & Electron TypeScript build
npm run build

# Automated Python verification suite (Milestones 1-10)
.\engine\.venv\Scripts\python.exe -m pytest engine\tests -c engine\pytest.ini -v

# Package standalone Windows unpacked directory & NSIS installer
npm run package:dir
npm run package:win

# Verify packaged app & standalone engine resources
npm run verify:m10
```

### Build Outputs & Sharing (Zero Extra Installs Required)
- **`dist-release/DM PDF Editor Setup 1.0.2.exe`** — Completely standalone Windows NSIS installer bundling the Electron app, a self-contained portable Python 3.13 + VC++ runtime (`resources/engine/runtime`), and offline KaTeX assets (`resources/katex`). Share this single file directly — your recipient does **not** need Python, Node.js, or Visual C++ Redistributables installed. *(Because the installer is not commercially code-signed, click **More info → Run anyway** if Windows SmartScreen prompts on first launch.)*
- **`dist-release/win-unpacked/DM PDF Editor.exe`** — Portable folder release (zip the entire `win-unpacked` directory to share without running an installer).

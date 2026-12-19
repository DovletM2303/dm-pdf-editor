import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Code2, FileCode, FileText, FolderUp, Sigma, Sparkles } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  startHtmlToPdfJob,
  startLatexToPdfJob,
  startMarkdownToPdfJob,
  startTxtToPdfJob,
} from '../../lib/convertToClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';

type MarkupKind = 'html' | 'markdown' | 'txt' | 'latex';

const SAMPLE_SNIPPETS: Record<MarkupKind, string> = {
  html: `<!DOCTYPE html>
<html>
<body style="font-family: 'Segoe UI', sans-serif; color: #0f172a;">
  <h1 style="color: #4f46e5;">DM PDF Editor — HTML Report</h1>
  <p>Rendered completely offline with CSS styles, gradients, and Turkish UTF-8 support (ç, ğ, ı, İ, ö, ş, ü).</p>
  <table style="width:100%; border-collapse: collapse; margin-top: 16px;">
    <tr style="background:#eef2ff;">
      <th style="border:1px solid #cbd5e1; padding:8px; text-align:left;">Metric</th>
      <th style="border:1px solid #cbd5e1; padding:8px; text-align:left;">Value</th>
    </tr>
    <tr>
      <td style="border:1px solid #cbd5e1; padding:8px;">Rendering Engine</td>
      <td style="border:1px solid #cbd5e1; padding:8px;">Headless Edge + Story Fallback</td>
    </tr>
  </table>
</body>
</html>`,
  markdown: `# Calculus & Algorithms Notes

Generated locally with **DM PDF Editor** — supporting GFM tables, code highlighting, and KaTeX formulas.

## Key Theorem

The Gaussian integral evaluates cleanly to:

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}
$$

And inline Euler's identity: $e^{i\\pi} + 1 = 0$.

\`\`\`python
def fibonacci(n: int) -> int:
    a, b = 0, 1
    for _ in range(n):
        a, b = b, a + b
    return a
\`\`\`

| Algorithm | Time Complexity | Space |
| --- | --- | --- |
| Binary Search | O(log n) | O(1) |
| Merge Sort | O(n log n) | O(n) |
`,
  txt: `DM PDF Editor — Plain Text Study Log
====================================
Author: Öğrenci Paketi (UTF-8 / Turkish: ç, ğ, ı, İ, ö, ş, ü)

1. Line-wrapped cleanly for readable printing.
2. Preserves indentation, logs, and structured notes.
3. Optional line numbering and monospace font mode included.`,
  latex: `\\documentclass{article}
\\title{Spectral Properties of Compact Operators}
\\author{Dovlet Mommadov}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
We summarize key spectral identities and quadratic convergence bounds compiled offline via DM PDF Editor's academic KaTeX engine.
\\end{abstract}

\\section{Fundamental Identity}
For any bounded operator $T$ on a Hilbert space $\\mathcal{H}$, consider the energy functional:
\\begin{equation}
J(u) = \\frac{1}{2} \\langle T u, u \\rangle - \\langle f, u \\rangle
\\end{equation}

\\begin{itemize}
  \\item Compact self-adjoint operators admit real eigenvalues $\\lambda_n \\to 0$.
  \\item Eigenfunctions corresponding to distinct eigenvalues are orthogonal.
\\end{itemize}

\\section{Convergence Summary}
\\begin{tabular}{lll}
Method & Order & Stability \\\\
\\hline
Euler & $O(h)$ & Conditional \\\\
Runge-Kutta 4 & $O(h^4)$ & High \\\\
\\end{tabular}

\\end{document}`,
};

interface MarkupMeta {
  title: string;
  subtitle: string;
  extensions: string[];
  defaultOut: string;
}

const MARKUP_CFG: Record<MarkupKind, MarkupMeta> = {
  html: {
    title: 'HTML to PDF',
    subtitle: 'Render local HTML files or markup snippets with full CSS3 print support.',
    extensions: ['html', 'htm'],
    defaultOut: 'webpage.pdf',
  },
  markdown: {
    title: 'Markdown to PDF',
    subtitle: 'Typeset GFM Markdown with syntax highlighting, TOC, and KaTeX math formulas.',
    extensions: ['md', 'markdown'],
    defaultOut: 'notes.pdf',
  },
  txt: {
    title: 'TXT to PDF',
    subtitle: 'Convert UTF-8 / Windows-1254 plain text & logs with clean typography.',
    extensions: ['txt', 'log'],
    defaultOut: 'text_document.pdf',
  },
  latex: {
    title: 'LaTeX to PDF',
    subtitle: 'Compile .tex documents via local TeX or built-in offline academic KaTeX compiler.',
    extensions: ['tex'],
    defaultOut: 'paper.pdf',
  },
};

const BaseMarkupToPdfTool: React.FC<{ kind: MarkupKind }> = ({ kind }) => {
  const cfg = MARKUP_CFG[kind];
  const [inputMode, setInputMode] = useState<'file' | 'paste'>('file');
  const [filePath, setFilePath] = useState<string | null>(null);
  const [rawText, setRawText] = useState<string>(SAMPLE_SNIPPETS[kind]);

  const [pageSize, setPageSize] = useState<'A4' | 'Letter' | 'Legal'>('A4');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>('portrait');
  const [marginMm, setMarginMm] = useState(kind === 'latex' ? 20 : 15);
  const [printBackground, setPrintBackground] = useState(true);
  const [mdTheme, setMdTheme] = useState<'modern' | 'academic' | 'github'>('modern');
  const [includeToc, setIncludeToc] = useState(false);
  const [txtFont, setTxtFont] = useState<'sans' | 'serif' | 'mono'>('sans');
  const [txtSize, setTxtSize] = useState(10.5);
  const [lineNumbers, setLineNumbers] = useState(false);

  const [previewDoc, setPreviewDoc] = useState<PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    return () => {
      previewDoc?.destroy();
    };
  }, [previewDoc]);

  const hasInput =
    inputMode === 'file' ? Boolean(filePath) : rawText.trim().length > 0;

  const handleConvert = async () => {
    if (!hasInput || !window.dmPdfApi) return;
    const stem =
      inputMode === 'file' && filePath
        ? `${filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? 'doc'}.pdf`
        : cfg.defaultOut;

    const outPath = await window.dmPdfApi.saveFileDialog({
      title: `Save ${cfg.title}`,
      defaultPath: stem,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    const done = await runJob(() => {
      const fArg = inputMode === 'file' ? filePath : null;
      const rArg = inputMode === 'paste' ? rawText : null;

      if (kind === 'html') {
        return startHtmlToPdfJob({
          output_path: outPath,
          file_path: fArg,
          raw_html: rArg,
          page_size: pageSize,
          orientation,
          margin_mm: marginMm,
          print_background: printBackground,
        });
      }
      if (kind === 'markdown') {
        return startMarkdownToPdfJob({
          output_path: outPath,
          file_path: fArg,
          raw_markdown: rArg,
          theme: mdTheme,
          page_size: pageSize,
          orientation,
          margin_mm: marginMm,
          include_toc: includeToc,
        });
      }
      if (kind === 'txt') {
        return startTxtToPdfJob({
          output_path: outPath,
          file_path: fArg,
          raw_text: rArg,
          font_family: txtFont,
          font_size_pt: txtSize,
          page_size: pageSize,
          orientation,
          margin_mm: marginMm,
          show_line_numbers: lineNumbers,
        });
      }
      return startLatexToPdfJob({
        output_path: outPath,
        file_path: fArg,
        raw_latex: rArg,
        page_size: pageSize,
        margin_mm: marginMm,
      });
    });

    const outFile = done?.result?.output_path as string | undefined;
    if (done?.status === 'completed' && outFile) {
      try {
        const doc = await loadPdfDocument(outFile);
        setPreviewDoc((old) => {
          old?.destroy();
          return doc;
        });
        setCurrentPage(1);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Preview failed.');
      }
    }
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          page_count: number;
          renderer?: string;
          engine_used?: string;
          encoding?: string;
          output_bytes: number;
        })
      : null;

  const Icon =
    kind === 'html'
      ? Code2
      : kind === 'markdown'
      ? FileCode
      : kind === 'latex'
      ? Sigma
      : FileText;

  return (
    <ToolWorkspaceLayout
      title={cfg.title}
      subtitle={cfg.subtitle}
      badgeText="Convert to PDF"
      headerActions={
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => {
              setInputMode('file');
              resetJob();
            }}
            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
              inputMode === 'file'
                ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            From File
          </button>
          <button
            type="button"
            onClick={() => {
              setInputMode('paste');
              resetJob();
            }}
            className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
              inputMode === 'paste'
                ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Write / Paste
          </button>
        </div>
      }
      sidebar={
        <div className="space-y-4">
          {inputMode === 'file' && filePath && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950">
              <span className="truncate font-semibold text-slate-800 dark:text-slate-200">
                {filePath.split(/[\\/]/).pop()}
              </span>
              <button
                type="button"
                onClick={() => setFilePath(null)}
                className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline"
              >
                <FolderUp className="h-3 w-3" /> Change
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Page Size
              </label>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(e.target.value as typeof pageSize)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="A4">A4</option>
                <option value="Letter">Letter</option>
                <option value="Legal">Legal</option>
              </select>
            </div>
            {kind !== 'latex' && (
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Orientation
                </label>
                <select
                  value={orientation}
                  onChange={(e) =>
                    setOrientation(e.target.value as typeof orientation)
                  }
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </div>
            )}
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Page Margin ({marginMm} mm)
            </label>
            <input
              type="range"
              min={5}
              max={35}
              step={1}
              value={marginMm}
              onChange={(e) => setMarginMm(Number(e.target.value))}
              className="mt-1 w-full accent-indigo-600"
            />
          </div>

          {kind === 'html' && (
            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Print background colors
              </span>
              <input
                type="checkbox"
                checked={printBackground}
                onChange={(e) => setPrintBackground(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>
          )}

          {kind === 'markdown' && (
            <>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Document Theme
                </label>
                <select
                  value={mdTheme}
                  onChange={(e) => setMdTheme(e.target.value as typeof mdTheme)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="modern">Clean Modern</option>
                  <option value="academic">Academic Serif</option>
                  <option value="github">GitHub Technical</option>
                </select>
              </div>
              <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Generate Table of Contents
                </span>
                <input
                  type="checkbox"
                  checked={includeToc}
                  onChange={(e) => setIncludeToc(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
              </label>
            </>
          )}

          {kind === 'txt' && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Font Style
                  </label>
                  <select
                    value={txtFont}
                    onChange={(e) => setTxtFont(e.target.value as typeof txtFont)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="sans">Sans-Serif</option>
                    <option value="serif">Serif</option>
                    <option value="mono">Monospace</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Font Size ({txtSize}pt)
                  </label>
                  <input
                    type="number"
                    min={8}
                    max={20}
                    step={0.5}
                    value={txtSize}
                    onChange={(e) => setTxtSize(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
              </div>
              <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Show line numbers
                </span>
                <input
                  type="checkbox"
                  checked={lineNumbers}
                  onChange={(e) => setLineNumbers(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
              </label>
            </>
          )}

          <button
            type="button"
            disabled={isRunning || !hasInput}
            onClick={handleConvert}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
          >
            <Icon className="h-4 w-4" />
            {isRunning ? 'Compiling PDF...' : `Convert to PDF`}
          </button>

          {error && !job && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
              {error}
            </p>
          )}
          <JobProgressDrawer
            job={job}
            onCancel={job ? () => cancelActiveJob(job.job_id) : undefined}
          />

          {result && (
            <ResultSummaryCard
              title={`${cfg.title} Complete`}
              outputPath={result.output_path}
              metrics={[
                { label: 'Pages', value: String(result.page_count) },
                {
                  label: 'Engine',
                  value: result.engine_used ?? result.renderer ?? result.encoding ?? 'PDF',
                },
                { label: 'Output Size', value: formatBytes(result.output_bytes) },
              ]}
            />
          )}
        </div>
      }
    >
      {inputMode === 'file' ? (
        !filePath ? (
          <div className="mx-auto mt-10 max-w-2xl">
            <FileDropzone
              title={`Drop ${cfg.extensions.map((e) => '.' + e).join(' / ')} file here`}
              subtitle={cfg.subtitle}
              acceptExtensions={cfg.extensions}
              onFilesSelected={(paths) => {
                setFilePath(paths[0] ?? null);
                resetJob();
                setPreviewDoc((old) => {
                  old?.destroy();
                  return null;
                });
              }}
            />
          </div>
        ) : previewDoc ? (
          <div className="h-[620px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
            <PdfCanvasViewport
              pdfDoc={previewDoc}
              currentPage={currentPage}
              onPageChange={setCurrentPage}
            />
          </div>
        ) : (
          <div className="mx-auto mt-12 max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
            <Icon className="mx-auto h-10 w-10 text-indigo-600 dark:text-indigo-400" />
            <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
              File Loaded
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Click &ldquo;Convert to PDF&rdquo; on the right to compile and preview.
            </p>
          </div>
        )
      ) : (
        <div className="grid h-full min-h-[560px] grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Source Editor
              </span>
              <button
                type="button"
                onClick={() => setRawText(SAMPLE_SNIPPETS[kind])}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300"
              >
                <Sparkles className="h-3 w-3" /> Load Sample
              </button>
            </div>
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              spellCheck={false}
              className="min-h-[480px] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            />
          </div>
          <div className="flex min-h-[520px] flex-col rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
            {previewDoc ? (
              <PdfCanvasViewport
                pdfDoc={previewDoc}
                currentPage={currentPage}
                onPageChange={setCurrentPage}
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-slate-500">
                <Icon className="mb-3 h-8 w-8 text-slate-300 dark:text-slate-600" />
                Rendered PDF preview appears here after clicking Convert to PDF.
              </div>
            )}
          </div>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

export const HtmlToPdfTool: React.FC = () => <BaseMarkupToPdfTool kind="html" />;
export const MarkdownToPdfTool: React.FC = () => (
  <BaseMarkupToPdfTool kind="markdown" />
);
export const TxtToPdfTool: React.FC = () => <BaseMarkupToPdfTool kind="txt" />;
export const LatexToPdfTool: React.FC = () => <BaseMarkupToPdfTool kind="latex" />;

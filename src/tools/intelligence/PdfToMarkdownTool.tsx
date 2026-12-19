import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Check, Copy, FileCode2, FolderUp } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { MarkdownKatexPreview } from '../../components/common/MarkdownKatexPreview';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startPdfToMarkdownJob } from '../../lib/intelligenceClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const PdfToMarkdownTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [pageRange, setPageRange] = useState('all');
  const [extractImages, setExtractImages] = useState(true);
  const [imageDpi, setImageDpi] = useState(150);
  const [tableOutput, setTableOutput] = useState<'markdown' | 'html'>('markdown');
  const [includeHeaders, setIncludeHeaders] = useState(false);
  const [includeFooters, setIncludeFooters] = useState(false);
  const [pageSeparators, setPageSeparators] = useState(true);

  const [mdContent, setMdContent] = useState('');
  const [viewMode, setViewMode] = useState<'pdf-md' | 'raw-preview'>('pdf-md');
  const [copied, setCopied] = useState(false);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc((prev) => {
        prev?.destroy();
        return null;
      });
      setMeta(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setError(null);
      try {
        const [info, doc] = await Promise.all([
          inspectPdf(filePath),
          loadPdfDocument(filePath),
        ]);
        if (cancelled) {
          doc.destroy();
          return;
        }
        setMeta(info);
        setPdfDoc((prev) => {
          prev?.destroy();
          return doc;
        });
        setCurrentPage(1);
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load PDF.');
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [filePath, setError]);

  const handleConvert = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Markdown (.md)',
      defaultPath: `${stem}.md`,
      filters: [{ name: 'Markdown File', extensions: ['md'] }],
    });
    if (!outPath) return;

    const done = await runJob(() =>
      startPdfToMarkdownJob({
        file_path: filePath,
        output_path: outPath,
        page_range: pageRange.trim() || 'all',
        extract_images: extractImages,
        image_dpi: imageDpi,
        include_headers: includeHeaders,
        include_footers: includeFooters,
        page_separators: pageSeparators,
        table_output: tableOutput,
      })
    );
    const preview = done?.result?.markdown_preview as string | undefined;
    if (done?.status === 'completed' && typeof preview === 'string') {
      setMdContent(preview);
    }
  };

  const handleCopy = async () => {
    if (!mdContent) return;
    await navigator.clipboard.writeText(mdContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          images_dir: string | null;
          extracted_images: string[];
          page_count: number;
          image_count: number;
          heading_count: number;
          table_count: number;
          word_count: number;
          output_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="PDF to Markdown"
      subtitle="Extract structured LLM-ready Markdown preserving headings, tables, reading order, and figures."
      badgeText="PDF Intelligence"
      headerActions={
        filePath && (
          <div className="flex items-center gap-2">
            {result && (
              <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setViewMode('pdf-md')}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    viewMode === 'pdf-md'
                      ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  PDF + Markdown
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('raw-preview')}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                    viewMode === 'raw-preview'
                      ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Raw + Live Preview
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setFilePath(null);
                setMdContent('');
                resetJob();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FolderUp className="h-3.5 w-3.5" />
              Change PDF
            </button>
          </div>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            {meta && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
                <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                  {meta.file_name}
                </div>
                <div className="mt-1 flex justify-between text-slate-500">
                  <span>{meta.page_count} page(s)</span>
                  <span>{formatBytes(meta.file_size_bytes)}</span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Page Range
                </label>
                <input
                  type="text"
                  value={pageRange}
                  onChange={(e) => setPageRange(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Table Format
                </label>
                <select
                  value={tableOutput}
                  onChange={(e) =>
                    setTableOutput(e.target.value as 'markdown' | 'html')
                  }
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="markdown">Markdown Pipes</option>
                  <option value="html">HTML Tables</option>
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Export figures &amp; images
              </span>
              <input
                type="checkbox"
                checked={extractImages}
                onChange={(e) => setExtractImages(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            {extractImages && (
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Image DPI
                </label>
                <select
                  value={imageDpi}
                  onChange={(e) => setImageDpi(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value={100}>100 DPI</option>
                  <option value={150}>150 DPI</option>
                  <option value={200}>200 DPI</option>
                  <option value={300}>300 DPI</option>
                </select>
              </div>
            )}

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Include page separators
              </span>
              <input
                type="checkbox"
                checked={pageSeparators}
                onChange={(e) => setPageSeparators(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Keep running headers
              </span>
              <input
                type="checkbox"
                checked={includeHeaders}
                onChange={(e) => setIncludeHeaders(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Keep running footers
              </span>
              <input
                type="checkbox"
                checked={includeFooters}
                onChange={(e) => setIncludeFooters(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleConvert}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <FileCode2 className="h-4 w-4" />
              {isRunning ? 'Extracting Markdown...' : 'Convert to Markdown'}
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
                title="Markdown Extracted"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Headings', value: String(result.heading_count) },
                  { label: 'Tables', value: String(result.table_count) },
                  { label: 'Images', value: String(result.image_count) },
                  { label: 'Words', value: result.word_count.toLocaleString() },
                ]}
              />
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-2xl">
          <FileDropzone
            title="Drop PDF file to extract structured Markdown"
            subtitle="Offline layout analysis powered by pymupdf4llm with table and figure export."
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              setMdContent('');
              resetJob();
            }}
          />
        </div>
      ) : result ? (
        <div className="grid h-full min-h-[580px] grid-cols-1 gap-4 xl:grid-cols-2">
          {viewMode === 'pdf-md' && pdfDoc ? (
            <div className="h-[600px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
              <PdfCanvasViewport
                pdfDoc={pdfDoc}
                currentPage={currentPage}
                onPageChange={setCurrentPage}
              />
            </div>
          ) : (
            <div className="flex h-[600px] flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                Live Rendered Preview
              </div>
              <div className="flex-1 overflow-y-auto pr-1">
                <MarkdownKatexPreview
                  content={mdContent}
                  imagePaths={result.extracted_images}
                />
              </div>
            </div>
          )}

          <div className="flex h-[600px] flex-col rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Generated Markdown
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy Markdown
                  </>
                )}
              </button>
            </div>
            <textarea
              value={mdContent}
              onChange={(e) => setMdContent(e.target.value)}
              spellCheck={false}
              className="flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            />
          </div>
        </div>
      ) : pdfDoc ? (
        <div className="h-[620px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
          <PdfCanvasViewport
            pdfDoc={pdfDoc}
            currentPage={currentPage}
            onPageChange={setCurrentPage}
          />
        </div>
      ) : null}
    </ToolWorkspaceLayout>
  );
};

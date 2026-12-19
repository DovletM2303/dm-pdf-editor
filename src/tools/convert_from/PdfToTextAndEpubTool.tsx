import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { BookOpen, FileType, FolderUp } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startPdfToEpubJob, startPdfToTxtJob } from '../../lib/convertFromClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const PdfToTxtTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [pageRange, setPageRange] = useState('all');
  const [layout, setLayout] = useState<'reading' | 'raw' | 'columns'>('reading');
  const [pageMarkers, setPageMarkers] = useState(true);
  const [stripHeadersFooters, setStripHeadersFooters] = useState(false);
  const [utf8Bom, setUtf8Bom] = useState(false);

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

  const handleExtract = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Plain Text (.txt)',
      defaultPath: `${stem}.txt`,
      filters: [{ name: 'Text File', extensions: ['txt'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startPdfToTxtJob({
        file_path: filePath,
        output_path: outPath,
        page_range: pageRange.trim() || 'all',
        layout,
        page_markers: pageMarkers,
        strip_headers_footers: stripHeadersFooters,
        utf8_bom: utf8Bom,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          page_count: number;
          char_count: number;
          word_count: number;
          preview: string;
          output_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="PDF to TXT"
      subtitle="Extract clean UTF-8 plain text with reading order, multi-column sorting, and header stripping."
      badgeText="Convert from PDF"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              resetJob();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FolderUp className="h-3.5 w-3.5" />
            Change PDF
          </button>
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
                  Text Order
                </label>
                <select
                  value={layout}
                  onChange={(e) => setLayout(e.target.value as typeof layout)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="reading">Reading Order</option>
                  <option value="columns">Two-Column Sort</option>
                  <option value="raw">Raw Stream Order</option>
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Insert page break markers
              </span>
              <input
                type="checkbox"
                checked={pageMarkers}
                onChange={(e) => setPageMarkers(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Strip repeating headers/footers
              </span>
              <input
                type="checkbox"
                checked={stripHeadersFooters}
                onChange={(e) => setStripHeadersFooters(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                UTF-8 with BOM (Notepad/Excel)
              </span>
              <input
                type="checkbox"
                checked={utf8Bom}
                onChange={(e) => setUtf8Bom(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleExtract}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <FileType className="h-4 w-4" />
              {isRunning ? 'Extracting Text...' : 'Export TXT'}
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
                title="TXT Export Complete"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Words', value: result.word_count.toLocaleString() },
                  { label: 'Characters', value: result.char_count.toLocaleString() },
                  { label: 'Output Size', value: formatBytes(result.output_bytes) },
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
            title="Drop PDF file to extract plain text"
            subtitle="Clean UTF-8 extraction with optional column ordering and header stripping."
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              resetJob();
            }}
          />
        </div>
      ) : (
        <div className="space-y-4">
          {result?.preview && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                Extracted Text Preview
              </div>
              <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3 font-mono text-xs text-slate-800 dark:bg-slate-950 dark:text-slate-200">
                {result.preview}
              </pre>
            </div>
          )}
          {pdfDoc && (
            <div className="h-[520px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
              <PdfCanvasViewport
                pdfDoc={pdfDoc}
                currentPage={currentPage}
                onPageChange={setCurrentPage}
              />
            </div>
          )}
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

export const PdfToEpubTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [chapterMode, setChapterMode] = useState<'toc' | 'pages'>('toc');
  const [pagesPerChapter, setPagesPerChapter] = useState(10);
  const [includeImages, setIncludeImages] = useState(true);
  const [stripHeadersFooters, setStripHeadersFooters] = useState(true);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');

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
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'ebook';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save EPUB E-Book',
      defaultPath: `${stem}.epub`,
      filters: [{ name: 'EPUB E-Book', extensions: ['epub'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startPdfToEpubJob({
        file_path: filePath,
        output_path: outPath,
        chapter_mode: chapterMode,
        pages_per_chapter: pagesPerChapter,
        include_images: includeImages,
        strip_headers_footers: stripHeadersFooters,
        title: title.trim() || null,
        author: author.trim() || null,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          chapter_count: number;
          image_count: number;
          book_title: string;
          warnings: string[];
          output_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="PDF to EPUB"
      subtitle="Reflow PDF pages into an e-reader EPUB with structured chapters, images, and TOC."
      badgeText="Convert from PDF"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              resetJob();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FolderUp className="h-3.5 w-3.5" />
            Change PDF
          </button>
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

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Chapter Splitting
              </label>
              <select
                value={chapterMode}
                onChange={(e) => setChapterMode(e.target.value as typeof chapterMode)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="toc">By PDF Bookmarks (Fallback to Pages)</option>
                <option value="pages">Fixed Pages per Chapter</option>
              </select>
            </div>

            {chapterMode === 'pages' && (
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Pages per Chapter
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={pagesPerChapter}
                  onChange={(e) => setPagesPerChapter(Math.max(1, Number(e.target.value)))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Title (Optional)
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Auto from PDF"
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Author (Optional)
                </label>
                <input
                  type="text"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  placeholder="Auto from PDF"
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Include embedded images
              </span>
              <input
                type="checkbox"
                checked={includeImages}
                onChange={(e) => setIncludeImages(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Strip repeating headers/footers
              </span>
              <input
                type="checkbox"
                checked={stripHeadersFooters}
                onChange={(e) => setStripHeadersFooters(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleConvert}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <BookOpen className="h-4 w-4" />
              {isRunning ? 'Building EPUB...' : 'Convert to EPUB'}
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
                title={result.book_title || 'EPUB Created'}
                outputPath={result.output_path}
                metrics={[
                  { label: 'Chapters', value: String(result.chapter_count) },
                  { label: 'Images', value: String(result.image_count) },
                  { label: 'Output Size', value: formatBytes(result.output_bytes) },
                ]}
              >
                {result.warnings.length > 0 && (
                  <ul className="space-y-1 rounded-lg bg-amber-50 p-2 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    {result.warnings.map((w, i) => (
                      <li key={i}>• {w}</li>
                    ))}
                  </ul>
                )}
              </ResultSummaryCard>
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-2xl">
          <FileDropzone
            title="Drop PDF file to convert into EPUB e-book"
            subtitle="Generates clean reflowable XHTML chapters with headings, figures, and TOC."
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              resetJob();
            }}
          />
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

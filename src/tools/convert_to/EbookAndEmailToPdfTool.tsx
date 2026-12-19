import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { BookOpen, FolderUp, Mail } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startEmailToPdfJob, startEpubToPdfJob } from '../../lib/convertToClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';

export const EpubToPdfTool: React.FC = () => {
  const [filePath, setFilePath] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<'A4' | 'Letter' | 'A5'>('A4');
  const [marginMm, setMarginMm] = useState(16);
  const [fontScalePct, setFontScalePct] = useState(100);
  const [previewDoc, setPreviewDoc] = useState<PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    return () => {
      previewDoc?.destroy();
    };
  }, [previewDoc]);

  const handleConvert = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const stem =
      filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? 'ebook';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save EPUB as PDF',
      defaultPath: `${stem}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    const done = await runJob(() =>
      startEpubToPdfJob({
        file_path: filePath,
        output_path: outPath,
        page_size: pageSize,
        margin_mm: marginMm,
        font_scale_pct: fontScalePct,
      })
    );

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
          chapter_count: number;
          book_title: string;
          output_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="EPUB to PDF"
      subtitle="Convert DRM-free .epub e-books into paginated PDFs with chapter bookmarks."
      badgeText="Convert to PDF"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              resetJob();
              setPreviewDoc((old) => {
                old?.destroy();
                return null;
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FolderUp className="h-3.5 w-3.5" />
            Change EPUB
          </button>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                {filePath.split(/[\\/]/).pop()}
              </div>
              <div className="mt-1 truncate text-[11px] text-slate-500">
                {filePath}
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Page Size
              </label>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(e.target.value as typeof pageSize)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="A4">A4 (Standard)</option>
                <option value="Letter">US Letter</option>
                <option value="A5">A5 (Pocket Reader)</option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Font Scale ({fontScalePct}%)
              </label>
              <input
                type="range"
                min={80}
                max={140}
                step={5}
                value={fontScalePct}
                onChange={(e) => setFontScalePct(Number(e.target.value))}
                className="mt-1 w-full accent-indigo-600"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Margins ({marginMm} mm)
              </label>
              <input
                type="range"
                min={8}
                max={30}
                step={2}
                value={marginMm}
                onChange={(e) => setMarginMm(Number(e.target.value))}
                className="mt-1 w-full accent-indigo-600"
              />
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleConvert}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <BookOpen className="h-4 w-4" />
              {isRunning ? 'Converting EPUB...' : 'Convert EPUB to PDF'}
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
                title={result.book_title || 'EPUB Converted'}
                outputPath={result.output_path}
                metrics={[
                  { label: 'Pages', value: String(result.page_count) },
                  { label: 'Chapters', value: String(result.chapter_count) },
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
            title="Drop .epub e-book here"
            subtitle="Preserves chapters, embedded illustrations, and generates PDF outline bookmarks."
            acceptExtensions={['epub']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              resetJob();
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
          <BookOpen className="mx-auto h-10 w-10 text-indigo-600 dark:text-indigo-400" />
          <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
            EPUB Ready
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Choose page size and typography scale, then click &ldquo;Convert EPUB
            to PDF&rdquo;.
          </p>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

export const EmailToPdfTool: React.FC = () => {
  const [filePath, setFilePath] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<'A4' | 'Letter'>('A4');
  const [includeAttachmentList, setIncludeAttachmentList] = useState(true);
  const [includeRawHeaders, setIncludeRawHeaders] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    return () => {
      previewDoc?.destroy();
    };
  }, [previewDoc]);

  const handleConvert = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const stem =
      filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') ?? 'email';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Archive Email as PDF',
      defaultPath: `${stem}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    const done = await runJob(() =>
      startEmailToPdfJob({
        file_path: filePath,
        output_path: outPath,
        page_size: pageSize,
        include_attachment_list: includeAttachmentList,
        include_raw_headers: includeRawHeaders,
      })
    );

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
          subject: string;
          attachment_count: number;
          format: string;
          output_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Email to PDF (.eml / .msg)"
      subtitle="Archive RFC-822 .eml and Outlook .msg messages cleanly with headers and attachment lists."
      badgeText="Convert to PDF"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              resetJob();
              setPreviewDoc((old) => {
                old?.destroy();
                return null;
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FolderUp className="h-3.5 w-3.5" />
            Change Email
          </button>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                {filePath.split(/[\\/]/).pop()}
              </div>
              <div className="mt-1 truncate text-[11px] text-slate-500">
                {filePath}
              </div>
            </div>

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
              </select>
            </div>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Include attachment manifest
              </span>
              <input
                type="checkbox"
                checked={includeAttachmentList}
                onChange={(e) => setIncludeAttachmentList(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Append raw MIME headers
              </span>
              <input
                type="checkbox"
                checked={includeRawHeaders}
                onChange={(e) => setIncludeRawHeaders(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleConvert}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <Mail className="h-4 w-4" />
              {isRunning ? 'Archiving Email...' : 'Archive Email to PDF'}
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
                title={result.subject || 'Email Archived'}
                outputPath={result.output_path}
                metrics={[
                  { label: 'Pages', value: String(result.page_count) },
                  { label: 'Attachments', value: String(result.attachment_count) },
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
            title="Drop .eml or Outlook .msg email here"
            subtitle="Cleanly formats From/To/Date metadata, inline images, and attachment manifests."
            acceptExtensions={['eml', 'msg']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              resetJob();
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
          <Mail className="mx-auto h-10 w-10 text-indigo-600 dark:text-indigo-400" />
          <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
            Email Loaded
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Click &ldquo;Archive Email to PDF&rdquo; on the right to generate your
            archival PDF.
          </p>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

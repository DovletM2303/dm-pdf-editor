import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FileSpreadsheet, FileText, FolderUp, Presentation } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  startExcelToPdfJob,
  startPowerPointToPdfJob,
  startWordToPdfJob,
} from '../../lib/convertToClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';

type OfficeKind = 'word' | 'powerpoint' | 'excel';

interface OfficeMeta {
  kind: OfficeKind;
  title: string;
  subtitle: string;
  extensions: string[];
  dropTitle: string;
  defaultOutSuffix: string;
}

const OFFICE_CONFIG: Record<OfficeKind, OfficeMeta> = {
  word: {
    kind: 'word',
    title: 'Word to PDF',
    subtitle:
      'Convert .doc and .docx documents with native Microsoft Word fidelity and standalone offline fallback.',
    extensions: ['doc', 'docx'],
    dropTitle: 'Drop Word document (.doc or .docx) here',
    defaultOutSuffix: '_word.pdf',
  },
  powerpoint: {
    kind: 'powerpoint',
    title: 'PowerPoint to PDF',
    subtitle:
      'Convert .ppt and .pptx slide decks into crisp vector PDF slides with optional speaker notes.',
    extensions: ['ppt', 'pptx'],
    dropTitle: 'Drop PowerPoint deck (.ppt or .pptx) here',
    defaultOutSuffix: '_slides.pdf',
  },
  excel: {
    kind: 'excel',
    title: 'Excel to PDF',
    subtitle:
      'Convert .xls, .xlsx, and .csv workbooks into clean, fit-to-width printable tables.',
    extensions: ['xls', 'xlsx', 'csv'],
    dropTitle: 'Drop Excel or CSV spreadsheet (.xls, .xlsx, .csv) here',
    defaultOutSuffix: '_sheets.pdf',
  },
};

const BaseOfficeToPdfTool: React.FC<{ kind: OfficeKind }> = ({ kind }) => {
  const cfg = OFFICE_CONFIG[kind];
  const [filePath, setFilePath] = useState<string | null>(null);
  const [allowNativeOffice, setAllowNativeOffice] = useState(true);
  const [pageSize, setPageSize] = useState<'A4' | 'Letter' | 'Legal'>('A4');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(
    kind === 'excel' ? 'landscape' : 'portrait'
  );
  const [includeNotes, setIncludeNotes] = useState(false);
  const [fitToWidth, setFitToWidth] = useState(true);
  const [includeGridlines, setIncludeGridlines] = useState(true);

  const [previewDoc, setPreviewDoc] = useState<PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    return () => {
      previewDoc?.destroy();
    };
  }, [previewDoc]);

  const selectFile = (paths: string[]) => {
    setFilePath(paths[0] ?? null);
    resetJob();
    setPreviewDoc((old) => {
      old?.destroy();
      return null;
    });
  };

  const handleConvert = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const stem =
      filePath
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.[^.]+$/, '') ?? 'document';

    const outPath = await window.dmPdfApi.saveFileDialog({
      title: `Save ${cfg.title}`,
      defaultPath: `${stem}${cfg.defaultOutSuffix}`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    const done = await runJob(() => {
      if (kind === 'word') {
        return startWordToPdfJob({
          file_path: filePath,
          output_path: outPath,
          allow_native_office: allowNativeOffice,
          page_size: pageSize,
        });
      }
      if (kind === 'powerpoint') {
        return startPowerPointToPdfJob({
          file_path: filePath,
          output_path: outPath,
          allow_native_office: allowNativeOffice,
          include_notes: includeNotes,
        });
      }
      return startExcelToPdfJob({
        file_path: filePath,
        output_path: outPath,
        allow_native_office: allowNativeOffice,
        orientation,
        page_size: pageSize,
        fit_to_width: fitToWidth,
        include_gridlines: includeGridlines,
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
          engine_used: string;
          output_bytes: number;
          slide_count?: number;
          sheets_converted?: number;
        })
      : null;

  const ActionIcon =
    kind === 'word'
      ? FileText
      : kind === 'powerpoint'
      ? Presentation
      : FileSpreadsheet;

  return (
    <ToolWorkspaceLayout
      title={cfg.title}
      subtitle={cfg.subtitle}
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
            Change File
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

            <label className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-xs dark:border-slate-800">
              <div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Prefer Native Microsoft Office
                </div>
                <div className="text-[11px] text-slate-500">
                  Uses installed Office COM if present; auto-falls back offline.
                </div>
              </div>
              <input
                type="checkbox"
                checked={allowNativeOffice}
                onChange={(e) => setAllowNativeOffice(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-indigo-600"
              />
            </label>

            {kind !== 'powerpoint' && (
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
            )}

            {kind === 'powerpoint' && (
              <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Include speaker notes
                </span>
                <input
                  type="checkbox"
                  checked={includeNotes}
                  onChange={(e) => setIncludeNotes(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
              </label>
            )}

            {kind === 'excel' && (
              <>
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
                    <option value="landscape">Landscape (Recommended)</option>
                    <option value="portrait">Portrait</option>
                  </select>
                </div>

                <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Fit all columns on 1 page wide
                  </span>
                  <input
                    type="checkbox"
                    checked={fitToWidth}
                    onChange={(e) => setFitToWidth(e.target.checked)}
                    className="h-4 w-4 accent-indigo-600"
                  />
                </label>

                <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Show cell gridlines
                  </span>
                  <input
                    type="checkbox"
                    checked={includeGridlines}
                    onChange={(e) => setIncludeGridlines(e.target.checked)}
                    className="h-4 w-4 accent-indigo-600"
                  />
                </label>
              </>
            )}

            <button
              type="button"
              disabled={isRunning}
              onClick={handleConvert}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <ActionIcon className="h-4 w-4" />
              {isRunning ? 'Converting...' : `Convert to PDF`}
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
                  { label: 'Engine', value: result.engine_used },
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
            title={cfg.dropTitle}
            subtitle={cfg.subtitle}
            acceptExtensions={cfg.extensions}
            onFilesSelected={selectFile}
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
          <ActionIcon className="mx-auto h-10 w-10 text-indigo-600 dark:text-indigo-400" />
          <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-slate-100">
            Ready to Convert
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Review settings on the right and click &ldquo;Convert to PDF&rdquo; to
            generate and preview your document.
          </p>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

export const WordToPdfTool: React.FC = () => <BaseOfficeToPdfTool kind="word" />;
export const PowerPointToPdfTool: React.FC = () => (
  <BaseOfficeToPdfTool kind="powerpoint" />
);
export const ExcelToPdfTool: React.FC = () => <BaseOfficeToPdfTool kind="excel" />;

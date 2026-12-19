import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  FileSpreadsheet,
  FileText,
  FolderUp,
  Presentation,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  startPdfToExcelJob,
  startPdfToPowerPointJob,
  startPdfToWordJob,
} from '../../lib/convertFromClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

type TargetOffice = 'word' | 'powerpoint' | 'excel';

const CONFIG: Record<
  TargetOffice,
  { title: string; subtitle: string; ext: string; suffix: string }
> = {
  word: {
    title: 'PDF to Word',
    subtitle:
      'Convert PDF pages into editable .docx documents preserving paragraphs, tables, and figures.',
    ext: 'docx',
    suffix: '.docx',
  },
  powerpoint: {
    title: 'PDF to PowerPoint',
    subtitle:
      'Transform PDF pages into editable .pptx presentation slides or high-DPI slide snapshots.',
    ext: 'pptx',
    suffix: '.pptx',
  },
  excel: {
    title: 'PDF to Excel',
    subtitle:
      'Detect multi-page PDF tables and export cleanly into formatted .xlsx spreadsheets and CSVs.',
    ext: 'xlsx',
    suffix: '.xlsx',
  },
};

const BasePdfToOfficeTool: React.FC<{ target: TargetOffice }> = ({ target }) => {
  const cfg = CONFIG[target];
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [pageRange, setPageRange] = useState('all');
  const [wordEngine, setWordEngine] = useState<'auto' | 'pdf2docx' | 'basic'>('auto');
  const [pptMode, setPptMode] = useState<'editable' | 'image'>('editable');
  const [pptDpi, setPptDpi] = useState<number>(150);
  const [excelLayout, setExcelLayout] = useState<'sheet_per_table' | 'single_sheet'>(
    'sheet_per_table'
  );
  const [excelDetection, setExcelDetection] = useState<'auto' | 'lines' | 'text'>('auto');
  const [exportCsv, setExportCsv] = useState<boolean>(false);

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
      title: `Save ${cfg.title}`,
      defaultPath: `${stem}${cfg.suffix}`,
      filters: [{ name: `${cfg.ext.toUpperCase()} File`, extensions: [cfg.ext] }],
    });
    if (!outPath) return;

    const rangeArg = pageRange.trim() || 'all';
    await runJob(() => {
      if (target === 'word') {
        return startPdfToWordJob({
          file_path: filePath,
          output_path: outPath,
          page_range: rangeArg,
          engine: wordEngine,
        });
      }
      if (target === 'powerpoint') {
        return startPdfToPowerPointJob({
          file_path: filePath,
          output_path: outPath,
          page_range: rangeArg,
          mode: pptMode,
          dpi: pptDpi,
        });
      }
      return startPdfToExcelJob({
        file_path: filePath,
        output_path: outPath,
        page_range: rangeArg,
        layout: excelLayout,
        detection: excelDetection,
        export_csv: exportCsv,
      });
    });
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          output_bytes: number;
          engine_used?: string;
          page_count?: number;
          slide_count?: number;
          table_count?: number;
          sheet_count?: number;
          csv_paths?: string[];
          warnings?: string[];
        })
      : null;

  const Icon =
    target === 'word'
      ? FileText
      : target === 'powerpoint'
      ? Presentation
      : FileSpreadsheet;

  return (
    <ToolWorkspaceLayout
      title={cfg.title}
      subtitle={cfg.subtitle}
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
                Page Range
              </label>
              <input
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder="all or 1-5"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            {target === 'word' && (
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Conversion Engine
                </label>
                <select
                  value={wordEngine}
                  onChange={(e) => setWordEngine(e.target.value as typeof wordEngine)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="auto">Auto (pdf2docx + Basic Fallback)</option>
                  <option value="pdf2docx">Strict pdf2docx</option>
                  <option value="basic">Built-in Structured Flow</option>
                </select>
              </div>
            )}

            {target === 'powerpoint' && (
              <>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Slide Mode
                  </label>
                  <select
                    value={pptMode}
                    onChange={(e) => setPptMode(e.target.value as typeof pptMode)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="editable">Editable Text Boxes + Background</option>
                    <option value="image">Exact Page Snapshot Slides</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Background DPI
                  </label>
                  <select
                    value={pptDpi}
                    onChange={(e) => setPptDpi(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value={120}>120 DPI</option>
                    <option value={150}>150 DPI</option>
                    <option value={200}>200 DPI</option>
                    <option value={300}>300 DPI</option>
                  </select>
                </div>
              </>
            )}

            {target === 'excel' && (
              <>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Workbook Layout
                  </label>
                  <select
                    value={excelLayout}
                    onChange={(e) =>
                      setExcelLayout(e.target.value as typeof excelLayout)
                    }
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="sheet_per_table">One Worksheet per Table</option>
                    <option value="single_sheet">Stack All Tables in One Sheet</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Table Detection Strategy
                  </label>
                  <select
                    value={excelDetection}
                    onChange={(e) =>
                      setExcelDetection(e.target.value as typeof excelDetection)
                    }
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="auto">Auto (Lines then Text)</option>
                    <option value="lines">Ruled Grid Lines Only</option>
                    <option value="text">Borderless Text Alignment</option>
                  </select>
                </div>
                <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Also export UTF-8 CSV files
                  </span>
                  <input
                    type="checkbox"
                    checked={exportCsv}
                    onChange={(e) => setExportCsv(e.target.checked)}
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
              <Icon className="h-4 w-4" />
              {isRunning ? 'Converting...' : `Convert to ${cfg.ext.toUpperCase()}`}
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
                  ...(result.engine_used
                    ? [{ label: 'Engine', value: result.engine_used }]
                    : []),
                  ...(result.page_count !== undefined
                    ? [{ label: 'Pages', value: String(result.page_count) }]
                    : []),
                  ...(result.slide_count !== undefined
                    ? [{ label: 'Slides', value: String(result.slide_count) }]
                    : []),
                  ...(result.table_count !== undefined
                    ? [{ label: 'Tables', value: String(result.table_count) }]
                    : []),
                  ...(result.sheet_count !== undefined
                    ? [{ label: 'Sheets', value: String(result.sheet_count) }]
                    : []),
                  { label: 'Output Size', value: formatBytes(result.output_bytes) },
                ]}
              >
                {result.warnings && result.warnings.length > 0 && (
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
            title={`Drop PDF file for ${cfg.title}`}
            subtitle={cfg.subtitle}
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

export const PdfToWordTool: React.FC = () => <BasePdfToOfficeTool target="word" />;
export const PdfToPowerPointTool: React.FC = () => (
  <BasePdfToOfficeTool target="powerpoint" />
);
export const PdfToExcelTool: React.FC = () => (
  <BasePdfToOfficeTool target="excel" />
);

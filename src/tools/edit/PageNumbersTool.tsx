import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FolderUp, Hash } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startPageNumbersJob } from '../../lib/editClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

const POSITIONS = [
  ['top-left', 'Top Left'],
  ['top-center', 'Top Center'],
  ['top-right', 'Top Right'],
  ['bottom-left', 'Bottom Left'],
  ['bottom-center', 'Bottom Center'],
  ['bottom-right', 'Bottom Right'],
];

export const PageNumbersTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [position, setPosition] = useState('bottom-center');
  const [formatTemplate, setFormatTemplate] = useState<
    | 'n'
    | 'n_of_total'
    | 'page_n'
    | 'page_n_of_total'
    | 'roman_lower'
    | 'roman_upper'
    | 'custom'
  >('page_n_of_total');
  const [customFormat, setCustomFormat] = useState('— {n} / {total} —');
  const [startNumber, setStartNumber] = useState(1);
  const [skipFirstN, setSkipFirstN] = useState(0);
  const [fontSize, setFontSize] = useState(11);
  const [colorHex, setColorHex] = useState('#1E293B');
  const [marginPt, setMarginPt] = useState(28);
  const [backgroundPill, setBackgroundPill] = useState(true);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc(null);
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
        setPdfDoc(doc);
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

  const previewLabel = (() => {
    const total = Math.max(1, (meta?.page_count ?? 1) - skipFirstN);
    const num = Math.max(startNumber, startNumber + (currentPage - 1 - skipFirstN));
    if (currentPage <= skipFirstN) return '(Skipped Cover Page)';
    if (formatTemplate === 'n') return String(num);
    if (formatTemplate === 'n_of_total') return `${num} / ${startNumber + total - 1}`;
    if (formatTemplate === 'page_n') return `Page ${num}`;
    if (formatTemplate === 'page_n_of_total')
      return `Page ${num} of ${startNumber + total - 1}`;
    if (formatTemplate === 'roman_upper' || formatTemplate === 'roman_lower')
      return `Roman (${num})`;
    return customFormat
      .replace('{n}', String(num))
      .replace('{total}', String(startNumber + total - 1));
  })();

  const handleApply = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Numbered PDF',
      defaultPath: `${baseName}_numbered.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startPageNumbersJob({
        file_path: filePath,
        output_path: outPath,
        position,
        format_template: formatTemplate,
        custom_format: customFormat,
        start_number: startNumber,
        skip_first_n: skipFirstN,
        font_size: fontSize,
        color_hex: colorHex,
        margin_pt: marginPt,
        background_pill: backgroundPill,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          numbered_pages: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Add Page Numbers"
      subtitle="Stamp customizable page numbers with cover-skip, Roman numerals, and margin alignment."
      badgeText="Edit PDF"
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
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Position
              </h3>
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                {POSITIONS.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPosition(id)}
                    className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${
                      position === id
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setPosition('bottom-outside')}
                className={`mt-1.5 w-full rounded-lg border py-1.5 text-[11px] font-medium ${
                  position === 'bottom-outside'
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                Book-Style Bottom Outside (Odd Right / Even Left)
              </button>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Number Format
              </label>
              <select
                value={formatTemplate}
                onChange={(e) =>
                  setFormatTemplate(e.target.value as typeof formatTemplate)
                }
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="page_n_of_total">Page 1 of N</option>
                <option value="n_of_total">1 / N</option>
                <option value="n">1</option>
                <option value="page_n">Page 1</option>
                <option value="roman_upper">Roman Uppercase (I, II, III)</option>
                <option value="roman_lower">Roman Lowercase (i, ii, iii)</option>
                <option value="custom">Custom Template</option>
              </select>

              {formatTemplate === 'custom' && (
                <input
                  type="text"
                  value={customFormat}
                  onChange={(e) => setCustomFormat(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="text-slate-500">Start Number</label>
                <input
                  type="number"
                  min={1}
                  value={startNumber}
                  onChange={(e) => setStartNumber(Math.max(1, Number(e.target.value) || 1))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="text-slate-500">Skip Cover Pages</label>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, (meta?.page_count ?? 1) - 1)}
                  value={skipFirstN}
                  onChange={(e) => setSkipFirstN(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <label className="text-slate-500">Size (pt)</label>
                <input
                  type="number"
                  min={7}
                  max={36}
                  value={fontSize}
                  onChange={(e) => setFontSize(Math.max(7, Number(e.target.value) || 11))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="text-slate-500">Margin (pt)</label>
                <input
                  type="number"
                  min={8}
                  max={90}
                  value={marginPt}
                  onChange={(e) => setMarginPt(Math.max(8, Number(e.target.value) || 28))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="text-slate-500">Color</label>
                <input
                  type="color"
                  value={colorHex}
                  onChange={(e) => setColorHex(e.target.value)}
                  className="mt-1 h-8 w-full cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700"
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={backgroundPill}
                onChange={(e) => setBackgroundPill(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>Add subtle white readability backing</span>
            </label>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleApply}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Hash className="h-4 w-4" />
              Add Page Numbers
            </button>

            {error && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </p>
            )}

            <JobProgressDrawer
              job={job}
              onCancel={cancelActiveJob}
              onDismiss={resetJob}
            />

            {result && (
              <ResultSummaryCard
                title="Page Numbers Applied"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Numbered Pages', value: String(result.numbered_pages) },
                  { label: 'Size', value: formatBytes(result.size_bytes) },
                ]}
              />
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-xl">
          <FileDropzone
            title="Drop a PDF to add page numbers"
            subtitle="Customize position, format, cover-page skipping, and typography."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <PdfCanvasViewport
          pdfDoc={pdfDoc}
          currentPage={currentPage}
          onPageChange={setCurrentPage}
          overlay={
            currentPage > skipFirstN ? (
              <div
                className="pointer-events-none flex h-full w-full p-5"
                style={{
                  alignItems: position.startsWith('top-') ? 'flex-start' : 'flex-end',
                  justifyContent:
                    position.endsWith('-left') ||
                    (position === 'bottom-outside' && currentPage % 2 === 0)
                      ? 'flex-start'
                      : position.endsWith('-right') ||
                        (position === 'bottom-outside' && currentPage % 2 === 1)
                      ? 'flex-end'
                      : 'center',
                }}
              >
                <span
                  className="rounded px-2 py-0.5 font-sans font-medium shadow-sm"
                  style={{
                    color: colorHex,
                    fontSize: `${Math.max(10, fontSize)}px`,
                    backgroundColor: backgroundPill
                      ? 'rgba(255,255,255,0.88)'
                      : 'transparent',
                  }}
                >
                  {previewLabel}
                </span>
              </div>
            ) : null
          }
        />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          Loading PDF...
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

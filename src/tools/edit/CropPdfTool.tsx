import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Crop, FolderUp } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startCropJob } from '../../lib/editClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const CropPdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [margins, setMargins] = useState({
    top: 0.06,
    right: 0.06,
    bottom: 0.06,
    left: 0.06,
  });
  const [scope, setScope] = useState<'all' | 'current' | 'odd' | 'even' | 'custom'>(
    'all'
  );
  const [customRange, setCustomRange] = useState('');

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dragCornerRef = useRef<'nw' | 'ne' | 'sw' | 'se' | null>(null);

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

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const corner = dragCornerRef.current;
    if (!corner || !overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    setMargins((prev) => {
      const next = { ...prev };
      if (corner.includes('w')) {
        next.left = Math.max(0, Math.min(0.45, Math.min(nx, 0.9 - prev.right)));
      }
      if (corner.includes('e')) {
        next.right = Math.max(0, Math.min(0.45, Math.min(1 - nx, 0.9 - prev.left)));
      }
      if (corner.includes('n')) {
        next.top = Math.max(0, Math.min(0.45, Math.min(ny, 0.9 - prev.bottom)));
      }
      if (corner.includes('s')) {
        next.bottom = Math.max(0, Math.min(0.45, Math.min(1 - ny, 0.9 - prev.top)));
      }
      return next;
    });
  };

  const handleCrop = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Cropped PDF',
      defaultPath: `${baseName}_cropped.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    const apiScope = scope === 'current' ? 'custom' : scope;
    const apiRange = scope === 'current' ? String(currentPage) : customRange || 'all';

    await runJob(() =>
      startCropJob({
        file_path: filePath,
        output_path: outPath,
        margins_pct: margins,
        scope: apiScope,
        page_range: apiRange,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          cropped_pages: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Crop PDF"
      subtitle="Drag crop handles directly on the page or dial in exact margin percentages."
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
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => setMargins({ top: 0, right: 0, bottom: 0, left: 0 })}
                className="rounded-lg border border-slate-200 py-1.5 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={() =>
                  setMargins({ top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 })
                }
                className="rounded-lg border border-slate-200 py-1.5 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
              >
                Trim 5%
              </button>
              <button
                type="button"
                onClick={() =>
                  setMargins({ top: 0.1, right: 0.1, bottom: 0.1, left: 0.1 })
                }
                className="rounded-lg border border-slate-200 py-1.5 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700"
              >
                Trim 10%
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
                <div key={side}>
                  <div className="flex justify-between capitalize">
                    <span>{side} Margin</span>
                    <span className="font-mono font-semibold">
                      {Math.round(margins[side] * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.45}
                    step={0.01}
                    value={margins[side]}
                    onChange={(e) =>
                      setMargins((prev) => ({
                        ...prev,
                        [side]: Number(e.target.value),
                      }))
                    }
                    className="mt-1 w-full accent-indigo-600"
                  />
                </div>
              ))}
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Apply To
              </label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as typeof scope)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="all">All Pages</option>
                <option value="current">Current Page Only (Page {currentPage})</option>
                <option value="odd">Odd Pages</option>
                <option value="even">Even Pages</option>
                <option value="custom">Custom Range</option>
              </select>
              {scope === 'custom' && (
                <input
                  type="text"
                  value={customRange}
                  onChange={(e) => setCustomRange(e.target.value)}
                  placeholder="e.g. 1-3, 7"
                  className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              )}
            </div>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleCrop}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Crop className="h-4 w-4" />
              Crop & Save PDF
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
                title="PDF Cropped"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Pages Cropped', value: String(result.cropped_pages) },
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
            title="Drop a PDF to crop margins"
            subtitle="Visually drag the crop rectangle on any page to trim headers, footers, or scanner margins."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <PdfCanvasViewport
          pdfDoc={pdfDoc}
          currentPage={currentPage}
          onPageChange={setCurrentPage}
          overlay={
            <div
              ref={overlayRef}
              onPointerMove={handlePointerMove}
              onPointerUp={() => {
                dragCornerRef.current = null;
              }}
              onPointerLeave={() => {
                dragCornerRef.current = null;
              }}
              className="relative h-full w-full select-none"
            >
              {/* Shaded trimmed margins */}
              <div
                className="pointer-events-none absolute inset-x-0 top-0 bg-slate-950/35"
                style={{ height: `${margins.top * 100}%` }}
              />
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 bg-slate-950/35"
                style={{ height: `${margins.bottom * 100}%` }}
              />
              <div
                className="pointer-events-none absolute left-0 bg-slate-950/35"
                style={{
                  top: `${margins.top * 100}%`,
                  bottom: `${margins.bottom * 100}%`,
                  width: `${margins.left * 100}%`,
                }}
              />
              <div
                className="pointer-events-none absolute right-0 bg-slate-950/35"
                style={{
                  top: `${margins.top * 100}%`,
                  bottom: `${margins.bottom * 100}%`,
                  width: `${margins.right * 100}%`,
                }}
              />

              {/* Active Crop Box */}
              <div
                className="absolute border-2 border-indigo-500"
                style={{
                  top: `${margins.top * 100}%`,
                  right: `${margins.right * 100}%`,
                  bottom: `${margins.bottom * 100}%`,
                  left: `${margins.left * 100}%`,
                }}
              >
                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                  <button
                    key={corner}
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      dragCornerRef.current = corner;
                    }}
                    className={`absolute h-3.5 w-3.5 rounded-full border-2 border-white bg-indigo-600 shadow ${
                      corner === 'nw'
                        ? '-left-2 -top-2 cursor-nwse-resize'
                        : corner === 'ne'
                        ? '-right-2 -top-2 cursor-nesw-resize'
                        : corner === 'sw'
                        ? '-bottom-2 -left-2 cursor-nesw-resize'
                        : '-bottom-2 -right-2 cursor-nwse-resize'
                    }`}
                    title="Drag to adjust crop"
                  />
                ))}
              </div>
            </div>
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

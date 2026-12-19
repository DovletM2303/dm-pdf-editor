import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FolderUp, RotateCcw, RotateCw } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import {
  PageThumbnailGrid,
  ThumbnailPageItem,
} from '../../components/pdf/PageThumbnailGrid';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startRotateJob } from '../../lib/editClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const RotatePdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [thumbs, setThumbs] = useState<ThumbnailPageItem[]>([]);
  const [scope, setScope] = useState<
    'all' | 'odd' | 'even' | 'portrait' | 'landscape' | 'custom'
  >('all');
  const [customRange, setCustomRange] = useState('');

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc(null);
      setMeta(null);
      setThumbs([]);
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
        setThumbs(
          Array.from({ length: doc.numPages }, (_, idx) => ({
            id: `rot-${idx + 1}`,
            pageNumber: idx + 1,
            rotation: 0,
          }))
        );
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

  const applyPreviewRotation = (delta: number) => {
    setThumbs((prev) =>
      prev.map((t, idx) => {
        const pageInfo = meta?.pages[idx];
        const w = pageInfo?.width_pt ?? 595;
        const h = pageInfo?.height_pt ?? 842;
        const matches =
          scope === 'all' ||
          (scope === 'odd' && t.pageNumber % 2 === 1) ||
          (scope === 'even' && t.pageNumber % 2 === 0) ||
          (scope === 'portrait' && h >= w) ||
          (scope === 'landscape' && w > h);
        if (!matches && scope !== 'custom') return t;
        return { ...t, rotation: ((t.rotation ?? 0) + delta + 360) % 360 };
      })
    );
  };

  const handleSave = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Rotated PDF',
      defaultPath: `${baseName}_rotated.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    const perPage: Record<string, number> = {};
    thumbs.forEach((t) => {
      if ((t.rotation ?? 0) % 360 !== 0) {
        perPage[String(t.pageNumber)] = (t.rotation ?? 0) % 360;
      }
    });

    await runJob(() =>
      startRotateJob({
        file_path: filePath,
        output_path: outPath,
        angle_delta: scope === 'custom' ? 90 : 0,
        scope,
        page_range: customRange || 'all',
        per_page_deltas:
          scope !== 'custom' && Object.keys(perPage).length > 0
            ? perPage
            : undefined,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          rotated_pages: number;
          total_pages: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Rotate PDF"
      subtitle="Rotate all, odd, even, portrait/landscape, or individual pages cleanly."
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
                Target Scope
              </h3>
              <select
                value={scope}
                onChange={(e) =>
                  setScope(
                    e.target.value as
                      | 'all'
                      | 'odd'
                      | 'even'
                      | 'portrait'
                      | 'landscape'
                      | 'custom'
                  )
                }
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="all">All Pages</option>
                <option value="odd">Odd Pages Only</option>
                <option value="even">Even Pages Only</option>
                <option value="portrait">Portrait Pages Only</option>
                <option value="landscape">Landscape Pages Only</option>
                <option value="custom">Custom Page Range</option>
              </select>

              {scope === 'custom' && (
                <input
                  type="text"
                  value={customRange}
                  onChange={(e) => setCustomRange(e.target.value)}
                  placeholder="e.g. 1, 3-5"
                  className="mt-2 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => applyPreviewRotation(-90)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Left 90°
              </button>
              <button
                type="button"
                onClick={() => applyPreviewRotation(90)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
              >
                <RotateCw className="h-3.5 w-3.5" />
                Right 90°
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                setThumbs((prev) => prev.map((t) => ({ ...t, rotation: 0 })))
              }
              className="w-full rounded-xl border border-slate-200 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              Reset All Rotations
            </button>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleSave}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <RotateCw className="h-4 w-4" />
              Save Rotated PDF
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
                title="PDF Rotation Saved"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Rotated Pages', value: String(result.rotated_pages) },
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
            title="Drop a PDF to rotate pages"
            subtitle="Click any thumbnail to rotate it +90° individually, or rotate by scope on the right."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <div className="space-y-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Click any page thumbnail to rotate it +90° clockwise individually.
          </div>
          <PageThumbnailGrid
            pdfDoc={pdfDoc}
            items={thumbs}
            onItemClick={(_e, item) =>
              setThumbs((prev) =>
                prev.map((t) =>
                  t.id === item.id
                    ? { ...t, rotation: ((t.rotation ?? 0) + 90) % 360 }
                    : t
                )
              )
            }
          />
        </div>
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          Loading PDF pages...
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

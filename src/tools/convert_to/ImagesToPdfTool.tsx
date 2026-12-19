import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowDown,
  ArrowUp,
  FileImage,
  FolderPlus,
  Image as ImageIcon,
  Trash2,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startImagesToPdfJob } from '../../lib/convertToClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';

const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'svg'];

export const ImagesToPdfTool: React.FC = () => {
  const [files, setFiles] = useState<string[]>([]);
  const [pageSize, setPageSize] = useState<'A4' | 'Letter' | 'Legal' | 'FIT'>('A4');
  const [orientation, setOrientation] = useState<'auto' | 'portrait' | 'landscape'>(
    'auto'
  );
  const [marginMm, setMarginMm] = useState(10);
  const [imageFit, setImageFit] = useState<'contain' | 'cover'>('contain');
  const [autoOrientExif, setAutoOrientExif] = useState(true);

  const [previewDoc, setPreviewDoc] = useState<PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    return () => {
      previewDoc?.destroy();
    };
  }, [previewDoc]);

  const addFiles = (incoming: string[]) => {
    setFiles((prev) => {
      const seen = new Set(prev);
      const merged = [...prev];
      for (const p of incoming) {
        if (!seen.has(p)) {
          seen.add(p);
          merged.push(p);
        }
      }
      return merged;
    });
    resetJob();
    setPreviewDoc((old) => {
      old?.destroy();
      return null;
    });
  };

  const handleBrowseMore = async () => {
    if (!window.dmPdfApi) return;
    const picked = await window.dmPdfApi.openFiles({
      title: 'Add Images',
      multiple: true,
      filters: [
        {
          name: 'Supported Images (JPG, PNG, WebP, HEIC, SVG)',
          extensions: IMAGE_EXTS,
        },
      ],
    });
    if (picked.length > 0) {
      addFiles(picked);
    }
  };

  const moveItem = (idx: number, delta: number) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= files.length) return;
    setFiles((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const removeItem = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
    resetJob();
  };

  const handleConvert = async () => {
    if (files.length === 0 || !window.dmPdfApi) return;
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Images PDF',
      defaultPath: 'images_bundle.pdf',
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    const done = await runJob(() =>
      startImagesToPdfJob({
        file_paths: files,
        output_path: outPath,
        page_size: pageSize,
        orientation,
        margin_mm: marginMm,
        image_fit: imageFit,
        auto_orient_exif: autoOrientExif,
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
        setError(err instanceof Error ? err.message : 'Converted PDF preview failed.');
      }
    }
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          page_count: number;
          images_converted: number;
          vector_svg_count: number;
          output_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Images to PDF"
      subtitle="Convert JPG, PNG, WebP, HEIC photos and vector SVG graphics into paginated PDFs."
      badgeText="Convert to PDF"
      headerActions={
        files.length > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleBrowseMore}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Add Images
            </button>
            <button
              type="button"
              onClick={() => {
                setFiles([]);
                resetJob();
                setPreviewDoc((old) => {
                  old?.destroy();
                  return null;
                });
              }}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              Clear All
            </button>
          </div>
        )
      }
      sidebar={
        files.length > 0 && (
          <div className="space-y-4">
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
                  <option value="FIT">Fit to Image</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Orientation
                </label>
                <select
                  value={orientation}
                  onChange={(e) =>
                    setOrientation(e.target.value as typeof orientation)
                  }
                  disabled={pageSize === 'FIT'}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="auto">Auto</option>
                  <option value="portrait">Portrait</option>
                  <option value="landscape">Landscape</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Margin ({marginMm} mm)
                </label>
                <input
                  type="range"
                  min={0}
                  max={30}
                  step={2}
                  value={marginMm}
                  onChange={(e) => setMarginMm(Number(e.target.value))}
                  className="mt-2 w-full accent-indigo-600"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Image Fit
                </label>
                <select
                  value={imageFit}
                  onChange={(e) => setImageFit(e.target.value as typeof imageFit)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="contain">Contain (No Crop)</option>
                  <option value="cover">Cover (Fill Box)</option>
                </select>
              </div>
            </div>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Auto-rotate via EXIF tag
              </span>
              <input
                type="checkbox"
                checked={autoOrientExif}
                onChange={(e) => setAutoOrientExif(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <button
              type="button"
              disabled={isRunning || files.length === 0}
              onClick={handleConvert}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <FileImage className="h-4 w-4" />
              {isRunning ? 'Converting Images...' : `Create PDF (${files.length})`}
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
                title="Images Converted to PDF"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Pages', value: String(result.page_count) },
                  { label: 'Vector SVGs', value: String(result.vector_svg_count) },
                  { label: 'Output Size', value: formatBytes(result.output_bytes) },
                ]}
              />
            )}
          </div>
        )
      }
    >
      {files.length === 0 ? (
        <div className="mx-auto mt-10 max-w-2xl">
          <FileDropzone
            title="Drop JPG, PNG, WebP, HEIC, or SVG files here"
            subtitle="Reorder images cleanly before combining into one PDF. SVGs stay vector-sharp."
            multiple
            acceptExtensions={IMAGE_EXTS}
            onFilesSelected={addFiles}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Image Queue ({files.length})
              </h2>
              <span className="text-xs text-slate-500">
                Drag-free fast reorder • 1 image per page
              </span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {files.map((p, idx) => {
                const name = p.split(/[\\/]/).pop() ?? p;
                const ext = (name.split('.').pop() ?? '').toUpperCase();
                return (
                  <div
                    key={p}
                    className="flex items-center justify-between gap-3 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-400">
                        <ImageIcon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-400">
                            #{idx + 1}
                          </span>
                          <span className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">
                            {name}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {ext === 'SVG' ? 'SVG Vector' : ext}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-slate-400">{p}</div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveItem(idx, -1)}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 disabled:opacity-30 dark:border-slate-700"
                        title="Move up"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === files.length - 1}
                        onClick={() => moveItem(idx, 1)}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 disabled:opacity-30 dark:border-slate-700"
                        title="Move down"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeItem(idx)}
                        className="rounded-lg border border-rose-200 p-1.5 text-rose-500 hover:bg-rose-50 dark:border-rose-900/50 dark:hover:bg-rose-950/30"
                        title="Remove"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {previewDoc && (
            <div className="h-[520px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
              <PdfCanvasViewport
                pdfDoc={previewDoc}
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

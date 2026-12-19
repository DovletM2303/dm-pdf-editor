import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FolderOpen, FolderUp, ImageDown } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  fetchMediaObjectUrl,
  startPdfToImagesJob,
} from '../../lib/convertFromClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

interface ThumbEntry {
  path: string;
  url: string;
}

const BasePdfToImagesTool: React.FC<{ format: 'jpg' | 'png' }> = ({ format }) => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [mode, setMode] = useState<'pages' | 'extract_images'>('pages');
  const [pageRange, setPageRange] = useState('all');
  const [dpi, setDpi] = useState<number>(150);
  const [jpegQuality, setJpegQuality] = useState<number>(90);
  const [transparentBg, setTransparentBg] = useState<boolean>(false);
  const [makeZip, setMakeZip] = useState<boolean>(false);

  const [gallery, setGallery] = useState<ThumbEntry[]>([]);
  const galleryUrlsRef = useRef<string[]>([]);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  const clearGallery = () => {
    for (const u of galleryUrlsRef.current) {
      URL.revokeObjectURL(u);
    }
    galleryUrlsRef.current = [];
    setGallery([]);
  };

  useEffect(() => {
    return () => {
      clearGallery();
    };
  }, []);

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

  const handleExport = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const outDir = await window.dmPdfApi.pickDirectory(
      `Choose Output Folder for ${format.toUpperCase()} Files`
    );
    if (!outDir) return;

    clearGallery();
    const done = await runJob(() =>
      startPdfToImagesJob({
        file_path: filePath,
        output_dir: outDir,
        image_format: format,
        mode,
        page_range: pageRange.trim() || 'all',
        dpi,
        jpeg_quality: jpegQuality,
        transparent_background: format === 'png' ? transparentBg : false,
        make_zip: makeZip,
      })
    );

    const outPaths = (done?.result?.output_paths as string[] | undefined) ?? [];
    if (done?.status === 'completed' && outPaths.length > 0) {
      const subset = outPaths.slice(0, 24);
      const loaded: ThumbEntry[] = [];
      for (const p of subset) {
        try {
          const url = await fetchMediaObjectUrl(p);
          galleryUrlsRef.current.push(url);
          loaded.push({ path: p, url });
        } catch {
          // Skip thumbnail if streaming a single image fails
        }
      }
      setGallery(loaded);
    }
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_dir: string;
          output_paths: string[];
          zip_path: string | null;
          image_count: number;
          format: string;
          mode: string;
          total_bytes: number;
        })
      : null;

  const upperFmt = format.toUpperCase();

  return (
    <ToolWorkspaceLayout
      title={`PDF to ${upperFmt}`}
      subtitle={
        format === 'jpg'
          ? 'Export PDF pages or embedded images to high-quality JPEG files.'
          : 'Lossless PNG export with selectable DPI and optional transparent background.'
      }
      badgeText="Convert from PDF"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              resetJob();
              clearGallery();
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
                Export Mode
              </label>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setMode('pages')}
                  className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                    mode === 'pages'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                      : 'border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-300'
                  }`}
                >
                  Render Pages
                </button>
                <button
                  type="button"
                  onClick={() => setMode('extract_images')}
                  className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                    mode === 'extract_images'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                      : 'border-slate-200 text-slate-600 dark:border-slate-800 dark:text-slate-300'
                  }`}
                >
                  Extract Images
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Page Range
                </label>
                <input
                  type="text"
                  value={pageRange}
                  onChange={(e) => setPageRange(e.target.value)}
                  placeholder="all or 1,3-5"
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Resolution (DPI)
                </label>
                <select
                  value={dpi}
                  onChange={(e) => setDpi(Number(e.target.value))}
                  disabled={mode === 'extract_images'}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value={72}>72 DPI (Screen)</option>
                  <option value={150}>150 DPI (Balanced)</option>
                  <option value={200}>200 DPI (Crisp)</option>
                  <option value={300}>300 DPI (Print)</option>
                  <option value={600}>600 DPI (Ultra)</option>
                </select>
              </div>
            </div>

            {format === 'jpg' && (
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  JPEG Quality ({jpegQuality}%)
                </label>
                <input
                  type="range"
                  min={30}
                  max={100}
                  step={5}
                  value={jpegQuality}
                  onChange={(e) => setJpegQuality(Number(e.target.value))}
                  className="mt-1.5 w-full accent-indigo-600"
                />
              </div>
            )}

            {format === 'png' && mode === 'pages' && (
              <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Transparent background
                </span>
                <input
                  type="checkbox"
                  checked={transparentBg}
                  onChange={(e) => setTransparentBg(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
              </label>
            )}

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Bundle into ZIP archive
              </span>
              <input
                type="checkbox"
                checked={makeZip}
                onChange={(e) => setMakeZip(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleExport}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <ImageDown className="h-4 w-4" />
              {isRunning ? `Exporting ${upperFmt}...` : `Export ${upperFmt}`}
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
                title={`Exported ${result.image_count} ${upperFmt} File(s)`}
                outputPath={result.zip_path ?? result.output_paths[0]}
                metrics={[
                  { label: 'Images', value: String(result.image_count) },
                  { label: 'Total Size', value: formatBytes(result.total_bytes) },
                ]}
              >
                {window.dmPdfApi && (
                  <button
                    type="button"
                    onClick={() => window.dmPdfApi?.openPath(result.output_dir)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Open Output Folder
                  </button>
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
            title={`Drop PDF file to export as ${upperFmt}`}
            subtitle="Render crisp page images or extract embedded figures locally."
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              resetJob();
              clearGallery();
            }}
          />
        </div>
      ) : (
        <div className="space-y-4">
          {pdfDoc && (
            <div className="h-[520px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
              <PdfCanvasViewport
                pdfDoc={pdfDoc}
                currentPage={currentPage}
                onPageChange={setCurrentPage}
              />
            </div>
          )}

          {gallery.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
                Exported Preview ({gallery.length} shown)
              </h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {gallery.map((item) => {
                  const name = item.path.split(/[\\/]/).pop() ?? item.path;
                  return (
                    <div
                      key={item.path}
                      className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950"
                    >
                      <img
                        src={item.url}
                        alt={name}
                        className="h-32 w-full rounded object-contain"
                      />
                      <div className="mt-1.5 truncate text-center text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        {name}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

export const PdfToJpgTool: React.FC = () => <BasePdfToImagesTool format="jpg" />;
export const PdfToPngTool: React.FC = () => <BasePdfToImagesTool format="png" />;

import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FolderUp, Minimize2 } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { inspectPdf } from '../../lib/engineClient';
import { CompressionPreset, startCompressJob } from '../../lib/optimizeClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

const PRESETS: { id: CompressionPreset; label: string; desc: string }[] = [
  {
    id: 'lossless',
    label: 'Lossless',
    desc: 'Re-pack streams & deduplicate fonts with zero image quality loss.',
  },
  {
    id: 'standard',
    label: 'Standard (150 DPI)',
    desc: 'Balanced sharpness and strong size reduction for sharing & study.',
  },
  {
    id: 'extreme',
    label: 'Extreme (96 DPI)',
    desc: 'Maximum compression for email & portal upload limits.',
  },
  {
    id: 'custom',
    label: 'Custom',
    desc: 'Set exact image DPI ceiling and JPEG quality manually.',
  },
];

export const CompressPdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [preset, setPreset] = useState<CompressionPreset>('standard');
  const [targetDpi, setTargetDpi] = useState(150);
  const [jpegQuality, setJpegQuality] = useState(75);
  const [grayscaleImages, setGrayscaleImages] = useState(false);
  const [stripMetadata, setStripMetadata] = useState(false);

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

  const handleCompress = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Compressed PDF',
      defaultPath: `${baseName}_compressed.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startCompressJob({
        file_path: filePath,
        output_path: outPath,
        preset,
        target_dpi: preset === 'custom' ? targetDpi : undefined,
        jpeg_quality: preset === 'custom' ? jpegQuality : undefined,
        grayscale_images: grayscaleImages,
        strip_metadata: stripMetadata,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          original_bytes: number;
          compressed_bytes: number;
          saved_bytes: number;
          savings_pct: number;
          images_recompressed: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Compress PDF"
      subtitle="Optimize streams, deduplicate objects, and downsample oversized images cleanly."
      badgeText="Optimize PDF"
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
                <div className="mt-1.5 flex justify-between text-slate-500">
                  <span>Current Size</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {formatBytes(meta.file_size_bytes)}
                  </span>
                </div>
                <div className="mt-1 flex justify-between text-slate-500">
                  <span>Embedded Images</span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {meta.total_images}
                  </span>
                </div>
              </div>
            )}

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Compression Preset
              </h3>
              <div className="mt-2 space-y-2">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPreset(p.id)}
                    className={`w-full rounded-xl border p-2.5 text-left transition ${
                      preset === p.id
                        ? 'border-indigo-600 bg-indigo-50/80 dark:bg-indigo-950/50'
                        : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {p.label}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {p.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {preset === 'custom' && (
              <div className="space-y-3 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
                <div>
                  <div className="flex justify-between">
                    <span>Max Image DPI</span>
                    <span className="font-mono font-semibold">{targetDpi}</span>
                  </div>
                  <input
                    type="range"
                    min={60}
                    max={300}
                    step={10}
                    value={targetDpi}
                    onChange={(e) => setTargetDpi(Number(e.target.value))}
                    className="mt-1 w-full accent-indigo-600"
                  />
                </div>
                <div>
                  <div className="flex justify-between">
                    <span>JPEG Quality</span>
                    <span className="font-mono font-semibold">{jpegQuality}%</span>
                  </div>
                  <input
                    type="range"
                    min={30}
                    max={95}
                    step={5}
                    value={jpegQuality}
                    onChange={(e) => setJpegQuality(Number(e.target.value))}
                    className="mt-1 w-full accent-indigo-600"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2 text-xs">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={grayscaleImages}
                  onChange={(e) => setGrayscaleImages(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                />
                <span>Convert images to grayscale</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={stripMetadata}
                  onChange={(e) => setStripMetadata(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                />
                <span>Strip document metadata & XMP</span>
              </label>
            </div>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleCompress}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Minimize2 className="h-4 w-4" />
              Compress & Save PDF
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
                title={`Reduced by ${result.savings_pct}%`}
                subtitle={`Saved ${formatBytes(result.saved_bytes)}`}
                outputPath={result.output_path}
                metrics={[
                  { label: 'Original', value: formatBytes(result.original_bytes) },
                  { label: 'Compressed', value: formatBytes(result.compressed_bytes) },
                  { label: 'Images Optimized', value: String(result.images_recompressed) },
                  { label: 'Savings', value: `${result.savings_pct}%` },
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
            title="Drop a PDF to compress"
            subtitle="Choose Lossless, Standard, Extreme, or Custom DPI/JPEG quality settings."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <PdfCanvasViewport
          pdfDoc={pdfDoc}
          currentPage={currentPage}
          onPageChange={setCurrentPage}
        />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          Loading PDF preview...
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

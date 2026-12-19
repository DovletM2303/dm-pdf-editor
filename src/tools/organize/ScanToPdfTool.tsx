import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  FileCheck2,
  ImagePlus,
  RotateCw,
  ScanLine,
  Trash2,
  X,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  ScanEnhancementMode,
  WiaScannerInfo,
  acquireWiaScan,
  fetchScanPreview,
  listWiaScanners,
  saveScanCapture,
  startScanToPdfJob,
} from '../../lib/organizeClient';
import { formatBytes } from '../../lib/pdfLoader';

interface ScanQueueItem {
  id: string;
  imagePath: string;
  fileName: string;
  rotation: number;
}

export const ScanToPdfTool: React.FC = () => {
  const [items, setItems] = useState<ScanQueueItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const [enhancementMode, setEnhancementMode] =
    useState<ScanEnhancementMode>('magic_clean');
  const [autoDeskew, setAutoDeskew] = useState(true);
  const [autoTrimBorders, setAutoTrimBorders] = useState(true);
  const [pageSize, setPageSize] = useState<'A4' | 'Letter' | 'Fit'>('A4');

  const [scanners, setScanners] = useState<WiaScannerInfo[]>([]);
  const [scannerMsg, setScannerMsg] = useState('Checking WIA scanners...');
  const [scanningWia, setScanningWia] = useState(false);

  const [previewData, setPreviewData] = useState<{
    original_data_url: string;
    enhanced_data_url: string;
    detected_skew_deg: number;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [webcamOpen, setWebcamOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    listWiaScanners()
      .then((res) => {
        setScanners(res.scanners);
        setScannerMsg(res.message);
      })
      .catch(() => setScannerMsg('WIA scanner lookup unavailable.'));
  }, []);

  const activeItem = items[activeIndex] ?? null;

  useEffect(() => {
    if (!activeItem) {
      setPreviewData(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    fetchScanPreview({
      image_path: activeItem.imagePath,
      auto_deskew: autoDeskew,
      enhancement_mode: enhancementMode,
      auto_trim_borders: autoTrimBorders,
      rotation: activeItem.rotation,
    })
      .then((res) => {
        if (!cancelled) {
          setPreviewData(res);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Preview failed.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPreviewLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeItem, autoDeskew, enhancementMode, autoTrimBorders, setError]);

  const appendImages = (paths: string[]) => {
    if (paths.length === 0) return;
    resetJob();
    setError(null);
    const next: ScanQueueItem[] = paths.map((p) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      imagePath: p,
      fileName: p.split(/[/\\]/).pop() ?? 'scan.png',
      rotation: 0,
    }));
    setItems((prev) => {
      const merged = [...prev, ...next];
      if (prev.length === 0) setActiveIndex(0);
      return merged;
    });
  };

  const handleBrowsePhotos = async () => {
    if (!window.dmPdfApi) return;
    const paths = await window.dmPdfApi.openFiles({
      title: 'Import Scanned Images or Page Photos',
      multiple: true,
      filters: [
        {
          name: 'Images',
          extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff'],
        },
      ],
    });
    appendImages(paths);
  };

  const handleWiaAcquire = async () => {
    setScanningWia(true);
    setError(null);
    try {
      const res = await acquireWiaScan(scanners[0]?.device_id);
      if (res.acquired && res.file_path) {
        appendImages([res.file_path]);
      } else if (res.message) {
        setError(res.message);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'WIA scan failed.');
    } finally {
      setScanningWia(false);
    }
  };

  const openWebcam = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 } },
      });
      streamRef.current = stream;
      setWebcamOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 60);
    } catch {
      setError('Could not access webcam. Check Windows camera permissions.');
    }
  };

  const closeWebcam = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setWebcamOpen(false);
  };

  const captureWebcamFrame = async () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    try {
      const saved = await saveScanCapture(dataUrl);
      appendImages([saved.file_path]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save webcam capture.');
    }
  };

  const handleCreatePdf = async () => {
    if (items.length === 0 || !window.dmPdfApi) return;
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Scanned PDF',
      defaultPath: 'scanned_document.pdf',
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startScanToPdfJob({
        items: items.map((i) => ({
          image_path: i.imagePath,
          rotation: i.rotation,
        })),
        output_path: outPath,
        page_size: pageSize,
        margin_pt: 18,
        default_auto_deskew: autoDeskew,
        default_enhancement_mode: enhancementMode,
        default_auto_trim: autoTrimBorders,
        jpeg_quality: 88,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          page_count: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Scan to PDF"
      subtitle="Acquire from a Windows scanner, webcam, or photos with auto-deskew and background whitening."
      badgeText="Organize PDF"
      headerActions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={scanningWia}
            onClick={handleWiaAcquire}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title={scannerMsg}
          >
            <ScanLine className="h-3.5 w-3.5 text-indigo-600" />
            {scanningWia ? 'Scanning...' : `WIA Scanner (${scanners.length})`}
          </button>
          <button
            type="button"
            onClick={openWebcam}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Camera className="h-3.5 w-3.5" />
            Webcam
          </button>
          <button
            type="button"
            onClick={handleBrowsePhotos}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            Import Photos
          </button>
        </div>
      }
      sidebar={
        <div className="space-y-4">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Scan Enhancement
            </h3>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {(
                [
                  ['magic_clean', 'Magic Clean'],
                  ['bw_high_contrast', 'Crisp B&W'],
                  ['grayscale', 'Grayscale'],
                  ['original', 'Original'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setEnhancementMode(id)}
                  className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                    enhancementMode === id
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 text-xs">
            <label className="flex cursor-pointer items-center gap-2.5">
              <input
                type="checkbox"
                checked={autoDeskew}
                onChange={(e) => setAutoDeskew(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>Auto-deskew crooked pages</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2.5">
              <input
                type="checkbox"
                checked={autoTrimBorders}
                onChange={(e) => setAutoTrimBorders(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>Auto-trim dark desk borders</span>
            </label>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Output Page Size
            </label>
            <select
              value={pageSize}
              onChange={(e) =>
                setPageSize(e.target.value as 'A4' | 'Letter' | 'Fit')
              }
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="A4">A4 (Auto Portrait/Landscape)</option>
              <option value="Letter">US Letter</option>
              <option value="Fit">Fit to Image Dimensions</option>
            </select>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
            <div>WIA Status: {scannerMsg}</div>
            <div className="mt-1 font-semibold text-slate-800 dark:text-slate-200">
              Queued Scans: {items.length}
            </div>
          </div>

          <button
            type="button"
            disabled={items.length === 0 || isRunning}
            onClick={handleCreatePdf}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
          >
            <FileCheck2 className="h-4 w-4" />
            Create Scanned PDF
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
              title="Scanned PDF Created"
              outputPath={result.output_path}
              metrics={[
                { label: 'Pages', value: String(result.page_count) },
                { label: 'Size', value: formatBytes(result.size_bytes) },
              ]}
            />
          )}
        </div>
      }
    >
      {items.length === 0 ? (
        <div className="mx-auto mt-8 max-w-xl space-y-4">
          <FileDropzone
            title="Drop page photos or scanned images"
            subtitle="Supports JPG, PNG, WebP, BMP, TIFF — or use WIA Scanner / Webcam above."
            multiple
            acceptExtensions={['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tif', 'tiff']}
            onFilesSelected={appendImages}
          />
        </div>
      ) : (
        <div className="space-y-4">
          {/* Page Strip */}
          <div className="flex items-center gap-2 overflow-x-auto rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-900">
            {items.map((item, idx) => (
              <div
                key={item.id}
                onClick={() => setActiveIndex(idx)}
                className={`flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition ${
                  idx === activeIndex
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                <span className="font-bold">#{idx + 1}</span>
                <span className="max-w-[120px] truncate">{item.fileName}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setItems((prev) =>
                      prev.map((x) =>
                        x.id === item.id
                          ? { ...x, rotation: (x.rotation + 90) % 360 }
                          : x
                      )
                    );
                  }}
                  className="rounded p-0.5 hover:bg-white/80"
                  title="Rotate 90°"
                >
                  <RotateCw className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setItems((prev) => prev.filter((x) => x.id !== item.id));
                    setActiveIndex((prevIdx) => Math.max(0, prevIdx - 1));
                  }}
                  className="rounded p-0.5 text-rose-500 hover:bg-rose-50"
                  title="Remove"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>

          {/* Live Before / After Comparison */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Live Enhancement Preview — {activeItem?.fileName}
              </span>
              {previewData && (
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                  Deskew Correction: {previewData.detected_skew_deg}°
                </span>
              )}
            </div>

            {previewLoading || !previewData ? (
              <div className="flex h-72 items-center justify-center text-xs text-slate-500">
                Rendering enhancement preview...
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Original
                  </div>
                  <div className="flex h-80 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-950">
                    <img
                      src={previewData.original_data_url}
                      alt="Original scan"
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    Enhanced ({enhancementMode})
                  </div>
                  <div className="flex h-80 items-center justify-center overflow-hidden rounded-xl border border-indigo-200 bg-slate-100 dark:border-indigo-900/60 dark:bg-slate-950">
                    <img
                      src={previewData.enhanced_data_url}
                      alt="Enhanced scan"
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Webcam Capture Modal */}
      {webcamOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-700 bg-white shadow-2xl dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3 dark:border-slate-800">
              <h3 className="text-sm font-bold">Capture Document via Webcam</h3>
              <button
                type="button"
                onClick={closeWebcam}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="bg-black p-2">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                className="mx-auto max-h-[60vh] w-full object-contain"
              />
            </div>
            <div className="flex items-center justify-between px-5 py-3">
              <span className="text-xs text-slate-500">
                Captured pages added: {items.length}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={closeWebcam}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold dark:border-slate-700"
                >
                  Done
                </button>
                <button
                  type="button"
                  onClick={captureWebcamFrame}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Capture Page
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

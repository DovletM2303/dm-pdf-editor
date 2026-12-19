import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FolderUp, Image as ImageIcon, Stamp } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startAddWatermarkJob } from '../../lib/editClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const AddWatermarkTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [watermarkType, setWatermarkType] = useState<'text' | 'image'>('text');
  const [text, setText] = useState('CONFIDENTIAL');
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [fontSize, setFontSize] = useState(48);
  const [colorHex, setColorHex] = useState('#DC2626');
  const [opacity, setOpacity] = useState(0.25);
  const [rotation, setRotation] = useState(45);
  const [position, setPosition] = useState('center');
  const [scale, setScale] = useState(0.35);
  const [layer, setLayer] = useState<'over' | 'under'>('over');
  const [addAsOcg, setAddAsOcg] = useState(true);
  const [pageRange, setPageRange] = useState('all');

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

  const handlePickImage = async () => {
    if (!window.dmPdfApi) return;
    const paths = await window.dmPdfApi.openFiles({
      title: 'Choose Watermark Image',
      multiple: false,
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (paths.length > 0) setImagePath(paths[0]);
  };

  const handleApply = async () => {
    if (!filePath || !window.dmPdfApi) return;
    if (watermarkType === 'image' && !imagePath) {
      setError('Select a watermark image file first.');
      return;
    }
    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Watermarked PDF',
      defaultPath: `${baseName}_watermarked.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startAddWatermarkJob({
        file_path: filePath,
        output_path: outPath,
        watermark_type: watermarkType,
        text,
        image_path: imagePath ?? undefined,
        font_size: fontSize,
        color_hex: colorHex,
        opacity,
        rotation,
        position,
        scale,
        layer,
        add_as_ocg: addAsOcg,
        page_range: pageRange || 'all',
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          watermarked_pages: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Add Watermark"
      subtitle="Stamp vector text or transparent image watermarks with angle, opacity, tiling, and OCG layers."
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
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setWatermarkType('text')}
                className={`rounded-xl border py-2 text-xs font-semibold ${
                  watermarkType === 'text'
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700'
                }`}
              >
                Text Watermark
              </button>
              <button
                type="button"
                onClick={() => setWatermarkType('image')}
                className={`rounded-xl border py-2 text-xs font-semibold ${
                  watermarkType === 'image'
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 text-slate-600 dark:border-slate-700'
                }`}
              >
                Image Stamp
              </button>
            </div>

            {watermarkType === 'text' ? (
              <div className="space-y-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Watermark Text
                  </label>
                  <input
                    type="text"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="text-slate-500">Font Size</label>
                    <input
                      type="number"
                      min={12}
                      max={120}
                      value={fontSize}
                      onChange={(e) => setFontSize(Number(e.target.value) || 48)}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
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
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handlePickImage}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 py-3 text-xs font-medium text-slate-700 hover:border-indigo-400 dark:border-slate-700 dark:text-slate-300"
                >
                  <ImageIcon className="h-4 w-4 text-indigo-600" />
                  {imagePath ? imagePath.split(/[/\\]/).pop() : 'Choose PNG / JPG Logo...'}
                </button>
                <div className="text-xs">
                  <div className="flex justify-between">
                    <span>Scale</span>
                    <span className="font-mono">{Math.round(scale * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={0.85}
                    step={0.05}
                    value={scale}
                    onChange={(e) => setScale(Number(e.target.value))}
                    className="mt-1 w-full accent-indigo-600"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2 text-xs">
              <div>
                <div className="flex justify-between">
                  <span>Opacity</span>
                  <span className="font-mono">{Math.round(opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={0.95}
                  step={0.05}
                  value={opacity}
                  onChange={(e) => setOpacity(Number(e.target.value))}
                  className="mt-1 w-full accent-indigo-600"
                />
              </div>

              <div>
                <div className="flex justify-between">
                  <span>Rotation Angle</span>
                  <span className="font-mono">{rotation}°</span>
                </div>
                <input
                  type="range"
                  min={-90}
                  max={90}
                  step={5}
                  value={rotation}
                  onChange={(e) => setRotation(Number(e.target.value))}
                  className="mt-1 w-full accent-indigo-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="text-slate-500">Placement</label>
                <select
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="center">Center</option>
                  <option value="tiled">Tiled Pattern (3×4)</option>
                  <option value="top-left">Top Left</option>
                  <option value="top-right">Top Right</option>
                  <option value="bottom-left">Bottom Left</option>
                  <option value="bottom-right">Bottom Right</option>
                </select>
              </div>
              <div>
                <label className="text-slate-500">Layer Order</label>
                <select
                  value={layer}
                  onChange={(e) => setLayer(e.target.value as 'over' | 'under')}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="over">Over Content</option>
                  <option value="under">Behind Content</option>
                </select>
              </div>
            </div>

            <div className="text-xs">
              <label className="text-slate-500">Pages</label>
              <input
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder="all or 1-5"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={addAsOcg}
                onChange={(e) => setAddAsOcg(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>Wrap inside an optional OCG watermark layer</span>
            </label>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleApply}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Stamp className="h-4 w-4" />
              Apply Watermark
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
                title="Watermark Applied"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Pages', value: String(result.watermarked_pages) },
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
            title="Drop a PDF to add a watermark"
            subtitle="Configure text or image watermarks with live preview and non-destructive OCG layer option."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <PdfCanvasViewport
          pdfDoc={pdfDoc}
          currentPage={currentPage}
          onPageChange={setCurrentPage}
          overlay={
            watermarkType === 'text' ? (
              <div className="pointer-events-none flex h-full w-full items-center justify-center overflow-hidden">
                <span
                  className="select-none font-bold tracking-wider whitespace-nowrap"
                  style={{
                    color: colorHex,
                    opacity,
                    fontSize: `${Math.min(72, fontSize)}px`,
                    transform: `rotate(${-rotation}deg)`,
                  }}
                >
                  {text}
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

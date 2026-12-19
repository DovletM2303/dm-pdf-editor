import React, { useEffect, useRef, useState } from 'react';
import katex from 'katex';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Check,
  Copy,
  Download,
  FolderUp,
  Loader2,
  Sigma,
  Trash2,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { MarkdownKatexPreview } from '../../components/common/MarkdownKatexPreview';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  exportMathSnips,
  getMathOcrStatus,
  MathOcrStatusResponse,
  MathSnipResult,
  recognizeMathSnip,
  startMathOcrDocumentJob,
} from '../../lib/intelligenceClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

interface SnipEntry extends MathSnipResult {
  id: string;
}

export const MathOcrTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const settings = useAppStore((s) => s.settings);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);

  const cloudReady =
    settings.aiMode === 'hybrid' &&
    settings.cloudConsentGranted &&
    settings.cloudApiKey.trim().length > 0;

  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [tab, setTab] = useState<'snip' | 'document'>('snip');
  const [status, setStatus] = useState<MathOcrStatusResponse | null>(null);
  const [engine, setEngine] = useState<'auto' | 'fast_text' | 'onnx'>('auto');
  const [dpi, setDpi] = useState(250);
  const [visionMode, setVisionMode] = useState<'none' | 'ollama' | 'cloud'>('none');

  // Snip state
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [dragStart, setDragStart] = useState<[number, number] | null>(null);
  const [dragCurrent, setDragCurrent] = useState<[number, number] | null>(null);
  const [snipping, setSnipping] = useState(false);
  const [snips, setSnips] = useState<SnipEntry[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  // Full-document state
  const [docPageRange, setDocPageRange] = useState('all');
  const [docFormat, setDocFormat] = useState<'md' | 'tex'>('md');
  const [docPreview, setDocPreview] = useState('');

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    getMathOcrStatus()
      .then(setStatus)
      .catch(() => {
        // Sidecar may still be warming up
      });
  }, []);

  useEffect(() => {
    if (!cloudReady && visionMode === 'cloud') {
      setVisionMode('none');
    }
  }, [cloudReady, visionMode]);

  useEffect(() => {
    if (!filePath) {
      setPdfDoc((prev) => {
        prev?.destroy();
        return null;
      });
      setMeta(null);
      setSnips([]);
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
        setSnips([]);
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

  const toNorm = (e: React.PointerEvent<HTMLDivElement>): [number, number] => {
    const r = overlayRef.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))),
      Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height))),
    ];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || snipping) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toNorm(e);
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    setDragCurrent(toNorm(e));
  };

  const handlePointerUp = async () => {
    if (!dragStart || !dragCurrent || !filePath) {
      setDragStart(null);
      setDragCurrent(null);
      return;
    }
    const x0 = Math.min(dragStart[0], dragCurrent[0]);
    const y0 = Math.min(dragStart[1], dragCurrent[1]);
    const x1 = Math.max(dragStart[0], dragCurrent[0]);
    const y1 = Math.max(dragStart[1], dragCurrent[1]);
    setDragStart(null);
    setDragCurrent(null);

    if (x1 - x0 < 0.015 || y1 - y0 < 0.015) {
      return;
    }

    setSnipping(true);
    setError(null);
    try {
      const res = await recognizeMathSnip({
        file_path: filePath,
        page_number: currentPage,
        rect_norm: [x0, y0, x1, y1],
        dpi,
        engine,
        vision_mode: visionMode,
        allow_cloud: cloudReady,
        cloud_provider: settings.cloudProvider,
        cloud_api_key: settings.cloudApiKey,
        cloud_model: settings.cloudModel,
        ollama_base_url: settings.ollamaBaseUrl,
        ollama_model: settings.ollamaModel,
      });
      setSnips((prev) => [
        { ...res, id: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}` },
        ...prev,
      ]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Equation OCR failed.');
    } finally {
      setSnipping(false);
    }
  };

  const copyLatex = async (id: string, latex: string, mode: 'raw' | 'inline' | 'display') => {
    const formatted =
      mode === 'inline' ? `$${latex}$` : mode === 'display' ? `$$\n${latex}\n$$` : latex;
    await navigator.clipboard.writeText(formatted);
    setCopiedId(`${id}-${mode}`);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleExportSnips = async (fmt: 'tex' | 'md') => {
    if (snips.length === 0 || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'formulas';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: `Export Formulas as .${fmt.toUpperCase()}`,
      defaultPath: `${stem}_formulas.${fmt}`,
      filters: [{ name: fmt.toUpperCase(), extensions: [fmt] }],
    });
    if (!outPath) return;

    try {
      const res = await exportMathSnips({
        snips: snips.map((s, idx) => ({
          page_number: s.page_number,
          latex: s.latex,
          label: `Formula ${idx + 1} (Page ${s.page_number})`,
        })),
        output_path: outPath,
        output_format: fmt,
        document_title: `${meta?.file_name ?? 'PDF'} — Extracted Formulas`,
      });
      setExportStatus(`Saved ${res.snip_count} formula(s) to ${res.output_path}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleExtractDocument = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'stem';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: `Save Full-Page STEM Extraction (.${docFormat})`,
      defaultPath: `${stem}_math.${docFormat}`,
      filters: [{ name: docFormat.toUpperCase(), extensions: [docFormat] }],
    });
    if (!outPath) return;

    const done = await runJob(() =>
      startMathOcrDocumentJob({
        file_path: filePath,
        output_path: outPath,
        page_range: docPageRange.trim() || 'all',
        output_format: docFormat,
        engine,
        dpi,
      })
    );
    const preview = done?.result?.content_preview as string | undefined;
    if (done?.status === 'completed' && typeof preview === 'string') {
      setDocPreview(preview);
    }
  };

  const docResult =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          output_format: string;
          page_count: number;
          equations_detected: number;
          engine_used: string;
          output_bytes: number;
        })
      : null;

  const dragRect =
    dragStart && dragCurrent
      ? {
          left: Math.min(dragStart[0], dragCurrent[0]) * 100,
          top: Math.min(dragStart[1], dragCurrent[1]) * 100,
          width: Math.abs(dragCurrent[0] - dragStart[0]) * 100,
          height: Math.abs(dragCurrent[1] - dragStart[1]) * 100,
        }
      : null;

  const snipOverlay = (
    <div
      ref={overlayRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className="absolute inset-0 cursor-crosshair select-none"
      title="Drag a box around any equation or formula"
    >
      {snips
        .filter((s) => s.page_number === currentPage)
        .map((s) => {
          const [x0, y0, x1, y1] = s.rect_norm;
          return (
            <div
              key={s.id}
              style={{
                left: `${x0 * 100}%`,
                top: `${y0 * 100}%`,
                width: `${(x1 - x0) * 100}%`,
                height: `${(y1 - y0) * 100}%`,
              }}
              className="pointer-events-none absolute rounded border-2 border-indigo-500/70 bg-indigo-500/10"
            />
          );
        })}

      {dragRect && (
        <div
          style={{
            left: `${dragRect.left}%`,
            top: `${dragRect.top}%`,
            width: `${dragRect.width}%`,
            height: `${dragRect.height}%`,
          }}
          className="pointer-events-none absolute rounded border-2 border-dashed border-indigo-600 bg-indigo-500/20"
        />
      )}

      {snipping && (
        <div className="pointer-events-none absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900/90 px-3 py-1.5 text-xs font-semibold text-white shadow">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Recognizing equation...
        </div>
      )}
    </div>
  );

  return (
    <ToolWorkspaceLayout
      title="Math / Equation OCR (PDF to LaTeX)"
      subtitle="Drag-snip any equation or extract full STEM pages to editable LaTeX with live KaTeX preview."
      badgeText="PDF Intelligence"
      headerActions={
        filePath && (
          <div className="flex items-center gap-2">
            <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setTab('snip')}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  tab === 'snip'
                    ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Interactive Snip
              </button>
              <button
                type="button"
                onClick={() => setTab('document')}
                className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                  tab === 'document'
                    ? 'bg-white text-indigo-600 shadow-sm dark:bg-slate-900 dark:text-indigo-400'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Full-Page STEM
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setFilePath(null);
                setSnips([]);
                setDocPreview('');
                resetJob();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FolderUp className="h-3.5 w-3.5" />
              Change PDF
            </button>
          </div>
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
                  <span>
                    {status?.models_downloaded
                      ? 'ONNX Math Cached'
                      : 'Offline Vector + OCR Ready'}
                  </span>
                </div>
              </div>
            )}

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Recognition Engine
              </label>
              <select
                value={engine}
                onChange={(e) => setEngine(e.target.value as typeof engine)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="auto">Auto (ONNX if cached + Vector/OCR)</option>
                <option value="fast_text">Fast Local Vector / OCR</option>
                <option value="onnx" disabled={!status?.models_downloaded}>
                  Strict rapid-latex-ocr ONNX
                </option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Crop / Render DPI
              </label>
              <select
                value={dpi}
                onChange={(e) => setDpi(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value={200}>200 DPI</option>
                <option value={250}>250 DPI (Balanced)</option>
                <option value={300}>300 DPI (High Detail)</option>
              </select>
            </div>

            {tab === 'snip' ? (
              <>
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Optional Vision Refinement
                  </label>
                  <select
                    value={visionMode}
                    onChange={(e) =>
                      setVisionMode(e.target.value as typeof visionMode)
                    }
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="none">None (100% Offline)</option>
                    <option value="ollama">Local Ollama Vision</option>
                    <option value="cloud" disabled={!cloudReady}>
                      Cloud Vision API {cloudReady ? '(Consented)' : '(Locked)'}
                    </option>
                  </select>
                  {!cloudReady && (
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true)}
                      className="mt-1 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Configure Hybrid Cloud Vision in Settings
                    </button>
                  )}
                </div>

                {error && (
                  <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                    {error}
                  </p>
                )}

                <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Export Snips ({snips.length})
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={snips.length === 0}
                      onClick={() => handleExportSnips('tex')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                      .TEX
                    </button>
                    <button
                      type="button"
                      disabled={snips.length === 0}
                      onClick={() => handleExportSnips('md')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Download className="h-3.5 w-3.5" />
                      .MD
                    </button>
                  </div>
                  {exportStatus && (
                    <p className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                      {exportStatus}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Page Range
                    </label>
                    <input
                      type="text"
                      value={docPageRange}
                      onChange={(e) => setDocPageRange(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Output Format
                    </label>
                    <select
                      value={docFormat}
                      onChange={(e) =>
                        setDocFormat(e.target.value as 'md' | 'tex')
                      }
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      <option value="md">Markdown (.md)</option>
                      <option value="tex">LaTeX (.tex)</option>
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isRunning}
                  onClick={handleExtractDocument}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
                >
                  <Sigma className="h-4 w-4" />
                  {isRunning ? 'Extracting STEM...' : 'Extract Full STEM Pages'}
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

                {docResult && (
                  <ResultSummaryCard
                    title="STEM Extraction Complete"
                    outputPath={docResult.output_path}
                    metrics={[
                      { label: 'Equations', value: String(docResult.equations_detected) },
                      { label: 'Pages', value: String(docResult.page_count) },
                      { label: 'Output Size', value: formatBytes(docResult.output_bytes) },
                    ]}
                  />
                )}
              </>
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-2xl">
          <FileDropzone
            title="Drop STEM / Math PDF file here"
            subtitle="Draw boxes over any equation to convert to editable LaTeX + KaTeX offline."
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              resetJob();
            }}
          />
        </div>
      ) : tab === 'snip' ? (
        <div className="grid h-full min-h-[580px] grid-cols-1 gap-4 xl:grid-cols-2">
          {pdfDoc && (
            <div className="h-[600px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
              <PdfCanvasViewport
                pdfDoc={pdfDoc}
                currentPage={currentPage}
                onPageChange={setCurrentPage}
                overlay={snipOverlay}
              />
            </div>
          )}

          <div className="flex h-[600px] flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Recognized Formulas ({snips.length})
              </h2>
              <span className="text-[11px] text-slate-400">
                Drag any region on the PDF page to add
              </span>
            </div>

            {snips.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-slate-800">
                <Sigma className="mb-2 h-8 w-8 text-indigo-400" />
                Drag a crosshair box over any equation on the left canvas to recognize LaTeX and preview KaTeX live.
              </div>
            ) : (
              <div className="flex-1 space-y-3 overflow-y-auto pr-1">
                {snips.map((s) => {
                  const renderedHtml = katex.renderToString(s.latex || '\\text{empty}', {
                    displayMode: true,
                    throwOnError: false,
                    strict: false,
                  });
                  return (
                    <div
                      key={s.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                            Page {s.page_number}
                          </span>
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            {s.engine_used}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSnips((prev) => prev.filter((item) => item.id !== s.id))
                          }
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                          title="Remove formula"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="mb-2 rounded-lg border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
                        <img
                          src={s.crop_data_url}
                          alt="Equation crop"
                          className="mx-auto max-h-20 object-contain"
                        />
                      </div>

                      <div
                        className="mb-2 overflow-x-auto rounded-lg border border-indigo-100 bg-white px-3 py-2 text-center dark:border-indigo-950 dark:bg-slate-900"
                        dangerouslySetInnerHTML={{ __html: renderedHtml }}
                      />

                      <textarea
                        value={s.latex}
                        onChange={(e) => {
                          const nextVal = e.target.value;
                          setSnips((prev) =>
                            prev.map((item) =>
                              item.id === s.id ? { ...item, latex: nextVal } : item
                            )
                          );
                        }}
                        rows={2}
                        className="w-full rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px] text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />

                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {(['raw', 'inline', 'display'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => copyLatex(s.id, s.latex, m)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            {copiedId === `${s.id}-${m}` ? (
                              <Check className="h-3 w-3 text-emerald-600" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            {m === 'raw' ? 'Raw LaTeX' : m === 'inline' ? '$...$' : '$$...$$'}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : docResult ? (
        <div className="grid h-full min-h-[580px] grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="flex h-[600px] flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
              KaTeX Rendered Preview
            </div>
            <div className="flex-1 overflow-y-auto pr-1">
              <MarkdownKatexPreview content={docPreview} />
            </div>
          </div>
          <div className="flex h-[600px] flex-col rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
              Extracted Output ({docFormat.toUpperCase()})
            </div>
            <textarea
              value={docPreview}
              onChange={(e) => setDocPreview(e.target.value)}
              spellCheck={false}
              className="flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
            />
          </div>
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

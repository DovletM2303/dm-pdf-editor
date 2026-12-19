import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowUpRight,
  Circle,
  FolderUp,
  Highlighter,
  ImagePlus,
  MousePointer,
  Pen,
  PencilLine,
  Save,
  Square,
  Type,
  Undo2,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  PageTextBlock,
  fetchPageTextBlocks,
  startApplyEditsJob,
} from '../../lib/editClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

type EditorMode =
  | 'edit_text'
  | 'add_text'
  | 'highlight'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'ink'
  | 'image';

interface CanvasReplacement {
  id: string;
  page_number: number;
  bbox_norm: [number, number, number, number];
  orig_text: string;
  new_text: string;
  font_size: number;
  color_hex: string;
  is_bold: boolean;
}

interface CanvasElement {
  id: string;
  page_number: number;
  kind: 'text' | 'highlight' | 'rect' | 'ellipse' | 'arrow' | 'ink' | 'image';
  rect_norm?: [number, number, number, number];
  points_norm?: [number, number][];
  text?: string;
  image_path?: string;
  font_size?: number;
  is_bold?: boolean;
  color_hex?: string;
  stroke_color?: string;
  fill_color?: string;
  stroke_width?: number;
  opacity?: number;
}

export const EditPdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [mode, setMode] = useState<EditorMode>('edit_text');
  const [textBlocks, setTextBlocks] = useState<PageTextBlock[]>([]);
  const [selectedBlock, setSelectedBlock] = useState<PageTextBlock | null>(null);
  const [blockDraft, setBlockDraft] = useState('');

  const [replacements, setReplacements] = useState<CanvasReplacement[]>([]);
  const [elements, setElements] = useState<CanvasElement[]>([]);

  // Styling Controls
  const [activeColor, setActiveColor] = useState('#4F46E5');
  const [fontSize, setFontSize] = useState(14);
  const [isBold, setIsBold] = useState(false);
  const [strokeWidth, setStrokeWidth] = useState(2.5);
  const [pendingText, setPendingText] = useState('New Annotation');
  const [pendingImagePath, setPendingImagePath] = useState<string | null>(null);

  // Interactive draw draft
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [drawStart, setDrawStart] = useState<[number, number] | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<[number, number] | null>(null);
  const [inkPoints, setInkPoints] = useState<[number, number][]>([]);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc(null);
      setMeta(null);
      setTextBlocks([]);
      setReplacements([]);
      setElements([]);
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
        setReplacements([]);
        setElements([]);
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

  useEffect(() => {
    if (!filePath) return;
    let cancelled = false;
    setSelectedBlock(null);
    fetchPageTextBlocks(filePath, currentPage)
      .then((res) => {
        if (!cancelled) setTextBlocks(res.blocks);
      })
      .catch(() => {
        if (!cancelled) setTextBlocks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, currentPage]);

  const toNorm = (e: React.PointerEvent<HTMLDivElement>): [number, number] => {
    const rect = overlayRef.current!.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return [nx, ny];
  };

  const handleChooseImage = async () => {
    if (!window.dmPdfApi) return;
    const paths = await window.dmPdfApi.openFiles({
      title: 'Choose Image to Insert',
      multiple: false,
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (paths.length > 0) {
      setPendingImagePath(paths[0]);
      setMode('image');
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode === 'edit_text') return;
    const pt = toNorm(e);

    if (mode === 'add_text') {
      if (!pendingText.trim()) return;
      setElements((prev) => [
        ...prev,
        {
          id: `el-${Date.now()}`,
          page_number: currentPage,
          kind: 'text',
          rect_norm: [pt[0], pt[1], Math.min(0.96, pt[0] + 0.35), Math.min(0.96, pt[1] + 0.08)],
          text: pendingText,
          font_size: fontSize,
          is_bold: isBold,
          color_hex: activeColor,
          opacity: 1,
        },
      ]);
      return;
    }

    if (mode === 'ink') {
      setInkPoints([pt]);
      return;
    }

    setDrawStart(pt);
    setDrawCurrent(pt);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode === 'ink' && inkPoints.length > 0) {
      const pt = toNorm(e);
      setInkPoints((prev) => [...prev, pt]);
      return;
    }
    if (drawStart) {
      setDrawCurrent(toNorm(e));
    }
  };

  const handleCanvasPointerUp = () => {
    if (mode === 'ink' && inkPoints.length >= 2) {
      setElements((prev) => [
        ...prev,
        {
          id: `ink-${Date.now()}`,
          page_number: currentPage,
          kind: 'ink',
          points_norm: inkPoints,
          stroke_color: activeColor,
          stroke_width: strokeWidth,
          opacity: 1,
        },
      ]);
      setInkPoints([]);
      return;
    }

    if (drawStart && drawCurrent) {
      const x0 = Math.min(drawStart[0], drawCurrent[0]);
      const y0 = Math.min(drawStart[1], drawCurrent[1]);
      const x1 = Math.max(drawStart[0], drawCurrent[0]);
      const y1 = Math.max(drawStart[1], drawCurrent[1]);

      if (Math.hypot(x1 - x0, y1 - y0) > 0.015) {
        if (mode === 'arrow') {
          setElements((prev) => [
            ...prev,
            {
              id: `arr-${Date.now()}`,
              page_number: currentPage,
              kind: 'arrow',
              points_norm: [drawStart, drawCurrent],
              stroke_color: activeColor,
              stroke_width: strokeWidth,
              opacity: 1,
            },
          ]);
        } else if (mode === 'highlight') {
          setElements((prev) => [
            ...prev,
            {
              id: `hl-${Date.now()}`,
              page_number: currentPage,
              kind: 'highlight',
              rect_norm: [x0, y0, x1, y1],
              fill_color: '#FDE047',
              opacity: 0.35,
            },
          ]);
        } else if (mode === 'rect' || mode === 'ellipse') {
          setElements((prev) => [
            ...prev,
            {
              id: `shp-${Date.now()}`,
              page_number: currentPage,
              kind: mode,
              rect_norm: [x0, y0, x1, y1],
              stroke_color: activeColor,
              stroke_width: strokeWidth,
              opacity: 1,
            },
          ]);
        } else if (mode === 'image' && pendingImagePath) {
          setElements((prev) => [
            ...prev,
            {
              id: `img-${Date.now()}`,
              page_number: currentPage,
              kind: 'image',
              rect_norm: [x0, y0, x1, y1],
              image_path: pendingImagePath,
            },
          ]);
        }
      }
      setDrawStart(null);
      setDrawCurrent(null);
    }
  };

  const commitBlockReplacement = () => {
    if (!selectedBlock) return;
    setReplacements((prev) => {
      const filtered = prev.filter((r) => r.id !== selectedBlock.id);
      return [
        ...filtered,
        {
          id: selectedBlock.id,
          page_number: currentPage,
          bbox_norm: selectedBlock.bbox_norm,
          orig_text: selectedBlock.text,
          new_text: blockDraft,
          font_size: selectedBlock.font_size,
          color_hex: selectedBlock.color_hex,
          is_bold: selectedBlock.is_bold,
        },
      ];
    });
    setSelectedBlock(null);
  };

  const handleSave = async () => {
    if (!filePath || !window.dmPdfApi) return;
    if (replacements.length === 0 && elements.length === 0) {
      setError('Make at least one text edit or annotation before saving.');
      return;
    }

    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Edited PDF',
      defaultPath: `${baseName}_edited.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startApplyEditsJob({
        file_path: filePath,
        output_path: outPath,
        text_replacements: replacements.map((r) => ({
          page_number: r.page_number,
          bbox_norm: r.bbox_norm,
          new_text: r.new_text,
          font_size: r.font_size,
          color_hex: r.color_hex,
          is_bold: r.is_bold,
        })),
        elements: elements.map((el) => ({ ...el })),
      })
    );
  };

  const pageElements = elements.filter((e) => e.page_number === currentPage);
  const pageReplacements = replacements.filter((r) => r.page_number === currentPage);

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          replacements_applied: number;
          elements_added: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Edit PDF (WYSIWYG Canvas)"
      subtitle="Edit existing PDF text spans, add new text, insert images, highlight, draw shapes, or sketch ink."
      badgeText="Edit PDF"
      headerActions={
        filePath && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (elements.length > 0) {
                  setElements((prev) => prev.slice(0, -1));
                } else if (replacements.length > 0) {
                  setReplacements((prev) => prev.slice(0, -1));
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo
            </button>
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
          </div>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Editor Tools
              </h3>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                {(
                  [
                    ['edit_text', 'Edit Text', MousePointer],
                    ['add_text', 'Add Text', Type],
                    ['highlight', 'Highlight', Highlighter],
                    ['rect', 'Rectangle', Square],
                    ['ellipse', 'Ellipse', Circle],
                    ['arrow', 'Arrow', ArrowUpRight],
                    ['ink', 'Freehand Ink', Pen],
                  ] as const
                ).map(([id, label, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMode(id)}
                    className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                      mode === id
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleChooseImage}
                  className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                    mode === 'image'
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300'
                  }`}
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Insert Image
                </button>
              </div>
            </div>

            {/* Selected Existing Text Block Editor */}
            {mode === 'edit_text' && selectedBlock && (
              <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 text-xs dark:border-indigo-900/60 dark:bg-indigo-950/30">
                <div className="flex items-center gap-1.5 font-semibold text-indigo-800 dark:text-indigo-300">
                  <PencilLine className="h-3.5 w-3.5" />
                  Editing PDF Text Line
                </div>
                <textarea
                  rows={2}
                  value={blockDraft}
                  onChange={(e) => setBlockDraft(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={commitBlockReplacement}
                    className="flex-1 rounded-lg bg-indigo-600 py-1.5 font-semibold text-white hover:bg-indigo-500"
                  >
                    Apply Text
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedBlock(null)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {mode === 'add_text' && (
              <div className="space-y-2 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
                <label className="font-medium text-slate-600 dark:text-slate-300">
                  Text to place (click anywhere on page)
                </label>
                <textarea
                  rows={2}
                  value={pendingText}
                  onChange={(e) => setPendingText(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            )}

            {mode === 'image' && (
              <div className="rounded-xl border border-slate-200 p-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
                {pendingImagePath
                  ? `Selected: ${pendingImagePath.split(/[/\\]/).pop()} — drag a box on the page to place.`
                  : 'Click "Insert Image" above to choose a PNG/JPG.'}
              </div>
            )}

            {/* Style Controls */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <label className="text-slate-500">Color</label>
                <input
                  type="color"
                  value={activeColor}
                  onChange={(e) => setActiveColor(e.target.value)}
                  className="mt-1 h-8 w-full cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="text-slate-500">Font Size</label>
                <input
                  type="number"
                  min={8}
                  max={72}
                  value={fontSize}
                  onChange={(e) => setFontSize(Number(e.target.value) || 14)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="text-slate-500">Stroke</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  step={0.5}
                  value={strokeWidth}
                  onChange={(e) => setStrokeWidth(Number(e.target.value) || 2)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={isBold}
                onChange={(e) => setIsBold(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>Bold font for added text</span>
            </label>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="flex justify-between">
                <span className="text-slate-500">Text Replacements</span>
                <span className="font-semibold">{replacements.length}</span>
              </div>
              <div className="mt-1 flex justify-between">
                <span className="text-slate-500">Added Annotations</span>
                <span className="font-semibold">{elements.length}</span>
              </div>
            </div>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleSave}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              Save Edited PDF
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
                title="Edits Saved to PDF"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Text Edits', value: String(result.replacements_applied) },
                  { label: 'Added Elements', value: String(result.elements_added) },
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
            title="Drop a PDF to edit visually"
            subtitle="Modify existing text lines, add text, insert images, highlight, draw shapes, or sketch ink."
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
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              className={`relative h-full w-full select-none ${
                mode === 'edit_text' ? 'cursor-default' : 'cursor-crosshair'
              }`}
            >
              {/* Clickable Existing Text Blocks when in edit_text mode */}
              {mode === 'edit_text' &&
                textBlocks.map((b) => {
                  const replaced = pageReplacements.find((r) => r.id === b.id);
                  const [x0, y0, x1, y1] = b.bbox_norm;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedBlock(b);
                        setBlockDraft(replaced ? replaced.new_text : b.text);
                      }}
                      style={{
                        left: `${x0 * 100}%`,
                        top: `${y0 * 100}%`,
                        width: `${Math.max(1.5, (x1 - x0) * 100)}%`,
                        height: `${Math.max(1.8, (y1 - y0) * 100)}%`,
                      }}
                      className={`absolute rounded border text-left transition ${
                        selectedBlock?.id === b.id
                          ? 'border-indigo-600 bg-indigo-500/20'
                          : replaced
                          ? 'border-emerald-500 bg-emerald-100/80'
                          : 'border-transparent hover:border-indigo-400/70 hover:bg-indigo-500/10'
                      }`}
                      title={`Click to edit: "${b.text}"`}
                    >
                      {replaced && (
                        <span className="block truncate bg-white px-0.5 text-[10px] font-semibold text-slate-900">
                          {replaced.new_text || '(Deleted)'}
                        </span>
                      )}
                    </button>
                  );
                })}

              {/* SVG Preview Layer for Added Shapes / Arrows / Ink / Highlights */}
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                {pageElements.map((el) => {
                  if (el.kind === 'highlight' && el.rect_norm) {
                    const [x0, y0, x1, y1] = el.rect_norm;
                    return (
                      <rect
                        key={el.id}
                        x={x0 * 100}
                        y={y0 * 100}
                        width={(x1 - x0) * 100}
                        height={(y1 - y0) * 100}
                        fill="#FDE047"
                        fillOpacity={0.35}
                      />
                    );
                  }
                  if (el.kind === 'rect' && el.rect_norm) {
                    const [x0, y0, x1, y1] = el.rect_norm;
                    return (
                      <rect
                        key={el.id}
                        x={x0 * 100}
                        y={y0 * 100}
                        width={(x1 - x0) * 100}
                        height={(y1 - y0) * 100}
                        fill="none"
                        stroke={el.stroke_color ?? '#4F46E5'}
                        strokeWidth={0.4}
                      />
                    );
                  }
                  if (el.kind === 'ellipse' && el.rect_norm) {
                    const [x0, y0, x1, y1] = el.rect_norm;
                    return (
                      <ellipse
                        key={el.id}
                        cx={((x0 + x1) / 2) * 100}
                        cy={((y0 + y1) / 2) * 100}
                        rx={((x1 - x0) / 2) * 100}
                        ry={((y1 - y0) / 2) * 100}
                        fill="none"
                        stroke={el.stroke_color ?? '#4F46E5'}
                        strokeWidth={0.4}
                      />
                    );
                  }
                  if (el.kind === 'arrow' && el.points_norm) {
                    const [p1, p2] = el.points_norm;
                    return (
                      <line
                        key={el.id}
                        x1={p1[0] * 100}
                        y1={p1[1] * 100}
                        x2={p2[0] * 100}
                        y2={p2[1] * 100}
                        stroke={el.stroke_color ?? '#4F46E5'}
                        strokeWidth={0.5}
                      />
                    );
                  }
                  if (el.kind === 'ink' && el.points_norm) {
                    const pts = el.points_norm
                      .map((p) => `${p[0] * 100},${p[1] * 100}`)
                      .join(' ');
                    return (
                      <polyline
                        key={el.id}
                        points={pts}
                        fill="none"
                        stroke={el.stroke_color ?? '#4F46E5'}
                        strokeWidth={0.45}
                      />
                    );
                  }
                  return null;
                })}

                {inkPoints.length >= 2 && (
                  <polyline
                    points={inkPoints.map((p) => `${p[0] * 100},${p[1] * 100}`).join(' ')}
                    fill="none"
                    stroke={activeColor}
                    strokeWidth={0.45}
                  />
                )}

                {drawStart && drawCurrent && (
                  <rect
                    x={Math.min(drawStart[0], drawCurrent[0]) * 100}
                    y={Math.min(drawStart[1], drawCurrent[1]) * 100}
                    width={Math.abs(drawCurrent[0] - drawStart[0]) * 100}
                    height={Math.abs(drawCurrent[1] - drawStart[1]) * 100}
                    fill="none"
                    stroke={activeColor}
                    strokeDasharray="1.5 1"
                    strokeWidth={0.4}
                  />
                )}
              </svg>

              {/* Added Text & Image Badge Previews */}
              {pageElements.map((el) => {
                if (el.kind === 'text' && el.rect_norm) {
                  return (
                    <div
                      key={el.id}
                      style={{
                        left: `${el.rect_norm[0] * 100}%`,
                        top: `${el.rect_norm[1] * 100}%`,
                        color: el.color_hex,
                        fontSize: `${el.font_size ?? 14}px`,
                        fontWeight: el.is_bold ? 700 : 500,
                      }}
                      className="pointer-events-none absolute whitespace-pre-wrap rounded bg-white/75 px-1 shadow-sm"
                    >
                      {el.text}
                    </div>
                  );
                }
                if (el.kind === 'image' && el.rect_norm) {
                  return (
                    <div
                      key={el.id}
                      style={{
                        left: `${el.rect_norm[0] * 100}%`,
                        top: `${el.rect_norm[1] * 100}%`,
                        width: `${(el.rect_norm[2] - el.rect_norm[0]) * 100}%`,
                        height: `${(el.rect_norm[3] - el.rect_norm[1]) * 100}%`,
                      }}
                      className="pointer-events-none absolute flex items-center justify-center rounded border border-dashed border-indigo-500 bg-indigo-50/70 text-[10px] font-semibold text-indigo-700"
                    >
                      Image Stamp
                    </div>
                  );
                }
                return null;
              })}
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

import React, { useEffect, useRef, useState } from 'react';
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Check,
  Copy,
  Eye,
  FilePlus,
  FilePlus2,
  FolderUp,
  GripVertical,
  RotateCcw,
  RotateCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startOrganizePagesJob } from '../../lib/organizeClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';

interface ComposerCard {
  id: string;
  kind: 'source_page' | 'blank_page';
  sourceIndex: number;
  pageNumber: number;
  rotationDelta: number;
  sourceName: string;
}

const ComposerPageCard: React.FC<{
  card: ComposerCard;
  displayIndex: number;
  pdfDoc?: PDFDocumentProxy;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onRotate: (id: string, delta: number) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onPreview: (card: ComposerCard) => void;
}> = ({
  card,
  displayIndex,
  pdfDoc,
  selected,
  onToggleSelect,
  onRotate,
  onDuplicate,
  onDelete,
  onPreview,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: card.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  useEffect(() => {
    if (card.kind !== 'source_page' || !pdfDoc) {
      return;
    }
    let cancelled = false;
    const render = async () => {
      if (!canvasRef.current) return;
      const page = await pdfDoc.getPage(card.pageNumber);
      if (cancelled || !canvasRef.current) return;
      const viewport = page.getViewport({
        scale: 0.27,
        rotation: (page.rotate + card.rotationDelta) % 360,
      });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const task = page.render({ canvasContext: ctx, viewport });
      try {
        await task.promise;
      } catch {
        // Ignore cancellation
      }
    };
    render();
    return () => {
      cancelled = true;
    };
  }, [card.kind, card.pageNumber, card.rotationDelta, pdfDoc]);

  return (
    <div
      ref={setNodeRef}
      style={style}
      onClick={() => onToggleSelect(card.id)}
      className={`group relative flex cursor-pointer flex-col rounded-xl border p-2 transition ${
        selected
          ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500/20 dark:bg-indigo-950/40'
          : 'border-slate-200 bg-white hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900'
      }`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-1">
        <button
          type="button"
          {...attributes}
          {...listeners}
          onClick={(e) => e.stopPropagation()}
          className="cursor-grab rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          title="Drag to reorder"
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>

        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          #{displayIndex + 1}
        </span>

        {selected && (
          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-indigo-600 text-white">
            <Check className="h-2.5 w-2.5" />
          </span>
        )}
      </div>

      <div className="flex h-36 w-full items-center justify-center overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-950">
        {card.kind === 'blank_page' ? (
          <div className="flex h-28 w-20 flex-col items-center justify-center rounded border border-dashed border-slate-300 bg-white text-[10px] font-medium text-slate-400">
            Blank Page
          </div>
        ) : (
          <canvas ref={canvasRef} className="max-h-full max-w-full object-contain" />
        )}
      </div>

      <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
        <span className="truncate">
          {card.kind === 'blank_page'
            ? 'Blank A4'
            : `${card.sourceName} p.${card.pageNumber}`}
        </span>
        {card.rotationDelta !== 0 && (
          <span className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400">
            +{card.rotationDelta}°
          </span>
        )}
      </div>

      {/* Quick Actions */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-2 flex items-center justify-between border-t border-slate-100 pt-1.5 dark:border-slate-800"
      >
        <button
          type="button"
          onClick={() => onRotate(card.id, -90)}
          className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800"
          title="Rotate Left 90°"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onRotate(card.id, 90)}
          className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800"
          title="Rotate Right 90°"
        >
          <RotateCw className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={() => onDuplicate(card.id)}
          className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800"
          title="Duplicate Page"
        >
          <Copy className="h-3 w-3" />
        </button>
        {card.kind === 'source_page' && (
          <button
            type="button"
            onClick={() => onPreview(card)}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-slate-800"
            title="Preview Page"
          >
            <Eye className="h-3 w-3" />
          </button>
        )}
        <button
          type="button"
          onClick={() => onDelete(card.id)}
          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
          title="Remove Page"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
};

export const OrganizePdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [sources, setSources] = useState<
    { path: string; name: string; doc: PDFDocumentProxy }[]
  >([]);
  const [cards, setCards] = useState<ComposerCard[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewCard, setPreviewCard] = useState<ComposerCard | null>(null);
  const [loading, setLoading] = useState(false);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const loadInitialPdf = async (filePath: string) => {
    setLoading(true);
    setError(null);
    resetJob();
    try {
      const doc = await loadPdfDocument(filePath);
      const name = filePath.split(/[/\\]/).pop() ?? 'document.pdf';
      setSources([{ path: filePath, name, doc }]);
      setCards(
        Array.from({ length: doc.numPages }, (_, idx) => ({
          id: `org-0-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'source_page',
          sourceIndex: 0,
          pageNumber: idx + 1,
          rotationDelta: 0,
          sourceName: name.replace(/\.pdf$/i, ''),
        }))
      );
      setSelectedIds([]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load PDF.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (activePdfPath && sources.length === 0) {
      loadInitialPdf(activePdfPath);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleInsertExternalPdf = async () => {
    if (!window.dmPdfApi) return;
    const paths = await window.dmPdfApi.openFiles({
      title: 'Insert Pages From Another PDF',
      multiple: false,
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (paths.length === 0) return;

    setLoading(true);
    setError(null);
    try {
      const filePath = paths[0];
      const doc = await loadPdfDocument(filePath);
      const name = filePath.split(/[/\\]/).pop() ?? 'inserted.pdf';
      const newSrcIdx = sources.length;
      setSources((prev) => [...prev, { path: filePath, name, doc }]);
      const extraCards: ComposerCard[] = Array.from(
        { length: doc.numPages },
        (_, idx) => ({
          id: `org-${newSrcIdx}-${idx + 1}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'source_page',
          sourceIndex: newSrcIdx,
          pageNumber: idx + 1,
          rotationDelta: 0,
          sourceName: name.replace(/\.pdf$/i, ''),
        })
      );
      setCards((prev) => [...prev, ...extraCards]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not insert PDF.');
    } finally {
      setLoading(false);
    }
  };

  const handleInsertBlankPage = () => {
    const newBlank: ComposerCard = {
      id: `blank-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'blank_page',
      sourceIndex: 0,
      pageNumber: 1,
      rotationDelta: 0,
      sourceName: 'Blank',
    };
    setCards((prev) => [...prev, newBlank]);
  };

  const handleRotate = (id: string, delta: number) => {
    setCards((prev) =>
      prev.map((c) =>
        c.id === id
          ? { ...c, rotationDelta: (c.rotationDelta + delta + 360) % 360 }
          : c
      )
    );
  };

  const handleDuplicate = (id: string) => {
    setCards((prev) => {
      const idx = prev.findIndex((c) => c.id === id);
      if (idx === -1) return prev;
      const copy: ComposerCard = {
        ...prev[idx],
        id: `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };

  const handleDelete = (id: string) => {
    setCards((prev) => prev.filter((c) => c.id !== id));
    setSelectedIds((prev) => prev.filter((x) => x !== id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIdx = cards.findIndex((c) => c.id === active.id);
    const newIdx = cards.findIndex((c) => c.id === over.id);
    if (oldIdx !== -1 && newIdx !== -1) {
      setCards((prev) => arrayMove(prev, oldIdx, newIdx));
    }
  };

  const handleExport = async () => {
    if (cards.length === 0 || sources.length === 0 || !window.dmPdfApi) {
      return;
    }
    const baseName = sources[0].name.replace(/\.pdf$/i, '');
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Organized PDF',
      defaultPath: `${baseName}_organized.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startOrganizePagesJob({
        sources: sources.map((s) => ({ file_path: s.path })),
        operations: cards.map((c) => ({
          kind: c.kind,
          source_index: c.sourceIndex,
          page_number: c.pageNumber,
          rotation_delta: c.rotationDelta,
          width_pt: 595,
          height_pt: 842,
        })),
        output_path: outPath,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          total_pages: number;
          blank_pages_added: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Organize PDF"
      subtitle="Reorder, rotate, duplicate, delete, insert blank pages, or merge pages from external PDFs."
      badgeText="Organize PDF"
      headerActions={
        sources.length > 0 && (
          <>
            <button
              type="button"
              onClick={handleInsertBlankPage}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FilePlus className="h-3.5 w-3.5" />
              Insert Blank
            </button>
            <button
              type="button"
              onClick={handleInsertExternalPdf}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Insert PDF
            </button>
            <button
              type="button"
              onClick={() => {
                setSources([]);
                setCards([]);
                setSelectedIds([]);
                resetJob();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FolderUp className="h-3.5 w-3.5" />
              New File
            </button>
          </>
        )
      }
      sidebar={
        sources.length > 0 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="flex justify-between">
                <span className="text-slate-500">Total Pages</span>
                <span className="font-semibold">{cards.length}</span>
              </div>
              <div className="mt-1 flex justify-between">
                <span className="text-slate-500">Selected</span>
                <span className="font-semibold">{selectedIds.length}</span>
              </div>
              <div className="mt-1 flex justify-between">
                <span className="text-slate-500">Loaded Sources</span>
                <span className="font-semibold">{sources.length}</span>
              </div>
            </div>

            {selectedIds.length > 0 && (
              <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 dark:border-indigo-900/50 dark:bg-indigo-950/30">
                <div className="text-xs font-semibold text-indigo-800 dark:text-indigo-300">
                  Bulk Action ({selectedIds.length} selected)
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      selectedIds.forEach((id) => handleRotate(id, 90))
                    }
                    className="rounded-lg bg-white px-2 py-1.5 text-[11px] font-medium shadow-sm hover:bg-slate-50 dark:bg-slate-800"
                  >
                    Rotate +90°
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCards((prev) =>
                        prev.filter((c) => !selectedIds.includes(c.id))
                      );
                      setSelectedIds([]);
                    }}
                    className="rounded-lg bg-rose-600 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-rose-500"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="rounded-lg bg-white px-2 py-1.5 text-[11px] font-medium shadow-sm dark:bg-slate-800"
                  >
                    Deselect
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={cards.length === 0 || isRunning || loading}
              onClick={handleExport}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              Export Organized PDF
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
                title="Organized PDF Exported"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Total Pages', value: String(result.total_pages) },
                  { label: 'Blank Added', value: String(result.blank_pages_added) },
                  { label: 'Size', value: formatBytes(result.size_bytes) },
                ]}
              />
            )}
          </div>
        )
      }
    >
      {sources.length === 0 ? (
        <div className="mx-auto mt-10 max-w-xl">
          <FileDropzone
            title="Drop a PDF to organize pages"
            subtitle="Visually rearrange, rotate, duplicate, add blank pages, or merge in pages from other PDFs."
            onFilesSelected={(paths) => loadInitialPdf(paths[0])}
          />
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={cards.map((c) => c.id)}
            strategy={rectSortingStrategy}
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
              {cards.map((card, idx) => (
                <ComposerPageCard
                  key={card.id}
                  card={card}
                  displayIndex={idx}
                  pdfDoc={sources[card.sourceIndex]?.doc}
                  selected={selectedIds.includes(card.id)}
                  onToggleSelect={(id) =>
                    setSelectedIds((prev) =>
                      prev.includes(id)
                        ? prev.filter((x) => x !== id)
                        : [...prev, id]
                    )
                  }
                  onRotate={handleRotate}
                  onDuplicate={handleDuplicate}
                  onDelete={handleDelete}
                  onPreview={setPreviewCard}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}

      {/* Quick Page Preview Modal */}
      {previewCard && sources[previewCard.sourceIndex]?.doc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-6 backdrop-blur-sm">
          <div className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-white shadow-2xl dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <span className="text-sm font-semibold">
                {previewCard.sourceName} — Page {previewCard.pageNumber}
              </span>
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 p-3">
              <PdfCanvasViewport
                pdfDoc={sources[previewCard.sourceIndex].doc}
                currentPage={previewCard.pageNumber}
                onPageChange={() => {}}
                viewRotation={previewCard.rotationDelta}
              />
            </div>
          </div>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

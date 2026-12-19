import React, { useState } from 'react';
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
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Combine,
  FileText,
  GripVertical,
  Plus,
  Trash2,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { useJobRunner } from '../../hooks/useJobRunner';
import { inspectPdf } from '../../lib/engineClient';
import { startMergeJob } from '../../lib/organizeClient';
import { formatBytes } from '../../lib/pdfLoader';

interface MergeQueueItem {
  id: string;
  filePath: string;
  fileName: string;
  pageCount: number;
  sizeBytes: number;
  pageRange: string;
}

const SortableMergeRow: React.FC<{
  item: MergeQueueItem;
  index: number;
  onRangeChange: (id: string, val: string) => void;
  onRemove: (id: string) => void;
}> = ({ item, index, onRangeChange, onRemove }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 shadow-card dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          title="Drag to reorder"
        >
          <GripVertical className="h-4 w-4" />
        </button>

        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-xs font-bold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
          {index + 1}
        </span>

        <FileText className="h-5 w-5 shrink-0 text-rose-500" />

        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
            {item.fileName}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {item.pageCount} pages • {formatBytes(item.sizeBytes)}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          Pages:
        </label>
        <input
          type="text"
          value={item.pageRange}
          onChange={(e) => onRangeChange(item.id, e.target.value)}
          placeholder="All (e.g. 1-3, 5)"
          className="w-36 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
        />
        <button
          type="button"
          onClick={() => onRemove(item.id)}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
          title="Remove from queue"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};

export const MergePdfTool: React.FC = () => {
  const [queue, setQueue] = useState<MergeQueueItem[]>([]);
  const [preserveBookmarks, setPreserveBookmarks] = useState(true);
  const [addFileBookmarks, setAddFileBookmarks] = useState(true);
  const [insertBlankSeparator, setInsertBlankSeparator] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(false);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const handleAddFiles = async (paths: string[]) => {
    if (paths.length === 0) {
      return;
    }
    setLoadingFiles(true);
    setError(null);
    resetJob();

    try {
      const additions: MergeQueueItem[] = [];
      for (const p of paths) {
        const meta = await inspectPdf(p);
        additions.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          filePath: meta.file_path,
          fileName: meta.file_name,
          pageCount: meta.page_count,
          sizeBytes: meta.file_size_bytes,
          pageRange: '',
        });
      }
      setQueue((prev) => [...prev, ...additions]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not inspect selected PDF.');
    } finally {
      setLoadingFiles(false);
    }
  };

  const handleBrowseMore = async () => {
    if (!window.dmPdfApi) {
      return;
    }
    const paths = await window.dmPdfApi.openFiles({
      title: 'Add PDF Files to Merge',
      multiple: true,
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    await handleAddFiles(paths);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) {
      return;
    }
    const oldIdx = queue.findIndex((i) => i.id === active.id);
    const newIdx = queue.findIndex((i) => i.id === over.id);
    if (oldIdx !== -1 && newIdx !== -1) {
      setQueue((prev) => arrayMove(prev, oldIdx, newIdx));
    }
  };

  const handleMerge = async () => {
    if (queue.length < 1 || !window.dmPdfApi) {
      return;
    }
    const outputPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Merged PDF',
      defaultPath: 'merged_document.pdf',
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outputPath) {
      return;
    }

    await runJob(() =>
      startMergeJob({
        items: queue.map((q) => ({
          file_path: q.filePath,
          page_range: q.pageRange.trim() || undefined,
        })),
        output_path: outputPath,
        preserve_bookmarks: preserveBookmarks,
        add_file_bookmarks: addFileBookmarks,
        insert_blank_separator: insertBlankSeparator,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          total_pages: number;
          source_count: number;
          bookmark_count: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Merge PDF"
      subtitle="Combine multiple PDFs in custom order with per-file page ranges and bookmark retention."
      badgeText="Organize PDF"
      headerActions={
        queue.length > 0 && (
          <button
            type="button"
            onClick={handleBrowseMore}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Plus className="h-3.5 w-3.5" />
            Add PDFs
          </button>
        )
      }
      sidebar={
        <div className="space-y-5">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Merge Options
            </h3>
            <div className="mt-3 space-y-2.5 text-xs">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={preserveBookmarks}
                  onChange={(e) => setPreserveBookmarks(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Preserve existing PDF bookmarks</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={addFileBookmarks}
                  onChange={(e) => setAddFileBookmarks(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Create top-level bookmark per file</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={insertBlankSeparator}
                  onChange={(e) => setInsertBlankSeparator(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Insert blank page between files</span>
              </label>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
            <div className="flex justify-between">
              <span className="text-slate-500">Queued Files</span>
              <span className="font-semibold">{queue.length}</span>
            </div>
            <div className="mt-1 flex justify-between">
              <span className="text-slate-500">Total Source Pages</span>
              <span className="font-semibold">
                {queue.reduce((acc, q) => acc + q.pageCount, 0)}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={queue.length < 1 || isRunning || loadingFiles}
            onClick={handleMerge}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
          >
            <Combine className="h-4 w-4" />
            Merge & Save PDF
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
              title="Merged PDF Ready"
              outputPath={result.output_path}
              metrics={[
                { label: 'Total Pages', value: String(result.total_pages) },
                { label: 'Size', value: formatBytes(result.size_bytes) },
                { label: 'Files Combined', value: String(result.source_count) },
                { label: 'Bookmarks', value: String(result.bookmark_count) },
              ]}
            />
          )}
        </div>
      }
    >
      {queue.length === 0 ? (
        <div className="mx-auto mt-10 max-w-xl">
          <FileDropzone
            title="Drop 2 or more PDF files to merge"
            subtitle="Reorder documents freely and optionally specify page ranges per file."
            multiple
            onFilesSelected={handleAddFiles}
          />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Drag handles on the left to change merge order.</span>
            <button
              type="button"
              onClick={() => {
                setQueue([]);
                resetJob();
              }}
              className="text-rose-600 hover:underline dark:text-rose-400"
            >
              Clear All
            </button>
          </div>

          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={queue.map((q) => q.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-2.5">
                {queue.map((item, idx) => (
                  <SortableMergeRow
                    key={item.id}
                    item={item}
                    index={idx}
                    onRangeChange={(id, val) =>
                      setQueue((prev) =>
                        prev.map((q) => (q.id === id ? { ...q, pageRange: val } : q))
                      )
                    }
                    onRemove={(id) =>
                      setQueue((prev) => prev.filter((q) => q.id !== id))
                    }
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>

          <div className="pt-2">
            <FileDropzone
              compact
              title="Drop additional PDFs here"
              subtitle="Append more documents to the merge queue"
              multiple
              onFilesSelected={handleAddFiles}
            />
          </div>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

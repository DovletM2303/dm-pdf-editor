import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FolderUp, Sparkles, Trash2 } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import {
  PageThumbnailGrid,
  ThumbnailPageItem,
} from '../../components/pdf/PageThumbnailGrid';
import { useJobRunner } from '../../hooks/useJobRunner';
import { inspectPdf } from '../../lib/engineClient';
import { detectBlankPages, startRemovePagesJob } from '../../lib/organizeClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const RemovePagesTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [thumbs, setThumbs] = useState<ThumbnailPageItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [rangeText, setRangeText] = useState('');
  const [blankNotice, setBlankNotice] = useState<string | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc(null);
      setMeta(null);
      setThumbs([]);
      setSelectedIds([]);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setError(null);
      setBlankNotice(null);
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
            id: `rem-${idx + 1}`,
            pageNumber: idx + 1,
          }))
        );
        setSelectedIds([]);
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

  const togglePageSelection = (pageId: string) => {
    setSelectedIds((prev) =>
      prev.includes(pageId) ? prev.filter((id) => id !== pageId) : [...prev, pageId]
    );
  };

  const handleDetectBlanks = async () => {
    if (!filePath) {
      return;
    }
    setError(null);
    try {
      const res = await detectBlankPages(filePath);
      if (res.blank_pages.length === 0) {
        setBlankNotice('No blank pages were detected in this PDF.');
      } else {
        setSelectedIds(res.blank_pages.map((p) => `rem-${p}`));
        setBlankNotice(
          `Selected ${res.blank_pages.length} blank page(s): ${res.blank_pages.join(', ')}`
        );
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Blank page detection failed.');
    }
  };

  const selectedPageNumbers = thumbs
    .filter((t) => selectedIds.includes(t.id))
    .map((t) => t.pageNumber);

  const handleRemove = async () => {
    if (!filePath || !window.dmPdfApi) {
      return;
    }
    const targetPages: number[] | string =
      selectedPageNumbers.length > 0 ? selectedPageNumbers : rangeText.trim();
    if (
      (Array.isArray(targetPages) && targetPages.length === 0) ||
      (typeof targetPages === 'string' && !targetPages)
    ) {
      setError('Select pages on the grid or enter a page range to remove.');
      return;
    }

    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save PDF After Removing Pages',
      defaultPath: `${meta?.file_name.replace(/\.pdf$/i, '') ?? 'document'}_cleaned.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) {
      return;
    }

    await runJob(() =>
      startRemovePagesJob({
        file_path: filePath,
        output_path: outPath,
        pages_to_remove: targetPages,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          original_pages: number;
          removed_count: number;
          remaining_pages: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Remove Pages"
      subtitle="Click pages to mark them for deletion, detect blank pages automatically, or enter ranges."
      badgeText="Organize PDF"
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
                Selection Tools
              </h3>
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      thumbs
                        .filter((t) => t.pageNumber % 2 === 1)
                        .map((t) => t.id)
                    )
                  }
                  className="rounded-lg border border-slate-200 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  Odd
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      thumbs
                        .filter((t) => t.pageNumber % 2 === 0)
                        .map((t) => t.id)
                    )
                  }
                  className="rounded-lg border border-slate-200 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  Even
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIds([]);
                    setRangeText('');
                    setBlankNotice(null);
                  }}
                  className="rounded-lg border border-slate-200 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
                >
                  Clear
                </button>
              </div>

              <button
                type="button"
                onClick={handleDetectBlanks}
                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Auto-Select Blank Pages
              </button>

              {blankNotice && (
                <p className="mt-2 text-xs text-indigo-700 dark:text-indigo-300">
                  {blankNotice}
                </p>
              )}
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Or enter pages/ranges to delete
              </label>
              <input
                type="text"
                value={rangeText}
                onChange={(e) => setRangeText(e.target.value)}
                placeholder="e.g. 2, 4-6, 9"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
              <div className="flex justify-between">
                <span className="text-slate-500">Total Pages</span>
                <span className="font-semibold">{meta?.page_count ?? 0}</span>
              </div>
              <div className="mt-1 flex justify-between">
                <span className="text-slate-500">Marked for Removal</span>
                <span className="font-semibold text-rose-600 dark:text-rose-400">
                  {selectedPageNumbers.length}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleRemove}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-rose-500 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              Remove Selected Pages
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
                title="Pages Removed Successfully"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Removed', value: String(result.removed_count) },
                  { label: 'Remaining', value: String(result.remaining_pages) },
                  { label: 'Original', value: String(result.original_pages) },
                  { label: 'File Size', value: formatBytes(result.size_bytes) },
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
            title="Drop a PDF to remove pages"
            subtitle="Visually select pages to delete or auto-detect blank pages."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <div className="space-y-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Click thumbnails below to toggle deletion selection ({selectedIds.length} selected).
          </div>
          <PageThumbnailGrid
            pdfDoc={pdfDoc}
            items={thumbs}
            selectedIds={selectedIds}
            selectable
            onItemClick={(_e, item) => togglePageSelection(item.id)}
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

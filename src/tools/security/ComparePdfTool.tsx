import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  GitCompare,
  Layers,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  ComparePageReport,
  fetchCompareOverlay,
  startCompareJob,
} from '../../lib/securityClient';

export const ComparePdfTool: React.FC = () => {
  const [fileA, setFileA] = useState<string | null>(null);
  const [fileB, setFileB] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [viewMode, setViewMode] = useState<'side_by_side' | 'overlay' | 'text'>(
    'overlay'
  );
  const [overlayData, setOverlayData] = useState<{
    visual_diff_pct: number;
    left_data_url: string;
    right_data_url: string;
    overlay_data_url: string;
  } | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  const compareResult =
    job?.status === 'completed' && job.result
      ? (job.result as {
          file_name_a: string;
          file_name_b: string;
          total_pages_a: number;
          total_pages_b: number;
          max_pages: number;
          identical: boolean;
          changed_pages: number[];
          total_added_lines: number;
          total_removed_lines: number;
          pages: ComparePageReport[];
        })
      : null;

  useEffect(() => {
    if (!fileA || !fileB || !compareResult) {
      setOverlayData(null);
      return;
    }
    let cancelled = false;
    fetchCompareOverlay({
      file_path_a: fileA,
      file_path_b: fileB,
      page_number: currentPage,
      dpi: 115,
    })
      .then((res) => {
        if (!cancelled) setOverlayData(res);
      })
      .catch(() => {
        if (!cancelled) setOverlayData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [fileA, fileB, compareResult, currentPage]);

  const handleCompare = async () => {
    if (!fileA || !fileB) return;
    setCurrentPage(1);
    await runJob(() =>
      startCompareJob({ file_path_a: fileA, file_path_b: fileB })
    );
  };

  const activeReport = compareResult?.pages[currentPage - 1] ?? null;

  return (
    <ToolWorkspaceLayout
      title="Compare PDF"
      subtitle="Inspect side-by-side revisions, color-coded visual pixel diffs, and structured text diffs."
      badgeText="PDF Security"
      headerActions={
        compareResult && (
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('overlay')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                viewMode === 'overlay'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Visual Diff Overlay
            </button>
            <button
              type="button"
              onClick={() => setViewMode('side_by_side')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                viewMode === 'side_by_side'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              Side-by-Side
            </button>
            <button
              type="button"
              onClick={() => setViewMode('text')}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium ${
                viewMode === 'text'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <GitCompare className="h-3.5 w-3.5" />
              Text Diff
            </button>
          </div>
        )
      }
      sidebar={
        <div className="space-y-4">
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
            <div>
              <span className="font-semibold text-rose-600">Document A (Original):</span>
              <div className="truncate text-slate-700 dark:text-slate-300">
                {fileA ? fileA.split(/[/\\]/).pop() : 'Not selected'}
              </div>
            </div>
            <div>
              <span className="font-semibold text-emerald-600">Document B (Revised):</span>
              <div className="truncate text-slate-700 dark:text-slate-300">
                {fileB ? fileB.split(/[/\\]/).pop() : 'Not selected'}
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={!fileA || !fileB || isRunning}
            onClick={handleCompare}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
          >
            <GitCompare className="h-4 w-4" />
            Compare Revisions
          </button>

          {(fileA || fileB) && (
            <button
              type="button"
              onClick={() => {
                setFileA(null);
                setFileB(null);
                resetJob();
                setError(null);
              }}
              className="w-full rounded-xl border border-slate-200 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300"
            >
              Reset Files
            </button>
          )}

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

          {compareResult && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 text-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {compareResult.identical
                  ? 'Documents Are Identical'
                  : `${compareResult.changed_pages.length} Page(s) Changed`}
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                  +{compareResult.total_added_lines} Added Lines
                </div>
                <div className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
                  -{compareResult.total_removed_lines} Removed Lines
                </div>
              </div>

              {compareResult.changed_pages.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold text-slate-500">
                    Jump to Changed Page
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {compareResult.changed_pages.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setCurrentPage(p)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                          currentPage === p
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-indigo-50 dark:bg-slate-800 dark:text-slate-200'
                        }`}
                      >
                        Page {p}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      }
    >
      {!compareResult ? (
        <div className="mx-auto mt-8 grid max-w-4xl grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-rose-600">
              1. Original PDF (Version A)
            </div>
            <FileDropzone
              compact
              title={fileA ? fileA.split(/[/\\]/).pop() : 'Drop Original PDF A'}
              subtitle="Baseline document"
              onFilesSelected={(paths) => {
                setFileA(paths[0]);
                resetJob();
              }}
            />
          </div>
          <div>
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-emerald-600">
              2. Revised PDF (Version B)
            </div>
            <FileDropzone
              compact
              title={fileB ? fileB.split(/[/\\]/).pop() : 'Drop Revised PDF B'}
              subtitle="Updated document"
              onFilesSelected={(paths) => {
                setFileB(paths[0]);
                resetJob();
              }}
            />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Page Nav Strip */}
          <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => p - 1)}
                className="rounded-lg p-1 hover:bg-slate-100 disabled:opacity-35 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="font-semibold">
                Page {currentPage} / {compareResult.max_pages}
              </span>
              <button
                type="button"
                disabled={currentPage >= compareResult.max_pages}
                onClick={() => setCurrentPage((p) => p + 1)}
                className="rounded-lg p-1 hover:bg-slate-100 disabled:opacity-35 dark:hover:bg-slate-800"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            {activeReport && (
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                    activeReport.status === 'identical'
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                  }`}
                >
                  {activeReport.status.replace('_', ' ')}
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  Visual diff: {activeReport.visual_diff_pct}%
                </span>
              </div>
            )}
          </div>

          {viewMode === 'overlay' && overlayData && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 flex items-center gap-4 text-[11px]">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-rose-600" /> Removed from A
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Added in B
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-indigo-600" /> Color/Style Shift
                </span>
              </div>
              <div className="flex max-h-[600px] justify-center overflow-auto rounded-xl bg-slate-100 p-4 dark:bg-slate-950">
                <img
                  src={overlayData.overlay_data_url}
                  alt="Visual diff overlay"
                  className="max-w-full rounded shadow"
                />
              </div>
            </div>
          )}

          {viewMode === 'side_by_side' && overlayData && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <div className="mb-2 text-[11px] font-bold uppercase text-rose-600">
                  Original A ({compareResult.file_name_a})
                </div>
                <img
                  src={overlayData.left_data_url}
                  alt="Document A"
                  className="w-full rounded border border-slate-200"
                />
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <div className="mb-2 text-[11px] font-bold uppercase text-emerald-600">
                  Revised B ({compareResult.file_name_b})
                </div>
                <img
                  src={overlayData.right_data_url}
                  alt="Document B"
                  className="w-full rounded border border-slate-200"
                />
              </div>
            </div>
          )}

          {viewMode === 'text' && activeReport && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 font-mono text-xs dark:border-slate-800 dark:bg-slate-900">
              {activeReport.text_diff.map((chunk, i) =>
                chunk.lines.map((line, j) => (
                  <div
                    key={`${i}-${j}`}
                    className={`whitespace-pre-wrap px-2 py-0.5 ${
                      chunk.op === 'insert'
                        ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : chunk.op === 'delete'
                        ? 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {chunk.op === 'insert' ? '+ ' : chunk.op === 'delete' ? '- ' : '  '}
                    {line}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

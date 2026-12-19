import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FolderUp, Scissors } from 'lucide-react';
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
import { startSplitJob } from '../../lib/organizeClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

type SplitMode = 'ranges' | 'every_n' | 'bookmarks' | 'max_size_mb';

export const SplitPdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [thumbs, setThumbs] = useState<ThumbnailPageItem[]>([]);

  const [mode, setMode] = useState<SplitMode>('ranges');
  const [rangesSpec, setRangesSpec] = useState('1-2, 3-end');
  const [everyN, setEveryN] = useState(2);
  const [bookmarkLevel, setBookmarkLevel] = useState(1);
  const [maxSizeMb, setMaxSizeMb] = useState(2.0);
  const [packageAsZip, setPackageAsZip] = useState(false);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc(null);
      setMeta(null);
      setThumbs([]);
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
        setThumbs(
          Array.from({ length: doc.numPages }, (_, idx) => ({
            id: `split-${idx + 1}`,
            pageNumber: idx + 1,
          }))
        );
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

  const handleRunSplit = async () => {
    if (!filePath || !window.dmPdfApi) {
      return;
    }

    let outputDir: string | undefined;
    let outputZipPath: string | undefined;

    if (packageAsZip) {
      const zipFile = await window.dmPdfApi.saveFileDialog({
        title: 'Save Split PDFs Archive (.zip)',
        defaultPath: `${meta?.file_name.replace(/\.pdf$/i, '') ?? 'split'}_parts.zip`,
        filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
      });
      if (!zipFile) {
        return;
      }
      outputZipPath = zipFile;
    } else {
      const dir = await window.dmPdfApi.pickDirectory('Select Output Folder for Split PDFs');
      if (!dir) {
        return;
      }
      outputDir = dir;
    }

    await runJob(() =>
      startSplitJob({
        file_path: filePath,
        mode,
        output_dir: outputDir,
        package_as_zip: packageAsZip,
        output_zip_path: outputZipPath,
        ranges_spec: rangesSpec,
        every_n: everyN,
        bookmark_level: bookmarkLevel,
        max_size_mb: maxSizeMb,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          part_count: number;
          output_path: string;
          files: { file_name: string; page_count: number; size_bytes: number }[];
          warnings: string[];
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Split PDF"
      subtitle="Divide a PDF by custom page ranges, fixed N-page chunks, bookmarks, or max MB file size."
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
                Split Strategy
              </h3>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(
                  [
                    ['ranges', 'Page Ranges'],
                    ['every_n', 'Every N Pages'],
                    ['bookmarks', 'By Bookmarks'],
                    ['max_size_mb', 'Max Size (MB)'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMode(id)}
                    className={`rounded-xl border px-2.5 py-2 text-xs font-semibold transition ${
                      mode === id
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {mode === 'ranges' && (
              <div>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Comma-separated ranges (each creates one PDF)
                </label>
                <input
                  type="text"
                  value={rangesSpec}
                  onChange={(e) => setRangesSpec(e.target.value)}
                  placeholder="1-3, 4-7, 8-end"
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            )}

            {mode === 'every_n' && (
              <div>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Pages per split file
                </label>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, meta?.page_count ?? 100)}
                  value={everyN}
                  onChange={(e) => setEveryN(Math.max(1, Number(e.target.value) || 1))}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            )}

            {mode === 'bookmarks' && (
              <div>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Bookmark Outline Depth ({meta?.bookmark_count ?? 0} total bookmarks)
                </label>
                <select
                  value={bookmarkLevel}
                  onChange={(e) => setBookmarkLevel(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value={1}>Top-level chapters only (Level 1)</option>
                  <option value={2}>Chapters & Sections (Level 1–2)</option>
                  <option value={3}>Up to Level 3</option>
                </select>
              </div>
            )}

            {mode === 'max_size_mb' && (
              <div>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Maximum Size per Part (MB)
                </label>
                <input
                  type="number"
                  min={0.1}
                  step={0.25}
                  value={maxSizeMb}
                  onChange={(e) => setMaxSizeMb(Math.max(0.05, Number(e.target.value) || 1))}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            )}

            <label className="flex cursor-pointer items-center gap-2.5 text-xs">
              <input
                type="checkbox"
                checked={packageAsZip}
                onChange={(e) => setPackageAsZip(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Bundle all parts into a single .ZIP file</span>
            </label>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleRunSplit}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Scissors className="h-4 w-4" />
              {packageAsZip ? 'Split & Save ZIP' : 'Split into Folder'}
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
                title={`Split into ${result.part_count} File(s)`}
                outputPath={result.output_path}
              >
                <ul className="max-h-36 space-y-1 overflow-y-auto text-xs text-slate-700 dark:text-slate-300">
                  {result.files.map((f) => (
                    <li key={f.file_name} className="flex justify-between gap-2">
                      <span className="truncate">{f.file_name}</span>
                      <span className="shrink-0 text-slate-500">
                        {f.page_count}p ({formatBytes(f.size_bytes)})
                      </span>
                    </li>
                  ))}
                </ul>
                {result.warnings.length > 0 && (
                  <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-300">
                    {result.warnings.join(' ')}
                  </p>
                )}
              </ResultSummaryCard>
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-xl">
          <FileDropzone
            title="Drop a PDF to split"
            subtitle="Split by page ranges, fixed intervals, chapters/bookmarks, or file size limit."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>
              {meta?.file_name} • {meta?.page_count} pages •{' '}
              {meta ? formatBytes(meta.file_size_bytes) : ''}
            </span>
          </div>
          <PageThumbnailGrid pdfDoc={pdfDoc} items={thumbs} />
        </div>
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          Loading PDF pages...
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

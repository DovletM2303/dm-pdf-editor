import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FileOutput, FolderUp } from 'lucide-react';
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
import { startExtractPagesJob } from '../../lib/organizeClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const ExtractPagesTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [thumbs, setThumbs] = useState<ThumbnailPageItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [rangeText, setRangeText] = useState('');
  const [outputMode, setOutputMode] = useState<'combined' | 'folder' | 'zip'>(
    'combined'
  );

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
            id: `ext-${idx + 1}`,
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

  const selectedPageNumbers = thumbs
    .filter((t) => selectedIds.includes(t.id))
    .map((t) => t.pageNumber);

  const handleExtract = async () => {
    if (!filePath || !window.dmPdfApi) {
      return;
    }
    const targetPages: number[] | string =
      selectedPageNumbers.length > 0 ? selectedPageNumbers : rangeText.trim();
    if (
      (Array.isArray(targetPages) && targetPages.length === 0) ||
      (typeof targetPages === 'string' && !targetPages)
    ) {
      setError('Select pages on the grid or enter a page range to extract.');
      return;
    }

    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    let outputPath: string | undefined;
    let outputDir: string | undefined;

    if (outputMode === 'combined') {
      const p = await window.dmPdfApi.saveFileDialog({
        title: 'Save Extracted PDF',
        defaultPath: `${baseName}_extracted.pdf`,
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
      });
      if (!p) return;
      outputPath = p;
    } else if (outputMode === 'zip') {
      const p = await window.dmPdfApi.saveFileDialog({
        title: 'Save Extracted Pages (.zip)',
        defaultPath: `${baseName}_pages.zip`,
        filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
      });
      if (!p) return;
      outputPath = p;
    } else {
      const d = await window.dmPdfApi.pickDirectory(
        'Choose Folder for Extracted Single-Page PDFs'
      );
      if (!d) return;
      outputDir = d;
    }

    await runJob(() =>
      startExtractPagesJob({
        file_path: filePath,
        pages_to_extract: targetPages,
        combine_into_single_pdf: outputMode === 'combined',
        output_path: outputPath,
        output_dir: outputDir,
        package_as_zip: outputMode === 'zip',
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          extracted_count: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Extract Pages"
      subtitle="Pull selected pages into a new PDF or export each page as a separate PDF."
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
                Page Selection
              </h3>
              <div className="mt-2 grid grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedIds(thumbs.map((t) => t.id))}
                  className="rounded-lg border border-slate-200 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      thumbs
                        .filter((t) => t.pageNumber % 2 === 1)
                        .map((t) => t.id)
                    )
                  }
                  className="rounded-lg border border-slate-200 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700"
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
                  className="rounded-lg border border-slate-200 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700"
                >
                  Even
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIds([]);
                    setRangeText('');
                  }}
                  className="rounded-lg border border-slate-200 py-1.5 text-xs font-medium hover:bg-slate-50 dark:border-slate-700"
                >
                  Clear
                </button>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Or enter ranges (order preserved)
              </label>
              <input
                type="text"
                value={rangeText}
                onChange={(e) => setRangeText(e.target.value)}
                placeholder="e.g. 1, 4-6, 10"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Export Mode
              </h3>
              <div className="mt-2 space-y-1.5 text-xs">
                {(
                  [
                    ['combined', 'Combine into a single PDF'],
                    ['folder', 'Separate 1-page PDFs (Folder)'],
                    ['zip', 'Separate 1-page PDFs (.ZIP)'],
                  ] as const
                ).map(([id, label]) => (
                  <label key={id} className="flex cursor-pointer items-center gap-2">
                    <input
                      type="radio"
                      name="extract-mode"
                      checked={outputMode === id}
                      onChange={() => setOutputMode(id)}
                      className="text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleExtract}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <FileOutput className="h-4 w-4" />
              Extract Selected ({selectedPageNumbers.length || 'Range'})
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
                title="Extraction Complete"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Pages Extracted', value: String(result.extracted_count) },
                  { label: 'Total Size', value: formatBytes(result.size_bytes) },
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
            title="Drop a PDF to extract pages"
            subtitle="Click pages to extract into one clean PDF or separate per-page files."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <div className="space-y-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Click pages to include in extraction ({selectedIds.length} selected).
          </div>
          <PageThumbnailGrid
            pdfDoc={pdfDoc}
            items={thumbs}
            selectedIds={selectedIds}
            selectable
            onItemClick={(_e, item) =>
              setSelectedIds((prev) =>
                prev.includes(item.id)
                  ? prev.filter((x) => x !== item.id)
                  : [...prev, item.id]
              )
            }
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

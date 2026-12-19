import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  FolderUp,
  Info,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { startPdfToPdfaJob } from '../../lib/convertFromClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

interface ComplianceCheckItem {
  check: string;
  passed: boolean;
  detail: string;
}

export const PdfToPdfaTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [embedMissingFonts, setEmbedMissingFonts] = useState(true);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc((prev) => {
        prev?.destroy();
        return null;
      });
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
        setPdfDoc((prev) => {
          prev?.destroy();
          return doc;
        });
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

  const handleConvert = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save PDF/A-2b Archive',
      defaultPath: `${stem}_PDFA2b.pdf`,
      filters: [{ name: 'PDF/A Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startPdfToPdfaJob({
        file_path: filePath,
        output_path: outPath,
        embed_missing_fonts: embedMissingFonts,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          compliance_checks: ComplianceCheckItem[];
          fonts_embedded: number;
          warnings: string[];
          fully_compliant: boolean;
          output_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="PDF to PDF/A-2b"
      subtitle="Convert PDFs into archival PDF/A-2b structure with sRGB ICC profile, XMP metadata, and embedded fonts."
      badgeText="Convert from PDF"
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
            {meta && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
                <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                  {meta.file_name}
                </div>
                <div className="mt-1 flex justify-between text-slate-500">
                  <span>{meta.page_count} page(s)</span>
                  <span>{formatBytes(meta.file_size_bytes)}</span>
                </div>
              </div>
            )}

            <label className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-xs dark:border-slate-800">
              <div>
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Embed Missing Standard Fonts
                </div>
                <div className="text-[11px] text-slate-500">
                  Substitutes standard PDF Base-14 fonts with licensed local TrueType streams.
                </div>
              </div>
              <input
                type="checkbox"
                checked={embedMissingFonts}
                onChange={(e) => setEmbedMissingFonts(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-indigo-600"
              />
            </label>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleConvert}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <Archive className="h-4 w-4" />
              {isRunning ? 'Converting to PDF/A-2b...' : 'Convert to PDF/A-2b'}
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

            {result && (
              <ResultSummaryCard
                title={
                  result.fully_compliant
                    ? 'PDF/A-2b Structural Check Passed'
                    : 'PDF/A-2b Saved with Warnings'
                }
                outputPath={result.output_path}
                metrics={[
                  { label: 'Fonts Embedded', value: String(result.fonts_embedded) },
                  { label: 'Output Size', value: formatBytes(result.output_bytes) },
                ]}
              >
                <div className="space-y-1.5">
                  {result.compliance_checks.map((c) => (
                    <div
                      key={c.check}
                      className="flex items-start gap-2 rounded-lg bg-white px-2.5 py-1.5 text-xs dark:bg-slate-900"
                    >
                      {c.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {c.check}
                        </div>
                        <div className="text-[11px] text-slate-500">{c.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>

                {result.warnings.length > 0 && (
                  <ul className="mt-2 space-y-1 rounded-lg bg-amber-50 p-2 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    {result.warnings.map((w, i) => (
                      <li key={i}>• {w}</li>
                    ))}
                  </ul>
                )}

                <p className="mt-2 flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Structural self-check (not a veraPDF certification).
                </p>
              </ResultSummaryCard>
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-2xl">
          <FileDropzone
            title="Drop PDF file to archive as PDF/A-2b"
            subtitle="Embeds sRGB ICC color profile, PDF/A XMP metadata, and font streams."
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              resetJob();
            }}
          />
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

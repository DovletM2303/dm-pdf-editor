import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderUp,
  Wrench,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  RawProbeResult,
  probeRawPdf,
  startRepairJob,
} from '../../lib/optimizeClient';
import { formatBytes } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';

export const RepairPdfTool: React.FC = () => {
  const setActivePdfPath = useAppStore((s) => s.setActivePdfPath);
  const setRoute = useAppStore((s) => s.setRoute);

  const [filePath, setFilePath] = useState<string | null>(null);
  const [probe, setProbe] = useState<RawProbeResult | null>(null);
  const [allowSalvage, setAllowSalvage] = useState(true);
  const [password, setPassword] = useState('');

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setProbe(null);
      return;
    }
    let cancelled = false;
    setError(null);
    probeRawPdf(filePath)
      .then((res) => {
        if (!cancelled) setProbe(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not probe file.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, setError]);

  const handleRepair = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const baseName = probe?.file_name.replace(/\.pdf$/i, '') ?? 'damaged';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Repaired PDF',
      defaultPath: `${baseName}_repaired.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startRepairJob({
        file_path: filePath,
        output_path: outPath,
        allow_page_salvage: allowSalvage,
        password: password || undefined,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          had_damage: boolean;
          recovered_pages: number;
          original_bytes: number;
          repaired_bytes: number;
          strategy_used: string;
          issues_detected: string[];
          repairs_applied: string[];
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Repair PDF"
      subtitle="Rebuild broken cross-reference (xref) tables, fix damaged streams, and salvage readable pages."
      badgeText="Optimize PDF"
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
            Choose Another File
          </button>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            <div className="space-y-2.5 text-xs">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={allowSalvage}
                  onChange={(e) => setAllowSalvage(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                />
                <span>Salvage readable pages if some page streams are corrupt</span>
              </label>

              <div>
                <label className="font-medium text-slate-600 dark:text-slate-300">
                  Password (if encrypted)
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Optional..."
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={isRunning || !probe}
              onClick={handleRepair}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Wrench className="h-4 w-4" />
              Repair & Save PDF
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
                title="PDF Repaired & Verified"
                subtitle={`Strategy: ${result.strategy_used}`}
                outputPath={result.output_path}
                metrics={[
                  { label: 'Recovered Pages', value: String(result.recovered_pages) },
                  { label: 'Repaired Size', value: formatBytes(result.repaired_bytes) },
                ]}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActivePdfPath(result.output_path);
                    setRoute({ view: 'inspector' });
                  }}
                  className="w-full rounded-lg border border-indigo-200 bg-indigo-50 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-300"
                >
                  Open Repaired PDF in Workspace
                </button>
              </ResultSummaryCard>
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-xl">
          <FileDropzone
            title="Drop a damaged or unreadable PDF"
            subtitle="Uses safe raw binary probing (no viewer pre-load crash) + dual QPDF & PyMuPDF repair."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : (
        <div className="mx-auto max-w-2xl space-y-4">
          {probe && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {probe.file_name}
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Size: {formatBytes(probe.file_size_bytes)} • Header:{' '}
                    {probe.has_pdf_header ? '%PDF- present' : 'Missing %PDF- header'}
                  </p>
                </div>
                {probe.strict_valid ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Strict Check Passed
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Structural Damage Detected
                  </span>
                )}
              </div>

              {probe.strict_error && (
                <div className="mt-3 rounded-xl bg-slate-50 p-3 font-mono text-[11px] text-slate-700 dark:bg-slate-950 dark:text-slate-300">
                  {probe.strict_error}
                </div>
              )}
            </div>
          )}

          {result && (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-card dark:border-slate-800 dark:bg-slate-900">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Diagnostic Repair Log
              </h4>
              <div className="mt-3 space-y-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    Issues Detected
                  </div>
                  <ul className="mt-1 space-y-1 text-slate-600 dark:text-slate-400">
                    {result.issues_detected.map((item, i) => (
                      <li key={i}>• {item}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                    Repairs Applied
                  </div>
                  <ul className="mt-1 space-y-1 text-slate-600 dark:text-slate-400">
                    {result.repairs_applied.map((item, i) => (
                      <li key={i}>✓ {item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

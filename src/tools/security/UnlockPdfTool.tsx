import React, { useEffect, useState } from 'react';
import { FolderUp, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { useJobRunner } from '../../hooks/useJobRunner';
import { formatBytes } from '../../lib/pdfLoader';
import {
  SecurityProbeResult,
  probePdfSecurity,
  startUnlockJob,
} from '../../lib/securityClient';
import { useAppStore } from '../../store/useAppStore';

export const UnlockPdfTool: React.FC = () => {
  const setActivePdfPath = useAppStore((s) => s.setActivePdfPath);
  const setRoute = useAppStore((s) => s.setRoute);

  const [filePath, setFilePath] = useState<string | null>(null);
  const [probe, setProbe] = useState<SecurityProbeResult | null>(null);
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
    probePdfSecurity(filePath)
      .then((res) => {
        if (!cancelled) setProbe(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to inspect PDF.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, setError]);

  const handleUnlock = async () => {
    if (!filePath || !window.dmPdfApi) return;
    if (probe?.needs_open_password && !password) {
      setError('Enter the document password before unlocking.');
      return;
    }
    const baseName = probe?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Unlocked PDF',
      defaultPath: `${baseName}_unlocked.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startUnlockJob({
        file_path: filePath,
        output_path: outPath,
        password: password || undefined,
      })
    );
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          was_encrypted: boolean;
          page_count: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Unlock PDF"
      subtitle="Remove open passwords and print/copy/edit restrictions when authorized."
      badgeText="PDF Security"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              setPassword('');
              resetJob();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FolderUp className="h-3.5 w-3.5" />
            Choose Another PDF
          </button>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            {probe?.needs_open_password && (
              <div>
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Document Password
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter PDF password..."
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            )}

            <button
              type="button"
              disabled={isRunning || !probe}
              onClick={handleUnlock}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Unlock className="h-4 w-4" />
              Unlock & Save PDF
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
                title="PDF Unlocked"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Pages', value: String(result.page_count) },
                  { label: 'Size', value: formatBytes(result.size_bytes) },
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
                  Open Unlocked PDF in Workspace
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
            title="Drop a password-protected or restricted PDF"
            subtitle="Safely probes encryption status without pre-load errors."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : (
        <div className="mx-auto max-w-xl">
          {probe && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-card dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {probe.file_name}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    {formatBytes(probe.file_size_bytes)}
                    {probe.page_count > 0 ? ` • ${probe.page_count} pages` : ''}
                  </p>
                </div>
                {probe.is_encrypted ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                    <Lock className="h-3.5 w-3.5" />
                    {probe.needs_open_password
                      ? 'Open Password Required'
                      : `Owner-Restricted (${probe.encryption_bits}-bit)`}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Not Encrypted
                  </span>
                )}
              </div>

              <p className="mt-4 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                {probe.needs_open_password
                  ? 'This PDF is encrypted with an open password. Enter the authorized password on the right to produce an unrestricted copy.'
                  : probe.is_encrypted
                  ? 'This PDF opens without a user password, but has owner permission restrictions (e.g., copy/print/edit locks). Click Unlock on the right to strip them.'
                  : 'This document is already unlocked and has no encryption restrictions.'}
              </p>
            </div>
          )}
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

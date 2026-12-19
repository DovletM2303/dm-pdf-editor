import React from 'react';
import { AlertCircle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { JobSnapshot } from '../../types';

interface JobProgressDrawerProps {
  job: JobSnapshot | null;
  onCancel?: (jobId: string) => void;
  onDismiss?: () => void;
}

export const JobProgressDrawer: React.FC<JobProgressDrawerProps> = ({
  job,
  onCancel,
  onDismiss,
}) => {
  const { t } = useI18n();
  if (!job) {
    return null;
  }

  const isRunning = job.status === 'queued' || job.status === 'running';
  const isDone = job.status === 'completed';
  const isCancelled = job.status === 'cancelled';
  const isFailed = job.status === 'failed';

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-card dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {isRunning && (
            <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" />
          )}
          {isDone && (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          )}
          {isCancelled && (
            <XCircle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          )}
          {isFailed && (
            <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
          )}
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {job.message}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400">
            {job.progress}%
          </span>
          {isRunning && onCancel && (
            <button
              type="button"
              onClick={() => onCancel(job.job_id)}
              className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 transition hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/50"
            >
              {t('job.cancel')}
            </button>
          )}
          {!isRunning && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              {t('job.dismiss')}
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div
          className={`h-full rounded-full transition-all duration-200 ${
            isFailed
              ? 'bg-rose-500'
              : isCancelled
              ? 'bg-amber-500'
              : isDone
              ? 'bg-emerald-500'
              : 'bg-indigo-600'
          }`}
          style={{ width: `${Math.max(4, job.progress)}%` }}
        />
      </div>

      {isFailed && job.error && (
        <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
          {job.error}
        </p>
      )}
    </div>
  );
};

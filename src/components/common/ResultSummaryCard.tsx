import React from 'react';
import { CheckCircle2, ExternalLink, FolderOpen } from 'lucide-react';
import { useI18n } from '../../lib/i18n';

interface ResultMetric {
  label: string;
  value: string;
}

interface ResultSummaryCardProps {
  title: string;
  subtitle?: string;
  outputPath?: string;
  metrics?: ResultMetric[];
  children?: React.ReactNode;
}

export const ResultSummaryCard: React.FC<ResultSummaryCardProps> = ({
  title,
  subtitle,
  outputPath,
  metrics = [],
  children,
}) => {
  const { t } = useI18n();
  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/20">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </h4>
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                {subtitle}
              </p>
            )}
          </div>
        </div>
      </div>

      {metrics.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          {metrics.map((m) => (
            <div
              key={m.label}
              className="rounded-lg border border-slate-200/80 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {m.label}
              </div>
              <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                {m.value}
              </div>
            </div>
          ))}
        </div>
      )}

      {children && <div className="mt-3">{children}</div>}

      {outputPath && window.dmPdfApi && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => window.dmPdfApi?.showItemInFolder(outputPath)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {t('result.showInFolder')}
          </button>
          <button
            type="button"
            onClick={() => window.dmPdfApi?.openPath(outputPath)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t('result.openFile')}
          </button>
        </div>
      )}
    </div>
  );
};

import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { useAppStore } from '../../store/useAppStore';

interface ToolWorkspaceLayoutProps {
  title: string;
  subtitle: string;
  badgeText?: string;
  headerActions?: React.ReactNode;
  sidebar?: React.ReactNode;
  children: React.ReactNode;
}

export const ToolWorkspaceLayout: React.FC<ToolWorkspaceLayoutProps> = ({
  title,
  subtitle,
  badgeText,
  headerActions,
  sidebar,
  children,
}) => {
  const route = useAppStore((s) => s.route);
  const setRoute = useAppStore((s) => s.setRoute);
  const { t, translateHeader } = useI18n();
  const activeToolId = route.view === 'tool' ? route.toolId : undefined;
  const resolved = translateHeader(activeToolId, title, subtitle, badgeText);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-50/50 dark:bg-slate-950">
      {/* Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/95 px-5 dark:border-slate-800/80 dark:bg-slate-950">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setRoute({ view: 'dashboard', categoryFilter: 'all' })}
            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:border-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            title={t('app.backToAllTools')}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                {resolved.title}
              </h1>
              {resolved.badgeText && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {resolved.badgeText}
                </span>
              )}
            </div>
            <p className="truncate text-[11.5px] text-slate-500 dark:text-slate-400">
              {resolved.subtitle}
            </p>
          </div>
        </div>
        {headerActions && (
          <div className="flex shrink-0 items-center gap-2">{headerActions}</div>
        )}
      </header>

      {/* Main Content + Right Controls Panel */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="min-w-0 flex-1 overflow-y-auto p-5">{children}</div>
        {sidebar && (
          <aside className="w-80 shrink-0 overflow-y-auto border-l border-slate-200/80 bg-white p-4 dark:border-slate-800/80 dark:bg-slate-900">
            {sidebar}
          </aside>
        )}
      </div>
    </div>
  );
};

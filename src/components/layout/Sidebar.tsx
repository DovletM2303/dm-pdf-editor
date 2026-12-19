import React from 'react';
import {
  Cloud,
  FileSearch,
  HardDrive,
  Home,
  Moon,
  Search,
  Settings,
  Star,
  Sun,
} from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { TOOL_CATEGORIES, TOOL_REGISTRY } from '../../lib/toolRegistry';
import { useAppStore } from '../../store/useAppStore';
import { BrandLogo } from '../common/BrandLogo';

interface SidebarProps {
  engineReady: boolean;
  engineVersion: string;
  onOpenPalette?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  engineReady,
  onOpenPalette,
}) => {
  const route = useAppStore((s) => s.route);
  const setRoute = useAppStore((s) => s.setRoute);
  const favorites = useAppStore((s) => s.favorites);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const { t, categoryLabel } = useI18n();

  const cloudActive =
    settings.aiMode === 'hybrid' &&
    settings.cloudConsentGranted &&
    settings.cloudApiKey.trim().length > 0;

  return (
    <aside className="flex h-full w-56 shrink-0 flex-col border-r border-slate-200/80 bg-slate-50/70 dark:border-slate-800/80 dark:bg-slate-950">
      {/* Compact Brand Header */}
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-slate-200/80 px-4 dark:border-slate-800/80">
        <BrandLogo className="h-7 w-7 shrink-0" />
        <span className="truncate text-[14px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          DM PDF Editor
        </span>
      </div>

      {/* Quick Jump Trigger */}
      {onOpenPalette && (
        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={onOpenPalette}
            aria-label={t('sidebar.searchAria')}
            className="flex h-8 w-full items-center justify-between rounded-lg border border-slate-200/90 bg-white px-2.5 text-xs text-slate-500 transition hover:border-slate-300 hover:text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200"
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5 text-slate-400" />
              {t('sidebar.search')}
            </span>
            <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
              Ctrl+K
            </kbd>
          </button>
        </div>
      )}

      {/* Primary Navigation */}
      <nav aria-label={t('sidebar.navAria')} className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-3">
        <button
          type="button"
          onClick={() => setRoute({ view: 'dashboard', categoryFilter: 'all' })}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
            route.view === 'dashboard' && route.categoryFilter === 'all'
              ? 'bg-indigo-500/10 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300'
              : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
          }`}
        >
          <Home className="h-4 w-4 shrink-0" />
          {t('sidebar.allTools')}
        </button>

        <button
          type="button"
          onClick={() => setRoute({ view: 'inspector' })}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
            route.view === 'inspector'
              ? 'bg-indigo-500/10 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300'
              : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
          }`}
        >
          <FileSearch className="h-4 w-4 shrink-0" />
          {t('sidebar.inspectPdf')}
        </button>

        <button
          type="button"
          onClick={() => setRoute({ view: 'dashboard', categoryFilter: 'favorites' })}
          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors ${
            route.view === 'dashboard' && route.categoryFilter === 'favorites'
              ? 'bg-indigo-500/10 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300'
              : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Star className="h-4 w-4 shrink-0" />
            {t('sidebar.favorites')}
          </span>
          {favorites.length > 0 && (
            <span className="text-[11px] font-normal text-slate-400 dark:text-slate-500">
              {favorites.length}
            </span>
          )}
        </button>

        <div className="px-2.5 pb-1 pt-4 text-[11px] font-medium text-slate-400 dark:text-slate-500">
          {t('sidebar.categories')}
        </div>

        {TOOL_CATEGORIES.map((cat) => {
          const isActive =
            route.view === 'dashboard' && route.categoryFilter === cat.id;
          const count = TOOL_REGISTRY.filter((tItem) => tItem.category === cat.id).length;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() =>
                setRoute({ view: 'dashboard', categoryFilter: cat.id })
              }
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] transition-colors ${
                isActive
                  ? 'bg-slate-200/70 font-medium text-slate-950 dark:bg-slate-800 dark:text-white'
                  : 'text-slate-600 hover:bg-slate-200/40 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${cat.iconBg}`} />
                <span className="truncate">{categoryLabel(cat.id)}</span>
              </span>
              <span className="text-[11px] text-slate-400 dark:text-slate-600">
                {count}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Quiet Utility Footer */}
      <div className="border-t border-slate-200/80 px-3 py-2.5 dark:border-slate-800/80">
        {!engineReady && (
          <div className="mb-2 flex items-center gap-1.5 px-1 text-[11px] text-amber-600 dark:text-amber-400">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
            {t('sidebar.startingEngine')}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title={t('sidebar.aiPrivacyTitle')}
            className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            {cloudActive ? (
              <Cloud className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
            ) : (
              <HardDrive className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
            )}
            <span className="truncate">
              {cloudActive ? t('sidebar.hybridAi') : t('sidebar.offline')}
            </span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t('sidebar.themeAria')}
              title={
                settings.theme === 'dark'
                  ? t('sidebar.themeToLight')
                  : t('sidebar.themeToDark')
              }
              onClick={() =>
                updateSettings({
                  theme: settings.theme === 'dark' ? 'light' : 'dark',
                })
              }
              className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              {settings.theme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              aria-label={t('sidebar.settingsAria')}
              title={t('sidebar.settingsTitle')}
              onClick={() => setSettingsOpen(true)}
              className="rounded-md p-1.5 text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};

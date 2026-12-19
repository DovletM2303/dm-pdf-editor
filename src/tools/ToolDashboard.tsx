import React from 'react';
import { FileSearch, FileText, Search, Star, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { formatBytes } from '../lib/pdfLoader';
import { getToolIcon } from '../lib/toolIcons';
import {
  TOOL_CATEGORIES,
  TOOL_REGISTRY,
  getCategoryMeta,
} from '../lib/toolRegistry';
import { useAppStore } from '../store/useAppStore';

export const ToolDashboard: React.FC = () => {
  const route = useAppStore((s) => s.route);
  const setRoute = useAppStore((s) => s.setRoute);
  const searchQuery = useAppStore((s) => s.searchQuery);
  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  const favorites = useAppStore((s) => s.favorites);
  const toggleFavorite = useAppStore((s) => s.toggleFavorite);
  const recentFiles = useAppStore((s) => s.recentFiles);
  const setActivePdfPath = useAppStore((s) => s.setActivePdfPath);
  const { t, categoryLabel, toolText, toolMatchesQuery } = useI18n();

  const activeCategory =
    route.view === 'dashboard' ? route.categoryFilter : 'all';

  const normalizedQuery = searchQuery.trim();

  const filteredTools = TOOL_REGISTRY.filter((tool) => {
    if (activeCategory === 'favorites' && !favorites.includes(tool.id)) {
      return false;
    }
    if (
      activeCategory !== 'all' &&
      activeCategory !== 'favorites' &&
      tool.category !== activeCategory
    ) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    return toolMatchesQuery(tool, normalizedQuery);
  });

  const viewTitle = normalizedQuery
    ? t('dashboard.searchCount', { count: filteredTools.length })
    : activeCategory === 'all'
    ? t('sidebar.allTools')
    : activeCategory === 'favorites'
    ? t('sidebar.favorites')
    : categoryLabel(activeCategory);

  const categoriesToRender =
    activeCategory === 'all' && !normalizedQuery
      ? TOOL_CATEGORIES.map((c) => ({ id: c.id, label: categoryLabel(c.id) }))
      : [{ id: activeCategory, label: viewTitle }];

  const handleOpenPdfWorkspace = async () => {
    if (!window.dmPdfApi) {
      setRoute({ view: 'inspector' });
      return;
    }
    const paths = await window.dmPdfApi.openFiles({
      title: t('dashboard.openPdfDialogTitle'),
      multiple: false,
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (paths.length > 0) {
      setActivePdfPath(paths[0]);
      setRoute({ view: 'inspector' });
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-50/50 dark:bg-slate-950">
      {/* Compact Sticky Top Toolbar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200/80 bg-white/90 px-6 backdrop-blur dark:border-slate-800/80 dark:bg-slate-950/90">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {viewTitle}
          </h1>
          {!normalizedQuery && (
            <span className="text-xs text-slate-400 dark:text-slate-500">
              {filteredTools.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('dashboard.filterPlaceholder')}
              aria-label={t('dashboard.filterAria')}
              className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/80 pl-8 pr-7 text-xs text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100 dark:focus:bg-slate-900"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={t('dashboard.clearSearch')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleOpenPdfWorkspace}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 text-xs font-medium text-white transition hover:bg-indigo-500"
          >
            <FileSearch className="h-3.5 w-3.5" />
            {t('dashboard.openPdf')}
          </button>
        </div>
      </header>

      {/* Scrollable Workspace Body */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {/* Recent Documents Strip */}
        {recentFiles.length > 0 && activeCategory === 'all' && !normalizedQuery && (
          <section className="mb-6">
            <h2 className="mb-2 text-[12px] font-semibold text-slate-500 dark:text-slate-400">
              {t('dashboard.recentDocuments')}
            </h2>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {recentFiles.slice(0, 4).map((file) => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => {
                    setActivePdfPath(file.path);
                    setRoute({ view: 'inspector' });
                  }}
                  className="flex items-center gap-2.5 rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-left transition-colors hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-800/90 dark:bg-slate-900/70 dark:hover:border-slate-700 dark:hover:bg-slate-800/80"
                >
                  <FileText className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                      {file.name}
                    </div>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500">
                      {t('dashboard.pagesCount', { count: file.pageCount })} · {formatBytes(file.sizeBytes)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Tool Categories Grid */}
        <div className="space-y-6 pb-8">
          {categoriesToRender.map((catSection) => {
            const sectionTools =
              activeCategory === 'all' && !normalizedQuery
                ? filteredTools.filter((item) => item.category === catSection.id)
                : filteredTools;

            if (sectionTools.length === 0) {
              return null;
            }

            return (
              <section key={catSection.id}>
                {activeCategory === 'all' && !normalizedQuery && (
                  <h2 className="mb-2.5 text-[12px] font-semibold text-slate-500 dark:text-slate-400">
                    {catSection.label}
                  </h2>
                )}

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {sectionTools.map((tool) => {
                    const cat = getCategoryMeta(tool.category);
                    const Icon = getToolIcon(tool.id);
                    const isFav = favorites.includes(tool.id);
                    const text = toolText(tool);

                    return (
                      <div
                        key={tool.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setRoute({ view: 'tool', toolId: tool.id })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setRoute({ view: 'tool', toolId: tool.id });
                          }
                        }}
                        className="group relative flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200/80 bg-white px-3.5 py-3 transition-colors hover:border-slate-300 hover:bg-slate-50/70 dark:border-slate-800/90 dark:bg-slate-900/70 dark:hover:border-slate-700 dark:hover:bg-slate-800/80"
                      >
                        <div
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${cat.accentBg} ${cat.accentText}`}
                        >
                          <Icon className="h-[18px] w-[18px]" strokeWidth={1.85} />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13.5px] font-semibold text-slate-800 dark:text-slate-100">
                            {text.name}
                          </div>
                          <div className="truncate text-[12px] text-slate-500 dark:text-slate-400">
                            {text.description}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFavorite(tool.id);
                          }}
                          aria-label={
                            isFav
                              ? `${t('dashboard.unpinFavorite')}: ${text.name}`
                              : `${t('dashboard.pinFavorite')}: ${text.name}`
                          }
                          title={
                            isFav
                              ? t('dashboard.unpinFavorite')
                              : t('dashboard.pinFavorite')
                          }
                          className={`shrink-0 rounded-md p-1 transition ${
                            isFav
                              ? 'text-amber-500'
                              : 'text-slate-300 opacity-0 group-hover:opacity-100 hover:text-amber-500 dark:text-slate-600'
                          }`}
                        >
                          <Star
                            className="h-3.5 w-3.5"
                            fill={isFav ? 'currentColor' : 'none'}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {filteredTools.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white px-6 py-12 text-center dark:border-slate-800 dark:bg-slate-900/50">
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                {activeCategory === 'favorites' && !normalizedQuery
                  ? t('dashboard.emptyFavorites')
                  : t('dashboard.emptySearch', { query: searchQuery })}
              </p>
              {normalizedQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="mt-3 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  {t('dashboard.clearFilter')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

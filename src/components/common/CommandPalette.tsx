import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  FileSearch,
  FolderOpen,
  Home,
  Moon,
  Search,
  Settings,
  Star,
  Sun,
} from 'lucide-react';
import { TOOL_TR, useI18n } from '../../lib/i18n';
import { getToolIcon } from '../../lib/toolIcons';
import { TOOL_REGISTRY, getCategoryMeta } from '../../lib/toolRegistry';
import { useAppStore } from '../../store/useAppStore';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenPdfFile: () => void;
}

interface PaletteItem {
  id: string;
  toolId?: string;
  accentBg?: string;
  accentText?: string;
  label: string;
  subtitle: string;
  badge: string;
  keywords: string;
  shortcut?: string;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onOpenPdfFile,
}) => {
  const setRoute = useAppStore((s) => s.setRoute);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const { t, categoryLabel, toolText } = useI18n();

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const allItems: PaletteItem[] = useMemo(() => {
    const actions: PaletteItem[] = [
      {
        id: 'action-open-pdf',
        label: t('palette.action.openPdf'),
        subtitle: t('palette.action.openPdfSub'),
        badge: t('palette.badge.action'),
        keywords: 'open file browse inspect aç dosya seç pdf incele',
        shortcut: 'Ctrl+O',
        run: () => {
          onClose();
          onOpenPdfFile();
        },
      },
      {
        id: 'action-all-tools',
        label: t('palette.action.allTools'),
        subtitle: t('palette.action.allToolsSub'),
        badge: t('palette.badge.view'),
        keywords: 'home dashboard catalog tools tüm araçlar ana sayfa',
        run: () => {
          setRoute({ view: 'dashboard', categoryFilter: 'all' });
          onClose();
        },
      },
      {
        id: 'action-inspector',
        label: t('palette.action.inspect'),
        subtitle: t('palette.action.inspectSub'),
        badge: t('palette.badge.view'),
        keywords: 'xray inspect metadata preview incele üstveri katman',
        run: () => {
          setRoute({ view: 'inspector' });
          onClose();
        },
      },
      {
        id: 'action-favorites',
        label: t('palette.action.favorites'),
        subtitle: t('palette.action.favoritesSub'),
        badge: t('palette.badge.view'),
        keywords: 'favorites starred pinned favoriler yıldız sabit',
        run: () => {
          setRoute({ view: 'dashboard', categoryFilter: 'favorites' });
          onClose();
        },
      },
      {
        id: 'action-toggle-theme',
        label:
          settings.theme === 'dark'
            ? t('palette.action.toLight')
            : t('palette.action.toDark'),
        subtitle: t('palette.action.themeSub'),
        badge: t('palette.badge.theme'),
        keywords: 'theme dark light palette mode tema koyu açık görünüm',
        shortcut: 'Alt+D',
        run: () => {
          updateSettings({
            theme: settings.theme === 'dark' ? 'light' : 'dark',
          });
          onClose();
        },
      },
      {
        id: 'action-settings',
        label: t('palette.action.settings'),
        subtitle: t('palette.action.settingsSub'),
        badge: t('palette.badge.settings'),
        keywords: 'settings ai privacy cloud api key ollama ayarlar dil türkçe',
        shortcut: 'Ctrl+,',
        run: () => {
          onClose();
          setSettingsOpen(true);
        },
      },
    ];

    const toolItems: PaletteItem[] = TOOL_REGISTRY.map((tool) => {
      const cat = getCategoryMeta(tool.category);
      const text = toolText(tool);
      const catText = categoryLabel(tool.category);
      const trMeta = TOOL_TR[tool.id];
      return {
        id: `tool-${tool.id}`,
        toolId: tool.id,
        accentBg: cat.accentBg,
        accentText: cat.accentText,
        label: text.name,
        subtitle: text.description,
        badge: catText,
        keywords: [
          tool.name,
          tool.description,
          tool.id,
          cat.label,
          ...tool.keywords,
          ...(trMeta ? [trMeta.name, trMeta.description, ...trMeta.keywords] : []),
        ].join(' '),
        run: () => {
          setRoute({ view: 'tool', toolId: tool.id });
          onClose();
        },
      };
    });

    return [...actions, ...toolItems];
  }, [
    categoryLabel,
    onClose,
    onOpenPdfFile,
    setRoute,
    setSettingsOpen,
    settings.theme,
    t,
    toolText,
    updateSettings,
  ]);

  const filtered = useMemo(() => {
    const tokens = query
      .trim()
      .toLocaleLowerCase('tr-TR')
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) {
      return allItems.slice(0, 14);
    }
    return allItems
      .filter((item) => {
        const hay = `${item.label} ${item.subtitle} ${item.badge} ${item.keywords}`.toLocaleLowerCase('tr-TR');
        return tokens.every((tok) => hay.includes(tok));
      })
      .slice(0, 16);
  }, [allItems, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (selectedIndex >= filtered.length) {
      setSelectedIndex(0);
    }
  }, [filtered.length, selectedIndex]);

  if (!open) {
    return null;
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
      );
      return;
    }
    if (e.key === 'Enter' && filtered[selectedIndex]) {
      e.preventDefault();
      filtered[selectedIndex].run();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 px-4 pt-20 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={t('palette.aria')}
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <Search className="h-4 w-4 shrink-0 text-indigo-500" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder={t('palette.placeholder')}
            aria-label={t('palette.inputAria')}
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
          />
          <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('palette.empty', { query })}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selectedIndex;
              const ToolIcon = item.toolId ? getToolIcon(item.toolId) : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={item.run}
                  className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition ${
                    active
                      ? 'bg-indigo-50 text-indigo-950 dark:bg-indigo-950/70 dark:text-indigo-100'
                      : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs ${
                        active
                          ? 'bg-indigo-600 text-white'
                          : item.accentBg && item.accentText
                          ? `${item.accentBg} ${item.accentText}`
                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {item.id === 'action-open-pdf' ? (
                        <FolderOpen className="h-3.5 w-3.5" />
                      ) : item.id === 'action-all-tools' ? (
                        <Home className="h-3.5 w-3.5" />
                      ) : item.id === 'action-inspector' ? (
                        <FileSearch className="h-3.5 w-3.5" />
                      ) : item.id === 'action-favorites' ? (
                        <Star className="h-3.5 w-3.5" />
                      ) : item.id === 'action-toggle-theme' ? (
                        settings.theme === 'dark' ? (
                          <Sun className="h-3.5 w-3.5" />
                        ) : (
                          <Moon className="h-3.5 w-3.5" />
                        )
                      ) : item.id === 'action-settings' ? (
                        <Settings className="h-3.5 w-3.5" />
                      ) : ToolIcon ? (
                        <ToolIcon className="h-3.5 w-3.5" />
                      ) : null}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold">{item.label}</div>
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {item.badge}
                    </span>
                    {item.shortcut ? (
                      <kbd className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:text-slate-400">
                        {item.shortcut}
                      </kbd>
                    ) : (
                      active && <ArrowRight className="h-3.5 w-3.5 text-indigo-500" />
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
          <span>{t('palette.footerNav')}</span>
          <span>{t('palette.footerShortcuts')}</span>
        </div>
      </div>
    </div>
  );
};

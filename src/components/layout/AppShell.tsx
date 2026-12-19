import React, { useCallback, useEffect, useState } from 'react';
import { checkEngineHealth } from '../../lib/engineClient';
import { translateKey } from '../../lib/i18n';
import { useAppStore } from '../../store/useAppStore';
import { CommandPalette } from '../common/CommandPalette';
import { SettingsModal } from '../common/SettingsModal';
import { Sidebar } from './Sidebar';

interface AppShellProps {
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const theme = useAppStore((s) => s.settings.theme);
  const language = useAppStore((s) => s.settings.language ?? 'en');
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setRoute = useAppStore((s) => s.setRoute);
  const setActivePdfPath = useAppStore((s) => s.setActivePdfPath);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);

  const [engineReady, setEngineReady] = useState(false);
  const [engineVersion, setEngineVersion] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(false);

  const handleOpenPdfFile = useCallback(async () => {
    const picked = await window.dmPdfApi?.openFiles({
      title: translateKey(language, 'app.openPdfDocTitle'),
      multiple: false,
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (picked && picked.length > 0) {
      setActivePdfPath(picked[0]);
      setRoute({ view: 'inspector' });
    }
  }, [language, setActivePdfPath, setRoute]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = language;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme, language]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const ctrlOrMeta = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (ctrlOrMeta && key === 'k') {
        event.preventDefault();
        setSettingsOpen(false);
        setPaletteOpen((prev) => !prev);
        return;
      }

      if (ctrlOrMeta && key === 'o') {
        event.preventDefault();
        setPaletteOpen(false);
        void handleOpenPdfFile();
        return;
      }

      if (ctrlOrMeta && event.key === ',') {
        event.preventDefault();
        setPaletteOpen(false);
        setSettingsOpen(true);
        return;
      }

      if (event.altKey && key === 'd') {
        event.preventDefault();
        updateSettings({ theme: theme === 'dark' ? 'light' : 'dark' });
        return;
      }

      if (event.key === 'Escape') {
        if (paletteOpen) {
          event.preventDefault();
          setPaletteOpen(false);
        } else if (settingsOpen) {
          event.preventDefault();
          setSettingsOpen(false);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleOpenPdfFile, paletteOpen, setSettingsOpen, settingsOpen, theme, updateSettings]);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const res = await checkEngineHealth();
        if (active && res.status === 'ok') {
          setEngineReady(true);
          setEngineVersion(res.python_version);
        }
      } catch {
        if (active) {
          setTimeout(poll, 250);
        }
      }
    };
    poll();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar
        engineReady={engineReady}
        engineVersion={engineVersion}
        onOpenPalette={() => setPaletteOpen(true)}
      />
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden" tabIndex={-1}>
        {children}
      </main>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenPdfFile={() => void handleOpenPdfFile()}
      />
      <SettingsModal />
    </div>
  );
};

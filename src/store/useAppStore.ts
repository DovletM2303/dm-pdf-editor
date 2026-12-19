import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { AppSettings, RecentFileEntry, ToolCategoryId } from '../types';

export type ActiveRoute =
  | { view: 'dashboard'; categoryFilter: ToolCategoryId | 'all' | 'favorites' }
  | { view: 'inspector' }
  | { view: 'tool'; toolId: string };

interface AppStoreState {
  route: ActiveRoute;
  searchQuery: string;
  activePdfPath: string | null;
  favorites: string[];
  recentFiles: RecentFileEntry[];
  settings: AppSettings;
  settingsOpen: boolean;

  setRoute: (route: ActiveRoute) => void;
  setSearchQuery: (q: string) => void;
  setActivePdfPath: (path: string | null) => void;
  toggleFavorite: (toolId: string) => void;
  addRecentFile: (entry: RecentFileEntry) => void;
  updateSettings: (partial: Partial<AppSettings>) => void;
  setSettingsOpen: (open: boolean) => void;
}

export const useAppStore = create<AppStoreState>()(
  persist(
    (set) => ({
      route: { view: 'dashboard', categoryFilter: 'all' },
      searchQuery: '',
      activePdfPath: null,
      favorites: ['merge-pdf', 'compress-pdf', 'edit-pdf', 'math-ocr-latex'],
      recentFiles: [],
      settingsOpen: false,
      settings: {
        language: 'en',
        theme: 'light',
        aiMode: 'offline',
        preferredWebAi: 'gemini',
        cloudConsentGranted: false,
        cloudProvider: 'gemini',
        cloudApiKey: '',
        cloudModel: 'gemini-2.5-flash',
        ollamaBaseUrl: 'http://127.0.0.1:11434',
        ollamaModel: 'gemma4:e4b',
        defaultOutputDir: '',
      },

      setRoute: (route) => set({ route }),
      setSearchQuery: (searchQuery) => set({ searchQuery }),
      setActivePdfPath: (activePdfPath) => set({ activePdfPath }),
      toggleFavorite: (toolId) =>
        set((state) => ({
          favorites: state.favorites.includes(toolId)
            ? state.favorites.filter((id) => id !== toolId)
            : [...state.favorites, toolId],
        })),
      addRecentFile: (entry) =>
        set((state) => ({
          recentFiles: [
            entry,
            ...state.recentFiles.filter((f) => f.path !== entry.path),
          ].slice(0, 8),
        })),
      updateSettings: (partial) =>
        set((state) => ({
          settings: { ...state.settings, ...partial },
        })),
      setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
    }),
    {
      name: 'dm-pdf-editor-store-v1',
      version: 4,
      migrate: (persistedState: unknown) => {
        const st = persistedState as
          | {
              settings?: {
                language?: string;
                ollamaModel?: string;
                preferredWebAi?: string;
              };
            }
          | undefined;
        if (st?.settings) {
          if (st.settings.language !== 'en' && st.settings.language !== 'tr') {
            st.settings.language = 'en';
          }
          if (
            !st.settings.ollamaModel ||
            st.settings.ollamaModel === 'llama3.2' ||
            st.settings.ollamaModel === 'llama3.2-vision'
          ) {
            st.settings.ollamaModel = 'gemma4:e4b';
          }
          if (
            st.settings.preferredWebAi !== 'gemini' &&
            st.settings.preferredWebAi !== 'claude' &&
            st.settings.preferredWebAi !== 'chatgpt'
          ) {
            st.settings.preferredWebAi = 'gemini';
          }
        }
        return persistedState as AppStoreState;
      },
      partialize: (state) => ({
        favorites: state.favorites,
        recentFiles: state.recentFiles,
        settings: state.settings,
      }),
    }
  )
);

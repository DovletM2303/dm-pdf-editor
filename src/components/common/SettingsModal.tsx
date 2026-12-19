import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { useAppStore } from '../../store/useAppStore';
import { AppLanguage, CloudProvider, WebSubscriptionService } from '../../types';

const SUGGESTED_OLLAMA_MODELS = [
  'gemma4:e4b',
  'gemma4:e2b',
  'gemma4:26b',
  'gemma4:31b',
];

const DEFAULT_CLOUD_MODELS: Record<CloudProvider, string> = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  anthropic: 'claude-sonnet-4-5',
  openrouter: 'openai/gpt-4o-mini',
};

export const SettingsModal: React.FC = () => {
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const { t } = useI18n();

  const [ollamaStatus, setOllamaStatus] = useState<string | null>(null);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);

  if (!settingsOpen) {
    return null;
  }

  const handlePickOutputFolder = async () => {
    const dir = await window.dmPdfApi?.pickDirectory(t('settings.selectFolderTitle'));
    if (dir) {
      updateSettings({ defaultOutputDir: dir });
    }
  };

  const handleTestOllama = async () => {
    setOllamaStatus(t('settings.checking'));
    try {
      const base = settings.ollamaBaseUrl.replace(/\/+$/, '');
      const res = await fetch(`${base}/api/tags`);
      if (!res.ok) {
        setOllamaStatus(`HTTP ${res.status}`);
        return;
      }
      const data = (await res.json()) as { models?: { name: string }[] };
      const names = (data.models ?? []).map((m) => m.name).filter(Boolean);
      setDiscoveredModels(names);
      setOllamaStatus(
        names.length > 0
          ? t('settings.ollamaConnectedCount', { count: names.length })
          : t('settings.ollamaConnectedEmpty')
      );
    } catch {
      setOllamaStatus(t('settings.ollamaNotRunning'));
    }
  };

  const modelSuggestions = Array.from(
    new Set([...discoveredModels, ...SUGGESTED_OLLAMA_MODELS])
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={t('settings.title')}
      onClick={() => setSettingsOpen(false)}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Minimal Header */}
        <div className="flex h-12 items-center justify-between border-b border-slate-200/80 px-5 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t('settings.title')}
          </h2>
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            aria-label={t('settings.closeAria')}
            className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Clean Horizontal Setting Rows */}
        <div className="max-h-[76vh] divide-y divide-slate-100 overflow-y-auto px-5 dark:divide-slate-800/80">
          {/* Language */}
          <div className="flex items-center justify-between gap-4 py-4">
            <div>
              <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                {t('settings.language')}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('settings.languageDesc')}
              </div>
            </div>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {(
                [
                  { id: 'en', label: 'English' },
                  { id: 'tr', label: 'Türkçe' },
                ] as { id: AppLanguage; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    updateSettings({ language: item.id });
                    setOllamaStatus(null);
                  }}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                    (settings.language ?? 'en') === item.id
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Theme */}
          <div className="flex items-center justify-between gap-4 py-4">
            <div>
              <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                {t('settings.theme')}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('settings.themeDesc')}
              </div>
            </div>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => updateSettings({ theme: 'light' })}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  settings.theme === 'light'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {t('settings.light')}
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ theme: 'dark' })}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  settings.theme === 'dark'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {t('settings.dark')}
              </button>
            </div>
          </div>

          {/* Save Folder */}
          <div className="flex items-center justify-between gap-4 py-4">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                {t('settings.saveFolder')}
              </div>
              <div
                className="truncate text-xs text-slate-500 dark:text-slate-400"
                title={settings.defaultOutputDir || t('settings.askEveryTime')}
              >
                {settings.defaultOutputDir || t('settings.askEveryTime')}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {settings.defaultOutputDir && (
                <button
                  type="button"
                  onClick={() => updateSettings({ defaultOutputDir: '' })}
                  className="h-7 rounded-md px-2 text-xs text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  {t('settings.clear')}
                </button>
              )}
              <button
                type="button"
                onClick={handlePickOutputFolder}
                className="h-7 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {t('settings.choose')}
              </button>
            </div>
          </div>

          {/* AI Mode */}
          <div className="flex items-center justify-between gap-4 py-4">
            <div>
              <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                {t('settings.aiMode')}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {settings.aiMode === 'offline'
                  ? t('settings.aiModeOfflineDesc')
                  : t('settings.aiModeHybridDesc')}
              </div>
            </div>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              <button
                type="button"
                onClick={() =>
                  updateSettings({ aiMode: 'offline', cloudConsentGranted: false })
                }
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  settings.aiMode === 'offline'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {t('settings.offline')}
              </button>
              <button
                type="button"
                onClick={() => updateSettings({ aiMode: 'hybrid' })}
                className={`rounded-md px-3 py-1 text-xs font-medium transition ${
                  settings.aiMode === 'hybrid'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {t('settings.hybrid')}
              </button>
            </div>
          </div>

          {/* Web Subscription */}
          <div className="flex items-center justify-between gap-4 py-4">
            <div>
              <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                {t('settings.webSub')}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {t('settings.webSubDesc')}
              </div>
            </div>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {(
                [
                  { id: 'gemini', label: 'Gemini' },
                  { id: 'claude', label: 'Claude' },
                  { id: 'chatgpt', label: 'ChatGPT' },
                ] as { id: WebSubscriptionService; label: string }[]
              ).map((svc) => (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => updateSettings({ preferredWebAi: svc.id })}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    (settings.preferredWebAi ?? 'gemini') === svc.id
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {svc.label}
                </button>
              ))}
            </div>
          </div>

          {/* Local Ollama */}
          <div className="space-y-3 py-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                  {t('settings.localOllama')}
                </span>
                <span className="ml-1.5 text-xs text-slate-400 dark:text-slate-500">
                  {t('settings.optional')}
                </span>
              </div>
              <button
                type="button"
                onClick={handleTestOllama}
                className="h-7 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {t('settings.test')}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('settings.serverUrl')}
                </label>
                <input
                  type="text"
                  value={settings.ollamaBaseUrl}
                  onChange={(e) => updateSettings({ ollamaBaseUrl: e.target.value })}
                  placeholder="http://127.0.0.1:11434"
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('settings.model')}
                </label>
                <input
                  type="text"
                  list="dm-ollama-model-suggestions"
                  value={settings.ollamaModel}
                  onChange={(e) => updateSettings({ ollamaModel: e.target.value })}
                  placeholder="gemma4:e4b"
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <datalist id="dm-ollama-model-suggestions">
                  {modelSuggestions.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
            </div>

            {ollamaStatus && (
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {ollamaStatus}
              </div>
            )}
          </div>

          {/* Cloud API (Hybrid only) */}
          {settings.aiMode === 'hybrid' && (
            <div className="space-y-3 py-4">
              <div className="text-[13px] font-medium text-slate-900 dark:text-slate-100">
                {t('settings.cloudApi')}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {t('settings.provider')}
                  </label>
                  <select
                    value={settings.cloudProvider}
                    onChange={(e) => {
                      const nextProv = e.target.value as CloudProvider;
                      const prevDefault = DEFAULT_CLOUD_MODELS[settings.cloudProvider];
                      const nextModel =
                        !settings.cloudModel.trim() ||
                        settings.cloudModel.trim() === prevDefault ||
                        Object.values(DEFAULT_CLOUD_MODELS).includes(
                          settings.cloudModel.trim()
                        )
                          ? DEFAULT_CLOUD_MODELS[nextProv]
                          : settings.cloudModel;
                      updateSettings({
                        cloudProvider: nextProv,
                        cloudModel: nextModel,
                      });
                    }}
                    className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  >
                    <option value="gemini">Google Gemini API</option>
                    <option value="openai">OpenAI (ChatGPT API)</option>
                    <option value="anthropic">Anthropic (Claude API)</option>
                    <option value="openrouter">OpenRouter API</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {t('settings.model')}
                  </label>
                  <input
                    type="text"
                    value={settings.cloudModel}
                    onChange={(e) => updateSettings({ cloudModel: e.target.value })}
                    className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('settings.apiKey')}
                </label>
                <input
                  type="password"
                  value={settings.cloudApiKey}
                  onChange={(e) => updateSettings({ cloudApiKey: e.target.value })}
                  placeholder={t('settings.apiKeyPlaceholder')}
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 pt-1">
                <input
                  type="checkbox"
                  checked={settings.cloudConsentGranted}
                  onChange={(e) =>
                    updateSettings({ cloudConsentGranted: e.target.checked })
                  }
                  className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-600"
                />
                <span className="text-xs leading-normal text-slate-600 dark:text-slate-400">
                  {t('settings.cloudConsent')}
                </span>
              </label>
            </div>
          )}
        </div>

        {/* Minimal Footer */}
        <div className="flex justify-end border-t border-slate-200/80 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setSettingsOpen(false)}
            className="h-8 rounded-lg bg-slate-900 px-3.5 text-xs font-medium text-white transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            {t('settings.close')}
          </button>
        </div>
      </div>
    </div>
  );
};

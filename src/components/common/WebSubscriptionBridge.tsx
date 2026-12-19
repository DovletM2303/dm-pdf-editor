import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { useAppStore } from '../../store/useAppStore';

interface WebSubscriptionBridgeProps {
  disabled?: boolean;
  defaultExpanded?: boolean;
  title?: string;
  helperText?: string;
  importLabel?: string;
  onPreparePrompt: () => Promise<{
    prompt: string;
    page_count_included: number;
    truncated: boolean;
  }>;
  onImportReply: (rawReply: string) => Promise<void> | void;
  importHint?: string;
}

const WEB_SERVICES = [
  { id: 'gemini', label: 'Gemini', url: 'https://gemini.google.com/app' },
  { id: 'claude', label: 'Claude', url: 'https://claude.ai/new' },
  { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com/' },
] as const;

export const WebSubscriptionBridge: React.FC<WebSubscriptionBridgeProps> = ({
  disabled = false,
  defaultExpanded = false,
  title,
  helperText,
  importLabel,
  onPreparePrompt,
  onImportReply,
  importHint,
}) => {
  const preferredWebAi = useAppStore((s) => s.settings.preferredWebAi ?? 'gemini');
  const { isTr, t } = useI18n();

  const resolvedTitle = title ?? t('webBridge.defaultTitle');
  const resolvedHelper = helperText ?? t('webBridge.defaultHelper');
  const resolvedImportLabel = importLabel ?? t('webBridge.defaultImportLabel');
  const resolvedImportHint = importHint ?? t('webBridge.defaultImportHint');

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [copiedOnly, setCopiedOnly] = useState(false);

  const orderedServices = useMemo(() => {
    const preferred = WEB_SERVICES.find((s) => s.id === preferredWebAi);
    const rest = WEB_SERVICES.filter((s) => s.id !== preferredWebAi);
    return preferred ? [preferred, ...rest] : [...WEB_SERVICES];
  }, [preferredWebAi]);

  const handleLaunch = async (serviceUrl?: string, serviceLabel?: string) => {
    if (disabled || busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const prepared = await onPreparePrompt();
      await navigator.clipboard.writeText(prepared.prompt);

      if (serviceUrl) {
        if (window.dmPdfApi?.openExternal) {
          await window.dmPdfApi.openExternal(serviceUrl);
        } else {
          window.open(serviceUrl, '_blank', 'noopener,noreferrer');
        }
      } else {
        setCopiedOnly(true);
        setTimeout(() => setCopiedOnly(false), 1800);
      }

      const trim = prepared.truncated ? t('webBridge.trimmed') : '';
      const plural = !isTr && prepared.page_count_included !== 1 ? 's' : '';
      setStatus(
        serviceLabel
          ? t('webBridge.copiedOpen', {
              pages: prepared.page_count_included,
              plural,
              trim,
              service: serviceLabel,
            })
          : t('webBridge.copiedOnly', {
              pages: prepared.page_count_included,
              plural,
              trim,
            })
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('webBridge.prepareErr'));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    const trimmed = replyText.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onImportReply(trimmed);
      setReplyText('');
      setStatus(t('webBridge.imported'));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('webBridge.importErr'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-slate-200/90 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/60">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100"
      >
        <span>{resolvedTitle}</span>
        <span className="flex items-center gap-1.5 text-[11px] font-normal text-slate-400">
          Gemini · Claude · ChatGPT
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="space-y-2.5 border-t border-slate-200/80 px-3 py-2.5 dark:border-slate-800">
          <div className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
            {resolvedHelper}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {orderedServices.map((svc) => {
              const isPreferred = svc.id === preferredWebAi;
              return (
                <button
                  key={svc.id}
                  type="button"
                  disabled={disabled || busy}
                  onClick={() => void handleLaunch(svc.url, svc.label)}
                  className={`inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium transition disabled:opacity-50 ${
                    isPreferred
                      ? 'border-indigo-500/50 bg-indigo-500/10 text-indigo-700 hover:bg-indigo-500/20 dark:border-indigo-400/40 dark:bg-indigo-400/15 dark:text-indigo-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  {svc.label}
                  <ExternalLink className="h-3 w-3 opacity-70" />
                </button>
              );
            })}

            <button
              type="button"
              disabled={disabled || busy}
              onClick={() => void handleLaunch()}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              title={t('webBridge.copyOnlyTitle')}
            >
              {copiedOnly ? (
                <Check className="h-3 w-3 text-emerald-500" />
              ) : (
                <Copy className="h-3 w-3 text-slate-400" />
              )}
              {t('webBridge.copy')}
            </button>
          </div>

          {status && (
            <div className="text-[11px] text-slate-600 dark:text-slate-400">{status}</div>
          )}
          {error && (
            <div className="text-[11px] text-rose-600 dark:text-rose-400">{error}</div>
          )}

          <div className="space-y-1.5 pt-1">
            <textarea
              rows={3}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder={resolvedImportHint}
              className="w-full rounded-md border border-slate-200 bg-white p-2 text-xs text-slate-800 outline-none placeholder:text-slate-400 focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              disabled={!replyText.trim() || busy}
              onClick={() => void handleImport()}
              className="h-7 w-full rounded-md bg-slate-900 px-3 text-xs font-medium text-white transition hover:bg-slate-800 disabled:opacity-40 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
            >
              {resolvedImportLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

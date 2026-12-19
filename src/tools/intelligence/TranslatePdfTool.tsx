import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Download, FolderUp, Languages, Lock, Sparkles } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { MarkdownKatexPreview } from '../../components/common/MarkdownKatexPreview';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { WebSubscriptionBridge } from '../../components/common/WebSubscriptionBridge';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  AiProbeResponse,
  buildAiConfig,
  exportSummary,
  PreferAiProvider,
  prepareWebBridgePrompt,
  probeAiProvider,
  startTranslateJob,
} from '../../lib/intelligenceClient';
import { inspectPdf } from '../../lib/engineClient';
import { useI18n } from '../../lib/i18n';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

const LANGUAGES = [
  'Turkish',
  'English',
  'German',
  'French',
  'Spanish',
  'Italian',
  'Russian',
  'Arabic',
  'Chinese',
  'Japanese',
];

export const TranslatePdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const settings = useAppStore((s) => s.settings);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const { isTr, t } = useI18n();

  const cloudReady =
    settings.aiMode === 'hybrid' &&
    settings.cloudConsentGranted &&
    settings.cloudApiKey.trim().length > 0;

  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [srcDoc, setSrcDoc] = useState<PDFDocumentProxy | null>(null);
  const [outDoc, setOutDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [targetLanguage, setTargetLanguage] = useState('Turkish');
  const [outputMode, setOutputMode] = useState<'pdf' | 'bilingual_md'>('pdf');
  const [pageRange, setPageRange] = useState('all');
  const [preferProvider, setPreferProvider] = useState<PreferAiProvider>('auto');
  const [probe, setProbe] = useState<AiProbeResponse | null>(null);
  const [webTranslatedMd, setWebTranslatedMd] = useState('');
  const [webExportMsg, setWebExportMsg] = useState<string | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!cloudReady && preferProvider === 'cloud') {
      setPreferProvider('auto');
    }
    probeAiProvider(buildAiConfig(settings, preferProvider))
      .then(setProbe)
      .catch(() => {});
  }, [settings, preferProvider, cloudReady]);

  useEffect(() => {
    return () => {
      outDoc?.destroy();
    };
  }, [outDoc]);

  useEffect(() => {
    if (!filePath) {
      setSrcDoc((prev) => {
        prev?.destroy();
        return null;
      });
      setMeta(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      setError(null);
      try {
        const [info, doc] = await Promise.all([
          inspectPdf(filePath),
          loadPdfDocument(filePath),
        ]);
        if (cancelled) {
          doc.destroy();
          return;
        }
        setMeta(info);
        setSrcDoc((prev) => {
          prev?.destroy();
          return doc;
        });
        setCurrentPage(1);
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load PDF.');
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [filePath, setError]);

  const handleTranslate = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const ext = outputMode === 'pdf' ? 'pdf' : 'md';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Translated Output',
      defaultPath: `${stem}_${targetLanguage.toLowerCase()}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    if (!outPath) return;

    const done = await runJob(() =>
      startTranslateJob({
        file_path: filePath,
        output_path: outPath,
        target_language: targetLanguage,
        output_mode: outputMode,
        page_range: pageRange.trim() || 'all',
        ai_config: buildAiConfig(settings, preferProvider),
      })
    );

    const outFile = done?.result?.output_path as string | undefined;
    if (done?.status === 'completed' && outFile && outputMode === 'pdf') {
      setWebTranslatedMd('');
      try {
        const rendered = await loadPdfDocument(outFile);
        setOutDoc((prev) => {
          prev?.destroy();
          return rendered;
        });
        setCurrentPage(1);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Preview failed.');
      }
    }
  };

  const handleExportWebTranslation = async (fmt: 'md' | 'pdf') => {
    if (!webTranslatedMd.trim() || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: `Save Translated Markdown (.${fmt.toUpperCase()})`,
      defaultPath: `${stem}_${targetLanguage.toLowerCase()}.${fmt}`,
      filters: [{ name: fmt.toUpperCase(), extensions: [fmt] }],
    });
    if (!outPath) return;
    try {
      const res = await exportSummary({
        summary_markdown: webTranslatedMd,
        output_path: outPath,
        output_format: fmt,
      });
      setWebExportMsg(`Saved to ${res.output_path}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          output_mode: 'pdf' | 'bilingual_md';
          target_language: string;
          page_count: number;
          blocks_translated: number;
          engine_used: string;
          bilingual_preview: string;
          warnings: string[];
          output_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Translate PDF"
      subtitle="Layout-preserving in-place PDF translation and bilingual side-by-side Markdown export."
      badgeText="PDF Intelligence"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              setOutDoc((prev) => {
                prev?.destroy();
                return null;
              });
              setWebTranslatedMd('');
              setWebExportMsg(null);
              resetJob();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FolderUp className="h-3.5 w-3.5" />
            {t('ai.changePdf')}
          </button>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            {meta && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-950">
                <div className="truncate font-semibold text-slate-800 dark:text-slate-200">
                  {meta.file_name}
                </div>
                <div className="mt-1 flex justify-between text-slate-500">
                  <span>
                    {meta.page_count} {t('ocr.pagesWord')}
                  </span>
                  <span>{formatBytes(meta.file_size_bytes)}</span>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                  {probe?.active_tier === 'cloud' ? (
                    <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                  ) : (
                    <Lock className="h-3.5 w-3.5 text-emerald-600" />
                  )}
                  {probe?.engine_label ?? 'offline-builtin'}
                </span>
                {!cloudReady && (
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    {t('ai.settings')}
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {t('ai.translate.targetLang')}
              </label>
              <select
                value={targetLanguage}
                onChange={(e) => setTargetLanguage(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {t('ai.translate.outputMode')}
              </label>
              <select
                value={outputMode}
                onChange={(e) => setOutputMode(e.target.value as typeof outputMode)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="pdf">{t('ai.translate.modePdf')}</option>
                <option value="bilingual_md">{t('ai.translate.modeMd')}</option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {t('ai.engineMode')}
              </label>
              <select
                value={preferProvider}
                onChange={(e) => setPreferProvider(e.target.value as PreferAiProvider)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="auto">
                  {isTr
                    ? 'Otomatik (Bulut / Ollama / Sözlük)'
                    : 'Auto (Consented Cloud / Ollama / Glossary)'}
                </option>
                <option value="offline_builtin">
                  {isTr ? 'Çevrimdışı Sözlük Yedeği' : 'Offline Glossary Fallback'}
                </option>
                <option value="ollama">
                  {isTr ? 'Yerel Ollama Sunucusu' : 'Local Ollama Server'}
                </option>
                <option value="cloud" disabled={!cloudReady}>
                  {isTr
                    ? `Bulut API ${cloudReady ? '(Onaylı)' : '(Kilitli)'}`
                    : `Cloud API ${cloudReady ? '(Consented)' : '(Locked)'}`}
                </option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {t('ai.pageRange')}
              </label>
              <input
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleTranslate}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <Languages className="h-4 w-4" />
              {isRunning
                ? t('ai.translate.running')
                : t('ai.translate.run', { lang: targetLanguage })}
            </button>

            {error && !job && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </p>
            )}
            <JobProgressDrawer
              job={job}
              onCancel={job ? () => cancelActiveJob(job.job_id) : undefined}
            />

            <WebSubscriptionBridge
              disabled={isRunning || !filePath}
              importHint={t('ai.translate.webHint')}
              onPreparePrompt={() =>
                prepareWebBridgePrompt({
                  file_path: filePath!,
                  task: 'translate',
                  page_range: pageRange.trim() || 'all',
                  target_language: targetLanguage,
                })
              }
              onImportReply={(raw) => {
                setWebTranslatedMd(raw);
                setWebExportMsg(null);
              }}
            />

            {webTranslatedMd && (
              <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportWebTranslation('md')}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t('ai.exportMd')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportWebTranslation('pdf')}
                    className="inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t('ai.exportPdf')}
                  </button>
                </div>
                {webExportMsg && (
                  <p className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                    {webExportMsg}
                  </p>
                )}
              </div>
            )}

            {result && (
              <ResultSummaryCard
                title={isTr ? 'Çeviri Tamamlandı' : 'Translation Complete'}
                outputPath={result.output_path}
                metrics={[
                  {
                    label: isTr ? 'Blok' : 'Blocks',
                    value: String(result.blocks_translated),
                  },
                  { label: isTr ? 'Motor' : 'Engine', value: result.engine_used },
                  {
                    label: isTr ? 'Çıktı Boyutu' : 'Output Size',
                    value: formatBytes(result.output_bytes),
                  },
                ]}
              >
                {result.warnings.length > 0 && (
                  <ul className="space-y-1 rounded-lg bg-amber-50 p-2 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    {result.warnings.map((w, i) => (
                      <li key={i}>• {w}</li>
                    ))}
                  </ul>
                )}
              </ResultSummaryCard>
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-2xl">
          <FileDropzone
            title={t('ai.translate.dropTitle')}
            subtitle={t('ai.translate.dropSub')}
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              setOutDoc((prev) => {
                prev?.destroy();
                return null;
              });
              setWebTranslatedMd('');
              setWebExportMsg(null);
              resetJob();
            }}
          />
        </div>
      ) : webTranslatedMd ? (
        <div className="grid h-full min-h-[580px] grid-cols-1 gap-4 xl:grid-cols-2">
          {srcDoc && (
            <div className="flex h-[610px] flex-col rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
              <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {t('ai.originalDoc')}
              </div>
              <div className="min-h-0 flex-1">
                <PdfCanvasViewport
                  pdfDoc={srcDoc}
                  currentPage={currentPage}
                  onPageChange={setCurrentPage}
                />
              </div>
            </div>
          )}
          <div className="flex h-[610px] flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              {t('ai.translated')} ({targetLanguage})
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pr-1">
              <MarkdownKatexPreview content={webTranslatedMd} />
            </div>
          </div>
        </div>
      ) : result ? (
        result.output_mode === 'pdf' && outDoc ? (
          <div className="grid h-full min-h-[580px] grid-cols-1 gap-4 xl:grid-cols-2">
            {srcDoc && (
              <div className="flex h-[610px] flex-col rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
                <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.originalDoc')}
                </div>
                <div className="min-h-0 flex-1">
                  <PdfCanvasViewport
                    pdfDoc={srcDoc}
                    currentPage={currentPage}
                    onPageChange={setCurrentPage}
                  />
                </div>
              </div>
            )}
            <div className="flex h-[610px] flex-col rounded-2xl border border-indigo-200 bg-white p-2 dark:border-indigo-900 dark:bg-slate-900">
              <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                {t('ai.translated')} ({result.target_language})
              </div>
              <div className="min-h-0 flex-1">
                <PdfCanvasViewport
                  pdfDoc={outDoc}
                  currentPage={Math.min(currentPage, outDoc.numPages)}
                  onPageChange={setCurrentPage}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">
              {isTr ? 'İki Dilli Karşılaştırma' : 'Bilingual Comparison'} ({result.target_language})
            </h3>
            <MarkdownKatexPreview content={result.bilingual_preview} />
          </div>
        )
      ) : srcDoc ? (
        <div className="h-[620px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
          <PdfCanvasViewport
            pdfDoc={srcDoc}
            currentPage={currentPage}
            onPageChange={setCurrentPage}
          />
        </div>
      ) : null}
    </ToolWorkspaceLayout>
  );
};

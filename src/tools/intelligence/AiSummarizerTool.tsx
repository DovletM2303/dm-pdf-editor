import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Check,
  Copy,
  Download,
  FolderUp,
  Lock,
  Sparkles,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { MarkdownKatexPreview } from '../../components/common/MarkdownKatexPreview';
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
  startSummarizeJob,
} from '../../lib/intelligenceClient';
import { inspectPdf } from '../../lib/engineClient';
import { useI18n } from '../../lib/i18n';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const AiSummarizerTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const settings = useAppStore((s) => s.settings);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const { isTr, t } = useI18n();

  const cloudReady =
    settings.aiMode === 'hybrid' &&
    settings.cloudConsentGranted &&
    settings.cloudApiKey.trim().length > 0;

  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [style, setStyle] = useState<
    'executive' | 'bullets' | 'chapters' | 'study_notes'
  >('executive');
  const [pageRange, setPageRange] = useState('all');
  const [maxPoints, setMaxPoints] = useState(10);
  const [outputLanguage, setOutputLanguage] = useState('Same as document');
  const [preferProvider, setPreferProvider] = useState<PreferAiProvider>('auto');
  const [probe, setProbe] = useState<AiProbeResponse | null>(null);

  const [summaryMd, setSummaryMd] = useState('');
  const [importedPages, setImportedPages] = useState<number[]>([]);
  const [copied, setCopied] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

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
    if (!filePath) {
      setPdfDoc((prev) => {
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
        setPdfDoc((prev) => {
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

  const handleSummarize = async () => {
    if (!filePath) return;
    setExportMessage(null);
    const done = await runJob(() =>
      startSummarizeJob({
        file_path: filePath,
        style,
        page_range: pageRange.trim() || 'all',
        max_points: maxPoints,
        output_language: outputLanguage,
        ai_config: buildAiConfig(settings, preferProvider),
      })
    );
    const md = done?.result?.summary_markdown as string | undefined;
    if (done?.status === 'completed' && typeof md === 'string') {
      setSummaryMd(md);
      setImportedPages([]);
    }
  };

  const handleExport = async (fmt: 'md' | 'pdf') => {
    if (!summaryMd.trim() || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: `Export Summary (.${fmt.toUpperCase()})`,
      defaultPath: `${stem}_summary.${fmt}`,
      filters: [{ name: fmt.toUpperCase(), extensions: [fmt] }],
    });
    if (!outPath) return;
    try {
      const res = await exportSummary({
        summary_markdown: summaryMd,
        output_path: outPath,
        output_format: fmt,
      });
      setExportMessage(`Saved to ${res.output_path}`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          summary_markdown: string;
          style: string;
          engine_used: string;
          page_count: number;
          cited_pages: number[];
          word_count: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="AI Summarizer"
      subtitle="Generate structured summaries and study notes with clickable [p. X] page citations."
      badgeText="PDF Intelligence"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              setSummaryMd('');
              setImportedPages([]);
              setExportMessage(null);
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
                {t('ai.engineMode')}
              </label>
              <select
                value={preferProvider}
                onChange={(e) => setPreferProvider(e.target.value as PreferAiProvider)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="auto">
                  {isTr
                    ? 'Otomatik (Bulut / Ollama / Çevrimdışı)'
                    : 'Auto (Consented Cloud / Ollama / Offline)'}
                </option>
                <option value="offline_builtin">
                  {isTr ? '%100 Çevrimdışı Yerleşik' : '100% Offline Built-in'}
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
                {t('ai.summarize.style')}
              </label>
              <select
                value={style}
                onChange={(e) => setStyle(e.target.value as typeof style)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="executive">
                  {isTr ? 'Yönetici Özeti' : 'Executive Summary'}
                </option>
                <option value="bullets">
                  {isTr ? 'Maddelerle Ana Noktalar' : 'Bullet Key Takeaways'}
                </option>
                <option value="chapters">
                  {isTr ? 'Bölüm Bölüm Özet' : 'Chapter-by-Chapter'}
                </option>
                <option value="study_notes">
                  {isTr ? 'Ders Notları ve Tekrar' : 'Study Notes & Review'}
                </option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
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
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.summarize.keyPoints')}
                </label>
                <input
                  type="number"
                  min={3}
                  max={25}
                  value={maxPoints}
                  onChange={(e) => setMaxPoints(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {t('ai.summarize.outputLang')}
              </label>
              <select
                value={outputLanguage}
                onChange={(e) => setOutputLanguage(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="Same as document">
                  {isTr ? 'Belge ile aynı' : 'Same as document'}
                </option>
                <option value="English">{t('ocr.langEnglish')}</option>
                <option value="Turkish">{t('ocr.langTurkish')}</option>
                <option value="German">{t('ocr.langGerman')}</option>
                <option value="French">{t('ocr.langFrench')}</option>
                <option value="Spanish">{t('ocr.langSpanish')}</option>
              </select>
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleSummarize}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {isRunning ? t('ai.summarize.running') : t('ai.summarize.run')}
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
              importHint={t('ai.summarize.webHint')}
              onPreparePrompt={() =>
                prepareWebBridgePrompt({
                  file_path: filePath!,
                  task: 'summarize',
                  page_range: pageRange.trim() || 'all',
                  style,
                  max_points: maxPoints,
                  output_language: outputLanguage,
                })
              }
              onImportReply={(raw) => {
                setSummaryMd(raw);
                setExportMessage(null);
                const matches = Array.from(raw.matchAll(/\[p\.\s*(\d+)\]/gi)).map((m) =>
                  Number(m[1])
                );
                const maxPage = meta?.page_count ?? Number.MAX_SAFE_INTEGER;
                const unique = Array.from(
                  new Set(matches.filter((p) => Number.isFinite(p) && p >= 1 && p <= maxPage))
                ).sort((a, b) => a - b);
                setImportedPages(unique);
                if (unique.length > 0) {
                  setCurrentPage(unique[0]);
                }
              }}
            />

            {summaryMd && (
              <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-800">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleExport('md')}
                    className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t('ai.exportMd')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExport('pdf')}
                    className="inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {t('ai.exportPdf')}
                  </button>
                </div>
                {exportMessage && (
                  <p className="rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                    {exportMessage}
                  </p>
                )}
              </div>
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-2xl">
          <FileDropzone
            title={t('ai.summarize.dropTitle')}
            subtitle={t('ai.summarize.dropSub')}
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              setSummaryMd('');
              setImportedPages([]);
              resetJob();
            }}
          />
        </div>
      ) : (
        <div className="grid h-full min-h-[580px] grid-cols-1 gap-4 xl:grid-cols-2">
          {pdfDoc && (
            <div className="h-[610px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
              <PdfCanvasViewport
                pdfDoc={pdfDoc}
                currentPage={currentPage}
                onPageChange={setCurrentPage}
              />
            </div>
          )}

          <div className="flex h-[610px] flex-col rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {t('ai.summarize.panelTitle')}
                </h2>
                {result && (
                  <span className="text-[11px] text-slate-400">
                    {isTr ? 'Motor' : 'Engine'}: {result.engine_used} • {result.word_count}{' '}
                    {isTr ? 'kelime' : 'words'}
                  </span>
                )}
              </div>
              {summaryMd && (
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(summaryMd);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      {t('ai.copied')}
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      {t('ai.copy')}
                    </>
                  )}
                </button>
              )}
            </div>

            {((result && result.cited_pages.length > 0) || importedPages.length > 0) && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-50 p-2 dark:bg-slate-950">
                <span className="text-[11px] font-semibold text-slate-500">
                  {t('ai.summarize.jumpPage')}
                </span>
                {(result?.cited_pages.length ? result.cited_pages : importedPages).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setCurrentPage(p)}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-semibold transition ${
                      currentPage === p
                        ? 'bg-indigo-600 text-white'
                        : 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200 dark:bg-indigo-950 dark:text-indigo-300'
                    }`}
                  >
                    [p. {p}]
                  </button>
                ))}
              </div>
            )}

            <div className="flex-1 overflow-y-auto pr-1">
              {summaryMd ? (
                <MarkdownKatexPreview content={summaryMd} />
              ) : (
                <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-slate-800">
                  <Sparkles className="mb-2 h-8 w-8 text-indigo-400" />
                  {isTr
                    ? 'Sağdan bir özet stili seçip "PDF\'yi Özetle" düğmesine tıklayın. Her kaynak rozeti doğrudan ilgili sayfaya atlar.'
                    : 'Select a summary style on the right and click "Summarize PDF". Every citation badge jumps directly to its source page.'}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

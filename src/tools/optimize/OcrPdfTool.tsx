import React, { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FolderOpen, FolderUp, ScanText } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { WebSubscriptionBridge } from '../../components/common/WebSubscriptionBridge';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import {
  PageThumbnailGrid,
  ThumbnailPageItem,
} from '../../components/pdf/PageThumbnailGrid';
import { useJobRunner } from '../../hooks/useJobRunner';
import { inspectPdf } from '../../lib/engineClient';
import {
  applyWebOcrText,
  prepareWebOcrPrompt,
  startOcrJob,
  WebOcrOutputFormat,
} from '../../lib/optimizeClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useI18n } from '../../lib/i18n';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const OcrPdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const { isTr, t } = useI18n();
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [thumbs, setThumbs] = useState<ThumbnailPageItem[]>([]);

  const [ocrMode, setOcrMode] = useState<'auto_skip_text' | 'force_all_pages'>(
    'auto_skip_text'
  );
  const [renderDpi, setRenderDpi] = useState(200);
  const [pageRange, setPageRange] = useState('all');
  const [minConfidence, setMinConfidence] = useState(0.45);
  const [webLanguage, setWebLanguage] = useState('Turkish');
  const [webFormat, setWebFormat] = useState<WebOcrOutputFormat>('searchable_pdf');
  const [webResult, setWebResult] = useState<{
    output_path: string;
    output_format: WebOcrOutputFormat;
    pages_updated: number;
    total_words: number;
    size_bytes: number;
  } | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc(null);
      setMeta(null);
      setThumbs([]);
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
        setPdfDoc(doc);
        setThumbs(
          Array.from({ length: doc.numPages }, (_, idx) => ({
            id: `ocr-${idx + 1}`,
            pageNumber: idx + 1,
          }))
        );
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

  const handleRunOcr = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'scanned';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Searchable OCR PDF',
      defaultPath: `${baseName}_ocr.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    setWebResult(null);
    await runJob(() =>
      startOcrJob({
        file_path: filePath,
        output_path: outPath,
        page_range: pageRange.trim() || 'all',
        ocr_mode: ocrMode,
        render_dpi: renderDpi,
        min_confidence: minConfidence,
      })
    );
  };

  const handleApplyWebOcr = async (transcribedText: string) => {
    if (!filePath || !window.dmPdfApi) return;
    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'scanned';
    const ext =
      webFormat === 'txt' ? 'txt' : webFormat === 'md' ? 'md' : 'pdf';
    const suffix =
      webFormat === 'searchable_pdf'
        ? 'web_ocr'
        : webFormat === 'clean_pdf'
        ? 'clean'
        : 'transcript';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Web AI OCR Result',
      defaultPath: `${baseName}_${suffix}.${ext}`,
      filters: [
        { name: ext.toUpperCase(), extensions: [ext] },
      ],
    });
    if (!outPath) return;

    const applied = await applyWebOcrText({
      file_path: filePath,
      output_path: outPath,
      transcribed_text: transcribedText,
      output_format: webFormat,
    });
    setWebResult(applied);
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          pages_ocred: number;
          pages_skipped_existing_text: number;
          total_words_recognized: number;
          average_confidence: number;
          sample_text_preview: string;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="OCR PDF"
      subtitle="Make scanned PDFs searchable offline or with high-accuracy Web AI transcription."
      badgeText="Optimize PDF"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              setWebResult(null);
              resetJob();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FolderUp className="h-3.5 w-3.5" />
            {t('ocr.changePdf')}
          </button>
        )
      }
      sidebar={
        filePath && (
          <div className="space-y-4">
            {meta && (
              <div
                className={`rounded-xl border p-3 text-xs ${
                  meta.has_text_layer
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300'
                    : 'border-amber-200 bg-amber-50/70 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300'
                }`}
              >
                <div className="font-semibold">
                  {meta.has_text_layer
                    ? t('ocr.textDetected')
                    : t('ocr.imageScanDetected')}
                </div>
                <div className="mt-0.5 text-[11px] opacity-85">
                  {meta.page_count} {t('ocr.pagesWord')} • {formatBytes(meta.file_size_bytes)}
                </div>
              </div>
            )}

            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('ocr.modeTitle')}
              </h3>
              <div className="mt-2 space-y-1.5 text-xs">
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    name="ocr-mode"
                    checked={ocrMode === 'auto_skip_text'}
                    onChange={() => setOcrMode('auto_skip_text')}
                    className="mt-0.5 text-indigo-600"
                  />
                  <span>
                    <strong>{t('ocr.smartAuto')}</strong> {t('ocr.smartAutoDesc')}
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    name="ocr-mode"
                    checked={ocrMode === 'force_all_pages'}
                    onChange={() => setOcrMode('force_all_pages')}
                    className="mt-0.5 text-indigo-600"
                  />
                  <span>
                    <strong>{t('ocr.forceAll')}</strong> {t('ocr.forceAllDesc')}
                  </span>
                </label>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {t('ocr.dpiLabel')}
              </label>
              <select
                value={renderDpi}
                onChange={(e) => setRenderDpi(Number(e.target.value))}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              >
                <option value={150}>{t('ocr.dpi150')}</option>
                <option value={200}>{t('ocr.dpi200')}</option>
                <option value={300}>{t('ocr.dpi300')}</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {t('ocr.pageRange')}
              </label>
              <input
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder={t('ocr.pageRangePlaceholder')}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs">
                <span>{t('ocr.confidence')}</span>
                <span className="font-mono font-semibold">
                  {Math.round(minConfidence * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.2}
                max={0.85}
                step={0.05}
                value={minConfidence}
                onChange={(e) => setMinConfidence(Number(e.target.value))}
                className="mt-1 w-full accent-indigo-600"
              />
            </div>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleRunOcr}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <ScanText className="h-4 w-4" />
              {t('ocr.runOffline')}
            </button>

            {error && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </p>
            )}

            <JobProgressDrawer
              job={job}
              onCancel={cancelActiveJob}
              onDismiss={resetJob}
            />

            <div className="space-y-2.5 border-t border-slate-200 pt-3 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {t('ocr.webSectionTitle')}
                </span>
                <button
                  type="button"
                  onClick={() => filePath && window.dmPdfApi?.showItemInFolder(filePath)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  title={t('ocr.revealTitle')}
                >
                  <FolderOpen className="h-3 w-3" />
                  {t('ocr.revealPdf')}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={webLanguage}
                  onChange={(e) => setWebLanguage(e.target.value)}
                  aria-label="OCR Language"
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="Turkish">{t('ocr.langTurkish')}</option>
                  <option value="Auto">{t('ocr.langAuto')}</option>
                  <option value="English">{t('ocr.langEnglish')}</option>
                  <option value="German">{t('ocr.langGerman')}</option>
                  <option value="French">{t('ocr.langFrench')}</option>
                  <option value="Arabic">{t('ocr.langArabic')}</option>
                  <option value="Spanish">{t('ocr.langSpanish')}</option>
                  <option value="Russian">{t('ocr.langRussian')}</option>
                </select>
                <select
                  value={webFormat}
                  onChange={(e) => setWebFormat(e.target.value as WebOcrOutputFormat)}
                  aria-label="OCR Output Format"
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-900"
                >
                  <option value="searchable_pdf">{t('ocr.fmtSearchable')}</option>
                  <option value="clean_pdf">{t('ocr.fmtClean')}</option>
                  <option value="txt">{t('ocr.fmtTxt')}</option>
                  <option value="md">{t('ocr.fmtMd')}</option>
                </select>
              </div>

              <WebSubscriptionBridge
                defaultExpanded
                disabled={isRunning || !meta}
                title={t('ocr.webTitle')}
                helperText={t('ocr.webHelper')}
                importLabel={t('ocr.webImportLabel')}
                importHint={t('ocr.webImportHint')}
                onPreparePrompt={() =>
                  prepareWebOcrPrompt({
                    file_path: filePath!,
                    page_range: pageRange.trim() || 'all',
                    language: webLanguage,
                  })
                }
                onImportReply={handleApplyWebOcr}
              />
            </div>

            {webResult && (
              <ResultSummaryCard
                title={t('ocr.webSavedTitle')}
                outputPath={webResult.output_path}
                metrics={[
                  { label: isTr ? 'Biçim' : 'Format', value: webResult.output_format },
                  {
                    label: isTr ? 'Güncellenen Sayfa' : 'Pages Updated',
                    value: String(webResult.pages_updated),
                  },
                  {
                    label: isTr ? 'Kelime' : 'Words',
                    value: String(webResult.total_words),
                  },
                  {
                    label: isTr ? 'Boyut' : 'Size',
                    value: formatBytes(webResult.size_bytes),
                  },
                ]}
              />
            )}

            {result && (
              <ResultSummaryCard
                title={t('ocr.offlineReadyTitle')}
                outputPath={result.output_path}
                metrics={[
                  {
                    label: isTr ? 'OCR Yapılan' : "Pages OCR'd",
                    value: String(result.pages_ocred),
                  },
                  {
                    label: isTr ? 'Atlanan' : 'Skipped',
                    value: String(result.pages_skipped_existing_text),
                  },
                  {
                    label: isTr ? 'Bulunan Kelime' : 'Words Found',
                    value: String(result.total_words_recognized),
                  },
                  {
                    label: isTr ? 'Ort. Güven' : 'Avg Confidence',
                    value: `${result.average_confidence}%`,
                  },
                ]}
              >
                {result.sample_text_preview && (
                  <pre className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg bg-white p-2 font-mono text-[10px] text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                    {result.sample_text_preview}
                  </pre>
                )}
              </ResultSummaryCard>
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-xl">
          <FileDropzone
            title={t('ocr.dropTitle')}
            subtitle={t('ocr.dropSubtitle')}
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <PageThumbnailGrid pdfDoc={pdfDoc} items={thumbs} />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          {t('ocr.loadingPages')}
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

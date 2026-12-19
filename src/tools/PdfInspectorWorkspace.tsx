import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  FileText,
  FolderUp,
  Layers,
  LayoutGrid,
  Play,
  ShieldAlert,
} from 'lucide-react';
import { FileDropzone } from '../components/common/FileDropzone';
import { JobProgressDrawer } from '../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../components/layout/ToolWorkspaceLayout';
import {
  PageThumbnailGrid,
  ThumbnailPageItem,
} from '../components/pdf/PageThumbnailGrid';
import { PdfCanvasViewport } from '../components/pdf/PdfCanvasViewport';
import {
  cancelJob,
  inspectPdf,
  startXrayJob,
  subscribeToJobEvents,
} from '../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../lib/pdfLoader';
import { useI18n } from '../lib/i18n';
import { useAppStore } from '../store/useAppStore';
import { JobSnapshot, PdfInspectionResult } from '../types';

export const PdfInspectorWorkspace: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const setActivePdfPath = useAppStore((s) => s.setActivePdfPath);
  const addRecentFile = useAppStore((s) => s.addRecentFile);
  const { isTr } = useI18n();

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [inspection, setInspection] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [viewMode, setViewMode] = useState<'reader' | 'grid'>('reader');
  const [thumbItems, setThumbItems] = useState<ThumbnailPageItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [xrayJob, setXrayJob] = useState<JobSnapshot | null>(null);
  const sseAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!activePdfPath) {
      setPdfDoc(null);
      setInspection(null);
      return;
    }

    let cancelled = false;
    const load = async () => {
      setLoadingPdf(true);
      setError(null);
      setXrayJob(null);
      try {
        const [meta, doc] = await Promise.all([
          inspectPdf(activePdfPath),
          loadPdfDocument(activePdfPath),
        ]);
        if (cancelled) {
          doc.destroy();
          return;
        }
        setInspection(meta);
        setPdfDoc(doc);
        setCurrentPage(1);
        setThumbItems(
          Array.from({ length: doc.numPages }, (_, idx) => ({
            id: `page-${idx + 1}`,
            pageNumber: idx + 1,
          }))
        );
        setSelectedIds([]);
        addRecentFile({
          path: meta.file_path,
          name: meta.file_name,
          pageCount: meta.page_count,
          sizeBytes: meta.file_size_bytes,
          openedAt: Date.now(),
        });
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to open PDF.');
        }
      } finally {
        if (!cancelled) {
          setLoadingPdf(false);
        }
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [activePdfPath, addRecentFile]);

  const handleRunXray = async () => {
    if (!activePdfPath) {
      return;
    }
    sseAbortRef.current?.abort();
    const controller = new AbortController();
    sseAbortRef.current = controller;

    try {
      const initial = await startXrayJob(activePdfPath, undefined, 45);
      setXrayJob(initial);
      await subscribeToJobEvents(
        initial.job_id,
        (snapshot) => setXrayJob(snapshot),
        controller.signal
      );
    } catch (err: unknown) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'X-Ray job failed');
      }
    }
  };

  const handleCancelXray = async (jobId: string) => {
    try {
      await cancelJob(jobId);
    } catch (err) {
      console.error(err);
    }
  };

  const xrayResult =
    xrayJob?.status === 'completed' && xrayJob.result
      ? (xrayJob.result as {
          searchable_coverage_pct: number;
          font_count: number;
          total_images: number;
          large_images: number;
          ocg_layer_count: number;
          recommendations: string[];
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title={
        inspection?.file_name ??
        (isTr
          ? 'PDF Çalışma Alanı ve Derin X-Ray İnceleyici'
          : 'PDF Workspace & Deep X-Ray Inspector')
      }
      subtitle={
        inspection
          ? isTr
            ? `${inspection.page_count} sayfa • ${formatBytes(inspection.file_size_bytes)} • PDF ${inspection.pdf_version}`
            : `${inspection.page_count} pages • ${formatBytes(inspection.file_size_bytes)} • PDF ${inspection.pdf_version}`
          : isTr
          ? 'Üstveriyi inceleyin, küçük resimlere göz atın ve yapısal PDF X-Ray analizi çalıştırın'
          : 'Inspect metadata, browse thumbnails, and run structural PDF X-Ray audits'
      }
      badgeText="Workspace"
      headerActions={
        activePdfPath && (
          <>
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setViewMode('reader')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  viewMode === 'reader'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                {isTr ? 'Okuyucu' : 'Reader'}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  viewMode === 'grid'
                    ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                {isTr ? 'Küçük Resimler' : 'Thumbnails'}
              </button>
            </div>
            <button
              type="button"
              onClick={() => setActivePdfPath(null)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <FolderUp className="h-3.5 w-3.5" />
              {isTr ? 'PDF Değiştir' : 'Switch PDF'}
            </button>
          </>
        )
      }
      sidebar={
        inspection && (
          <div className="space-y-4">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {isTr ? 'Belge Özellikleri' : 'Document Properties'}
              </h3>
              <dl className="mt-2.5 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{isTr ? 'Sayfalar' : 'Pages'}</dt>
                  <dd className="font-semibold">{inspection.page_count}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{isTr ? 'PDF Sürümü' : 'PDF Version'}</dt>
                  <dd className="font-semibold">{inspection.pdf_version}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">
                    {isTr ? 'Aranabilir Metin' : 'Searchable Text'}
                  </dt>
                  <dd className="font-semibold">
                    {inspection.has_text_layer
                      ? isTr
                        ? 'Evet'
                        : 'Yes'
                      : isTr
                      ? 'Yalnızca Görsel'
                      : 'Image Only'}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">
                    {isTr ? 'Gömülü Görseller' : 'Embedded Images'}
                  </dt>
                  <dd className="font-semibold">{inspection.total_images}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">
                    {isTr ? 'Form Alanları' : 'AcroForm Fields'}
                  </dt>
                  <dd className="font-semibold">{inspection.form_field_count}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{isTr ? 'Yer İmleri' : 'Bookmarks'}</dt>
                  <dd className="font-semibold">{inspection.bookmark_count}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">{isTr ? 'OCG Katmanları' : 'OCG Layers'}</dt>
                  <dd className="font-semibold">{inspection.ocg_layers.length}</dd>
                </div>
              </dl>
            </div>

            {inspection.ocg_layers.length > 0 && (
              <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <Layers className="h-3.5 w-3.5 text-indigo-600" />
                  {isTr ? 'İsteğe Bağlı İçerik Katmanları' : 'Optional Content Layers'}
                </div>
                <ul className="mt-2 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  {inspection.ocg_layers.map((layer) => (
                    <li key={layer.xref} className="truncate">
                      • {layer.name}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
              <button
                type="button"
                onClick={handleRunXray}
                disabled={
                  xrayJob?.status === 'running' || xrayJob?.status === 'queued'
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {isTr ? 'Derin Belge X-Ray Başlat' : 'Run Deep Document X-Ray'}
              </button>
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                {isTr
                  ? 'Yazı tiplerini, görsel sıkıştırma potansiyelini, filigranları ve OCR hazırlığını yerel olarak denetler.'
                  : 'Audits fonts, image compression potential, watermarks, and OCR readiness via live SSE progress.'}
              </p>
            </div>

            <JobProgressDrawer
              job={xrayJob}
              onCancel={handleCancelXray}
              onDismiss={() => setXrayJob(null)}
            />

            {xrayResult && (
              <ResultSummaryCard
                title={isTr ? 'Derin X-Ray Denetimi Tamamlandı' : 'Deep X-Ray Audit Complete'}
                metrics={[
                  {
                    label: isTr ? 'Aranabilirlik' : 'Searchable',
                    value: `${xrayResult.searchable_coverage_pct}%`,
                  },
                  {
                    label: isTr ? 'Yazı Tipleri' : 'Fonts Found',
                    value: String(xrayResult.font_count),
                  },
                  {
                    label: isTr ? 'Büyük Görseller' : 'Large Images',
                    value: String(xrayResult.large_images),
                  },
                  {
                    label: isTr ? 'OCG Katmanları' : 'OCG Layers',
                    value: String(xrayResult.ocg_layer_count),
                  },
                ]}
              >
                <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                  {xrayResult.recommendations.map((rec, i) => (
                    <li key={i}>• {rec}</li>
                  ))}
                </ul>
              </ResultSummaryCard>
            )}
          </div>
        )
      }
    >
      {!activePdfPath ? (
        <div className="mx-auto mt-10 max-w-xl">
          <FileDropzone
            title={isTr ? 'İncelemek için PDF bırakın' : 'Drop a PDF to inspect & preview'}
            subtitle={
              isTr
                ? 'Sayfaları gezin, üstveriyi ve katmanları inceleyin, yerel Derin X-Ray denetimi çalıştırın.'
                : 'Open any PDF to browse pages, inspect metadata/layers, and run a Deep X-Ray structural audit.'
            }
            onFilesSelected={(paths) => setActivePdfPath(paths[0])}
          />
        </div>
      ) : error ? (
        <div className="mx-auto mt-10 max-w-lg rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center dark:border-rose-900/60 dark:bg-rose-950/30">
          <ShieldAlert className="mx-auto h-8 w-8 text-rose-600 dark:text-rose-400" />
          <h3 className="mt-2 text-sm font-bold text-rose-900 dark:text-rose-200">
            {isTr ? 'PDF açılamadı' : 'Could not open PDF'}
          </h3>
          <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">{error}</p>
        </div>
      ) : loadingPdf || !pdfDoc ? (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          {isTr ? 'PDF belgesi yükleniyor...' : 'Loading PDF document...'}
        </div>
      ) : viewMode === 'reader' ? (
        <PdfCanvasViewport
          pdfDoc={pdfDoc}
          currentPage={currentPage}
          onPageChange={setCurrentPage}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>
              {isTr
                ? 'Sıralamayı önizlemek için küçük resimleri sürükleyin veya Okuyucuda açmak için tıklayın.'
                : 'Drag thumbnails to preview page reordering, or click a page to open in Reader.'}
            </span>
            <span>{isTr ? `${thumbItems.length} sayfa` : `${thumbItems.length} pages`}</span>
          </div>
          <PageThumbnailGrid
            pdfDoc={pdfDoc}
            items={thumbItems}
            activePage={currentPage}
            selectedIds={selectedIds}
            selectable
            onReorder={setThumbItems}
            onItemClick={(e, item) => {
              if (e.ctrlKey || e.metaKey) {
                setSelectedIds((prev) =>
                  prev.includes(item.id)
                    ? prev.filter((x) => x !== item.id)
                    : [...prev, item.id]
                );
              } else {
                setCurrentPage(item.pageNumber);
                setViewMode('reader');
              }
            }}
          />
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  FileText,
  FolderUp,
  Headphones,
  Lock,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  fetchMediaObjectUrl,
  listTtsVoices,
  previewTtsScript,
  startPdfToAudioJob,
  TtsVoicesResponse,
} from '../../lib/convertFromClient';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

export const PdfToAudioTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const settings = useAppStore((s) => s.settings);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);

  const cloudAllowed =
    settings.aiMode === 'hybrid' && settings.cloudConsentGranted;

  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [pageRange, setPageRange] = useState('all');
  const [stripHeadersFooters, setStripHeadersFooters] = useState(true);
  const [engine, setEngine] = useState<'sapi' | 'neural'>('sapi');
  const [voices, setVoices] = useState<TtsVoicesResponse>({ sapi: [], neural: [] });
  const [selectedVoice, setSelectedVoice] = useState<string>('');
  const [rate, setRate] = useState<number>(0);

  const [scriptText, setScriptText] = useState<string>('');
  const [scriptStats, setScriptStats] = useState<{
    chars: number;
    minutes: number;
  } | null>(null);
  const [loadingScript, setLoadingScript] = useState(false);

  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  const clearAudioUrl = () => {
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setAudioUrl(null);
  };

  useEffect(() => {
    listTtsVoices()
      .then((res) => {
        setVoices(res);
        if (res.sapi.length > 0) {
          setSelectedVoice(res.sapi[0].id);
        } else if (res.neural.length > 0) {
          setSelectedVoice(res.neural[0].id);
        }
      })
      .catch(() => {
        // Handled cleanly if sidecar isn't ready yet
      });
    return () => {
      clearAudioUrl();
    };
  }, []);

  useEffect(() => {
    if (!cloudAllowed && engine === 'neural') {
      setEngine('sapi');
    }
  }, [cloudAllowed, engine]);

  useEffect(() => {
    const list = engine === 'sapi' ? voices.sapi : voices.neural;
    if (list.length > 0 && !list.some((v) => v.id === selectedVoice)) {
      setSelectedVoice(list[0].id);
    }
  }, [engine, voices, selectedVoice]);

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

  const handlePrepareScript = async () => {
    if (!filePath) return;
    setLoadingScript(true);
    setError(null);
    try {
      const prev = await previewTtsScript({
        file_path: filePath,
        page_range: pageRange.trim() || 'all',
        strip_headers_footers: stripHeadersFooters,
      });
      const joined = prev.pages.map((p) => p.text).join('\n\n');
      setScriptText(joined);
      setScriptStats({ chars: prev.total_chars, minutes: prev.estimated_minutes });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to extract script.');
    } finally {
      setLoadingScript(false);
    }
  };

  const handleSynthesize = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const stem = meta?.file_name.replace(/\.pdf$/i, '') ?? 'audiobook';
    const ext = engine === 'sapi' ? 'wav' : 'mp3';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: `Save Spoken Audio (${ext.toUpperCase()})`,
      defaultPath: `${stem}.${ext}`,
      filters: [{ name: `${ext.toUpperCase()} Audio`, extensions: [ext] }],
    });
    if (!outPath) return;

    clearAudioUrl();
    const done = await runJob(() =>
      startPdfToAudioJob({
        output_path: outPath,
        file_path: filePath,
        script_text: scriptText.trim() || null,
        page_range: pageRange.trim() || 'all',
        strip_headers_footers: stripHeadersFooters,
        engine,
        voice: selectedVoice || null,
        rate,
        allow_cloud: cloudAllowed,
      })
    );

    const outFile = done?.result?.output_path as string | undefined;
    if (done?.status === 'completed' && outFile) {
      try {
        const blobUrl = await fetchMediaObjectUrl(outFile);
        audioUrlRef.current = blobUrl;
        setAudioUrl(blobUrl);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Audio playback load failed.');
      }
    }
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          engine_used: string;
          voice: string;
          chunk_count: number;
          char_count: number;
          duration_seconds: number;
          output_bytes: number;
        })
      : null;

  const activeVoices = engine === 'sapi' ? voices.sapi : voices.neural;

  return (
    <ToolWorkspaceLayout
      title="PDF to Audio (TTS)"
      subtitle="Clean headers/footers, edit your reading script, and synthesize offline WAV or opt-in neural MP3 audiobooks."
      badgeText="Convert from PDF"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
              setScriptText('');
              setScriptStats(null);
              clearAudioUrl();
              resetJob();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <FolderUp className="h-3.5 w-3.5" />
            Change PDF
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
                  <span>{meta.page_count} page(s)</span>
                  <span>{formatBytes(meta.file_size_bytes)}</span>
                </div>
              </div>
            )}

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Page Range
              </label>
              <input
                type="text"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
                placeholder="all or 1-5"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            </div>

            <label className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Strip headers, footers &amp; page numbers
              </span>
              <input
                type="checkbox"
                checked={stripHeadersFooters}
                onChange={(e) => setStripHeadersFooters(e.target.checked)}
                className="h-4 w-4 accent-indigo-600"
              />
            </label>

            <button
              type="button"
              disabled={loadingScript}
              onClick={handlePrepareScript}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300"
            >
              <FileText className="h-3.5 w-3.5" />
              {loadingScript ? 'Cleaning Script...' : 'Prepare Script'}
            </button>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Speech Engine
              </label>
              <div className="mt-1.5 space-y-2">
                <label
                  className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-xs ${
                    engine === 'sapi'
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <input
                    type="radio"
                    name="tts-engine"
                    checked={engine === 'sapi'}
                    onChange={() => setEngine('sapi')}
                    className="mt-0.5 accent-indigo-600"
                  />
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                      <Lock className="h-3 w-3 text-emerald-600" />
                      Offline Windows Voice (WAV)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      100% local Windows SAPI5 synthesis.
                    </div>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-2 rounded-xl border p-2.5 text-xs ${
                    !cloudAllowed ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                  } ${
                    engine === 'neural'
                      ? 'border-indigo-600 bg-indigo-50/70 dark:bg-indigo-950/40'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <input
                    type="radio"
                    name="tts-engine"
                    disabled={!cloudAllowed}
                    checked={engine === 'neural'}
                    onChange={() => setEngine('neural')}
                    className="mt-0.5 accent-indigo-600"
                  />
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                      <Sparkles className="h-3 w-3 text-indigo-600" />
                      Neural Online Voice (MP3)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {cloudAllowed
                        ? 'Streams via Microsoft Edge Neural TTS.'
                        : 'Requires Hybrid mode + Cloud consent in Settings.'}
                    </div>
                    {!cloudAllowed && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          setSettingsOpen(true);
                        }}
                        className="mt-1 text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Open Settings
                      </button>
                    )}
                  </div>
                </label>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Voice
              </label>
              <select
                value={selectedVoice}
                onChange={(e) => setSelectedVoice(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {activeVoices.length === 0 ? (
                  <option value="">System Default Voice</option>
                ) : (
                  activeVoices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Speaking Speed ({rate > 0 ? `+${rate}` : rate})
              </label>
              <input
                type="range"
                min={-5}
                max={5}
                step={1}
                value={rate}
                onChange={(e) => setRate(Number(e.target.value))}
                className="mt-1.5 w-full accent-indigo-600"
              />
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleSynthesize}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-50"
            >
              <Headphones className="h-4 w-4" />
              {isRunning ? 'Synthesizing Audio...' : 'Synthesize Audio'}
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

            {result && (
              <ResultSummaryCard
                title="Audiobook Track Ready"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Duration', value: `${result.duration_seconds}s` },
                  { label: 'Chunks', value: String(result.chunk_count) },
                  { label: 'Output Size', value: formatBytes(result.output_bytes) },
                ]}
              />
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-2xl">
          <FileDropzone
            title="Drop PDF file to listen or export spoken audio"
            subtitle="Preview & edit clean narration scripts locally using offline Windows voices."
            acceptExtensions={['pdf']}
            onFilesSelected={(paths) => {
              setFilePath(paths[0] ?? null);
              setScriptText('');
              setScriptStats(null);
              clearAudioUrl();
              resetJob();
            }}
          />
        </div>
      ) : (
        <div className="space-y-4">
          {audioUrl && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/30">
              <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                <Volume2 className="h-4 w-4" />
                In-App Audiobook Player
              </div>
              <audio controls src={audioUrl} className="w-full" />
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Cleaned Narration Script
                </span>
                {scriptStats && (
                  <span className="text-[11px] font-medium text-slate-500">
                    {scriptStats.chars.toLocaleString()} chars • ~{scriptStats.minutes} min
                  </span>
                )}
              </div>
              <textarea
                value={scriptText}
                onChange={(e) => {
                  const val = e.target.value;
                  setScriptText(val);
                  const w = val.trim() ? val.trim().split(/\s+/).length : 0;
                  setScriptStats({
                    chars: val.length,
                    minutes: Number((w / 150).toFixed(2)),
                  });
                }}
                placeholder="Click 'Prepare Script' on the right to extract & clean text before editing, or click 'Synthesize Audio' directly."
                className="min-h-[460px] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
              />
            </div>

            {pdfDoc && (
              <div className="h-[520px] rounded-2xl border border-slate-200 bg-white p-2 dark:border-slate-800 dark:bg-slate-900">
                <PdfCanvasViewport
                  pdfDoc={pdfDoc}
                  currentPage={currentPage}
                  onPageChange={setCurrentPage}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Eraser,
  FolderUp,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { useJobRunner } from '../../hooks/useJobRunner';
import {
  WatermarkCandidatesResponse,
  inspectWatermarkCandidates,
  renderEditPreview,
  startRemoveWatermarkJob,
} from '../../lib/editClient';
import { formatBytes } from '../../lib/pdfLoader';
import { useAppStore } from '../../store/useAppStore';

export const RemoveWatermarkTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [candidates, setCandidates] =
    useState<WatermarkCandidatesResponse | null>(null);

  const [stripAnnotations, setStripAnnotations] = useState(true);
  const [selectedOcgs, setSelectedOcgs] = useState<number[]>([]);
  const [selectedXobjs, setSelectedXobjs] = useState<number[]>([]);
  const [selectedTexts, setSelectedTexts] = useState<string[]>([]);
  const [customTextPattern, setCustomTextPattern] = useState('');

  const [beforeImg, setBeforeImg] = useState<string | null>(null);
  const [afterImg, setAfterImg] = useState<string | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setCandidates(null);
      setBeforeImg(null);
      setAfterImg(null);
      return;
    }
    let cancelled = false;
    setError(null);
    setAfterImg(null);

    Promise.all([
      inspectWatermarkCandidates(filePath),
      renderEditPreview(filePath, 1, 105),
    ])
      .then(([candRes, prevRes]) => {
        if (cancelled) return;
        setCandidates(candRes);
        setBeforeImg(prevRes.data_url);
        setSelectedOcgs(
          candRes.ocg_layers.filter((o) => o.auto_selected).map((o) => o.xref)
        );
        setSelectedXobjs([]);
        setSelectedTexts(
          candRes.text_patterns
            .filter((t) => t.auto_selected)
            .map((t) => t.text)
        );
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Analysis failed.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [filePath, setError]);

  const handleRemove = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const baseName = candidates?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Cleaned PDF',
      defaultPath: `${baseName}_no_watermark.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    const customList = customTextPattern
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const terminal = await runJob(() =>
      startRemoveWatermarkJob({
        file_path: filePath,
        output_path: outPath,
        strip_annotations: stripAnnotations,
        remove_ocg_xrefs: selectedOcgs,
        remove_xobject_xrefs: selectedXobjs,
        remove_text_patterns: [...selectedTexts, ...customList],
      })
    );

    if (terminal?.status === 'completed' && terminal.result?.output_path) {
      try {
        const afterPrev = await renderEditPreview(
          String(terminal.result.output_path),
          1,
          105
        );
        setAfterImg(afterPrev.data_url);
      } catch {
        // Ignore preview error
      }
    }
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          annotations_removed: number;
          ocg_blocks_removed: number;
          xobjects_removed: number;
          text_instances_removed: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Remove Watermark"
      subtitle="Multi-strategy engine stripping watermark annotations, OCG layers, repeated XObjects, and text stamps."
      badgeText="Extended Tool"
      headerActions={
        filePath && (
          <button
            type="button"
            onClick={() => {
              setFilePath(null);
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
        filePath &&
        candidates && (
          <div className="space-y-4">
            {/* Strategy A: Annotations */}
            <div className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-200">
                1. Annotations ({candidates.annotations.length})
              </div>
              <label className="mt-2 flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={stripAnnotations}
                  onChange={(e) => setStripAnnotations(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                />
                <span>Strip /Watermark & /Stamp annotations</span>
              </label>
              {candidates.annotations.map((a) => (
                <div key={a.id} className="mt-1 text-[11px] text-slate-500">
                  • {a.label} ({a.count}×)
                </div>
              ))}
            </div>

            {/* Strategy B: OCG Layers */}
            <div className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200">
                <Layers className="h-3.5 w-3.5 text-indigo-600" />
                2. Optional Content Layers ({candidates.ocg_layers.length})
              </div>
              {candidates.ocg_layers.length === 0 ? (
                <p className="mt-1 text-[11px] text-slate-400">
                  No OCG layers detected.
                </p>
              ) : (
                <div className="mt-2 space-y-1.5">
                  {candidates.ocg_layers.map((o) => (
                    <label
                      key={o.id}
                      className="flex cursor-pointer items-center gap-2"
                    >
                      <input
                        type="checkbox"
                        checked={selectedOcgs.includes(o.xref)}
                        onChange={(e) =>
                          setSelectedOcgs((prev) =>
                            e.target.checked
                              ? [...prev, o.xref]
                              : prev.filter((x) => x !== o.xref)
                          )
                        }
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                      />
                      <span className="truncate">{o.name}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Strategy C: Repeated XObjects */}
            <div className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-200">
                3. Repeated XObjects / Stamps ({candidates.xobjects.length})
              </div>
              {candidates.xobjects.length === 0 ? (
                <p className="mt-1 text-[11px] text-slate-400">
                  No repeated overlay XObjects detected.
                </p>
              ) : (
                <div className="mt-2 max-h-28 space-y-1.5 overflow-y-auto">
                  {candidates.xobjects.map((xo) => (
                    <label
                      key={xo.id}
                      className="flex cursor-pointer items-center gap-2"
                    >
                      <input
                        type="checkbox"
                        checked={selectedXobjs.includes(xo.xref)}
                        onChange={(e) =>
                          setSelectedXobjs((prev) =>
                            e.target.checked
                              ? [...prev, xo.xref]
                              : prev.filter((x) => x !== xo.xref)
                          )
                        }
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                      />
                      <span className="truncate">
                        {xo.name} ({xo.pages.length}p)
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Strategy D: Text Patterns */}
            <div className="rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-200">
                4. Text Watermark Patterns
              </div>
              {candidates.text_patterns.map((tp) => (
                <label
                  key={tp.id}
                  className="mt-1.5 flex cursor-pointer items-center gap-2"
                >
                  <input
                    type="checkbox"
                    checked={selectedTexts.includes(tp.text)}
                    onChange={(e) =>
                      setSelectedTexts((prev) =>
                        e.target.checked
                          ? [...prev, tp.text]
                          : prev.filter((x) => x !== tp.text)
                      )
                    }
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                  />
                  <span className="truncate" title={tp.text}>
                    "{tp.text}" ({tp.font_size}pt)
                  </span>
                </label>
              ))}
              <input
                type="text"
                value={customTextPattern}
                onChange={(e) => setCustomTextPattern(e.target.value)}
                placeholder="Custom watermark text (comma-separated)"
                className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-950"
              />
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={handleRemove}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <Eraser className="h-4 w-4" />
              Remove Selected Watermarks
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

            {result && (
              <ResultSummaryCard
                title="Watermark Removal Complete"
                subtitle={`Output size: ${formatBytes(result.size_bytes)}`}
                outputPath={result.output_path}
                metrics={[
                  { label: 'Annotations', value: String(result.annotations_removed) },
                  { label: 'OCG Blocks', value: String(result.ocg_blocks_removed) },
                  { label: 'XObjects', value: String(result.xobjects_removed) },
                  { label: 'Text Spans', value: String(result.text_instances_removed) },
                ]}
              />
            )}
          </div>
        )
      }
    >
      {!filePath ? (
        <div className="mx-auto mt-10 max-w-xl">
          <FileDropzone
            title="Drop a watermarked PDF to clean"
            subtitle="Inspects annotations, OCG layers, repeated XObjects, and text stamps with live before/after comparison."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : (
        <div className="space-y-4">
          {candidates?.is_raster_only_scan && (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <strong>Flattened Raster Scan Detected:</strong> This PDF contains
                scanned page images without separable watermark layers or objects.
                Layer/XObject stripping cannot erase watermarks baked into scanned
                pixels.
              </div>
            </div>
          )}

          {candidates && !candidates.is_raster_only_scan && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Select the watermark layers, XObjects, or text patterns to strip on the
              right, then compare Page 1 below.
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Before (Page 1)
              </div>
              <div className="flex h-[460px] items-center justify-center overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-950">
                {beforeImg ? (
                  <img
                    src={beforeImg}
                    alt="Original page 1"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-slate-400">Rendering preview...</span>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-indigo-200 bg-white p-3 dark:border-indigo-900/60 dark:bg-slate-900">
              <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                After Cleanup (Page 1)
              </div>
              <div className="flex h-[460px] items-center justify-center overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-950">
                {afterImg ? (
                  <img
                    src={afterImg}
                    alt="Cleaned page 1"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-slate-400">
                    Run "Remove Selected Watermarks" to preview cleaned output
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

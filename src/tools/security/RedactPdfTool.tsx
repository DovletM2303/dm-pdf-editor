import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { EyeOff, FolderUp, Search, ShieldAlert, Trash2 } from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { inspectPdf } from '../../lib/engineClient';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import {
  RedactionMatch,
  findRedactionMatches,
  startRedactJob,
} from '../../lib/securityClient';
import { useAppStore } from '../../store/useAppStore';
import { PdfInspectionResult } from '../../types';

interface ManualRedactionBox {
  id: string;
  page_number: number;
  rect_norm: [number, number, number, number];
}

export const RedactPdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [meta, setMeta] = useState<PdfInspectionResult | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [manualBoxes, setManualBoxes] = useState<ManualRedactionBox[]>([]);
  const [patternMatches, setPatternMatches] = useState<RedactionMatch[]>([]);
  const [selectedMatchIds, setSelectedMatchIds] = useState<string[]>([]);

  const [presets, setPresets] = useState<string[]>(['emails', 'phones']);
  const [keywordsText, setKeywordsText] = useState('');
  const [customRegex, setCustomRegex] = useState('');
  const [fillColorHex, setFillColorHex] = useState('#000000');
  const [overlayText, setOverlayText] = useState('');
  const [stripMetadata, setStripMetadata] = useState(true);
  const [scanning, setScanning] = useState(false);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [drawStart, setDrawStart] = useState<[number, number] | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<[number, number] | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  useEffect(() => {
    if (!filePath) {
      setPdfDoc(null);
      setMeta(null);
      setManualBoxes([]);
      setPatternMatches([]);
      setSelectedMatchIds([]);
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
        setCurrentPage(1);
        setManualBoxes([]);
        setPatternMatches([]);
        setSelectedMatchIds([]);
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

  const toNorm = (e: React.PointerEvent<HTMLDivElement>): [number, number] => {
    const r = overlayRef.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))),
      Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height))),
    ];
  };

  const handleFindSensitive = async () => {
    if (!filePath) return;
    setScanning(true);
    setError(null);
    try {
      const keywords = keywordsText
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean);
      const res = await findRedactionMatches({
        file_path: filePath,
        presets,
        keywords,
        custom_regex: customRegex.trim() || undefined,
      });
      setPatternMatches(res.matches);
      setSelectedMatchIds(res.matches.map((m) => m.id));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Pattern search failed.');
    } finally {
      setScanning(false);
    }
  };

  const handleApplyRedaction = async () => {
    if (!filePath || !window.dmPdfApi) return;
    const selectedMatches = patternMatches.filter((m) =>
      selectedMatchIds.includes(m.id)
    );
    const allBoxes = [
      ...manualBoxes.map((b) => ({
        page_number: b.page_number,
        rect_norm: b.rect_norm,
      })),
      ...selectedMatches.map((m) => ({
        page_number: m.page_number,
        rect_norm: m.rect_norm,
      })),
    ];

    if (allBoxes.length === 0) {
      setError('Draw redaction boxes on the page or scan for sensitive terms first.');
      return;
    }

    const baseName = meta?.file_name.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Permanently Redacted PDF',
      defaultPath: `${baseName}_redacted.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    await runJob(() =>
      startRedactJob({
        file_path: filePath,
        output_path: outPath,
        boxes: allBoxes,
        fill_color_hex: fillColorHex,
        overlay_text: overlayText,
        strip_metadata: stripMetadata,
      })
    );
  };

  const pageManualBoxes = manualBoxes.filter((b) => b.page_number === currentPage);
  const pageMatches = patternMatches.filter(
    (m) => m.page_number === currentPage && selectedMatchIds.includes(m.id)
  );

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          redactions_applied: number;
          pages_affected: number;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Redact PDF"
      subtitle="Permanently scrub sensitive text, vectors, and pixels—never just a visual black box."
      badgeText="PDF Security"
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
        filePath && (
          <div className="space-y-4">
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-[11px] text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-200">
              <div className="flex items-center gap-1.5 font-bold">
                <ShieldAlert className="h-3.5 w-3.5" />
                True Irreversible Redaction
              </div>
              <p className="mt-1 opacity-90">
                Redacted text, graphics, and underlying image pixels are physically
                destroyed from the saved file.
              </p>
            </div>

            {/* Auto-Find Patterns */}
            <div className="space-y-2 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-200">
                Search & Mark Patterns
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                {(
                  [
                    ['emails', 'Emails'],
                    ['phones', 'Phones'],
                    ['id_numbers', 'SSN / ID'],
                    ['credit_cards', 'Card Numbers'],
                  ] as const
                ).map(([id, label]) => (
                  <label key={id} className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={presets.includes(id)}
                      onChange={(e) =>
                        setPresets((prev) =>
                          e.target.checked
                            ? [...prev, id]
                            : prev.filter((p) => p !== id)
                        )
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <input
                type="text"
                value={keywordsText}
                onChange={(e) => setKeywordsText(e.target.value)}
                placeholder="Keywords (comma-separated)..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-950"
              />
              <input
                type="text"
                value={customRegex}
                onChange={(e) => setCustomRegex(e.target.value)}
                placeholder="Optional custom regex..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={scanning}
                onClick={handleFindSensitive}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300"
              >
                <Search className="h-3.5 w-3.5" />
                {scanning ? 'Scanning...' : 'Find & Mark Matches'}
              </button>
            </div>

            {patternMatches.length > 0 && (
              <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2.5 text-[11px] dark:border-slate-800">
                <div className="font-semibold text-slate-600 dark:text-slate-300">
                  Found {patternMatches.length} Match(es)
                </div>
                {patternMatches.map((m) => (
                  <label
                    key={m.id}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded px-1 py-0.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      <input
                        type="checkbox"
                        checked={selectedMatchIds.includes(m.id)}
                        onChange={(e) =>
                          setSelectedMatchIds((prev) =>
                            e.target.checked
                              ? [...prev, m.id]
                              : prev.filter((id) => id !== m.id)
                          )
                        }
                        className="h-3.5 w-3.5 rounded text-rose-600"
                      />
                      <span className="truncate font-mono">{m.matched_text}</span>
                    </span>
                    <span className="shrink-0 text-slate-400">p.{m.page_number}</span>
                  </label>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="text-slate-500">Fill Color</label>
                <input
                  type="color"
                  value={fillColorHex}
                  onChange={(e) => setFillColorHex(e.target.value)}
                  className="mt-1 h-8 w-full cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700"
                />
              </div>
              <div>
                <label className="text-slate-500">Overlay Label</label>
                <input
                  type="text"
                  value={overlayText}
                  onChange={(e) => setOverlayText(e.target.value)}
                  placeholder="e.g. REDACTED"
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={stripMetadata}
                onChange={(e) => setStripMetadata(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>Scrub author, software & XMP metadata</span>
            </label>

            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Manual boxes: {manualBoxes.length}</span>
              {manualBoxes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setManualBoxes([])}
                  className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                >
                  <Trash2 className="h-3 w-3" /> Clear Boxes
                </button>
              )}
            </div>

            <button
              type="button"
              disabled={isRunning || !meta}
              onClick={handleApplyRedaction}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-rose-500 disabled:opacity-50"
            >
              <EyeOff className="h-4 w-4" />
              Apply Permanent Redactions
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
                title="Document Scrubbed & Saved"
                outputPath={result.output_path}
                metrics={[
                  { label: 'Redactions', value: String(result.redactions_applied) },
                  { label: 'Pages Scrubbed', value: String(result.pages_affected) },
                  { label: 'Size', value: formatBytes(result.size_bytes) },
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
            title="Drop a PDF to redact sensitive info"
            subtitle="Draw redaction rectangles directly on any page or auto-scan for emails, IDs, and keywords."
            onFilesSelected={(paths) => setFilePath(paths[0])}
          />
        </div>
      ) : pdfDoc ? (
        <PdfCanvasViewport
          pdfDoc={pdfDoc}
          currentPage={currentPage}
          onPageChange={setCurrentPage}
          overlay={
            <div
              ref={overlayRef}
              onPointerDown={(e) => {
                const pt = toNorm(e);
                setDrawStart(pt);
                setDrawCurrent(pt);
              }}
              onPointerMove={(e) => {
                if (drawStart) setDrawCurrent(toNorm(e));
              }}
              onPointerUp={() => {
                if (drawStart && drawCurrent) {
                  const x0 = Math.min(drawStart[0], drawCurrent[0]);
                  const y0 = Math.min(drawStart[1], drawCurrent[1]);
                  const x1 = Math.max(drawStart[0], drawCurrent[0]);
                  const y1 = Math.max(drawStart[1], drawCurrent[1]);
                  if (x1 - x0 > 0.01 && y1 - y0 > 0.01) {
                    setManualBoxes((prev) => [
                      ...prev,
                      {
                        id: `mbox-${Date.now()}`,
                        page_number: currentPage,
                        rect_norm: [x0, y0, x1, y1],
                      },
                    ]);
                  }
                }
                setDrawStart(null);
                setDrawCurrent(null);
              }}
              className="relative h-full w-full cursor-crosshair select-none"
            >
              {pageMatches.map((m) => {
                const [x0, y0, x1, y1] = m.rect_norm;
                return (
                  <div
                    key={m.id}
                    style={{
                      left: `${x0 * 100}%`,
                      top: `${y0 * 100}%`,
                      width: `${(x1 - x0) * 100}%`,
                      height: `${(y1 - y0) * 100}%`,
                    }}
                    className="pointer-events-none absolute border border-rose-600 bg-rose-500/35"
                  />
                );
              })}

              {pageManualBoxes.map((b) => {
                const [x0, y0, x1, y1] = b.rect_norm;
                return (
                  <div
                    key={b.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setManualBoxes((prev) => prev.filter((x) => x.id !== b.id));
                    }}
                    style={{
                      left: `${x0 * 100}%`,
                      top: `${y0 * 100}%`,
                      width: `${(x1 - x0) * 100}%`,
                      height: `${(y1 - y0) * 100}%`,
                    }}
                    className="absolute cursor-pointer border-2 border-rose-600 bg-slate-950/60"
                    title="Click to remove redaction box"
                  />
                );
              })}

              {drawStart && drawCurrent && (
                <div
                  style={{
                    left: `${Math.min(drawStart[0], drawCurrent[0]) * 100}%`,
                    top: `${Math.min(drawStart[1], drawCurrent[1]) * 100}%`,
                    width: `${Math.abs(drawCurrent[0] - drawStart[0]) * 100}%`,
                    height: `${Math.abs(drawCurrent[1] - drawStart[1]) * 100}%`,
                  }}
                  className="pointer-events-none absolute border-2 border-dashed border-rose-500 bg-rose-500/20"
                />
              )}
            </div>
          }
        />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          Loading PDF...
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

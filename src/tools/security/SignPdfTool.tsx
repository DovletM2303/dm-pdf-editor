import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  Award,
  CheckCircle2,
  Eraser,
  FolderUp,
  Image as ImageIcon,
  KeyRound,
  PenTool,
  ShieldCheck,
  X,
} from 'lucide-react';
import { FileDropzone } from '../../components/common/FileDropzone';
import { JobProgressDrawer } from '../../components/common/JobProgressDrawer';
import { ResultSummaryCard } from '../../components/common/ResultSummaryCard';
import { ToolWorkspaceLayout } from '../../components/layout/ToolWorkspaceLayout';
import { PdfCanvasViewport } from '../../components/pdf/PdfCanvasViewport';
import { useJobRunner } from '../../hooks/useJobRunner';
import { formatBytes, loadPdfDocument } from '../../lib/pdfLoader';
import {
  VerifiedSignatureInfo,
  generateSelfSignedP12,
  startSignJob,
  verifyPdfSignatures,
} from '../../lib/securityClient';
import { useAppStore } from '../../store/useAppStore';

export const SignPdfTool: React.FC = () => {
  const activePdfPath = useAppStore((s) => s.activePdfPath);
  const [filePath, setFilePath] = useState<string | null>(activePdfPath);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [currentPage, setCurrentPage] = useState(1);

  const [existingSigs, setExistingSigs] = useState<VerifiedSignatureInfo[]>([]);
  const [visualMode, setVisualMode] = useState<'draw' | 'type' | 'image' | 'none'>('draw');
  const [typedText, setTypedText] = useState('Dovlet Mommadov');
  const [sigImagePath, setSigImagePath] = useState<string | null>(null);
  const [colorHex, setColorHex] = useState('#1E3A8A');
  const [includeMeta, setIncludeMeta] = useState(true);
  const [signerName, setSignerName] = useState('Dovlet Mommadov');
  const [reason, setReason] = useState('Approved');
  const [rectNorm, setRectNorm] = useState<[number, number, number, number]>([
    0.55, 0.76, 0.90, 0.90,
  ]);

  // PKCS#12 Cryptographic Certificate
  const [pfxPath, setPfxPath] = useState('');
  const [pfxPassphrase, setPfxPassphrase] = useState('');
  const [p12ModalOpen, setP12ModalOpen] = useState(false);
  const [newCertCn, setNewCertCn] = useState('Dovlet Mommadov');
  const [newCertEmail, setNewCertEmail] = useState('');
  const [newCertPass, setNewCertPass] = useState('');

  // Signature Pad
  const padRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasPadInk, setHasPadInk] = useState(false);

  // Page placement drag
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const [dragStart, setDragStart] = useState<[number, number] | null>(null);

  const { job, isRunning, error, setError, runJob, cancelActiveJob, resetJob } =
    useJobRunner();

  const refreshSignatures = (targetPath: string) => {
    verifyPdfSignatures(targetPath)
      .then((res) => setExistingSigs(res.signatures))
      .catch(() => setExistingSigs([]));
  };

  useEffect(() => {
    if (!filePath) {
      setPdfDoc(null);
      setExistingSigs([]);
      return;
    }
    let cancelled = false;
    setError(null);
    loadPdfDocument(filePath)
      .then((doc) => {
        if (cancelled) {
          doc.destroy();
          return;
        }
        setPdfDoc(doc);
        setCurrentPage(1);
        refreshSignatures(filePath);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load PDF.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, setError]);

  const clearPad = () => {
    const canvas = padRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    setHasPadInk(false);
  };

  const getPadCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = padRef.current!;
    const r = canvas.getBoundingClientRect();
    return [
      ((e.clientX - r.left) / r.width) * canvas.width,
      ((e.clientY - r.top) / r.height) * canvas.height,
    ] as const;
  };

  const handlePadDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = padRef.current?.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    const [x, y] = getPadCoords(e);
    ctx.strokeStyle = colorHex;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const handlePadMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = padRef.current?.getContext('2d');
    if (!ctx) return;
    const [x, y] = getPadCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasPadInk(true);
  };

  const handlePickSigImage = async () => {
    if (!window.dmPdfApi) return;
    const paths = await window.dmPdfApi.openFiles({
      title: 'Choose Signature Image (PNG)',
      multiple: false,
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }],
    });
    if (paths.length > 0) setSigImagePath(paths[0]);
  };

  const handlePickPfx = async () => {
    if (!window.dmPdfApi) return;
    const paths = await window.dmPdfApi.openFiles({
      title: 'Select PKCS#12 Certificate (.p12 / .pfx)',
      multiple: false,
      filters: [{ name: 'PKCS#12 Certificate', extensions: ['p12', 'pfx'] }],
    });
    if (paths.length > 0) setPfxPath(paths[0]);
  };

  const handleCreateSelfSignedP12 = async () => {
    if (!window.dmPdfApi || !newCertCn.trim()) return;
    const savePath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Personal .p12 Digital Certificate',
      defaultPath: `${newCertCn.trim().replace(/\s+/g, '_')}.p12`,
      filters: [{ name: 'PKCS#12 Certificate', extensions: ['p12'] }],
    });
    if (!savePath) return;

    try {
      const created = await generateSelfSignedP12({
        output_p12_path: savePath,
        common_name: newCertCn.trim(),
        passphrase: newCertPass,
        email: newCertEmail.trim(),
      });
      setPfxPath(created.p12_path);
      setPfxPassphrase(newCertPass);
      setSignerName(created.common_name);
      setP12ModalOpen(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create certificate.');
    }
  };

  const handleSign = async () => {
    if (!filePath || !window.dmPdfApi) return;
    if (visualMode === 'draw' && !hasPadInk) {
      setError('Draw your signature on the pad, or switch to Typed / Certificate mode.');
      return;
    }

    const baseName = filePath.split(/[/\\]/).pop()?.replace(/\.pdf$/i, '') ?? 'document';
    const outPath = await window.dmPdfApi.saveFileDialog({
      title: 'Save Signed PDF',
      defaultPath: `${baseName}_signed.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!outPath) return;

    const dataUrl =
      visualMode === 'draw' && padRef.current
        ? padRef.current.toDataURL('image/png')
        : undefined;

    const terminal = await runJob(() =>
      startSignJob({
        file_path: filePath,
        output_path: outPath,
        page_number: currentPage,
        rect_norm: rectNorm,
        visual_mode: visualMode,
        signature_data_url: dataUrl,
        signature_image_path: sigImagePath ?? undefined,
        typed_text: typedText,
        color_hex: colorHex,
        include_stamp_meta: includeMeta,
        signer_name: signerName,
        reason,
        pfx_path: pfxPath.trim() || undefined,
        pfx_passphrase: pfxPassphrase,
      })
    );
    if (terminal?.status === 'completed' && terminal.result?.output_path) {
      refreshSignatures(String(terminal.result.output_path));
    }
  };

  const toNorm = (e: React.PointerEvent<HTMLDivElement>): [number, number] => {
    const r = overlayRef.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))),
      Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height))),
    ];
  };

  const result =
    job?.status === 'completed' && job.result
      ? (job.result as {
          output_path: string;
          visual_applied: boolean;
          cryptographic_signed: boolean;
          field_name: string | null;
          size_bytes: number;
        })
      : null;

  return (
    <ToolWorkspaceLayout
      title="Sign PDF"
      subtitle="Draw, type, or upload a signature and optionally apply PKCS#12 cryptographic signing."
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
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Visual Signature
              </h3>
              <div className="mt-2 grid grid-cols-4 gap-1 text-[11px]">
                {(
                  [
                    ['draw', 'Draw'],
                    ['type', 'Type'],
                    ['image', 'PNG'],
                    ['none', 'Cert Only'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setVisualMode(id)}
                    className={`rounded-lg border py-1.5 font-semibold ${
                      visualMode === id
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                        : 'border-slate-200 text-slate-600 dark:border-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {visualMode === 'draw' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>Draw signature below</span>
                  <button
                    type="button"
                    onClick={clearPad}
                    className="inline-flex items-center gap-1 text-rose-600 hover:underline"
                  >
                    <Eraser className="h-3 w-3" /> Clear
                  </button>
                </div>
                <canvas
                  ref={padRef}
                  width={280}
                  height={100}
                  onPointerDown={handlePadDown}
                  onPointerMove={handlePadMove}
                  onPointerUp={() => {
                    drawingRef.current = false;
                  }}
                  onPointerLeave={() => {
                    drawingRef.current = false;
                  }}
                  className="w-full cursor-crosshair touch-none rounded-xl border border-slate-300 bg-white dark:border-slate-700"
                />
              </div>
            )}

            {visualMode === 'type' && (
              <input
                type="text"
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                placeholder="Type your signature..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm italic dark:border-slate-700 dark:bg-slate-950"
              />
            )}

            {visualMode === 'image' && (
              <button
                type="button"
                onClick={handlePickSigImage}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 py-3 text-xs font-medium hover:border-indigo-400 dark:border-slate-700"
              >
                <ImageIcon className="h-4 w-4 text-indigo-600" />
                {sigImagePath ? sigImagePath.split(/[/\\]/).pop() : 'Choose PNG Signature...'}
              </button>
            )}

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="text-slate-500">Signer Name</label>
                <input
                  type="text"
                  value={signerName}
                  onChange={(e) => setSignerName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="text-slate-500">Ink Color</label>
                <input
                  type="color"
                  value={colorHex}
                  onChange={(e) => setColorHex(e.target.value)}
                  className="mt-1 h-8 w-full cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700"
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={includeMeta}
                onChange={(e) => setIncludeMeta(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <span>Include signed date & metadata stamp</span>
            </label>

            {/* Optional PKCS#12 Certificate */}
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-950/50">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-200">
                  <KeyRound className="h-3.5 w-3.5 text-indigo-600" />
                  PKCS#12 Certificate (Optional)
                </span>
                <button
                  type="button"
                  onClick={() => setP12ModalOpen(true)}
                  className="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  + Create .p12
                </button>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  readOnly
                  value={pfxPath ? pfxPath.split(/[/\\]/).pop() : 'Visual signature only'}
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={handlePickPfx}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                >
                  Browse
                </button>
              </div>
              {pfxPath && (
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="password"
                    value={pfxPassphrase}
                    onChange={(e) => setPfxPassphrase(e.target.value)}
                    placeholder="Cert passphrase"
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                  />
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason"
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              )}
            </div>

            {existingSigs.length > 0 && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs dark:border-emerald-900/50 dark:bg-emerald-950/20">
                <div className="flex items-center gap-1.5 font-bold text-emerald-800 dark:text-emerald-300">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Embedded Signatures ({existingSigs.length})
                </div>
                {existingSigs.map((s) => (
                  <div key={s.field_name} className="mt-1.5 text-[11px]">
                    <div className="font-semibold">{s.signer_subject}</div>
                    <div className="text-slate-600 dark:text-slate-400">
                      Intact: {s.intact ? 'Yes' : 'No'} • {s.summary}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              disabled={isRunning || !pdfDoc}
              onClick={handleSign}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
            >
              <PenTool className="h-4 w-4" />
              Sign & Save PDF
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
                title="PDF Signed Successfully"
                subtitle={
                  result.cryptographic_signed
                    ? `Cryptographic field: ${result.field_name}`
                    : 'Visual signature embedded'
                }
                outputPath={result.output_path}
                metrics={[
                  { label: 'Visual', value: result.visual_applied ? 'Yes' : 'No' },
                  {
                    label: 'PKCS#12',
                    value: result.cryptographic_signed ? 'Verified' : 'None',
                  },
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
            title="Drop a PDF to sign"
            subtitle="Drag a signature box on the page and apply visual or PKCS#12 digital signatures."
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
              onPointerDown={(e) => setDragStart(toNorm(e))}
              onPointerMove={(e) => {
                if (!dragStart) return;
                const cur = toNorm(e);
                setRectNorm([
                  Math.min(dragStart[0], cur[0]),
                  Math.min(dragStart[1], cur[1]),
                  Math.max(dragStart[0], cur[0]),
                  Math.max(dragStart[1], cur[1]),
                ]);
              }}
              onPointerUp={() => setDragStart(null)}
              className="relative h-full w-full cursor-crosshair select-none"
            >
              <div
                style={{
                  left: `${rectNorm[0] * 100}%`,
                  top: `${rectNorm[1] * 100}%`,
                  width: `${Math.max(6, (rectNorm[2] - rectNorm[0]) * 100)}%`,
                  height: `${Math.max(4, (rectNorm[3] - rectNorm[1]) * 100)}%`,
                }}
                className="pointer-events-none absolute flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-indigo-600 bg-indigo-50/75 px-2 text-center text-xs font-semibold text-indigo-800 shadow-sm"
              >
                <PenTool className="h-4 w-4" />
                <span className="mt-0.5 truncate text-[10px]">
                  {visualMode === 'type'
                    ? typedText
                    : visualMode === 'none'
                    ? 'Digital Signature Box'
                    : 'Signature Placement (Drag on page to move/resize)'}
                </span>
              </div>
            </div>
          }
        />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-slate-500">
          Loading PDF...
        </div>
      )}

      {/* Create Self-Signed .p12 Modal */}
      {p12ModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-bold">
                <Award className="h-4 w-4 text-indigo-600" />
                Generate Personal PKCS#12 (.p12)
              </h3>
              <button
                type="button"
                onClick={() => setP12ModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="font-medium text-slate-600 dark:text-slate-300">
                  Full Name (Common Name)
                </label>
                <input
                  type="text"
                  value={newCertCn}
                  onChange={(e) => setNewCertCn(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="font-medium text-slate-600 dark:text-slate-300">
                  Email (Optional)
                </label>
                <input
                  type="email"
                  value={newCertEmail}
                  onChange={(e) => setNewCertEmail(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="font-medium text-slate-600 dark:text-slate-300">
                  Certificate Passphrase
                </label>
                <input
                  type="password"
                  value={newCertPass}
                  onChange={(e) => setNewCertPass(e.target.value)}
                  placeholder="Optional passphrase..."
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-950"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setP12ModalOpen(false)}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreateSelfSignedP12}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Generate & Attach .p12
              </button>
            </div>
          </div>
        </div>
      )}
    </ToolWorkspaceLayout>
  );
};

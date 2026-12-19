import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ChevronLeft,
  ChevronRight,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface PdfCanvasViewportProps {
  pdfDoc: PDFDocumentProxy;
  currentPage: number;
  onPageChange: (page: number) => void;
  zoom?: number;
  onZoomChange?: (zoom: number) => void;
  viewRotation?: number;
  onRotateView?: () => void;
  overlay?: React.ReactNode;
}

export const PdfCanvasViewport: React.FC<PdfCanvasViewportProps> = ({
  pdfDoc,
  currentPage,
  onPageChange,
  zoom: controlledZoom,
  onZoomChange,
  viewRotation: controlledRotation,
  onRotateView,
  overlay,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const [internalZoom, setInternalZoom] = useState(1.15);
  const [internalRot, setInternalRot] = useState(0);
  const [dims, setDims] = useState({ width: 0, height: 0 });

  const zoom = controlledZoom ?? internalZoom;
  const rotation = controlledRotation ?? internalRot;

  const setZoom = (next: number) => {
    const clamped = Math.max(0.4, Math.min(3.0, Number(next.toFixed(2))));
    if (onZoomChange) {
      onZoomChange(clamped);
    } else {
      setInternalZoom(clamped);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const renderPage = async () => {
      if (!canvasRef.current || currentPage < 1 || currentPage > pdfDoc.numPages) {
        return;
      }

      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore prior task cancel
        }
      }

      const page = await pdfDoc.getPage(currentPage);
      if (cancelled || !canvasRef.current) {
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({
        scale: zoom,
        rotation: (page.rotate + rotation) % 360,
      });

      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      setDims({
        width: Math.floor(viewport.width),
        height: Math.floor(viewport.height),
      });

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const task = page.render({ canvasContext: ctx, viewport });
      renderTaskRef.current = task;

      try {
        await task.promise;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : '';
        if (!msg.includes('Rendering cancelled')) {
          console.error('PDF page render error:', err);
        }
      }
    };

    renderPage();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore
        }
      }
    };
  }, [pdfDoc, currentPage, zoom, rotation]);

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-slate-200 bg-slate-100/80 dark:border-slate-800 dark:bg-slate-900/70">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(currentPage - 1)}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[84px] text-center text-xs font-medium text-slate-700 dark:text-slate-300">
            Page {currentPage} / {pdfDoc.numPages}
          </span>
          <button
            type="button"
            disabled={currentPage >= pdfDoc.numPages}
            onClick={() => onPageChange(currentPage + 1)}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom(zoom - 0.15)}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Zoom Out"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="min-w-[48px] text-center font-mono text-xs text-slate-700 dark:text-slate-300">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom(zoom + 0.15)}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Zoom In"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1.0)}
            className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            100%
          </button>
          <button
            type="button"
            onClick={() =>
              onRotateView
                ? onRotateView()
                : setInternalRot((r) => (r + 90) % 360)
            }
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            title="Rotate Preview 90°"
          >
            <RotateCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Page Canvas */}
      <div className="flex-1 overflow-auto p-6">
        <div className="mx-auto flex w-fit justify-center">
          <div
            className="relative overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-slate-900/10 dark:ring-white/10"
            style={{ width: dims.width || 'auto', height: dims.height || 'auto' }}
          >
            <canvas ref={canvasRef} className="block" />
            {overlay && (
              <div className="pointer-events-auto absolute inset-0">{overlay}</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

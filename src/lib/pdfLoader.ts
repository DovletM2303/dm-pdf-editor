import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { fetchPdfBytes } from './engineClient';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export async function loadPdfDocument(
  filePath: string,
  password?: string
): Promise<PDFDocumentProxy> {
  const bytes = await fetchPdfBytes(filePath);
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    password: password || undefined,
  });
  return loadingTask.promise;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

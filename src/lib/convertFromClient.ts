import { JobSnapshot } from '../types';
import { getEngineConnection } from './engineClient';

async function postJson<T>(endpoint: string, payload: unknown): Promise<T> {
  const conn = await getEngineConnection();
  const res = await fetch(`${conn.baseUrl}${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${conn.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export interface PdfToImagesParams {
  file_path: string;
  output_dir: string;
  image_format: 'jpg' | 'png';
  mode?: 'pages' | 'extract_images';
  page_range?: string;
  dpi?: number;
  jpeg_quality?: number;
  transparent_background?: boolean;
  make_zip?: boolean;
  password?: string | null;
}

export interface PdfToWordParams {
  file_path: string;
  output_path: string;
  page_range?: string;
  engine?: 'auto' | 'pdf2docx' | 'basic';
  password?: string | null;
}

export interface PdfToPowerPointParams {
  file_path: string;
  output_path: string;
  page_range?: string;
  mode?: 'editable' | 'image';
  dpi?: number;
  password?: string | null;
}

export interface PdfToExcelParams {
  file_path: string;
  output_path: string;
  page_range?: string;
  layout?: 'sheet_per_table' | 'single_sheet';
  detection?: 'auto' | 'lines' | 'text';
  export_csv?: boolean;
  password?: string | null;
}

export interface PdfToPdfaParams {
  file_path: string;
  output_path: string;
  embed_missing_fonts?: boolean;
  password?: string | null;
}

export interface PdfToTxtParams {
  file_path: string;
  output_path: string;
  page_range?: string;
  layout?: 'reading' | 'raw' | 'columns';
  page_markers?: boolean;
  strip_headers_footers?: boolean;
  utf8_bom?: boolean;
  password?: string | null;
}

export interface PdfToEpubParams {
  file_path: string;
  output_path: string;
  chapter_mode?: 'toc' | 'pages';
  pages_per_chapter?: number;
  include_images?: boolean;
  strip_headers_footers?: boolean;
  title?: string | null;
  author?: string | null;
  language?: string;
  password?: string | null;
}

export interface PdfToAudioParams {
  output_path: string;
  file_path?: string | null;
  script_text?: string | null;
  page_range?: string;
  strip_headers_footers?: boolean;
  engine?: 'sapi' | 'neural';
  voice?: string | null;
  rate?: number;
  allow_cloud?: boolean;
  password?: string | null;
}

export interface TtsVoiceItem {
  id: string;
  name: string;
  locale?: string;
}

export interface TtsVoicesResponse {
  sapi: TtsVoiceItem[];
  neural: TtsVoiceItem[];
  sapi_error?: string;
}

export interface TtsScriptPreviewResponse {
  pages: { page: number; text: string }[];
  total_chars: number;
  estimated_minutes: number;
}

export const startPdfToImagesJob = (p: PdfToImagesParams) =>
  postJson<JobSnapshot>('/api/convert-from-pdf/images', p);
export const startPdfToWordJob = (p: PdfToWordParams) =>
  postJson<JobSnapshot>('/api/convert-from-pdf/word', p);
export const startPdfToPowerPointJob = (p: PdfToPowerPointParams) =>
  postJson<JobSnapshot>('/api/convert-from-pdf/powerpoint', p);
export const startPdfToExcelJob = (p: PdfToExcelParams) =>
  postJson<JobSnapshot>('/api/convert-from-pdf/excel', p);
export const startPdfToPdfaJob = (p: PdfToPdfaParams) =>
  postJson<JobSnapshot>('/api/convert-from-pdf/pdfa', p);
export const startPdfToTxtJob = (p: PdfToTxtParams) =>
  postJson<JobSnapshot>('/api/convert-from-pdf/txt', p);
export const startPdfToEpubJob = (p: PdfToEpubParams) =>
  postJson<JobSnapshot>('/api/convert-from-pdf/epub', p);
export const startPdfToAudioJob = (p: PdfToAudioParams) =>
  postJson<JobSnapshot>('/api/convert-from-pdf/audio', p);

export function previewTtsScript(payload: {
  file_path: string;
  page_range?: string;
  strip_headers_footers?: boolean;
  password?: string | null;
}): Promise<TtsScriptPreviewResponse> {
  return postJson<TtsScriptPreviewResponse>(
    '/api/convert-from-pdf/audio/preview-script',
    payload
  );
}

export async function listTtsVoices(): Promise<TtsVoicesResponse> {
  const conn = await getEngineConnection();
  const res = await fetch(`${conn.baseUrl}/api/convert-from-pdf/audio/voices`, {
    headers: { Authorization: `Bearer ${conn.token}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch voices (${res.status})`);
  }
  return res.json();
}

export async function fetchMediaObjectUrl(filePath: string): Promise<string> {
  const conn = await getEngineConnection();
  const res = await fetch(
    `${conn.baseUrl}/api/convert-from-pdf/media?path=${encodeURIComponent(filePath)}`,
    {
      headers: { Authorization: `Bearer ${conn.token}` },
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `Failed to load media (${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

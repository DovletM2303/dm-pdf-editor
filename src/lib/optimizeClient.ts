import { getEngineConnection } from './engineClient';
import { JobSnapshot } from '../types';

async function postJson<T>(endpoint: string, body: unknown): Promise<T> {
  const conn = await getEngineConnection();
  const res = await fetch(`${conn.baseUrl}${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${conn.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export type CompressionPreset = 'lossless' | 'standard' | 'extreme' | 'custom';

export function startCompressJob(payload: {
  file_path: string;
  output_path: string;
  preset: CompressionPreset;
  target_dpi?: number;
  jpeg_quality?: number;
  grayscale_images: boolean;
  strip_metadata: boolean;
  password?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/optimize/compress', payload);
}

export interface RawProbeResult {
  file_name: string;
  file_path: string;
  file_size_bytes: number;
  has_pdf_header: boolean;
  strict_valid: boolean;
  strict_error: string | null;
}

export function probeRawPdf(filePath: string): Promise<RawProbeResult> {
  return postJson('/api/optimize/probe-raw', { file_path: filePath });
}

export function startRepairJob(payload: {
  file_path: string;
  output_path: string;
  allow_page_salvage: boolean;
  password?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/optimize/repair', payload);
}

export function startOcrJob(payload: {
  file_path: string;
  output_path: string;
  page_range: string;
  ocr_mode: 'auto_skip_text' | 'force_all_pages';
  render_dpi: number;
  min_confidence: number;
  password?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/optimize/ocr', payload);
}

export function prepareWebOcrPrompt(payload: {
  file_path: string;
  page_range?: string;
  language?: string;
  password?: string;
}): Promise<{
  prompt: string;
  page_numbers: number[];
  page_count_included: number;
  truncated: boolean;
}> {
  return postJson('/api/optimize/ocr/prepare-web-ocr', payload);
}

export type WebOcrOutputFormat = 'searchable_pdf' | 'clean_pdf' | 'txt' | 'md';

export function applyWebOcrText(payload: {
  file_path: string;
  output_path: string;
  transcribed_text: string;
  output_format: WebOcrOutputFormat;
  password?: string;
}): Promise<{
  output_path: string;
  output_format: WebOcrOutputFormat;
  pages_updated: number;
  total_words: number;
  size_bytes: number;
}> {
  return postJson('/api/optimize/ocr/apply-web-text', payload);
}

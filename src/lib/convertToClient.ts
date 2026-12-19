import { JobSnapshot } from '../types';
import { getEngineConnection } from './engineClient';

export interface ImagesToPdfParams {
  file_paths: string[];
  output_path: string;
  page_size?: string;
  orientation?: 'auto' | 'portrait' | 'landscape';
  margin_mm?: number;
  image_fit?: 'contain' | 'cover';
  auto_orient_exif?: boolean;
}

export interface WordToPdfParams {
  file_path: string;
  output_path: string;
  allow_native_office?: boolean;
  page_size?: string;
  margin_mm?: number;
}

export interface PowerPointToPdfParams {
  file_path: string;
  output_path: string;
  allow_native_office?: boolean;
  include_notes?: boolean;
}

export interface ExcelToPdfParams {
  file_path: string;
  output_path: string;
  allow_native_office?: boolean;
  orientation?: 'portrait' | 'landscape';
  page_size?: string;
  fit_to_width?: boolean;
  include_gridlines?: boolean;
  sheet_names?: string[] | null;
}

export interface HtmlToPdfParams {
  output_path: string;
  file_path?: string | null;
  raw_html?: string | null;
  page_size?: string;
  orientation?: 'portrait' | 'landscape';
  margin_mm?: number;
  print_background?: boolean;
}

export interface MarkdownToPdfParams {
  output_path: string;
  file_path?: string | null;
  raw_markdown?: string | null;
  theme?: 'modern' | 'academic' | 'github';
  page_size?: string;
  orientation?: 'portrait' | 'landscape';
  margin_mm?: number;
  include_toc?: boolean;
}

export interface TxtToPdfParams {
  output_path: string;
  file_path?: string | null;
  raw_text?: string | null;
  font_family?: 'sans' | 'serif' | 'mono';
  font_size_pt?: number;
  line_height?: number;
  page_size?: string;
  orientation?: 'portrait' | 'landscape';
  margin_mm?: number;
  show_line_numbers?: boolean;
}

export interface EpubToPdfParams {
  file_path: string;
  output_path: string;
  page_size?: string;
  margin_mm?: number;
  font_scale_pct?: number;
}

export interface LatexToPdfParams {
  output_path: string;
  file_path?: string | null;
  raw_latex?: string | null;
  page_size?: string;
  margin_mm?: number;
  prefer_native_tex?: boolean;
}

export interface EmailToPdfParams {
  file_path: string;
  output_path: string;
  page_size?: string;
  include_attachment_list?: boolean;
  include_raw_headers?: boolean;
}

async function postConvertJob<T>(endpoint: string, payload: T): Promise<JobSnapshot> {
  const conn = await getEngineConnection();
  const res = await fetch(`${conn.baseUrl}/api/convert-to-pdf/${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${conn.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `Conversion request failed (${res.status})`);
  }
  return res.json();
}

export const startImagesToPdfJob = (p: ImagesToPdfParams) => postConvertJob('images', p);
export const startWordToPdfJob = (p: WordToPdfParams) => postConvertJob('word', p);
export const startPowerPointToPdfJob = (p: PowerPointToPdfParams) =>
  postConvertJob('powerpoint', p);
export const startExcelToPdfJob = (p: ExcelToPdfParams) => postConvertJob('excel', p);
export const startHtmlToPdfJob = (p: HtmlToPdfParams) => postConvertJob('html', p);
export const startMarkdownToPdfJob = (p: MarkdownToPdfParams) =>
  postConvertJob('markdown', p);
export const startTxtToPdfJob = (p: TxtToPdfParams) => postConvertJob('txt', p);
export const startEpubToPdfJob = (p: EpubToPdfParams) => postConvertJob('epub', p);
export const startLatexToPdfJob = (p: LatexToPdfParams) => postConvertJob('latex', p);
export const startEmailToPdfJob = (p: EmailToPdfParams) => postConvertJob('email', p);

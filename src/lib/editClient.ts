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

export function startRotateJob(payload: {
  file_path: string;
  output_path: string;
  angle_delta: number;
  scope: 'all' | 'odd' | 'even' | 'portrait' | 'landscape' | 'custom';
  page_range?: string;
  per_page_deltas?: Record<string, number>;
}): Promise<JobSnapshot> {
  return postJson('/api/edit/rotate', payload);
}

export function startPageNumbersJob(payload: {
  file_path: string;
  output_path: string;
  position: string;
  format_template:
    | 'n'
    | 'n_of_total'
    | 'page_n'
    | 'page_n_of_total'
    | 'roman_lower'
    | 'roman_upper'
    | 'custom';
  custom_format?: string;
  start_number: number;
  skip_first_n: number;
  page_range?: string;
  font_size: number;
  color_hex: string;
  margin_pt: number;
  background_pill: boolean;
}): Promise<JobSnapshot> {
  return postJson('/api/edit/page-numbers', payload);
}

export function startCropJob(payload: {
  file_path: string;
  output_path: string;
  margins_pct: { top: number; right: number; bottom: number; left: number };
  scope: 'all' | 'odd' | 'even' | 'custom';
  page_range?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/edit/crop', payload);
}

export function startAddWatermarkJob(payload: {
  file_path: string;
  output_path: string;
  watermark_type: 'text' | 'image';
  text?: string;
  image_path?: string;
  font_size: number;
  color_hex: string;
  opacity: number;
  rotation: number;
  position: string;
  scale: number;
  layer: 'over' | 'under';
  add_as_ocg: boolean;
  page_range?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/edit/add-watermark', payload);
}

export interface WatermarkCandidatesResponse {
  file_name: string;
  page_count: number;
  annotations: {
    id: string;
    kind: string;
    subtype: string;
    label: string;
    count: number;
    pages: number[];
  }[];
  ocg_layers: {
    id: string;
    kind: string;
    xref: number;
    name: string;
    auto_selected: boolean;
  }[];
  xobjects: {
    id: string;
    kind: string;
    xref: number;
    name: string;
    pages: number[];
  }[];
  text_patterns: {
    id: string;
    kind: string;
    text: string;
    font_size: number;
    pages: number[];
    auto_selected: boolean;
  }[];
  is_raster_only_scan: boolean;
}

export function inspectWatermarkCandidates(
  filePath: string
): Promise<WatermarkCandidatesResponse> {
  return postJson('/api/edit/watermark-candidates', { file_path: filePath });
}

export function startRemoveWatermarkJob(payload: {
  file_path: string;
  output_path: string;
  strip_annotations: boolean;
  remove_ocg_xrefs: number[];
  remove_xobject_xrefs: number[];
  remove_text_patterns: string[];
}): Promise<JobSnapshot> {
  return postJson('/api/edit/remove-watermark', payload);
}

export function renderEditPreview(
  filePath: string,
  pageNumber = 1,
  dpi = 110
): Promise<{ page_number: number; page_count: number; data_url: string }> {
  return postJson('/api/edit/render-preview', {
    file_path: filePath,
    page_number: pageNumber,
    dpi,
  });
}

export interface PageTextBlock {
  id: string;
  text: string;
  bbox_norm: [number, number, number, number];
  font_size: number;
  color_hex: string;
  is_bold: boolean;
}

export function fetchPageTextBlocks(
  filePath: string,
  pageNumber: number
): Promise<{
  page_number: number;
  width_pt: number;
  height_pt: number;
  blocks: PageTextBlock[];
}> {
  return postJson('/api/edit/page-text-blocks', {
    file_path: filePath,
    page_number: pageNumber,
  });
}

export function startApplyEditsJob(payload: {
  file_path: string;
  output_path: string;
  text_replacements: {
    page_number: number;
    bbox_norm: [number, number, number, number];
    new_text: string;
    font_size: number;
    color_hex: string;
    is_bold: boolean;
  }[];
  elements: Record<string, unknown>[];
}): Promise<JobSnapshot> {
  return postJson('/api/edit/apply-edits', payload);
}

export interface AcroFormField {
  field_name: string;
  field_label: string;
  field_type: 'text' | 'checkbox' | 'radio' | 'combobox' | 'listbox' | 'other';
  field_value: string | boolean;
  choices: string[];
  page_number: number;
  rect_norm: [number, number, number, number];
  read_only: boolean;
}

export function fetchFormFields(filePath: string): Promise<{
  file_path: string;
  page_count: number;
  fields: AcroFormField[];
}> {
  return postJson('/api/edit/form-fields', { file_path: filePath });
}

export function startApplyFormsJob(payload: {
  file_path: string;
  output_path: string;
  field_updates: Record<string, string | boolean>;
  new_fields: {
    page_number: number;
    field_name: string;
    field_type: 'text' | 'checkbox' | 'combobox';
    rect_norm: [number, number, number, number];
    default_value: string | boolean;
    choices?: string[];
  }[];
  flatten: boolean;
}): Promise<JobSnapshot> {
  return postJson('/api/edit/apply-forms', payload);
}

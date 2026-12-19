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

async function getJson<T>(endpoint: string): Promise<T> {
  const conn = await getEngineConnection();
  const res = await fetch(`${conn.baseUrl}${endpoint}`, {
    headers: { Authorization: `Bearer ${conn.token}` },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export interface MergeItemPayload {
  file_path: string;
  page_range?: string;
  password?: string;
}

export function startMergeJob(payload: {
  items: MergeItemPayload[];
  output_path: string;
  preserve_bookmarks: boolean;
  add_file_bookmarks: boolean;
  insert_blank_separator: boolean;
}): Promise<JobSnapshot> {
  return postJson('/api/organize/merge', payload);
}

export function startSplitJob(payload: {
  file_path: string;
  mode: 'ranges' | 'every_n' | 'bookmarks' | 'max_size_mb';
  output_dir?: string;
  package_as_zip: boolean;
  output_zip_path?: string;
  ranges_spec?: string;
  every_n?: number;
  bookmark_level?: number;
  max_size_mb?: number;
  password?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/organize/split', payload);
}

export function detectBlankPages(
  filePath: string,
  password?: string
): Promise<{ file_path: string; page_count: number; blank_pages: number[] }> {
  return postJson('/api/organize/detect-blank-pages', {
    file_path: filePath,
    password: password ?? null,
  });
}

export function startRemovePagesJob(payload: {
  file_path: string;
  output_path: string;
  pages_to_remove: number[] | string;
  password?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/organize/remove-pages', payload);
}

export function startExtractPagesJob(payload: {
  file_path: string;
  pages_to_extract: number[] | string;
  combine_into_single_pdf: boolean;
  output_path?: string;
  output_dir?: string;
  package_as_zip: boolean;
  password?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/organize/extract-pages', payload);
}

export interface OrganizeOperationPayload {
  kind: 'source_page' | 'blank_page';
  source_index: number;
  page_number: number;
  rotation_delta: number;
  width_pt?: number;
  height_pt?: number;
}

export function startOrganizePagesJob(payload: {
  sources: { file_path: string; password?: string }[];
  operations: OrganizeOperationPayload[];
  output_path: string;
}): Promise<JobSnapshot> {
  return postJson('/api/organize/organize-pages', payload);
}

export interface WiaScannerInfo {
  device_id: string;
  name: string;
}

export function listWiaScanners(): Promise<{
  available: boolean;
  scanners: WiaScannerInfo[];
  message: string;
}> {
  return getJson('/api/organize/scanners');
}

export function acquireWiaScan(deviceId?: string): Promise<{
  acquired: boolean;
  file_path?: string;
  file_name?: string;
  width?: number;
  height?: number;
  message?: string;
}> {
  return postJson('/api/organize/scan-wia', { device_id: deviceId ?? null });
}

export function saveScanCapture(dataUrl: string): Promise<{
  file_path: string;
  file_name: string;
  width: number;
  height: number;
}> {
  return postJson('/api/organize/scan-capture', { data_url: dataUrl });
}

export type ScanEnhancementMode =
  | 'original'
  | 'magic_clean'
  | 'grayscale'
  | 'bw_high_contrast';

export function fetchScanPreview(payload: {
  image_path: string;
  auto_deskew: boolean;
  enhancement_mode: ScanEnhancementMode;
  auto_trim_borders: boolean;
  rotation: number;
}): Promise<{
  original_data_url: string;
  enhanced_data_url: string;
  detected_skew_deg: number;
}> {
  return postJson('/api/organize/scan-preview', payload);
}

export function startScanToPdfJob(payload: {
  items: {
    image_path: string;
    rotation: number;
    auto_deskew?: boolean;
    enhancement_mode?: ScanEnhancementMode;
    auto_trim_borders?: boolean;
  }[];
  output_path: string;
  page_size: 'A4' | 'Letter' | 'Fit';
  margin_pt: number;
  default_auto_deskew: boolean;
  default_enhancement_mode: ScanEnhancementMode;
  default_auto_trim: boolean;
  jpeg_quality: number;
}): Promise<JobSnapshot> {
  return postJson('/api/organize/scan-to-pdf', payload);
}

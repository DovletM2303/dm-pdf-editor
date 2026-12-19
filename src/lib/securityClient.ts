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

export interface SecurityProbeResult {
  file_name: string;
  file_path: string;
  file_size_bytes: number;
  is_encrypted: boolean;
  needs_open_password: boolean;
  password_valid: boolean | null;
  encryption_bits: number;
  page_count: number;
  permissions: Record<string, boolean>;
}

export function probePdfSecurity(
  filePath: string,
  password?: string
): Promise<SecurityProbeResult> {
  return postJson('/api/security/probe', {
    file_path: filePath,
    password: password ?? null,
  });
}

export function startUnlockJob(payload: {
  file_path: string;
  output_path: string;
  password?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/security/unlock', payload);
}

export function startProtectJob(payload: {
  file_path: string;
  output_path: string;
  user_password: string;
  owner_password: string;
  allow_print: boolean;
  allow_copy: boolean;
  allow_modify: boolean;
  allow_annotate: boolean;
  encrypt_metadata: boolean;
}): Promise<JobSnapshot> {
  return postJson('/api/security/protect', payload);
}

export function generateSelfSignedP12(payload: {
  output_p12_path: string;
  common_name: string;
  passphrase: string;
  email?: string;
  organization?: string;
}): Promise<{ p12_path: string; common_name: string; valid_days: number }> {
  return postJson('/api/security/generate-p12', payload);
}

export interface VerifiedSignatureInfo {
  field_name: string;
  signer_subject: string;
  intact: boolean;
  valid: boolean;
  summary: string;
}

export function verifyPdfSignatures(filePath: string): Promise<{
  signature_count: number;
  signatures: VerifiedSignatureInfo[];
}> {
  return postJson('/api/security/verify-signatures', { file_path: filePath });
}

export function startSignJob(payload: {
  file_path: string;
  output_path: string;
  page_number: number;
  rect_norm: [number, number, number, number];
  visual_mode: 'draw' | 'type' | 'image' | 'none';
  signature_data_url?: string;
  signature_image_path?: string;
  typed_text?: string;
  color_hex: string;
  include_stamp_meta: boolean;
  signer_name: string;
  reason: string;
  location?: string;
  pfx_path?: string;
  pfx_passphrase?: string;
}): Promise<JobSnapshot> {
  return postJson('/api/security/sign', payload);
}

export interface RedactionMatch {
  id: string;
  page_number: number;
  category: string;
  matched_text: string;
  rect_norm: [number, number, number, number];
}

export function findRedactionMatches(payload: {
  file_path: string;
  presets: string[];
  keywords: string[];
  custom_regex?: string;
}): Promise<{ total_matches: number; matches: RedactionMatch[] }> {
  return postJson('/api/security/find-redactions', payload);
}

export function startRedactJob(payload: {
  file_path: string;
  output_path: string;
  boxes: { page_number: number; rect_norm: [number, number, number, number] }[];
  fill_color_hex: string;
  overlay_text: string;
  strip_metadata: boolean;
}): Promise<JobSnapshot> {
  return postJson('/api/security/redact', payload);
}

export interface ComparePageReport {
  page_number: number;
  status: 'identical' | 'modified' | 'added_page' | 'removed_page';
  visual_diff_pct: number;
  added_lines: number;
  removed_lines: number;
  text_diff: { op: 'equal' | 'insert' | 'delete'; lines: string[] }[];
}

export function startCompareJob(payload: {
  file_path_a: string;
  file_path_b: string;
}): Promise<JobSnapshot> {
  return postJson('/api/security/compare', payload);
}

export function fetchCompareOverlay(payload: {
  file_path_a: string;
  file_path_b: string;
  page_number: number;
  dpi?: number;
}): Promise<{
  page_number: number;
  visual_diff_pct: number;
  left_data_url: string;
  right_data_url: string;
  overlay_data_url: string;
}> {
  return postJson('/api/security/compare-overlay', payload);
}

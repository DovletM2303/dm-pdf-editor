import { AppSettings, JobSnapshot } from '../types';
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

export interface PdfToMarkdownParams {
  file_path: string;
  output_path: string;
  page_range?: string;
  extract_images?: boolean;
  image_dpi?: number;
  include_headers?: boolean;
  include_footers?: boolean;
  page_separators?: boolean;
  table_output?: 'markdown' | 'html';
  password?: string | null;
}

export interface MathOcrStatusResponse {
  onnx_package_installed: boolean;
  models_downloaded: boolean;
  model_dir: string;
  offline_fallback_ready: boolean;
}

export interface MathSnipParams {
  file_path: string;
  page_number: number;
  rect_norm: [number, number, number, number];
  dpi?: number;
  engine?: 'auto' | 'onnx' | 'fast_text';
  vision_mode?: 'none' | 'ollama' | 'cloud';
  allow_cloud?: boolean;
  cloud_provider?: string;
  cloud_api_key?: string;
  cloud_model?: string;
  ollama_base_url?: string;
  ollama_model?: string;
  password?: string | null;
}

export interface MathSnipResult {
  page_number: number;
  rect_norm: [number, number, number, number];
  latex: string;
  engine_used: string;
  crop_data_url: string;
  warnings: string[];
}

export interface MathDocumentParams {
  file_path: string;
  output_path: string;
  page_range?: string;
  output_format?: 'md' | 'tex';
  engine?: 'auto' | 'onnx' | 'fast_text';
  dpi?: number;
  password?: string | null;
}

export const startPdfToMarkdownJob = (p: PdfToMarkdownParams) =>
  postJson<JobSnapshot>('/api/intelligence/pdf-to-markdown', p);

export async function getMathOcrStatus(): Promise<MathOcrStatusResponse> {
  const conn = await getEngineConnection();
  const res = await fetch(`${conn.baseUrl}/api/intelligence/math-ocr/status`, {
    headers: { Authorization: `Bearer ${conn.token}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to inspect Math OCR status (${res.status})`);
  }
  return res.json();
}

export const recognizeMathSnip = (p: MathSnipParams) =>
  postJson<MathSnipResult>('/api/intelligence/math-ocr/snip', p);

export const startMathOcrDocumentJob = (p: MathDocumentParams) =>
  postJson<JobSnapshot>('/api/intelligence/math-ocr/document', p);

export const exportMathSnips = (p: {
  snips: { page_number: number; latex: string; label?: string }[];
  output_path: string;
  output_format: 'tex' | 'md';
  document_title?: string;
}) =>
  postJson<{ output_path: string; snip_count: number; output_bytes: number }>(
    '/api/intelligence/math-ocr/export-snips',
    p
  );

export type PreferAiProvider = 'auto' | 'cloud' | 'ollama' | 'offline_builtin';

export interface AiConfigPayload {
  ai_mode: 'offline' | 'hybrid';
  cloud_consent_granted: boolean;
  cloud_provider: 'gemini' | 'openai' | 'anthropic' | 'openrouter';
  cloud_api_key: string;
  cloud_model: string;
  ollama_base_url: string;
  ollama_model: string;
  prefer_provider: PreferAiProvider;
}

export function buildAiConfig(
  settings: AppSettings,
  preferProvider: PreferAiProvider = 'auto'
): AiConfigPayload {
  return {
    ai_mode: settings.aiMode,
    cloud_consent_granted: settings.cloudConsentGranted,
    cloud_provider: settings.cloudProvider,
    cloud_api_key: settings.cloudApiKey,
    cloud_model: settings.cloudModel,
    ollama_base_url: settings.ollamaBaseUrl,
    ollama_model: settings.ollamaModel,
    prefer_provider: preferProvider,
  };
}

export interface AiProbeResponse {
  active_tier: 'cloud' | 'ollama' | 'offline_builtin';
  engine_label: string;
  cloud_consented: boolean;
  ollama_reachable: boolean;
  ollama_models: string[];
}

export interface FlashcardItem {
  id: string;
  front: string;
  back: string;
  page_number: number;
  tag: string;
}

export interface QuizQuestionItem {
  id: string;
  type: 'mcq' | 'tf' | 'short';
  question: string;
  options: string[];
  correct_answer: string;
  explanation: string;
  page_number: number;
}

export const probeAiProvider = (cfg: AiConfigPayload) =>
  postJson<AiProbeResponse>('/api/intelligence/ai/probe', cfg);

export const startSummarizeJob = (p: {
  file_path: string;
  style?: 'executive' | 'bullets' | 'chapters' | 'study_notes';
  page_range?: string;
  max_points?: number;
  output_language?: string;
  ai_config: AiConfigPayload;
  password?: string | null;
}) => postJson<JobSnapshot>('/api/intelligence/summarize', p);

export const exportSummary = (p: {
  summary_markdown: string;
  output_path: string;
  output_format: 'md' | 'pdf';
}) =>
  postJson<{ output_path: string; output_format: string; output_bytes: number }>(
    '/api/intelligence/summarize/export',
    p
  );

export const startTranslateJob = (p: {
  file_path: string;
  output_path: string;
  target_language: string;
  source_language?: string;
  output_mode?: 'pdf' | 'bilingual_md';
  page_range?: string;
  ai_config: AiConfigPayload;
  password?: string | null;
}) => postJson<JobSnapshot>('/api/intelligence/translate', p);

export const startStudyDeckJob = (p: {
  file_path: string;
  page_range?: string;
  mode?: 'both' | 'flashcards' | 'quiz';
  num_flashcards?: number;
  num_questions?: number;
  difficulty?: 'beginner' | 'intermediate' | 'advanced';
  ai_config: AiConfigPayload;
  password?: string | null;
}) => postJson<JobSnapshot>('/api/intelligence/study-deck/generate', p);

export const exportFlashcards = (p: {
  flashcards: FlashcardItem[];
  output_path: string;
  export_format: 'apkg' | 'csv' | 'json';
  deck_name?: string;
}) =>
  postJson<{
    output_path: string;
    export_format: string;
    card_count: number;
    output_bytes: number;
  }>('/api/intelligence/study-deck/export-flashcards', p);

export const exportQuizPdf = (p: {
  quiz: QuizQuestionItem[];
  output_path: string;
  title?: string;
  include_answer_key?: boolean;
}) =>
  postJson<{ output_path: string; question_count: number; output_bytes: number }>(
    '/api/intelligence/study-deck/export-quiz-pdf',
    p
  );

export const prepareWebBridgePrompt = (p: {
  file_path: string;
  task: 'summarize' | 'translate' | 'study_deck';
  page_range?: string;
  style?: string;
  max_points?: number;
  output_language?: string;
  target_language?: string;
  mode?: string;
  num_flashcards?: number;
  num_questions?: number;
  difficulty?: string;
  password?: string | null;
}) =>
  postJson<{
    prompt: string;
    char_count: number;
    page_count_included: number;
    truncated: boolean;
  }>('/api/intelligence/web-bridge/prepare', p);

export const importWebStudyDeck = (raw_reply: string) =>
  postJson<{
    flashcards: FlashcardItem[];
    quiz: QuizQuestionItem[];
  }>('/api/intelligence/web-bridge/import-study-deck', { raw_reply });

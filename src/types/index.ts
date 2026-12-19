export type ToolCategoryId =
  | 'organize'
  | 'optimize'
  | 'convert-to-pdf'
  | 'convert-from-pdf'
  | 'edit'
  | 'security'
  | 'intelligence';

export interface ToolCategoryMeta {
  id: ToolCategoryId;
  label: string;
  accentText: string;
  accentBg: string;
  accentBorder: string;
  iconBg: string;
}

export interface ToolDefinition {
  id: string;
  name: string;
  description: string;
  category: ToolCategoryId;
  milestone: number;
  implemented?: boolean;
  isExtended?: boolean;
  acceptedExtensions: string[];
  keywords: string[];
}

export interface PageSummary {
  page_number: number;
  width_pt: number;
  height_pt: number;
  rotation: number;
  image_count: number;
  char_count: number;
  annotation_count: number;
  widget_count: number;
}

export interface OcgLayerInfo {
  xref: number;
  name: string;
  on: boolean;
}

export interface PdfInspectionResult {
  file_name: string;
  file_path: string;
  file_size_bytes: number;
  page_count: number;
  is_encrypted: boolean;
  needs_password: boolean;
  pdf_version: string;
  title: string;
  author: string;
  subject: string;
  creator: string;
  producer: string;
  has_acroform: boolean;
  form_field_count: number;
  bookmark_count: number;
  has_text_layer: boolean;
  total_images: number;
  ocg_layers: OcgLayerInfo[];
  pages: PageSummary[];
}

export interface JobSnapshot {
  job_id: string;
  job_type: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  message: string;
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: number;
  updated_at: number;
}

export interface EngineConnectionInfo {
  baseUrl: string;
  token: string;
  port: number;
  pid: number | null;
}

export type AiMode = 'offline' | 'hybrid';
export type CloudProvider = 'gemini' | 'openai' | 'anthropic' | 'openrouter';
export type WebSubscriptionService = 'gemini' | 'claude' | 'chatgpt';
export type AppLanguage = 'en' | 'tr';

export interface AppSettings {
  language: AppLanguage;
  theme: 'light' | 'dark';
  aiMode: AiMode;
  preferredWebAi: WebSubscriptionService;
  cloudConsentGranted: boolean;
  cloudProvider: CloudProvider;
  cloudApiKey: string;
  cloudModel: string;
  ollamaBaseUrl: string;
  ollamaModel: string;
  defaultOutputDir: string;
}

export interface RecentFileEntry {
  path: string;
  name: string;
  pageCount: number;
  sizeBytes: number;
  openedAt: number;
}

export interface DmPdfElectronBridge {
  getEngineConnection: () => Promise<EngineConnectionInfo>;
  openFiles: (options?: {
    title?: string;
    multiple?: boolean;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<string[]>;
  pickDirectory: (title?: string) => Promise<string | null>;
  saveFileDialog: (options?: {
    title?: string;
    defaultPath?: string;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<string | null>;
  showItemInFolder: (filePath: string) => Promise<void>;
  openPath: (filePath: string) => Promise<string>;
  openExternal: (url: string) => Promise<void>;
  printHtmlToPdf: (options: {
    html: string;
    outputPath: string;
    landscape?: boolean;
    pageSize?: 'A4' | 'Letter' | 'Legal';
    printBackground?: boolean;
  }) => Promise<{ outputPath: string; sizeBytes: number }>;
  getPathForFile: (file: File) => string;
}

declare global {
  interface Window {
    dmPdfApi?: DmPdfElectronBridge;
  }
}

import {
  AlignLeft,
  Archive,
  BookOpen,
  BookText,
  Calculator,
  CheckSquare,
  Code2,
  Columns2,
  Crop,
  Eraser,
  EyeOff,
  FileCode,
  FileCode2,
  FileImage,
  FileOutput,
  FileText,
  FileType2,
  FileX2,
  Hash,
  Headphones,
  Image,
  ImageDown,
  Languages,
  Layers,
  LayoutGrid,
  ListChecks,
  Lock,
  type LucideIcon,
  Mail,
  Merge,
  Minimize2,
  PenLine,
  PenTool,
  Presentation,
  RotateCw,
  ScanLine,
  ScanText,
  Scissors,
  Sigma,
  Stamp,
  Table,
  Unlock,
  Wrench,
} from 'lucide-react';

const TOOL_ICON_MAP: Record<string, LucideIcon> = {
  // Organize PDF
  'merge-pdf': Merge,
  'split-pdf': Scissors,
  'remove-pages': FileX2,
  'extract-pages': FileOutput,
  'organize-pdf': LayoutGrid,
  'scan-to-pdf': ScanLine,

  // Optimize PDF
  'compress-pdf': Minimize2,
  'repair-pdf': Wrench,
  'ocr-pdf': ScanText,

  // Convert to PDF
  'images-to-pdf': Image,
  'word-to-pdf': FileText,
  'powerpoint-to-pdf': Presentation,
  'excel-to-pdf': Table,
  'html-to-pdf': Code2,
  'markdown-to-pdf': FileCode2,
  'txt-to-pdf': AlignLeft,
  'epub-to-pdf': BookOpen,
  'latex-to-pdf': Sigma,
  'email-to-pdf': Mail,

  // Convert from PDF
  'pdf-to-jpg': FileImage,
  'pdf-to-png': ImageDown,
  'pdf-to-word': FileType2,
  'pdf-to-powerpoint': Presentation,
  'pdf-to-excel': Table,
  'pdf-to-pdfa': Archive,
  'pdf-to-txt': FileText,
  'pdf-to-epub': BookText,
  'pdf-to-audio': Headphones,

  // Edit PDF
  'rotate-pdf': RotateCw,
  'add-page-numbers': Hash,
  'add-watermark': Stamp,
  'remove-watermark': Eraser,
  'crop-pdf': Crop,
  'edit-pdf': PenLine,
  'pdf-forms': CheckSquare,

  // PDF Security
  'unlock-pdf': Unlock,
  'protect-pdf': Lock,
  'sign-pdf': PenTool,
  'redact-pdf': EyeOff,
  'compare-pdf': Columns2,

  // PDF Intelligence
  'pdf-to-markdown': FileCode,
  'math-ocr-latex': Calculator,
  'ai-summarizer': ListChecks,
  'translate-pdf': Languages,
  'pdf-to-flashcards-quiz': Layers,
};

export function getToolIcon(toolId: string): LucideIcon {
  return TOOL_ICON_MAP[toolId] ?? FileText;
}

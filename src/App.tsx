import React, { Suspense, lazy } from 'react';
import { Hammer, Loader2, Wrench } from 'lucide-react';
import { ToolErrorBoundary } from './components/common/ToolErrorBoundary';
import { AppShell } from './components/layout/AppShell';
import { ToolWorkspaceLayout } from './components/layout/ToolWorkspaceLayout';
import { TOOL_REGISTRY, getCategoryMeta } from './lib/toolRegistry';
import { useI18n } from './lib/i18n';
import { useAppStore } from './store/useAppStore';

function lazyNamed<TModule extends Record<string, unknown>>(
  loader: () => Promise<TModule>,
  exportName: keyof TModule
): React.LazyExoticComponent<React.ComponentType> {
  return lazy(async () => {
    const mod = await loader();
    return { default: mod[exportName] as React.ComponentType };
  });
}

const ToolDashboard = lazyNamed(() => import('./tools/ToolDashboard'), 'ToolDashboard');
const PdfInspectorWorkspace = lazyNamed(
  () => import('./tools/PdfInspectorWorkspace'),
  'PdfInspectorWorkspace'
);

const TOOL_COMPONENTS: Record<
  string,
  React.LazyExoticComponent<React.ComponentType>
> = {
  'merge-pdf': lazyNamed(() => import('./tools/organize/MergePdfTool'), 'MergePdfTool'),
  'split-pdf': lazyNamed(() => import('./tools/organize/SplitPdfTool'), 'SplitPdfTool'),
  'remove-pages': lazyNamed(
    () => import('./tools/organize/RemovePagesTool'),
    'RemovePagesTool'
  ),
  'extract-pages': lazyNamed(
    () => import('./tools/organize/ExtractPagesTool'),
    'ExtractPagesTool'
  ),
  'organize-pdf': lazyNamed(
    () => import('./tools/organize/OrganizePdfTool'),
    'OrganizePdfTool'
  ),
  'scan-to-pdf': lazyNamed(
    () => import('./tools/organize/ScanToPdfTool'),
    'ScanToPdfTool'
  ),
  'compress-pdf': lazyNamed(
    () => import('./tools/optimize/CompressPdfTool'),
    'CompressPdfTool'
  ),
  'repair-pdf': lazyNamed(
    () => import('./tools/optimize/RepairPdfTool'),
    'RepairPdfTool'
  ),
  'ocr-pdf': lazyNamed(() => import('./tools/optimize/OcrPdfTool'), 'OcrPdfTool'),
  'rotate-pdf': lazyNamed(() => import('./tools/edit/RotatePdfTool'), 'RotatePdfTool'),
  'add-page-numbers': lazyNamed(
    () => import('./tools/edit/PageNumbersTool'),
    'PageNumbersTool'
  ),
  'add-watermark': lazyNamed(
    () => import('./tools/edit/AddWatermarkTool'),
    'AddWatermarkTool'
  ),
  'remove-watermark': lazyNamed(
    () => import('./tools/edit/RemoveWatermarkTool'),
    'RemoveWatermarkTool'
  ),
  'crop-pdf': lazyNamed(() => import('./tools/edit/CropPdfTool'), 'CropPdfTool'),
  'edit-pdf': lazyNamed(() => import('./tools/edit/EditPdfTool'), 'EditPdfTool'),
  'pdf-forms': lazyNamed(() => import('./tools/edit/PdfFormsTool'), 'PdfFormsTool'),
  'unlock-pdf': lazyNamed(
    () => import('./tools/security/UnlockPdfTool'),
    'UnlockPdfTool'
  ),
  'protect-pdf': lazyNamed(
    () => import('./tools/security/ProtectPdfTool'),
    'ProtectPdfTool'
  ),
  'sign-pdf': lazyNamed(() => import('./tools/security/SignPdfTool'), 'SignPdfTool'),
  'redact-pdf': lazyNamed(
    () => import('./tools/security/RedactPdfTool'),
    'RedactPdfTool'
  ),
  'compare-pdf': lazyNamed(
    () => import('./tools/security/ComparePdfTool'),
    'ComparePdfTool'
  ),
  'images-to-pdf': lazyNamed(
    () => import('./tools/convert_to/ImagesToPdfTool'),
    'ImagesToPdfTool'
  ),
  'word-to-pdf': lazyNamed(
    () => import('./tools/convert_to/OfficeToPdfTool'),
    'WordToPdfTool'
  ),
  'powerpoint-to-pdf': lazyNamed(
    () => import('./tools/convert_to/OfficeToPdfTool'),
    'PowerPointToPdfTool'
  ),
  'excel-to-pdf': lazyNamed(
    () => import('./tools/convert_to/OfficeToPdfTool'),
    'ExcelToPdfTool'
  ),
  'html-to-pdf': lazyNamed(
    () => import('./tools/convert_to/MarkupToPdfTool'),
    'HtmlToPdfTool'
  ),
  'markdown-to-pdf': lazyNamed(
    () => import('./tools/convert_to/MarkupToPdfTool'),
    'MarkdownToPdfTool'
  ),
  'txt-to-pdf': lazyNamed(
    () => import('./tools/convert_to/MarkupToPdfTool'),
    'TxtToPdfTool'
  ),
  'epub-to-pdf': lazyNamed(
    () => import('./tools/convert_to/EbookAndEmailToPdfTool'),
    'EpubToPdfTool'
  ),
  'latex-to-pdf': lazyNamed(
    () => import('./tools/convert_to/MarkupToPdfTool'),
    'LatexToPdfTool'
  ),
  'email-to-pdf': lazyNamed(
    () => import('./tools/convert_to/EbookAndEmailToPdfTool'),
    'EmailToPdfTool'
  ),
  'pdf-to-jpg': lazyNamed(
    () => import('./tools/convert_from/PdfToImagesTool'),
    'PdfToJpgTool'
  ),
  'pdf-to-png': lazyNamed(
    () => import('./tools/convert_from/PdfToImagesTool'),
    'PdfToPngTool'
  ),
  'pdf-to-word': lazyNamed(
    () => import('./tools/convert_from/PdfToOfficeTool'),
    'PdfToWordTool'
  ),
  'pdf-to-powerpoint': lazyNamed(
    () => import('./tools/convert_from/PdfToOfficeTool'),
    'PdfToPowerPointTool'
  ),
  'pdf-to-excel': lazyNamed(
    () => import('./tools/convert_from/PdfToOfficeTool'),
    'PdfToExcelTool'
  ),
  'pdf-to-pdfa': lazyNamed(
    () => import('./tools/convert_from/PdfToPdfaTool'),
    'PdfToPdfaTool'
  ),
  'pdf-to-txt': lazyNamed(
    () => import('./tools/convert_from/PdfToTextAndEpubTool'),
    'PdfToTxtTool'
  ),
  'pdf-to-epub': lazyNamed(
    () => import('./tools/convert_from/PdfToTextAndEpubTool'),
    'PdfToEpubTool'
  ),
  'pdf-to-audio': lazyNamed(
    () => import('./tools/convert_from/PdfToAudioTool'),
    'PdfToAudioTool'
  ),
  'pdf-to-markdown': lazyNamed(
    () => import('./tools/intelligence/PdfToMarkdownTool'),
    'PdfToMarkdownTool'
  ),
  'math-ocr-latex': lazyNamed(
    () => import('./tools/intelligence/MathOcrTool'),
    'MathOcrTool'
  ),
  'ai-summarizer': lazyNamed(
    () => import('./tools/intelligence/AiSummarizerTool'),
    'AiSummarizerTool'
  ),
  'translate-pdf': lazyNamed(
    () => import('./tools/intelligence/TranslatePdfTool'),
    'TranslatePdfTool'
  ),
  'pdf-to-flashcards-quiz': lazyNamed(
    () => import('./tools/intelligence/FlashcardsQuizTool'),
    'FlashcardsQuizTool'
  ),
};

const ScheduledMilestoneToolView: React.FC<{ toolId: string }> = ({ toolId }) => {
  const setRoute = useAppStore((s) => s.setRoute);
  const { t, toolText } = useI18n();
  const tool = TOOL_REGISTRY.find((tItem) => tItem.id === toolId);
  if (!tool) {
    return <ToolDashboard />;
  }
  const cat = getCategoryMeta(tool.category);
  const text = toolText(tool);

  return (
    <ToolWorkspaceLayout
      title={tool.name}
      subtitle={tool.description}
      badgeText={t('app.scheduledBadge', { milestone: tool.milestone })}
    >
      <div className="mx-auto mt-12 max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-card dark:border-slate-800 dark:bg-slate-900">
        <div
          className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border ${cat.accentBg} ${cat.accentText} ${cat.accentBorder}`}
        >
          <Wrench className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-slate-900 dark:text-slate-100">
          {text.name}
        </h2>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          {text.description}
        </p>
        <div className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
          <Hammer className="h-3.5 w-3.5" />
          {t('app.plannedMilestone', { milestone: tool.milestone })}
        </div>
        <div className="mt-6 flex justify-center gap-3">
          <button
            type="button"
            onClick={() => setRoute({ view: 'inspector' })}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            {t('app.openInspector')}
          </button>
          <button
            type="button"
            onClick={() => setRoute({ view: 'dashboard', categoryFilter: 'all' })}
            className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200"
          >
            {t('app.backToAllTools')}
          </button>
        </div>
      </div>
    </ToolWorkspaceLayout>
  );
};

const ViewLoadingFallback: React.FC = () => {
  const { t } = useI18n();
  return (
    <div className="flex flex-1 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
      <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-500" />
      {t('app.loadingWorkspace')}
    </div>
  );
};

export function App() {
  const route = useAppStore((s) => s.route);
  const setRoute = useAppStore((s) => s.setRoute);
  const ActiveTool =
    route.view === 'tool' ? TOOL_COMPONENTS[route.toolId] : undefined;
  const routeKey =
    route.view === 'tool' ? `tool:${route.toolId}` : `${route.view}`;

  return (
    <AppShell>
      <ToolErrorBoundary
        toolKey={routeKey}
        onResetRoute={() => setRoute({ view: 'dashboard', categoryFilter: 'all' })}
      >
        <Suspense fallback={<ViewLoadingFallback />}>
          {route.view === 'dashboard' && <ToolDashboard />}
          {route.view === 'inspector' && <PdfInspectorWorkspace />}
          {route.view === 'tool' &&
            (ActiveTool ? (
              <ActiveTool />
            ) : (
              <ScheduledMilestoneToolView toolId={route.toolId} />
            ))}
        </Suspense>
      </ToolErrorBoundary>
    </AppShell>
  );
}

export default App;

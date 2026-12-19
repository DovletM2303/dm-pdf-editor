import React, { useState } from 'react';
import { FileUp, UploadCloud } from 'lucide-react';
import { useI18n } from '../../lib/i18n';

interface FileDropzoneProps {
  title?: string;
  subtitle?: string;
  multiple?: boolean;
  acceptExtensions?: string[];
  onFilesSelected: (paths: string[]) => void;
  compact?: boolean;
}

export const FileDropzone: React.FC<FileDropzoneProps> = ({
  title,
  subtitle,
  multiple = false,
  acceptExtensions = ['pdf'],
  onFilesSelected,
  compact = false,
}) => {
  const [dragging, setDragging] = useState(false);
  const { t } = useI18n();
  const resolvedTitle = title ?? t('dropzone.defaultTitle');
  const resolvedSubtitle = subtitle ?? t('dropzone.defaultSubtitle');

  const handleBrowse = async () => {
    if (!window.dmPdfApi) {
      return;
    }
    const paths = await window.dmPdfApi.openFiles({
      title: multiple ? t('dropzone.selectFiles') : t('dropzone.selectFile'),
      multiple,
      filters: [
        {
          name: `${t('dropzone.supported')} (${acceptExtensions.map((e) => e.toUpperCase()).join(', ')})`,
          extensions: acceptExtensions,
        },
      ],
    });
    if (paths.length > 0) {
      onFilesSelected(paths);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);

    const droppedFiles = Array.from(e.dataTransfer.files);
    const resolvedPaths: string[] = [];

    for (const file of droppedFiles) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      if (acceptExtensions.length > 0 && !acceptExtensions.includes(ext)) {
        continue;
      }
      const p = window.dmPdfApi?.getPathForFile(file);
      if (p) {
        resolvedPaths.push(p);
      }
    }

    if (resolvedPaths.length > 0) {
      onFilesSelected(multiple ? resolvedPaths : [resolvedPaths[0]]);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className={`group relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed transition-all ${
        compact ? 'px-5 py-6' : 'px-8 py-14'
      } ${
        dragging
          ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/30'
          : 'border-slate-300 bg-white hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-900/70 dark:hover:border-indigo-500'
      }`}
    >
      <div
        className={`mb-4 flex items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 transition-transform group-hover:scale-105 dark:bg-indigo-950/60 dark:text-indigo-400 ${
          compact ? 'h-11 w-11' : 'h-14 w-14'
        }`}
      >
        <UploadCloud className={compact ? 'h-5 w-5' : 'h-7 w-7'} />
      </div>
      <h3 className="text-center text-base font-semibold text-slate-900 dark:text-slate-100">
        {resolvedTitle}
      </h3>
      <p className="mt-1 max-w-md text-center text-xs text-slate-500 dark:text-slate-400">
        {resolvedSubtitle}
      </p>
      <button
        type="button"
        onClick={handleBrowse}
        className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-500 active:scale-[0.99]"
      >
        <FileUp className="h-4 w-4" />
        {multiple ? t('dropzone.chooseFiles') : t('dropzone.chooseFile')}
      </button>
    </div>
  );
};

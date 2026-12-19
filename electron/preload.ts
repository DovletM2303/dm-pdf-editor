import { contextBridge, ipcRenderer, webUtils } from 'electron';

export interface FileFilterOption {
  name: string;
  extensions: string[];
}

export interface PrintToPdfOptions {
  html: string;
  outputPath: string;
  landscape?: boolean;
  pageSize?: 'A4' | 'Letter' | 'Legal';
  printBackground?: boolean;
}

contextBridge.exposeInMainWorld('dmPdfApi', {
  getEngineConnection: () => ipcRenderer.invoke('engine:get-connection'),
  openFiles: (options?: {
    title?: string;
    multiple?: boolean;
    filters?: FileFilterOption[];
  }) => ipcRenderer.invoke('dialog:open-files', options),
  pickDirectory: (title?: string) => ipcRenderer.invoke('dialog:pick-directory', title),
  saveFileDialog: (options?: {
    title?: string;
    defaultPath?: string;
    filters?: FileFilterOption[];
  }) => ipcRenderer.invoke('dialog:save-file', options),
  showItemInFolder: (filePath: string) => ipcRenderer.invoke('shell:show-in-folder', filePath),
  openPath: (filePath: string) => ipcRenderer.invoke('shell:open-path', filePath),
  openExternal: (url: string) => ipcRenderer.invoke('shell:open-external', url),
  printHtmlToPdf: (options: PrintToPdfOptions) =>
    ipcRenderer.invoke('pdf:print-html-to-pdf', options),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
});

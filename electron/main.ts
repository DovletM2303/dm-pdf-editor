import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fsSync from 'fs';
import fs from 'fs/promises';
import path from 'path';
import { SidecarSupervisor } from './sidecar';

const PROJECT_ROOT = path.resolve(__dirname, '..');
const sidecar = new SidecarSupervisor(PROJECT_ROOT);

app.setName('DM PDF Editor');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.dm.pdfeditor');
}

let mainWindow: BrowserWindow | null = null;
let isQuitting = false;

function resolveAppIcon(): string | undefined {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(process.resourcesPath ?? '', 'icon.ico'),
          path.join(PROJECT_ROOT, 'build', 'icon.ico'),
          path.join(process.resourcesPath ?? '', 'icon.png'),
          path.join(PROJECT_ROOT, 'build', 'icon.png'),
        ]
      : [
          path.join(process.resourcesPath ?? '', 'icon.png'),
          path.join(PROJECT_ROOT, 'build', 'icon.png'),
        ];
  for (const candidate of candidates) {
    if (candidate && fsSync.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function createMainWindow(): void {
  const icon = resolveAppIcon();
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    title: 'DM PDF Editor',
    icon,
    backgroundColor: '#0f172a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (icon) {
    mainWindow.setIcon(icon);
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(PROJECT_ROOT, 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('engine:get-connection', async () => {
    return sidecar.start();
  });

  ipcMain.handle(
    'dialog:open-files',
    async (
      _event,
      options?: {
        title?: string;
        multiple?: boolean;
        filters?: { name: string; extensions: string[] }[];
      }
    ) => {
      const properties: ('openFile' | 'multiSelections')[] = ['openFile'];
      if (options?.multiple) {
        properties.push('multiSelections');
      }
      const dialogOpts = {
        title: options?.title ?? 'Select File(s)',
        properties,
        filters: options?.filters ?? [{ name: 'PDF Documents', extensions: ['pdf'] }],
      };
      const result = mainWindow
        ? await dialog.showOpenDialog(mainWindow, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      return result.canceled ? [] : result.filePaths;
    }
  );

  ipcMain.handle('dialog:pick-directory', async (_event, title?: string) => {
    const dialogOpts: Electron.OpenDialogOptions = {
      title: title ?? 'Select Output Folder',
      properties: ['openDirectory', 'createDirectory'],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    return result.canceled ? null : result.filePaths[0] ?? null;
  });

  ipcMain.handle(
    'dialog:save-file',
    async (
      _event,
      options?: {
        title?: string;
        defaultPath?: string;
        filters?: { name: string; extensions: string[] }[];
      }
    ) => {
      const dialogOpts = {
        title: options?.title ?? 'Save File',
        defaultPath: options?.defaultPath,
        filters: options?.filters ?? [{ name: 'PDF Document', extensions: ['pdf'] }],
      };
      const result = mainWindow
        ? await dialog.showSaveDialog(mainWindow, dialogOpts)
        : await dialog.showSaveDialog(dialogOpts);
      return result.canceled ? null : result.filePath ?? null;
    }
  );

  ipcMain.handle('shell:show-in-folder', async (_event, filePath: string) => {
    if (filePath) {
      shell.showItemInFolder(filePath);
    }
  });

  ipcMain.handle('shell:open-path', async (_event, filePath: string) => {
    if (filePath) {
      return shell.openPath(filePath);
    }
    return '';
  });

  ipcMain.handle('shell:open-external', async (_event, url: string) => {
    if (typeof url === 'string' && url.startsWith('https://')) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle(
    'pdf:print-html-to-pdf',
    async (
      _event,
      options: {
        html: string;
        outputPath: string;
        landscape?: boolean;
        pageSize?: 'A4' | 'Letter' | 'Legal';
        printBackground?: boolean;
      }
    ) => {
      const offscreen = new BrowserWindow({
        show: false,
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      try {
        await offscreen.loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(options.html)}`
        );
        const pdfBuffer = await offscreen.webContents.printToPDF({
          landscape: options.landscape ?? false,
          pageSize: options.pageSize ?? 'A4',
          printBackground: options.printBackground ?? true,
        });
        await fs.mkdir(path.dirname(options.outputPath), { recursive: true });
        await fs.writeFile(options.outputPath, pdfBuffer);
        return { outputPath: options.outputPath, sizeBytes: pdfBuffer.length };
      } finally {
        offscreen.destroy();
      }
    }
  );
}

app.whenReady().then(() => {
  void sidecar.start().catch((err) => {
    console.error('Failed to start DM PDF Editor Python sidecar:', err);
  });
  registerIpcHandlers();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', async (event) => {
  if (!isQuitting) {
    event.preventDefault();
    isQuitting = true;
    await sidecar.stop();
    app.exit(0);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

process.on('exit', () => {
  sidecar.stopSync();
});

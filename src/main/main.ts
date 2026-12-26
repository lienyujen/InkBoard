import { app, BrowserWindow, dialog, globalShortcut, ipcMain, screen } from 'electron';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * InkBoard 主程序
 * - 全螢幕透明、永遠在最上層的覆蓋視窗，墨跡疊在 PowerPoint / 任何程式之上。
 * - 「穿透模式」：滑鼠事件穿過覆蓋層，下層程式照常操作（動畫、點按都正常）。
 * - 全域快捷鍵在視窗未聚焦時也能用。
 */

let win: BrowserWindow | null = null;
let passThrough = false;

const stateFile = () => path.join(app.getPath('userData'), 'inkboard-state.json');

function createWindow(): void {
  const display = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    hasShadow: false,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // 'screen-saver' 層級確保蓋在全螢幕投影片放映之上
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  }
  win.on('closed', () => {
    win = null;
  });
}

function setPassThrough(on: boolean): void {
  passThrough = on;
  if (!win) return;
  // forward: true 讓 renderer 仍收到 mousemove，才能偵測游標是否移到工具列上
  win.setIgnoreMouseEvents(on, { forward: true });
  win.webContents.send('mode-changed', on);
}

/**
 * 把 PageUp / PageDown 送給下層程式（例如 PowerPoint 放映）。
 * 不用原生模組，改用作業系統內建工具：
 * - Windows：PowerShell + WScript.Shell SendKeys
 * - macOS：osascript + System Events（key code 121 = PageDown, 116 = PageUp）
 * 注意：macOS 需要在「系統設定 → 隱私權與安全性 → 輔助使用」允許 InkBoard。
 */
function sendPageKey(direction: 'next' | 'prev'): void {
  if (process.platform === 'win32') {
    const key = direction === 'next' ? '{PGDN}' : '{PGUP}';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).SendKeys('${key}')`],
      () => undefined,
    );
  } else if (process.platform === 'darwin') {
    const code = direction === 'next' ? '121' : '116';
    execFile(
      'osascript',
      ['-e', `tell application "System Events" to key code ${code}`],
      () => undefined,
    );
  }
  // Linux 未支援送鍵，覆蓋模式下請直接在下層程式翻頁，InkBoard 頁碼用快捷鍵同步。
}

function registerShortcuts(): void {
  const send = (channel: string, arg?: unknown) => () => win?.webContents.send(channel, arg);
  // 切換書寫 / 穿透
  globalShortcut.register('CommandOrControl+Shift+D', () => setPassThrough(!passThrough));
  // 翻頁（未聚焦也能用）；renderer 收到後會同步墨跡頁，並在覆蓋模式送鍵給下層程式
  globalShortcut.register('CommandOrControl+Shift+Right', send('hotkey', 'next-page'));
  globalShortcut.register('CommandOrControl+Shift+Left', send('hotkey', 'prev-page'));
  globalShortcut.register('CommandOrControl+Shift+Z', send('hotkey', 'undo'));
  globalShortcut.register('CommandOrControl+Shift+E', send('hotkey', 'eraser'));
  globalShortcut.register('CommandOrControl+Shift+T', send('hotkey', 'collapse-toolbar'));
  globalShortcut.register('CommandOrControl+Shift+B', send('hotkey', 'toggle-invert'));
}

function registerIpc(): void {
  ipcMain.on('set-pass-through', (_e, on: boolean) => setPassThrough(on));
  // 穿透模式下，游標移到工具列上時暫時接收事件，離開後恢復穿透
  ipcMain.on('set-ignore-mouse', (_e, ignore: boolean) => {
    if (win && passThrough) win.setIgnoreMouseEvents(ignore, { forward: true });
  });
  ipcMain.on('send-page-key', (_e, direction: 'next' | 'prev') => sendPageKey(direction));
  ipcMain.on('quit', () => app.quit());

  ipcMain.handle('load-state', () => {
    try {
      return JSON.parse(fs.readFileSync(stateFile(), 'utf-8')) as unknown;
    } catch {
      return null;
    }
  });
  ipcMain.handle('save-state', (_e, state: unknown) => {
    fs.writeFileSync(stateFile(), JSON.stringify(state), 'utf-8');
    return true;
  });

  ipcMain.handle('open-pdf', async () => {
    if (!win) return null;
    const wasPass = passThrough;
    setPassThrough(false);
    const result = await dialog.showOpenDialog(win, {
      title: '開啟 PDF 講義',
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
      properties: ['openFile'],
    });
    if (wasPass) setPassThrough(true);
    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    return { path: filePath, data: fs.readFileSync(filePath).toString('base64') };
  });

  ipcMain.handle('open-images', async () => {
    if (!win) return null;
    const wasPass = passThrough;
    setPassThrough(false);
    const result = await dialog.showOpenDialog(win, {
      title: '匯入投影片圖片（PPT 匯出的圖片）',
      filters: [{ name: '圖片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      properties: ['openFile', 'multiSelections'],
    });
    if (wasPass) setPassThrough(true);
    if (result.canceled || result.filePaths.length === 0) return null;
    const mime = (p: string) =>
      p.toLowerCase().endsWith('.png')
        ? 'image/png'
        : p.toLowerCase().endsWith('.webp')
          ? 'image/webp'
          : 'image/jpeg';
    return result.filePaths
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((p) => ({
        path: p,
        dataUrl: `data:${mime(p)};base64,${fs.readFileSync(p).toString('base64')}`,
      }));
  });

  // 重新啟動時依上次路徑重讀 PDF（檔案不存在就回 null）
  ipcMain.handle('read-file-base64', (_e, filePath: string) => {
    try {
      return fs.readFileSync(filePath).toString('base64');
    } catch {
      return null;
    }
  });
}

app.whenReady().then(() => {
  createWindow();
  registerIpc();
  registerShortcuts();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());

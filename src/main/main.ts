import { app, BrowserWindow, dialog, globalShortcut, ipcMain, screen } from 'electron';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * InkBoard 主程序
 * - 全螢幕透明、永遠在最上層的覆蓋視窗，墨跡疊在 PowerPoint / 任何程式之上。
 * - 「穿透模式」：滑鼠事件穿過覆蓋層，下層程式照常操作（動畫、點按都正常）。
 * - 全域快捷鍵在視窗未聚焦時也能用。
 *
 * 翻頁迴圈 bug 的根因與修法（2026-12-26 實機回報：頁數一直跳、投影片不翻）：
 * 舊版覆蓋視窗 focusable:true，會搶走前景，PowerShell SendKeys 的 {PGDN}
 * 送到前景視窗 = InkBoard 自己；renderer 的 keydown 又把 PageDown 當下一頁
 * → 再送一次 PGDN → 無限迴圈，PowerPoint 從頭到尾沒收到鍵。
 * 修法三層：
 * 1. 視窗 focusable:false，永遠不搶前景，SendKeys 才會送到 PowerPoint。
 *    面板按鈕全是滑鼠操作，不受影響；設定裡的選色器是系統對話框、
 *    滑桿與下拉選單用滑鼠即可，都不需要鍵盤焦點。
 * 2. 方向鍵改註冊為全域快捷鍵，只在書寫模式啟用；
 *    穿透模式、設定/說明面板開啟、開檔對話框期間一律解除註冊，
 *    把方向鍵還給下層程式（穿透時 PowerPoint 自己就能用方向鍵翻頁播動畫）。
 * 3. 翻頁去抖動：250ms 內的重複翻頁訊號忽略，長按自動重複不會連跳多頁；
 *    renderer 端另外擋下自己送出的 PGDN/PGUP 回音（見 App.tsx）。
 *
 * 0.1.1 實機仍瘋狂跑的根因（2026-12-26 第二次回報）：
 * 0.1.1 把 PageUp / PageDown 也註冊成全域快捷鍵。goPage 送出的合成
 * {PGDN} 一樣會觸發全域快捷鍵 → 又翻一頁 → 再送 PGDN → 迴圈。
 * 250ms 去抖動救不了：PowerShell 啟動本身就超過 250ms，
 * 每個回音到達時去抖動窗口早已過期。
 * 根治：PageUp / PageDown 永遠不註冊全域快捷鍵，只註冊方向鍵。
 * 送出的 PGDN/PGUP 就不可能再觸發 InkBoard 自己。
 */

let win: BrowserWindow | null = null;
let passThrough = false;
/** 設定 / 說明面板開啟中：方向鍵要留給面板控制項，暫停全域方向鍵 */
let panelOpen = false;
/** 開檔對話框開啟中：同上 */
let dialogOpen = false;
/** 上次翻頁時間（去抖動用） */
let lastPageAt = 0;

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
    // 關鍵：不可聚焦，永遠不搶前景。點面板按鈕也不會把 PowerPoint 踢到背景，
    // SendKeys 送出的 PageDown 才會落到 PowerPoint 放映視窗。
    focusable: false,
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

/**
 * 方向鍵全域快捷鍵的啟停：只有書寫模式、且沒有面板/對話框時才註冊。
 * 這樣使用者在書寫模式按 →/↓ 就能翻頁（焦點在 PowerPoint 也沒關係，
 * 全域快捷鍵攔截得到）；切穿透或開面板就立刻把方向鍵還回去。
 */
// 注意：只註冊方向鍵，永遠不要把 PageUp / PageDown 加進來。
// goPage 會用 SendKeys 送合成 PGDN/PGUP 給 PowerPoint，合成鍵一樣會
// 觸發全域快捷鍵，註冊了就是自己觸發自己、無限迴圈（0.1.1 的 bug）。
const ARROW_KEYS: Array<[string, 'next-page' | 'prev-page']> = [
  ['Right', 'next-page'],
  ['Down', 'next-page'],
  ['Left', 'prev-page'],
  ['Up', 'prev-page'],
];

function sendPageHotkey(action: 'next-page' | 'prev-page'): void {
  const now = Date.now();
  // 去抖動：長按方向鍵時作業系統會自動重複觸發，250ms 內只翻一頁
  if (now - lastPageAt < 250) return;
  lastPageAt = now;
  win?.webContents.send('hotkey', action);
}

function refreshArrowShortcuts(): void {
  const enabled = !passThrough && !panelOpen && !dialogOpen;
  for (const [key, action] of ARROW_KEYS) {
    if (enabled) {
      if (!globalShortcut.isRegistered(key)) {
        globalShortcut.register(key, () => sendPageHotkey(action));
      }
    } else if (globalShortcut.isRegistered(key)) {
      globalShortcut.unregister(key);
    }
  }
}

function setPassThrough(on: boolean): void {
  passThrough = on;
  refreshArrowShortcuts();
  if (!win) return;
  // forward: true 讓 renderer 仍收到 mousemove，才能偵測游標是否移到右側面板上
  win.setIgnoreMouseEvents(on, { forward: true });
  win.webContents.send('mode-changed', on);
}

/**
 * 把 PageUp / PageDown 送給下層程式（例如 PowerPoint 放映）。
 * 不用原生模組，改用作業系統內建工具：
 * - Windows：PowerShell + WScript.Shell SendKeys（送到前景視窗；
 *   InkBoard 視窗 focusable:false 不搶前景，所以會送到 PowerPoint）
 * - macOS：osascript + System Events（key code 121 = PageDown, 116 = PageUp）
 * 注意：macOS 需要在「系統設定 → 隱私權與安全性 → 輔助使用」允許 InkBoard。
 */
/** 最近一次送出的合成翻頁鍵（時間 + 方向），回音防護紀錄 */
let lastSentPageKey: { direction: 'next' | 'prev'; at: number } | null = null;

function sendPageKey(direction: 'next' | 'prev'): void {
  lastSentPageKey = { direction, at: Date.now() };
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

/**
 * 手指輕點 = 一般滑鼠點擊下層程式（筆尖書寫、手指點擊、手掌板擦）。
 * renderer 偵測到手指 tap 後送來 client 座標，這裡：
 * 1. 先讓覆蓋視窗暫時忽略滑鼠事件，點擊才落得到下層程式；
 * 2. 合成一次真實左鍵點擊（Windows: user32 SetCursorPos + mouse_event；
 *    macOS: System Events click，需輔助使用權限；Linux: 不支援，no-op）；
 * 3. 約 200ms 後依目前模式恢復 ignore-mouse 狀態。
 * 座標換算：client 座標 + 視窗 bounds = DIP 螢幕座標；
 * Windows 的 SetCursorPos 用實體像素，要乘上螢幕 scaleFactor；
 * macOS 的 click at 用點（DIP），不乘。
 */
let clickRestoreTimer: NodeJS.Timeout | null = null;

function synthesizeClick(clientX: number, clientY: number): void {
  if (!win || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
  const bounds = win.getBounds();
  const dipX = Math.round(bounds.x + clientX);
  const dipY = Math.round(bounds.y + clientY);

  win.setIgnoreMouseEvents(true, { forward: true });
  if (clickRestoreTimer) clearTimeout(clickRestoreTimer);
  clickRestoreTimer = setTimeout(() => {
    clickRestoreTimer = null;
    if (!win) return;
    // 恢復成目前模式該有的狀態：穿透模式維持忽略（游標移到面板上時
    // renderer 的 mousemove 偵測會再暫時開啟接收），書寫模式恢復接收。
    win.setIgnoreMouseEvents(passThrough, { forward: true });
  }, 200);

  if (process.platform === 'win32') {
    const scale = screen.getDisplayMatching(bounds).scaleFactor || 1;
    const px = Math.round(dipX * scale);
    const py = Math.round(dipY * scale);
    const script = [
      'Add-Type -TypeDefinition \'using System; using System.Runtime.InteropServices; ' +
        'public class InkBoardClick { ' +
        '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); ' +
        '[DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, IntPtr extra); }\';',
      `[InkBoardClick]::SetCursorPos(${px}, ${py}) | Out-Null;`,
      'Start-Sleep -Milliseconds 30;',
      '[InkBoardClick]::mouse_event(0x0002, 0, 0, 0, [IntPtr]::Zero);', // LEFTDOWN
      'Start-Sleep -Milliseconds 30;',
      '[InkBoardClick]::mouse_event(0x0004, 0, 0, 0, [IntPtr]::Zero);', // LEFTUP
    ].join(' ');
    execFile('powershell.exe', ['-NoProfile', '-Command', script], () => undefined);
  } else if (process.platform === 'darwin') {
    execFile(
      'osascript',
      ['-e', `tell application "System Events" to click at {${dipX}, ${dipY}}`],
      () => undefined,
    );
  }
  // Linux 未支援合成點擊：手指輕點在 Linux 上不做事（書寫/板擦照常）。
}

function registerShortcuts(): void {
  const send = (channel: string, arg?: unknown) => () => win?.webContents.send(channel, arg);
  // 切換書寫 / 穿透
  globalShortcut.register('CommandOrControl+Shift+D', () => setPassThrough(!passThrough));
  // 翻頁全域版（穿透模式也能用）；renderer 收到後同步墨跡頁，覆蓋模式送鍵給下層程式。
  // 與方向鍵共用同一個去抖動，避免兩種按法疊加連跳。
  globalShortcut.register('CommandOrControl+Shift+Right', () => sendPageHotkey('next-page'));
  globalShortcut.register('CommandOrControl+Shift+Left', () => sendPageHotkey('prev-page'));
  globalShortcut.register('CommandOrControl+Shift+Z', send('hotkey', 'undo'));
  globalShortcut.register('CommandOrControl+Shift+E', send('hotkey', 'eraser'));
  globalShortcut.register('CommandOrControl+Shift+T', send('hotkey', 'toggle-panel'));
  globalShortcut.register('CommandOrControl+Shift+B', send('hotkey', 'toggle-invert'));
  // 方向鍵翻頁（書寫模式限定，見 refreshArrowShortcuts）
  refreshArrowShortcuts();
}

function registerIpc(): void {
  ipcMain.on('set-pass-through', (_e, on: boolean) => setPassThrough(on));
  // 穿透模式下，游標移到右側面板（或收合把手）上時暫時接收事件，離開後恢復穿透
  ipcMain.on('set-ignore-mouse', (_e, ignore: boolean) => {
    if (win && passThrough) win.setIgnoreMouseEvents(ignore, { forward: true });
  });
  ipcMain.on('send-page-key', (_e, direction: 'next' | 'prev') => sendPageKey(direction));
  // 手指輕點（或關閉「滑鼠書寫」時的滑鼠輕點）→ 合成點擊下層程式
  ipcMain.on('synthesize-click', (_e, x: number, y: number) => synthesizeClick(x, y));
  // 設定 / 說明面板開啟時暫停方向鍵全域快捷鍵，方向鍵留給面板控制項
  ipcMain.on('set-panel-open', (_e, open: boolean) => {
    panelOpen = open;
    refreshArrowShortcuts();
  });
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
    dialogOpen = true;
    refreshArrowShortcuts();
    try {
      const result = await dialog.showOpenDialog(win, {
        title: '開啟 PDF 講義',
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
        properties: ['openFile'],
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      const filePath = result.filePaths[0];
      return { path: filePath, data: fs.readFileSync(filePath).toString('base64') };
    } finally {
      dialogOpen = false;
      if (wasPass) setPassThrough(true);
      else refreshArrowShortcuts();
    }
  });

  ipcMain.handle('open-images', async () => {
    if (!win) return null;
    const wasPass = passThrough;
    setPassThrough(false);
    dialogOpen = true;
    refreshArrowShortcuts();
    try {
      const result = await dialog.showOpenDialog(win, {
        title: '匯入投影片圖片（PPT 匯出的圖片）',
        filters: [{ name: '圖片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
        properties: ['openFile', 'multiSelections'],
      });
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
    } finally {
      dialogOpen = false;
      if (wasPass) setPassThrough(true);
      else refreshArrowShortcuts();
    }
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

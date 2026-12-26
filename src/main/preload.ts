import { contextBridge, ipcRenderer } from 'electron';

const api = {
  setPassThrough: (on: boolean) => ipcRenderer.send('set-pass-through', on),
  setIgnoreMouse: (ignore: boolean) => ipcRenderer.send('set-ignore-mouse', ignore),
  sendPageKey: (direction: 'next' | 'prev') => ipcRenderer.send('send-page-key', direction),
  synthesizeClick: (x: number, y: number) => ipcRenderer.send('synthesize-click', x, y),
  setPanelOpen: (open: boolean) => ipcRenderer.send('set-panel-open', open),
  quit: () => ipcRenderer.send('quit'),
  loadState: (): Promise<unknown> => ipcRenderer.invoke('load-state'),
  saveState: (state: unknown): Promise<boolean> => ipcRenderer.invoke('save-state', state),
  openPdf: (): Promise<{ path: string; data: string } | null> => ipcRenderer.invoke('open-pdf'),
  openImages: (): Promise<{ path: string; dataUrl: string }[] | null> =>
    ipcRenderer.invoke('open-images'),
  readFileBase64: (filePath: string): Promise<string | null> =>
    ipcRenderer.invoke('read-file-base64', filePath),
  onModeChanged: (cb: (passThrough: boolean) => void) => {
    ipcRenderer.on('mode-changed', (_e, on: boolean) => cb(on));
  },
  onHotkey: (cb: (action: string) => void) => {
    ipcRenderer.on('hotkey', (_e, action: string) => cb(action));
  },
};

contextBridge.exposeInMainWorld('inkboard', api);
export type InkBoardApi = typeof api;

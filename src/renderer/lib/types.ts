/** 墨跡座標一律正規化為 0–1（相對畫面寬高），視窗大小改變也不跑位。 */
export interface InkPoint {
  x: number;
  y: number;
  /** 筆壓 0–1；沒有筆壓的裝置固定 0.5 */
  p: number;
}

export interface Stroke {
  id: string;
  color: string;
  /** 線寬，單位 px（以 1080p 畫面高度為基準，繪製時依實際高度縮放） */
  width: number;
  points: InkPoint[];
}

export type DocMode = 'overlay' | 'pdf' | 'images';
export type Tool = 'pen' | 'eraser';
export type FingerMode = 'draw' | 'erase' | 'ignore';

export interface PersistedState {
  tipColor: string;
  tailColor: string;
  width: number;
  fingerMode: FingerMode;
  invert: boolean;
  toolbarPos: { x: number; y: number };
  toolbarCollapsed: boolean;
  docMode: DocMode;
  pdfPath: string | null;
  /** key = `${docMode}:${頁碼}`（overlay 用 overlay:頁碼），value = 該頁筆畫 */
  ink: Record<string, Stroke[]>;
  pageByMode: Record<DocMode, number>;
}

export const defaultState: PersistedState = {
  tipColor: '#e53935',
  tailColor: '#1e88e5',
  width: 4,
  fingerMode: 'erase',
  invert: false,
  toolbarPos: { x: 24, y: 24 },
  toolbarCollapsed: false,
  docMode: 'overlay',
  pdfPath: null,
  ink: {},
  pageByMode: { overlay: 0, pdf: 0, images: 0 },
};

export interface InkBoardApi {
  setPassThrough: (on: boolean) => void;
  setIgnoreMouse: (ignore: boolean) => void;
  sendPageKey: (direction: 'next' | 'prev') => void;
  quit: () => void;
  loadState: () => Promise<unknown>;
  saveState: (state: unknown) => Promise<boolean>;
  openPdf: () => Promise<{ path: string; data: string } | null>;
  openImages: () => Promise<{ path: string; dataUrl: string }[] | null>;
  readFileBase64: (filePath: string) => Promise<string | null>;
  onModeChanged: (cb: (passThrough: boolean) => void) => void;
  onHotkey: (cb: (action: string) => void) => void;
}

declare global {
  interface Window {
    inkboard: InkBoardApi;
  }
}

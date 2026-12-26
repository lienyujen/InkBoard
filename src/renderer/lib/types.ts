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

export interface PersistedState {
  tipColor: string;
  tailColor: string;
  width: number;
  /**
   * 滑鼠是否書寫（預設開，方便沒筆時用滑鼠測）。
   * 關閉時滑鼠輕點跟手指一樣，變成點擊下層程式。
   * 手指永遠是點擊、手掌永遠是板擦，不再有舊版 fingerMode 設定。
   */
  mouseDraw: boolean;
  /** 舊版手指模式欄位，僅供讀取舊狀態檔遷移，新版不再使用 */
  fingerMode?: string;
  invert: boolean;
  /** 右側面板是否收合到最右邊（只剩把手）；會記住 */
  panelCollapsed: boolean;
  /** 舊版浮動工具列欄位，僅供讀取舊狀態檔遷移，新版不再使用 */
  toolbarPos?: { x: number; y: number };
  toolbarCollapsed?: boolean;
  docMode: DocMode;
  pdfPath: string | null;
  /** key = `${docMode}:${頁碼}`（overlay 用 overlay:頁碼），value = 該頁筆畫 */
  ink: Record<string, Stroke[]>;
  pageByMode: Record<DocMode, number>;
}

export const defaultState: PersistedState = {
  tipColor: '#ff3b30', // 紅（預設筆尖）
  tailColor: '#ffffff', // 白（預設筆尾）
  width: 4,
  mouseDraw: true,
  invert: false,
  panelCollapsed: false,
  docMode: 'overlay',
  pdfPath: null,
  ink: {},
  pageByMode: { overlay: 0, pdf: 0, images: 0 },
};

export interface InkBoardApi {
  setPassThrough: (on: boolean) => void;
  setIgnoreMouse: (ignore: boolean) => void;
  sendPageKey: (direction: 'next' | 'prev') => void;
  /** 手指輕點：請主程序在 client 座標處合成一次左鍵點擊下層程式 */
  synthesizeClick: (x: number, y: number) => void;
  setPanelOpen: (open: boolean) => void;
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

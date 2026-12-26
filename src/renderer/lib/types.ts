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

import type { InputProfiles } from './classify';
export type { InputProfile, InputProfiles } from './classify';

export interface PersistedState {
  tipColor: string;
  tailColor: string;
  width: number;
  /**
   * 滑鼠是否書寫（0.1.3 起預設關：滑鼠跟手指一樣是點擊，符合一般使用情境）。
   * 開啟時滑鼠跟筆一樣書寫（沒筆時測試用）。
   * 手指永遠是點擊、手掌永遠是板擦，不再有舊版 fingerMode 設定。
   */
  mouseDraw: boolean;
  /**
   * mouseDraw 預設值遷移旗標：0.1.2 以前預設開且已存進狀態檔，
   * 0.1.3 首次載入把舊值翻成關（一次性），之後使用者自己切換的值照存。
   */
  mouseDrawMigrated: boolean;
  /**
   * 手指（或滑鼠當手指）輕點轉發點擊給 PowerPoint 後，
   * InkBoard 墨跡頁是否跟著下一頁（預設開）。
   * 點按多半只是播投影片內動畫時可關閉，免得墨跡頁跑掉。
   */
  tapAdvanceInkPage: boolean;
  /** 輸入校正 profile（手指/筆尖/筆尾/手掌），校正一次就記得 */
  inputProfiles: InputProfiles;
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
  mouseDraw: false,
  mouseDrawMigrated: true,
  tapAdvanceInkPage: true,
  inputProfiles: {},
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

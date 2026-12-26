import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import InkCanvas from './components/InkCanvas';
import InputCalibration from './components/InputCalibration';
import PdfView, { loadPdf, type PdfDoc } from './components/PdfView';
import SidePanel, { PRESET_PENS } from './components/SidePanel';
import { eraseAreaAt, eraseStrokeAt } from './lib/ink';
import {
  defaultState,
  type DocMode,
  type InkPoint,
  type PersistedState,
  type Stroke,
  type Tool,
} from './lib/types';

// 設定面板的色票：紅/橘/白三支預設筆在前，其餘常用色在後
const PRESET_COLORS = [
  ...PRESET_PENS.map((pen) => pen.color),
  '#1e88e5',
  '#fdd835',
  '#43a047',
  '#000000',
];

export default function App() {
  const [state, setState] = useState<PersistedState>(defaultState);
  const [loaded, setLoaded] = useState(false);
  const [passThrough, setPassThrough] = useState(false);
  const [tool, setTool] = useState<Tool>('pen');
  const [pdfDoc, setPdfDoc] = useState<PdfDoc | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [panel, setPanel] = useState<'none' | 'settings' | 'help'>('none');
  // 每頁各自的復原/重做堆疊（不持久化）
  const undoRef = useRef<Record<string, Stroke[][]>>({});
  const redoRef = useRef<Record<string, Stroke[][]>>({});
  const [, forceTick] = useState(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const panelRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  // 翻頁防迴圈 / 去抖動時間戳（見 goPage 與 keydown 處理）
  const lastKeyPageAtRef = useRef(0);
  const lastSendKeyAtRef = useRef(0);

  const docMode = state.docMode;
  const page = state.pageByMode[docMode];
  const pageKey = `${docMode}:${page}`;
  const strokes = useMemo(() => state.ink[pageKey] ?? [], [state.ink, pageKey]);
  const pageCount =
    docMode === 'pdf' && pdfDoc ? pdfDoc.numPages : docMode === 'images' ? images.length : null;

  // ---- 載入持久化狀態 ----
  useEffect(() => {
    (async () => {
      const saved = (await window.inkboard.loadState()) as Partial<PersistedState> | null;
      if (saved) {
        const merged: PersistedState = {
          ...defaultState,
          ...saved,
          // 舊版浮動工具列的收合狀態遷移到右側面板
          panelCollapsed: saved.panelCollapsed ?? saved.toolbarCollapsed ?? false,
          // 舊版 fingerMode 已廢除（手指永遠是點擊）。
          // mouseDraw：0.1.3 起預設關（滑鼠跟手指一樣是點擊）；0.1.2 以前
          // 預設開且已存進狀態檔，首次載入一次性翻成關，之後照使用者切換的值。
          mouseDraw:
            saved.mouseDrawMigrated === true ? (saved.mouseDraw ?? false) : false,
          mouseDrawMigrated: true,
          tapAdvanceInkPage: saved.tapAdvanceInkPage ?? true,
          inputProfiles: saved.inputProfiles ?? {},
          pageByMode: { ...defaultState.pageByMode, ...(saved.pageByMode ?? {}) },
        };
        delete merged.fingerMode;
        setState(merged);
        if (merged.docMode === 'pdf' && merged.pdfPath) {
          const data = await window.inkboard.readFileBase64(merged.pdfPath);
          if (data) setPdfDoc(await loadPdf(data));
          else setState((s) => ({ ...s, docMode: 'overlay' }));
        }
        if (merged.docMode === 'images') {
          // 圖片不持久化內容，重新啟動回到覆蓋模式（墨跡仍依頁保存）
          setState((s) => ({ ...s, docMode: 'overlay' }));
        }
      }
      setLoaded(true);
    })().catch(() => setLoaded(true));
  }, []);

  // ---- 持久化（debounce）----
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => void window.inkboard.saveState(state), 400);
    return () => clearTimeout(t);
  }, [state, loaded]);

  // ---- 穿透模式同步 + 游標移到右側面板/把手/sheet 上時暫時接收事件 ----
  useEffect(() => {
    window.inkboard.onModeChanged((on) => setPassThrough(on));
  }, []);
  useEffect(() => {
    if (!passThrough) return;
    const inside = (el: HTMLElement | null, x: number, y: number) => {
      if (!el) return false;
      // getBoundingClientRect 反映 transform：面板收合時只有右緣把手那條算數
      const r = el.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    const onMove = (e: MouseEvent) => {
      const over =
        inside(panelRef.current, e.clientX, e.clientY) ||
        inside(sheetRef.current, e.clientX, e.clientY);
      window.inkboard.setIgnoreMouse(!over);
    };
    window.addEventListener('mousemove', onMove);
    return () => window.removeEventListener('mousemove', onMove);
  }, [passThrough]);

  // ---- 設定/說明面板開啟時，通知主程序暫停方向鍵全域快捷鍵 ----
  useEffect(() => {
    window.inkboard.setPanelOpen(panel !== 'none');
  }, [panel]);

  const togglePassThrough = useCallback(() => {
    window.inkboard.setPassThrough(!passThrough);
  }, [passThrough]);

  // ---- 墨跡變更（含復原堆疊）----
  const setPageStrokes = useCallback(
    (key: string, next: Stroke[], recordUndo = true) => {
      setState((s) => {
        if (recordUndo) {
          const stack = undoRef.current[key] ?? [];
          stack.push(s.ink[key] ?? []);
          if (stack.length > 100) stack.shift();
          undoRef.current[key] = stack;
          redoRef.current[key] = [];
        }
        return { ...s, ink: { ...s.ink, [key]: next } };
      });
      forceTick((n) => n + 1);
    },
    [],
  );

  const undo = useCallback(() => {
    const key = `${stateRef.current.docMode}:${stateRef.current.pageByMode[stateRef.current.docMode]}`;
    const stack = undoRef.current[key] ?? [];
    const prev = stack.pop();
    if (prev === undefined) return;
    setState((s) => {
      const redo = redoRef.current[key] ?? [];
      redo.push(s.ink[key] ?? []);
      redoRef.current[key] = redo;
      return { ...s, ink: { ...s.ink, [key]: prev } };
    });
    forceTick((n) => n + 1);
  }, []);

  const redo = useCallback(() => {
    const key = `${stateRef.current.docMode}:${stateRef.current.pageByMode[stateRef.current.docMode]}`;
    const stack = redoRef.current[key] ?? [];
    const next = stack.pop();
    if (next === undefined) return;
    setState((s) => {
      const undoStack = undoRef.current[key] ?? [];
      undoStack.push(s.ink[key] ?? []);
      undoRef.current[key] = undoStack;
      return { ...s, ink: { ...s.ink, [key]: next } };
    });
    forceTick((n) => n + 1);
  }, []);

  const handleErase = useCallback(
    (kind: 'stroke' | 'area', point: InkPoint, radius: number) => {
      const s = stateRef.current;
      const key = `${s.docMode}:${s.pageByMode[s.docMode]}`;
      const current = s.ink[key] ?? [];
      if (current.length === 0) return;
      const aspect = window.innerWidth / window.innerHeight;
      const next =
        kind === 'area'
          ? eraseAreaAt(current, point, radius, aspect)
          : eraseStrokeAt(current, point, radius, aspect);
      // 只有真的擦掉東西才記錄復原點，避免拖曳擦除灌爆堆疊
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        setPageStrokes(key, next, kind === 'area');
      }
    },
    [setPageStrokes],
  );

  // ---- 翻頁：墨跡依頁切換；覆蓋模式同時送 PageUp/PageDown 給下層程式 ----
  // source: 'hotkey' = 全域快捷鍵（主程序已去抖動，這裡再擋一層）；
  //         'key' = renderer keydown 備援；'ui' = 面板按鈕（連點是故意的，不擋）。
  // 一次按鍵只翻一頁：鍵盤來源 250ms 內的重複訊號一律忽略。
  // inkOnly：只切墨跡頁、不送鍵。手指輕點已用合成點擊讓 PowerPoint 前進，
  // 墨跡頁跟著 +1 就好，再送 PageDown 會多翻一頁。
  const goPage = useCallback(
    (delta: 1 | -1, source: 'hotkey' | 'key' | 'ui' = 'ui', inkOnly = false) => {
      const now = Date.now();
      if (source !== 'ui') {
        if (now - lastKeyPageAtRef.current < 250) return;
        lastKeyPageAtRef.current = now;
      }
      const s = stateRef.current;
      const mode = s.docMode;
      const current = s.pageByMode[mode];
      const max =
        mode === 'pdf' && pdfDoc
          ? pdfDoc.numPages - 1
          : mode === 'images'
            ? images.length - 1
            : Number.POSITIVE_INFINITY;
      const next = Math.max(0, Math.min(max, current + delta));
      if (next === current && mode !== 'overlay') return;
      setState((prev) => ({
        ...prev,
        pageByMode: { ...prev.pageByMode, [mode]: next },
      }));
      if (mode === 'overlay' && !inkOnly) {
        lastSendKeyAtRef.current = Date.now();
        window.inkboard.sendPageKey(delta === 1 ? 'next' : 'prev');
      }
    },
    [pdfDoc, images.length],
  );

  const toggleInvert = useCallback(() => {
    setState((s) => {
      const invert = !s.invert;
      // 不擅自換掉使用者選的筆色；只有筆色會跟底色融在一起看不見時才換：
      // 黑板（反色）+ 黑筆 → 白筆；白紙 + 白筆 → 紅筆。
      // 覆蓋模式底下是投影片、沒有反色背景，不換色（白筆在深色投影片上正好用）。
      let tipColor = s.tipColor;
      if (s.docMode !== 'overlay') {
        if (invert && tipColor.toLowerCase() === '#000000') tipColor = '#ffffff';
        if (!invert && tipColor.toLowerCase() === '#ffffff') tipColor = '#ff3b30';
      }
      return { ...s, invert, tipColor };
    });
  }, []);

  // ---- 全域快捷鍵（主程序轉發；只註冊一次，處理函式放 ref 避免重複綁定）----
  const hotkeyRef = useRef<(action: string) => void>(() => undefined);
  hotkeyRef.current = (action: string) => {
    if (action === 'next-page') goPage(1, 'hotkey');
    else if (action === 'prev-page') goPage(-1, 'hotkey');
    else if (action === 'undo') undo();
    else if (action === 'eraser') setTool((t) => (t === 'eraser' ? 'pen' : 'eraser'));
    else if (action === 'toggle-panel')
      setState((s) => ({ ...s, panelCollapsed: !s.panelCollapsed }));
    else if (action === 'toggle-invert') toggleInvert();
  };
  useEffect(() => {
    window.inkboard.onHotkey((action) => hotkeyRef.current(action));
  }, []);

  // ---- 方向鍵翻頁備援 ----
  // 主力是主程序的全域方向鍵快捷鍵（書寫模式限定，見 main.ts）；視窗
  // focusable:false，renderer 平常收不到 keydown。這裡保留備援給視窗
  // 意外取得焦點的情況（例如 PDF/圖片模式），但必須擋住回音，
  // 否則就是舊版「頁數一直跳」的迴圈：
  // 1. PageUp/PageDown 在覆蓋模式一律忽略：覆蓋模式翻頁只用方向鍵，
  //    出現在這裡的 PGDN/PGUP 只可能是自己送給 PowerPoint 的合成鍵回音
  //    （主程序也不再把 PageUp/PageDown 註冊為全域快捷鍵，見 main.ts）。
  //    PDF/圖片模式不送合成鍵，PageUp/PageDown 才是使用者真的按的；
  //    保險起見，送鍵後 2000ms 內的 PageUp/PageDown 仍忽略。
  // 2. 長按自動重複（e.repeat）忽略；再加上 goPage 的 250ms 去抖動，
  //    一次按鍵最多翻一頁。方向鍵與面板按鈕是使用者意圖，不受回音防護影響，
  //    連按兩次就翻兩頁。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      // 有修飾鍵時不處理，避免與 Ctrl+Shift+→/← 等全域快捷鍵重複觸發
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'PageDown' || e.key === 'PageUp') {
        if (stateRef.current.docMode === 'overlay') return;
        if (Date.now() - lastSendKeyAtRef.current < 2000) return;
      }
      // 焦點在輸入欄位（設定面板的選色、滑桿、下拉選單等）時不翻頁
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        goPage(1, 'key');
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        goPage(-1, 'key');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goPage]);

  // ---- 開檔 ----
  const openPdf = async () => {
    const result = await window.inkboard.openPdf();
    if (!result) return;
    const doc = await loadPdf(result.data);
    setPdfDoc(doc);
    setState((s) => ({
      ...s,
      docMode: 'pdf',
      pdfPath: result.path,
      pageByMode: { ...s.pageByMode, pdf: 0 },
    }));
  };
  const openImages = async () => {
    const result = await window.inkboard.openImages();
    if (!result || result.length === 0) return;
    setImages(result.map((r) => r.dataUrl));
    setState((s) => ({
      ...s,
      docMode: 'images',
      pageByMode: { ...s.pageByMode, images: 0 },
    }));
  };

  const patch = (partial: Partial<PersistedState>) =>
    setState((s) => ({ ...s, ...partial }));

  return (
    <div className="app">
      {docMode === 'pdf' && pdfDoc && (
        <PdfView doc={pdfDoc} page={page} invert={state.invert} />
      )}
      {docMode === 'images' && images[page] && (
        <div className={`doc-background${state.invert ? ' inverted' : ''}`}>
          <img src={images[page]} alt={`投影片 ${page + 1}`} />
        </div>
      )}

      <InkCanvas
        strokes={strokes}
        tool={tool}
        tipColor={state.tipColor}
        tailColor={state.tailColor}
        width={state.width}
        mouseDraw={state.mouseDraw}
        inputProfiles={state.inputProfiles}
        passThrough={passThrough}
        onStrokeComplete={(stroke) => setPageStrokes(pageKey, [...strokes, stroke])}
        onErase={handleErase}
        onTap={(x, y) => {
          // 手指輕點 = 點擊下層程式，只在覆蓋模式有意義；
          // PDF/圖片模式底下是 InkBoard 自己的文件，不往下點。
          if (stateRef.current.docMode === 'overlay') {
            window.inkboard.synthesizeClick(x, y);
            // 點擊已讓 PowerPoint 前進（播動畫或下一頁），墨跡頁跟著 +1
            // 才不會錯位；只切墨跡頁、不送 PageDown（送了會多翻一頁）。
            if (stateRef.current.tapAdvanceInkPage) goPage(1, 'ui', true);
          }
        }}
      />

      {passThrough && <div className="mode-badge">穿透模式（Ctrl+Shift+D 回到書寫）</div>}

      <SidePanel
        ref={panelRef}
        collapsed={state.panelCollapsed}
        passThrough={passThrough}
        tool={tool}
        tipColor={state.tipColor}
        tailColor={state.tailColor}
        invert={state.invert}
        docMode={docMode}
        page={page}
        pageCount={pageCount}
        canUndo={(undoRef.current[pageKey]?.length ?? 0) > 0}
        canRedo={(redoRef.current[pageKey]?.length ?? 0) > 0}
        onToggleCollapse={() => patch({ panelCollapsed: !state.panelCollapsed })}
        onTogglePassThrough={togglePassThrough}
        onSetTool={setTool}
        onPickPen={(color) => {
          patch({ tipColor: color });
          setTool('pen');
        }}
        onSwapColors={() =>
          patch({ tipColor: state.tailColor, tailColor: state.tipColor })
        }
        onPrevPage={() => goPage(-1)}
        onNextPage={() => goPage(1)}
        onUndo={undo}
        onRedo={redo}
        onClearPage={() => setPageStrokes(pageKey, [])}
        onOpenPdf={() => void openPdf()}
        onOpenImages={() => void openImages()}
        onBackToOverlay={() => patch({ docMode: 'overlay' as DocMode })}
        onToggleInvert={toggleInvert}
        onOpenSettings={() => setPanel(panel === 'settings' ? 'none' : 'settings')}
        onOpenHelp={() => setPanel(panel === 'help' ? 'none' : 'help')}
        onQuit={() => window.inkboard.quit()}
      />

      {panel === 'settings' && (
        <div ref={sheetRef} className="panel sheet settings-sheet">
          <h3>設定</h3>
          <label>
            筆尖顏色
            <span className="preset-row">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  className="preset"
                  style={{ background: c }}
                  onClick={() => patch({ tipColor: c })}
                />
              ))}
              <input
                type="color"
                value={state.tipColor}
                onChange={(e) => patch({ tipColor: e.target.value })}
              />
            </span>
          </label>
          <label>
            筆尾顏色
            <span className="preset-row">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  className="preset"
                  style={{ background: c }}
                  onClick={() => patch({ tailColor: c })}
                />
              ))}
              <input
                type="color"
                value={state.tailColor}
                onChange={(e) => patch({ tailColor: e.target.value })}
              />
            </span>
          </label>
          <label>
            線寬：{state.width}
            <input
              type="range"
              min={1}
              max={16}
              value={state.width}
              onChange={(e) => patch({ width: Number(e.target.value) })}
            />
          </label>
          <label>
            滑鼠書寫
            <input
              type="checkbox"
              checked={state.mouseDraw}
              onChange={(e) => patch({ mouseDraw: e.target.checked })}
            />
          </label>
          <label>
            手指點按後墨跡頁跟著下一頁
            <input
              type="checkbox"
              checked={state.tapAdvanceInkPage}
              onChange={(e) => patch({ tapAdvanceInkPage: e.target.checked })}
            />
          </label>
          <p className="hint">
            筆尖書寫、手指輕點是一般滑鼠點擊（點投影片連結、按鈕）、
            手掌（大面積接觸或三指）是範圍板擦；筆書寫時觸控一律忽略，防誤觸。
            滑鼠預設跟手指一樣是點擊；開啟「滑鼠書寫」才改成書寫。
            手指點按讓 PowerPoint 前進後，墨跡頁預設跟著下一頁保持對齊；
            若點按多半只是播投影片內的動畫，可關閉此項（或點完按 ← 把墨跡頁切回來）。
          </p>
          <InputCalibration
            profiles={state.inputProfiles}
            onChange={(inputProfiles) => patch({ inputProfiles })}
          />
          <button className="tool-btn" onClick={() => setPanel('none')}>
            關閉
          </button>
        </div>
      )}

      {panel === 'help' && (
        <div ref={sheetRef} className="panel sheet">
          <h3>說明與快捷鍵</h3>
          <ul className="help-list">
            <li><b>→ / ↓</b> 下一頁、<b>← / ↑</b> 上一頁（書寫模式；覆蓋模式會同步送 PageDown/PageUp 給 PowerPoint，墨跡跟著換頁）</li>
            <li><b>Ctrl+Shift+D</b>：切換書寫 / 穿透模式。穿透時方向鍵還給 PowerPoint，可直接播動畫、翻頁</li>
            <li><b>Ctrl+Shift+→ / ←</b>：全域版下一頁 / 上一頁（穿透模式也能翻，墨跡頁碼保持同步）</li>
            <li><b>Ctrl+Shift+T</b>：右側面板收合到最右邊 / 展開（也可點右緣把手）</li>
            <li><b>Ctrl+Shift+Z</b>：復原；<b>Ctrl+Shift+E</b>：板擦開關；<b>Ctrl+Shift+B</b>：黑板反色開關</li>
            <li>面板上紅 / 橘 / 白三支預設筆一點就選；翻筆用筆尾書寫 = 筆尾顏色，硬體不支援時按住 Alt 或滑鼠右鍵拖曳</li>
            <li>筆尖書寫、手指輕點是一般滑鼠點擊（點投影片連結、按鈕）、手掌壓上畫面 = 板擦；手指拖曳不做事。滑鼠預設跟手指一樣是點擊（設定可改書寫）。墨跡依頁保存，翻回去還在，關掉重開也在</li>
            <li>手指點按讓投影片前進後，墨跡頁會跟著下一頁；若那一下只是播投影片內動畫、墨跡頁跑掉，按 ← 切回來，或在設定關閉「手指點按後墨跡頁跟著下一頁」</li>
            <li>手指感應不準、筆尾抓不到：到設定「輸入校正」逐項校正手指/筆尖/筆尾/手掌，校正一次就記得，之後照校正結果分類</li>
          </ul>
          <button className="tool-btn" onClick={() => setPanel('none')}>
            關閉
          </button>
        </div>
      )}
    </div>
  );
}

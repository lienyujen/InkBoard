import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import InkCanvas from './components/InkCanvas';
import PdfView, { loadPdf, type PdfDoc } from './components/PdfView';
import Toolbar from './components/Toolbar';
import { eraseAreaAt, eraseStrokeAt } from './lib/ink';
import {
  defaultState,
  type DocMode,
  type FingerMode,
  type InkPoint,
  type PersistedState,
  type Stroke,
  type Tool,
} from './lib/types';

const PRESET_COLORS = ['#e53935', '#1e88e5', '#fdd835', '#43a047', '#000000', '#ffffff'];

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
  const toolbarWrapRef = useRef<HTMLDivElement>(null);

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
          pageByMode: { ...defaultState.pageByMode, ...(saved.pageByMode ?? {}) },
        };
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

  // ---- 穿透模式同步 + 游標移到工具列上時暫時接收事件 ----
  useEffect(() => {
    window.inkboard.onModeChanged((on) => setPassThrough(on));
  }, []);
  useEffect(() => {
    if (!passThrough) return;
    const onMove = (e: MouseEvent) => {
      const el = toolbarWrapRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const over =
        e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      window.inkboard.setIgnoreMouse(!over);
    };
    window.addEventListener('mousemove', onMove);
    return () => window.removeEventListener('mousemove', onMove);
  }, [passThrough]);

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
  const goPage = useCallback(
    (delta: 1 | -1) => {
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
      if (mode === 'overlay') {
        window.inkboard.sendPageKey(delta === 1 ? 'next' : 'prev');
      }
    },
    [pdfDoc, images.length],
  );

  const toggleInvert = useCallback(() => {
    setState((s) => {
      const invert = !s.invert;
      // 黑板模式預設用淺色墨；切回白紙若筆尖是白色就換回黑色
      let tipColor = s.tipColor;
      if (invert && tipColor.toLowerCase() === '#000000') tipColor = '#ffffff';
      if (!invert && tipColor.toLowerCase() === '#ffffff') tipColor = '#000000';
      return { ...s, invert, tipColor };
    });
  }, []);

  // ---- 全域快捷鍵（主程序轉發；只註冊一次，處理函式放 ref 避免重複綁定）----
  const hotkeyRef = useRef<(action: string) => void>(() => undefined);
  hotkeyRef.current = (action: string) => {
    if (action === 'next-page') goPage(1);
    else if (action === 'prev-page') goPage(-1);
    else if (action === 'undo') undo();
    else if (action === 'eraser') setTool((t) => (t === 'eraser' ? 'pen' : 'eraser'));
    else if (action === 'collapse-toolbar')
      setState((s) => ({ ...s, toolbarCollapsed: !s.toolbarCollapsed }));
    else if (action === 'toggle-invert') toggleInvert();
  };
  useEffect(() => {
    window.inkboard.onHotkey((action) => hotkeyRef.current(action));
  }, []);

  // ---- 方向鍵翻頁（InkBoard 視窗聚焦時；不註冊全域，避免搶其他程式的方向鍵）----
  // →/↓/PageDown 下一頁，←/↑/PageUp 上一頁；覆蓋模式經 goPage 同步送鍵給 PowerPoint。
  // 未聚焦時改用全域 Ctrl+Shift+→/←。
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // 有修飾鍵時不處理，避免與 Ctrl+Shift+→/← 等全域快捷鍵重複觸發
      if (e.ctrlKey || e.metaKey || e.altKey) return;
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
        goPage(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        goPage(-1);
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
        fingerMode={state.fingerMode}
        passThrough={passThrough}
        onStrokeComplete={(stroke) => setPageStrokes(pageKey, [...strokes, stroke])}
        onErase={handleErase}
      />

      {passThrough && <div className="mode-badge">穿透模式（Ctrl+Shift+D 回到書寫）</div>}

      <div ref={toolbarWrapRef}>
        <Toolbar
          pos={state.toolbarPos}
          collapsed={state.toolbarCollapsed}
          passThrough={passThrough}
          tool={tool}
          tipColor={state.tipColor}
          tailColor={state.tailColor}
          width={state.width}
          invert={state.invert}
          docMode={docMode}
          page={page}
          pageCount={pageCount}
          canUndo={(undoRef.current[pageKey]?.length ?? 0) > 0}
          canRedo={(redoRef.current[pageKey]?.length ?? 0) > 0}
          onMove={(pos) => patch({ toolbarPos: pos })}
          onToggleCollapse={() => patch({ toolbarCollapsed: !state.toolbarCollapsed })}
          onTogglePassThrough={togglePassThrough}
          onSetTool={setTool}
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
      </div>

      {panel === 'settings' && (
        <div className="panel" style={{ left: state.toolbarPos.x + 190, top: state.toolbarPos.y }}>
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
            手指觸控
            <select
              value={state.fingerMode}
              onChange={(e) => patch({ fingerMode: e.target.value as FingerMode })}
            >
              <option value="erase">當板擦</option>
              <option value="draw">書寫</option>
              <option value="ignore">忽略</option>
            </select>
          </label>
          <p className="hint">
            手掌（大面積接觸或三指）永遠是範圍板擦；筆書寫時觸控一律忽略，防誤觸。
          </p>
          <button className="tool-btn" onClick={() => setPanel('none')}>
            關閉
          </button>
        </div>
      )}

      {panel === 'help' && (
        <div className="panel" style={{ left: state.toolbarPos.x + 190, top: state.toolbarPos.y }}>
          <h3>說明與快捷鍵</h3>
          <ul className="help-list">
            <li><b>Ctrl+Shift+D</b>：切換書寫 / 穿透模式</li>
            <li><b>→ / ↓</b> 下一頁、<b>← / ↑</b> 上一頁（InkBoard 聚焦時；覆蓋模式會同步送 PageDown/PageUp 給 PowerPoint）</li>
            <li><b>Ctrl+Shift+→ / ←</b>：全域版下一頁 / 上一頁（InkBoard 未聚焦時用）</li>
            <li><b>Ctrl+Shift+Z</b>：復原</li>
            <li><b>Ctrl+Shift+E</b>：板擦工具開關</li>
            <li><b>Ctrl+Shift+T</b>：工具列縮成小圓圈 / 展開</li>
            <li><b>Ctrl+Shift+B</b>：黑板反色開關</li>
            <li>翻筆用筆尾書寫 = 筆尾顏色；硬體不支援時按住 Alt 或滑鼠右鍵拖曳</li>
            <li>手掌壓上畫面 = 板擦；墨跡依頁保存，翻回去還在，關掉重開也在</li>
          </ul>
          <button className="tool-btn" onClick={() => setPanel('none')}>
            關閉
          </button>
        </div>
      )}
    </div>
  );
}

import { useCallback, useEffect, useRef } from 'react';
import { classify, type InputKind, type InputProfiles, type InputSample } from '../lib/classify';
import { drawStroke, newStrokeId } from '../lib/ink';
import type { InkPoint, Stroke, Tool } from '../lib/types';

interface Props {
  strokes: Stroke[];
  tool: Tool;
  tipColor: string;
  tailColor: string;
  width: number;
  /** 滑鼠書寫開關：開 = 滑鼠跟筆一樣書寫；關（預設）= 滑鼠跟手指一樣輕點點擊 */
  mouseDraw: boolean;
  /** 輸入校正 profile（手指/筆尖/筆尾/手掌），分類優先比對 */
  inputProfiles: InputProfiles;
  passThrough: boolean;
  onStrokeComplete: (stroke: Stroke) => void;
  /** kind: stroke=整條擦除（板擦工具），area=範圍擦除（手掌） */
  onErase: (kind: 'stroke' | 'area', point: InkPoint, radius: number) => void;
  /** 手指（或滑鼠當手指）輕點：client 座標，App 轉主程序合成點擊 */
  onTap: (clientX: number, clientY: number) => void;
}

/** 輕點判定：按下到放開在 400ms 內、移動小於 12px */
const TAP_MAX_MS = 400;
const TAP_MAX_MOVE_PX = 12;

interface TapCandidate {
  startAt: number;
  startX: number;
  startY: number;
  cancelled: boolean;
}

export const toSample = (ev: PointerEvent): InputSample => ({
  pointerType: ev.pointerType,
  button: ev.button,
  buttons: ev.buttons,
  width: ev.width || 0,
  height: ev.height || 0,
  pressure: ev.pressure || 0,
  tiltX: ev.tiltX || 0,
  tiltY: ev.tiltY || 0,
});

/**
 * 全螢幕書寫畫布。輸入模型（符合一般上課情境）：
 * - 筆尖：書寫（tipColor）。筆尾：書寫（tailColor），達成「筆的兩頭兩種顏色」。
 * - 手指：一般滑鼠點擊。輕點（400ms 內、移動 <12px）→ 合成點擊下層程式；
 *   拖曳不做事。第二根手指落下就取消輕點（進入手勢/手掌領域）。
 * - 手掌：範圍板擦（大面積接觸，或三指以上同時觸碰）。
 * - 滑鼠：預設跟手指一樣輕點點擊；設定開啟「滑鼠書寫」才跟筆一樣書寫。
 * - 筆正在書寫時忽略所有觸控（防誤觸）。
 *
 * 「這一下是什麼」由 lib/classify 判定：先比對設定裡校正學到的 profile
 * （手指/筆尖/筆尾/手掌，記得住），沒有 profile 才用啟發式。
 * 分類在 pointerdown 時鎖定，筆畫中途不跳變；只有手指接觸變大成手掌時升級擦除。
 * 硬體沒暴露筆尾時備援：按住 Alt 書寫、或滑鼠右鍵拖曳 = 筆尾色。
 */
export default function InkCanvas(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const currentRef = useRef<Stroke | null>(null);
  const penDownRef = useRef(false);
  /** pointerId → pointerdown 時鎖定的分類 */
  const kindRef = useRef(new Map<number, InputKind>());
  const activeTouchesRef = useRef(new Map<number, InkPoint>());
  const tapRef = useRef(new Map<number, TapCandidate>());
  const eraseCursorRef = useRef<{ point: InkPoint; radius: number } | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    for (const s of propsRef.current.strokes) drawStroke(ctx, s, w, h);
    if (currentRef.current) drawStroke(ctx, currentRef.current, w, h);
    const ec = eraseCursorRef.current;
    if (ec) {
      ctx.beginPath();
      ctx.arc(ec.point.x * w, ec.point.y * h, ec.radius * h, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(128,128,128,0.8)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    redraw();
  }, [props.strokes, redraw]);

  useEffect(() => {
    window.addEventListener('resize', redraw);
    return () => window.removeEventListener('resize', redraw);
  }, [redraw]);

  const toPoint = (e: PointerEvent): InkPoint => ({
    x: e.clientX / window.innerWidth,
    y: e.clientY / window.innerHeight,
    p: e.pressure > 0 ? e.pressure : 0.5,
  });

  const aspect = () => window.innerWidth / window.innerHeight;

  /** Alt / 右鍵備援筆尾（校正/啟發式都沒抓到筆尾時） */
  const isTailFallback = (e: PointerEvent): boolean => e.altKey || e.button === 2;

  const palmErase = (ev: PointerEvent, point: InkPoint) => {
    const contact = Math.max(ev.width || 0, ev.height || 0);
    const radius = Math.max(0.05, contact / window.innerHeight / 2);
    eraseCursorRef.current = { point, radius };
    propsRef.current.onErase('area', point, radius);
    redraw();
  };

  const startTap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    tapRef.current.set(e.pointerId, {
      startAt: Date.now(),
      startX: e.clientX,
      startY: e.clientY,
      cancelled: false,
    });
  };

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = propsRef.current;
    if (p.passThrough) return;
    const ev = e.nativeEvent;
    const point = toPoint(ev);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);

    const { kind } = classify(toSample(ev), p.inputProfiles);
    kindRef.current.set(e.pointerId, kind);

    if (ev.pointerType === 'touch') {
      activeTouchesRef.current.set(e.pointerId, point);
      if (activeTouchesRef.current.size >= 2) {
        for (const tap of tapRef.current.values()) tap.cancelled = true;
      }
    }

    // 筆書寫中，觸控一律忽略（防誤觸）；但已鎖定為筆的 pointer 不在此限
    if (penDownRef.current && kind !== 'penTip' && kind !== 'penTail') return;

    if (kind === 'palm' || (ev.pointerType === 'touch' && activeTouchesRef.current.size >= 3)) {
      tapRef.current.delete(e.pointerId);
      palmErase(ev, point);
      return;
    }

    if (kind === 'finger') {
      // 手指不書寫、不擦除：輕點放開時才合成點擊
      if (ev.pointerType !== 'touch' || activeTouchesRef.current.size === 1) startTap(e);
      return;
    }

    if (kind === 'mouse' && !p.mouseDraw) {
      if (ev.button === 0) startTap(e);
      return; // 滑鼠跟手指一樣：輕點 = 點擊下層程式，拖曳不做事
    }

    // 以下為筆尖/筆尾（或滑鼠書寫開啟時的滑鼠）
    if (kind === 'penTip' || kind === 'penTail') penDownRef.current = true;
    const tail = kind === 'penTail' || isTailFallback(ev);

    if (p.tool === 'eraser' && !tail) {
      eraseCursorRef.current = { point, radius: 0.025 };
      p.onErase('stroke', point, 0.025);
      redraw();
      return;
    }

    currentRef.current = {
      id: newStrokeId(),
      color: tail ? p.tailColor : p.tipColor,
      width: p.width,
      points: [point],
    };
    redraw();
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = propsRef.current;
    if (p.passThrough) return;
    const ev = e.nativeEvent;
    const point = toPoint(ev);
    const kind = kindRef.current.get(e.pointerId);

    // 輕點候選移動超過門檻就取消（拖曳不做事）
    const tap = tapRef.current.get(e.pointerId);
    if (tap && Math.hypot(e.clientX - tap.startX, e.clientY - tap.startY) > TAP_MAX_MOVE_PX) {
      tap.cancelled = true;
    }

    if (ev.pointerType === 'touch' && activeTouchesRef.current.has(e.pointerId)) {
      activeTouchesRef.current.set(e.pointerId, point);
    }

    // 手掌擦除：鎖定為手掌，或手指接觸中途變大被重新分類為手掌
    if (
      !penDownRef.current &&
      (kind === 'palm' ||
        (kind === 'finger' &&
          ev.pointerType === 'touch' &&
          classify(toSample(ev), p.inputProfiles).kind === 'palm') ||
        (ev.pointerType === 'touch' && activeTouchesRef.current.size >= 3 && ev.buttons > 0))
    ) {
      if (tap) tap.cancelled = true;
      kindRef.current.set(e.pointerId, 'palm');
      palmErase(ev, point);
      return;
    }

    if (kind === 'finger') return; // 手指拖曳不書寫、不點擊
    if (kind === 'mouse' && !p.mouseDraw) return;
    if (kind === undefined && ev.buttons === 0) return; // hover，不做事

    if (p.tool === 'eraser' && eraseCursorRef.current && ev.buttons > 0) {
      eraseCursorRef.current = { point, radius: 0.025 };
      p.onErase('stroke', point, 0.025);
      redraw();
      return;
    }

    if (!currentRef.current || ev.buttons === 0) return;
    const coalesced =
      typeof ev.getCoalescedEvents === 'function' ? ev.getCoalescedEvents() : [ev];
    for (const ce of coalesced.length > 0 ? coalesced : [ev]) {
      const pt = toPoint(ce);
      const last = currentRef.current.points[currentRef.current.points.length - 1];
      if (Math.hypot((pt.x - last.x) * aspect(), pt.y - last.y) > 0.0008) {
        currentRef.current.points.push(pt);
      }
    }
    redraw();
  };

  const handleUp = (e: React.PointerEvent<HTMLCanvasElement>, cancelled = false) => {
    activeTouchesRef.current.delete(e.pointerId);
    const kind = kindRef.current.get(e.pointerId);
    kindRef.current.delete(e.pointerId);
    if (kind === 'penTip' || kind === 'penTail') penDownRef.current = false;
    eraseCursorRef.current = null;

    const tap = tapRef.current.get(e.pointerId);
    tapRef.current.delete(e.pointerId);
    if (
      tap &&
      !cancelled &&
      !tap.cancelled &&
      Date.now() - tap.startAt <= TAP_MAX_MS &&
      Math.hypot(e.clientX - tap.startX, e.clientY - tap.startY) <= TAP_MAX_MOVE_PX
    ) {
      propsRef.current.onTap(e.clientX, e.clientY);
    }

    if (currentRef.current) {
      propsRef.current.onStrokeComplete(currentRef.current);
      currentRef.current = null;
    }
    redraw();
  };

  return (
    <canvas
      ref={canvasRef}
      className="ink-canvas"
      style={{ pointerEvents: props.passThrough ? 'none' : 'auto', touchAction: 'none' }}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={(e) => handleUp(e)}
      onPointerCancel={(e) => handleUp(e, true)}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}

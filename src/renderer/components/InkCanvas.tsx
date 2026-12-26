import { useCallback, useEffect, useRef } from 'react';
import { drawStroke, newStrokeId } from '../lib/ink';
import type { InkPoint, Stroke, Tool } from '../lib/types';

interface Props {
  strokes: Stroke[];
  tool: Tool;
  tipColor: string;
  tailColor: string;
  width: number;
  /** 滑鼠書寫開關：開 = 滑鼠跟筆一樣書寫；關 = 滑鼠輕點變點擊下層程式 */
  mouseDraw: boolean;
  passThrough: boolean;
  onStrokeComplete: (stroke: Stroke) => void;
  /** kind: stroke=整條擦除（板擦工具），area=範圍擦除（手掌） */
  onErase: (kind: 'stroke' | 'area', point: InkPoint, radius: number) => void;
  /** 手指（或關閉滑鼠書寫時的滑鼠）輕點：client 座標，App 轉主程序合成點擊 */
  onTap: (clientX: number, clientY: number) => void;
}

/** 輕點判定：按下到放開在 400ms 內、移動小於 12px */
const TAP_MAX_MS = 400;
const TAP_MAX_MOVE_PX = 12;
/** 手掌判定：觸控接觸面積（width/height 較大者）超過此 px */
const PALM_CONTACT_PX = 45;

interface TapCandidate {
  startAt: number;
  startX: number;
  startY: number;
  cancelled: boolean;
}

/**
 * 全螢幕書寫畫布。輸入模型（符合一般上課情境）：
 * - 筆尖（pointerType 'pen'）：書寫。筆尾（button=5 / buttons 位元 32，
 *   即 Windows Ink 的橡皮擦端）改用 tailColor 書寫，達成「筆的兩頭兩種顏色」。
 *   硬體/驅動沒暴露筆尾時，備援方式：按住 Alt 書寫、或滑鼠右鍵拖曳 = 筆尾色。
 * - 手指（pointerType 'touch'、小接觸面積）：一般滑鼠點擊。
 *   輕點（400ms 內、移動 <12px）→ 合成點擊下層程式；拖曳不做事（不寫、不點）。
 *   第二根手指落下就取消輕點（進入手勢/手掌領域）。
 * - 手掌：觸控接觸面積大（>45px）或三指以上同時觸碰 → 範圍板擦。
 * - 滑鼠：mouseDraw 開時跟筆一樣書寫（沒筆時測試用）；
 *   關閉時跟手指一樣，輕點 = 點擊下層程式、拖曳不做事。
 * - 筆正在書寫時忽略所有觸控（防誤觸）。
 */
export default function InkCanvas(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const currentRef = useRef<Stroke | null>(null);
  const penDownRef = useRef(false);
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

  /** 是否為筆尾：button 5（橡皮擦端）或 buttons 第 6 位元；備援 Alt / 右鍵 */
  const isTail = (e: PointerEvent): boolean =>
    e.button === 5 || (e.buttons & 32) !== 0 || e.altKey || e.button === 2;

  const aspect = () => window.innerWidth / window.innerHeight;

  const isPalmContact = (ev: PointerEvent): boolean =>
    Math.max(ev.width || 0, ev.height || 0) > PALM_CONTACT_PX;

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

    if (ev.pointerType === 'touch') {
      activeTouchesRef.current.set(e.pointerId, point);
      if (penDownRef.current) return; // 防誤觸：筆在寫，手掌/手指一律忽略
      // 第二根手指落下：取消所有輕點，進入手勢/手掌領域
      if (activeTouchesRef.current.size >= 2) {
        for (const tap of tapRef.current.values()) tap.cancelled = true;
      }
      if (isPalmContact(ev) || activeTouchesRef.current.size >= 3) {
        tapRef.current.delete(e.pointerId);
        palmErase(ev, point);
        return;
      }
      if (activeTouchesRef.current.size === 1) startTap(e);
      return; // 手指不書寫、不擦除：輕點放開時才合成點擊
    }

    if (ev.pointerType === 'mouse' && !p.mouseDraw) {
      if (ev.button === 0) startTap(e);
      return; // 滑鼠不書寫：輕點 = 點擊下層程式，拖曳不做事
    }

    // 以下為筆（或滑鼠書寫開啟時的滑鼠）
    if (ev.pointerType === 'pen') penDownRef.current = true;

    if (p.tool === 'eraser' && !isTail(ev)) {
      eraseCursorRef.current = { point, radius: 0.025 };
      p.onErase('stroke', point, 0.025);
      redraw();
      return;
    }

    currentRef.current = {
      id: newStrokeId(),
      color: isTail(ev) ? p.tailColor : p.tipColor,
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

    // 輕點候選移動超過門檻就取消（拖曳不做事）
    const tap = tapRef.current.get(e.pointerId);
    if (tap && Math.hypot(e.clientX - tap.startX, e.clientY - tap.startY) > TAP_MAX_MOVE_PX) {
      tap.cancelled = true;
    }

    if (ev.pointerType === 'touch') {
      if (activeTouchesRef.current.has(e.pointerId)) {
        activeTouchesRef.current.set(e.pointerId, point);
      }
      if (penDownRef.current) return;
      if (
        activeTouchesRef.current.size > 0 &&
        (isPalmContact(ev) || activeTouchesRef.current.size >= 3)
      ) {
        if (tap) tap.cancelled = true;
        palmErase(ev, point);
      }
      return; // 手指拖曳不書寫、不點擊
    }

    if (ev.pointerType === 'mouse' && !p.mouseDraw) return;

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
    if (e.nativeEvent.pointerType === 'pen') penDownRef.current = false;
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

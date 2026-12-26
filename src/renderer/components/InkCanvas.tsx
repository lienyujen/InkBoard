import { useCallback, useEffect, useRef } from 'react';
import { drawStroke, newStrokeId } from '../lib/ink';
import type { FingerMode, InkPoint, Stroke, Tool } from '../lib/types';

interface Props {
  strokes: Stroke[];
  tool: Tool;
  tipColor: string;
  tailColor: string;
  width: number;
  fingerMode: FingerMode;
  passThrough: boolean;
  onStrokeComplete: (stroke: Stroke) => void;
  /** kind: stroke=整條擦除（板擦工具），area=範圍擦除（手掌） */
  onErase: (kind: 'stroke' | 'area', point: InkPoint, radius: number) => void;
}

/**
 * 全螢幕書寫畫布。
 * - 筆尖書寫用 tipColor；筆尾（PointerEvent button=5 / buttons 位元 32，
 *   即 Windows Ink 的橡皮擦端）改用 tailColor 書寫，達成「筆的兩頭兩種顏色」。
 *   硬體/驅動沒暴露筆尾時，備援方式：按住 Alt 書寫、或滑鼠右鍵拖曳 = 筆尾色。
 * - 手掌：觸控接觸面積大（width/height 偏大）或三指以上同時觸碰 → 範圍板擦。
 * - 筆正在書寫時忽略所有觸控（防誤觸）。
 */
export default function InkCanvas(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const currentRef = useRef<Stroke | null>(null);
  const penDownRef = useRef(false);
  const activeTouchesRef = useRef(new Map<number, InkPoint>());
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

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = propsRef.current;
    if (p.passThrough) return;
    const ev = e.nativeEvent;
    const point = toPoint(ev);
    (e.target as HTMLElement).setPointerCapture(e.pointerId);

    if (ev.pointerType === 'touch') {
      activeTouchesRef.current.set(e.pointerId, point);
      if (penDownRef.current) return; // 防誤觸：筆在寫，手掌/手指一律忽略
      const contact = Math.max(ev.width || 0, ev.height || 0);
      const isPalm = contact > 45 || activeTouchesRef.current.size >= 3;
      if (isPalm) {
        const radius = Math.max(0.05, contact / window.innerHeight / 2);
        eraseCursorRef.current = { point, radius };
        p.onErase('area', point, radius);
        redraw();
        return;
      }
      if (p.fingerMode === 'ignore') return;
      if (p.fingerMode === 'erase') {
        eraseCursorRef.current = { point, radius: 0.03 };
        p.onErase('stroke', point, 0.03);
        redraw();
        return;
      }
      // fingerMode === 'draw'：往下走書寫流程
    }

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

    if (ev.pointerType === 'touch') {
      if (activeTouchesRef.current.has(e.pointerId)) {
        activeTouchesRef.current.set(e.pointerId, point);
      }
      if (penDownRef.current) return;
      const contact = Math.max(ev.width || 0, ev.height || 0);
      const isPalm = contact > 45 || activeTouchesRef.current.size >= 3;
      if (isPalm && activeTouchesRef.current.size > 0) {
        const radius = Math.max(0.05, contact / window.innerHeight / 2);
        eraseCursorRef.current = { point, radius };
        p.onErase('area', point, radius);
        redraw();
        return;
      }
      if (p.fingerMode === 'erase' && eraseCursorRef.current) {
        eraseCursorRef.current = { point, radius: 0.03 };
        p.onErase('stroke', point, 0.03);
        redraw();
        return;
      }
      if (p.fingerMode !== 'draw') return;
    }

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

  const handleUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activeTouchesRef.current.delete(e.pointerId);
    if (e.nativeEvent.pointerType === 'pen') penDownRef.current = false;
    eraseCursorRef.current = null;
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
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onContextMenu={(e) => e.preventDefault()}
    />
  );
}

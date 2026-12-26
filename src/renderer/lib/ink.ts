import type { InkPoint, Stroke } from './types';

let seq = 0;
export const newStrokeId = (): string => `s${Date.now().toString(36)}-${(seq++).toString(36)}`;

/** 點到線段的距離（正規化座標，x 需先乘上長寬比校正） */
function distToSegment(px: number, py: number, a: InkPoint, b: InkPoint, aspect: number): number {
  const ax = a.x * aspect;
  const bx = b.x * aspect;
  const x = px * aspect;
  const dx = bx - ax;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (py - a.y) * dy) / len2));
  const cx = ax + t * dx;
  const cy = a.y + t * dy;
  return Math.hypot(x - cx, py - cy);
}

/** 筆畫層級擦除：擦除點碰到整條筆畫就整條移除 */
export function eraseStrokeAt(
  strokes: Stroke[],
  point: InkPoint,
  radius: number,
  aspect: number,
): Stroke[] {
  return strokes.filter((s) => {
    if (s.points.length === 1) {
      return Math.hypot((s.points[0].x - point.x) * aspect, s.points[0].y - point.y) > radius;
    }
    for (let i = 0; i < s.points.length - 1; i++) {
      if (distToSegment(point.x, point.y, s.points[i], s.points[i + 1], aspect) <= radius) {
        return false;
      }
    }
    return true;
  });
}

/**
 * 範圍擦除（手掌板擦）：把擦除圓圈內的點挖掉，
 * 筆畫被挖斷時拆成多段保留圈外的部分。
 */
export function eraseAreaAt(
  strokes: Stroke[],
  point: InkPoint,
  radius: number,
  aspect: number,
): Stroke[] {
  const out: Stroke[] = [];
  for (const s of strokes) {
    let run: InkPoint[] = [];
    const flush = () => {
      if (run.length >= 2) out.push({ ...s, id: newStrokeId(), points: run });
      else if (run.length === 1) out.push({ ...s, id: newStrokeId(), points: run });
      run = [];
    };
    for (const pt of s.points) {
      const d = Math.hypot((pt.x - point.x) * aspect, pt.y - point.y);
      if (d <= radius) flush();
      else run.push(pt);
    }
    flush();
  }
  return out;
}

/** 在 canvas 上畫一條筆畫：二次貝茲平滑 + 筆壓調線寬 */
export function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  w: number,
  h: number,
): void {
  const pts = stroke.points;
  if (pts.length === 0) return;
  const scale = h / 1080;
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x * w, pts[0].y * h, (stroke.width * scale * (0.4 + pts[0].p)) / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const cur = pts[i];
    const midPrev = i === 1 ? prev : { x: (pts[i - 2].x + prev.x) / 2, y: (pts[i - 2].y + prev.y) / 2 };
    const midCur = { x: (prev.x + cur.x) / 2, y: (prev.y + cur.y) / 2 };
    ctx.lineWidth = Math.max(0.6, stroke.width * scale * (0.4 + cur.p));
    ctx.beginPath();
    ctx.moveTo(midPrev.x * w, midPrev.y * h);
    ctx.quadraticCurveTo(prev.x * w, prev.y * h, midCur.x * w, midCur.y * h);
    ctx.stroke();
  }
  // 最後一段補到終點
  const last = pts[pts.length - 1];
  const before = pts[pts.length - 2];
  ctx.lineWidth = Math.max(0.6, stroke.width * scale * (0.4 + last.p));
  ctx.beginPath();
  ctx.moveTo(((before.x + last.x) / 2) * w, ((before.y + last.y) / 2) * h);
  ctx.lineTo(last.x * w, last.y * h);
  ctx.stroke();
}

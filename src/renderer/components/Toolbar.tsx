import { useRef } from 'react';
import type { DocMode, Tool } from '../lib/types';

export interface ToolbarProps {
  pos: { x: number; y: number };
  collapsed: boolean;
  passThrough: boolean;
  tool: Tool;
  tipColor: string;
  tailColor: string;
  width: number;
  invert: boolean;
  docMode: DocMode;
  page: number;
  pageCount: number | null; // null = 覆蓋模式，頁數無上限
  canUndo: boolean;
  canRedo: boolean;
  onMove: (pos: { x: number; y: number }) => void;
  onToggleCollapse: () => void;
  onTogglePassThrough: () => void;
  onSetTool: (tool: Tool) => void;
  onSwapColors: () => void;
  onPrevPage: () => void;
  onNextPage: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onClearPage: () => void;
  onOpenPdf: () => void;
  onOpenImages: () => void;
  onBackToOverlay: () => void;
  onToggleInvert: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  onQuit: () => void;
}

/**
 * 浮動工具列：展開為直式工具列，點收合鈕縮成小圓圈；
 * 小圓圈與展開狀態的把手都可拖曳到任意位置（位置會記住）。
 * 收合後仍保留翻頁與穿透切換在手邊：圓圈上半/下半點按翻頁，長按切換穿透。
 */
export default function Toolbar(p: ToolbarProps) {
  const dragRef = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);

  const startDrag = (e: React.PointerEvent) => {
    dragRef.current = { dx: e.clientX - p.pos.x, dy: e.clientY - p.pos.y, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const moveDrag = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    const x = e.clientX - dragRef.current.dx;
    const y = e.clientY - dragRef.current.dy;
    if (Math.abs(x - p.pos.x) + Math.abs(y - p.pos.y) > 4) dragRef.current.moved = true;
    p.onMove({
      x: Math.max(0, Math.min(window.innerWidth - 56, x)),
      y: Math.max(0, Math.min(window.innerHeight - 56, y)),
    });
  };
  const endDrag = (onClick?: () => void) => () => {
    const moved = dragRef.current?.moved;
    dragRef.current = null;
    if (!moved && onClick) onClick();
  };

  if (p.collapsed) {
    return (
      <div
        className={`toolbar-circle${p.passThrough ? ' pass-through' : ''}`}
        style={{ left: p.pos.x, top: p.pos.y }}
        title="拖曳移動；點按展開；上半部上一頁、下半部下一頁"
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag(p.onToggleCollapse)}
      >
        <span className="circle-dot" style={{ background: p.tipColor }} />
        <span className="circle-dot small" style={{ background: p.tailColor }} />
        <button
          className="circle-page prev"
          title="上一頁"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={p.onPrevPage}
        >
          ‹
        </button>
        <button
          className="circle-page next"
          title="下一頁"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={p.onNextPage}
        >
          ›
        </button>
      </div>
    );
  }

  const btn = (
    label: string,
    title: string,
    onClick: () => void,
    active = false,
    disabled = false,
  ) => (
    <button
      className={`tool-btn${active ? ' active' : ''}`}
      title={title}
      onClick={onClick}
      disabled={disabled}
    >
      {label}
    </button>
  );

  return (
    <div className="toolbar" style={{ left: p.pos.x, top: p.pos.y }}>
      <div
        className="toolbar-handle"
        title="拖曳移動工具列"
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag()}
      >
        InkBoard
        <button
          className="collapse-btn"
          title="縮成小圓圈（Ctrl+Shift+T）"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={p.onToggleCollapse}
        >
          ●
        </button>
      </div>

      <div className="tool-row">
        <button
          className={`color-swatch${p.tool === 'pen' ? ' active' : ''}`}
          style={{ background: p.tipColor }}
          title="筆尖顏色（點按選筆）"
          onClick={() => p.onSetTool('pen')}
        />
        <button
          className="color-swatch tail"
          style={{ background: p.tailColor }}
          title="筆尾顏色（翻筆書寫；點按交換筆尖/筆尾）"
          onClick={p.onSwapColors}
        />
        {btn('板擦', '板擦工具（手掌也可擦）', () => p.onSetTool('eraser'), p.tool === 'eraser')}
      </div>

      <div className="tool-row">
        {btn('復原', '復原（Ctrl+Shift+Z）', p.onUndo, false, !p.canUndo)}
        {btn('重做', '重做', p.onRedo, false, !p.canRedo)}
        {btn('清除', '清除本頁墨跡', p.onClearPage)}
      </div>

      <div className="tool-row page-row">
        {btn('‹ 上頁', '上一頁（Ctrl+Shift+←）', p.onPrevPage)}
        <span className="page-indicator">
          {p.page + 1}
          {p.pageCount !== null ? ` / ${p.pageCount}` : ''}
        </span>
        {btn('下頁 ›', '下一頁（Ctrl+Shift+→）', p.onNextPage)}
      </div>

      <div className="tool-row">
        {btn(
          p.passThrough ? '✎ 書寫' : '穿透',
          '切換書寫 / 穿透模式（Ctrl+Shift+D）。穿透時點按穿過覆蓋層，PPT 動畫照常操作',
          p.onTogglePassThrough,
          p.passThrough,
        )}
        {btn('黑板', 'PDF/圖片反色：白紙變黑板（Ctrl+Shift+B）', p.onToggleInvert, p.invert)}
      </div>

      <div className="tool-row">
        {btn('開 PDF', '開啟 PDF 講義', p.onOpenPdf, p.docMode === 'pdf')}
        {btn('投影片圖', '匯入 PPT 匯出的投影片圖片', p.onOpenImages, p.docMode === 'images')}
        {btn('覆蓋', '回到覆蓋模式（疊在 PowerPoint 上）', p.onBackToOverlay, p.docMode === 'overlay')}
      </div>

      <div className="tool-row">
        {btn('設定', '顏色、線寬、手指模式', p.onOpenSettings)}
        {btn('說明', '快捷鍵與使用說明', p.onOpenHelp)}
        {btn('結束', '結束 InkBoard', p.onQuit)}
      </div>
    </div>
  );
}

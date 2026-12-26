import { forwardRef } from 'react';
import type { DocMode, Tool } from '../lib/types';

/** 面板上永遠看得到的預設筆：紅、橘、白，一點就選 */
export const PRESET_PENS: Array<{ name: string; color: string }> = [
  { name: '紅', color: '#ff3b30' },
  { name: '橘', color: '#ff9500' },
  { name: '白', color: '#ffffff' },
];

export interface SidePanelProps {
  collapsed: boolean;
  passThrough: boolean;
  tool: Tool;
  tipColor: string;
  tailColor: string;
  invert: boolean;
  docMode: DocMode;
  page: number;
  pageCount: number | null; // null = 覆蓋模式，頁數無上限
  canUndo: boolean;
  canRedo: boolean;
  onToggleCollapse: () => void;
  onTogglePassThrough: () => void;
  onSetTool: (tool: Tool) => void;
  onPickPen: (color: string) => void;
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
 * 右側 toggle 面板（黑板式）：
 * - 展開：一排直式控制項貼在畫面右邊。
 * - 收合：整排滑到最右邊，只剩一條把手露在右緣；點把手展開。
 * - 滑動有 transition；收合狀態會記住；Ctrl+Shift+T 也可開關。
 * - 穿透模式下靠 App 的 mousemove 偵測：游標移到面板/把手上暫時接收事件。
 *   getBoundingClientRect 會反映 transform，所以收合時只有把手那條算數。
 */
const SidePanel = forwardRef<HTMLDivElement, SidePanelProps>(function SidePanel(p, ref) {
  const btn = (
    label: string,
    title: string,
    onClick: () => void,
    active = false,
    disabled = false,
  ) => (
    <button
      className={`side-btn${active ? ' active' : ''}`}
      title={title}
      onClick={onClick}
      disabled={disabled}
    >
      {label}
    </button>
  );

  return (
    <div
      ref={ref}
      className={`side-panel${p.collapsed ? ' collapsed' : ''}${p.passThrough ? ' pass-through' : ''}`}
    >
      {/* 收合把手：收合時唯一露在右緣的部分，點按展開；展開時是收合鈕 */}
      <button
        className="side-handle"
        title={p.collapsed ? '展開面板（Ctrl+Shift+T）' : '收合到最右邊（Ctrl+Shift+T）'}
        onClick={p.onToggleCollapse}
      >
        <span className="handle-arrow">{p.collapsed ? '‹' : '›'}</span>
        <span className="handle-dot" style={{ background: p.tipColor }} />
        <span className="handle-page">{p.page + 1}</span>
      </button>

      <div className="side-body">
        {/* 預設筆：紅 / 橘 / 白 */}
        <div className="side-group">
          {PRESET_PENS.map((pen) => {
            const active =
              p.tool === 'pen' && p.tipColor.toLowerCase() === pen.color.toLowerCase();
            return (
              <button
                key={pen.color}
                className={`pen-btn${active ? ' active' : ''}`}
                title={`${pen.name}筆`}
                onClick={() => p.onPickPen(pen.color)}
              >
                <span className="pen-dot" style={{ background: pen.color }} />
                <span className="pen-name">{pen.name}</span>
              </button>
            );
          })}
          <button
            className="pen-btn tail"
            title="筆尾顏色（翻筆書寫；點按交換筆尖/筆尾）"
            onClick={p.onSwapColors}
          >
            <span className="pen-dot small" style={{ background: p.tailColor }} />
            <span className="pen-name">筆尾</span>
          </button>
          {btn('板擦', '板擦工具（手掌也可擦，Ctrl+Shift+E）', () => p.onSetTool('eraser'), p.tool === 'eraser')}
        </div>

        <div className="side-group">
          {btn('復原', '復原（Ctrl+Shift+Z）', p.onUndo, false, !p.canUndo)}
          {btn('重做', '重做', p.onRedo, false, !p.canRedo)}
          {btn('清除', '清除本頁墨跡', p.onClearPage)}
        </div>

        <div className="side-group">
          {btn('▲ 上頁', '上一頁（← / ↑）', p.onPrevPage)}
          <div className="side-page">
            {p.page + 1}
            {p.pageCount !== null ? ` / ${p.pageCount}` : ''}
          </div>
          {btn('▼ 下頁', '下一頁（→ / ↓）', p.onNextPage)}
        </div>

        <div className="side-group">
          {btn(
            p.passThrough ? '✎ 書寫' : '穿透',
            '切換書寫 / 穿透模式（Ctrl+Shift+D）。穿透時點按穿過覆蓋層，PPT 動畫照常操作',
            p.onTogglePassThrough,
            p.passThrough,
          )}
          {btn('黑板', 'PDF/圖片反色：白紙變黑板（Ctrl+Shift+B）', p.onToggleInvert, p.invert)}
        </div>

        <div className="side-group">
          {btn('開 PDF', '開啟 PDF 講義', p.onOpenPdf, p.docMode === 'pdf')}
          {btn('投影片圖', '匯入 PPT 匯出的投影片圖片', p.onOpenImages, p.docMode === 'images')}
          {btn('覆蓋 PPT', '回到覆蓋模式（疊在 PowerPoint 上）', p.onBackToOverlay, p.docMode === 'overlay')}
        </div>

        <div className="side-group">
          {btn('設定', '顏色、線寬、手指模式', p.onOpenSettings)}
          {btn('說明', '快捷鍵與使用說明', p.onOpenHelp)}
          {btn('結束', '結束 InkBoard', p.onQuit)}
        </div>
      </div>
    </div>
  );
});

export default SidePanel;

# InkBoard

上課書寫覆蓋層：拿起筆就能在投影片上寫字，墨跡依頁保存，翻回去還在。
設計參考李育明的 ReCon 概念，功能一模一樣，介面之後再依需求調整（樣式集中在 `src/renderer/styles.css`）。

## 功能

- **直接寫在 PPT 上，動畫照樣播放**：InkBoard 是全螢幕透明、永遠在最上層的覆蓋視窗，墨跡疊在 PowerPoint（或任何程式）之上。切到「穿透模式」後，點按穿過覆蓋層，下層程式照常操作；切回「書寫模式」繼續寫。
- **墨跡依頁保存**：每頁墨跡獨立儲存，翻頁自動切換；資料存在本機（Electron userData 的 `inkboard-state.json`），關掉重開還在。
- **筆的兩頭，兩種顏色**：筆尖一個顏色、筆尾另一個顏色，翻筆就換色。工具列上兩個色圓就是筆尖/筆尾，點筆尾色圓可交換。
- **手掌就是板擦**：手掌大面積壓上畫面（或三指同時觸碰）即為範圍板擦；手指可設定為板擦/書寫/忽略；筆書寫時觸控一律忽略，防誤觸。
- **工具列縮成小圓圈**：點工具列右上圓點縮成可拖曳的小圓圈，翻頁鍵仍在圓圈左右；點圓圈展開。位置會記住。
- **PDF 講義一鍵變黑板**：開啟 PDF 後按「黑板」，白紙反色變黑板，預設墨色自動換淺色，直接在上面寫。
- 其他：筆壓感應、線寬調整、復原/重做、清除本頁、匯入 PPT 匯出的投影片圖片當頁面。

## PPT 怎麼用（重要）

InkBoard 不自己渲染 PPT 檔案，兩種用法：

1. **覆蓋模式（推薦，動畫照播）**：先用 PowerPoint 開始投影片放映，再啟動 InkBoard。書寫模式直接在投影片上寫；要播動畫或點連結，按 `Ctrl+Shift+D` 切穿透模式操作 PowerPoint，再切回來寫。翻頁直接按方向鍵 `→`/`↓`（下一頁）、`←`/`↑`（上一頁），或工具列翻頁鍵，InkBoard 會同步切換墨跡頁，並送 PageDown/PageUp 給 PowerPoint。
2. **匯入圖片/PDF**：在 PowerPoint 把投影片匯出成圖片（檔案 → 匯出 → 變更檔案類型 → PNG/JPEG）或 PDF，再用 InkBoard「投影片圖」或「開 PDF」開啟。這個模式沒有動畫，但墨跡與頁面完全對齊、不怕跑位。

## 快捷鍵

翻頁方向鍵（InkBoard 視窗聚焦、書寫模式時）：

| 按鍵 | 功能 |
|---|---|
| `→` / `↓` / `PageDown` | 下一頁（覆蓋模式同步送 PageDown 給下層程式） |
| `←` / `↑` / `PageUp` | 上一頁（覆蓋模式同步送 PageUp 給下層程式） |

全域快捷鍵（視窗未聚焦也能用）：

| 快捷鍵 | 功能 |
|---|---|
| `Ctrl+Shift+D` | 切換書寫 / 穿透模式 |
| `Ctrl+Shift+→` / `Ctrl+Shift+←` | 下一頁 / 上一頁（全域版，覆蓋模式同步送鍵給下層程式） |
| `Ctrl+Shift+Z` | 復原 |
| `Ctrl+Shift+E` | 板擦工具開關 |
| `Ctrl+Shift+T` | 工具列縮成小圓圈 / 展開 |
| `Ctrl+Shift+B` | 黑板反色開關 |

macOS 上 `Ctrl` 換成 `Cmd` 亦可（程式用 CommandOrControl）。

## 開發與建置

需要 Node.js 20 以上。

```bash
npm install
npm run typecheck   # 型別檢查（renderer + main）
npm run build       # 建置 main / preload / renderer 到 dist/
npm start           # 啟動（需先 build）
```

開發模式（熱更新）：

```bash
npm run dev            # 終端機 1：Vite dev server
npm run dev:electron   # 終端機 2：Electron 連到 dev server
```

打包安裝檔（electron-builder）：

```bash
npm run dist:win   # Windows NSIS 安裝程式（在 Windows 上執行）
npm run dist:mac   # macOS dmg（在 macOS 上執行）
```

產出在 `release/`。

## 架構

```
src/
  main/
    main.ts       主程序：透明覆蓋視窗、穿透切換、全域快捷鍵、送鍵、開檔、狀態持久化
    preload.ts    contextBridge 安全橋接
  renderer/
    App.tsx       狀態管理：墨跡依頁、翻頁、復原/重做、設定/說明面板
    components/
      InkCanvas.tsx  書寫畫布：筆壓、筆尾偵測、手掌板擦、防誤觸
      Toolbar.tsx    浮動工具列 / 收合小圓圈（可拖曳）
      PdfView.tsx    PDF 渲染（pdf.js）與黑板反色
    lib/
      types.ts    型別與持久化狀態
      ink.ts      筆畫繪製（二次貝茲平滑）、整條/範圍擦除
    styles.css    全部介面樣式（調整介面改這裡）
```

技術：Electron 33 + React 19 + TypeScript + Vite 6 + pdfjs-dist + electron-builder，
與 LingoAct 相同組合。墨跡座標正規化為 0–1，視窗/解析度改變不跑位。

## 已知限制

- **筆尾偵測看硬體與驅動**：程式讀 Pointer Events 的橡皮擦端訊號（`button=5` / `buttons` 位元 32）。Windows Ink 筆（如 Surface Pen）翻筆通常會送出此訊號；部分筆/驅動只送一般筆尖事件，那就偵測不到。備援：按住 `Alt` 書寫、滑鼠右鍵拖曳、或點工具列筆尾色圓交換顏色，都能用筆尾色寫。
- **手掌板擦是啟發式判斷**：依觸控接觸面積（width/height）與同時觸碰點數判斷。不同觸控面板回報的接觸面積差異很大，門檻（45px）可能需要依實際裝置微調（`InkCanvas.tsx` 的 `contact > 45`）。
- **覆蓋模式送鍵**：Windows 用 PowerShell SendKeys、macOS 用 osascript System Events（需在「系統設定 → 隱私權與安全性 → 輔助使用」允許 InkBoard）；Linux 未支援送鍵，翻頁請直接在下層程式操作，再用快捷鍵同步 InkBoard 頁碼。若在 PowerPoint 裡直接按 PageDown 翻頁，InkBoard 不會知道，頁碼會不同步——建議翻頁一律用 InkBoard 快捷鍵/工具列。
- **單螢幕**：覆蓋視窗開在主螢幕；投影延伸螢幕場景尚未處理。
- **投影片圖片模式**的圖片內容不持久化（墨跡有保存），重新啟動後需重新匯入；PDF 會記住路徑自動重開。
- 穿透模式下工具列仍可點（游標移到工具列上暫時接收事件），其餘區域完全穿透。

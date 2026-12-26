# InkBoard

上課書寫覆蓋層：拿起筆就能在投影片上寫字，墨跡依頁保存，翻回去還在。
設計參考李育明的 ReCon 概念，功能一模一樣，介面之後再依需求調整（樣式集中在 `src/renderer/styles.css`）。

## 功能

- **直接寫在 PPT 上，動畫照樣播放**：InkBoard 是全螢幕透明、永遠在最上層的覆蓋視窗，墨跡疊在 PowerPoint（或任何程式）之上。切到「穿透模式」後，點按穿過覆蓋層，下層程式照常操作；切回「書寫模式」繼續寫。
- **墨跡依頁保存**：每頁墨跡獨立儲存，翻頁自動切換；資料存在本機（Electron userData 的 `inkboard-state.json`），關掉重開還在。
- **紅、橘、白三支預設筆**：右側面板上永遠看得到，一點就選（預設筆尖紅、筆尾白）。筆的兩頭兩種顏色照舊：翻筆就換成筆尾色，點面板「筆尾」可交換筆尖/筆尾；自訂顏色在設定裡。
- **筆尖書寫、手指點擊、手掌板擦**：筆尖寫字；手指輕點是一般滑鼠點擊（點投影片連結、按鈕，覆蓋模式下合成點擊下層程式），手指拖曳不做事；手掌大面積壓上畫面（或三指同時觸碰）即為範圍板擦；筆書寫時觸控一律忽略，防誤觸。滑鼠預設跟筆一樣書寫（沒筆時測試用），設定裡可關閉「滑鼠書寫」，關閉後滑鼠輕點跟手指一樣變成點擊下層程式。
- **右側 toggle 面板**：控制項直式一排貼在畫面右邊；不用時點把手（或 `Ctrl+Shift+T`）整排滑到最右邊，只剩一條把手露在右緣（把手上有目前筆色與頁碼），點把手展開。收合狀態會記住。
- **PDF 講義一鍵變黑板**：開啟 PDF 後按「黑板」，白紙反色變黑板，直接在上面寫。筆色不會被擅自換掉，只有筆色會跟底色融在一起看不見時才自動換（黑板+黑筆→白筆、白紙+白筆→紅筆）。
- 其他：筆壓感應、線寬調整、復原/重做、清除本頁、匯入 PPT 匯出的投影片圖片當頁面。

## PPT 怎麼用（重要）

InkBoard 不自己渲染 PPT 檔案，兩種用法：

1. **覆蓋模式（推薦，動畫照播）**：先用 PowerPoint 開始投影片放映，再啟動 InkBoard。書寫模式直接在投影片上寫；手指輕點就能點連結、按按鈕（一般滑鼠點擊）；要拖曳或用滑鼠操作 PowerPoint，按 `Ctrl+Shift+D` 切穿透模式，再切回來寫。翻頁直接按方向鍵 `→`/`↓`（下一頁）、`←`/`↑`（上一頁），或面板翻頁鍵，InkBoard 會同步切換墨跡頁，並送 PageDown/PageUp 給 PowerPoint。InkBoard 視窗不搶焦點，PowerPoint 保持在前景，送鍵才送得到。
2. **匯入圖片/PDF**：在 PowerPoint 把投影片匯出成圖片（檔案 → 匯出 → 變更檔案類型 → PNG/JPEG）或 PDF，再用 InkBoard「投影片圖」或「開 PDF」開啟。這個模式沒有動畫，但墨跡與頁面完全對齊、不怕跑位。

## 快捷鍵

翻頁方向鍵（書寫模式時全域有效，焦點在 PowerPoint 也能翻；穿透模式、設定/說明面板開啟時自動解除，把方向鍵還給下層程式）：

| 按鍵 | 功能 |
|---|---|
| `→` / `↓` | 下一頁（覆蓋模式同步送 PageDown 給下層程式） |
| `←` / `↑` | 上一頁（覆蓋模式同步送 PageUp 給下層程式） |

一次按鍵只翻一頁：250ms 內的重複訊號（長按自動重複）會被忽略。翻頁只用方向鍵——PageUp/PageDown 不註冊為全域快捷鍵，因為 InkBoard 送給 PowerPoint 的合成 PageDown 會觸發全域快捷鍵、自己觸發自己無限迴圈（0.1.1 的 bug，0.1.2 已修）。PDF/圖片模式下 PageUp/PageDown 仍可翻頁（該模式不送合成鍵）。

全域快捷鍵（任何模式都能用）：

| 快捷鍵 | 功能 |
|---|---|
| `Ctrl+Shift+D` | 切換書寫 / 穿透模式 |
| `Ctrl+Shift+→` / `Ctrl+Shift+←` | 下一頁 / 上一頁（全域版，覆蓋模式同步送鍵給下層程式） |
| `Ctrl+Shift+Z` | 復原 |
| `Ctrl+Shift+E` | 板擦工具開關 |
| `Ctrl+Shift+T` | 右側面板收合到最右邊 / 展開 |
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
      InkCanvas.tsx  書寫畫布：筆尖書寫、手指輕點點擊、手掌板擦、防誤觸
      SidePanel.tsx  右側 toggle 面板（收合只剩右緣把手）
      PdfView.tsx    PDF 渲染（pdf.js）與黑板反色
    lib/
      types.ts    型別與持久化狀態
      ink.ts      筆畫繪製（二次貝茲平滑）、整條/範圍擦除
    styles.css    全部介面樣式（調整介面改這裡）
```

技術：Electron 33 + React 19 + TypeScript + Vite 6 + pdfjs-dist + electron-builder，
與 LingoAct 相同組合。墨跡座標正規化為 0–1，視窗/解析度改變不跑位。

## 已知限制

- **筆尾偵測看硬體與驅動**：程式讀 Pointer Events 的橡皮擦端訊號（`button=5` / `buttons` 位元 32）。Windows Ink 筆（如 Surface Pen）翻筆通常會送出此訊號；部分筆/驅動只送一般筆尖事件，那就偵測不到。備援：按住 `Alt` 書寫、滑鼠右鍵拖曳、或點面板「筆尾」交換顏色，都能用筆尾色寫。
- **手掌板擦是啟發式判斷**：依觸控接觸面積（width/height）與同時觸碰點數判斷。不同觸控面板回報的接觸面積差異很大，門檻（45px）可能需要依實際裝置微調（`InkCanvas.tsx` 的 `PALM_CONTACT_PX`）。手指輕點判定為 400ms 內放開、移動小於 12px；第二根手指落下會取消輕點。
- **手指點擊是合成點擊**：Windows 用 user32 `SetCursorPos` + `mouse_event`、macOS 用 System Events `click at`（需輔助使用權限）；Linux 不支援，手指輕點在 Linux 上不做事。點擊前覆蓋視窗會暫時忽略滑鼠事件約 200ms，讓點擊落到下層程式。手指拖曳不轉發（不做事），要拖曳請切穿透模式。
- **覆蓋模式送鍵**：Windows 用 PowerShell SendKeys、macOS 用 osascript System Events（需在「系統設定 → 隱私權與安全性 → 輔助使用」允許 InkBoard）；Linux 未支援送鍵，翻頁請直接在下層程式操作，再用快捷鍵同步 InkBoard 頁碼。若在 PowerPoint 裡直接按 PageDown 翻頁，InkBoard 不會知道，頁碼會不同步——建議翻頁一律用 InkBoard 方向鍵/面板（穿透模式可用 `Ctrl+Shift+→/←` 保持同步）。
- **單螢幕**：覆蓋視窗開在主螢幕；投影延伸螢幕場景尚未處理。
- **投影片圖片模式**的圖片內容不持久化（墨跡有保存），重新啟動後需重新匯入；PDF 會記住路徑自動重開。
- 穿透模式下右側面板（收合時為右緣把手）仍可點：游標移上去暫時接收事件，其餘區域完全穿透。書寫模式時方向鍵被 InkBoard 全域攔截來翻頁，切穿透即還給下層程式。

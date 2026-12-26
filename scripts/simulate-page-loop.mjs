/**
 * 翻頁事件路徑模擬：驗證「按一次方向鍵 = InkBoard 翻一頁 + PowerPoint 翻一頁」，
 * 不會因為自己送出的合成 PageDown 回音而無限迴圈。
 *
 * 模型假設（依 Windows 實機行為）：
 * - 全域快捷鍵會攔截合成鍵：SendKeys 送出的 {PGDN} 一樣觸發已註冊的
 *   PageDown 全域快捷鍵（0.1.1 瘋狂跑的根因）。
 * - SendKeys 延遲 600ms（PowerShell 啟動時間，遠大於 250ms 去抖動窗口）。
 * - 合成 PGDN 落到前景 PowerPoint 時，PowerPoint 翻一頁；
 *   若 PageDown 被註冊為全域快捷鍵，鍵被 InkBoard 攔走、PowerPoint 收不到。
 *
 * 舊版（0.1.1）：PageDown 註冊全域 → 合成鍵觸發自己 → 迴圈。
 * 新版（0.1.2）：只註冊方向鍵 → 合成 PGDN 直達 PowerPoint，不回觸發。
 *
 * 執行：node scripts/simulate-page-loop.mjs
 */

const SENDKEYS_LATENCY_MS = 600;
const DEBOUNCE_MS = 250;
const MAX_EVENTS = 5000; // 迴圈保護：超過就判定瘋狂跑

function simulate({ registerPageKeysGlobally, userPresses }) {
  // userPresses: [{ at: ms, key: 'Right' }] 使用者真的按的方向鍵
  let inkPage = 0;
  let pptPage = 0;
  let lastPageAt = -Infinity;
  let events = 0;
  const queue = userPresses.map((p) => ({ at: p.at, type: 'user-key', key: p.key }));

  const goPage = (now) => {
    if (now - lastPageAt < DEBOUNCE_MS) return;
    lastPageAt = now;
    inkPage += 1;
    // 送合成 PGDN，600ms 後到達系統
    queue.push({ at: now + SENDKEYS_LATENCY_MS, type: 'synthetic-pgdn' });
  };

  while (queue.length > 0) {
    queue.sort((a, b) => a.at - b.at);
    const ev = queue.shift();
    if (++events > MAX_EVENTS) {
      return { inkPage, pptPage, looped: true, events };
    }
    if (ev.type === 'user-key') {
      // 方向鍵全域快捷鍵（新舊版都有）
      goPage(ev.at);
    } else if (ev.type === 'synthetic-pgdn') {
      if (registerPageKeysGlobally) {
        // 合成鍵觸發 PageDown 全域快捷鍵，PowerPoint 收不到
        goPage(ev.at);
      } else {
        // 沒註冊 PageDown：合成鍵直達 PowerPoint
        pptPage += 1;
      }
    }
  }
  return { inkPage, pptPage, looped: false, events };
}

let failures = 0;
function check(name, actual, expected) {
  const ok =
    actual.inkPage === expected.inkPage &&
    actual.pptPage === expected.pptPage &&
    actual.looped === expected.looped;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} ${name}: InkBoard=${actual.inkPage} 頁, ` +
      `PowerPoint=${actual.pptPage} 頁, looped=${actual.looped}` +
      (ok ? '' : `（預期 InkBoard=${expected.inkPage}, PowerPoint=${expected.pptPage}, looped=${expected.looped}）`),
  );
  if (!ok) failures += 1;
}

// 舊版重現 bug：按一次 → 迴圈、PowerPoint 一頁都沒翻
check(
  '舊版 0.1.1（PageDown 全域註冊）按一次方向鍵',
  simulate({ registerPageKeysGlobally: true, userPresses: [{ at: 0, key: 'Right' }] }),
  { inkPage: 5000, pptPage: 0, looped: true },
);

// 新版：按一次 → 恰好各翻一頁，即使 SendKeys 延遲 600ms
check(
  '新版 0.1.2（只註冊方向鍵）按一次方向鍵',
  simulate({ registerPageKeysGlobally: false, userPresses: [{ at: 0, key: 'Right' }] }),
  { inkPage: 1, pptPage: 1, looped: false },
);

// 新版連按三次（正常間隔 800ms）→ 各翻三頁，不被回音防護誤擋
check(
  '新版連按三次方向鍵（間隔 800ms）',
  simulate({
    registerPageKeysGlobally: false,
    userPresses: [
      { at: 0, key: 'Right' },
      { at: 800, key: 'Right' },
      { at: 1600, key: 'Right' },
    ],
  }),
  { inkPage: 3, pptPage: 3, looped: false },
);

// 新版快速連按兩次（間隔 400ms，超過 250ms 去抖動）→ 各翻兩頁
check(
  '新版快速連按兩次方向鍵（間隔 400ms）',
  simulate({
    registerPageKeysGlobally: false,
    userPresses: [
      { at: 0, key: 'Right' },
      { at: 400, key: 'Right' },
    ],
  }),
  { inkPage: 2, pptPage: 2, looped: false },
);

if (failures > 0) {
  console.error(`\n${failures} 項失敗`);
  process.exit(1);
}
console.log('\n全部通過：一次方向鍵 = InkBoard 一頁 + PowerPoint 一頁，不迴圈。');

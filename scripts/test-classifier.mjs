/**
 * 輸入分類器測試：合成各種硬體回報方式，驗證校正 profile 分類正確。
 * 執行：node scripts/test-classifier.mjs（用 esbuild 把 classify.ts 打包後 import）
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(mkdtempSync(join(tmpdir(), 'inkboard-')), 'classify.mjs');
execFileSync(join(root, 'node_modules/.bin/esbuild'), [
  join(root, 'src/renderer/lib/classify.ts'),
  '--bundle',
  '--format=esm',
  `--outfile=${out}`,
]);
const { buildProfile, classify, palmThresholdPx } = await import(pathToFileURL(out).href);

const sample = (over) => ({
  pointerType: 'touch',
  button: 0,
  buttons: 1,
  width: 40,
  height: 40,
  pressure: 0.5,
  tiltX: 0,
  tiltY: 0,
  ...over,
});
const samples = (n, over) =>
  Array.from({ length: n }, (_, i) =>
    sample(typeof over === 'function' ? over(i) : over),
  );

let failed = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: got ${got}, want ${want}`);
};

// ---- 1. 正常硬體：touch 手指 / pen 筆尖 / pen 筆尾 buttons 32 / touch 大面積手掌
const normal = {
  finger: buildProfile(samples(8, (i) => ({ width: 34 + i * 2, height: 36 + i }))),
  penTip: buildProfile(
    samples(8, { pointerType: 'pen', width: 1, height: 1, pressure: 0.6 }),
  ),
  penTail: buildProfile(
    samples(8, { pointerType: 'pen', button: 5, buttons: 32, width: 1, height: 1 }),
  ),
  palm: buildProfile(samples(8, (i) => ({ width: 85 + i * 3, height: 80 + i * 2 }))),
};
check('normal finger', classify(sample({ width: 40, height: 38 }), normal).kind, 'finger');
check(
  'normal pen tip',
  classify(sample({ pointerType: 'pen', width: 1, height: 1, pressure: 0.7 }), normal).kind,
  'penTip',
);
check(
  'normal pen tail (buttons 32)',
  classify(sample({ pointerType: 'pen', button: 5, buttons: 32, width: 1, height: 1 }), normal)
    .kind,
  'penTail',
);
check('normal palm', classify(sample({ width: 95, height: 88 }), normal).kind, 'palm');
check(
  'normal mouse untouched by profiles',
  classify(sample({ pointerType: 'mouse', width: 1, height: 1 }), normal).kind,
  'mouse',
);
const thr = palmThresholdPx(normal);
check('palm threshold derived between finger/palm', thr > 48 && thr < 85, true);

// ---- 2. 手指被驅動報成 pen（大接觸寬度），筆尖 pen 小寬度
const fingerAsPen = {
  finger: buildProfile(
    samples(8, (i) => ({ pointerType: 'pen', width: 32 + i * 2, height: 30 + i * 2 })),
  ),
  penTip: buildProfile(
    samples(8, { pointerType: 'pen', width: 1, height: 1, pressure: 0.6 }),
  ),
};
check(
  'finger reported as pen, large width',
  classify(sample({ pointerType: 'pen', width: 38, height: 36 }), fingerAsPen).kind,
  'finger',
);
check(
  'real pen tip still pen tip',
  classify(sample({ pointerType: 'pen', width: 1, height: 1, pressure: 0.8 }), fingerAsPen)
    .kind,
  'penTip',
);
// 沒校正時同樣本會被啟發式誤判筆尖（證明校正有必要）
check(
  'without calibration finger-as-pen misread as penTip',
  classify(sample({ pointerType: 'pen', width: 38, height: 36 }), {}).kind,
  'penTip',
);

// ---- 3. 筆尾只有 buttons 位元不同（button 也是 0、寬度相同）
const tailButtonsOnly = {
  penTip: buildProfile(samples(8, { pointerType: 'pen', width: 2, height: 2 })),
  penTail: buildProfile(samples(8, { pointerType: 'pen', buttons: 32, width: 2, height: 2 })),
};
check(
  'tail by buttons bit only',
  classify(sample({ pointerType: 'pen', buttons: 32, width: 2, height: 2 }), tailButtonsOnly)
    .kind,
  'penTail',
);
check(
  'tip by buttons bit only',
  classify(sample({ pointerType: 'pen', buttons: 1, width: 2, height: 2 }), tailButtonsOnly)
    .kind,
  'penTip',
);

// ---- 4. 驅動接觸寬度永遠 1：靠 pointerType/buttons 分，手指/手掌分不出來退啟發式
const widthOne = {
  finger: buildProfile(samples(8, { width: 1, height: 1 })),
  penTip: buildProfile(samples(8, { pointerType: 'pen', width: 1, height: 1 })),
  penTail: buildProfile(
    samples(8, { pointerType: 'pen', button: 5, buttons: 32, width: 1, height: 1 }),
  ),
};
check(
  'width=1 finger by pointerType',
  classify(sample({ width: 1, height: 1 }), widthOne).kind,
  'finger',
);
check(
  'width=1 tail by buttons',
  classify(sample({ pointerType: 'pen', button: 5, buttons: 32, width: 1, height: 1 }), widthOne)
    .kind,
  'penTail',
);

// ---- 5. 沒校正的啟發式照舊
check('heuristic finger', classify(sample({ width: 30, height: 30 }), {}).kind, 'finger');
check('heuristic palm', classify(sample({ width: 80, height: 80 }), {}).kind, 'palm');
check(
  'heuristic tail',
  classify(sample({ pointerType: 'pen', button: 5, buttons: 32, width: 1, height: 1 }), {})
    .kind,
  'penTail',
);
check('heuristic mouse', classify(sample({ pointerType: 'mouse' }), {}).kind, 'mouse');

console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);

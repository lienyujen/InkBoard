/**
 * 輸入分類：這一下到底是手指、筆尖、筆尾、手掌還是滑鼠？
 *
 * 不同觸控面板/筆的驅動回報方式差很多（手指被報成 pen、接觸寬度永遠是 1、
 * 筆尾只有 buttons 位元不同……），寫死的啟發式在某些硬體上就是不準。
 * 所以設定裡有「輸入校正」：使用者用手指/筆尖/筆尾/手掌各在測試區操作幾次，
 * 把當下回報的 pointerType、button/buttons、接觸寬高、筆壓存成 profile，
 * 之後分類優先比對 profile，沒有 profile 才退回啟發式。
 *
 * 本檔是純邏輯（不碰 DOM），scripts/test-classifier.mjs 直接測它。
 */

export type InputKind = 'finger' | 'penTip' | 'penTail' | 'palm' | 'mouse';
/** 可以校正的四種輸入（滑鼠不校正） */
export type CalibKind = 'finger' | 'penTip' | 'penTail' | 'palm';

export const INPUT_KIND_LABEL: Record<InputKind, string> = {
  finger: '手指',
  penTip: '筆尖',
  penTail: '筆尾',
  palm: '手掌',
  mouse: '滑鼠',
};

/** 一次指標事件的特徵（PointerEvent 的子集） */
export interface InputSample {
  pointerType: string;
  button: number;
  buttons: number;
  width: number;
  height: number;
  pressure: number;
  tiltX: number;
  tiltY: number;
}

export interface RangeStat {
  min: number;
  max: number;
  avg: number;
}

/** 校正學到的特徵範圍，會持久化（記得） */
export interface InputProfile {
  /** 採樣次數 */
  samples: number;
  /** 校正時出現過的 pointerType（例如手指被驅動報成 'pen' 就會記 'pen'） */
  pointerTypes: string[];
  /** 校正時出現過的 button 值 */
  buttonsSeen: number[];
  /** 校正時出現過的 buttons 值（接觸中，非 0） */
  buttonsMaskSeen: number[];
  /** 接觸寬度 width 範圍 */
  width: RangeStat;
  /** 接觸高度 height 範圍 */
  height: RangeStat;
  /** 接觸大小 = max(width, height) 範圍，手指 vs 手掌主要看這個 */
  contact: RangeStat;
  /** 筆壓範圍 */
  pressure: RangeStat;
  /** 校正時間（epoch ms） */
  updatedAt: number;
}

export type InputProfiles = Partial<Record<CalibKind, InputProfile>>;

export interface ClassifyResult {
  kind: InputKind;
  /** 給人看的判定理由（設定測試區即時顯示） */
  reason: string;
  source: 'profile' | 'heuristic';
  /** profile 比對分數（啟發式為 0） */
  score: number;
}

const rangeOf = (values: number[]): RangeStat => {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  return { min, max, avg };
};

/** 從校正採樣建立 profile */
export function buildProfile(samples: InputSample[], now = Date.now()): InputProfile {
  if (samples.length === 0) throw new Error('buildProfile: no samples');
  const uniq = (xs: number[]) => [...new Set(xs)].sort((a, b) => a - b);
  return {
    samples: samples.length,
    pointerTypes: [...new Set(samples.map((s) => s.pointerType))],
    buttonsSeen: uniq(samples.map((s) => s.button)),
    buttonsMaskSeen: uniq(samples.map((s) => s.buttons).filter((b) => b !== 0)),
    width: rangeOf(samples.map((s) => s.width || 0)),
    height: rangeOf(samples.map((s) => s.height || 0)),
    contact: rangeOf(samples.map((s) => Math.max(s.width || 0, s.height || 0))),
    pressure: rangeOf(samples.map((s) => s.pressure || 0)),
    updatedAt: now,
  };
}

/** profile 摘要文字（設定裡顯示已記住的校正） */
export function profileSummary(p: InputProfile): string {
  const contact =
    p.contact.max <= 1.5
      ? '接觸寬度無資訊（驅動固定回報 1）'
      : `接觸 ${Math.round(p.contact.min)}–${Math.round(p.contact.max)}px`;
  const mask = p.buttonsMaskSeen.length
    ? `、buttons ${p.buttonsMaskSeen.join('/')}`
    : '';
  return `${p.pointerTypes.join('/')}、${contact}${mask}（${p.samples} 個樣本）`;
}

/**
 * 手掌門檻：有手指+手掌校正時取兩者接觸大小中間值；
 * 只有手掌校正時取手掌最小接觸的 80%；都沒有用預設 45px。
 */
export function palmThresholdPx(profiles: InputProfiles): number {
  const finger = profiles.finger;
  const palm = profiles.palm;
  if (finger && palm && palm.contact.min > finger.contact.max) {
    const mid = (finger.contact.max + palm.contact.min) / 2;
    return Math.min(90, Math.max(20, mid));
  }
  if (palm && palm.contact.min > 1.5) {
    return Math.min(90, Math.max(25, palm.contact.min * 0.8));
  }
  return 45;
}

/** 沒有校正 profile 時的舊啟發式 */
export function classifyHeuristic(
  s: InputSample,
  palmPx = 45,
): ClassifyResult {
  const contact = Math.max(s.width || 0, s.height || 0);
  if (s.pointerType === 'touch') {
    if (contact > palmPx) {
      return {
        kind: 'palm',
        reason: `啟發式：touch 接觸 ${Math.round(contact)}px > 手掌門檻 ${Math.round(palmPx)}px`,
        source: 'heuristic',
        score: 0,
      };
    }
    return {
      kind: 'finger',
      reason: `啟發式：touch 接觸 ${Math.round(contact)}px`,
      source: 'heuristic',
      score: 0,
    };
  }
  if (s.pointerType === 'pen') {
    if (s.button === 5 || (s.buttons & 32) !== 0) {
      return {
        kind: 'penTail',
        reason: `啟發式：pen 橡皮擦端（button ${s.button}、buttons ${s.buttons}）`,
        source: 'heuristic',
        score: 0,
      };
    }
    return {
      kind: 'penTip',
      reason: `啟發式：pen 筆尖（buttons ${s.buttons}）`,
      source: 'heuristic',
      score: 0,
    };
  }
  return {
    kind: 'mouse',
    reason: `啟發式：pointerType ${s.pointerType || '未知'} 當滑鼠`,
    source: 'heuristic',
    score: 0,
  };
}

/**
 * 樣本與某個 profile 的吻合分數；pointerType 對不上直接淘汰（-Infinity）——
 * 校正就是要學「這台機器把手指報成什麼」，報法變了就該重新校正。
 * 接觸大小/筆壓若驅動固定回報常數（例如寬度永遠 1）就不計分，免得假吻合。
 */
function scoreProfile(s: InputSample, p: InputProfile): number {
  if (!p.pointerTypes.includes(s.pointerType)) return Number.NEGATIVE_INFINITY;
  let score = 40;

  // buttons：筆尾的關鍵特徵。校正時看過的 buttons 值再出現 = 強吻合；
  // profile 有特徵值（例如 32）但這次沒出現 = 強不吻合。
  if (s.buttons !== 0 && p.buttonsMaskSeen.includes(s.buttons)) score += 30;
  else if (p.buttonsMaskSeen.length > 0 && s.buttons !== 0) score -= 30;
  if (p.buttonsSeen.includes(s.button)) score += 5;

  // 接觸大小：在校正範圍（放寬 0.6–1.6 倍）內加分，越遠扣越多（對數距離）
  const contact = Math.max(s.width || 0, s.height || 0);
  if (p.contact.max > 1.5 && contact > 1.5) {
    if (contact >= p.contact.min * 0.6 && contact <= p.contact.max * 1.6) {
      score += 25;
    } else {
      const ratio =
        contact < p.contact.min ? p.contact.min / contact : contact / p.contact.max;
      score -= Math.min(45, 18 * Math.log2(ratio));
    }
  }

  // 筆壓：輔助特徵，權重小；校正範圍幾乎是常數（例如永遠 0.5）就不計
  if (p.pressure.max - p.pressure.min > 0.05) {
    if (s.pressure >= p.pressure.min - 0.15 && s.pressure <= p.pressure.max + 0.15) {
      score += 8;
    } else {
      score -= 8;
    }
  }
  return score;
}

const PROFILE_MIN_SCORE = 45;

/**
 * 分類入口：先比對校正 profile，分數夠高且明顯勝出才採用；
 * 否則退回啟發式（手掌門檻會吃校正結果）。
 */
export function classify(
  s: InputSample,
  profiles: InputProfiles,
): ClassifyResult {
  const palmPx = palmThresholdPx(profiles);
  let best: { kind: CalibKind; score: number; profile: InputProfile } | null = null;
  let second = Number.NEGATIVE_INFINITY;
  for (const kind of Object.keys(profiles) as CalibKind[]) {
    const profile = profiles[kind];
    if (!profile) continue;
    const score = scoreProfile(s, profile);
    if (!best || score > best.score) {
      second = best ? best.score : second;
      best = { kind, score, profile };
    } else if (score > second) {
      second = score;
    }
  }

  if (best && best.score >= PROFILE_MIN_SCORE && best.score - second >= 8) {
    const p = best.profile;
    const contact = Math.max(s.width || 0, s.height || 0);
    const contactText =
      p.contact.max > 1.5
        ? `接觸 ${Math.round(contact)}px（校正範圍 ${Math.round(p.contact.min)}–${Math.round(p.contact.max)}）`
        : `${s.pointerType}、buttons ${s.buttons}`;
    return {
      kind: best.kind,
      reason: `符合${INPUT_KIND_LABEL[best.kind]}校正：${contactText}`,
      source: 'profile',
      score: best.score,
    };
  }

  const fallback = classifyHeuristic(s, palmPx);
  if (best && best.score > Number.NEGATIVE_INFINITY && Object.keys(profiles).length > 0) {
    fallback.reason += `；校正比對未達門檻（最佳 ${INPUT_KIND_LABEL[best.kind]} ${Math.round(best.score)} 分）`;
  }
  return fallback;
}

import { useEffect, useRef, useState } from 'react';
import {
  buildProfile,
  classify,
  INPUT_KIND_LABEL,
  palmThresholdPx,
  profileSummary,
  type CalibKind,
  type InputKind,
  type InputProfile,
  type InputProfiles,
  type InputSample,
} from '../lib/classify';
import { toSample } from './InkCanvas';

interface Props {
  profiles: InputProfiles;
  onChange: (profiles: InputProfiles) => void;
}

const CALIB_KINDS: CalibKind[] = ['finger', 'penTip', 'penTail', 'palm'];

const PROMPT: Record<CalibKind, string> = {
  finger: '請用手指在測試區點按或滑動幾次',
  penTip: '請用筆尖在測試區寫幾筆',
  penTail: '請把筆翻過來，用筆尾在測試區寫幾筆',
  palm: '請把手掌壓在測試區，停留或抹幾下',
};

/** 軌跡顏色 = 目前分類，讓使用者一眼看出有沒有被誤判 */
const KIND_COLOR: Record<InputKind, string> = {
  finger: '#42a5f5',
  penTip: '#ff3b30',
  penTail: '#ff9500',
  palm: '#ab47bc',
  mouse: '#9e9e9e',
};

/** 校正採樣：收集到這麼多樣本就自動完成；或開始採樣後逾時完成 */
const LEARN_TARGET_SAMPLES = 16;
const LEARN_MIN_SAMPLES = 4;
const LEARN_TIMEOUT_MS = 6000;
const SAMPLE_THROTTLE_MS = 70;

interface Readout {
  sample: InputSample;
  kind: InputKind;
  reason: string;
}

/**
 * 設定裡的「輸入校正」：即時顯示硬體回報（pointerType/button/buttons/
 * 接觸寬高/筆壓/傾斜）與目前分類，並可逐項學習手指/筆尖/筆尾/手掌的
 * 特徵 profile，存起來記得（持久化在 App state）。
 */
export default function InputCalibration({ profiles, onChange }: Props) {
  const padRef = useRef<HTMLCanvasElement>(null);
  const [readout, setReadout] = useState<Readout | null>(null);
  const [learning, setLearning] = useState<CalibKind | null>(null);
  const [learnCount, setLearnCount] = useState(0);
  const samplesRef = useRef<InputSample[]>([]);
  const lastSampleAtRef = useRef(0);
  const learnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPosRef = useRef(new Map<number, { x: number; y: number }>());
  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;
  const learningRef = useRef<CalibKind | null>(null);
  learningRef.current = learning;

  useEffect(
    () => () => {
      if (learnTimerRef.current) clearTimeout(learnTimerRef.current);
    },
    [],
  );

  const finishLearning = (save: boolean) => {
    const kind = learningRef.current;
    if (learnTimerRef.current) clearTimeout(learnTimerRef.current);
    learnTimerRef.current = null;
    setLearning(null);
    setLearnCount(0);
    const samples = samplesRef.current;
    samplesRef.current = [];
    if (save && kind && samples.length >= LEARN_MIN_SAMPLES) {
      const profile: InputProfile = buildProfile(samples);
      onChange({ ...profilesRef.current, [kind]: profile });
    }
  };

  const startLearning = (kind: CalibKind) => {
    samplesRef.current = [];
    setLearnCount(0);
    setLearning(kind);
    clearPad();
  };

  const clearPad = () => {
    const canvas = padRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    lastPosRef.current.clear();
  };

  const collect = (sample: InputSample, isDown: boolean) => {
    if (!learningRef.current) return;
    const now = Date.now();
    if (!isDown && now - lastSampleAtRef.current < SAMPLE_THROTTLE_MS) return;
    if (sample.buttons === 0) return; // 只收接觸中的樣本
    lastSampleAtRef.current = now;
    samplesRef.current.push(sample);
    setLearnCount(samplesRef.current.length);
    if (samplesRef.current.length === 1) {
      learnTimerRef.current = setTimeout(() => finishLearning(true), LEARN_TIMEOUT_MS);
    }
    if (samplesRef.current.length >= LEARN_TARGET_SAMPLES) finishLearning(true);
  };

  const handlePointer = (e: React.PointerEvent<HTMLCanvasElement>, isDown: boolean) => {
    e.preventDefault();
    const canvas = padRef.current;
    if (!canvas) return;
    if (isDown) canvas.setPointerCapture(e.pointerId);
    const sample = toSample(e.nativeEvent);
    const result = classify(sample, profilesRef.current);
    setReadout({ sample, kind: result.kind, reason: result.reason });
    collect(sample, isDown);

    // 軌跡：顏色 = 目前分類
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(rect.width * dpr)) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const last = lastPosRef.current.get(e.pointerId);
    ctx.strokeStyle = KIND_COLOR[result.kind];
    ctx.fillStyle = KIND_COLOR[result.kind];
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    if (last && e.buttons > 0) {
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(x, y);
      ctx.stroke();
    } else if (e.buttons > 0) {
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (e.buttons > 0) lastPosRef.current.set(e.pointerId, { x, y });
    else lastPosRef.current.delete(e.pointerId);
  };

  const clearOne = (kind: CalibKind) => {
    const next = { ...profiles };
    delete next[kind];
    onChange(next);
  };

  const s = readout?.sample;

  return (
    <div className="calibration">
      <h4>輸入校正</h4>
      <p className="hint">
        手指感應不準、筆尾抓不到時，在這裡逐項校正：按「校正手指」後照指示在測試區操作，
        InkBoard 會記住這台機器回報的特徵，之後照校正結果分類。軌跡顏色是目前分類：
        <span style={{ color: KIND_COLOR.finger }}>手指</span>、
        <span style={{ color: KIND_COLOR.penTip }}>筆尖</span>、
        <span style={{ color: KIND_COLOR.penTail }}>筆尾</span>、
        <span style={{ color: KIND_COLOR.palm }}>手掌</span>、
        <span style={{ color: KIND_COLOR.mouse }}>滑鼠</span>。
      </p>

      <canvas
        ref={padRef}
        className="calib-pad"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => handlePointer(e, true)}
        onPointerMove={(e) => handlePointer(e, false)}
        onPointerUp={(e) => handlePointer(e, false)}
        onContextMenu={(e) => e.preventDefault()}
      />

      <div className="calib-readout">
        {s ? (
          <>
            <div>
              目前分類：
              <b style={{ color: KIND_COLOR[readout.kind] }}>
                {INPUT_KIND_LABEL[readout.kind]}
              </b>
              <span className="hint">（{readout.reason}）</span>
            </div>
            <div className="calib-raw">
              pointerType {s.pointerType}｜button {s.button}｜buttons {s.buttons}｜寬{' '}
              {Math.round(s.width)} 高 {Math.round(s.height)}｜筆壓 {s.pressure.toFixed(2)}｜
              傾斜 {Math.round(s.tiltX)}/{Math.round(s.tiltY)}
            </div>
          </>
        ) : (
          <div className="hint">在測試區用手指、筆尖、筆尾、手掌各試一下，這裡會即時顯示回報值與分類。</div>
        )}
      </div>

      {learning && (
        <div className="calib-learning">
          <div>
            校正{INPUT_KIND_LABEL[learning]}中：{PROMPT[learning]}（已收集 {learnCount}/
            {LEARN_TARGET_SAMPLES}）
          </div>
          <div className="calib-actions">
            <button
              className="tool-btn"
              disabled={learnCount < LEARN_MIN_SAMPLES}
              onClick={() => finishLearning(true)}
            >
              完成校正
            </button>
            <button className="tool-btn" onClick={() => finishLearning(false)}>
              取消
            </button>
          </div>
        </div>
      )}

      <div className="calib-list">
        {CALIB_KINDS.map((kind) => {
          const profile = profiles[kind];
          return (
            <div key={kind} className="calib-row">
              <div className="calib-row-main">
                <b style={{ color: KIND_COLOR[kind] }}>{INPUT_KIND_LABEL[kind]}</b>
                <span className="hint">
                  {profile ? `已記住：${profileSummary(profile)}` : '未校正（用預設判斷）'}
                </span>
              </div>
              <div className="calib-actions">
                <button className="tool-btn" onClick={() => startLearning(kind)}>
                  校正{INPUT_KIND_LABEL[kind]}
                </button>
                {profile && (
                  <button className="tool-btn" onClick={() => clearOne(kind)}>
                    清除
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <p className="hint">
        目前手掌門檻：接觸大於 {Math.round(palmThresholdPx(profiles))}px 算手掌
        {profiles.finger && profiles.palm ? '（依手指/手掌校正推算）' : '（預設值，校正手指與手掌後會自動調整）'}。
      </p>
      {Object.keys(profiles).length > 0 && (
        <button className="tool-btn" onClick={() => onChange({})}>
          清除全部校正
        </button>
      )}
      <button className="tool-btn" onClick={clearPad}>
        清除測試區軌跡
      </button>
    </div>
  );
}

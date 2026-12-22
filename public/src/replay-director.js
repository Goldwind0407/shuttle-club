// 轉播式重播的導播邏輯：播放速度曲線與鏡頭選擇。純函式，可在 Node 測試。

const smoothstep = (x, a, b) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const isKey = (e, events) => e === events[events.length - 1] || e.kind === 'smash' || e.kind === 'kill';

/**
 * 連續變速：平常 0.85×，接近擊球時平滑降到 0.4×；
 * 關鍵擊球（殺球、撲球、最後一拍）降到 0.15×，落地瞬間降到 0.12×（鷹眼式）。
 * 函數處處連續，不會出現速度硬切。
 */
export function playbackRate(cursor, events, landT = null, base = 0.85) {
  let rate = base;
  const dip = (d, inner, outer, target) => {
    const s = 1 - smoothstep(Math.abs(d), inner, outer);
    rate = Math.min(rate, base + (target - base) * s);
  };
  for (const e of events) {
    const key = isKey(e, events);
    dip(cursor - e.t, 0.06, key ? 0.6 : 0.4, key ? 0.15 : 0.4);
  }
  if (landT != null) dip(cursor - landT, 0.05, 0.55, 0.12);
  return rate;
}

/** 自動導播：一般對打用主轉播機位；關鍵擊球前後切擊球特寫；落地前切落點鏡頭。 */
export function directorShot(cursor, events, landT = null) {
  if (landT != null && cursor >= landT - 0.3) return 'landing';
  for (const e of events) {
    const d = cursor - e.t;
    if (isKey(e, events) && d > -0.45 && d < 0.35) return 'close';
  }
  return 'broadcast';
}

/**
 * 精彩球（自動回放用）：擦網球、12 拍以上的長回合、或殺球／撲球直接得分（不含發球後第一拍就結束的短球）。
 * 原本 6 拍以上就播，幾乎每分都被打斷。
 */
export function isHighlight({ hits = 0, lastKind = '', fault = false, cord = false }) {
  return cord || hits >= 12 || (!fault && hits >= 3 && (lastKind === 'smash' || lastKind === 'kill'));
}

/** 自動回放從倒數第三拍前 0.6 秒開始，短回合則從頭播放。 */
export function highlightStart(events, firstT) {
  if (events.length <= 3) return firstT;
  return Math.max(firstT, events[events.length - 3].t - 0.6);
}

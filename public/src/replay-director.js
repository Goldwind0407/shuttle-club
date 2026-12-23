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

/**
 * 自動回放用的簡短變速：原速播放，只在最後一拍與殺球放慢到 0.35×、落地放慢到 0.3×，整段約 4–7 秒。
 * 想慢慢看可按「上一分慢動作回放」，用的是上面完整的慢動作。
 */
export function quickRate(cursor, events, landT = null) {
  let rate = 1;
  const dip = (d, inner, outer, target) => {
    rate = Math.min(rate, target + (1 - target) * smoothstep(Math.abs(d), inner, outer));
  };
  for (const e of events) if (isKey(e, events)) dip(cursor - e.t, 0.05, 0.36, 0.35);
  if (landT != null) dip(cursor - landT, 0.04, 0.32, 0.3);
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
 * 精彩球（自動回放用），since＝距離上次自動回放過了幾分（還沒播過＝Infinity）。
 * 難得一見（擦網得分、飛撲救球後得分、30 拍以上）：隔 2 分以上就播。
 * 一般精彩（20 拍以上、8 拍以上由殺球或撲球得分）：隔 4 分以上才播，免得一直被打斷。
 * 原本 12 拍以上就算，但雙打平均就有 11–13 拍，約三分之二的分數都會播。
 */
export function isHighlight({ hits = 0, lastKind = '', fault = false, cord = false, save = false, since = Infinity }) {
  const rare = hits >= 30 || (!fault && (cord || save)),
    good = hits >= 20 || (!fault && hits >= 8 && (lastKind === 'smash' || lastKind === 'kill'));
  return (rare && since >= 2) || (good && since >= 4);
}

/** 自動回放從倒數第二拍前 0.4 秒開始，短回合則從頭播放。 */
export function highlightStart(events, firstT) {
  if (events.length <= 2) return firstT;
  return Math.max(firstT, events[events.length - 2].t - 0.4);
}

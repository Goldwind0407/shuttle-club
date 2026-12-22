// 計分與判界：純函式，可在 Node 測試。

export const COURT = {
  halfWidth: 3.05,
  singlesHalfWidth: 2.59,
  halfLength: 6.7,
  shortService: 1.98,
  doublesLongService: 5.94,
};

/**
 * 判斷落點界內／界外。壓線算界內（線寬包含在場地內）。
 * margin：距最近相關界線的距離（公尺），正值為界內、負值為出界。
 * receiverSign：接球方半場的 z 符號（+1 表示 z > 0 的半場）。
 */
export function lineCall({ x, z }, { single = false, serve = false, serverX = 0, receiverSign = 1 } = {}) {
  const hw = single ? COURT.singlesHalfWidth : COURT.halfWidth,
    depth = z * receiverSign;
  if (depth <= 0) return { in: false, margin: depth, reason: 'side' };
  const checks = [
    [hw - Math.abs(x), 'sideline'],
    [COURT.halfLength - depth, 'baseline'],
  ];
  if (serve) {
    checks.push([depth - COURT.shortService, 'short']);
    if (!single) checks.push([COURT.doublesLongService - depth, 'long']);
    if (serverX !== 0) checks.push([-Math.sign(serverX) * x, 'centre']);
  }
  const [margin, reason] = checks.reduce((a, b) => (b[0] < a[0] ? b : a));
  return { in: margin >= 0, margin, reason };
}

/**
 * 局數勝方：
 * 21 分制（20 平後領先 2 分，29 平先得第 30 分者勝）；
 * 15 分制（BWF 3×15 新制：14 平後領先 2 分，20 平先得第 21 分者勝）；
 * 5 分快速練習（先到 5 分）。
 */
export function gameWinner(score, target = 21) {
  const cap = target === 21 ? 30 : target === 15 ? 21 : target;
  for (const s of [0, 1]) {
    const a = score[s],
      b = score[1 - s];
    if (a >= cap || (a >= target && (target === 5 || a - b >= 2))) return s;
  }
  return null;
}

export function scoringText(target) {
  if (target === 21) return '21 分制（BWF 3×21）：20 平須領先 2 分，30 分封頂。';
  if (target === 15) return '15 分制（BWF 3×15 新制）：14 平須領先 2 分，21 分封頂。';
  return '先得 ' + target + ' 分獲勝（快速練習）。';
}

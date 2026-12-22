// 能力成長：只記錄與比較玩家自己的表現，不會改變球員能力（遊戲物理與擊球判定對每個人都一樣）。
// 每場比賽結束時量出六項能力（0–100），存在瀏覽器；近況＝最近 5 場的平均，變化＝與再前 5 場比較。
import { storage } from './core.js';

export const ABILITIES = [
  {
    key: 'timing',
    name: '出拍時機',
    how: '準時出拍的比例（早或晚算一半）。',
    practice: { label: '高遠與挑高課程', lesson: /挑高|高遠/, speed: true },
  },
  {
    key: 'reach',
    name: '到位率',
    how: '飛向你的球之中，你及時進入可擊範圍的比例（對手失誤出界的球不算）。',
    practice: { label: '六點步法', drill: true },
  },
  {
    key: 'reaction',
    name: '反應',
    how: '對手出手到你開始移動的時間：0.15 秒＝100 分、0.65 秒＝0 分。球直接朝你飛來、不用移動的不算。',
    practice: { label: '六點步法', drill: true },
  },
  {
    key: 'receive',
    name: '接球跑位',
    how: '球飛向你時，你在截擊位置附近或正朝它移動的時間比例。',
    practice: { label: '接球跑位課程', lesson: /追|接|回位/ },
  },
  {
    key: 'support',
    name: '補位',
    how: '搭檔接球時，你在補位區或正朝它移動的時間比例（只有雙打）。',
    practice: { label: '補位課程', lesson: /補|防守|搭檔|回位/ },
  },
  {
    key: 'choice',
    name: '球種選擇',
    how: '依擊球點高度選擇合適球種的比例（例如低於 2 m 不殺球）。',
    practice: { label: '網前撲殺課程', lesson: /撲|殺|網前/ },
  },
];
const KEY = 'growth12';
const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const pct = (n, d) => Math.round((100 * n) / d);

/** 由一場比賽的統計與出拍時機分布算出各項能力；資料太少的項目為 null（不列入）。 */
export function measure(stats, tally) {
  const swings = tally.ok + tally.early + tally.late + tally.miss,
    reaction = avg(stats.reaction);
  return {
    timing: swings >= 3 ? pct(tally.ok + 0.5 * (tally.early + tally.late), swings) : null,
    reach: stats.incoming >= 3 ? pct(stats.reached, stats.incoming) : null,
    reaction:
      stats.reaction.length >= 3 ? Math.round(Math.max(0, Math.min(100, (100 * (0.65 - reaction)) / 0.5))) : null,
    reactionSec: reaction,
    receive: stats.receive.length >= 2 ? Math.round(avg(stats.receive)) : null,
    support: stats.support.length >= 2 ? Math.round(avg(stats.support)) : null,
    choice: stats.choice.length >= 2 ? Math.round(avg(stats.choice)) : null,
  };
}

export const history = () =>
  storage.read(KEY, []).filter(h => h && typeof h === 'object' && h.a && typeof h.a === 'object');
export function record(entry) {
  const h = history();
  h.push(entry);
  storage.write(KEY, h.slice(-60));
  return h;
}

/** 每項能力的近況（最近 5 場平均）、與再前 5 場的差、最近 10 場的走勢。 */
export function summary(h = history()) {
  return ABILITIES.map(A => {
    const vals = h.map(e => e.a[A.key]).filter(x => Number.isFinite(x)),
      now = avg(vals.slice(-5)),
      before = avg(vals.slice(-10, -5));
    return {
      ...A,
      now: now == null ? null : Math.round(now),
      change: now != null && before != null ? Math.round(now - before) : null,
      trend: vals.slice(-10),
      n: vals.length,
    };
  });
}
/** 指定欄位（本場 value 或近況 now）分數最低、且有資料的能力。 */
export function weakest(list, field) {
  return list.filter(x => x[field] != null).sort((a, b) => a[field] - b[field])[0] || null;
}

/** 最近 10 場的走勢小圖（SVG）。 */
export function sparkline(values, w = 64, h = 18) {
  if (values.length < 2) return '';
  const pts = values
    .map(
      (v, i) => `${((i / (values.length - 1)) * (w - 2) + 1).toFixed(1)},${(h - 1 - (v / 100) * (h - 2)).toFixed(1)}`,
    )
    .join(' ');
  return `<svg class="g-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="#a6bbb0" stroke-width="1.5"/></svg>`;
}

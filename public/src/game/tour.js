// 闖關賽的資料與規則：關卡、星星條件、獎品。純函式，不碰畫面，Node 可以直接測試。

/** 三顆星各佔一個位元：1＝贏球、2＝失分在限制內、4＝完成挑戰。 */
export const STAR = { win: 1, lost: 2, goal: 4 };

// level：0＝輕鬆、1＝標準、2＝困難，可以是中間值。lost：失幾分以內拿第二顆星。
// goal：rally＝最長回合、smash＝你用殺球或撲球得分、drop＝你用吊球或放網得分、save＝飛撲救球成功。
export const STAGES = [
  {
    name: '社區友誼賽',
    single: false,
    points: 5,
    level: 0,
    style: 'balanced',
    lost: 3,
    goal: { kind: 'rally', n: 8 },
    rival: '阿球',
    look: { gender: 'male', skin: '#e2ae88', style: 'sweep', hair: '#663d2d' },
    story: '巷口球館的例行對打。先把球打過網、跟搭檔分好前後場。',
  },
  {
    name: '校際盃',
    single: true,
    points: 5,
    level: 0,
    style: 'net',
    lost: 3,
    goal: { kind: 'drop', n: 1 },
    rival: '小網',
    look: { gender: 'female', skin: '#e6b99b', style: 'bob', hair: '#794539' },
    story: '第一次單打。小網喜歡放網，把球挑深到底線就能逼退。',
  },
  {
    name: '區運會',
    single: false,
    points: 7,
    level: 0.5,
    style: 'attacker',
    lost: 5,
    goal: { kind: 'smash', n: 2 },
    rival: '大力',
    look: { gender: 'male', skin: '#88583d', style: 'curls', hair: '#29201e' },
    story: '大力一有高球就殺。球挑到兩個底角，別給半場高球。',
  },
  {
    name: '縣市對抗賽',
    single: true,
    points: 7,
    level: 0.5,
    style: 'defender',
    lost: 5,
    goal: { kind: 'rally', n: 12 },
    rival: '石牆',
    look: { gender: 'male', skin: '#ce946d', style: 'crop', hair: '#282127' },
    story: '石牆什麼球都救得回來。要有耐心，用吊球和殺球拉開空檔。',
  },
  {
    name: '全國賽',
    single: false,
    points: 11,
    level: 1,
    style: 'mover',
    lost: 8,
    goal: { kind: 'save', n: 1 },
    rival: '旋風',
    look: { gender: 'female', skin: '#b87c58', style: 'pony', hair: '#3b2927' },
    story: '旋風專打空檔。每拍打完就回中心，搆不到的球用飛撲救。',
  },
  {
    name: '國際邀請賽',
    single: true,
    points: 11,
    level: 1,
    style: 'attacker',
    lost: 8,
    goal: { kind: 'smash', n: 3 },
    rival: '雷霆',
    look: { gender: 'male', skin: '#965f47', style: 'sweep', hair: '#1c1a20' },
    story: '雷霆的殺球又快又重。搶在前面先攻，不要讓球慢慢掉下來。',
  },
  {
    name: '公開賽四強',
    single: false,
    points: 11,
    level: 1.4,
    style: 'net',
    lost: 8,
    goal: { kind: 'rally', n: 25 },
    rival: '白鷺',
    look: { gender: 'female', skin: '#e6b99b', style: 'bun', hair: '#e8e2d6' },
    story: '白鷺的網前又貼又快。放網要更貼網，或直接打過頭頂。',
  },
  {
    name: '飛羽決賽',
    single: true,
    points: 15,
    level: 1.7,
    style: 'mover',
    lost: 11,
    goal: { kind: 'smash', n: 5 },
    rival: '赤隼',
    look: { gender: 'male', skin: '#ce946d', style: 'curls', hair: '#8c2b20' },
    kit: { tone: '#8f1626', deep: '#22060b', light: '#ffd08a' },
    story: '最後一戰。赤隼跑得快、落點刁，保持節奏，抓到機會就下壓。',
  },
];

// 球衣：tone＝主色、deep＝暗部、light＝袖子與羽毛。stage＝打贏第幾關送（0＝一開始就有）。
export const KITS = {
  blue: { name: '飛羽藍', stage: 0 },
  night: { name: '夜空', stage: 2, tone: '#26489c', deep: '#0b1640', light: '#9fd6ff' },
  violet: { name: '紫電', stage: 4, tone: '#8a4df0', deep: '#3d1788', light: '#ecdcff' },
  ice: { name: '冰川', stage: 6, tone: '#57aee0', deep: '#1c669f', light: '#ffffff' },
  gold: { name: '冠軍金', stage: 8, tone: '#2c2c33', deep: '#0f0f13', light: '#f3c64e' },
};
export const RACKETS = {
  team: { name: '同球衣色', stage: 0 },
  sunrise: { name: '日出橘', stage: 1, tone: '#ff8a2a' },
  lime: { name: '青檸綠', stage: 3, tone: '#a8ea2f' },
  sakura: { name: '櫻花粉', stage: 5, tone: '#ff86b4' },
  brass: { name: '黃銅金', stage: 7, tone: '#e3b23a' },
};

const GOALS = {
  rally: n => `打出 ${n} 拍以上的來回`,
  smash: n => `殺球或撲球得 ${n} 分`,
  drop: n => `吊球或放網得 ${n} 分`,
  save: n => `飛撲救起 ${n} 球`,
};
/** 三顆星的條件文字，順序同 STAR。 */
export const starText = s => ['贏得比賽', `失分在 ${s.lost} 分以內`, GOALS[s.goal.kind](s.goal.n)];

/** 目前做到多少（挑戰那顆星）。stats 是 match.stats。 */
export function goalCount({ goal }, stats) {
  const won = stats.won || {};
  if (goal.kind === 'rally') return stats.longest || 0;
  if (goal.kind === 'smash') return (won.smash || 0) + (won.kill || 0);
  if (goal.kind === 'drop') return won.drop || 0;
  return stats.saves || 0;
}
/** 這場拿到的星（位元）。輸了就沒有星。 */
export function earn(stage, score, stats) {
  if (score[0] <= score[1]) return 0;
  return (
    STAR.win + (score[1] <= stage.lost ? STAR.lost : 0) + (goalCount(stage, stats) >= stage.goal.n ? STAR.goal : 0)
  );
}

const bits = mask => [1, 2, 4].filter(b => mask & b).length;
/** 存檔可能缺損或來自較少關卡的舊版，一律整理成 8 個 0–7 的整數。 */
export const tidy = saved => STAGES.map((_, i) => (Number.isInteger(saved?.[i]) ? saved[i] & 7 : 0));
export const totalStars = progress => progress.reduce((a, m) => a + bits(m), 0);
export const cleared = progress => progress.filter(m => m & STAR.win).length;
/** 第 i 關（從 0 起算）能不能打：前一關要先贏。 */
export const isOpen = (progress, i) => i === 0 || !!(progress[i - 1] & STAR.win);
/** 下一個該打的關卡；全破了就是最後一關。 */
export function nextStage(progress) {
  const i = progress.findIndex(m => !(m & STAR.win));
  return i < 0 ? STAGES.length - 1 : i;
}

/** 打贏第 i 關（從 0 起算）的獎品。 */
export function rewardOf(i) {
  for (const [type, list] of [
    ['kit', KITS],
    ['racket', RACKETS],
  ])
    for (const [key, item] of Object.entries(list))
      if (item.stage === i + 1)
        return { type, key, name: item.name, label: (type === 'kit' ? '球衣' : '球拍') + '「' + item.name + '」' };
  return null;
}
export const owned = (progress, item) => !item.stage || !!(progress[item.stage - 1] & STAR.win);

/** 記錄結果：星星累積（不同場拿到的都算），第一次打贏才送獎品。 */
export function settle(progress, i, mask) {
  const before = progress[i],
    next = progress.slice();
  next[i] = before | mask;
  return {
    progress: next,
    fresh: next[i] & ~before,
    reward: mask & STAR.win && !(before & STAR.win) ? rewardOf(i) : null,
  };
}

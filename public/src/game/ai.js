// 電腦球員的判斷：強度與打法參數、反應時間、選球、跳殺、落點。
// 純計算，不碰畫面和 3D 物件，Node 單元測試可以直接載入（tests/ai.test.mjs）。rng 可換成固定亂數。

// 對手強度：只影響對手（紅隊），搭檔維持「困難」等級以免拖累玩家。
// read＝每球額外反應時間的平均（秒，指數分佈，殺球與吊球較難讀）；misread＝判斷錯方向、先往反方向起動的機率。
// single＝單打時改用的數值：單打沒有搭檔幫忙補位，同樣的對手對新手難得多，所以輕鬆和標準另外放寬，困難不變。
// strain＝伸展、低點、跑動中擊球時失誤放大多少（1＝標準，見 physics.js 的 shotQuality）。
export const AI_LEVELS = {
  easy: {
    speed: 2.9,
    delay: 0.2,
    read: 0.12,
    misread: 0.14,
    kill: 0.5,
    smash: 0.35,
    drop: 0.5,
    open: 0.55,
    width: [1.4, 0.6],
    assist: -0.9,
    strain: 1.35,
    single: { speed: 2.6, delay: 0.26, read: 0.18, misread: 0.2, smash: 0.2, drop: 0.35, open: 0.4, width: [0.9, 0.6] },
  },
  normal: {
    speed: 3.2,
    delay: 0.13,
    read: 0.08,
    misread: 0.08,
    kill: 0.7,
    smash: 0.55,
    drop: 0.6,
    open: 0.7,
    width: [1.65, 0.75],
    assist: -0.3,
    strain: 1,
    single: {
      speed: 3.05,
      delay: 0.16,
      read: 0.1,
      misread: 0.1,
      smash: 0.42,
      drop: 0.5,
      open: 0.58,
      width: [1.35, 0.7],
    },
  },
  hard: {
    speed: 3.4,
    delay: 0.08,
    read: 0.05,
    misread: 0.04,
    kill: 0.85,
    smash: 0.7,
    drop: 0.65,
    open: 0.8,
    width: [1.85, 0.85],
    assist: 0.1,
    strain: 0.7,
  },
};
// 同一個設定對玩家的容錯：輕鬆時狼狽的球比較救得回來，困難時要更早到位。站穩擊球不受影響。
export const PLAYER_STRAIN = { easy: 0.7, normal: 1, hard: 1.2 };
// 對手打法：與強度分開，只影響對手（紅隊）。數值是在強度上的調整：機率為倍率、速度與延遲為加減、
// open＝打向空檔的機率、width＝落點加寬、deep＝高遠球加深、netTight＝網前球貼網、dropY＝可放網／吊球的最低擊球點、
// lift＝其他情況改打吊球的機率、dropAt＝對手平均站多後面（離網公尺）就吊網前、smashY＝可殺球的最低擊球點、recover＝回位往網前（正）或往後（負）幾公尺。
const STYLE_BASE = {
  speed: 0,
  delay: 0,
  kill: 1,
  smash: 1,
  drop: 1,
  open: null,
  width: 0,
  assist: 0,
  deep: 0,
  netTight: false,
  dropY: 1.2,
  lift: 0.3,
  smashY: 2.0,
  recover: 0,
  dropAt: 4.2,
};
export const AI_STYLES = {
  balanced: {
    ...STYLE_BASE,
    key: 'balanced',
    name: '均衡型',
    desc: '攻守平均，看球的高度決定進攻或過渡。',
    counter: '先把基本功做好：回中心、身前擊球。',
  },
  attacker: {
    ...STYLE_BASE,
    key: 'attacker',
    name: '愛殺球型',
    desc: '一有高球就殺，網前高球也直接撲。',
    counter: '少給高球：挑球要挑到底線兩角，平抽或放網讓他沒機會下壓；回位時重心放低、拍子舉在身前守殺。',
    kill: 1.2,
    smash: 1.5,
    smashY: 1.85,
    drop: 0.55,
    lift: 0.15,
    recover: 0.5,
  },
  net: {
    ...STYLE_BASE,
    key: 'net',
    name: '網前型',
    desc: '愛放網、搓球和撲網，站位靠前。',
    counter: '把他推離網前：挑深到底線，或打平高球過頂；自己放網時要更貼網。',
    kill: 1.25,
    smash: 0.7,
    drop: 1.5,
    dropY: 0.9,
    lift: 0.55,
    netTight: true,
    recover: 0.8,
    dropAt: 3.6,
  },
  defender: {
    ...STYLE_BASE,
    key: 'defender',
    name: '防守型',
    desc: '很少進攻，把球都挑到底線，跑得快、失誤少。',
    counter: '要有耐心：用吊球和殺球的組合拉開空檔，找到機會再下壓，別急著打邊線。',
    speed: 0.3,
    delay: -0.03,
    kill: 0.5,
    smash: 0.35,
    drop: 0.45,
    lift: 0.1,
    assist: 0.25,
    deep: 0.3,
    recover: -0.5,
  },
  mover: {
    ...STYLE_BASE,
    key: 'mover',
    name: '調動型',
    desc: '專打你的空檔，前後左右四方調動。',
    counter: '每拍打完立刻回中心，不要停在原地看球；自己出球時打深，減少他調動的角度。',
    open: 0.95,
    width: 0.3,
    drop: 1.3,
    lift: 0.45,
    dropAt: 3.3,
  },
};
const unit = x => Math.max(0, Math.min(0.97, x));
/** 兩級強度之間的中間值（闖關賽用）：0＝輕鬆、1＝標準、2＝困難，例如 0.5 介於輕鬆和標準之間。 */
export function blendLevel(t, single = false) {
  const names = ['easy', 'normal', 'hard'],
    i = Math.min(1, Math.max(0, Math.floor(t))),
    k = Math.min(1, Math.max(0, t - i)),
    solo = L => (single && L.single ? { ...L, ...L.single } : L),
    a = solo(AI_LEVELS[names[i]]),
    b = solo(AI_LEVELS[names[i + 1]]),
    mix = (x, y) => (Array.isArray(x) ? x.map((v, j) => mix(v, y[j])) : x + (y - x) * k),
    out = {};
  for (const key of Object.keys(a)) if (key !== 'single') out[key] = mix(a[key], b[key]);
  const strain = mix(PLAYER_STRAIN[names[i]], PLAYER_STRAIN[names[i + 1]]);
  return { ...out, playerStrain: strain };
}
/** 強度＋打法（＋單打的放寬）＝實際參數。 */
export function tuneLevel(level = AI_LEVELS.normal, S = AI_STYLES.balanced, single = false) {
  const L = single && level.single ? { ...level, ...level.single } : level;
  return {
    ...L,
    speed: L.speed + S.speed,
    delay: Math.max(0.04, L.delay + S.delay),
    kill: unit(L.kill * S.kill),
    smash: unit(L.smash * S.smash),
    drop: unit(L.drop * S.drop),
    open: S.open ?? L.open,
    width: [L.width[0] + S.width, L.width[1]],
    assist: L.assist + S.assist,
    style: S,
  };
}

/**
 * 反應：每一球的反應時間不同（指數分佈，殺球、吊球較難讀），偶爾判斷錯方向，先往反方向起動 0.18–0.3 秒。
 * landing 是球的落點，side 是接球方（1＝我方半場、-1＝對方半場）。回傳延遲秒數，和猜錯時先跑去的位置。
 */
export function reaction(L, { kind, serve, landing, side }, rng = Math.random) {
  const hard = kind === 'smash' || kind === 'kill' ? 1.3 : kind === 'drop' ? 1.5 : 1;
  const delay = L.delay + (serve ? 0 : -Math.log(1 - rng()) * L.read * hard);
  if (serve || rng() >= L.misread * (kind === 'drop' || kind === 'smash' ? 1.5 : 1)) return { delay, misread: null };
  // 猜錯：以為是深球卻是短球（或相反），左右也猜反。
  const deep = Math.abs(landing.z) > 3.4;
  return {
    delay,
    misread: {
      left: delay + 0.18 + rng() * 0.12,
      x: Math.max(-2.4, Math.min(2.4, -landing.x * 0.7)),
      z: side * (deep ? 2.0 : 4.7),
    },
  };
}

/**
 * 選球：網前能撲就撲、高點優先下壓、對手退後就吊網前、對手壓前就打深。
 * y＝擊球點高度，depth＝對手平均離網距離，canKill／canSmash＝這一刻打不打得到，allowSmash＝還沒決定過不殺。
 */
export function chooseShot(L, { y, depth, canKill, canSmash, allowSmash = true }, rng = Math.random) {
  const S = L.style || AI_STYLES.balanced,
    r = rng();
  if (canKill && r < L.kill) return 'kill';
  if (allowSmash && canSmash && y > S.smashY && r < L.smash) return 'smash';
  if (y > S.dropY && depth > S.dropAt && r < L.drop) return 'drop';
  if (depth < 3) return 'clear';
  return y > S.dropY && r < S.lift ? 'drop' : 'clear';
}

/** 起跳前決定這球要不要跳殺（point＝預計擊球點）。 */
export function wantsJumpSmash(L, point, rng = Math.random) {
  const S = L.style || AI_STYLES.balanced;
  return Math.abs(point.z) > 1.65 && point.y > S.smashY && rng() < L.smash;
}

/**
 * 落點：深度依球種，左右多半打向較空的一側（機率 L.open）。玩家沒有自選落點時也用這裡的結果。
 * sign＝落在哪個半場（1＝我方、-1＝對方），from＝擊球點，serveX＝發球落點的 x，space(x, z)＝對方離那一點最近的距離。
 */
export function shotTarget(L, { kind, short, serve, single, sign, from, serveX, space }, rng = Math.random) {
  const S = L.style;
  let depth;
  if (serve) depth = kind === 'lowServe' ? 2.24 : single ? 6.18 : 5.58;
  else if (kind === 'smash') depth = 3.6 + rng() * 1.65;
  else if (kind === 'kill') depth = 2.6 + rng() * 1.2;
  else if (short) depth = S?.netTight ? 0.95 + rng() * 0.4 : 1.1 + rng() * 0.65;
  else depth = Math.min(6.3, 5.45 + rng() * 0.76 + (S?.deep || 0));
  const width = Math.min(single ? 2.3 : 2.75, L.width[0] + rng() * (single ? L.width[1] * 0.7 : L.width[1]));
  if (kind === 'save') {
    const near = Math.abs(from.z) < 2.2 && from.y < 1.2,
      z = sign * (near ? 1.3 + rng() * 0.6 : 3.8 + rng() * 1.4);
    return { x: (rng() * 2 - 1) * 1.2, z };
  }
  if (serve) return { x: serveX, z: sign * depth };
  // 根據對手此刻的位置選擇較空的一側，讓調動對手有實際效果。
  const open = space(-width, sign * depth) > space(width, sign * depth) ? -1 : 1;
  return { x: width * (rng() < L.open ? open : -open), z: sign * depth };
}

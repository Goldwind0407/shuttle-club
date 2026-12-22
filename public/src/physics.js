// 羽球飛行物理：純數值、無 three.js 相依，可在 Node 測試。
// 座標：x 為橫向、y 為高度、z 為縱向（球網在 z = 0）。單位：公尺、秒。

export const G = 9.81;
// 二次阻力 a = g - |v|v / L。L = 4.6 m 對應終端速度 √(gL) ≈ 6.7 m/s（羽球實測約 6.5–6.9 m/s）。
export const DRAG_LENGTH = 4.6;
export const STEP = 1 / 240;
export const NET = { centre: 1.524, sag: 0.026, halfSpan: 3.05, post: 3.08, radius: 0.035 };
// 網中央 1.524 m、網柱處 1.55 m，以二次曲線近似網帶下垂。
export const netTop = x => NET.centre + NET.sag * (x / NET.halfSpan) ** 2;
export const terminalVelocity = () => Math.sqrt(G * DRAG_LENGTH);

const STEEP = { clear: 1.85, highServe: 2.28, lowServe: 0.94, drop: 1.12, kill: 0.38, smash: 0.53 };
// 反求出拍時，球心至少高於網帶中央（1.524 m）多少公尺。殺球、撲球、吊球與放網留一點餘裕，
// 一般的出手偏差不會動不動就掛網；擊球點太低、伸展、跑動時偏差變大，仍然會掛網。
export const NET_CLEAR = { smash: 0.19, kill: 0.11, drop: 0.15, save: 0.12 };
// 出球速度上限（m/s）。殺球 125 m/s ≈ 450 km/h，接近職業選手高點殺球。
export const SPEED_CAP = { save: 45, smash: 125, kill: 62, clear: 85, drop: 38, highServe: 52, lowServe: 20 };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// 飛行狀態：沿出球方向的水平速度 H、垂直速度 V、水平距離 X、高度 Y。整段飛行只用這一塊記憶體，
// 迴圈裡不建立任何東西，手機才不會因為回收記憶體而卡頓（一般物件的小數欄位和 Math.hypot 也會產生垃圾）。
const S = new Float64Array(4),
  H = 0,
  V = 1,
  X = 2,
  Y = 3;
function launchState(y, u, w) {
  S[H] = u;
  S[V] = w;
  S[X] = 0;
  S[Y] = y;
}
// 中點法：速度與位置都用步中的速度推進（二階精度；450 km/h 的殺球落點誤差約 1 cm）。
function advance(dt) {
  const r = Math.sqrt(S[H] * S[H] + S[V] * S[V]) / DRAG_LENGTH,
    mh = S[H] - r * S[H] * dt * 0.5,
    mv = S[V] - (G + r * S[V]) * dt * 0.5,
    mr = Math.sqrt(mh * mh + mv * mv) / DRAG_LENGTH;
  S[H] -= mr * mh * dt;
  S[V] -= (G + mr * mv) * dt;
  S[X] += mh * dt;
  S[Y] += mv * dt;
}
/** 從高度 y0 飛 seconds 秒，結果留在 S；回傳通過 range（球網距離）時的高度。不處理碰網與落地，供反求出拍速度用。 */
function fly(y0, u, w, seconds, range) {
  launchState(y0, u, w);
  let over = Infinity;
  for (let left = seconds; left > 1e-9; left -= STEP) {
    const px = S[X],
      py = S[Y];
    advance(left < STEP ? left : STEP);
    if (over === Infinity && px < range && S[X] >= range) over = py + ((S[Y] - py) * (range - px)) / (S[X] - px);
  }
  return over;
}
const toArray = (x, y, z) => [x, y, z];

/**
 * 以固定 240 Hz 算出整段飛行。畫面只在算好的路徑上取位置，所以幀率高低不影響球路。
 * record=true：記錄路徑；球碰網會掉回擊球方場地，擦網（球心高於網帶）則減速滾過，落地即停止。
 * point(x, y, z)：路徑上每一點要存成什麼，預設是陣列。
 */
export function simulate({ start, dir, u, w, seconds, record = false, point = toArray }) {
  const [sx, sy, sz] = start,
    [dx, dz] = dir,
    range = Math.abs(dz) < 1e-9 ? Infinity : -sz / dz,
    path = [];
  if (!record) {
    const netHeight = fly(sy, u, w, seconds, range);
    return {
      path,
      fault: null,
      cord: false,
      netHeight,
      x: S[X],
      y: S[Y],
      landed: false,
      vel: [S[H] * dx, S[V], S[H] * dz],
    };
  }
  let netHeight = Infinity,
    fault = null,
    cord = false,
    landed = false;
  launchState(sy, u, w);
  const steps = Math.ceil(seconds / STEP);
  for (let i = 0; i < steps && !landed; i++) {
    const px = S[X],
      py = S[Y];
    advance(Math.min(STEP, seconds - i * STEP));
    if (px < range && S[X] >= range) {
      const hh = py + ((S[Y] - py) * (range - px)) / (S[X] - px),
        nx = sx + dx * range,
        top = netTop(nx);
      if (netHeight === Infinity) netHeight = hh;
      if (!fault && Math.abs(nx) <= NET.post && hh < top + NET.radius) {
        if (hh >= top + 0.008) {
          // 擦網：網帶吃掉大部分速度，球翻過網後掉在對方前場。
          cord = true;
          S[X] = range + 0.01;
          S[Y] = Math.max(hh, top + NET.radius);
          S[H] *= 0.3;
          S[V] = Math.abs(S[V]) * 0.2 + 0.35;
        } else {
          // 掛網：網面吸收衝量，球沿網面掉回擊球方。
          fault = 'net';
          S[X] = range - 0.02;
          S[Y] = Math.max(0, hh);
          S[H] = -0.1 * Math.abs(S[H]);
          S[V] = Math.min(0, S[V]) * 0.25;
        }
      }
    }
    if (S[Y] <= 0) {
      S[X] = px + ((S[X] - px) * py) / (py - S[Y]);
      S[Y] = 0;
      landed = true;
      fault ||= 'ground';
    }
    path.push(point(sx + dx * S[X], S[Y], sz + dz * S[X]));
  }
  return { path, fault, cord, netHeight, x: S[X], y: S[Y], landed, vel: [S[H] * dx, S[V], S[H] * dz] };
}

/** 依球種與期望落點，用牛頓法反求出拍水平／垂直速度（與 simulate 共用積分器）。 */
export function solveLaunch(start, aim, kind, airTarget = false) {
  const ddx = aim[0] - start[0],
    ddz = aim[2] - start[2],
    distance = Math.hypot(ddx, ddz),
    dir = distance > 1e-9 ? [ddx / distance, ddz / distance] : [0, -Math.sign(start[2] || 1)],
    range = Math.abs(dir[1]) < 1e-9 ? Infinity : -start[2] / dir[1],
    y0 = start[1],
    endY = airTarget ? aim[1] : 0,
    clear = NET.centre + (NET_CLEAR[kind] ?? 0.076);
  let time = (STEEP[kind] || 1.6) * (0.79 + 0.025 * distance),
    u = distance / time,
    w = (4.905 * time * time + endY - y0) / time;
  // 過不了網就把飛行時間拉長（球路變高、變慢），每次只加 0.04 秒，剛好過網就停，殺球不會因此慢太多。
  // 每次從上一輪的解接著找，通常再修一次就到。
  for (let attempt = 0; attempt < 25; attempt++) {
    let over = Infinity,
      ex = 0,
      ey = 0;
    for (let i = 0; i < 10; i++) {
      over = fly(y0, u, w, time, range);
      ex = distance - S[X];
      ey = endY - S[Y];
      if (i === 9 || Math.abs(ex) + Math.abs(ey) < 0.015) break;
      const fx = S[X],
        fy = S[Y];
      fly(y0, u + 0.05, w, time, Infinity);
      const a = (S[X] - fx) / 0.05,
        c = (S[Y] - fy) / 0.05;
      fly(y0, u, w + 0.05, time, Infinity);
      const b = (S[X] - fx) / 0.05,
        d = (S[Y] - fy) / 0.05,
        det = a * d - b * c;
      if (Math.abs(det) < 1e-5) break;
      u = clamp(u + (ex * d - ey * b) / det, 0.2, 125);
      w = clamp(w + (ey * a - ex * c) / det, -60, 95);
    }
    if (over >= clear && Math.abs(ex) + Math.abs(ey) < 0.08) break;
    time += 0.04;
  }
  return { u, w, dir, time, distance };
}

/**
 * 落地後的彈跳與滑行（120 Hz）。球頭（軟木）恢復係數低，只會小跳一下再滑停。
 * 回傳點列，第一點為落地點。
 */
export function bouncePath(p, vel, { restitution = 0.16, keep = 0.22, friction = 5, duration = 0.7, rate = 120 } = {}) {
  let [x, , z] = p,
    y = 0,
    [vx, vy, vz] = vel;
  vy = Math.abs(vy) * restitution;
  vx *= keep;
  vz *= keep;
  const out = [[x, 0, z]],
    dt = 1 / rate;
  for (let i = 0; i < Math.round(duration * rate); i++) {
    if (y > 0 || vy > 0) {
      vy -= G * dt;
      y += vy * dt;
      if (y <= 0) {
        y = 0;
        vy = Math.abs(vy) > 0.25 ? Math.abs(vy) * restitution : 0;
      }
    }
    if (y === 0 && vy === 0) {
      const sp = Math.hypot(vx, vz);
      if (sp > 0) {
        const ns = Math.max(0, sp - friction * dt);
        vx *= ns / sp;
        vz *= ns / sp;
      }
    }
    x += vx * dt;
    z += vz * dt;
    out.push([x, y, z]);
  }
  return out;
}

// 擊球後羽球翻轉（球頭轉向前方）：欠阻尼二階響應，含一次小幅過衝。直接用公式算出任一時刻的角度，不逐幀累加，
// 所以和幀率無關。TURNOVER 是球速 TURN_SPEED（m/s）時的數值，約 0.1 s 內穩定。
export const TURNOVER = { omega: 2 * Math.PI * 20, zeta: 0.3 };
export function turnoverAngle(theta0, t, { omega, zeta } = TURNOVER) {
  if (t <= 0) return theta0;
  const r = Math.sqrt(1 - zeta * zeta),
    wd = omega * r;
  return theta0 * Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + (zeta / r) * Math.sin(wd * t));
}

// 氣動力矩和球速平方成正比，翻轉頻率因此和球速成正比：翻轉的進度看飛了多遠，不是過了多久。
// 殺球一離拍就轉正，網前輕放的球會慢慢翻滾過網。
export const TURN_SPEED = 20;
export const tumbleAngle = (theta0, metres) => turnoverAngle(theta0, metres / TURN_SPEED);

// ── 擊球失誤模型 ──
// 每一拍的出球速度、垂直速度與水平方向都有隨機偏差（常態分佈），偏差後的球路仍由物理積分決定，
// 因此會自然產生掛網與出界。σ 為「舒適擊球」時的一個標準差：[速度比例, 垂直速度 m/s, 方向 rad]。
export const SHOT_ERROR = {
  clear: [0.035, 0.45, 0.022],
  drop: [0.02, 0.12, 0.028],
  smash: [0.035, 0.62, 0.022],
  kill: [0.05, 0.4, 0.035],
  save: [0.12, 1.2, 0.09],
  highServe: [0.03, 0.35, 0.02],
  lowServe: [0.04, 0.15, 0.02],
};
// 擊球點低於該球種理想高度的程度（0–1）。
export function lowContact(kind, y) {
  const c = (a, b) => Math.min(1, Math.max(0, a / b));
  if (kind === 'smash') return c(2.3 - y, 0.8);
  if (kind === 'kill') return c(1.8 - y, 0.4);
  if (kind === 'save') return c(1.2 - y, 1);
  return c(1.0 - y, 0.8);
}
/**
 * 擊球品質：伸展（超過舒適距離幾公尺）、擊球點過低、跑動、騰空出拍，各自影響出球的不同部分。
 * low：擊球點過低的程度，預設由 y 算出；
 * speed：移動速率；along：往出球方向移動的速度（負的是邊退邊打）；assist：落點輔助（0–1，最多把偏差減半）；
 * strain：條件不好時放大的程度，1 是標準。愈小容錯愈高；站穩、舒服的球不受它影響。
 * 回傳 scale（整體失誤倍率）、speed／loft／yaw（球速、仰角、方向各自的倍率），
 * 以及固定的影響：power（球速比例）、push（水平 m/s）、lift（垂直 m/s）。
 */
export function shotQuality({
  kind,
  y = 2,
  stretch = 0,
  speed = 0,
  along = 0,
  airborne = false,
  assist = 0,
  strain = 1,
  low = lowContact(kind, y),
} = {}) {
  const s = Math.max(0, stretch),
    reach = 1.5 * s,
    sag = 1.4 * low,
    run = 0.15 * speed,
    back = 0.12 * Math.max(0, -along),
    across = 0.12 * Math.sqrt(Math.max(0, speed * speed - along * along)),
    air = airborne ? 0.35 : 0,
    calm = 1 - 0.5 * assist,
    touch = kind === 'drop',
    // 擊球點不夠高還硬要下壓，球會往網子掉。
    sink = kind === 'smash' ? Math.max(0, 2.28 - y) * 2.5 : kind === 'kill' ? Math.max(0, 1.9 - y) * 1.6 : 0;
  return {
    scale: calm * (1 + strain * (reach + sag + run + air)),
    // 伸長手臂使不上力、方向也難控制；低點主要影響仰角；邊退邊打仰角不穩；橫向跑動帶偏方向。
    speed: calm * (1 + strain * (1.3 * reach + 0.6 * sag + run + air)),
    loft: calm * (1 + strain * (0.8 * reach + 1.2 * sag + 0.7 * run + back + air)),
    yaw: calm * (1 + strain * (1.1 * reach + 0.6 * sag + 0.5 * run + across + air)),
    // 吊球、放網是控制球，球員會自己收力，只受一點影響；否則邊退邊放網會少掉兩成速度，幾乎每球都掛網。
    power: 1 - (touch ? 0.04 : 0.12) * s * strain,
    push: along * (touch ? 0.08 : 0.35),
    lift: -0.12 * along - sink * strain,
  };
}
/** 只要整體失誤倍率時用。 */
export const errorScale = context => shotQuality({ low: 0, ...context }).scale;
export function gaussian(rng = Math.random) {
  let a = 0;
  while (a === 0) a = rng();
  return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * rng());
}
// 瞄準偏差：出手前目標點就有偏差（沿出球方向的深度、左右），σ 單位公尺。高遠球受阻力影響，速度偏差幾乎不改變落點，
// 因此出界主要來自這裡：瞄得越靠近邊線、底線，越容易出界。
export const AIM_ERROR = {
  clear: [0.13, 0.1],
  smash: [0.4, 0.16],
  kill: [0.35, 0.16],
  drop: [0.15, 0.12],
  save: [0.5, 0.3],
};
export function aimError(kind, scale, rng = Math.random) {
  const [d, s] = AIM_ERROR[kind] || [0, 0];
  return { depth: gaussian(rng) * d * scale, side: gaussian(rng) * s * scale };
}
/** 出手偏差。scale 是一個倍率，或 shotQuality 的結果（球速、仰角、方向分開放大）。 */
export function applyShotError({ u, w, dir }, kind, scale, rng = Math.random) {
  const [su, sw, sy] = SHOT_ERROR[kind] || SHOT_ERROR.clear,
    { speed = scale, loft = scale, yaw = scale } = scale;
  const k = Math.max(0.3, 1 + gaussian(rng) * su * speed),
    a = gaussian(rng) * sy * yaw,
    c = Math.cos(a),
    s = Math.sin(a);
  return { u: u * k, w: w * k + gaussian(rng) * sw * loft, dir: [dir[0] * c - dir[1] * s, dir[0] * s + dir[1] * c] };
}

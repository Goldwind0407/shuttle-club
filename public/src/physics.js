// 羽球飛行物理：純數值、無 three.js 相依，可在 Node 測試。
// 座標：x 為橫向、y 為高度、z 為縱向（球網在 z = 0）。單位：公尺、秒。

export const G = 9.81;
// 二次阻力 a = g - |v|v / L。L = 4.6 m 對應終端速度 √(gL) ≈ 6.7 m/s（羽球實測約 6.5–6.9 m/s）。
export const DRAG_LENGTH = 4.6;
export const STEP = 1 / 240;
export const NET = { centre: 1.524, sag: .026, halfSpan: 3.05, post: 3.08, radius: .035 };
// 網中央 1.524 m、網柱處 1.55 m，以二次曲線近似網帶下垂。
export const netTop = x => NET.centre + NET.sag * (x / NET.halfSpan) ** 2;
export const terminalVelocity = () => Math.sqrt(G * DRAG_LENGTH);

const STEEP = { clear: 1.85, highServe: 2.28, lowServe: .94, drop: 1.12, kill: .38, smash: .53 };
// 反求出拍時，球心至少高於網帶中央（1.524 m）多少公尺。殺球、撲球、吊球與放網留一點餘裕，
// 一般的出手偏差不會動不動就掛網；擊球點太低、伸展、跑動時偏差變大，仍然會掛網。
export const NET_CLEAR = { smash: .19, kill: .11, drop: .15, save: .12 };
// 出球速度上限（m/s）。殺球 125 m/s ≈ 450 km/h，接近職業選手高點殺球。
export const SPEED_CAP = { save: 45, smash: 125, kill: 62, clear: 85, drop: 38, highServe: 52, lowServe: 20 };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// 中點法單步：h 為沿出球方向的水平速度，v 為垂直速度。
function advance(s, dt) {
  const k = 1 / DRAG_LENGTH, r = k * Math.hypot(s.h, s.v);
  const mh = s.h - r * s.h * dt * .5, mv = s.v - (G + r * s.v) * dt * .5, mr = k * Math.hypot(mh, mv);
  s.h -= mr * mh * dt; s.v -= (G + mr * mv) * dt;
}

/**
 * 以 240 Hz 積分飛行。
 * record=false：只算到 seconds 為止（供反求出拍速度用，不處理碰網與落地）。
 * record=true：記錄路徑；球碰網會掉回擊球方場地，擦網（球心高於網帶）則減速滾過，落地即停止。
 */
export function simulate({ start, dir, u, w, seconds, record = false }) {
  const [sx, sy, sz] = start, [dx, dz] = dir;
  const netRange = Math.abs(dz) < 1e-9 ? Infinity : -sz / dz;
  const s = { h: u, v: w };
  let x = 0, y = sy, netHeight = Infinity, fault = null, cord = false;
  const path = [], at = (d, height) => [sx + dx * d, height, sz + dz * d];
  const steps = Math.ceil(seconds / STEP);
  for (let i = 0; i < steps; i++) {
    const dt = Math.min(STEP, seconds - i * STEP);
    advance(s, dt);
    const px = x, py = y; x += s.h * dt; y += s.v * dt;
    if (px < netRange && x >= netRange) {
      const hh = py + (y - py) * (netRange - px) / (x - px);
      if (netHeight === Infinity) netHeight = hh;
      if (record && !fault) {
        const nx = sx + dx * netRange;
        if (Math.abs(nx) > NET.post) fault = 'net'; // 從網柱外側繞過：依規則犯規，球照常飛完再判
        if (Math.abs(nx) <= NET.post) {
          const top = netTop(nx);
          if (hh < top + NET.radius) {
            if (hh >= top + .008) {
              // 擦網：網帶吃掉大部分速度，球翻過網後掉在對方前場。
              cord = true; x = netRange + .01; y = Math.max(hh, top + NET.radius);
              s.h *= .3; s.v = Math.abs(s.v) * .2 + .35;
            } else {
              // 掛網：網面吸收衝量，球沿網面掉回擊球方。
              fault = 'net'; x = netRange - .02; y = Math.max(0, hh);
              s.h = -.1 * Math.abs(s.h); s.v = Math.min(0, s.v) * .25;
            }
          }
        }
      }
    }
    if (record) {
      if (y <= 0) {
        x = px + (x - px) * py / (py - y); y = 0; path.push(at(x, 0));
        return { path, fault: fault || 'ground', cord, netHeight, x, y, landed: true, vel: [s.h * dx, s.v, s.h * dz] };
      }
      path.push(at(x, y));
    }
  }
  return { path, fault, cord, netHeight, x, y, landed: false, vel: [s.h * dx, s.v, s.h * dz] };
}

/** 依球種與期望落點，用牛頓法反求出拍水平／垂直速度（與 simulate 共用積分器）。 */
export function solveLaunch(start, aim, kind, airTarget = false) {
  const ddx = aim[0] - start[0], ddz = aim[2] - start[2], distance = Math.hypot(ddx, ddz);
  const dir = distance > 1e-9 ? [ddx / distance, ddz / distance] : [0, -Math.sign(start[2] || 1)];
  const endY = airTarget ? aim[1] : 0;
  const fly = (uu, ww, t) => simulate({ start, dir, u: uu, w: ww, seconds: t });
  const solve = dist => {
    let time = (STEEP[kind] || 1.6) * (.79 + .025 * dist), u = 0, w = 0, best = null;
    // 過不了網就把飛行時間拉長（球路變高、變慢），每次只加 0.04 秒，剛好過網就停，殺球不會因此慢太多。
    for (let attempt = 0; attempt < 25; attempt++) {
      u = dist / time; w = (4.905 * time * time + endY - start[1]) / time;
      for (let i = 0; i < 9; i++) {
        const f = fly(u, w, time), ex = dist - f.x, ey = endY - f.y;
        if (Math.abs(ex) + Math.abs(ey) < .015) break;
        const hu = fly(u + .05, w, time), hw = fly(u, w + .05, time);
        const a = (hu.x - f.x) / .05, b = (hw.x - f.x) / .05, c = (hu.y - f.y) / .05, d = (hw.y - f.y) / .05, det = a * d - b * c;
        if (Math.abs(det) < 1e-5) break;
        u = clamp(u + (ex * d - ey * b) / det, .2, 125); w = clamp(w + (ey * a - ex * c) / det, -60, 95);
      }
      const test = fly(u, w, time);
      const err = Math.abs(test.x - dist) + Math.abs(test.y - endY);
      if (!best || test.netHeight > best.netHeight) best = { u, w, time, netHeight: test.netHeight, err };
      if (test.netHeight >= NET.centre + (NET_CLEAR[kind] ?? .076) && err < .08) return { u, w, time, ok: true };
      // 垂直速度已經極端還過不了網：這個落點物理上打不到，提早止損交給淺一點的目標。
      if (attempt >= 4 && w > 32) break;
      time += .04;
    }
    return { ...best, ok: false };
  };
  const netRange = Math.abs(dir[1]) < 1e-9 ? Infinity : -start[2] / dir[1];
  // 低點貼網挑深球物理上不存在（阻力會吃掉水平速度）：直接從淺落點求起，省下注定失敗的反求。
  const desperate = !airTarget && start[1] < .65 && netRange > 0 && netRange < .65 && distance > 3.4;
  let result = desperate ? { ...solve(distance * .55), distance: distance * .55 } : solve(distance);
  if (!result.ok && !airTarget && result.netHeight < NET.centre + .04) {
    // 沿原方向縮短落點重求，至少把球送過網落入對場，而不是保證掛網。
    // 縮短後仍須越過球網至少 1 m，否則維持原解；貼網而過（高於網帶 4 cm）也接受。
    for (const scale of desperate ? [.45] : [.82, .66, .52]) {
      const dist = distance * scale;
      if (!(dist > netRange + 1)) break;
      const retry = solve(dist);
      if (retry.ok || retry.netHeight >= NET.centre + .04) { result = { ...retry, distance: dist }; break; }
      if (retry.netHeight > result.netHeight) result = { ...retry, distance: dist };
    }
  }
  return { u: result.u, w: result.w, dir, time: result.time, distance: result.distance ?? distance };
}

/**
 * 落地後的彈跳與滑行（120 Hz）。球頭（軟木）恢復係數低，只會小跳一下再滑停。
 * 回傳點列，第一點為落地點。
 */
export function bouncePath(p, vel, { restitution = .16, keep = .22, friction = 5, duration = .7, rate = 120 } = {}) {
  let [x, , z] = p, y = 0, [vx, vy, vz] = vel;
  vy = Math.abs(vy) * restitution; vx *= keep; vz *= keep;
  const out = [[x, 0, z]], dt = 1 / rate;
  for (let i = 0; i < Math.round(duration * rate); i++) {
    if (y > 0 || vy > 0) {
      vy -= G * dt; y += vy * dt;
      if (y <= 0) { y = 0; vy = Math.abs(vy) > .25 ? Math.abs(vy) * restitution : 0; }
    }
    if (y === 0 && vy === 0) {
      const sp = Math.hypot(vx, vz);
      if (sp > 0) { const ns = Math.max(0, sp - friction * dt); vx *= ns / sp; vz *= ns / sp; }
    }
    x += vx * dt; z += vz * dt; out.push([x, y, z]);
  }
  return out;
}

// 擊球後羽球翻轉（球頭轉向前方）：欠阻尼二階響應，約 0.1 s 內穩定，含一次小幅過衝。
export const TURNOVER = { omega: 2 * Math.PI * 20, zeta: .3 };
export function turnoverAngle(theta0, t, { omega, zeta } = TURNOVER) {
  if (t <= 0) return theta0;
  const r = Math.sqrt(1 - zeta * zeta), wd = omega * r;
  return theta0 * Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + zeta / r * Math.sin(wd * t));
}

// ── 擊球失誤模型 ──
// 每一拍的出球速度、垂直速度與水平方向都有隨機偏差（常態分佈），偏差後的球路仍由物理積分決定，
// 因此會自然產生掛網與出界。σ 為「舒適擊球」時的一個標準差：[速度比例, 垂直速度 m/s, 方向 rad]。
export const SHOT_ERROR = {
  clear: [.035, .45, .022], drop: [.02, .12, .028], smash: [.035, .62, .022], kill: [.05, .4, .035],
  save: [.12, 1.2, .09], highServe: [.02, .25, .015], lowServe: [.02, .07, .01]
};
// 擊球點低於該球種理想高度的程度（0–1）。
export function lowContact(kind, y) {
  const c = (a, b) => Math.min(1, Math.max(0, a / b));
  if (kind === 'smash') return c(2.3 - y, .8);
  if (kind === 'kill') return c(1.8 - y, .4);
  if (kind === 'save') return c(1.2 - y, 1);
  return c(1.0 - y, .8);
}
/** 失誤倍率：伸展超過舒適距離（m）、擊球點過低、移動速度（m/s）、騰空出拍都會放大偏差；落點輔助（0–1）最多減半。 */
export function errorScale({ stretch = 0, low = 0, speed = 0, airborne = false, assist = 0 } = {}) {
  return (1 + 1.5 * Math.max(0, stretch) + 1.4 * low + .15 * speed + (airborne ? .35 : 0)) * (1 - .5 * assist);
}
export function gaussian(rng = Math.random) { let a = 0; while (a === 0) a = rng(); return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * rng()); }
// 瞄準偏差：出手前目標點就有偏差（沿出球方向的深度、左右），σ 單位公尺。高遠球受阻力影響，速度偏差幾乎不改變落點，
// 因此出界主要來自這裡：瞄得越靠近邊線、底線，越容易出界。
export const AIM_ERROR = { clear: [.13, .1], smash: [.4, .16], kill: [.35, .16], drop: [.15, .12], save: [.5, .3], highServe: [.12, .08], lowServe: [.05, .04] };
export function aimError(kind, scale, rng = Math.random) {
  const [d, s] = AIM_ERROR[kind] || [0, 0];
  return { depth: gaussian(rng) * d * scale, side: gaussian(rng) * s * scale };
}
export function applyShotError({ u, w, dir }, kind, scale, rng = Math.random) {
  const [su, sw, sy] = SHOT_ERROR[kind] || SHOT_ERROR.clear;
  const k = Math.max(.3, 1 + gaussian(rng) * su * scale), a = gaussian(rng) * sy * scale, c = Math.cos(a), s = Math.sin(a);
  return { u: u * k, w: w * k + gaussian(rng) * sw * scale, dir: [dir[0] * c - dir[1] * s, dir[0] * s + dir[1] * c] };
}

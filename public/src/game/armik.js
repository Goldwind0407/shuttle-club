// 持拍手的數學：有關節限制與防穿模的 IK、把球拍推出身體、慣性過渡。
// 不匯入 three.js（四元數只要有 x、y、z、w 就能用），單元測試可以直接在 Node 執行。
// 座標一律是上半身（UpperBody 關節）的區域座標：y 向上、-z 向前、+x 是持拍側。
export const ARM = { upper: Math.hypot(0.065, 0.23), fore: Math.hypot(0.17, 0.12), racket: 0.54 };
const RAD = Math.PI / 180;
/** 關節限制（度）。手腕＝拍桿與前臂的夾角（實拍 42–114°，伸直是 0°）；手肘 0° 是伸直。 */
export const LIMITS = { wrist: [15, 115], elbow: [8, 140] };

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (p, d, s) => [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];
const unit = a => {
  const n = Math.hypot(a[0], a[1], a[2]);
  return n > 1e-9 ? [a[0] / n, a[1] / n, a[2] / n] : null;
};
const angle = (a, b) => Math.acos(clamp(dot(a, b), -1, 1));
/** 與 n 垂直、最接近 hint 的單位向量。 */
function perpendicular(n, hint) {
  for (const h of [hint, [0, 1, 0], [1, 0, 0]]) {
    const p = h && unit(along(h, n, -dot(h, n)));
    if (p && Math.abs(dot(p, n)) < 1e-6) return p;
  }
  return [0, 0, 1];
}
const elbowSpan = degrees =>
  Math.sqrt(ARM.upper ** 2 + ARM.fore ** 2 + 2 * ARM.upper * ARM.fore * Math.cos(degrees * RAD));
const SPAN = [elbowSpan(LIMITS.elbow[1]), elbowSpan(LIMITS.elbow[0])];

// ── 身體的近似形狀 ───────────────────────────────────────────
// 軀幹：截面是橢圓（前後為左右的 0.72 倍），[半徑, 高度]，與 Player 的球衣相同，往下多延伸到骨盆。
const TORSO = [
  [0.17, 0.74],
  [0.17, 0.9],
  [0.183, 0.96],
  [0.18, 1.04],
  [0.223, 1.2],
  [0.249, 1.32],
  [0.22, 1.38],
  [0.106, 1.425],
];
const FLAT = 0.72;
function torsoRadius(y) {
  if (y < TORSO[0][1] || y > TORSO.at(-1)[1]) return 0;
  for (let i = 1; i < TORSO.length; i++)
    if (y <= TORSO[i][1]) {
      const [r0, y0] = TORSO[i - 1],
        [r1, y1] = TORSO[i];
      return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
    }
  return 0;
}
/**
 * p（半徑 pad 的小球）陷進身體多深；沒有陷入回傳 0。給 out 時一併寫入往外推的方向。
 * body：{ head: [x, y, z, r], capsules: [[a, b, r]…], floor: [nx, ny, nz, d], tilt }，沒有的部分可省略。
 * tilt：[角度, 肩膀 y, 肩膀 z]，顯示時軀幹與頭會繞兩肩連線多轉這個角度（正手挑球的前傾修正）。
 */
export function depthAt(p, body, pad = 0, out = null) {
  let best = 0;
  const hit = (d, n) => {
    if (d <= best) return;
    best = d;
    if (out) out.n = n();
  };
  let t = p,
    back = n => n;
  if (body.tilt?.[0]) {
    const [turn, y, z] = body.tilt,
      c = Math.cos(turn),
      s = Math.sin(turn);
    t = [p[0], y + c * (p[1] - y) + s * (p[2] - z), z - s * (p[1] - y) + c * (p[2] - z)];
    back = n => [n[0], c * n[1] - s * n[2], s * n[1] + c * n[2]];
  }
  const r = torsoRadius(t[1]);
  if (r) {
    const R = r + pad,
      Z = r * FLAT + pad,
      e = Math.hypot(t[0] / R, t[2] / Z);
    if (e < 1) hit((1 - e) * Z, () => back(unit([t[0] / (R * R), 0, t[2] / (Z * Z)]) || [0, 0, -1]));
  }
  if (body.head) {
    const [x, y, z, hr] = body.head,
      d = Math.hypot(t[0] - x, t[1] - y, t[2] - z);
    if (d < hr + pad) hit(hr + pad - d, () => back(unit([t[0] - x, t[1] - y, t[2] - z]) || [0, 1, 0]));
  }
  for (const [a, b, cr] of body.capsules || []) {
    const ab = sub(b, a),
      q = along(a, ab, clamp(dot(sub(p, a), ab) / dot(ab, ab), 0, 1)),
      d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    if (d < cr + pad) hit(cr + pad - d, () => unit(sub(p, q)) || [0, 0, -1]);
  }
  if (body.floor) {
    const [x, y, z, d] = body.floor,
      h = x * p[0] + y * p[1] + z * p[2] + d;
    if (h < pad) hit(pad - h, () => [x, y, z]);
  }
  return best;
}
// 球拍在拍桿方向的取樣：[離手的距離, 半徑]。IK 階段不管拍面朝向，拍框用較小的半徑近似。
const SHAFT = [
  [0.14, 0.01],
  [0.27, 0.01],
  [0.4, 0.07],
  [0.54, 0.1],
  [0.68, 0.07],
];
const FOREARM = [0, 0.35, 0.7, 1];

// ── IK ───────────────────────────────────────────────────────
/**
 * 肩→肘→腕→拍面中心：拍面中心對準 target，並在關節限制內選代價最小的姿勢。
 * 球拍長度固定，所以手腕落在以球為中心的球面上；用三個參數描述所有解：
 *   d＝肩到腕的距離（決定屈肘角，範圍已含手肘限制）、β＝手腕繞「肩→球」軸的方位、φ＝手肘繞「肩→腕」軸的方位。
 * 代價＝偏離動捕² ＋ 手腕超出限制² ＋ 穿模深度² ＋ 與上一次解的差距² ＋ 拍面轉不正的程度²。
 * face：想要的拍面法線（單位向量）。拍面只能繞拍桿轉，所以拍桿要和它垂直，拍面才轉得正。
 * ref、prev：{ u, f, r } 上臂、前臂、拍桿的單位方向；hold 越大越貼近 prev。回傳 { elbow, wrist, u, f, r, cost }。
 */
export function solveArm({ shoulder, target, ref, prev = null, hold = 1.2, body = {}, face = null, square = 9 }) {
  const L = ARM.racket,
    a = ARM.upper,
    b = ARM.fore,
    toTarget = sub(target, shoulder),
    n = unit(toTarget) || [0, 0, -1],
    R = Math.max(1e-4, Math.hypot(...toTarget));
  // 太遠或太近時三段連成一直線仍差一點，盡量靠近。
  const lo = Math.min(SPAN[1], Math.max(SPAN[0], Math.abs(R - L))),
    hi = Math.max(lo, Math.min(SPAN[1], R + L));
  const p = perpendicular(n, ref.u),
    q = cross(n, p);
  const [wMin, wMax] = LIMITS.wrist.map(x => x * RAD);
  const at = ([k, beta, phi]) => {
    const d = lo + (hi - lo) * clamp(k, 0, 1),
      c = clamp((R * R + d * d - L * L) / (2 * R * d), -1, 1),
      s = Math.sqrt(1 - c * c),
      side = along([p[0] * Math.cos(beta), p[1] * Math.cos(beta), p[2] * Math.cos(beta)], q, Math.sin(beta)),
      w = along([n[0] * c, n[1] * c, n[2] * c], side, s),
      wrist = along(shoulder, w, d),
      x = clamp((a * a + d * d - b * b) / (2 * d), -a, a),
      h = Math.sqrt(a * a - x * x),
      e1 = perpendicular(w, ref.u),
      e2 = cross(w, e1),
      elbow = along(along(along(shoulder, w, x), e1, h * Math.cos(phi)), e2, h * Math.sin(phi));
    return {
      elbow,
      wrist,
      u: unit(sub(elbow, shoulder)),
      f: unit(sub(wrist, elbow)),
      r: unit(sub(target, wrist)) || n,
    };
  };
  const score = (pose, stop) => {
    const { u, f, r } = pose,
      bend = angle(f, r),
      over = Math.max(0, wMin - bend, bend - wMax);
    let cost =
      1.2 * (1 - dot(u, ref.u)) +
      1.2 * (1 - dot(f, ref.f)) +
      1.6 * (1 - dot(r, ref.r)) +
      (over ? 0.4 + 60 * over * over : 0);
    if (face) cost += square * dot(r, face) ** 2;
    if (prev) cost += hold * (3 - dot(u, prev.u) - dot(f, prev.f) - dot(r, prev.r));
    pose.inside = 0;
    if (cost >= stop) return cost;
    for (const [t, pad] of SHAFT) {
      const x = depthAt(along(pose.wrist, r, t), body, pad);
      if (x) cost += 900 * x * x + 6 * x;
      pose.inside = Math.max(pose.inside, x);
    }
    for (const t of FOREARM) {
      const x = depthAt(along(pose.elbow, f, b * t), body, t ? 0.02 : 0);
      if (x) cost += 600 * x * x + 4 * x;
      pose.inside = Math.max(pose.inside, x);
    }
    return cost;
  };
  /** 已知的姿勢換成三個參數，當成搜尋起點。 */
  const params = ({ u, f }) => {
    const w = unit(along([u[0] * a, u[1] * a, u[2] * a], f, b)) || n,
      d = Math.hypot(...along([u[0] * a, u[1] * a, u[2] * a], f, b)),
      k = hi > lo ? clamp((d - lo) / (hi - lo), 0, 1) : 0,
      beta = Math.atan2(dot(w, q), dot(w, p)),
      c = at([k, beta, 0]),
      v = unit(sub(c.wrist, shoulder)) || w,
      e1 = perpendicular(v, ref.u);
    return [k, beta, Math.atan2(dot(u, cross(v, e1)), dot(u, e1))];
  };
  let best = null,
    cost = Infinity,
    inside = 0;
  const consider = x => {
    const pose = at(x),
      c = score(pose, cost);
    if (c < cost) {
      cost = c;
      best = x;
      inside = pose.inside;
      return true;
    }
    return false;
  };
  consider(params(prev || ref));
  const scan = () => {
    for (let k = 0; k <= 4; k++)
      for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) consider([k / 4, (i * Math.PI) / 6, (j * Math.PI) / 4]);
  };
  const refine = start => {
    let step = start;
    for (let pass = 0; pass < 40 && step[1] > 0.002; pass++) {
      let moved = false;
      for (let i = 0; i < 3; i++)
        for (const s of [1, -1]) {
          const x = [...best];
          x[i] += s * step[i];
          if (i === 0) x[0] = clamp(x[0], 0, 1);
          if (consider(x)) {
            moved = true;
            break;
          }
        }
      if (!moved) step = step.map(s => s * 0.5);
    }
  };
  // 有上一幀的解就從那裡接著找，才不會中途換到另一種姿勢；第一次、或附近只剩會穿模的解時，才掃過整個範圍。
  if (prev) refine([0.12, 0.2, 0.2]);
  if (!prev || inside > 0.015) {
    scan();
    refine([0.2, 0.3, 0.4]);
  }
  const pose = at(best);
  pose.cost = cost;
  return pose;
}
/** 手臂搆得舒服的距離（肩到球）；不夠的部分由軀幹前傾、後仰或轉身補上。 */
export const COMFORT = [0.36, 0.93];
/** 軀幹要轉多少（旋轉向量，最多 max 弧度），肩膀才會往球靠近或退開 need 公尺。lever＝腰到肩。 */
export function leanToward(lever, shoulder, target, max = 0.26) {
  const d = sub(target, shoulder),
    R = Math.hypot(...d),
    need = R - clamp(R, COMFORT[0], COMFORT[1]);
  if (Math.abs(need) < 1e-4 || R < 1e-4) return [0, 0, 0];
  const axis = cross(lever, [d[0] / R, d[1] / R, d[2] / R]),
    m = dot(axis, axis);
  // 力臂太短（球在腰肩連線的延伸方向）時轉身幫不上忙，平滑地放掉。
  const turn = axis.map(x => (x * need) / Math.max(m, 0.02)),
    size = Math.hypot(...turn);
  return size > max ? turn.map(x => (x * max) / size) : turn;
}

// ── 旋轉向量與慣性過渡 ───────────────────────────────────────
/** 從 b 轉到 a 的最短旋轉（旋轉向量，父關節座標）：a = exp(x)·b。正負號先統一，不會繞遠路。 */
export function rotationBetween(a, b) {
  let x = a.w * -b.x + a.x * b.w + a.y * -b.z - a.z * -b.y,
    y = a.w * -b.y - a.x * -b.z + a.y * b.w + a.z * -b.x,
    z = a.w * -b.z + a.x * -b.y - a.y * -b.x + a.z * b.w,
    w = a.w * b.w + a.x * b.x + a.y * b.y + a.z * b.z;
  if (w < 0) [x, y, z, w] = [-x, -y, -z, -w];
  const s = Math.hypot(x, y, z),
    k = s < 1e-9 ? 2 : (2 * Math.atan2(s, w)) / s;
  return [x * k, y * k, z * k];
}
/** q ← exp(x)·q。 */
export function rotateBy(q, x) {
  const t = Math.hypot(x[0], x[1], x[2]);
  if (t < 1e-9) return q;
  const s = Math.sin(t / 2) / t,
    [ax, ay, az, aw] = [x[0] * s, x[1] * s, x[2] * s, Math.cos(t / 2)],
    { x: bx, y: by, z: bz, w: bw } = q;
  return q.set(
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  );
}
const limitLength = (x, max) => {
  const n = Math.hypot(x[0], x[1], x[2]);
  return n > max ? x.map(k => (k * max) / n) : x;
};
/**
 * 慣性過渡：換動作時記下「畫面上的姿勢」和「新動作」的旋轉差 x 與角速度差 v，
 * 新動作立刻全權播放，差值依 x(t) = (x₀ + (v₀ + λx₀)t)·e^(−λt) 收到零，角度和速度都連續。
 */
export class Inertia {
  constructor() {
    this.x = [0, 0, 0];
    this.v = [0, 0, 0];
    this.active = false;
    this.fresh = false;
    this.last = null;
  }
  clear() {
    this.active = this.fresh = false;
    this.last = null;
  }
  /** shown、speed：畫面上的姿勢與角速度；target：新動作此刻的姿勢；targetSpeed 未知時由下一幀補上。 */
  start(shown, target, speed = [0, 0, 0], targetSpeed = null, max = 30) {
    this.x = rotationBetween(shown, target);
    this.v = limitLength(targetSpeed ? sub(speed, targetSpeed) : [...speed], max);
    this.active = true;
    this.fresh = !targetSpeed;
    this.last = null;
    this.max = max;
  }
  /** 前進 dt 秒並把剩下的差值加到 q（新動作此刻的姿勢）。 */
  apply(q, dt, lambda) {
    if (!this.active) return;
    if (dt > 0) {
      // 第二幀才知道新動作本身轉多快：從速度差扣掉。
      if (this.fresh && this.last) {
        this.v = limitLength(
          sub(
            this.v,
            rotationBetween(q, this.last).map(k => k / dt),
          ),
          this.max,
        );
        this.fresh = false;
      }
      if (this.fresh) this.last = { x: q.x, y: q.y, z: q.z, w: q.w };
      const e = Math.exp(-lambda * dt);
      for (let i = 0; i < 3; i++) {
        const j = this.v[i] + lambda * this.x[i];
        this.x[i] = (this.x[i] + j * dt) * e;
        this.v[i] = (this.v[i] - lambda * j * dt) * e;
      }
      if (Math.hypot(...this.x) < 0.002 && Math.hypot(...this.v) < 0.05) {
        this.clear();
        return;
      }
    }
    rotateBy(q, this.x);
  }
}
/** 讓離支點 pivot 的點 p 往 n 移動 d 公尺的小旋轉（旋轉向量）。 */
export function nudge(pivot, p, n, d, max = 0.35) {
  const axis = cross(sub(p, pivot), n),
    m = dot(axis, axis);
  return m < 1e-6
    ? [0, 0, 0]
    : limitLength(
        axis.map(x => (x * d) / Math.max(m, 0.01)),
        max,
      );
}

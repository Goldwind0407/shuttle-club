// 持拍手 IK 與慣性過渡的數學（不需要瀏覽器）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { ARM, Inertia, LIMITS, depthAt, leanToward, rotateBy, rotationBetween, solveArm } from '../public/src/game/armik.js';

const seeded = (seed = 7) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const len = a => Math.hypot(...a), sub = (a, b) => a.map((x, i) => x - b[i]), dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const unit = a => a.map(x => x / len(a)), deg = (a, b) => Math.acos(Math.min(1, Math.max(-1, dot(a, b)))) * 180 / Math.PI;
const S = [.235, 1.36, 0], body = { head: [0, 1.62, -.035, .173] };
// 大致的動捕擊球姿勢：上臂、前臂、拍桿方向
const REF = { high: { u: unit([.6, .7, -.3]), f: unit([.1, 1, -.3]), r: unit([-.3, .8, -.6]) }, low: { u: unit([.4, -.8, -.4]), f: unit([.2, -.3, -1]), r: unit([.2, -.7, -.7]) } };
class Q { constructor(x = 0, y = 0, z = 0, w = 1) { this.set(x, y, z, w); } set(x, y, z, w) { Object.assign(this, { x, y, z, w }); return this; } clone() { return new Q(this.x, this.y, this.z, this.w); } }

/** 肩膀周圍、不在身體裡面的隨機擊球點。 */
function targets(n, lo, hi) {
  const rng = seeded(), list = [];
  while (list.length < n) {
    const d = [rng() * 2 - 1, rng() * 2 - 1, -rng()], m = len(d);
    if (m < .2 || m > 1) continue;
    const t = S.map((s, i) => s + d[i] / m * (lo + (hi - lo) * rng()));
    if (!depthAt(t, body, .16)) list.push(t);
  }
  return list;
}

test('IK：搆得到的球，拍面中心對準球，骨頭長度不變，手肘與手腕在限制內', () => {
  let bad = 0; const list = targets(300, .4, .9);
  for (const target of list) {
    const s = solveArm({ shoulder: S, target, ref: target[1] > 1.4 ? REF.high : REF.low, body });
    assert.ok(Math.abs(len(sub(s.elbow, S)) - ARM.upper) < 1e-6 && Math.abs(len(sub(s.wrist, s.elbow)) - ARM.fore) < 1e-6);
    assert.ok(Math.abs(len(sub(target, s.wrist)) - ARM.racket) < 1e-6, '拍面中心要在球上：' + target);
    const elbow = deg(s.u, s.f), wrist = deg(s.f, s.r);
    assert.ok(elbow > LIMITS.elbow[0] - .1 && elbow < LIMITS.elbow[1] + .1, '手肘 ' + elbow);
    if (wrist < LIMITS.wrist[0] - 3 || wrist > LIMITS.wrist[1] + 3) bad++;
  }
  assert.ok(bad <= list.length * .03, '手腕超出限制的比例太高：' + bad);
});

test('IK：球拍與前臂不穿過軀幹和頭', () => {
  let deep = 0; const list = targets(300, .4, .9);
  for (const target of list) {
    const s = solveArm({ shoulder: S, target, ref: target[1] > 1.4 ? REF.high : REF.low, body });
    let d = 0;
    for (const t of [.14, .25, .36, .45, .54]) d = Math.max(d, depthAt(s.wrist.map((x, i) => x + s.r[i] * t), body));
    for (const t of [.5, 1]) d = Math.max(d, depthAt(s.elbow.map((x, i) => x + s.f[i] * ARM.fore * t), body));
    if (d > .02) deep++;
  }
  assert.ok(deep <= list.length * .03, '穿模超過 2 cm 的比例太高：' + deep);
});

test('IK：球連續移動時，手臂也連續移動', () => {
  let prev = null, most = 0;
  for (let i = 0; i <= 120; i++) {
    const k = i / 120, target = [.45 - .5 * k, 1.9 - .9 * k, -.55 + .1 * Math.sin(k * 6)];
    const s = solveArm({ shoulder: S, target, ref: REF.high, prev, body });
    if (prev) most = Math.max(most, deg(s.u, prev.u), deg(s.f, prev.f), deg(s.r, prev.r));
    prev = s;
  }
  assert.ok(most < 12, '每一步最多轉動 ' + most.toFixed(1) + ' 度');
});

test('IK：太遠的球伸直手臂指向球，不會算出壞數值；軀幹只在需要時幫忙', () => {
  const far = solveArm({ shoulder: S, target: [.235, 1.36, -1.6], ref: REF.low, body });
  assert.ok(far.wrist.every(Number.isFinite) && deg(far.r, [0, 0, -1]) < 20);
  assert.ok(solveArm({ shoulder: S, target: S, ref: REF.low, body }).wrist.every(Number.isFinite));
  const lever = [.235, .46, 0];
  assert.deepEqual(leanToward(lever, S, [.235, 1.36, -.7]), [0, 0, 0], '搆得到就不動軀幹');
  const turn = leanToward(lever, S, [.235, 1.36, -1.3]);
  assert.ok(turn[0] < 0 && len(turn) <= .2601, '球太遠時往前傾，最多約 15 度：' + turn);
  assert.ok(leanToward(lever, S, [.235, 1.36, -.2])[0] > 0, '球太近時往後仰');
});

test('慣性過渡：換動作那一刻角度和速度連續，差值收到零且不繞遠路', () => {
  const dt = 1 / 120, spin = (rate, t) => rotateBy(new Q(), [rate * t, 0, 0]);
  // 舊動作以 6 rad/s 轉，新動作差 1.2 rad、以 -3 rad/s 轉
  const old = t => spin(6, t), next = t => rotateBy(spin(-3, t), [0, 1.2, 0]);
  const I = new Inertia(); let shown = old(0), before = old(-dt);
  I.start(shown, next(0), rotationBetween(shown, before).map(x => x / dt));
  const speeds = [];
  for (let i = 1; i <= 60; i++) { const q = next(i * dt); I.apply(q, dt, 20); speeds.push(len(rotationBetween(q, shown)) / dt); shown = q; }
  assert.ok(speeds[0] < 14, '第一幀沒有跳動：' + speeds[0]);
  for (let i = 1; i < speeds.length; i++) assert.ok(Math.abs(speeds[i] - speeds[i - 1]) < 6, `第 ${i} 幀速度突變`);
  assert.ok(len(rotationBetween(shown, next(.5))) < .01, '0.5 秒後完全是新動作');
  const a = rotateBy(new Q(), [0, 3, 0]), b = a.clone().set(-a.x, -a.y, -a.z, -a.w);
  assert.ok(len(rotationBetween(a, b)) < 1e-6, 'q 和 -q 是同一個姿勢');
});

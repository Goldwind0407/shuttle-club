import test from 'node:test';
import assert from 'node:assert/strict';
import { simulate, solveLaunch, bouncePath, turnoverAngle, terminalVelocity, netTop, STEP } from '../public/src/physics.js';

test('自由落體收斂到終端速度約 6.7 m/s', () => {
  const r = simulate({ start: [0, 30, 3], dir: [0, -1], u: 0, w: 0, seconds: 10, record: true });
  assert.equal(r.landed, true);
  assert.ok(Math.abs(-r.vel[1] - terminalVelocity()) < .05, 'vy=' + r.vel[1]);
  assert.ok(terminalVelocity() > 6.5 && terminalVelocity() < 6.9);
});

test('殺球受阻力快速減速：落地時速度不到出手的 45%', () => {
  const u = 80, w = -8;
  const r = simulate({ start: [0, 2.6, 5.8], dir: [0, -1], u, w, seconds: 3, record: true });
  assert.equal(r.fault, 'ground');
  assert.ok(r.path.at(-1)[2] < 0, '應落在對方半場');
  assert.ok(Math.hypot(...r.vel) < .45 * Math.hypot(u, w));
});

test('高遠球反求後落點誤差 < 10 cm，弧頂高於 4 m', () => {
  const start = [0, 2.4, 5.5], aim = [.5, 0, -6];
  const { u, w, dir } = solveLaunch(start, aim, 'clear');
  const r = simulate({ start, dir, u, w, seconds: 8, record: true });
  const land = r.path.at(-1), top = Math.max(...r.path.map(p => p[1]));
  assert.equal(r.fault, 'ground');
  assert.ok(Math.hypot(land[0] - aim[0], land[2] - aim[2]) < .1);
  assert.ok(top > 4 && top < 12, 'apex=' + top);
});

test('掛網：球掉回擊球方場地，不會停在半空', () => {
  const r = simulate({ start: [0, 1.0, 3], dir: [0, -1], u: 15, w: 0, seconds: 4, record: true });
  assert.equal(r.fault, 'net');
  assert.equal(r.landed, true);
  assert.ok(r.path.at(-1)[2] > 0, '應落在擊球方');
  assert.equal(r.path.at(-1)[1], 0);
});

test('擦網：球心高於網帶時減速翻過網，落在對方前場', () => {
  const r = simulate({ start: [0, netTop(0) + .02, .05], dir: [0, -1], u: 3, w: 0, seconds: 3, record: true });
  assert.equal(r.cord, true);
  assert.equal(r.fault, 'ground');
  const land = r.path.at(-1);
  assert.ok(land[2] < 0 && land[2] > -1, 'z=' + land[2]);
});

test('落地彈跳很小並在 0.7 秒內停住', () => {
  const p = bouncePath([0, 0, 0], [2, -6.7, -1]);
  assert.ok(Math.max(...p.map(q => q[1])) < .1);
  const a = p.at(-1), b = p.at(-2);
  assert.ok(Math.hypot(a[0] - b[0], a[2] - b[2]) < 1e-6);
});

test('羽球翻轉在 0.15 秒內穩定，且有過衝', () => {
  assert.equal(turnoverAngle(Math.PI, 0), Math.PI);
  assert.ok(Math.abs(turnoverAngle(Math.PI, .15)) < .05 * Math.PI);
  let min = Infinity; for (let t = 0; t < .15; t += .001) min = Math.min(min, turnoverAngle(Math.PI, t));
  assert.ok(min < 0, '欠阻尼應有過衝');
});

test('積分步長固定 240 Hz，結果可重現', () => {
  const a = simulate({ start: [1, 2, 4], dir: [0, -1], u: 20, w: 5, seconds: 3, record: true });
  const b = simulate({ start: [1, 2, 4], dir: [0, -1], u: 20, w: 5, seconds: 3, record: true });
  assert.deepEqual(a.path, b.path);
  assert.equal(STEP, 1 / 240);
});

// 球種校準：數值範圍取自業餘至職業選手的公開量測（出手速度、飛行時間、弧頂高度）。
const shot = (kind, start, aim) => { const r = solveLaunch(start, aim, kind); const f = simulate({ start, dir: r.dir, u: r.u, w: r.w, seconds: 8, record: true }); return { kmh: Math.hypot(r.u, r.w) * 3.6, time: f.path.length / 240, apex: Math.max(...f.path.map(p => p[1])), f }; };
test('球種校準：高遠球 1.6–2.4 s、弧頂 5–8 m', () => { const s = shot('clear', [0, 2.5, 5.8], [1, 0, -6.1]); assert.ok(s.time > 1.6 && s.time < 2.4 && s.apex > 5 && s.apex < 8, JSON.stringify(s)); });
test('球種校準：殺球出手 150–450 km/h、0.4–0.8 s 落地', () => { const s = shot('smash', [0, 2.6, 5], [1.5, 0, -4]); assert.ok(s.kmh > 150 && s.kmh < 450 && s.time > .4 && s.time < .8); });
test('球種校準：網前撲球 > 60 km/h，0.45 s 內落地', () => { const s = shot('kill', [0, 1.9, .8], [1, 0, -3.3]); assert.ok(s.kmh > 60 && s.time < .45, JSON.stringify({ kmh: s.kmh, t: s.time })); });
test('球種校準：吊球 0.8–1.4 s 落在前場且過網', () => { const s = shot('drop', [0, 2.4, 5.5], [1.5, 0, -1.4]); assert.ok(s.time > .8 && s.time < 1.4 && s.f.fault === 'ground'); });
test('球種校準：高遠發球弧頂 > 5.5 m', () => { const s = shot('highServe', [1, 1.05, 2.4], [-1.6, 0, -5.6]); assert.ok(s.apex > 5.5); });

// 擊球失誤模型：以固定亂數種子做蒙地卡羅，確認失誤率落在合理區間。
import { applyShotError, errorScale, lowContact } from '../public/src/physics.js';
import { lineCall } from '../public/src/rules.js';
function errorRate(kind, start, aim, ctx, n = 600) {
  let seed = 11; const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const a = aim(rng), s = solveLaunch(start, a, kind);
    const e = applyShotError(s, kind, errorScale({ ...ctx, low: lowContact(kind, start[1]) }), rng);
    const f = simulate({ start, dir: e.dir, u: e.u, w: e.w, seconds: 8, record: true });
    if (f.fault === 'net' || !lineCall({ x: f.path.at(-1)[0], z: f.path.at(-1)[2] }, { receiverSign: -1 }).in) bad++;
  }
  return bad / n;
}
const deepAim = r => [(r() < .5 ? -1 : 1) * (1.85 + r() * .85), 0, -(5.45 + r() * .76)];
test('失誤率：舒適高遠球 < 6%，跑動伸展時明顯上升', () => {
  const easy = errorRate('clear', [0, 2.4, 5.6], deepAim, {}), hard = errorRate('clear', [0, 2.4, 5.6], deepAim, { stretch: .4, speed: 3 });
  assert.ok(easy > 0 && easy < .06, 'easy=' + easy); assert.ok(hard > easy * 2, 'hard=' + hard);
});
test('失誤率：撲救約三到六成救不回來', () => {
  const r = errorRate('save', [0, .5, 3.5], rr => [(rr() * 2 - 1) * 1.2, 0, -(3.8 + rr() * 1.4)], { stretch: .6, speed: 3, airborne: true });
  assert.ok(r > .3 && r < .6, 'save=' + r);
});
test('失誤倍率：落點輔助最多減半、條件越差倍率越大', () => {
  assert.equal(errorScale({}), 1); assert.equal(errorScale({ assist: 1 }), .5);
  assert.ok(errorScale({ stretch: .5 }) > errorScale({ stretch: .2 }));
  assert.ok(lowContact('smash', 1.6) > lowContact('smash', 2.2));
});

// 掛網與出界分開算：一般失誤倍率（1.5）下，殺球、撲球、吊球不會動不動就掛網，高遠球與殺球偶爾會出界。
import { aimError, NET_CLEAR } from '../public/src/physics.js';
function faults(kind, start, aim, scale, n = 500) {
  let seed = 23; const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let net = 0, out = 0;
  for (let i = 0; i < n; i++) {
    let a = aim(rng); const dx = a[0] - start[0], dz = a[2] - start[2], L = Math.hypot(dx, dz), e = aimError(kind, scale, rng);
    a = [a[0] + dx / L * e.depth - dz / L * e.side, 0, a[2] + dz / L * e.depth + dx / L * e.side];
    const s = applyShotError(solveLaunch(start, a, kind), kind, scale, rng), f = simulate({ start, dir: s.dir, u: s.u, w: s.w, seconds: 8, record: true });
    if (f.fault === 'net') net++; else if (!lineCall({ x: f.path.at(-1)[0], z: f.path.at(-1)[2] }, { receiverSign: -1 }).in) out++;
  }
  return { net: net / n, out: out / n };
}
test('失誤率：一般擊球掛網不過多，出界也會發生', () => {
  const side = r => (r() < .5 ? -1 : 1) * (1.65 + r() * .75);
  const smash = faults('smash', [.5, 2.5, 5], r => [side(r), 0, -(3.6 + r() * 1.65)], 1.5);
  const kill = faults('kill', [.3, 1.85, 1], r => [side(r), 0, -(2.6 + r() * 1.2)], 1.5);
  const drop = faults('drop', [.5, 2.3, 5], r => [side(r), 0, -(1.1 + r() * .65)], 1.5);
  const clear = faults('clear', [.5, 2.3, 5], r => [side(r), 0, -(5.45 + r() * .76)], 1.5);
  for (const [k, f] of Object.entries({ smash, kill, drop })) assert.ok(f.net < .09, k + ' 掛網 ' + f.net);
  assert.ok(clear.out > .005 && clear.out < .08, '高遠球出界 ' + clear.out); assert.ok(smash.out > .005, '殺球出界 ' + smash.out);
  assert.ok(NET_CLEAR.smash > .1, '殺球保留過網餘裕');
});

// 精度與品質模型
import { DRAG_LENGTH, G, TURN_SPEED, shotQuality, tumbleAngle } from '../public/src/physics.js';
/** 參考解：四階 Runge–Kutta、1/7680 秒，回傳落地時的水平距離。 */
function exactRange(y, h, v) {
  const d = 1 / 7680, f = (h, v) => { const r = Math.hypot(h, v) / DRAG_LENGTH; return [-r * h, -G - r * v]; };
  for (let x = 0; ;) {
    const a = f(h, v), b = f(h + a[0] * d / 2, v + a[1] * d / 2), c = f(h + b[0] * d / 2, v + b[1] * d / 2), e = f(h + c[0] * d, v + c[1] * d);
    const nh = h + d * (a[0] + 2 * b[0] + 2 * c[0] + e[0]) / 6, nv = v + d * (a[1] + 2 * b[1] + 2 * c[1] + e[1]) / 6;
    const nx = x + d * (h + nh) / 2, ny = y + d * (v + nv) / 2;
    if (ny <= 0) return x + (nx - x) * y / (y - ny);
    [x, y, h, v] = [nx, ny, nh, nv];
  }
}
test('空氣阻力精度：240 Hz 的落點和精確解差不到 2 cm，450 km/h 的殺球也一樣', () => {
  for (const [name, y, u, w] of [['殺球', 2.7, 124, -12], ['高遠球', 2.4, 24, 20], ['吊球', 2.3, 12, 2], ['放網', 1, 4, 5.5], ['高遠發球', 1.1, 18, 22]]) {
    const r = simulate({ start: [0, y, 60], dir: [0, -1], u, w, seconds: 9, record: true }), off = 60 - r.path.at(-1)[2] - exactRange(y, u, w);
    assert.ok(Math.abs(off) < .02, `${name} 差 ${(off * 100).toFixed(1)} cm`);
  }
});
test('反求出拍：和實際飛行用同一套積分，落點誤差 < 5 cm', () => {
  for (const [kind, y, z, to] of [['clear', 2.4, 5.6, -6], ['smash', 2.6, 5, -4.2], ['drop', 2.3, 5, -1.3], ['kill', 1.9, .8, -3.2], ['save', .4, 4, -4.5], ['drop', .5, 1.5, -1.2]]) {
    const start = [.6, y, z], aim = [-1.2, 0, to], r = solveLaunch(start, aim, kind), p = simulate({ start, dir: r.dir, u: r.u, w: r.w, seconds: 8, record: true }).path.at(-1);
    assert.ok(Math.hypot(p[0] - aim[0], p[2] - aim[2]) < .05, `${kind} 差 ${Math.hypot(p[0] - aim[0], p[2] - aim[2])}`);
  }
});
test('翻轉：看飛行距離，球愈快轉正愈快；TURN_SPEED 時和時間版相同', () => {
  assert.equal(tumbleAngle(2, TURN_SPEED * .05), turnoverAngle(2, .05));
  const settle = speed => { let t = 0; for (let k = 0; k < 2; k += .001) if (Math.abs(tumbleAngle(Math.PI, speed * k)) > .3) t = k; return t; };
  assert.ok(settle(80) < .03, '殺球 ' + settle(80)); assert.ok(settle(5) > .2 && settle(5) < .6, '放網 ' + settle(5));
});
test('擊球品質：伸展、低點、跑動各影響不同部分；站穩時容錯設定沒有差別', () => {
  const at = c => shotQuality({ kind: 'clear', y: 2.3, ...c }), base = at({});
  assert.deepEqual([base.scale, base.speed, base.loft, base.yaw, base.power], [1, 1, 1, 1, 1]);
  assert.deepEqual(at({ strain: .7 }), at({ strain: 1.35 }), '站穩、舒服的球不受容錯影響');
  const reach = at({ stretch: .4 }), low = at({ y: .5 }), side = at({ speed: 3 }), back = at({ speed: 3, along: -3 }), fwd = at({ speed: 3, along: 3 });
  assert.ok(reach.power < 1 && reach.speed > reach.loft, '伸展主要影響球速');
  assert.ok(low.loft > low.speed && low.loft > low.yaw, '低點主要影響仰角');
  assert.ok(side.yaw > back.yaw, '橫向跑動較容易打歪'); assert.ok(back.loft > side.loft, '邊退邊打仰角較不穩');
  assert.ok(back.push < 0 && back.lift > 0 && fwd.push > 0 && fwd.lift < 0, '退後時球軟而高，前衝時快而平');
  for (const c of [{ stretch: .4 }, { y: .5 }, { speed: 3 }]) assert.ok(at({ ...c, strain: .7 }).scale < at(c).scale && at(c).scale < at({ ...c, strain: 1.35 }).scale);
  assert.ok(shotQuality({ kind: 'smash', y: 1.9 }).lift < shotQuality({ kind: 'smash', y: 2.3 }).lift, '擊球點低的殺球更容易掛網');
});

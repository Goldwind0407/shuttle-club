// 電腦球員的判斷：參數、反應、選球、落點，以及各強度的失誤率。固定亂數種子，結果每次相同。
import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_LEVELS, AI_STYLES, PLAYER_STRAIN, chooseShot, reaction, shotTarget, tuneLevel, wantsJumpSmash } from '../public/src/game/ai.js';
import { aimError, applyShotError, errorScale, lowContact, simulate, solveLaunch } from '../public/src/physics.js';
import { lineCall } from '../public/src/rules.js';

const seeded = (seed = 23) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const level = (key = 'normal', style = 'balanced') => tuneLevel(AI_LEVELS[key], AI_STYLES[style]);
const each = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const mean = list => list.reduce((a, b) => a + b, 0) / list.length;
/** 某球種在 n 次選球中的比例。 */
function share(L, ball, kind, n = 4000) {
  const rng = seeded();
  return mean(each(n, () => (chooseShot(L, ball, rng) === kind ? 1 : 0)));
}
const near = (value, want, tolerance, label) => assert.ok(Math.abs(value - want) < tolerance, `${label}：${value}（預期約 ${want}）`);
const HIGH = { y: 2.4, depth: 4, canKill: false, canSmash: true };

test('參數：越難跑得越快、反應越短、越少判斷錯、失誤越小', () => {
  const [easy, normal, hard] = ['easy', 'normal', 'hard'].map(k => level(k));
  for (const [a, b] of [[easy, normal], [normal, hard]]) {
    for (const k of ['speed', 'kill', 'smash', 'open', 'assist']) assert.ok(a[k] < b[k], k);
    for (const k of ['delay', 'read', 'misread', 'strain']) assert.ok(a[k] > b[k], k);
  }
  assert.ok(PLAYER_STRAIN.easy < PLAYER_STRAIN.normal && PLAYER_STRAIN.normal < PLAYER_STRAIN.hard, '玩家在輕鬆難度容錯較高');
  assert.equal(PLAYER_STRAIN.normal, 1);
});

test('單打：輕鬆和標準的對手另外放寬，困難不變，三級仍然一級比一級難', () => {
  const solo = Object.fromEntries(['easy', 'normal', 'hard'].map(k => [k, tuneLevel(AI_LEVELS[k], AI_STYLES.balanced, true)]));
  for (const k of ['easy', 'normal']) {
    const pair = level(k);
    for (const x of ['speed', 'smash', 'drop', 'open']) assert.ok(solo[k][x] < pair[x], `${k} ${x}`);
    for (const x of ['delay', 'read', 'misread']) assert.ok(solo[k][x] > pair[x], `${k} ${x}`);
    assert.ok(solo[k].width[0] < pair.width[0], k + ' 落點沒那麼靠邊');
  }
  assert.deepEqual({ ...solo.hard }, { ...level('hard') });
  for (const [a, b] of [[solo.easy, solo.normal], [solo.normal, solo.hard]]) {
    for (const x of ['speed', 'smash', 'open', 'assist']) assert.ok(a[x] < b[x], x);
    for (const x of ['delay', 'read', 'misread', 'strain']) assert.ok(a[x] > b[x], x);
  }
});

test('參數：每種強度配每種打法，機率都在 0–0.97、反應至少 0.04 秒', () => {
  for (const l of Object.keys(AI_LEVELS)) for (const s of Object.keys(AI_STYLES)) {
    const L = level(l, s);
    for (const k of ['kill', 'smash', 'drop', 'open']) assert.ok(L[k] >= 0 && L[k] <= .97, `${l}/${s} ${k}=${L[k]}`);
    assert.ok(L.delay >= .04); assert.equal(L.style, AI_STYLES[s]);
  }
  assert.equal(tuneLevel(undefined, undefined).speed, AI_LEVELS.normal.speed, '設定值無效時用標準、均衡');
});

test('選球：網前能撲就撲、高球殺、對手退後吊網前、對手壓前打深', () => {
  const L = level();
  near(share(L, { y: 1.9, depth: 3.5, canKill: true, canSmash: false }, 'kill'), L.kill, .03, '撲球');
  near(share(L, HIGH, 'smash'), L.smash, .03, '殺球');
  const back = { y: 1.6, depth: 5, canKill: false, canSmash: false };
  near(share(L, back, 'drop'), L.drop, .03, '對手在後場時吊球');
  assert.equal(share(L, { ...back, depth: 2.5 }, 'clear'), 1, '對手壓網前一定打深');
  assert.equal(share(L, { ...back, y: .8 }, 'clear'), 1, '擊球點太低只能挑高');
  near(share(L, { ...back, depth: 3.8 }, 'drop'), L.style.lift, .03, '其他情況');
});

test('選球：打不到、太低、或起跳前已決定不殺，就不會殺球', () => {
  const L = level('hard', 'attacker');
  assert.equal(share(L, { ...HIGH, canSmash: false }, 'smash'), 0);
  assert.equal(share(L, { ...HIGH, y: L.style.smashY - .01 }, 'smash'), 0);
  assert.equal(share(L, { ...HIGH, allowSmash: false }, 'smash'), 0);
});

test('打法：愛殺球型殺最多、防守型殺最少；網前型吊放最多', () => {
  const smash = Object.fromEntries(Object.keys(AI_STYLES).map(s => [s, share(level('normal', s), HIGH, 'smash')]));
  for (const s of Object.keys(smash)) {
    if (s !== 'attacker') assert.ok(smash.attacker > smash[s] + .15, 'attacker > ' + s);
    if (s !== 'defender') assert.ok(smash.defender < smash[s] - .1, 'defender < ' + s);
  }
  const mid = { y: 1.5, depth: 3.7, canKill: false, canSmash: false }, drop = s => share(level('normal', s), mid, 'drop');
  assert.ok(drop('net') > drop('balanced') + .3); assert.ok(drop('defender') < drop('balanced'));
});

test('跳殺：後場、夠高才跳，機率和一般殺球相同', () => {
  const L = level(), rng = seeded(), rate = p => mean(each(4000, () => (wantsJumpSmash(L, p, rng) ? 1 : 0)));
  near(rate({ y: 2.4, z: -4 }), L.smash, .03, '跳殺');
  assert.equal(rate({ y: 2.4, z: -1.2 }), 0, '網前不跳殺'); assert.equal(rate({ y: 1.9, z: -4 }), 0, '太低不跳殺');
});

test('反應：平均時間符合設定，吊球、殺球較難讀；發球不加時間也不會判斷錯', () => {
  const L = level(), landing = { x: 1, z: -1.5 };
  const run = (kind, serve = false) => { const rng = seeded(); return each(6000, () => reaction(L, { kind, serve, landing, side: -1 }, rng)); };
  for (const [kind, hard, wrong] of [['clear', 1, 1], ['smash', 1.3, 1.5], ['drop', 1.5, 1.5]]) {
    const list = run(kind);
    near(mean(list.map(r => r.delay)) - L.delay, L.read * hard, .006, kind + ' 額外反應時間');
    near(mean(list.map(r => (r.misread ? 1 : 0))), L.misread * wrong, .015, kind + ' 判斷錯的比例');
    assert.ok(list.every(r => r.delay >= L.delay));
  }
  assert.ok(run('lowServe', true).every(r => r.delay === L.delay && !r.misread));
});

test('判斷錯：深淺、左右都猜反，先跑錯 0.18–0.3 秒，位置在自己場內', () => {
  const L = { ...level(), misread: 1 }, rng = seeded();
  for (const side of [1, -1]) for (const [x, z] of [[2, 1.5], [-2, 5.5]]) for (let i = 0; i < 200; i++) {
    const r = reaction(L, { kind: 'clear', serve: false, landing: { x, z: side * z }, side }, rng), M = r.misread;
    assert.ok(M.left - r.delay >= .18 && M.left - r.delay <= .3);
    assert.equal(Math.sign(M.x), -Math.sign(x)); assert.equal(Math.sign(M.z), side);
    assert.equal(Math.abs(M.z) > 3.4, z < 3.4, '短球猜成深球、深球猜成短球'); assert.ok(Math.abs(M.x) <= 2.4);
  }
});

// 空檔在 x>0 那一側：離 (−2, −4) 的對手越遠越空。
const target = (L, shot, rng) => shotTarget(L, { kind: 'clear', short: false, serve: false, single: false, sign: -1, from: { y: 2, z: 5 }, serveX: 1.6, space: (x, z) => Math.hypot(x + 2, z + 4), ...shot }, rng);

test('落點：瞄準點都在界內，並依強度打向空檔', () => {
  for (const l of Object.keys(AI_LEVELS)) for (const s of Object.keys(AI_STYLES)) for (const single of [true, false]) {
    const L = level(l, s), rng = seeded();
    for (const kind of ['clear', 'smash', 'kill', 'drop', 'save']) {
      const spots = each(300, () => target(L, { kind, single, short: kind !== 'clear' }, rng));
      for (const p of spots) assert.ok(lineCall(p, { single, receiverSign: -1 }).in, `${l}/${s} ${kind} ${p.x},${p.z}`);
      if (kind !== 'save') near(mean(spots.map(p => (p.x > 0 ? 1 : 0))), L.open, .1, `${l}/${s} 打向空檔`);
    }
  }
});

test('落點：救球離網近時放短、離網遠時打中場；發球依球種', () => {
  const L = level(), rng = seeded();
  for (let i = 0; i < 200; i++) {
    assert.ok(Math.abs(target(L, { kind: 'save', short: true, from: { y: .5, z: 1.5 } }, rng).z) < 2);
    assert.ok(Math.abs(target(L, { kind: 'save', short: true, from: { y: .5, z: 4 } }, rng).z) >= 3.8);
  }
  assert.deepEqual(target(L, { kind: 'lowServe', short: true, serve: true }, rng), { x: 1.6, z: -2.24 });
  assert.equal(target(L, { kind: 'highServe', serve: true, single: true }, rng).z, -6.18);
});

/** 電腦照選球落點擊球，加上瞄準與出手偏差後的掛網率、出界率。 */
function faults(L, kind, start, { stretch, speed }, n = 350) {
  const rng = seeded(), scale = errorScale({ stretch, speed, low: lowContact(kind, start[1]), assist: L.assist, strain: L.strain });
  let net = 0, out = 0;
  for (let i = 0; i < n; i++) {
    const p = target(L, { kind, short: kind !== 'clear' }, rng), dx = p.x - start[0], dz = p.z - start[2], d = Math.hypot(dx, dz), e = aimError(kind, scale, rng);
    const aim = [p.x + (dx * e.depth - dz * e.side) / d, 0, p.z + (dz * e.depth + dx * e.side) / d];
    const s = applyShotError(solveLaunch(start, aim, kind), kind, scale, rng), f = simulate({ start, dir: s.dir, u: s.u, w: s.w, seconds: 8, record: true });
    if (f.fault === 'net') net++; else if (!lineCall({ x: f.path.at(-1)[0], z: f.path.at(-1)[2] }, { receiverSign: -1 }).in) out++;
  }
  return { net: net / n, out: out / n };
}
const SPOTS = { clear: [.5, 2.2, 5], smash: [.5, 2.5, 5], drop: [.5, 2.3, 5], kill: [.3, 1.85, 1] };

test('失誤率：電腦掛網和出界都會發生但不過多，越難掛網越少', { timeout: 60000 }, t => {
  const total = {};
  for (const l of ['easy', 'normal', 'hard']) {
    total[l] = { net: 0, out: 0 };
    for (const [kind, start] of Object.entries(SPOTS)) {
      const f = faults(level(l), kind, start, { stretch: .15, speed: 1 });
      t.diagnostic(`${l} ${kind}：掛網 ${(f.net * 100).toFixed(1)}%、出界 ${(f.out * 100).toFixed(1)}%`);
      total[l].net += f.net / 4; total[l].out += f.out / 4;
      assert.ok(f.net + f.out < .25, `${l} ${kind} 失誤太多`);
    }
  }
  const sum = k => total[k].net + total[k].out;
  // 困難打得更靠邊線，出界反而比標準多，所以只比掛網，以及困難的總失誤低於輕鬆。
  assert.ok(total.easy.net > total.normal.net && total.normal.net > total.hard.net, JSON.stringify(total));
  assert.ok(sum('hard') < sum('easy'), JSON.stringify(total));
  assert.ok(total.normal.net > .003 && total.normal.out > .003, '標準強度兩種失誤都看得到');
  assert.ok(sum('normal') < .12, '標準強度平均失誤 ' + sum('normal'));
});

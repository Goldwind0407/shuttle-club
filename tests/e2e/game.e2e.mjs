// 瀏覽器端對端測試：npm run e2e
// 實際開啟遊戲（無頭 Chrome、手機橫向尺寸），模擬玩家操作，檢查比賽、回放、觸控、課程、撲球、飛撲與教學輔助。
// 失敗時截圖存到 tests/e2e/output/。
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, launch, sleep } from './browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'output');
// 分組執行：SHARD=1/4 只跑第 1 組（共 4 組）。GitHub Actions 同時跑 4 組；沒設定就全部跑。
const [shard, shards] = (process.env.SHARD || '1/1').split('/').map(Number);
let order = 0;
const test = (...args) => { if (order++ % shards === shard - 1) nodeTest(...args); };
const strokes = ['overhead-clear', 'overhead-smash', 'overhead-drop', 'lift-fh', 'lift-bh',
  'net-fh', 'net-bh', 'serve-high', 'serve-low'];

// Exercise optional GLTFLoader channels even when the shipping model has no licensed stroke.
// These copies of idle tracks exist only in the test server's memory.
function strokeFixture(brokenClip) {
  const model = fs.readFileSync(path.resolve(here, '../../public/assets/models/player.glb'));
  const end = 20 + model.readUInt32LE(12);
  const gltf = JSON.parse(model.subarray(20, end));
  const idle = gltf.animations.find(a => a.name === 'idle');
  const hand = gltf.nodes.findIndex(n => n.name === 'RHand');
  // 夾具只放九種揮拍的替身片段；正式模型的撲球、飛撲片段也拿掉，測試才只檢查揮拍。
  gltf.animations = gltf.animations.filter(a => !strokes.includes(a.name) && !['net-kill', 'dive'].includes(a.name));
  for (const [i, name] of strokes.entries()) {
    const a = structuredClone(idle);
    const elbow = a.channels.find(c => gltf.nodes[c.target.node].name === 'RElbow');
    a.channels.push({ sampler: elbow.sampler, target: { node: hand, path: 'rotation' } });
    a.name = name;
    a.extras = { contactFrame: i + 3, fps: 30 };
    if (name === brokenClip) a.samplers[0].output = gltf.accessors.length + 1;
    gltf.animations.push(a);
  }
  const json = Buffer.from(JSON.stringify(gltf));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 32);
  json.copy(padded);
  const result = Buffer.concat([model.subarray(0, 20), padded, model.subarray(end)]);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(padded.length, 12);
  return result;
}
let server, browser;

before(async () => { server = await serve(path.resolve(here, '../../public')); try { browser = await launch(); } catch (e) { server.close(); throw e; } fs.mkdirSync(outDir, { recursive: true }); });
after(() => { browser?.close(); server?.close(); });

/** 開一個乾淨的分頁（清掉上一個測試存下的設定），跑完自動關閉；失敗時截圖。 */
async function withPage(name, opts, fn, url = server.url) {
  const page = await browser.page(opts);
  try {
    const origin = url.replace(/\/$/, '');
    await page.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
    await page.goto(url + '?debug');
    await fn(page);
    assert.deepEqual(page.errors, [], '頁面不可有未處理的錯誤');
  } catch (e) {
    await page.screenshot(path.join(outDir, name + '.png')).catch(() => {});
    throw e;
  } finally { page.close(); }
}

test('動捕：四位球員骨架獨立，跑步原地播放，回放還原腿與腳趾', { timeout: 60000 }, () => withPage('mocap', {}, async page => {
  const result = await page.eval(async () => {
    const g = __game, player = g.player;
    if (!await g.motionReady) throw Error('測試必須載入實際 GLB');
    const rigs = g.match.roster.flat().map(p => p.motion.mixer.getRoot());
    const origin = player.root.position.clone(), motion = player.motion;
    player.vel.set(0, 0, -motion.runSpeed);
    for (let i = 0; i < 30; i++) player.pose(1 / 120);
    const rate = motion.actions.get('run').timeScale, frame = g.replay.take();
    const joints = [player.legs[0].hip, player.legs[1].toe];
    const saved = joints.map(joint => joint.quaternion.clone());
    for (let i = 0; i < 16; i++) player.pose(1 / 120);
    const moving = joints.some((joint, i) => joint.quaternion.angleTo(saved[i]) > .01);
    g.replay.show(frame, frame, 0);
    return {
      clips: [...motion.actions.keys(), ...motion.strokeClips.keys()].sort(), rate, moving,
      clones: new Set(rigs.map(rig => rig.getObjectByName('LHip'))).size,
      displacement: origin.distanceTo(player.root.position),
      restored: joints.every((joint, i) => Math.abs(joint.quaternion.dot(saved[i])) > .99999)
    };
  });
  assert.deepEqual(result.clips, ['dive', 'idle', 'lift-bh', 'lift-fh', 'lunge', 'net-bh', 'net-fh', 'net-kill', 'overhead-clear', 'overhead-drop', 'overhead-smash', 'ready', 'run', 'serve-high', 'serve-low', 'split-step']);
  assert.equal(result.clones, 4);
  assert.equal(result.displacement, 0);
  assert.equal(result.rate, 1);
  assert.ok(result.moving && result.restored);
}));

test('揮拍分層、接觸影格、IK 與回放（844×390）', { timeout: 60000 }, async () => {
  const root = path.resolve(here, '../../public');
  const fixture = await serve(root, new Map([['/assets/models/player.glb', strokeFixture()]]));
  try {
    await withPage('stroke-contact', { width: 844, height: 390 }, async page => {
      const result = await page.eval(async () => {
        const g = __game, p = g.player;
        if (!await g.motionReady) throw Error('Fixture GLB failed to load');
        g.renderer.setAnimationLoop(null);
        const quality = document.getElementById('quality');
        quality.value = 'eco';
        quality.onchange();
        const cases = [
          ['clear', 1.8, 4, .25], ['smash', 1.85, 4, .25], ['drop', 1.7, 4, .25],
          ['clear', .87, 2, .25], ['clear', .87, 2, -.2],
          ['drop', 1.1, 2, .25], ['drop', 1.1, 2, -.2],
          ['highServe', 1.04, 4, .25], ['lowServe', 1.04, 4, -.2]
        ];
        return cases.map(([kind, height, z, x]) => {
          p.reset(z);
          const point = p.root.position.clone().set(x, height, z - .33);
          const arm = p.arms[1], joints = [arm, arm.userData.elbow, p.racket];
          p.swing(kind, point);
          const hit = p.strokeDur * .43;
          p.pose(hit - 1 / 60);
          const previous = joints.map(n => n.quaternion.clone());
          p.pose(1 / 60);
          const naturalTime = p.motion.strokeSample.time;
          // Restore the preceding game frame, then take impact()'s direct seek path.
          p.stroke = p.strokeDur - hit + 1 / 60;
          p.pose(0);
          p.impact(kind, point);
          const sample = p.motion.strokeSample;
          const snap = joints.map((n, i) => n.quaternion.angleTo(previous[i]));
          const distance = p.racket.localToWorld(point.clone().set(0, .54, 0)).distanceTo(point);
          const saved = joints.map(n => n.quaternion.clone()), frame = g.replay.take();
          for (const joint of joints) joint.rotation.set(.7, -.9, .4);
          g.replay.show(frame, frame, 0);
          return { name: sample.clip.name, naturalTime, time: sample.time, snap, distance,
            marker: sample.marker.contactFrame / sample.marker.fps,
            restored: joints.every((n, i) => n.quaternion.angleTo(saved[i]) < .001) };
        });
      });
      assert.deepEqual(result.map(r => r.name), strokes);
      for (const r of result) {
        assert.ok(Math.abs(r.time - r.marker) < 1 / 60 && Math.abs(r.naturalTime - r.marker) < 1 / 60, JSON.stringify(r));
        assert.ok(r.distance < .12 && r.snap.every(angle => angle < .6) && r.restored, JSON.stringify(r));
      }
    }, fixture.url);
  } finally { fixture.close(); }
});

test('正式 GLB：九種揮拍都使用實拍片段，接觸影格、拍面位置與回放正確', { timeout: 60000 }, () =>
  withPage('shipping-strokes', { width: 844, height: 390 }, async page => {
    const poses = await page.eval(async () => {
      const g = __game, p = g.player;
      if (!await g.motionReady) throw Error('Missing shipping model');
      // [球種, 球的 x, 高度, 球的 z, 球員 z]；x 為負＝反手側
      const cases = [['drop', .25, 1.08, 1.65, 2], ['lowServe', -.2, 1.04, 1.65, 2], ['clear', .25, .86, 1.65, 2], ['clear', .25, 1.8, 1.65, 2], ['smash', .25, 1.8, 1.65, 2],
        ['drop', .25, 1.9, 4.2, 4.6], ['clear', -.3, .86, 1.65, 2], ['drop', -.3, 1.08, 1.65, 2], ['highServe', .2, 1.0, 1.65, 2]];
      return [1 / 60, .04, .12].flatMap(lead => cases.map(([shot, x, y, z, at]) => {
        p.reset(at);
        const target = p.root.position.clone().set(x, y, z);
        p.swing(shot, target);
        p.pose(Math.max(0, p.strokeDur * .43 - lead));
        const joints = [p.arms[1], p.arms[1].userData.elbow, p.racket];
        const previous = joints.map(n => n.quaternion.clone());
        p.impact(shot, target);
        const sample = p.motion.strokeSample;
        const error = sample ? Math.abs(sample.time - sample.marker.contactFrame / sample.marker.fps) : 0;
        const snap = Math.max(...joints.map((n, i) => n.quaternion.angleTo(previous[i])));
        const saved = joints.map(n => n.quaternion.clone()), frame = g.replay.take();
        const distance = p.racket.localToWorld(target.clone().set(0, .54, 0)).distanceTo(target);
        p.pose(.08);
        g.replay.show(frame, frame, 0);
        return { clip: sample?.clip.name ?? null, error,
          distance, snap, restored: joints.every((n, i) => n.quaternion.angleTo(saved[i]) < .001) };
      }));
    });
    const clips = ['net-fh', 'serve-low', 'lift-fh', 'overhead-clear', 'overhead-smash', 'overhead-drop', 'lift-bh', 'net-bh', 'serve-high'];
    assert.deepEqual(poses.map(p => p.clip), [...clips, ...clips, ...clips]);
    for (const p of poses) assert.ok(p.error < 1 / 60 && p.snap < .6 && p.distance < .12 && p.restored, JSON.stringify(p));
  }));

test('選用揮拍片段的損壞軌道不影響其餘片段', { timeout: 60000 }, async () => {
  const fixture = await serve(path.resolve(here, '../../public'), new Map([['/assets/models/player.glb', strokeFixture('net-bh')]]));
  try {
    await withPage('damaged-stroke', {}, async page => {
      const names = await page.eval(async () => {
        if (!await __game.motionReady) throw Error('One optional stroke disabled the whole asset');
        return [...__game.player.motion.strokeClips.keys()].sort();
      });
      assert.deepEqual(names, strokes.filter(name => name !== 'net-bh').sort());
    }, fixture.url);
  } finally { fixture.close(); }
});

test('載入：沒有錯誤訊息，雙指縮放已鎖定', { timeout: 60000 }, () => withPage('boot', {}, async page => {
  const r = await page.eval(() => ({ error: document.getElementById('error').textContent, viewport: document.querySelector('meta[name=viewport]').content, state: __game.state }));
  assert.equal(r.error, '');
  assert.match(r.viewport, /user-scalable=no/);
  assert.match(r.viewport, /maximum-scale=1/);
  assert.equal(r.state, 'free');
}));

test('自動回放：精彩球會播，普通球和關閉時不播', { timeout: 60000 }, () => withPage('autoreplay', {}, async page => {
  const r = await page.eval(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms)), g = __game, m = g.match, $ = id => document.getElementById(id);
    const out = { initial: $('autoReplay').value };
    $('match').click(); $('toast').hidden = true;
    for (let i = 0; i < 400 && !(m.ball.points && g.replay.frames.length >= 10); i++) { if (m.ready) m.input(false); await sleep(50); }
    // 直接指定這一分怎麼結束，走真正的得分流程，看回放有沒有開始。
    const point = (mode, hits, lastKind, fault = false, since = 9) => {
      $('autoReplay').value = mode;
      Object.assign(m, { hits, lastKind, sinceReplay: since, lastSave: -Infinity, over: .001, overInfo: { winner: 0, fault, info: '' } });
      m.ball.netCord = false;
      m.pointPause(.01);
      const played = g.replay.playing;
      // 第一次的說明不能擋住回放，結束後才出現。
      if (played && !out.note) { out.note = [$('toast').hidden]; $('replayExit').click(); out.note.push(/自動回放/.test($('toast').textContent) && !$('toast').hidden); }
      else if (played) $('replayExit').click();
      // 離開回放後補一段畫面，下一分才有東西可播。
      g.replay.frames = g.replay.last.slice();
      return played;
    };
    out.long = point('highlight', 22, 'clear');
    out.again = [m.sinceReplay, point('highlight', 22, 'clear', false, m.sinceReplay)];
    out.smash = point('highlight', 9, 'smash');
    out.plain = point('highlight', 13, 'clear');
    out.fault = point('highlight', 9, 'smash', true);
    out.all = point('all', 2, 'clear');
    out.off = point('off', 20, 'smash');
    return out;
  });
  assert.deepEqual(r, { initial: 'highlight', note: [true, true], long: true, again: [0, false], smash: true, plain: false, fault: false, all: true, off: false });
}));

test('碰網的羽毛不會穿過球網或瞬間翻轉', { timeout: 60000 }, () => withPage('netcord', {}, async page => {
  const r = await page.eval(async () => {
    const THREE = await import('three'), { netTop } = await import('./src/physics.js');
    const g = __game, B = g.match.ball, V = THREE.Vector3, S = B.model.scale.x;
    g.renderer.setAnimationLoop(null);
    // 固定亂數、每類 400 球：少見的角度（貼網直落、落在網邊）也抽得到，而且每次結果都一樣。
    let x = 4321; Math.random = () => (x = (x * 16807) % 2147483647) / 2147483647;
    const out = {}, each = 400;
    for (let n = 0; n < 60000; n++) {
      const smash = n % 2 === 1, kind = smash ? 'smash' : 'drop';
      B.launch(new V(Math.random() * 3 - 1.5, smash ? 2.5 : .6 + Math.random(), 1 + Math.random() * 4.5),
        new V(Math.random() * 3 - 1.5, 0, smash ? -4 : -1.3), !smash, kind, g.player);
      const type = B.netCord ? 'cord' : B.fault === 'net' ? 'net' : null;
      if (!type) continue;
      const o = out[type + '-' + kind] ??= { n: 0, through: 0, jump: 0 };
      if (o.n >= each) { if (Object.keys(out).length === 4 && Object.values(out).every(x => x.n >= each)) break; continue; }
      o.n++;
      let prev = null;
      for (let i = Math.round(B.turn.net.tau * 240) - 20, end = i + 80; i < end; i++) {
        B.poseAt(B, i / 240);
        const q = B.model.quaternion.clone(), at = B.model.position;
        if (prev) o.jump = Math.max(o.jump, q.angleTo(prev) * 57.3);
        prev = q;
        // 裙口一圈到球頭：掛網不可伸到對面，擦網越過網面的那一段不可低於網帶上緣。
        for (let h = 0; h <= 8; h += 4) for (let a = 0; a < 16; a += 2) {
          const rad = .01 + .022 * h / 8, w = new V(Math.cos(a * Math.PI / 8) * rad, .011 + .064 * h / 8, Math.sin(a * Math.PI / 8) * rad)
            .multiplyScalar(S).applyQuaternion(q).add(at), low = netTop(w.x) - w.y;
          if (low > 0 && (type === 'net' || Math.abs(w.z) < .006)) o.through = Math.max(o.through, type === 'net' ? -w.z : low);
        }
      }
    }
    return out;
  });
  assert.deepEqual(Object.keys(r).sort(), ['cord-drop', 'cord-smash', 'net-drop', 'net-smash']);
  for (const [k, o] of Object.entries(r)) {
    assert.equal(o.n, 400, k + ' 取樣數');
    assert.ok(o.through < .025, `${k} 羽毛穿過球網 ${(o.through * 100).toFixed(1)} cm`);
    assert.ok(o.jump < 15, `${k} 羽毛一步轉了 ${o.jump.toFixed(0)}°`);
  }
}));

test('拍面朝向：擊球時拍面大致正對出球方向；球路不受幀率影響', { timeout: 60000 }, () => withPage('racket-face', {}, async page => {
  const r = await page.eval(async () => {
    const THREE = await import('three'), g = __game, m = g.match, me = g.player, B = m.ball, V = THREE.Vector3, $ = id => document.getElementById(id);
    await g.motionReady; g.renderer.setAnimationLoop(null);
    let s = 4321; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647;
    $('autoReplay').value = 'off'; $('format').value = 'single'; $('format').dispatchEvent(new Event('change'));
    const face = {}, hit = m.hit.bind(m);
    m.hit = (h, short, serve = false, kind = short ? 'drop' : 'clear') => {
      hit(h, short, serve, kind);
      if (h.dive) return;
      const n = new V(0, 0, 1).applyQuaternion(h.racket.getWorldQuaternion(new THREE.Quaternion())), out = B.points[1].clone().sub(B.points[0]).normalize();
      (face[serve ? 'serve' : m.lastKind] ??= []).push(Math.acos(Math.min(1, Math.abs(n.dot(out)))) * 57.3);
    };
    g.reset(); g.transition('rally'); m.start();
    for (let i = 0; i < 120 * 90 && g.state === 'rally'; i++) {
      if (m.ready && m.server === 0 && !m.serveIn) m.input(false);
      if (!m.ready && m.routeGoal) me.target = m.routeGoal.clone();
      if (!m.ready && !m.over && m.receiving === 0 && m.receiver === me && !m.pending && m.canPlay('clear')) m.input(m.canPlay('smash') ? 'smash' : i % 3 === 0);
      g.update(1 / 120, 1 / 120, false);
    }
    const mid = a => a.sort((x, y) => x - y)[a.length >> 1], out = { n: face.smash.length, smash: mid(face.smash), all: mid(Object.values(face).flat()) };
    // 同一球用不同幀率（含忽快忽慢）播到同一時刻，位置和羽毛朝向都要相同。
    const run = step => {
      s = 99; B.launch(new V(.3, .9, 3), new V(-1, 0, -5.6), false, 'clear', null);
      for (let t = 0, k = 0; t < .9 - 1e-9; k++) { const dt = Math.min(step(k), .9 - t); B.update(dt); t += dt; }
      return [B.model.position.clone(), B.model.quaternion.clone()];
    };
    const [p0, q0] = run(() => 1 / 120);
    out.drift = Math.max(...[() => 1 / 24, () => 1 / 30, () => 1 / 60, () => 1 / 144, k => [.004, .05, .011, .09][k % 4]].map(f => { const [p, q] = run(f); return Math.max(p.distanceTo(p0), q.angleTo(q0)); }));
    return out;
  });
  assert.ok(r.n >= 5, '殺球次數 ' + r.n);
  assert.ok(r.smash < 25, '殺球拍面偏差中位數 ' + r.smash.toFixed(0) + '°'); assert.ok(r.all < 35, '全部球種 ' + r.all.toFixed(0) + '°');
  assert.ok(r.drift < 1e-4, '不同幀率的差異 ' + r.drift);
}));

test('回放鏡頭：近拍不顯示高度線，落點圈顏色正確，不被球員擋住', { timeout: 60000 }, () => withPage('replay-camera', {}, async page => {
  const r = await page.eval(async () => {
    const THREE = await import('three'), { LANDING_COLOR } = await import('./src/game/replay.js');
    const sleep = ms => new Promise(r => setTimeout(r, ms)), g = __game, m = g.match, R = g.replay, V = THREE.Vector3, $ = id => document.getElementById(id);
    $('autoReplay').value = 'all';
    $('match').click();
    for (let i = 0; i < 400 && !(m.ball.points && R.frames.length >= 10); i++) { if (m.ready) m.input(false); await sleep(50); }
    g.renderer.setAnimationLoop(null);
    const seen = () => m.ball.stem.layers.test(R.camera.layers), out = {};
    // 球落在接球員腳邊，球員站在預設機位和落點之間。
    const pos = new V(-3.11, 0, -5.9), land = inside => {
      R.landing = { t: R.clock, pos, call: { in: inside, net: false, margin: inside ? .1 : -.1 } };
      for (const f of R.frames) f.players[2].pos.set(-3, 0, -6);
      Object.assign(m, { over: .001, overInfo: { winner: 0, fault: false, info: '' } });
      m.pointPause(.01);
    };
    for (const inside of [true, false]) {
      land(inside);
      $('replayAngle').value = 'landing';
      R.snap = true; R.paused = true; R.cursor = R.last.at(-1).t; R.renderFrame(0);
      const eye = R.camera.position, p = R.last.at(-1).players[2].pos, d = pos.clone().sub(eye).setY(0), e = p.clone().sub(eye).setY(0),
        u = Math.min(1, e.dot(d) / d.lengthSq());
      out[inside ? 'in' : 'out'] = {
        color: R.landMark.material.color.getHex() === LANDING_COLOR[inside ? 'in' : 'out'], shown: R.landMark.visible, stem: seen(),
        clear: u === 1 || e.distanceTo(d.clone().multiplyScalar(u)) >= .4,
      };
      $('replayAngle').value = 'broadcast'; R.renderFrame(0);
      out.wide = seen();
      $('replayAngle').value = 'landing'; R.renderFrame(0);
      $('replayExit').click();
      out.after = seen();
      R.frames = R.last.slice();
    }
    $('replayAngle').value = 'auto';
    return out;
  });
  const ok = { color: true, shown: true, stem: false, clear: true };
  assert.deepEqual(r, { in: ok, wide: true, after: true, out: ok });
}));

test('比賽：打完數分，慢動作回放有軌跡與落點', { timeout: 120000 }, () => withPage('match', {}, async page => {
  const r = await page.eval(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms)), g = __game;
    document.getElementById('pointsTarget').value = '5';
    // 不開「純跑位」：純跑位會自動回每一球，一分常打幾十拍、時間不固定。本測試只檢查比賽流程與回放，
    // 讓測試玩家不回球，每分幾拍內結束；擊球與 IK 由電腦球員的揮拍檢查。
    document.getElementById('footworkOnly').checked = false;
    document.getElementById('autoReplay').value = 'all';
    document.getElementById('match').click();
    const out = { replays: 0, frames: 0, landing: false, ik: false, stem: false };
    const t0 = performance.now();
    while (performance.now() - t0 < 80000 && g.state === 'rally' && g.match.score[0] + g.match.score[1] < 3) {
      const m = g.match;
      if (g.replay.playing) { out.replays++; out.frames = Math.max(out.frames, g.replay.last.length); out.landing ||= !!g.replay.lastLanding; document.getElementById('replayExit').click(); }
      else if (m.ready) m.input(false);
      else if (m.receiver === g.player && m.routeGoal) g.player.target = m.routeGoal.clone(); else if (m.support) g.player.target = m.support.clone();
      for (const p of m.teams.flat()) if (p.contactTarget && p.stroke > 0) out.ik = true;
      if (m.ball.model.visible && m.ball.model.position.y > .5 && m.ball.stem.visible) out.stem = true;
      await sleep(50);
    }
    out.points = g.match.score[0] + g.match.score[1];
    return out;
  });
  assert.ok(r.points >= 3, '至少打完 3 分，實際 ' + r.points);
  assert.ok(r.replays >= 1, '有自動回放');
  assert.ok(r.frames > 100, '回放有錄到足夠畫面：' + r.frames);
  assert.ok(r.landing, '回放有落點（鷹眼）');
  assert.ok(r.ik, '擊球時手臂有朝球伸出');
  assert.ok(r.stem, '球在空中時顯示高度輔助線');
}));

test('手機觸控：換視角、開關選單後畫面不會卡住，搖桿可移動', { timeout: 60000 }, () => withPage('touch', { width: 844, height: 390 }, async page => {
  const frame = () => page.eval('__game.renderer.info.render.frame');
  const x0 = await page.eval('__game.player.root.position.x');
  for (const step of ['#padView', '#padView', '#padMenu', '#padMenu']) {
    const before = await frame(); await page.tap(step); await new Promise(r => setTimeout(r, 300));
    assert.ok(await frame() > before, '點 ' + step + ' 後畫面仍在更新');
  }
  assert.equal(await page.eval('document.body.classList.contains("landscape-menu")'), false, '選單已關閉');
  await page.stick(60, 0, 700);
  const x1 = await page.eval('__game.player.root.position.x');
  assert.ok(Math.abs(x1 - x0) > .3, '推搖桿後球員有移動：' + x0.toFixed(2) + ' → ' + x1.toFixed(2));
}));

// 開啟課程並跳過示範，等到演練送球階段。
const openLesson = async (course, index) => {
  const sleep = ms => new Promise(r => setTimeout(r, ms)), g = __game, L = g.lesson;
  document.querySelector('[data-tab=lessonPanel]').click();
  document.getElementById('course').value = course; g.reset(); g.transition('lesson'); L.index = index; L.load();
  const t0 = performance.now();
  while (L.playing && performance.now() - t0 < 50000) await sleep(100);
  L.action();
  while (!['feed', 'passed', 'failed'].includes(L.phase) && performance.now() - t0 < 60000) { if (L.phase === 'serve') L.serveBall(L.item.serve); await sleep(40); }
  return L.phase;
};

test('課程演練：雙打與單打情境可純跑位通過', { timeout: 150000 }, () => withPage('lessons', {}, async page => {
  for (const [course, index] of [['double', 0], ['double', 1], ['single', 1]]) {
    const r = await page.eval(async (course, index, open) => {
      const sleep = ms => new Promise(r => setTimeout(r, ms)), g = __game, L = g.lesson;
      document.getElementById('footworkOnly').checked = true;
      await eval('(' + open + ')')(course, index);
      const t0 = performance.now();
      while (performance.now() - t0 < 15000 && !['passed', 'failed'].includes(L.phase)) {
        if (L.phase === 'feed') g.player.target = new g.player.root.position.constructor(L.item.zone[0], 0, L.item.zone[1]);
        await sleep(80);
      }
      return { phase: L.phase, title: L.item.title, feedback: document.getElementById('feedback').textContent };
    }, course, index, openLesson.toString());
    assert.equal(r.phase, 'passed', `${course} #${index}「${r.title}」：${r.feedback}`);
  }
}));

test('撲球：網前高球按殺球鍵會向前撲出並下壓過網', { timeout: 90000 }, () => withPage('netkill', {}, async page => {
  const r = await page.eval(async open => {
    const sleep = ms => new Promise(r => setTimeout(r, ms)), g = __game, L = g.lesson;
    document.getElementById('footworkOnly').checked = false;
    const phase = await eval('(' + open + ')')('single', 7);
    if (phase !== 'feed') return { phase, why: '沒進入送球階段' };
    const z = L.item.zone; g.player.target = new g.player.root.position.constructor(z[0], 0, z[1]);
    let t0 = performance.now();
    while (L.phase === 'feed' && !g.match.canPlay('kill', g.player) && performance.now() - t0 < 10000) await sleep(10);
    L.input('smash');
    let pounce = 0; t0 = performance.now();
    while (performance.now() - t0 < 3000 && !['passed', 'failed'].includes(L.phase)) { pounce = Math.max(pounce, g.player.pounce || 0); await sleep(20); }
    return { phase: L.phase, pounce, title: L.item.title, feedback: document.getElementById('feedback').textContent };
  }, openLesson.toString());
  assert.ok(r.pounce > 0, '有撲出動作');
  assert.equal(r.phase, 'passed', `「${r.title}」：${r.feedback || r.why}`);
}));

test('飛撲：倒地向前滑出約 2 m，之後自己起身', { timeout: 30000 }, () => withPage('dive', {}, async page => {
  const r = await page.eval(async () => {
    // 直接推進遊戲時間（最多 4 秒），結果不受電腦快慢影響
    const g = __game, p = g.player; await g.motionReady; g.renderer.setAnimationLoop(null);
    const step = () => g.update(1 / 120, 1 / 120, false);
    p.reset(4, -.8); for (let i = 0; i < 24; i++) step();
    const x0 = p.root.position.x; p.startDive(p.root.position.clone().add(new p.root.position.constructor(2, 0, 0)));
    let pitch = 0;
    for (let i = 0; p.dive && i < 480; i++) { step(); pitch = Math.max(pitch, Math.abs(p.pelvisRig.rotation.x)); }
    return { pitch, moved: p.root.position.x - x0, stillDiving: !!p.dive };
  });
  assert.ok(r.pitch > 1.0, '身體有前傾倒地：' + r.pitch.toFixed(2) + ' rad');
  assert.ok(r.moved > 1.2 && r.moved < 3, '滑行距離約 2 m：' + r.moved.toFixed(2));
  assert.equal(r.stillDiving, false, '飛撲後會起身');
}));

test('時機回饋：太早按顯示「太早」，球到再按顯示準／早／晚；可關閉高度輔助線', { timeout: 90000 }, () => withPage('timing', {}, async page => {
  const r = await page.eval(async open => {
    const sleep = ms => new Promise(r => setTimeout(r, ms)), g = __game, L = g.lesson, m = g.match;
    const level = document.getElementById('assistLevel'); level.value = 'simulation'; level.dispatchEvent(new Event('change'));
    document.getElementById('footworkOnly').checked = false;
    const titles = [];
    // 兩次按鍵都掛在遊戲更新上，畫面慢也不會錯過時機：
    // 一送球就按（球還在遠處，應提示「太早」）；球進入可擊範圍後第 4 個物理步（約 0.03 秒）再按。
    const update = g.update; let started = false, inside = 0, stemOn = false;
    g.update = function (...args) {
      update.apply(this, args);
      // 每個物理步都記：畫面慢時一幀會補跑多步，兩個提示可能落在同一幀。
      const title = document.querySelector('#timingChip strong').textContent; if (title && title !== titles.at(-1)) titles.push(title);
      if (L.phase !== 'feed' || L.playing) return;
      const kind = L.required === 'kill' ? 'smash' : L.required;
      if (!started) { started = true; g.player.target = new g.player.root.position.constructor(L.item.zone[0], 0, L.item.zone[1]); L.input(kind); }
      else if (m.canPlay('clear', g.player) && ++inside === 4) L.input(kind);
      stemOn ||= m.ball.stem.visible;
    };
    const phase = await eval('(' + open + ')')('double', 0);
    if (!started) return { phase };
    const t0 = performance.now();
    while (performance.now() - t0 < 20000 && titles.length < 2) await sleep(20);
    delete g.update;
    const box = document.getElementById('heightGuide'); box.checked = false; box.dispatchEvent(new Event('change'));
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); // 等畫面真的重畫，不用固定秒數：慢機器一格可能超過 0.15 秒
    return { phase: L.phase, titles, stemOn, stemOff: !m.ball.stem.visible || !m.ball.model.visible };
  }, openLesson.toString());
  assert.equal(r.phase !== undefined, true);
  assert.ok(r.stemOn, '送球時顯示高度輔助線');
  assert.ok(r.stemOff, '關閉設定後隱藏高度輔助線');
  assert.match(r.titles[0] || '', /^太早/, '第一下應提示太早，實際：' + JSON.stringify(r.titles));
  assert.match(r.titles[1] || '', /^(準|早|晚)/, '第二下應提示時機，實際：' + JSON.stringify(r.titles));
}));

test('正手挑高隨揮限制前傾，雙臂與拍面沿原本的世界座標軌跡移動', { timeout: 60000 }, () => withPage('lift-posture', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game;
    if (!await g.motionReady) throw Error('Missing shipping model');
    g.renderer.setAnimationLoop(null);
    const p = g.player, up = p.root.position.clone().set(0, 1, 0);
    const joints = p.arms.flatMap(arm => [arm, arm.userData.elbow]).concat(p.racket);
    const points = () => joints.map(j => j.getWorldPosition(up.clone()))
      .concat(p.racket.localToWorld(up.clone().set(0, .54, 0)));
    let pitch = 0, error = 0, corrected = 0;
    p.reset(2);
    p.swing('clear', up.clone().set(.25, .86, 1.65));
    while (p.stroke > 0) {
      p.pose(1 / 120);
      if (!p.motion.liftFrame.active) continue;
      corrected++;
      const vertical = up.clone().applyQuaternion(p.upperBody.getWorldQuaternion(p.upperBody.quaternion.clone()).invert());
      pitch = Math.max(pitch, Math.atan2(vertical.z, vertical.y) * 180 / Math.PI);
      const displayed = points();
      p.motion.restoreLiftFrame();
      points().forEach((point, i) => { error = Math.max(error, point.distanceTo(displayed[i])); });
      p.motion.correctLiftTorso();
    }
    return { pitch, error, corrected };
  });
  assert.ok(r.corrected > 5 && r.pitch <= 45.01 && r.error < 1e-6, JSON.stringify(r));
}));

test('揮拍連續：各球種整段揮拍中，持拍手每幀轉動 ≤ 0.65 rad（不可單幀翻轉）', { timeout: 60000 }, () => withPage('stroke-continuity', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game; await g.motionReady; g.renderer.setAnimationLoop(null);
    const p = g.player, V = p.root.position.constructor, out = {};
    for (const [name, kind, c, z] of [['放網', 'drop', [.45, .95, 1.0], 2.2], ['挑高', 'clear', [.5, .55, 1.6], 2.2], ['高遠', 'clear', [.3, 2.5, 3.6], 3.6], ['殺球', 'smash', [.2, 2.6, 3.4], 3.6], ['吊球', 'drop', [-.3, 2.4, 3.5], 3.6]]) {
      p.reset(z, 0); for (let i = 0; i < 30; i++) p.update(1 / 120, new Set());
      p.swing(kind, new V(...c));
      const joints = [p.arms[1], p.arms[1].userData.elbow, p.racket], prev = joints.map(j => j.quaternion.clone());
      let max = 0;
      for (let i = 0; i < Math.round(p.strokeDur * 120) + 12; i++) {
        p.update(1 / 120, new Set());
        joints.forEach((j, k) => { max = Math.max(max, j.quaternion.angleTo(prev[k])); prev[k].copy(j.quaternion); });
      }
      out[name] = +max.toFixed(3);
    }
    return out;
  });
  for (const [name, max] of Object.entries(r)) assert.ok(max <= .65, `${name}：持拍手單幀轉動 ${max} rad`);
}));

test('動作：後退側身、側移步伐膝蓋朝前不交叉、拍子舉在身前、頭追球、高球準備與發球連續', { timeout: 60000 }, () => withPage('motion-life', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game; await g.motionReady; g.renderer.setAnimationLoop(null); g.reset(); g.state = 'rally';
    const p = g.player, V = p.root.position.constructor, Q = p.root.quaternion.constructor, none = new Set(), out = {};
    for (const q of g.match.teams.flat()) if (q !== p) q.root.position.set(9, 0, 9);
    const step = n => { for (let i = 0; i < n; i++) p.update(1 / 120, none); };
    // 1. 往八個方向移動：膝蓋（相對身體）不往後折、左右腳不交叉、踩地的腳不滑
    out.moves = [];
    for (const [dx, dz] of [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]) {
      p.reset(3.6, 0); step(30); const n = Math.hypot(dx, dz); p.target = new V(dx / n * 2.2, 0, 3.6 + dz / n * 2.2);
      let kneeBack = 0, gap = 9, slide = 0, turn = 0;
      for (let i = 0; i < 110; i++) {
        step(1); p.root.updateMatrixWorld(true);
        const h = p.visualYaw, f = new V(-Math.sin(h), 0, -Math.cos(h)), rt = new V(Math.cos(h), 0, -Math.sin(h));
        const leg = p.legs.map(l => ({ hip: l.hip.getWorldPosition(new V()), knee: l.knee.getWorldPosition(new V()), foot: l.shoe.getWorldPosition(new V()) }));
        for (const l of leg) kneeBack = Math.min(kneeBack, l.knee.clone().sub(l.hip.clone().lerp(l.foot, .5)).dot(f));
        if (p.motion.legMocap < .02) {
          gap = Math.min(gap, leg[1].foot.clone().sub(leg[0].foot).dot(rt));
          p.footwork.feet.forEach((ft, j) => { if (!ft.swing) slide = Math.max(slide, Math.hypot(leg[j].foot.x - ft.pos.x, leg[j].foot.z - ft.pos.z)); });
        }
        turn = Math.min(turn, p.visualYaw);
      }
      out.moves.push({ dir: [dx, dz], kneeBack: +kneeBack.toFixed(3), gap: +gap.toFixed(3), slide: +slide.toFixed(3), turn: +turn.toFixed(2) });
    }
    // 2. 比賽中待機：拍頭舉在胸口以上；頭轉向左前上方的球
    p.reset(3.6, 0); const ball = g.match.ball.model; ball.visible = true; ball.position.set(-2, 3, 1); step(90); p.root.updateMatrixWorld(true);
    out.racketTip = +p.racket.localToWorld(new V(0, .54, 0)).y.toFixed(2);
    const eye = p.head.getWorldPosition(new V()), look = new V(0, 0, -1).applyQuaternion(p.head.getWorldQuaternion(new Q())), want = ball.position.clone().sub(eye).normalize();
    out.lookError = +look.angleTo(want).toFixed(2);
    // 3. 頭頂高球準備：側身、左手舉高、拍頭高過頭；接著揮拍，持拍手每幀轉動不超過 0.65 rad
    p.reset(5, 0); step(30); const contact = new V(.3, 2.4, 4.9); p.expect = { point: contact, left: .9 }; step(Math.round(.75 * 120)); p.root.updateMatrixWorld(true);
    out.prepW = +p.prepW.toFixed(2); out.leftHand = +p.arms[0].userData.elbow.localToWorld(new V(0, -.17, -.12)).y.toFixed(2);
    out.prepTip = +p.racket.localToWorld(new V(0, .54, 0)).y.toFixed(2); out.prepYaw = +p.visualYaw.toFixed(2);
    const held = () => [p.arms[1], p.arms[1].userData.elbow, p.racket].map(j => j.quaternion.clone());
    let prev = held(), pop = 0; p.swing('smash', contact);
    for (let i = 0; i < 90; i++) { step(1); const q = held(); q.forEach((x, k) => pop = Math.max(pop, x.angleTo(prev[k]))); prev = q; }
    out.swingPop = +pop.toFixed(3); out.start = p.strokeStart;
    // 4. 發球：準備姿勢與發球動作連續
    p.reset(2.5, .5); p.servePrep = 'highServe'; step(60); prev = held(); pop = 0; p.swing('highServe', new V(.7, .95, 2.2));
    for (let i = 0; i < 80; i++) { step(1); const q = held(); q.forEach((x, k) => pop = Math.max(pop, x.angleTo(prev[k]))); prev = q; }
    out.servePop = +pop.toFixed(3);
    return out;
  });
  for (const m of r.moves) {
    assert.ok(m.kneeBack > -.03, `膝蓋不可往後折：${JSON.stringify(m)}`);
    assert.ok(m.gap > .08, `左右腳不可交叉：${JSON.stringify(m)}`);
    assert.ok(m.slide < .03, `踩地的腳不可滑動：${JSON.stringify(m)}`);
  }
  assert.ok(r.moves.find(m => m.dir[0] === 0 && m.dir[1] === 1).turn < -.8, '往後場退要側身（左肩對網）：' + JSON.stringify(r.moves));
  assert.ok(r.racketTip > 1.3, '比賽中拍頭要舉在胸口以上：' + r.racketTip);
  assert.ok(r.lookError < .35, '頭要轉向羽球：' + r.lookError);
  assert.ok(r.prepW > .8 && r.leftHand > 1.3 && r.prepTip > 1.9 && r.prepYaw < -.3, '頭頂球準備：' + JSON.stringify(r));
  assert.ok(r.start > .1 && r.swingPop <= .65, '揮拍接續準備動作、不可單幀翻轉：' + JSON.stringify(r));
  assert.ok(r.servePop <= .65, '發球準備與發球要連續：' + r.servePop);
}));

test('揮拍不是點一下：時機剛好時先前揮再擊球、不多揮空；發球有引拍；回放揮拍時 120 Hz', { timeout: 90000 }, () => withPage('swing-lead', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game; await g.motionReady; g.renderer.setAnimationLoop(null); window.confirm = () => true;
    const el = id => document.getElementById(id); el('autoReplay').checked = false; el('format').value = 'single'; el('aiLevel').value = 'normal'; el('pointsTarget').value = '21';
    let seed = 9001; Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // 固定來球，結果每次相同
    g.reset(); g.transition('rally'); g.match.start();
    const m = g.match, me = g.player, V = me.root.position.constructor, out = { swings: [], serve: null };
    // 拍頭相對身體走過的路徑長（公尺）：每一幀都要真的在畫面上移動，不靠姿勢瞬間跳動。
    const tip = () => { me.root.updateMatrixWorld(true); return me.racket.localToWorld(new V(0, .54, 0)).sub(me.root.position); };
    let inRange = 0;
    for (let i = 0; i < 120 * 200 && out.swings.length < 30; i++) {
      if (m.ready && m.server === 0 && !m.serveIn) {
        for (let k = 0; k < 40; k++) me.pose(1 / 120); // 站好發球準備姿勢
        const before = m.ready; let wait = 0, path = 0, at = tip(), jump = 0; m.input(false);
        while (m.ready && wait < 60) { g.update(1 / 120, 1 / 120, false); wait++; const now = tip(), d = now.distanceTo(at); path += d; jump = Math.max(jump, d); at = now; }
        out.serve ??= { waited: wait / 120, launched: before && !m.ready, path: +path.toFixed(2), jump: +jump.toFixed(2) };
        continue;
      }
      if (!m.ready && m.routeGoal) me.target = m.routeGoal.clone();
      const mine = !m.ready && !m.over && m.receiving === 0 && m.receiver === me;
      inRange = mine && m.canPlay('clear') ? inRange + 1 : 0;
      if (inRange === 1) {
        const hits = m.hits, t0 = g.replay.clock; let k = 0, path = 0, at = tip(), hitAt = null; m.input(false);
        while (k < 30) { g.update(1 / 120, 1 / 120, false); k++; const now = tip();
          if (hitAt == null) path += now.distanceTo(at); at = now; if (hitAt == null && m.hits > hits) hitAt = k / 120; }
        const frames = g.replay.frames.filter(f => f.t > t0 && f.t <= t0 + .2).length;
        out.swings.push({ hitAt, path: +path.toFixed(2), frames });
        inRange = 0; continue;
      }
      g.update(1 / 120, 1 / 120, false);
      if (g.state !== 'rally') break;
    }
    return out;
  });
  assert.ok(r.swings.length >= 30, '要打到 30 拍：' + r.swings.length);
  // 連續擊球時拍子有時已經在球旁邊，少數幾拍（約 2%）前揮會比較短。
  const big = r.swings.filter(s => s.path > 1).length, mid = r.swings.map(s => s.path).sort((a, b) => a - b)[15];
  assert.ok(big >= 27 && mid > 1.4, `前揮時拍頭多半要走超過 1 公尺：30 拍中 ${big} 拍，中位數 ${mid}`);
  for (const s of r.swings) {
    assert.ok(s.hitAt != null, '時機剛好時一定要打到（不可因前揮而揮空）：' + JSON.stringify(s));
    assert.ok(s.hitAt >= .03 && s.hitAt <= .1, '擊球前要有前揮（約 0.08 秒）：' + JSON.stringify(s));
    assert.ok(s.path > .4, '每一拍都要看得出前揮：' + JSON.stringify(s));
    assert.ok(s.frames >= 20, '揮拍期間回放要 120 Hz 取樣：' + JSON.stringify(s));
  }
  assert.ok(r.serve && r.serve.launched && r.serve.waited >= .1 && r.serve.waited <= .25 && r.serve.path > .5, '發球要先引拍再發出：' + JSON.stringify(r.serve));
  assert.ok(r.serve.jump < .35, '發球準備到引拍要接得上，拍頭不可瞬移：' + JSON.stringify(r.serve));
}));

test('全動作連續：12 種擊球與飛撲照實際流程播放，不跳動、不穿地；跳殺在空中擊球', { timeout: 90000 }, () => withPage('all-actions', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game; await g.motionReady; g.renderer.setAnimationLoop(null); g.reset(); g.state = 'rally';
    const p = g.player, m = g.match, none = new Set(), V = p.root.position.constructor;
    for (const q of m.teams.flat()) if (q !== p) q.root.position.set(9, 0, 9);
    const acts = {
      clear: [[0, 5], [.3, 2.4, 4.9], 'clear'], smash: [[0, 5], [.3, 2.4, 4.9], 'smash'], drop: [[0, 5], [.3, 2.4, 4.9], 'drop'], jumpsmash: [[0, 5], [.3, 2.6, 4.9], 'smash'],
      liftfh: [[0, 2.4], [.5, .6, 1.5], 'clear'], liftbh: [[0, 2.4], [-.55, .6, 1.5], 'clear'], netfh: [[0, 2], [.45, .95, 1], 'drop'], netbh: [[0, 2], [-.45, .95, 1], 'drop'],
      kill: [[0, 1.5], [.25, 1.95, .6], 'kill'], dive: [[1, 4], [3, .3, 4], 'save'], serveHigh: [[.5, 2.5], [.7, .95, 2.2], 'highServe'], serveLow: [[.5, 2.5], [.7, 1, 2.2], 'lowServe'],
    };
    const joints = () => [p.chest, p.upperBody, p.head, ...p.arms, ...p.arms.map(a => a.userData.elbow), p.racket, ...p.legs.flatMap(l => [l.hip, l.knee, l.shoe])];
    const out = {};
    for (const [name, [at, c, kind]] of Object.entries(acts)) {
      const contact = new V(...c), serve = kind.endsWith('Serve'), special = kind === 'kill' || kind === 'save';
      p.reset(at[1], at[0]); for (let i = 0; i < 30; i++) p.update(1 / 120, none);
      if (serve) p.servePrep = kind; else if (!special) p.expect = { point: contact, left: .9 };
      const lead = serve ? 1 : kind === 'kill' ? .09 : .08, T0 = serve ? -.5 : kind === 'kill' ? -.4 : -.9, end = kind === 'save' ? 1.6 : .6;
      let swung = false, hit = false, prev = null, pop = 0, low = 9, airAtHit = null;
      for (let t = T0; t < end; t += 1 / 120) {
        let impactNow = false;
        if (!swung && t >= (serve ? -.19 : -lead)) { swung = true;
          if (kind === 'kill') { p.swingTo('kill', contact, .09); p.startPounce(contact, 'kill'); }
          else if (kind === 'save') { p.swing('save', contact); p.startDive(contact); }
          else p.swingTo(kind, contact, lead); }
        if (name === 'jumpsmash' && !p.jump && t >= -.3 && t < -.2) p.startJump(.42);
        if (!hit && t >= 0) { hit = impactNow = true; airAtHit = p.jumpHeight(); p.impact(kind, contact.clone()); }
        p.update(1 / 120, none); p.root.updateMatrixWorld(true);
        const q = joints().map(j => j.quaternion.clone());
        if (prev && t > T0 + .05 && !impactNow) q.forEach((x, j) => pop = Math.max(pop, x.angleTo(prev[j]))); prev = q;
        if (kind !== 'save') for (const l of p.legs) low = Math.min(low, l.shoe.getWorldPosition(new V()).y);
      }
      out[name] = { pop: +pop.toFixed(2), low: +low.toFixed(3), air: +airAtHit.toFixed(2) };
      p.expect = null; p.servePrep = null;
    }
    // 自動起跳：預計頭頂高處擊球、已到位時，玩家擊球前約 0.3 秒起跳；電腦先決定要殺才跳
    p.reset(5, 0); for (let i = 0; i < 10; i++) p.update(1 / 120, none);
    m.over = 0; m.ready = false; m.receiver = p; p.expect = { point: new V(.3, 2.4, 4.9), left: .25 }; m.jumpCheck();
    const human = p.jump > 0;
    const ai = m.teams[1][0]; ai.reset(-5, 0); m.receiver = ai; ai.plan = null; ai.expect = { point: new V(-.3, 2.4, -4.9), left: .25 }; m.jumpCheck();
    const aiPlan = ai.plan?.kind, aiJump = ai.jump > 0;
    p.reset(3.5, 0); m.receiver = p; p.expect = { point: new V(.3, 1.5, 3.4), left: .25 }; m.jumpCheck(); const lowBall = p.jump > 0;
    return { out, human, aiPlan, aiJump, lowBall };
  });
  for (const [name, a] of Object.entries(r.out)) {
    assert.ok(a.pop <= .7, `${name}：除了擊球那一格，關節每幀轉動不超過 0.7 rad：` + JSON.stringify(a));
    if (name !== 'dive') assert.ok(a.low >= .05, `${name}：腳不可踩進地板：` + JSON.stringify(a));
  }
  assert.ok(r.out.jumpsmash.air > .3, '跳殺要在空中擊球：' + JSON.stringify(r.out.jumpsmash));
  assert.ok(r.human, '玩家：頭頂高球到位時自動起跳');
  assert.ok(r.aiPlan === 'smash' ? r.aiJump : !r.aiJump, '電腦：決定殺球才起跳：' + JSON.stringify(r));
  assert.ok(!r.lowBall, '低於 2.15 m 的球不起跳');
}));

test('持拍手自然：近身、低手、跑動中擊球都對準球，手腕不反折、球拍不穿身；換動作時軀幹與腿不頓挫；飛撲球拍不穿地', { timeout: 60000 }, () => withPage('arm-natural', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game; await g.motionReady; g.renderer.setAnimationLoop(null); g.reset(); g.state = 'rally';
    const p = g.player, V = p.root.position.constructor, none = new Set(), dt = 1 / 120, arm = p.arms[1], elbow = arm.userData.elbow;
    for (const q of g.match.teams.flat()) if (q !== p) q.root.position.set(9, 0, 9);
    const FORE = new V(0, -.17, -.12), at = (n, x, y, z) => n.localToWorld(new V(x, y, z));
    // 球衣截面（橢圓）與頭（球）：球拍取拍桿與拍框，量陷入多深
    const shirt = [[.15, .9], [.183, .96], [.18, 1.04], [.223, 1.2], [.249, 1.32], [.22, 1.38], [.106, 1.425]];
    const inside = () => {
      p.root.updateMatrixWorld(true); let worst = 0; const head = p.head.getWorldPosition(new V());
      for (let k = 0; k < 14; k++) {
        const w = k > 11 ? at(p.racket, 0, .1 * (k - 10), 0) : at(p.racket, .14 * Math.cos(k * Math.PI / 6), .54 + .189 * Math.sin(k * Math.PI / 6), 0);
        worst = Math.max(worst, .173 - w.distanceTo(head));
        const l = p.upperBody.worldToLocal(w), i = shirt.findIndex(([, y]) => l.y < y); if (i < 1) continue;
        const [r0, y0] = shirt[i - 1], [r1, y1] = shirt[i], R = r0 + (r1 - r0) * (l.y - y0) / (y1 - y0);
        worst = Math.max(worst, (1 - Math.hypot(l.x / R, l.z / (R * .72))) * R * .72);
      }
      return worst;
    };
    const wrist = () => new V(0, 1, 0).applyQuaternion(p.racket.quaternion).angleTo(FORE) * 180 / Math.PI;
    const body = [p.chest, p.upperBody, ...p.legs.flatMap(l => [l.hip, l.knee])], hits = []; let follow = 0, deep = 0;
    const strokes = [['clear', 3.6, [[.25, 2.25], [.05, 2.1], [.5, 1.7], [.4, .8], [.15, 1.15], [-.45, .7], [-.15, 1.05]]], ['smash', 3.6, [[.25, 2.35], [.05, 2.2]]], ['drop', 3.6, [[.3, 2.3]]], ['drop', 1.9, [[.45, 1.05], [.15, 1.13], [-.45, 1], [-.1, 1]]]];
    for (const [kind, z, points] of strokes) for (const [x, y] of points) for (const [vx, vz] of [[0, 0], [0, -3], [0, 3], [3, 0]]) {
      p.reset(z, 0); p.motion.reset(); for (let i = 0; i < 60; i++) { p.vel.set(vx, 0, vz); p.pose(dt); }
      const ball = new V(x, y, z - .35); let prev = null, jolt = 0, hit = null; p.swingTo(kind, ball, .08);
      for (let i = 0; i < 44; i++) {
        prev = body.map(j => j.quaternion.clone());
        if (i === 9) { p.impact(kind, ball.clone()); hit = { miss: at(p.racket, 0, .54, 0).distanceTo(ball), wrist: wrist(), inside: inside() }; }
        p.vel.set(vx, 0, vz).multiplyScalar(Math.max(0, 1 - i / 20)); p.pose(dt);
        if (i < 7) jolt = Math.max(jolt, ...body.map((j, k) => j.quaternion.angleTo(prev[k]) / dt));
        if (i > 12) { follow++; if (inside() > .03) deep++; }
      }
      hits.push({ name: `${kind} x${x} y${y} v${vx},${vz}`, ...hit, jolt });
    }
    p.reset(4, -.8); for (let i = 0; i < 20; i++) p.update(dt, none);
    const ball = new V(1.1, .3, 3.9); p.swing('save', ball); p.startDive(ball); let floor = 9;
    for (let i = 0; p.dive; i++) { if (i === 16) p.impact('save', ball.clone()); p.update(dt, none); p.root.updateMatrixWorld(true); for (let k = 0; k < 12; k++) floor = Math.min(floor, at(p.racket, .14 * Math.cos(k * Math.PI / 6), .54 + .189 * Math.sin(k * Math.PI / 6), 0).y); }
    return { hits, deep: deep / follow, floor };
  });
  const share = f => r.hits.filter(f).length / r.hits.length, list = f => JSON.stringify(r.hits.filter(f).slice(0, 4));
  assert.ok(r.hits.every(h => h.miss < .12), '拍面要對準球：' + list(h => h.miss >= .12));
  assert.ok(share(h => h.wrist > 120) <= .05, '擊球時手腕不可反折超過 120°：' + share(h => h.wrist > 120) + list(h => h.wrist > 120));
  assert.ok(share(h => h.inside > .03) <= .1, '擊球時球拍不可穿進身體：' + share(h => h.inside > .03) + list(h => h.inside > .03));
  assert.ok(r.deep <= .05, '收拍時球拍不可穿進身體：' + r.deep);
  assert.ok(r.hits.every(h => h.jolt < 40), '起揮時軀幹與腿不可頓挫：' + list(h => h.jolt >= 40));
  assert.ok(r.floor > -.08, '飛撲時球拍不可穿進地板：' + r.floor);
}));

test('第三期：飛撲、撲球、跳殺使用實拍；飛撲側倒不穿地，結束後骨盆回正', { timeout: 60000 }, () => withPage('phase3', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game; await g.motionReady; g.renderer.setAnimationLoop(null);
    const p = g.player, V = p.root.position.constructor, step = n => { for (let k = 0; k < n; k++) p.update(1 / 120, new Set()); };
    const tiltOf = () => { const up = new V(0, 1, 0).applyQuaternion(p.pelvisRig.getWorldQuaternion(p.pelvisRig.quaternion.clone())); return Math.acos(Math.min(1, up.y)); };
    const lowest = () => Math.min(...[p.head, ...p.legs.map(l => l.shoe), ...p.arms.map(a => a.userData.elbow), p.racket].map(n => n.getWorldPosition(new V()).y));
    // 飛撲
    p.reset(4, -.8); step(20);
    const target = p.root.position.clone().add(new V(2, 0, 0)); p.swing('save', new V(target.x, .25, target.z)); p.startDive(target);
    let tilt = 0, floor = 9, clip = null;
    while (p.dive) { step(2); tilt = Math.max(tilt, tiltOf()); floor = Math.min(floor, lowest()); clip ||= p.motion.strokeSample?.clip.name; }
    step(30);
    const after = { tilt: tiltOf(), offset: Math.hypot(p.pelvisRig.position.x, p.pelvisRig.position.z) };
    // 撲球
    p.reset(1.3, 0); step(20); const ball = new V(.25, 1.95, .55); p.swing('kill', ball); p.startPounce(ball, 'kill');
    const hip = p.legs[0].hip.quaternion.clone(); step(Math.round(p.strokeDur * 120 * .43));
    const kill = { clip: p.motion.strokeSample?.clip.name, legsMoved: p.legs[0].hip.quaternion.angleTo(hip) > .05 };
    // 跳殺
    p.reset(3.6, 0); step(20); p.startJump(); step(10); p.swing('smash', new V(.25, 3, 3.2)); step(12);
    const jump = { clip: p.motion.strokeSample?.clip.name, airborne: p.jump > 0 };
    return { dive: { clip, tilt, floor, after }, kill, jump };
  });
  assert.equal(r.dive.clip, 'dive');
  assert.ok(r.dive.tilt > 1.0, '飛撲身體傾倒超過 57°：' + r.dive.tilt.toFixed(2));
  assert.ok(r.dive.floor > -.02, '飛撲時關節不可穿入地面：' + r.dive.floor.toFixed(3));
  assert.ok(r.dive.after.tilt < .05 && r.dive.after.offset < .01, '飛撲結束後骨盆回正：' + JSON.stringify(r.dive.after));
  assert.equal(r.kill.clip, 'net-kill'); assert.ok(r.kill.legsMoved, '撲球時腿也用實拍');
  assert.equal(r.jump.clip, 'overhead-smash'); assert.ok(r.jump.airborne);
}));

test('使用者體驗：第一次比賽的操作引導、比賽速度、每分提示、結算卡', { timeout: 120000 }, () => withPage('ux', {}, async page => {
  const r = await page.eval(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms)), g = __game, m = g.match, $ = id => document.getElementById(id);
    $('aiLevel').value = 'normal'; $('pointsTarget').value = '5'; $('pointsTarget').dispatchEvent(new Event('change'));
    $('match').click(); await sleep(300);
    // 引導：第一次比賽出現第 1 步；移動後進到第 2 步
    const onboard = { first: !$('coachCard').hidden && $('coachTitle').textContent };
    g.player.target = g.player.root.position.clone().add(new g.player.root.position.constructor(1.2, 0, 0));
    for (let i = 0; i < 100 && $('coachTitle').textContent === onboard.first; i++) await sleep(50);
    onboard.second = $('coachTitle').textContent;
    $('coachSkip').click(); onboard.skipped = $('coachCard').hidden && /略過/.test($('toast').textContent);
    // 比賽速度：0.5× 時球的飛行進度約為 1× 的一半
    // 自己餵畫面時間（每幀 1/60 秒、共 0.3 秒），量同一球飛行中的進度，不受電腦快慢影響。
    const rate = async sp => {
      $('gameSpeed').value = sp; $('gameSpeed').dispatchEvent(new Event('change'));
      const b = m.ball;
      for (let tries = 0; tries < 200; tries++) {
        if (m.ready && !m.serveIn) m.input(false);
        if (g.replay.playing) $('replayExit').click();
        g.renderer.setAnimationLoop(null);
        const hits = m.hits, t0 = b.t * b.duration, flying = !m.ready && !m.over && b.t * b.duration > .05;
        let clock = g.last; g.accumulator = 0;
        if (flying) for (let i = 0; i < 18; i++) g.frame(clock += 1000 / 60);
        const ok = flying && m.hits === hits && !m.over && b.t < 1, value = (b.t * b.duration - t0) / .3;
        g.last = performance.now(); g.renderer.setAnimationLoop(t => g.frame(t));
        if (ok) return value;
        await sleep(50);
      }
      return null;
    };
    const speed = { normal: await rate('1'), half: await rate('0.5') }; $('gameSpeed').value = '1'; $('gameSpeed').dispatchEvent(new Event('change'));
    // 每分提示與結算卡：測試玩家不回球，打到比賽結束
    const infos = []; const t0 = performance.now();
    while (g.state === 'rally' && performance.now() - t0 < 60000) {
      if (g.replay.playing) $('replayExit').click();
      if (m.ready && m.server === 0 && (m.single || m.serverPlayer === g.player)) m.input(false);
      const info = $('matchInfo').textContent; if (info && infos.at(-1) !== info) infos.push(info);
      await sleep(60);
    }
    const card = { shown: !$('resultCard').hidden, title: $('rcTitle').textContent, score: $('rcScore').textContent, rows: $('rcStats').children.length, replayAuto: !!g.replay.playing };
    $('rcAgain').click(); await sleep(300);
    card.again = g.state === 'rally' && $('resultCard').hidden;
    return { onboard, speed, infos, card };
  });
  assert.equal(r.onboard.first, '① 移動');
  assert.equal(r.onboard.second, '② 發球', '移動後進到第 2 步');
  assert.ok(r.onboard.skipped, '略過教學會收起並提示可在選單重看');
  assert.ok(r.speed.normal > .5 && Math.abs(r.speed.half / r.speed.normal - .5) < .05, '0.5× 時球速約為一半：' + JSON.stringify(r.speed));
  assert.ok(r.infos.every(t => !/點發球繼續/.test(t)), '不再出現與自動發球矛盾的「點發球繼續」');
  assert.ok(r.card.shown && /獲勝/.test(r.card.title) && /\d+ : \d+/.test(r.card.score) && r.card.rows >= 4, '比賽結束顯示結算卡：' + JSON.stringify(r.card));
  assert.equal(r.card.replayAuto, false, '比賽結束不再強制自動回放');
  assert.ok(r.card.again, '「再打一場」開始新的一場並收起結算卡');
}));

test('裝置偵測：手機只顯示觸控說明、電腦顯示鍵盤說明，實際輸入改變時跟著切換', { timeout: 60000 }, async () => {
  const check = () => ({ touch: document.body.classList.contains('touch-ui'), keyboard: document.body.classList.contains('keyboard-ui'),
    visibleKeys: [...document.querySelectorAll('.key,.pc-only')].filter(e => e.getClientRects().length).length,
    hint: document.getElementById('hint').textContent });
  let phone, pc;
  await withPage('device-phone', {}, async page => { phone = await page.eval(check); });
  await withPage('device-pc', { width: 1366, height: 768, mobile: false }, async page => {
    pc = await page.eval(check);
    await page.tap('#view'); pc.afterTouch = await page.eval(check);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'KeyW', key: 'w' }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'KeyW', key: 'w' });
    pc.afterKey = await page.eval(check);
  });
  assert.ok(phone.touch && phone.visibleKeys === 0 && !/WASD|空白鍵/.test(phone.hint), '手機：' + JSON.stringify(phone));
  assert.ok(pc.keyboard && pc.visibleKeys > 0 && /空白鍵/.test(pc.hint), '電腦：' + JSON.stringify(pc));
  assert.ok(pc.afterTouch.touch && pc.afterTouch.visibleKeys === 0, '觸控螢幕筆電點了螢幕後改顯示觸控說明');
  assert.ok(pc.afterKey.keyboard && pc.afterKey.visibleKeys > 0, '按下遊戲按鍵後改回鍵盤說明');
});

test('戰術教練：失分時用跑動時間說明原因（沒移動、沒出拍、來不及）', { timeout: 90000 }, () => withPage('why', {}, async page => {
  const reasons = await page.eval(async () => {
    const s = ms => new Promise(r => setTimeout(r, ms)), g = __game, m = g.match, out = [];
    document.getElementById('autoReplay').value = 'off'; document.getElementById('match').click(); await s(200); document.getElementById('coachSkip').click();
    const t0 = performance.now(); let last = null;
    while (out.length < 3 && performance.now() - t0 < 60000) {
      if (m.ready && m.server === 0 && (m.single || m.serverPlayer === g.player)) m.input(false);
      const tr = g.replay.tacticalResult; if (tr && tr !== last) { last = tr; if (tr.winner === 1 && tr.why?.margin != null) out.push(tr.reason); }
      await s(40);
    }
    return out;
  });
  assert.ok(reasons.length >= 1, '至少有一分失分說明');
  for (const r of reasons) assert.match(r, /\d\.\d\d 秒/, '說明要有時間數據：' + r);
  assert.ok(reasons.some(r => /幾乎沒有移動|慢了|很難救|來不及|對手失誤|失誤/.test(r)), '測試玩家站著不動，說明應點出原因：' + JSON.stringify(reasons));
}));

test('能力成長：結算卡顯示本場能力、存成紀錄、復盤顯示成長，「練弱點」開啟對應練習', { timeout: 120000 }, () => withPage('growth', {}, async page => {
  const r = await page.eval(async () => {
    const s = ms => new Promise(r => setTimeout(r, ms)), g = __game, m = g.match, $ = id => document.getElementById(id);
    $('pointsTarget').value = '5'; $('pointsTarget').dispatchEvent(new Event('change'));
    $('match').click(); await s(200); $('coachSkip').click();
    const t0 = performance.now();
    while (g.state === 'rally' && performance.now() - t0 < 90000) {   // 站著不動：到位率會偏低
      if (g.replay.playing) $('replayExit').click();
      if (m.ready && m.server === 0 && (m.single || m.serverPlayer === g.player)) m.input(false);
      await s(50);
    }
    const tiles = [...document.querySelectorAll('.rc-ab')].map(e => e.textContent);
    const saved = JSON.parse(localStorage.getItem('shuttle-v8-growth12') || '[]');
    const report = $('growthReport').querySelectorAll('.g-row').length, practice = !$('rcPractice').hidden && $('rcPractice').textContent;
    if (practice) $('rcPractice').click(); await s(800);
    return { tiles, saved: saved.length, abilities: saved[0]?.a, report, practice, state: g.state, tab: g.tab };
  });
  assert.ok(r.tiles.length >= 2, '結算卡至少顯示兩項能力：' + JSON.stringify(r.tiles));
  assert.equal(r.saved, 1, '存下一場紀錄');
  assert.ok(r.report >= 2, '復盤的能力成長有列出能力');
  assert.ok(r.practice, '站著不動時應找出弱點：' + JSON.stringify(r.abilities));
  assert.ok(r.state === 'out' || r.state === 'lesson', '「練弱點」開啟六點步法或課程：' + JSON.stringify([r.state, r.tab, r.practice]));
}));

test('平行時空復盤：失分後回到關鍵一拍，顯示站位地圖、對手所有選擇、我方出球比較，並能從那一刻重打', { timeout: 120000 }, () => withPage('parallel', {}, async page => {
  const r = await page.eval(async () => {
    const s = ms => new Promise(r => setTimeout(r, ms)), g = __game, m = g.match, $ = id => document.getElementById(id);
    $('autoReplay').value = 'off'; $('match').click(); await s(200); $('coachSkip').click();
    const t0 = performance.now();
    // 等到一分「對手打進來得分」（不是失誤）
    while (performance.now() - t0 < 90000) {
      if (m.ready && m.server === 0 && (m.single || m.serverPlayer === g.player)) m.input(false);
      const rp = g.replay, L = rp.lastLanding, e = rp.lastEvents?.at(-1);
      if (m.ready && L && e && e.side !== g.player.side && L.call.in && !L.call.net && rp.lastEvents.length >= 2) break;
      await s(40);
    }
    g.replay.play(); await s(300); $('replayParallel').click(); await s(300);
    const shot = { text: document.querySelector('.pv-text')?.textContent, cells: g.parallelView.cells.count, visible: g.parallelView.group.visible };
    document.querySelector('[data-pv=all]').click(); await s(300);
    const all = document.querySelector('.pv-text')?.textContent;
    document.querySelector('[data-pv=mine]').click(); await s(300);
    const mine = document.querySelector('.pv-text')?.textContent;
    document.querySelector('[data-pv=retry]').click(); await s(500);
    return { shot, all, mine, after: { replaying: !!g.replay.playing, state: g.state, ready: m.ready, groupVisible: g.parallelView.group.visible } };
  });
  assert.ok(r.shot.visible && r.shot.cells > 100, '顯示站位地圖：' + JSON.stringify(r.shot));
  assert.match(r.shot.text, /青色區域|來得及|慢了/);
  assert.match(r.all, /對手從那一點還能打 \d+ 種球/);
  assert.ok(/對手/.test(r.mine), '我方出球比較：' + r.mine);
  assert.ok(!r.after.replaying && r.after.state === 'rally' && !r.after.groupVisible, '從這一刻重打：離開回放回到比賽：' + JSON.stringify(r.after));
}));

test('對手打法：開場提示打法、隨機會換成有特色的打法、結算卡列出打法與應對方式', { timeout: 90000 }, () => withPage('styles', {}, async page => {
  const r = await page.eval(async () => {
    const s = ms => new Promise(r => setTimeout(r, ms)), g = __game, m = g.match, $ = id => document.getElementById(id);
    $('pointsTarget').value = '5'; $('pointsTarget').dispatchEvent(new Event('change'));
    $('aiStyle').value = 'attacker'; $('aiStyle').dispatchEvent(new Event('change'));
    $('match').click(); await s(200);
    const attacker = { key: m.style.key, toast: $('toast').textContent, smashMul: m.style.smash };
    $('coachSkip').click();
    const t0 = performance.now();
    while (g.state === 'rally' && performance.now() - t0 < 70000) {
      if (g.replay.playing) $('replayExit').click();
      if (m.ready && m.server === 0 && (m.single || m.serverPlayer === g.player)) m.input(false);
      await s(50);
    }
    const card = { rows: $('rcStats').textContent, tip: $('rcTip').textContent };
    $('aiStyle').value = 'random'; $('aiStyle').dispatchEvent(new Event('change'));
    const picks = new Set();
    for (let i = 0; i < 12; i++) { g.reset(); $('match').click(); await s(30); picks.add(m.style.key); }
    return { attacker, card, picks: [...picks], saved: localStorage.getItem('shuttle-v8-aiStyle12') };
  });
  assert.equal(r.attacker.key, 'attacker'); assert.ok(r.attacker.smashMul > 1);
  assert.match(r.attacker.toast, /愛殺球型/, '開場提示對手打法');
  assert.match(r.card.rows, /對手打法愛殺球型/); assert.match(r.card.tip, /對付愛殺球型/);
  assert.ok(r.picks.length >= 2 && !r.picks.includes('balanced'), '隨機會在有特色的打法之間換：' + r.picks);
  assert.match(r.saved, /random/, '打法設定會記住');
}));

test('擊球同步與失誤：揮拍相位到擊球點才出球、拍頭穿過球繼續甩；電腦也先前揮；電腦反應每球不同、偶爾判斷錯；界外球落點圈變紅', { timeout: 120000 }, () => withPage('sync', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game; await g.motionReady; g.renderer.setAnimationLoop(null); window.confirm = () => true;
    const $ = id => document.getElementById(id); $('autoReplay').value = 'off'; $('pointsTarget').value = '99'; $('aiLevel').value = 'normal';
    g.reset(); g.transition('rally'); g.match.start();
    const m = g.match, me = g.player, all = m.teams.flat(), V = me.root.position.constructor, tip = p => p.racket.localToWorld(new V(0, .54, 0));
    const track = [], hits = []; let wait = null, last = 0;
    for (let i = 0; i < 120 * 45; i++) {
      if (m.ready && m.server === 0 && !m.serveIn && (m.single || m.serverPlayer === me)) m.input(false);
      if (!m.ready && m.routeGoal) me.target = m.routeGoal.clone();
      const mine = !m.ready && !m.over && m.receiving === 0 && m.receiver === me;
      if (mine && !m.pending && m.canPlay('clear')) { wait ??= Math.random() * .15; wait -= 1 / 120; if (wait <= 0) { m.input(m.canPlay('smash') ? 'smash' : false); wait = null; } } else if (!mine) wait = null;
      g.update(1 / 120, 1 / 120, false);
      for (const p of all) p.root.updateMatrixWorld(true);
      track.push(all.map(tip));
      if (m.hits > last && m.lastHitter && !/Serve/.test(m.lastKind)) { const h = m.lastHitter; hits.push({ f: track.length - 1, i: all.indexOf(h), ai: h.side < 0, kind: m.lastKind, age: h.swingAge, gap: track.at(-1)[all.indexOf(h)].distanceTo(m.ball.from) }); }
      last = m.hits;
      if (g.state !== 'rally') break;
    }
    // 擊球後下一幀的拍頭速度（m/s）
    for (const h of hits) h.after = track[h.f + 1] ? track[h.f + 1][h.i].distanceTo(track[h.f][h.i]) * 120 : null;
    // 反應時間分佈：電腦接吊球 400 次
    const L = { delay: .13, read: .08, misread: .08 }, team = m.teams[1], land = new V(1, 0, -1.5); let sum = 0, wrong = 0;
    for (let k = 0; k < 400; k++) { m.read(team, 'drop', false, land); sum += m.delay - L.delay; if (m.misread) wrong++; }
    // 界外球：對手打到單打邊線外，落點圈變紅、提示可以不接
    m.read(m.teams[0], 'clear', false, land);
    m.ball.launch(new V(0, 2.3, -4), new V(3.4, 0, 5.6), false, 'clear'); Object.assign(m, { receiving: 0, receiver: me, focus: m.ball.to.clone(), ready: false, over: 0, lastKind: 'clear' }); m.refreshAssist();
    const outColor = g.court.goal.material.color.getHex(), outText = $('matchInfo').textContent;
    m.ball.launch(new V(0, 2.3, -4), new V(1, 0, 5.6), false, 'clear'); m.focus = m.ball.to.clone(); m.refreshAssist();
    return { hits, meanExtra: sum / 400, wrongRate: wrong / 400, outColor, outText, inColor: g.court.goal.material.color.getHex() };
  });
  const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const human = r.hits.filter(h => !h.ai && h.kind !== 'save'), ai = r.hits.filter(h => h.ai && h.kind !== 'save');
  assert.ok(human.length >= 8 && ai.length >= 8, '打了足夠的拍數：' + human.length + '/' + ai.length);
  assert.ok(med(r.hits.map(h => h.gap)) < .05, '出球那一幀拍頭就在球上');
  assert.ok(med(r.hits.filter(h => h.after != null).map(h => h.after)) > 8, '擊球後拍頭繼續甩（不停在擊球點）：' + med(r.hits.map(h => h.after)));
  assert.ok(ai.filter(h => h.age >= .09).length >= ai.length * .8, '電腦先前揮約 0.13 秒才擊球：' + ai.map(h => h.age.toFixed(2)));
  assert.ok(r.meanExtra > .08 && r.meanExtra < .17, '吊球的額外反應時間平均約 0.12 秒：' + r.meanExtra);
  assert.ok(r.wrongRate > .06 && r.wrongRate < .2, '偶爾判斷錯方向：' + r.wrongRate);
  assert.equal(r.outColor, 0xff6a55, '會出界的來球落點圈是紅的'); assert.match(r.outText, /出界/);
  assert.equal(r.inColor, 0xcefa69, '界內來球落點圈維持黃綠色');
}));

/** 開一個不等遊戲啟動的分頁，等 #error 出現指定類型的說明。 */
async function bootFailure(name, kind, { intercept, inject } = {}) {
  const own = await serve(path.resolve(here, '../../public'), new Map(), intercept), page = await browser.page({ width: 844, height: 390 });
  try {
    if (inject) await page.send('Page.addScriptToEvaluateOnNewDocument', { source: inject });
    await page.send('Page.navigate', { url: own.url + '?debug' });
    let r;
    for (let i = 0; i < 100; i++) {
      r = await page.eval(() => { const e = document.getElementById('error'), b = e?.querySelector('button'), q = b?.getBoundingClientRect(); return { kind: e?.dataset.kind, text: e?.textContent, hit: !!b && document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2) === b }; }).catch(() => null);
      if (r?.kind === kind) break;
      await sleep(100);
    }
    await page.screenshot(path.join(outDir, name + '.png'));
    assert.equal(r?.kind, kind, JSON.stringify(r));
    assert.ok(r.hit, '「重新載入」按得到');
    return r;
  } finally { page.close(); own.close(); }
}

test('啟動失敗：依原因說明（沒有 WebGL、瀏覽器太舊、檔案下載失敗），並可重新載入', { timeout: 90000 }, async () => {
  const noGL = `{const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){return /webgl/.test(t)?null:g.call(this,t,...a)}}`;
  assert.match((await bootFailure('boot-webgl', 'webgl', { inject: noGL })).text, /WebGL/);
  assert.match((await bootFailure('boot-old', 'old', { inject: `HTMLScriptElement.supports=()=>false;${noGL}` })).text, /iOS 16\.4/);
  await bootFailure('boot-network', 'network', { intercept: (p, res) => p === '/src/rules.js' && (res.destroy(), true) });
});

test('球館：場地線畫在正確位置、計分螢幕與歡呼、省電精簡、看台不擋鏡頭', { timeout: 60000 }, () => withPage('arena', {}, async page => {
  const r = await page.eval(async () => {
    const THREE = await import('three'), { BOARD } = await import('./src/game/arena.js');
    const g = __game, A = g.court.arena, R = g.renderer, q = document.getElementById('quality'), out = {};
    await g.motionReady; R.setAnimationLoop(null);
    const quality = v => { q.value = v; q.dispatchEvent(new Event('change')); };
    // 正上方往下拍地板，逐點讀顏色：白線要在規則的位置，線旁要是地墊
    quality('auto'); g.updateCourtVisuals(performance.now()); R.setPixelRatio(1); R.setSize(1000, 1000, false);
    const cam = new THREE.OrthographicCamera(-7, 7, 7, -7, .1, 30); cam.position.set(0, 10, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0);
    const only = new THREE.Scene(), home = g.court.floor.parent; only.add(new THREE.HemisphereLight(0xffffff, 0xffffff, 3), g.court.floor);
    R.render(only, cam); const gl = R.getContext(), px = new Uint8Array(4);
    const white = (x, z) => { gl.readPixels(Math.round((x + 7) / 14 * 1000 - .5), Math.round((7 - z) / 14 * 1000 - .5), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return Math.min(...px.slice(0, 3)) > 150; };
    const on = [[3.03, 1], [-3.03, -4], [2.57, 3], [-2.57, 5], [1, 1.98], [-1, -1.98], [1.5, 5.94], [-1.5, -5.94], [1, 6.68], [-2, -6.68], [0, 4], [0, -3]];
    const off = [[3.15, 1], [-2.8, -4], [0, 1], [1, 1.8], [1, 2.2], [1.5, 6.2], [1, 6.85], [.2, 4], [2.4, 3]];
    out.missing = on.filter(p => !white(...p)); out.extra = off.filter(p => white(...p)); home.add(g.court.floor);
    // 得分：螢幕重畫、觀眾歡呼；重新開始不歡呼
    const eye = new THREE.PerspectiveCamera(42, 2, .05, 110), look = (x, y, z) => { eye.position.set(x, y, z); eye.lookAt(0, 0, 0); };
    let now = performance.now(); const run = n => { for (let i = 0; i < n; i++) A.update(now += 33, .033, q.value, eye); };
    look(0, 8, 13.8); A.updateScore([3, 4], now); const shot = A.screen.canvas.toDataURL(); A.cheerUntil = -Infinity; run(120); out.calm = A.cheer.value;
    A.updateScore([4, 4], now); out.redrawn = A.screen.canvas.toDataURL() !== shot; run(30); out.loud = A.cheer.value; run(200); out.after = A.cheer.value;
    A.updateScore([0, 0], now); run(30); out.reset = A.cheer.value;
    // 省電只留第一排；高畫質才用細緻的第一排
    const seen = v => { quality(v); run(1); return A.stands.map(s => [s.front, s.frontSimple, s.rest, s.chairs].map(m => +m.visible).join('')).join(); };
    out.eco = seen('eco'); out.auto = seen('auto'); out.high = seen('high');
    // 鏡頭在看台外的低處：那一面看台要藏起來；一般比賽視角四面都在
    const stands = (...p) => { look(...p); run(1); return A.stands.map(s => +s.group.visible).join(''); };
    out.sides = [stands(0, 8, 13.8), stands(24, 5, 0), stands(-24, 5, 0), stands(0, 5, -28), stands(0, 5, 28)];
    out.board = BOARD; return out;
  });
  assert.deepEqual(r.missing, [], '這些位置應該有白線'); assert.deepEqual(r.extra, [], '這些位置不該有白線');
  assert.ok(r.redrawn, '計分螢幕要更新'); assert.ok(r.calm < .02 && r.loud > .8 && r.after < .05 && r.reset < .05, '歡呼：' + JSON.stringify(r));
  assert.equal(r.eco, Array(4).fill('0100').join()); assert.equal(r.auto, Array(4).fill('0111').join()); assert.equal(r.high, Array(4).fill('1011').join());
  assert.deepEqual(r.sides, ['1111', '1011', '0111', '1101', '1110']);
  assert.ok(r.board.side > 3.3 + 2 && r.board.end > 7.2 + 2, '廣告板要在球員活動範圍外');
}));

test('球員外形：換性別與髮型、省電用簡化模型、半身像會更新，骨架與拍面位置不變', { timeout: 60000 }, () => withPage('figure', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game, p = g.player, q = document.getElementById('quality'), out = { sizes: {}, shots: new Set(), styles: [] };
    await g.motionReady;
    // 模型下載完成前就打開編輯器：先畫簡易球員，換上新外形時半身像要跟著重畫
    document.getElementById('avatarEditor').open = true;
    const bust = () => document.getElementById('avatarPortrait').toDataURL(), figure = p.figure;
    p.figure = null; p.refreshPortrait(); const simple = bust();
    p.wear(figure); out.refreshed = bust() !== simple;
    const face = () => { p.root.updateWorldMatrix(true, true); return p.racket.localToWorld(p.root.position.clone().set(0, 0.54, 0)).toArray(); };
    const size = () => ['body', 'head', 'hair', 'racket'].reduce((n, k) => n + p.figure[k].geometry.index.count / 3, 0);
    const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('change')); e.dispatchEvent(new Event('input')); };
    for (const quality of ['high', 'eco']) { set('quality', quality); g.updateCourtVisuals(performance.now()); out.sizes[quality] = size(); }
    set('quality', 'high'); g.updateCourtVisuals(performance.now());
    const before = face();
    for (const gender of ['male', 'female']) for (const style of [...document.getElementById('avatarStyle').options].map(o => o.value)) {
      set('avatarGender', gender); set('avatarStyle', style);
      out.styles.push(p.figure.hair.geometry.uuid + p.figure.body.geometry.uuid);
      out.shots.add(bust());
    }
    const old = []; for (const o of p.baseParts) if (o.visible && o.layers.test(p.figure.body.layers)) old.push(o.name || o.type);
    return { ...out, shots: out.shots.size, styles: new Set(out.styles).size, moved: Math.hypot(...face().map((v, i) => v - before[i])), old,
      numbers: p.figure.number.geometry.attributes.position.count };
  });
  assert.ok(r.sizes.eco < r.sizes.high * 0.4, '省電要用簡化模型：' + JSON.stringify(r.sizes));
  assert.ok(r.refreshed, '換上新外形後半身像要重畫'); assert.equal(r.styles, 12); assert.equal(r.shots, 12, '半身像要跟著換'); assert.deepEqual(r.old, [], '舊的簡易球員要藏起來');
  assert.ok(r.moved < 1e-6, '換外形不可移動拍面'); assert.ok(r.numbers > 0);
}));

test('球員模型下載失敗：遊戲照常啟動，並提示使用簡易動作', { timeout: 60000 }, async () => {
  // 動作檔（player.glb）或外形檔（figure.glb）少任一個，都要換回簡易球員
  await Promise.all(['player.glb', 'figure.glb'].map(async file => {
    const own = await serve(path.resolve(here, '../../public'), new Map(), (p, res) => p.endsWith(file) && (res.writeHead(404).end(), true));
    try {
      await withPage('no-model-' + file, {}, async page => {
        const r = await page.eval(async () => {
          const ok = await __game.motionReady, p = __game.player;
          await new Promise(r => setTimeout(r, 50));
          p.setAppearance({ gender: 'female', style: 'pony', skin: '#8d5535', hair: '#282127' });
          let shown = 0; p.root.traverseVisible(o => { if (o.isMesh) shown++; });
          return { ok, toast: document.getElementById('toast').textContent, error: document.getElementById('error').textContent, figure: !!p.figure, shown };
        });
        assert.equal(r.ok, false, file); assert.match(r.toast, /簡易動作/); assert.equal(r.error, '');
        assert.equal(r.figure, false); assert.ok(r.shown > 3, '簡易球員要看得到：' + JSON.stringify(r));
      }, own.url);
    } finally { own.close(); }
  }));
});

test('慢網路：3 秒沒回應改用快取開啟；有新版時不混用新舊模組；離線也能開', { timeout: 120000 }, async () => {
  let intercept = () => false;
  const own = await serve(path.resolve(here, '../../public'), new Map(), (p, res) => intercept(p, res)), page = await browser.page({ width: 844, height: 390 });
  const html = fs.readFileSync(path.resolve(here, '../../public/index.html'), 'utf8'), core = fs.readFileSync(path.resolve(here, '../../public/src/game/core.js'), 'utf8');
  const js = { 'content-type': 'text/javascript', 'cache-control': 'no-store' };
  const open = async () => { const t = Date.now(); await page.send('Page.navigate', { url: 'about:blank' }); await page.goto(own.url + '?debug'); return Date.now() - t; };
  try {
    await page.goto(own.url + '?debug');
    await page.eval(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); });

    // 和正常開啟比「多等了多久」：電腦忙的時候開頁本來就慢，不能算成等待。每層匯入都等的話會多 12 秒以上。
    const plain = await open();
    intercept = () => true; // 連得上但永遠不回應
    const hung = await open() - plain;
    assert.ok(hung > 500 && hung < 7500, '首頁沒回應：等約 3 秒就用快取開啟（多 ' + hung + ' ms）');

    intercept = p => p !== '/'; // 首頁有回應，模組全部卡住：只等一次 3 秒，不會每層匯入都等
    const partial = await open() - plain;
    assert.ok(partial < 7500, '模組沒回應：等一次就改用快取（多 ' + partial + ' ms）');

    intercept = (p, res) => { // 新版首頁＋很慢的新模組：必須等到新模組，不能拿舊的湊
      if (p === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html.replace(/(name="version" content=")[^"]*/, '$199.0.0')), true;
      if (p === '/src/game/core.js') return setTimeout(() => res.writeHead(200, js).end(core + '\nwindow.__freshCore=true;'), 4500), true;
      return false;
    };
    await open();
    assert.equal(await page.eval('window.__freshCore'), true, '新版首頁要搭配新版模組');

    intercept = (p, res) => (res.destroy(), true); // 斷線
    await open();
    assert.equal(await page.eval('window.__freshCore'), undefined, '離線時使用上一個完整版本');
    assert.equal(await page.eval(() => document.getElementById('error').textContent), '');
  } finally { page.close(); own.close(); }
});

test('鍵盤移動：方向鍵和 WASD 走同一個方向，可混按，放開就停，不會捲動頁面', { timeout: 60000 }, () => withPage('arrows', { width: 1366, height: 500, mobile: false }, async page => {
  const key = (type, code) => page.send('Input.dispatchKeyEvent', { type, code, key: code.replace('Key', ''), windowsVirtualKeyCode: { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[code] });
  await page.eval(() => { __game.renderer.setAnimationLoop(null); });
  // 自己推進時間：位移只和按鍵有關，不受電腦快慢影響。
  const move = async (...codes) => {
    for (const c of codes) await key('rawKeyDown', c);
    const d = await page.eval(() => { const p = __game.player; p.reset(3.5); for (let i = 0; i < 60; i++) __game.update(1 / 120, 1 / 120, false); return [p.root.position.x, p.root.position.z - 3.5]; });
    for (const c of codes) await key('keyUp', c);
    return d;
  };
  for (const [arrow, letter, axis, sign] of [['ArrowUp', 'KeyW', 1, -1], ['ArrowDown', 'KeyS', 1, 1], ['ArrowLeft', 'KeyA', 0, -1], ['ArrowRight', 'KeyD', 0, 1]]) {
    const a = await move(arrow), w = await move(letter), both = await move(arrow, letter);
    assert.ok(a[axis] * sign > .5, arrow + ' 方向：' + a); assert.ok(Math.abs(a[1 - axis]) < .05);
    assert.deepEqual(a, w, arrow + ' 與 ' + letter + ' 相同'); assert.deepEqual(both, a, '同時按不會加速');
  }
  const mixed = await move('ArrowUp', 'KeyD'); assert.ok(mixed[0] > .3 && mixed[1] < -.3, '混按走斜線：' + mixed);
  const idle = await move(); assert.ok(Math.hypot(...idle) < .01, '放開後停住：' + idle);
  assert.equal(await page.eval('scrollY'), 0, '方向鍵不捲動頁面');
  assert.ok(await page.eval('document.documentElement.scrollHeight > innerHeight'), '這個尺寸的頁面本來可以捲動');
}));

// 小螢幕最容易擠在一起：比分、視角、工具列、搖桿和擊球鍵不能互相重疊或超出畫面，觸控按鈕至少 44 px 高。
test('快速開始：第一次玩預設輕鬆、5 分，開始鈕上方可直接選單雙打、分數、強度；玩過的人設定不變', { timeout: 60000 }, () => withPage('quickstart', {}, async page => {
  const state = () => page.eval(() => {
    const $ = id => document.getElementById(id); __game.padLabels();
    return {
      set: [$('format').value, $('pointsTarget').value, $('aiLevel').value], shown: !$('quickSetup').hidden, main: $('padMain').textContent,
      on: [...document.querySelectorAll('#quickSetup [aria-pressed=true]')].map(b => b.textContent),
    };
  });
  assert.deepEqual(await state(), { set: ['double', '5', 'easy'], shown: true, main: '開始雙打', on: ['雙打', '5 分', '輕鬆'] });
  const tap = text => page.eval(text => [...document.querySelectorAll('#quickSetup button')].find(b => b.textContent === text).click(), text);
  for (const t of ['單打', '15 分', '標準']) await tap(t);
  assert.deepEqual(await state(), { set: ['single', '15', 'normal'], shown: true, main: '開始單打', on: ['單打', '15 分', '標準'] });
  // 選單改了，捷徑也要跟著變。
  await page.eval(() => { const e = document.getElementById('aiLevel'); e.value = 'hard'; e.dispatchEvent(new Event('change')); });
  assert.deepEqual((await state()).on, ['單打', '15 分', '困難']);
  const playing = await page.eval(() => { document.getElementById('match').click(); __game.padLabels(); return [document.getElementById('quickSetup').hidden, __game.match.target, __game.match.single]; });
  assert.deepEqual(playing, [true, 15, true], '比賽中不顯示');
  await page.goto(server.url + '?debug');
  assert.deepEqual((await state()).set, ['single', '15', 'hard'], '重新開啟後記得上次的選擇');
  // 舊玩家：做過操作教學、從沒改過這兩項，要維持原本的 21 分、標準。
  await page.eval(() => { localStorage.clear(); localStorage.setItem('shuttle-v8-onboarded11', 'true'); });
  await page.goto(server.url + '?debug');
  assert.deepEqual((await state()).set, ['double', '21', 'normal']);
}));

test('闖關賽：依關卡開打、結算星星與獎品、換球衣，離開後恢復原本設定', { timeout: 90000 }, () => withPage('tour', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game, m = g.match, $ = id => document.getElementById(id), out = {}; await g.motionReady; g.renderer.setAnimationLoop(null);
    const { currentStage, aiStyle, aiLevel } = await import('./src/game/prefs.js');
    const { STAGES } = await import('./src/game/tour.js');
    const set = (id, v) => { $(id).value = v; $(id).dispatchEvent(new Event('change')); };
    set('format', 'double'); set('pointsTarget', '21'); set('aiLevel', 'hard'); $('footworkOnly').checked = true; g.padLabels();
    const rival = JSON.stringify(g.opponent.look), tiles = () => [...document.querySelectorAll('.tour-map button')], play = (i, score, stats = {}) => {
      if ($('tourCard').hidden) $('padTour').click(); tiles()[i].click(); $('tourGo').click(); $('coachSkip').click();
      const now = [m.single, m.target, currentStage() === STAGES[i], g.state]; m.score = score; Object.assign(m.stats, stats); g.state = 'finished'; g.showResult(score[0] > score[1] ? 0 : 1); return now;
    };
    $('padTour').click();
    out.first = [$('tourCard').hidden, tiles().length, tiles().filter(b => b.classList.contains('locked')).length, $('padTour').textContent];
    tiles()[1].click(); out.locked = [$('tourGo').disabled, $('tourGo').textContent]; $('tourGo').click(); out.still = g.state;
    // 第 1 關：雙打 5 分、輕鬆。輸了沒有星，第 2 關仍鎖著。
    out.stage1 = play(0, [3, 5]); out.lose = [$('rcTitle').textContent, $('rcReward').hidden, g.tour.progress[0], $('rcAgain').textContent, currentStage() != null];
    // 再打一次，贏球、失 2 分：兩顆星，拿到球拍並換上。
    $('rcAgain').click(); out.again = [g.state, m.score.join()]; m.score = [5, 2]; m.stats.longest = 7; g.state = 'finished'; g.showResult(0);
    out.win = [$('rcTitle').textContent, g.tour.progress[0], $('rcReward').textContent, document.querySelectorAll('#rcStars i.on').length, $('rcPractice').hidden];
    $('rcReward').querySelector('button').click(); out.racket = [g.tour.gear.racket, g.player.figure.frame.userData.tones.teamTone.value.getHexString(), g.mate?.figure?.frame];
    // 下一關：單打，對手外觀不同；挑戰那顆星可以下次再補。
    $('rcAgain').click(); out.next = [$('tourCard').hidden, g.tour.index]; out.stage2 = play(1, [5, 4], { won: { drop: 1 } });
    out.style = aiStyle().name; out.rival = JSON.stringify(g.opponent.look) !== rival; out.speed = aiLevel().speed; out.stars2 = g.tour.progress[1];
    $('rcReward').querySelector('button').click();
    out.kit = [g.tour.gear.kit, g.player.figure.tones.teamTone.value.getHexString(), $('avatarKit').value];
    // 挑戰進行中完成會提示；進行中不能重打。
    play(2, [0, 0]); g.showResult(1); $('rcAgain').click(); $('toast').hidden = true; m.stats.won = { smash: 2 }; g.tour.check(); out.toast = $('toast').hidden ? '' : $('toast').textContent;
    m.retry({}); out.retry = [$('toast').textContent, g.state];
    // 結束回到一般比賽：原本的設定、對手都要還原。
    g.state = 'finished'; g.showResult(1); $('rcMenu').click(); out.table = !$('tourCard').hidden; document.querySelector('.tour-close').click();
    out.after = [currentStage(), m.single, m.target, $('format').value, $('aiLevel').value, $('footworkOnly').checked, JSON.stringify(g.opponent.look) === rival, g.state, $('padTour').textContent, $('matchInfo').textContent];
    // 戰術教室的解說叫你「藍衣」，上課時穿回藍色。
    document.querySelector('[data-tab=lessonPanel]').click(); out.lesson = g.player.figure.tones.teamTone.value.getHexString(); document.querySelector('[data-tab=matchPanel]').click(); out.back = g.player.figure.tones.teamTone.value.getHexString();
    out.options = [...$('avatarKit').options].map(o => [o.text, o.disabled]);
    return out;
  });
  assert.deepEqual(r.first, [false, 8, 7, '闖關 0/8']);
  assert.deepEqual(r.locked, [true, '先打贏第 1 關']); assert.equal(r.still, 'free', '沒開放的關卡不能開打');
  assert.deepEqual(r.stage1, [false, 5, true, 'rally']); assert.deepEqual(r.stage2, [true, 5, true, 'rally']);
  assert.deepEqual(r.lose, ['第 1 關　社區友誼賽　再試一次', true, 0, '再打一次', true]);
  assert.deepEqual(r.again, ['rally', '0,0']);
  assert.deepEqual(r.win, ['第 1 關　社區友誼賽　過關！', 3, '獲得球拍「日出橘」換上', 2, true]);
  assert.deepEqual(r.racket.slice(0, 2), ['sunrise', 'ff8a2a']);
  assert.deepEqual(r.next, [false, 1]); assert.equal(r.style, '網前型'); assert.ok(r.rival, '每一關的對手長得不一樣'); assert.equal(r.stars2, 5);
  assert.deepEqual(r.kit, ['night', '26489c', 'night']);
  assert.match(r.toast, /挑戰完成/); assert.match(r.retry[0], /不能重打/); assert.equal(r.retry[1], 'rally');
  assert.equal(r.table, true);
  assert.deepEqual(r.after.slice(0, 9), [null, false, 21, 'double', 'hard', true, true, 'free', '闖關 2/8']); assert.match(r.after[9], /夜空/);
  assert.equal(r.back, '26489c'); assert.notEqual(r.lesson, r.back);
  assert.deepEqual(r.options.map(o => o[1]), [false, false, true, true, true]); assert.match(r.options[4][0], /第 8 關獎品/);
  // 重新開啟後記得進度與穿著；存檔被改成沒拿到的球衣時退回原本的藍色。
  await page.goto(server.url + '?debug');
  assert.deepEqual(await page.eval(async () => { await __game.motionReady; return [__game.tour.progress.join(''), __game.tour.gear.kit, __game.tour.gear.racket, document.getElementById('padTour').textContent]; }), ['35000000', 'night', 'sunrise', '闖關 2/8']);
  await page.eval(() => localStorage.setItem('shuttle-v8-gear16', JSON.stringify({ kit: 'gold', racket: 'x' })));
  await page.goto(server.url + '?debug');
  assert.deepEqual(await page.eval(() => [__game.tour.gear.kit, __game.tour.gear.racket]), ['blue', 'team']);
}));

test('全螢幕：手機顯示按鈕，切換後收起；不支援的瀏覽器說明做法；電腦不顯示', { timeout: 60000 }, async () => {
  await withPage('fullscreen', {}, async page => {
    const r = await page.eval(async () => {
      const g = __game, $ = id => document.getElementById(id), out = {}, shown = id => $(id).getClientRects().length > 0; g.padLabels();
      out.home = [shown('padFull'), shown('padTour')];
      let full = null, asked = 0; Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true }); Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => full });
      document.documentElement.requestFullscreen = async () => { asked++; full = document.documentElement; document.dispatchEvent(new Event('fullscreenchange')); };
      $('padFull').click(); await new Promise(r => setTimeout(r, 50)); g.padLabels(); out.on = [asked, shown('padFull')];
      full = null; document.dispatchEvent(new Event('fullscreenchange')); g.padLabels(); out.off = shown('padFull');
      Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => false }); $('padFull').click(); out.other = $('toast').textContent;
      Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }); $('padFull').click(); out.iphone = $('toast').textContent;
      $('match').click(); $('coachSkip').click(); g.padLabels(); out.rally = [shown('padFull'), shown('padTour')]; return out;
    });
    assert.deepEqual(r.home, [true, true]); assert.deepEqual(r.on, [1, false]); assert.equal(r.off, true);
    assert.match(r.other, /Chrome/); assert.match(r.iphone, /Safari.*加入主畫面/); assert.deepEqual(r.rally, [false, false], '比賽中不佔位置');
  });
  await withPage('fullscreen-pc', { width: 1366, height: 768, mobile: false }, async page => {
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'fine' }, { name: 'hover', value: 'hover' }] });
    await page.goto(server.url + '?debug');
    assert.deepEqual(await page.eval(() => ['padFull', 'fullMenu', 'tourOpen'].map(id => document.getElementById(id).getClientRects().length > 0)), [false, false, true]);
  });
});

test('精簡設定：常用的直接看到，少用的收在「更多」裡，選擬真時自動展開', { timeout: 60000 }, () => withPage('settings', {}, async page => {
  const r = await page.eval(async () => {
    const g = __game, $ = id => document.getElementById(id), out = {}; $('padMenu').click();
    for (const menu of ['play', 'assist', 'controls']) { document.querySelector(`button[data-menu=${menu}]`).click(); out[menu] = [...document.querySelectorAll('aside select, aside input')].filter(e => e.checkVisibility()).map(e => e.id); }
    document.querySelector('button[data-menu=play]').click(); $('playMore').open = true; out.more = ['aiStyle', 'serveStyle', 'footworkOnly'].map(id => $(id).checkVisibility());
    document.querySelector('button[data-menu=assist]').click(); const before = $('assistMore').open; $('assistLevel').value = 'simulation'; $('assistLevel').dispatchEvent(new Event('change')); out.assistMore = [before, $('assistMore').open];
    return out;
  });
  assert.deepEqual(r.play, ['format', 'pointsTarget', 'aiLevel', 'gameSpeed']); assert.deepEqual(r.assist, ['assistLevel']);
  assert.ok(r.controls.length <= 7 && ['soundVolume', 'quality'].every(id => r.controls.includes(id)), r.controls.join());
  assert.deepEqual(r.more, [true, true, true]); assert.deepEqual(r.assistMore, [false, true]);
}));

test('聲音：擊球越重越響，歡呼不蓋過殺球、不破音；音量與開關有作用並記住', { timeout: 60000 }, () => withPage('sound', {}, async page => {
  const r = await page.eval(async () => {
    const { createKit, play } = await import('./src/game/sound.js'), R = 24000, $ = id => document.getElementById(id);
    // 離線算出聲音，量最響的 50 毫秒（dB）與最高點。
    const measure = async (act, volume = .7, crowd = true) => {
      const c = new OfflineAudioContext(1, R * 2, R); act(createKit(c, volume, crowd));
      const d = (await c.startRendering()).getChannelData(0); let peak = 0, top = 0;
      for (const x of d) peak = Math.max(peak, Math.abs(x));
      for (let i = 0; i + 1200 < d.length; i += 300) { let e = 0; for (let j = 0; j < 1200; j++) e += d[i + j] ** 2; top = Math.max(top, e / 1200); }
      return { peak, db: 10 * Math.log10(top + 1e-12) };
    };
    const out = {
      smash: await measure(k => k.hit(1)), clear: await measure(k => k.hit(.62)), drop: await measure(k => k.hit(.22)), step: await measure(k => k.step(1)),
      polite: await measure(k => k.cheer(.15)), roar: await measure(k => k.cheer(1)),
      all: await measure(k => { k.bed(1); k.cheer(1); k.hit(1); k.whistle(true); }, 1),
      mute: await measure(k => { k.hit(1); k.cheer(1); }, 0), noCrowd: await measure(k => { k.cheer(1); k.bed(1); }, .7, false),
    };
    out.locked = play.hit(1) === undefined; // 還沒點過畫面時不發聲、也不出錯
    $('soundVolume').value = 30; $('soundVolume').dispatchEvent(new Event('input'));
    $('crowdOn').checked = false; $('crowdOn').dispatchEvent(new Event('change'));
    out.label = $('volumeText').textContent; return out;
  });
  assert.ok(r.smash.db > r.clear.db + 2 && r.clear.db > r.drop.db + 2 && r.drop.db > r.step.db, JSON.stringify(r));
  assert.ok(r.smash.db > r.roar.db && r.roar.db > r.polite.db + 4, JSON.stringify(r));
  assert.ok(r.all.peak < 1, '同時發聲也不破音：' + r.all.peak);
  assert.ok(r.mute.peak < .001 && r.noCrowd.peak < .001, '音量 0 與關閉觀眾聲');
  assert.equal(r.locked, true); assert.equal(r.label, '30%');
  await page.goto(server.url + '?debug');
  assert.deepEqual(await page.eval(() => [document.getElementById('soundVolume').value, document.getElementById('crowdOn').checked]), ['30', false]);
  // 手機第一次點按（放開手指）後，聲音就要真的啟動。
  await page.eval(() => { const A = window.AudioContext; window.AudioContext = class extends A { constructor() { super(); window.__audio = this; } }; });
  await page.tap('#padMain');
  assert.equal(await page.eval(async () => { for (let i = 0; i < 60 && window.__audio?.state !== 'running'; i++) await new Promise(r => setTimeout(r, 50)); return window.__audio?.state; }), 'running');
}));

test('介面排版：各種螢幕尺寸不重疊、不超出畫面', { timeout: 90000 }, async () => {
  for (const [width, height, mobile = true] of [[667, 375], [844, 390], [932, 430], [360, 640], [390, 844], [768, 1024], [1024, 700, false], [1440, 900, false]])
    await withPage(`layout-${width}x${height}`, { width, height, mobile }, async page => {
      const r = await page.eval(async () => {
        const g = window.__game, $ = id => document.getElementById(id), bad = [];
        const shown = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
        const check = (state, selectors) => {
          if (document.documentElement.scrollWidth > innerWidth) bad.push(state + '：頁面可以左右捲動 ' + document.documentElement.scrollWidth);
          const list = selectors.map(s => [s, document.querySelector(s)]).filter(([, e]) => shown(e)).map(([s, e]) => [s, e.getBoundingClientRect()]);
          list.forEach(([a, p], i) => {
            if (p.left < -1 || p.right > innerWidth + 1) bad.push(`${state}：${a} 超出畫面`);
            for (const [b, q] of list.slice(i + 1))
              if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) bad.push(`${state}：${a} 和 ${b} 重疊`);
          });
          if (matchMedia('(pointer:coarse)').matches)
            for (const b of document.querySelectorAll('.landscape-tools button,.padActions button,.tabs button,#quickMenu nav button,.primary,.rc-actions button'))
              if (shown(b) && b.getBoundingClientRect().height < 43.5) bad.push(`${state}：${b.id || b.textContent} 高度只有 ${b.getBoundingClientRect().height}`);
        };
        const court = ['.hud', '#liveScore', '.landscape-tools', '#stick', '#padActions', '#aimHud', '#jumpHud', '#guide'];
        const fixed = court.filter(s => s !== '#aimHud' && s !== '#jumpHud'); // 橫屏時這兩顆在 #padActions 裡面
        const inPad = () => $('padActions').contains($('aimHud'));
        g.renderer.setAnimationLoop(null); g.padLabels();
        // 闖關賽的關卡表：內容最長的一關也要整張放得下、「開打」按得到。
        const table = innerWidth > innerHeight ? ['#tourCard', '.hud', '#liveScore', '.landscape-tools'] : ['#tourCard', '.hud', '#liveScore'];
        g.tour.progress = [7, 7, 7, 1, 1, 1, 1, 0];
        for (let i = 0; i < 8; i++) {
          g.tour.open(i); check('關卡表', table); const c = $('tourCard').getBoundingClientRect(), go = $('tourGo').getBoundingClientRect();
          if (c.top < 0 || c.bottom > innerHeight || go.bottom > c.bottom || document.elementFromPoint(go.x + go.width / 2, go.y + go.height / 2) !== $('tourGo')) bad.push(`關卡表：第 ${i + 1} 關放不下`);
        }
        $('tourCard').querySelector('.tour-close').click();
        check('首頁', fixed); if (matchMedia('(pointer:coarse)').matches && !shown($('quickSetup'))) bad.push('首頁：看不到快速設定');
        $('match').click(); $('coachSkip').click(); g.padLabels();
        check('發球', inPad() ? fixed : court);
        g.match.input(false); for (let i = 0; i < 90; i++) g.update(1 / 120, 1 / 120, false); g.padLabels(); g.trainingHUD();
        check('來回', inPad() ? fixed : court);
        g.match.score = [21, 19]; g.state = 'finished'; g.showResult(0);
        // 內容放到最多：六項能力、關鍵失分、練弱點按鈕都出現時也要放得下。
        $('rcAbilities').innerHTML = Array(6).fill('<div class="rc-ab"><span>站位</span><b>82</b><em class="up">↑4</em></div>').join('');
        $('rcKey').hidden = $('rcPractice').hidden = false; $('rcKey').textContent = '關鍵失分（14 : 15）：反手後場回球太短，被對手殺球得分。'; $('rcPractice').textContent = '練弱點：出拍時機';
        g.padLabels();
        check('結算', ['#resultCard', '.hud', '#liveScore', '.landscape-tools', '#stick', '#padActions'].slice(0, innerWidth > innerHeight ? 6 : 4));
        const card = $('resultCard').getBoundingClientRect(), again = $('rcAgain').getBoundingClientRect();
        if (card.top < 0 || card.bottom > innerHeight && innerWidth > innerHeight) bad.push('結算：卡片超出畫面');
        if (again.bottom > card.bottom || document.elementFromPoint(again.x + again.width / 2, again.y + again.height / 2) !== $('rcAgain')) bad.push('結算：「再打一場」按不到');
        $('resultCard').hidden = true; g.padLabels();
        if (shown($('padMenu'))) {
          $('padMenu').click();
          for (const b of document.querySelectorAll('[data-menu]')) if (b.tagName === 'BUTTON') { b.click(); check('選單 ' + b.textContent, ['.topline', 'aside', '.landscape-tools']); }
        }
        return bad;
      });
      assert.deepEqual(r, [], `${width}×${height}`);
    });
});

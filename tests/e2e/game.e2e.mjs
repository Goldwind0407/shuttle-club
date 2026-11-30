// 瀏覽器端對端測試：npm run e2e
// 實際開啟遊戲（無頭 Chrome、手機橫向尺寸），模擬玩家操作，檢查比賽、回放、觸控、課程、撲球、飛撲與教學輔助。
// 失敗時截圖存到 tests/e2e/output/。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve, launch } from './browser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'output');
let server, browser;

before(async () => { server = await serve(path.resolve(here, '../../public')); browser = await launch(); fs.mkdirSync(outDir, { recursive: true }); });
after(() => { browser?.close(); server?.close(); });

/** 開一個乾淨的分頁（清掉上一個測試存下的設定），跑完自動關閉；失敗時截圖。 */
async function withPage(name, opts, fn) {
  const page = await browser.page(opts);
  try {
    const origin = server.url.replace(/\/$/, '');
    await page.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
    await page.goto(server.url + '?debug');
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
      clips: Array.from(motion.actions.keys()).sort(), rate, moving,
      clones: new Set(rigs.map(rig => rig.getObjectByName('LHip'))).size,
      displacement: origin.distanceTo(player.root.position),
      restored: joints.every((joint, i) => Math.abs(joint.quaternion.dot(saved[i])) > .99999)
    };
  });
  assert.deepEqual(result.clips, ['idle', 'lunge', 'ready', 'run', 'split-step']);
  assert.equal(result.clones, 4);
  assert.equal(result.displacement, 0);
  assert.equal(result.rate, 1);
  assert.ok(result.moving && result.restored);
}));

test('載入：沒有錯誤訊息，雙指縮放已鎖定', { timeout: 60000 }, () => withPage('boot', {}, async page => {
  const r = await page.eval(() => ({ error: document.getElementById('error').textContent, viewport: document.querySelector('meta[name=viewport]').content, state: __game.state }));
  assert.equal(r.error, '');
  assert.match(r.viewport, /user-scalable=no/);
  assert.match(r.viewport, /maximum-scale=1/);
  assert.equal(r.state, 'free');
}));

test('比賽：純跑位打完數分，慢動作回放有軌跡與落點', { timeout: 120000 }, () => withPage('match', {}, async page => {
  const r = await page.eval(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms)), g = __game;
    document.getElementById('pointsTarget').value = '5';
    document.getElementById('footworkOnly').checked = true;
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
  for (const step of ['#padView', '#padView', '#padMenu', '#resumeGame']) {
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
  while (L.playing && performance.now() - t0 < 20000) await sleep(100);
  L.action();
  while (!['feed', 'passed', 'failed'].includes(L.phase) && performance.now() - t0 < 30000) { if (L.phase === 'serve') L.serveBall(L.item.serve); await sleep(40); }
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
    const sleep = ms => new Promise(r => setTimeout(r, ms)), p = __game.player;
    p.reset(4, -.8); await sleep(200);
    const x0 = p.root.position.x; p.startDive(p.root.position.clone().add(new p.root.position.constructor(2, 0, 0)));
    let pitch = 0; const t0 = performance.now();
    while (p.dive && performance.now() - t0 < 4000) { pitch = Math.max(pitch, Math.abs(p.pelvisRig.rotation.x)); await sleep(20); }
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
    new MutationObserver(() => titles.push(document.querySelector('#timingChip strong').textContent)).observe(document.getElementById('timingChip'), { subtree: true, childList: true, characterData: true });
    const phase = await eval('(' + open + ')')('double', 0);
    if (phase !== 'feed') return { phase };
    const kind = L.required === 'kill' ? 'smash' : L.required;
    g.player.target = new g.player.root.position.constructor(L.item.zone[0], 0, L.item.zone[1]);
    const stemOn = m.ball.stem.visible;
    L.input(kind);                                   // 球還在遠處就按：應該揮空並在球到時提示「太早」
    let t0 = performance.now();
    while (L.phase === 'feed' && !m.canPlay('clear', g.player) && performance.now() - t0 < 10000) await sleep(5);
    await sleep(30);
    if (L.phase === 'feed') L.input(kind);           // 球進入可擊範圍再按
    t0 = performance.now();
    while (performance.now() - t0 < 1500 && titles.length < 2) await sleep(20);
    const box = document.getElementById('heightGuide'); box.checked = false; box.dispatchEvent(new Event('change'));
    await sleep(150);
    return { phase: L.phase, titles, stemOn, stemOff: !m.ball.stem.visible || !m.ball.model.visible };
  }, openLesson.toString());
  assert.equal(r.phase !== undefined, true);
  assert.ok(r.stemOn, '送球時顯示高度輔助線');
  assert.ok(r.stemOff, '關閉設定後隱藏高度輔助線');
  assert.match(r.titles[0] || '', /^太早/, '第一下應提示太早，實際：' + JSON.stringify(r.titles));
  assert.match(r.titles[1] || '', /^(準|早|晚)/, '第二下應提示時機，實際：' + JSON.stringify(r.titles));
}));

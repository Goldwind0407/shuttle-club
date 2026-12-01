import test from 'node:test';
import assert from 'node:assert/strict';
import { gameWinner, lineCall } from '../public/src/rules.js';
import { playbackRate, directorShot, isHighlight, highlightStart } from '../public/src/replay-director.js';

test('21 分制：20 平須領先 2 分，30 分封頂', () => {
  assert.equal(gameWinner([21, 19]), 0);
  assert.equal(gameWinner([21, 20]), null);
  assert.equal(gameWinner([20, 22]), 1);
  assert.equal(gameWinner([29, 29]), null);
  assert.equal(gameWinner([30, 29]), 0);
});

test('15 分新制：14 平須領先 2 分、21 分封頂；5 分快速賽先到先贏', () => {
  assert.equal(gameWinner([15, 13], 15), 0);
  assert.equal(gameWinner([15, 14], 15), null);
  assert.equal(gameWinner([16, 14], 15), 0);
  assert.equal(gameWinner([20, 20], 15), null);
  assert.equal(gameWinner([21, 20], 15), 0);
  assert.equal(gameWinner([5, 4], 5), 0);
});

test('判界：壓線算界內，回報離線距離', () => {
  assert.equal(lineCall({ x: 3.05, z: 6.7 }).in, true);
  const out = lineCall({ x: 3.08, z: 3 });
  assert.equal(out.in, false); assert.ok(Math.abs(out.margin + .03) < 1e-9);
  assert.equal(lineCall({ x: 2.8, z: 3 }, { single: true }).in, false);
  assert.equal(lineCall({ x: 0, z: -1 }).in, false);
});

test('發球判界：短發未過前發球線、雙打超過後發球線、發錯邊皆為界外', () => {
  const o = { serve: true, serverX: 1, receiverSign: -1 };
  assert.equal(lineCall({ x: -1, z: -1.9 }, o).in, false);
  assert.equal(lineCall({ x: -1, z: -6.2 }, o).in, false);
  assert.equal(lineCall({ x: -1, z: -6.2 }, { ...o, single: true }).in, true);
  assert.equal(lineCall({ x: 1, z: -3 }, o).in, false);
  assert.equal(lineCall({ x: -1, z: -3 }, o).in, true);
});

test('重播速度曲線連續，關鍵擊球降到約 0.15×', () => {
  const events = [{ t: 1, kind: 'clear' }, { t: 2.5, kind: 'smash' }, { t: 3.2, kind: 'clear' }];
  assert.ok(Math.abs(playbackRate(2.5, events, 4) - .15) < 1e-9);
  assert.ok(Math.abs(playbackRate(4, events, 4) - .12) < 1e-9);
  assert.equal(playbackRate(0, events, 4), .85);
  let prev = playbackRate(0, events, 4), maxJump = 0;
  for (let t = .001; t < 5; t += .001) { const r = playbackRate(t, events, 4); maxJump = Math.max(maxJump, Math.abs(r - prev)); prev = r; }
  assert.ok(maxJump < .01, '速度不可硬切：' + maxJump);
});

test('導播鏡頭：關鍵擊球特寫、落地鷹眼、其餘主轉播', () => {
  const events = [{ t: 1, kind: 'clear' }, { t: 2.5, kind: 'smash' }];
  assert.equal(directorShot(.2, events, 4), 'broadcast');
  assert.equal(directorShot(2.4, events, 4), 'close');
  assert.equal(directorShot(3.8, events, 4), 'landing');
  assert.equal(isHighlight({ hits: 4, lastKind: 'smash' }), true);
  assert.equal(isHighlight({ hits: 2, lastKind: 'smash' }), false, '發球後一拍就結束的短球不算');
  assert.equal(isHighlight({ hits: 8, lastKind: 'clear' }), false);
  assert.equal(isHighlight({ hits: 12, lastKind: 'clear' }), true);
  assert.equal(isHighlight({ hits: 3, lastKind: 'smash', fault: true }), false);
  assert.equal(isHighlight({ hits: 1, lastKind: 'lowServe', cord: true }), true);
  assert.equal(highlightStart([{ t: 1 }, { t: 2 }, { t: 3 }, { t: 4 }], 0), 1.4);
});

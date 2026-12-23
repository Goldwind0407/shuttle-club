// 闖關賽的規則：開放順序、星星、獎品、存檔整理，以及各關對手的強度。
import test from 'node:test';
import assert from 'node:assert/strict';
import { KITS, RACKETS, STAGES, STAR, cleared, earn, goalCount, isOpen, nextStage, owned, rewardOf, settle, starText, tidy, totalStars } from '../public/src/game/tour.js';
import { AI_LEVELS, AI_STYLES, PLAYER_STRAIN, blendLevel, tuneLevel } from '../public/src/game/ai.js';

const none = () => tidy([]);

test('關卡：8 關資料完整，分數與強度一路往上，每一關都有獎品', () => {
  assert.equal(STAGES.length, 8);
  STAGES.forEach((s, i) => {
    assert.ok(AI_STYLES[s.style] && s.name && s.rival && s.story && s.look.style, s.name);
    assert.ok(s.lost < s.points, s.name + '：失分條件要小於決勝分');
    assert.ok(starText(s).length === 3 && starText(s).every(t => t && !t.includes('undefined')), s.name);
    if (i) assert.ok(s.points >= STAGES[i - 1].points && s.level >= STAGES[i - 1].level, s.name);
    assert.ok(rewardOf(i), s.name + ' 沒有獎品');
  });
  const stages = [...Object.values(KITS), ...Object.values(RACKETS)].map(x => x.stage).filter(Boolean);
  assert.deepEqual(stages.sort(), [1, 2, 3, 4, 5, 6, 7, 8], '獎品不重複也不漏');
});

test('星星：贏球才有星；失分與挑戰分開算；不同場拿到的會累積', () => {
  const s = STAGES[0], stats = { longest: s.goal.n };
  assert.equal(earn(s, [3, 5], stats), 0, '輸了沒有星');
  assert.equal(earn(s, [5, s.lost + 1], { longest: 1 }), STAR.win);
  assert.equal(earn(s, [5, s.lost], stats), 7);
  const a = settle(none(), 0, STAR.win + STAR.goal), b = settle(a.progress, 0, STAR.win + STAR.lost);
  assert.equal(a.reward.label, '球拍「日出橘」'); assert.equal(b.reward, null, '獎品只送一次');
  assert.equal(b.fresh, STAR.lost); assert.equal(b.progress[0], 7); assert.equal(totalStars(b.progress), 3);
  assert.equal(settle(none(), 0, 0).reward, null);
});

test('挑戰：殺球與撲球一起算、吊球、來回拍數、飛撲救球', () => {
  const at = kind => ({ goal: { kind, n: 1 } });
  assert.equal(goalCount(at('smash'), { won: { smash: 2, kill: 1, clear: 5 } }), 3);
  assert.equal(goalCount(at('drop'), { won: { drop: 2 } }), 2);
  assert.equal(goalCount(at('rally'), { longest: 9 }), 9);
  assert.equal(goalCount(at('save'), { saves: 1 }), 1);
  assert.equal(goalCount(at('smash'), {}), 0);
});

test('進度：前一關贏了才開放下一關；存檔缺損也能用；沒拿到的獎品不能穿', () => {
  let p = none();
  assert.ok(isOpen(p, 0) && !isOpen(p, 1)); assert.equal(nextStage(p), 0);
  p = settle(p, 0, STAR.win).progress;
  assert.ok(isOpen(p, 1) && !isOpen(p, 2)); assert.equal(nextStage(p), 1); assert.equal(cleared(p), 1);
  assert.ok(owned(p, KITS.blue) && owned(p, RACKETS.sunrise) && !owned(p, KITS.night));
  assert.equal(nextStage(STAGES.map(() => 1)), 7, '全破後停在最後一關');
  for (const bad of [null, undefined, 'x', {}, [9, 'a', -1, null, 3]]) assert.ok(tidy(bad).length === 8 && tidy(bad).every(n => Number.isInteger(n) && n >= 0 && n <= 7), JSON.stringify(bad));
});

test('對手強度可以取中間值：整數等於原本三級，中間值落在兩級之間', () => {
  ['easy', 'normal', 'hard'].forEach((k, i) => {
    for (const single of [false, true]) {
      const { playerStrain, ...L } = tuneLevel(blendLevel(i, single), AI_STYLES.balanced), want = tuneLevel(AI_LEVELS[k], AI_STYLES.balanced, single);
      assert.equal(playerStrain, PLAYER_STRAIN[k]);
      for (const key of ['speed', 'delay', 'read', 'misread', 'strain', 'smash', 'open']) assert.ok(Math.abs(L[key] - want[key]) < 1e-9, `${k} ${key}`);
    }
  });
  const [a, m, b] = [0, 0.5, 1].map(t => blendLevel(t));
  assert.ok(a.speed < m.speed && m.speed < b.speed && a.delay > m.delay && m.delay > b.delay);
  assert.ok(a.width[0] < m.width[0] && m.width[0] < b.width[0]);
});

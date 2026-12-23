// 戰術教室：課程資料與演練流程。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import { clamp, el, storage, v } from './core.js';
import { hitSound, play } from './sound.js';
import { coach, noKeys, serveContact, shotLabel, shotNames, trainingPrefs } from './prefs.js';
import { SWING_LEAD } from './player.js';

export const lessons = [
  {
    title: '挑高後展開防守',
    story: '你剛在右前場被迫挑高。對手在後場球頭上方準備下壓，搭檔已退到左半邊。你要守哪裡？',
    setup: [
      [1.3, 1],
      [-1.5, 3.8],
      [-1.4, -5.5],
      [0.4, -1.8],
    ],
    ball: [-1.4, 2.65, -5.4],
    zone: [1.5, 3.8],
    accept: (x, z) => x > 0.55 && z > 2.7 && z < 5.4,
    why: '搭檔守左，你從網前退到右側中場。兩人並排，才能分擔殺球的寬度。',
  },
  {
    title: '搭檔後場下壓',
    story: '搭檔在右後場打出直線下壓球。對手低手接球，可能擋回網前。你要在哪裡攔下一拍？',
    setup: [
      [-1.4, 3.9],
      [1.7, 5.6],
      [1.4, -3.2],
      [-1.5, -3.7],
    ],
    ball: [1.5, 1, -2.7],
    zone: [0.8, 1.85],
    accept: (x, z) => x > -0.15 && x < 2.25 && z > 0.65 && z < 2.6,
    why: '後場由搭檔繼續施壓。你移到前場略偏球側，舉拍封住直線擋網，仍能照顧中路。',
  },
  {
    title: '搭檔上網後補空檔',
    story: '搭檔已從右側上前搓出貼網球，對手只能在網帶下方接球。若他挑過搭檔頭頂，你要在哪裡接應？',
    setup: [
      [-1.5, 2.9],
      [1.6, 1.1],
      [1.55, -0.8],
      [-0.5, -4.9],
    ],
    ball: [1.45, 1.22, -0.85],
    zone: [0, 4.8],
    accept: (x, z) => Math.abs(x) < 1.65 && z > 3.7 && z < 6.15,
    why: '搭檔留在前場封網，你補到中後場，保留往兩個後角啟動的空間。',
  },
];
lessons.push(
  {
    title: '短發球後封網',
    story: '你從右邊發短球，搭檔已在你後面。對手在網前接發，你要優先照顧哪裡？',
    setup: [
      [1.25, 2.65],
      [-0.4, 4.5],
      [-1, -1.95],
      [0.8, -4.7],
    ],
    ball: [-0.85, 1.4, -1.65],
    zone: [0.15, 1.8],
    accept: (x, z) => Math.abs(x) < 1 && z > 1 && z < 2.35,
    why: '發短後向前靠近中路，舉拍準備截住推向網前的回球。搭檔負責越過你的球。',
  },
  {
    title: '後場隊友跟進',
    story: '搭檔從右後場殺出短球，隨球上前追壓。你原本在前場，怎麼讓出直線並接手後場？',
    setup: [
      [0.3, 1.9],
      [1.6, 5.35],
      [1.4, -2.8],
      [-1.4, -3.9],
    ],
    ball: [1.5, 0.9, -2.35],
    zone: [-0.65, 4.2],
    accept: (x, z) => x < 0.45 && x > -1.9 && z > 3.4 && z < 5.55,
    why: '搭檔沿右側跟進，你從另一側斜退，避免堵住他的路。等他確實上前才交換前後分工。',
  },
);
export const singlesLessons = [
  {
    title: '後角打高遠後回位',
    story: '你在右後角把球打到對手同側底線。對手仍在球後，你要從後角回到哪裡等下一拍？',
    setup: [[2, 5.95], null, [1.9, -5.8], null],
    ball: [1.9, 2.5, -5.6],
    zone: [0.5, 3.6],
    accept: (x, z) => x > -0.25 && x < 1.35 && z > 2.85 && z < 4.55,
    why: '利用高球的飛行時間離開底角，回到稍偏直線的中場，在對方擊球時準備再次啟動。',
  },
  {
    title: '緊貼網前的回球',
    story: '你在左前場搓出貼網直線球，對手只能低手接。要怎麼守住可能的回放，又保留後退空間？',
    setup: [[-1.95, 0.7], null, [-1.7, -1.15], null],
    ball: [-1.7, 1.15, -0.75],
    zone: [-1, 2.05],
    accept: (x, z) => x < -0.25 && x > -1.85 && z > 1.25 && z < 2.9,
    why: '從弓箭步回收一兩步，靠近球側準備撲網，同時讓身體恢復平衡以便轉身追挑球。',
  },
  {
    title: '追直線吊球',
    story: '對手從你右側的後場把球吊向同側前場。你在中場看清球路後，第一段移動要往哪裡？',
    setup: [[0, 3.65], null, [1.9, -5.4], null],
    ball: [1.9, 0.85, 1.2],
    zone: [1.72, 1.27],
    accept: (x, z) => x > 0.9 && z < 2.05,
    why: '從中場斜向右前啟動，用最後一步跨向球，爭取在身體前方接觸。',
  },
  {
    title: '殺球後跟進',
    story: '你從左後場向直線下壓，對手失去平衡，拍面朝上擋出短球。下一拍在哪裡接？',
    setup: [[-1.8, 5.15], null, [-1.65, -3.6], null],
    ball: [-1.65, 1, 1.55],
    zone: [-1.45, 1.72],
    accept: (x, z) => x < -0.6 && z > 0.6 && z < 2.55,
    why: '看到對方擋短後沿球側跟進。跨步接前場球，能把上一拍的壓力延續下去。',
  },
  {
    title: '轉身追過頂挑球',
    story: '你在右前場壓網，對手從低點挑向你的左後角。哪個區域能讓你趕到球後？',
    setup: [[1.35, 1.55], null, [1.45, -1.1], null],
    ball: [-1.85, 2.1, 5.65],
    zone: [-1.85, 5.95],
    accept: (x, z) => x < -0.95 && z > 5.05,
    why: '先轉髖側身，再往左後角移動。保留身前的擊球空間，避免一路面網倒退。',
  },
];
// 每段示範指定擊球者、弧線高度與畫面提示。索引順序為藍、青、紅、橘。
export const demoShots = {
  double: [
    [0, 2.6, '藍衣挑高，對手取得下壓機會'],
    [1, 0.65, '青衣從右後場向下壓'],
    [1, 0.54, '青衣在網前搓球'],
    [0, 0.75, '藍衣斜線短發球'],
    [1, 0.65, '青衣下壓，接著由右側跟進'],
  ],
  single: [
    [0, 2.8, '藍衣打出直線高遠球'],
    [0, 0.52, '藍衣在左前場貼網回放'],
    [2, 1, '紅衣從後場吊直線'],
    [2, 1, '紅衣低手擋向前場'],
    [2, 2.6, '紅衣斜線挑過藍衣頭頂'],
  ],
};
// 練習編目以發接發、網前、中場、後場與攻守轉換為主。
export function addScenario(course, title, story, setup, ball, zone, why, shot, response) {
  const list = course === 'single' ? singlesLessons : lessons;
  list.push({
    title,
    story,
    setup,
    ball,
    zone,
    why,
    response,
    accept: (x, z) => Math.hypot((x - zone[0]) / 0.9, (z - zone[1]) / 1.05) <= 1,
  });
  demoShots[course].push(shot);
}
export function single(title, story, player, opponent, ball, zone, why, shot, response) {
  addScenario('single', title, story, [player, null, opponent, null], ball, zone, why, shot, response);
}
single(
  '發接發｜接短發球',
  '對手從左側短發到你的右發球區。從準備位置往哪一步可以早點接球？',
  [1, 3.7],
  [-1, -2.3],
  [0.7, 1, 2.15],
  [0.75, 2.05],
  '向前跨出持拍腳，在身前接觸球，後腿保留回推力量。',
  [2, 0.75, '紅衣斜線短發球'],
);
single(
  '發接發｜追高遠發球',
  '對手發高遠球到左後場，你原本站在左發球區中段。',
  [-0.9, 3.3],
  [1, -3],
  [-2, 2.2, 6],
  [-1.95, 6.15],
  '先轉肩側身後移，爭取在球落到肩後前建立擊球位置。',
  [2, 3, '高遠發球飛向底線'],
  'smash',
);
single(
  '網前｜撲鬆高網球',
  '對手在右側回放過高。當球還高於網帶時，哪裡有截擊機會？',
  [0.4, 2.75],
  [1.5, -1.1],
  [1.45, 1.85, 0.8],
  [1.45, 1.05],
  '持拍腳向球側跨出，拍頭在自己半場短促下壓，接著收回跨步。',
  [2, 0.78, '網球浮起，藍衣可以搶高點'],
  'kill',
);
single(
  '中場｜防守直線殺球',
  '對手在左後角高點下壓，球正往你的左側中場來。',
  [0.1, 3.7],
  [-2, -5],
  [-1.95, 0.85, 3.85],
  [-1.65, 3.9],
  '降低重心向球側蹬步，拍子放在身前，保留擋網或挑球空間。',
  [2, 0.24, '紅衣直線殺向左側'],
);
single(
  '中場｜平抽追身後的空檔',
  '對手從右中場平抽對角，來球速度快且落向左側。',
  [0.7, 3.2],
  [1.8, -3.15],
  [-1.75, 1.3, 3.35],
  [-1.5, 3.5],
  '用短促側步搶在身側前方截球，減少大幅引拍。',
  [2, 0.58, '對角平抽穿越中場'],
);
single(
  '後場｜短挑球搶攻',
  '對手挑球長度不足，你有時間繞到右中後場的球後。',
  [0, 3],
  [1.3, -1.2],
  [1.6, 2.35, 4.5],
  [1.55, 4.85],
  '先到球後並轉肩，擊球點在身體前上方時才有下壓角度。',
  [2, 2.1, '挑球未到底線，準備高點殺球'],
  'smash',
);
single(
  '後場｜反手角救球',
  '你剛從右側回動，對手把球推過你的左肩，球即將落入反手底角。',
  [0.85, 3.1],
  [-1.6, -2],
  [-2.12, 1.45, 5.85],
  [-1.95, 5.95],
  '先轉身追球，落後時以回深球換回位時間。',
  [2, 1.8, '推球越過藍衣左肩'],
);
single(
  '防守｜擋網後回收',
  '你從右側防守擋出直線網球。對手已追上，在低點準備回球。',
  [1.95, 4.15],
  [1.65, -1.3],
  [1.6, 1.05, -0.95],
  [0.78, 2.85],
  '收回防守跨步，向球側前移，但保留轉身追挑球的距離。',
  [0, 0.85, '藍衣把殺球擋回網前'],
);
single(
  '進攻｜吊斜線後補位',
  '你從左後場吊向對面右前角，對手趕到網下準備回直線。',
  [-1.9, 5.7],
  [1.7, -1.4],
  [1.75, 0.9, -1.1],
  [0.5, 3.05],
  '離開原來的後角，向新的球側回位，兼顧直線網球和後場挑球。',
  [0, 1.15, '斜線吊球改變下一拍的球側'],
);
single(
  '網前｜追對角勾球',
  '你在右前場等直線，對手拍面轉向，球勾向左網前。',
  [1.55, 1.95],
  [1.6, -0.95],
  [-1.85, 0.95, 0.9],
  [-1.58, 1.15],
  '先以小步調整方向，再朝左前跨步，維持能蹬回來的姿勢。',
  [2, 0.85, '勾對角落向另一側網前'],
);
single(
  '過渡｜解圍後準備下一拍',
  '你在左前場被迫低手挑高到對面右後角，對手已在球後。',
  [-1.85, 0.85],
  [1.9, -5.5],
  [1.9, 2.5, -5.45],
  [0.6, 3.8],
  '利用高球飛行時間後撤到中場，略偏對方直線，準備防下壓。',
  [0, 2.95, '高挑為藍衣爭取回位時間'],
);
export function doubles(title, story, setup, ball, zone, why, shot, response) {
  addScenario('double', title, story, setup, ball, zone, why, shot, response);
}
doubles(
  '發接發｜接短發搶前點',
  '你在右發球區接發，搭檔在身後。對手發向中線附近。',
  [
    [1, 3.15],
    [-0.55, 4.8],
    [-1, -2.2],
    [0.4, -4.4],
  ],
  [0.45, 1.05, 2.05],
  [0.55, 2.18],
  '朝接球點前跨，及早推球或回網，搭檔照顧後方。',
  [2, 0.72, '紅衣短發到中路'],
);
doubles(
  '發接發｜接偷後場',
  '你重心向前等短球，對手突然把球發向右後角。',
  [
    [1.25, 2.5],
    [-1.15, 4.25],
    [-1.2, -2.35],
    [1.2, -4.5],
  ],
  [2.1, 2.2, 5.65],
  [1.95, 5.8],
  '接發者轉身側移追球，搭檔留下空間讓你完成頭頂擊球。',
  [2, 2.1, '發球越過接發者頭頂'],
  'smash',
);
doubles(
  '網前｜撲第三拍',
  '你發短後站在前場，對手接發浮高到左側網前。',
  [
    [0.3, 2.15],
    [-0.5, 4.75],
    [-1.2, -2.25],
    [1, -4.4],
  ],
  [-1.4, 1.83, 0.85],
  [-1.2, 1.1],
  '前場球員先截高球，短揮拍後繼續守網，後場搭檔保護挑球。',
  [2, 0.88, '接發球回得鬆高'],
  'kill',
);
doubles(
  '中場｜平抽守自己的半邊',
  '雙方快速平抽。搭檔守右，來球斜穿到你的左側。',
  [
    [-0.65, 3.7],
    [1.5, 3.5],
    [1.6, -3.2],
    [-1.6, -3.6],
  ],
  [-2.25, 1.35, 3.25],
  [-1.9, 3.35],
  '短步側移，用身前拍面截球，搭檔繼續封住另一側。',
  [2, 0.6, '平抽穿向左半場'],
);
doubles(
  '中場｜中路來球分工',
  '你在左側且持右手拍，中路球落在你的正手側，搭檔已喊你接。',
  [
    [-1.55, 3.65],
    [1.6, 3.8],
    [0.9, -3.1],
    [-1.5, -3.8],
  ],
  [0.05, 1.3, 3.4],
  [-0.24, 3.55],
  '用小步向中間接球，留出揮拍空間；先溝通，避免兩支拍同時搶球。',
  [2, 0.62, '平球穿過兩人之間'],
);
doubles(
  '防守｜搭檔被拉到邊線',
  '搭檔在左邊線接殺，你原本守右邊。中間空隙突然加大。',
  [
    [2.35, 3.95],
    [-2.6, 4.15],
    [-1.8, -5.3],
    [0.1, -1.9],
  ],
  [-2.5, 0.85, 4.05],
  [0.72, 3.85],
  '向中間收半步，仍保有向右蹬出的距離，別一路跟到搭檔身旁。',
  [2, 0.24, '紅衣殺向青衣的外側'],
);
doubles(
  '防守｜防對角殺球',
  '對手在右後角起拍，搭檔已守直線。球斜線飛向你的左半場。',
  [
    [-0.35, 3.55],
    [1.65, 3.65],
    [1.95, -5.35],
    [0.7, -1.7],
  ],
  [-1.85, 0.88, 4.05],
  [-1.55, 4.05],
  '與搭檔保持左右寬度，往左側低重心接殺。',
  [2, 0.25, '紅衣殺向斜線空檔'],
);
doubles(
  '轉攻｜擋網者跟進',
  '搭檔在左半場擋出貼網短球並往前跟，你還在右中場。',
  [
    [1.7, 3.35],
    [-1.4, 3.65],
    [-1.7, -2.15],
    [1, -4.65],
  ],
  [-1.6, 1, -0.92],
  [0.2, 4.65],
  '搭檔往前，你補中後場；看到對手只能低手接時轉成前後陣形。',
  [1, 0.86, '青衣擋短後向前跟進'],
);
doubles(
  '進攻｜後場搶短挑',
  '你在後場準備，搭檔在網前封住直線。對手挑向右中後場卻沒有到底。',
  [
    [0, 5.45],
    [0.65, 1.75],
    [1.45, -1.2],
    [-1.55, -3.7],
  ],
  [1.7, 2.35, 4.4],
  [1.55, 4.85],
  '後場球員移到球後攻擊，前場搭檔準備攔擋網。',
  [2, 2.05, '短挑球落在右側進攻區'],
  'smash',
);
doubles(
  '進攻｜前場讓過高球',
  '你在網前舉拍，對手挑球已越過頭頂，搭檔在左後場等球。',
  [
    [1.5, 1.25],
    [-1.9, 5.35],
    [-1.45, -1.1],
    [1.45, -3.9],
  ],
  [-1.9, 2.4, 5.55],
  [-0.65, 2.05],
  '留球給後場搭檔，前場橫移到球側，準備攔下一拍。',
  [2, 2.55, '挑球越過藍衣，青衣準備進攻'],
);
doubles(
  '轉守｜後場搭檔被迫回高',
  '搭檔從左後角失去平衡，只能挑高。你原本在前場等截擊。',
  [
    [0.25, 1.65],
    [-2, 5.85],
    [1.9, -5.35],
    [-0.4, -1.8],
  ],
  [1.85, 2.45, -5.5],
  [1.35, 3.85],
  '撤到搭檔另一側，從前後進攻轉成左右防守，準備接對手的直線下壓。',
  [1, 2.9, '青衣被動回高，輪到紅隊進攻'],
);
single(
  '發球｜高遠發球後接下一拍',
  '從右區發高遠球到斜對角底線，回到準備區後處理對手的回球。',
  [1, 3.6],
  [-1.65, -5.7],
  [-1.65, 2, -5.7],
  [0.35, 3.45],
  '利用高球時間回位，看到對手回球後再移向擊球點。',
  [0, 3.2, '高遠發球飛向斜對角後場'],
);
singlesLessons.at(-1).serve = 'highServe';
lessons[3].serve = 'lowServe';
// 每課安排一個可觀察的回球任務；防守與補位課接受安全回球，搶攻課要求指定球種。
export const lessonReturns = {
  single: [
    'clear',
    'drop',
    'drop',
    'drop',
    'clear',
    'drop',
    'smash',
    'kill',
    'clear',
    'clear',
    'smash',
    'clear',
    'drop',
    'drop',
    'drop',
    'clear',
    'clear',
  ],
  double: [
    'clear',
    'kill',
    'smash',
    'drop',
    'clear',
    'drop',
    'smash',
    'kill',
    'clear',
    'clear',
    'clear',
    'clear',
    'clear',
    'smash',
    'kill',
    'clear',
  ],
};
export class TacticsLesson {
  constructor(game) {
    this.g = game;
    this.camera = new T.PerspectiveCamera(42, 1, 0.04, 110);
    this.trail = new T.Line(
      new T.BufferGeometry(),
      new T.LineDashedMaterial({ color: 0xffdc75, dashSize: 0.17, gapSize: 0.09 }),
    );
    game.scene.add(this.trail);
    this.reset();
  }
  get course() {
    return el('course').value;
  }
  get items() {
    return this.course === 'single' ? singlesLessons : lessons;
  }
  get item() {
    return this.items[this.index];
  }
  progress() {
    const q = storage.read('lessons-' + this.course, { done: [], attempted: [], first: 0, index: 0 }),
      valid = a =>
        Array.isArray(a) ? [...new Set(a.filter(i => Number.isInteger(i) && i >= 0 && i < this.items.length))] : [];
    return {
      done: valid(q.done),
      attempted: valid(q.attempted),
      first: Math.min(this.items.length, Math.max(0, Number.isInteger(q.first) ? q.first : 0)),
      index: Number.isInteger(q.index) ? clamp(q.index, 0, this.items.length - 1) : 0,
    };
  }
  save() {
    storage.write('lessons-' + this.course, {
      done: [...this.completed],
      attempted: [...this.attempted],
      first: this.correct,
      index: this.index,
    });
    storage.write('lastCourse', this.course);
    el('resumeLesson').hidden = el('resumeMobile').hidden = false;
  }
  catalog() {
    el('completion').textContent =
      '已完成 ' +
      this.completed.size +
      ' / ' +
      this.items.length +
      ' 課 · 待練習 ' +
      (this.items.length - this.completed.size) +
      ' 課';
    const picker = el('lessonPick');
    picker.replaceChildren(
      ...this.items.map(
        (item, i) =>
          new Option((this.completed.has(i) ? '✓ 已完成 ' : '○ 待練習 ') + (i + 1) + ' · ' + item.title, String(i)),
      ),
    );
    picker.value = String(this.index);
    document
      .querySelectorAll('[data-library]')
      .forEach(b => b.setAttribute('aria-pressed', b.dataset.library === this.course));
    el('lessonList').replaceChildren(
      ...this.items.map((item, i) => {
        const b = document.createElement('button');
        b.textContent = (this.completed.has(i) ? '✓ 已完成 ' : '○ 待練習 ') + (i + 1) + '　' + item.title;
        b.onclick = () => {
          picker.value = String(i);
          picker.onchange();
          if (document.body.classList.contains('landscape-menu')) el('padMenu').click();
        };
        return b;
      }),
    );
    el('lessonList').scrollTop = 0;
  }
  reset() {
    this.phase = 'idle';
    this.message = '';
    const progress = this.progress();
    this.completed = new Set(progress.done);
    this.attempted = new Set(progress.attempted);
    this.playing = false;
    this.g.cam.label();
    el('view').disabled = false;
    this.g.player.head.visible = true;
    this.trail.visible = false;
    this.index = T.MathUtils.clamp(progress.index || 0, 0, this.items.length - 1);
    this.correct = progress.first || 0;
    this.passed = false;
    this.tries = 0;
    el('demo').hidden = true;
    el('lesson').textContent = '開始情境課';
    el('lessonScore').textContent = this.correct + ' / ' + this.items.length;
    el('scenarioTitle').textContent = '戰術情境課';
    el('scenarioText').textContent = '先看球路示範，再接真實來球。站位、出拍時機與回球種類都會影響過關。';
    el('feedback').textContent = '';
    this.catalog();
    this.controls();
  }
  arrange() {
    const m = this.g.match;
    m.roster.flat().forEach((p, i) => {
      const place = this.item.setup[i];
      p.root.visible = !!place;
      if (place) p.reset(place[1], place[0]);
    });
    m.ball.model.visible = true;
    m.ball.model.position.set(...this.item.ball);
    this.g.court.goal.visible = false;
    this.g.court.route(null, null);
  }
  load() {
    this.tries = 0;
    this.passed = this.completed.has(this.index);
    this.save();
    this.catalog();
    el('lessonPick').value = String(this.index);
    el('feedback').textContent = '';
    el('demo').hidden = false;
    el('scenarioTitle').textContent = this.index + 1 + ' / ' + this.items.length + '　' + this.item.title;
    el('scenarioText').textContent = this.item.story;
    el('tip').textContent = this.item.story;
    this.startDemo();
  }
  startDemo() {
    if (this.g.state !== 'lesson') return;
    this.arrange();
    el('mode').textContent = '戰術示範';
    el('view').disabled = true;
    this.g.player.head.visible = true;
    this.clock = 0;
    this.demonstrated = false;
    this.playing = true;
    this.g.keys.clear();
    const [id, height, caption] = demoShots[this.course][this.index];
    this.hitter = this.g.match.roster.flat()[id];
    this.caption = caption;
    const from = this.item.serve ? serveContact(this.hitter, this.item.serve) : this.hitter.root.position.clone();
    if (!this.item.serve) from.y = Math.abs(from.z) > 4 ? 2.3 : 1.2;
    const to = v(...this.item.ball),
      ball = this.g.match.ball;
    const kind = this.item.serve || (height < 0.4 ? 'smash' : height < 1 ? 'drop' : 'clear');
    ball.launch(from, to, height < 1, kind, null, true);
    // 示範一律使用物理飛行時間，不再壓縮成固定秒數。
    this.demoRec = ball.snapshot();
    this.flightTime = ball.duration;
    this.responseRec = null;
    const samples = ball.points.map(p => p.clone());
    this.curve = {
      v0: from.clone(),
      getPoint(t) {
        const n = T.MathUtils.clamp(t, 0, 1) * (samples.length - 1),
          i = Math.min(samples.length - 2, Math.floor(n));
        return samples[i].clone().lerp(samples[i + 1], n - i);
      },
      getPoints(n) {
        return Array.from({ length: n + 1 }, (_, i) => this.getPoint(i / n));
      },
    };
    this.trail.geometry.dispose();
    this.trail.geometry = new T.BufferGeometry().setFromPoints(this.curve.getPoints(48));
    this.trail.computeLineDistances();
    this.trail.visible = true;
    this.g.match.ball.model.position.copy(from);
    this.hitter.swing(this.item.serve || (height < 1 ? 'drop' : 'clear'), from);
    this.dest = v(this.item.zone[0], 0, this.item.zone[1]);
    el('lesson').textContent = '跳過示範，進入演練';
    el('demo').hidden = true;
    this.controls();
  }
  animate(dt) {
    this.camera.aspect = this.g.cam.camera.aspect;
    this.camera.updateProjectionMatrix();
    this.g.cam.broadcast(this.camera);
    this.clock += dt;
    const g = this.g,
      t = this.clock,
      F = this.flightTime,
      ball = g.match.ball;
    if (!this.responseRec) ball.poseAt(this.demoRec, Math.min(t, F));
    if (this.item.response) {
      if (t >= F && !this.demonstrated) {
        this.demonstrated = true;
        const contact = this.curve.getPoint(1);
        g.player.impact(this.item.response, contact);
        ball.launch(
          contact,
          v(contact.x * 0.65, 0, -(this.item.response === 'kill' ? 2.9 : 4.2)),
          this.item.response !== 'clear',
          this.item.response,
          g.player,
          false,
          null,
          ball.velocity(),
          true,
        );
        g.player.followThrough(ball);
        this.responseRec = ball.snapshot();
        this.responseT0 = t;
      }
      if (this.responseRec) ball.poseAt(this.responseRec, t - this.responseT0);
    }
    if (this.hitter !== g.player) this.hitter.pose(dt);
    if (t > F * 0.45) {
      g.court.goal.visible = true;
      g.court.goal.position.set(this.dest.x, 0.03, this.dest.z);
      g.player.target = this.dest;
      g.player.update(dt, noKeys);
      g.court.route(g.player.root.position, this.dest);
      if (this.course === 'double' && (this.index === 4 || this.item.title === '轉攻｜擋網者跟進')) {
        g.match.mate.target = v(this.index === 4 ? 1.55 : -1.35, 0, 1.55);
        g.match.mate.update(dt, noKeys);
      }
    }
    el('guide').textContent =
      t < F * 0.86 ? '① ' + this.caption : t < F + 1.45 ? '② 看藍衣球員移向黃圈' : '③ ' + this.item.why;
    const end = Math.max(F + 3.6, this.responseRec ? this.responseT0 + this.responseRec.duration + 0.8 : 0);
    if (t >= end) this.endDemo();
  }
  endDemo() {
    this.playing = false;
    this.g.cam.label();
    el('view').disabled = false;
    this.g.player.head.visible = true;
    this.trail.visible = false;
    this.arrange();
    this.g.keys.clear();
    el('demo').hidden = false;
    this.phase = 'ready';
    if (this.passed) {
      this.g.player.reset(this.item.zone[1], this.item.zone[0]);
    }
    el('lesson').textContent = this.passed
      ? this.completed.size === this.items.length
        ? '查看課程結果'
        : '下一個情境'
      : '開始實戰演練';
    this.controls();
  }
  controls() {
    const live = this.g.state === 'lesson' && !this.playing;
    el('lessonShots').hidden = !(live && this.phase === 'feed');
    el('lessonServes').hidden = !(live && this.phase === 'serve');
  }
  get required() {
    return lessonReturns[this.course][this.index];
  }
  get requiredName() {
    return shotLabel(this.required, this.item.zone[1]);
  }
  begin() {
    this.arrange();
    this.passed = false;
    this.pending = null;
    this.lastAttempt = null;
    this.elapsed = 0;
    this.phase = 'setup';
    this.tries++;
    this.g.court.goal.visible = true;
    this.g.court.goal.position.set(this.item.zone[0], 0.03, this.item.zone[1]);
    el('demo').hidden = true;
    el('lesson').textContent = '重新開始這一球';
    if (this.item.serve) {
      this.phase = 'serve';
      this.g.player.servePrep = this.item.serve;
      this.say('選擇' + shotNames[this.item.serve] + '開球，再準備下一拍。');
    } else if (this.hitter.side === 1 || (this.course === 'double' && [10, 14].includes(this.index))) {
      this.phase = 'opening';
      this.g.match.ball.model.position.copy(this.curve.v0);
      this.hitter.swing(this.curve.v0.y > 2 ? 'smash' : 'clear', this.curve.v0);
      this.say('觀察第一拍，移動補位，準備' + this.requiredName + '。');
    } else this.feed();
    this.controls();
  }
  say(message) {
    this.message = message;
    el('feedback').textContent = message;
    el('guide').textContent = message;
  }
  serveBall(kind) {
    if (this.phase !== 'serve' || this.playing) return;
    if (kind !== this.item.serve) {
      this.fail('這球要練' + shotNames[this.item.serve] + '。');
      return;
    }
    const p = this.g.player,
      start = serveContact(p, kind);
    const to = v(-Math.sign(p.root.position.x || 1) * 1.25, 0, kind === 'lowServe' ? -2.25 : -6.05);
    p.impact(kind, start);
    this.g.match.ball.launch(start, to, kind === 'lowServe', kind);
    p.followThrough(this.g.match.ball);
    this.phase = 'served';
    this.say(shotNames[kind] + '已發出，準備接下一拍。');
    this.controls();
  }
  feed() {
    const g = this.g,
      m = g.match,
      ball = m.ball;
    const opponents = m.roster[1].filter(p => p.root.visible);
    const previous = ball.model.position;
    const hitter = opponents.reduce((a, b) =>
      a.root.position.distanceTo(previous) < b.root.position.distanceTo(previous) ? a : b,
    );
    const continuing = ['opening', 'served', 'relay'].includes(this.phase) && previous.z < 0;
    const start = continuing
      ? previous.clone()
      : hitter.root.position.clone().add(v(0.18, Math.abs(hitter.root.position.z) > 3 ? 2.15 : 1.35, 0.18));
    const x = this.item.zone[0],
      z = this.item.zone[1];
    const target = v(
      T.MathUtils.clamp(x + (x <= 0 ? -0.34 : 0.34), -2.5, 2.5),
      0,
      T.MathUtils.clamp(z - 0.12, 0.45, 6.4),
    );
    ball.launch(start, target, false, 'clear');
    // 教學減速只在「來球預測落點」輔助開啟時使用；關閉（實戰、擬真）即為真實球速。
    ball.speedScale = trainingPrefs().landing
      ? Math.min(0.83, ball.duration / Math.max(2.7, g.player.root.position.distanceTo(target) / 2.9 + 1.45))
      : 1;
    hitter.swing(this.required === 'clear' ? 'clear' : 'drop', start);
    g.player.prepare();
    this.phase = 'feed';
    this.pending = null;
    coach.reset();
    this.say(
      '移到黃圈，準備' +
        this.requiredName +
        '。' +
        (ball.speedScale < 1 ? '（教學減速 ' + Math.round(ball.speedScale * 100) + '%）' : ''),
    );
    this.controls();
  }
  input(kind) {
    if (this.phase !== 'feed' || this.playing) return;
    const p = this.g.player,
      b = this.g.match.ball.model.position;
    if (p.dive) return;
    if (kind === 'kill') {
      const t = this.g.match.diveTarget(p);
      p.swing('save', t);
      p.startDive(t);
      this.lastAttempt = '飛撲沒救到。';
      this.pending = { kind: 'save', ttl: 0.62, wait: 0.1 };
      return;
    }
    if (kind === 'smash' && !(p.pounce > 0) && p.side * b.z > 0 && Math.abs(b.z) < 2.6 && b.y > 1.2) {
      this.lastAttempt = this.g.match.diagnose('kill');
      p.swingTo('kill', b, 0.09);
      p.startPounce(b, 'kill');
      coach.tap();
      this.pending = { kind: 'kill', ttl: 0.32, wait: 0.09 };
      return;
    }
    this.lastAttempt = this.g.match.diagnose(kind);
    coach.tap();
    this.pending = { kind, ttl: Math.max(0.2, trainingPrefs().buffer) };
    // 球已在範圍內：先前揮（拍子後掉→往上甩）再擊球
    if (this.g.match.canPlay(kind)) {
      p.swingTo(kind, this.g.match.ballAhead(SWING_LEAD), SWING_LEAD);
      this.pending.wait = SWING_LEAD;
      this.pending.lead = true;
      this.pending.ttl += SWING_LEAD;
      return;
    }
    play.whiff();
    p.swing(kind, b);
    this.tryHit();
  }
  tryHit() {
    const g = this.g,
      m = g.match,
      p = g.player,
      kind = this.pending.kind;
    if (!m.canPlay('clear', p)) return;
    if (kind !== this.required) {
      this.fail(
        kind === 'save'
          ? '這一課不是練飛撲，要用「' + this.requiredName + '」回球。'
          : '球種選錯了。這個情境練習' +
              this.requiredName +
              (this.required === 'kill' ? '（網前按殺球鍵）' : '') +
              '。',
      );
      return;
    }
    if (!m.canPlay(kind, p)) return;
    if (!this.item.accept(p.root.position.x, p.root.position.z)) {
      this.fail('碰到球了，但還沒守住這一區。' + this.item.why);
      return;
    }
    const start = m.ball.model.position.clone();
    coach.hit(start.y);
    p.impact(kind, start);
    const to = v(
      -Math.sign(start.x || 1) * 1.45,
      0,
      kind === 'clear' ? -5.7 : kind === 'smash' ? -4.3 : kind === 'kill' ? -2.9 : -1.45,
    );
    m.ball.launch(start, to, kind !== 'clear', kind, p, false, null, undefined, el('footworkOnly').checked);
    p.followThrough(m.ball);
    /* 純跑位時自動回球不加隨機失誤：只評跑位，不因運氣碰網而失敗 */ hitSound(kind, true);
    this.pending = null;
    this.phase = 'return';
    this.say((p.backhand ? '反拍' : '正拍') + '命中 · ' + shotNames[kind]);
    this.controls();
  }
  fail(reason) {
    this.phase = 'failed';
    this.pending = null;
    this.attempted.add(this.index);
    this.save();
    this.catalog();
    this.say(reason);
    el('lesson').textContent = '重試這一球';
    el('demo').hidden = false;
    this.controls();
  }
  practice(dt) {
    const g = this.g,
      m = g.match,
      b = m.ball;
    if (this.playing || this.passed) return;
    if (!['opening', 'served', 'feed', 'return', 'relay'].includes(this.phase)) return;
    for (const p of m.roster.flat()) if (p !== g.player && p.root.visible) p.update(dt, noKeys);
    // 搭檔擋網或跟進殺球時同步前移，讓玩家能從隊友動作讀出空檔。
    if (this.course === 'double' && this.phase === 'opening') {
      if (this.index === 4 || this.index === 12) m.mate.target = v(this.index === 4 ? 1.55 : -1.35, 0, 1.55);
      if (this.item.ball[2] > 0) m.mate.target = v(this.item.ball[0], 0, this.item.ball[2]);
      else {
        const point = v(this.item.ball[0], 0, this.item.ball[2]);
        const defenders = m.roster[1];
        const near = defenders.reduce((a, b) =>
          a.root.position.distanceTo(point) < b.root.position.distanceTo(point) ? a : b,
        );
        near.target = point;
      }
    }
    if (this.phase === 'served' || this.phase === 'relay') {
      const opponents = m.roster[1].filter(p => p.root.visible),
        near = opponents.reduce((a, p) =>
          a.root.position.distanceTo(b.to) < p.root.position.distanceTo(b.to) ? a : p,
        );
      near.target = b.to;
    }
    if (this.phase === 'opening') {
      this.elapsed += dt;
      b.poseAt(this.demoRec, Math.min(this.elapsed, this.flightTime));
      if (this.elapsed >= this.flightTime) {
        if (this.item.ball[2] > 0) {
          m.mate.swing('clear', b.model.position);
          b.launch(b.model.position, m.roster[1][0].root.position.clone(), false, 'clear');
          this.phase = 'relay';
        } else this.feed();
      }
      return;
    }
    b.update(dt);
    if (this.phase === 'served' || this.phase === 'relay') {
      if (b.t >= 0.85) this.feed();
      return;
    }
    if (this.phase === 'feed') {
      if (el('footworkOnly').checked && !this.pending && m.canPlay(this.required, g.player))
        this.input(this.required === 'kill' ? 'smash' : this.required); // 撲球由殺球鍵觸發
      coach.tick(dt, m.canPlay('clear', g.player));
      if (this.pending) {
        this.pending.ttl -= dt;
        if (this.pending.wait > 0) this.pending.wait -= dt;
        if (
          this.pending.lead &&
          this.pending.wait > 0 &&
          g.match.canPlay(this.pending.kind) &&
          !g.match.canPlayAhead(this.pending.kind, dt * 1.5)
        )
          this.pending.wait = 0;
        if (this.pending.ttl < 0) {
          if (this.pending.kind !== 'save') coach.whiff();
          this.pending = null;
        } else if (!(this.pending.wait > 0)) this.tryHit();
        if (this.pending) g.player.contactTarget = b.model.position.clone();
      }
      if (this.phase !== 'feed') return;
      const ready = m.canPlay(this.required, g.player);
      el('guide').textContent = ready ? '現在出拍！ ' + this.requiredName : this.message;
      if (b.t >= 1) {
        coach.end();
        this.fail(this.lastAttempt || '球已落地。提早往黃圈啟動，等球進入拍面範圍再出拍。');
      }
      return;
    }
    if (this.phase === 'return' && b.t >= 1) {
      if (
        b.fault === 'net' ||
        Math.abs(b.to.x) > (this.course === 'single' ? 2.59 : 3.05) ||
        Math.abs(b.to.z) > 6.7 ||
        b.to.z >= 0
      ) {
        this.fail(b.fault === 'net' ? '回球碰網。提早接球並把擊球點移到身前。' : '回球未落入對場界內；站穩再出拍。');
        return;
      }
      this.phase = 'passed';
      this.passed = true;
      if (!this.attempted.has(this.index)) this.correct++;
      this.attempted.add(this.index);
      this.completed.add(this.index);
      this.save();
      this.catalog();
      el('lessonScore').textContent = this.correct + ' / ' + this.items.length;
      this.say('✓ 回球落入對場。' + this.item.why);
      el('demo').hidden = false;
      el('lesson').textContent = this.completed.size === this.items.length ? '查看課程結果' : '下一個情境';
      this.controls();
    }
  }
  action() {
    if (this.g.state !== 'lesson') {
      this.g.reset();
      this.g.transition('lesson');
      this.load();
      return;
    }
    if (this.playing) {
      this.endDemo();
      return;
    }
    if (this.passed) {
      if (this.completed.size === this.items.length) {
        this.g.transition('graduated');
        el('demo').hidden = true;
        el('scenarioTitle').textContent = '情境課完成';
        el('scenarioText').textContent = '本課程的所有演練皆已完成。可以切換另一門課，或在比賽中關閉站位輔助試試。';
        el('lesson').textContent = '重新練習';
        el('feedback').textContent = '';
        this.g.court.goal.visible = false;
        return;
      }
      do {
        this.index = (this.index + 1) % this.items.length;
      } while (this.completed.has(this.index));
      this.load();
      return;
    }
    this.begin();
  }
}

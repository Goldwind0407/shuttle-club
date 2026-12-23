// 闖關賽的畫面與流程：關卡表、開打與離場、結算、換上獎品。規則與資料在 tour.js。
import { el, storage } from './core.js';
import { setStage, currentStage, toast } from './prefs.js';
import { AI_STYLES } from './ai.js';
import * as Tour from './tour.js';

const starsHtml = mask => [1, 2, 4].map(b => '<i class="' + (mask & b ? 'on' : '') + '">★</i>').join('');
const make = (tag, className, text) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text != null) e.textContent = text;
  return e;
};

export class TourCard {
  constructor(game) {
    this.g = game;
    this.card = el('tourCard');
    this.progress = Tour.tidy(storage.read('tour16', []));
    this.index = Tour.nextStage(this.progress);
    this.build();
    for (const id of ['tourOpen', 'padTour']) el(id).onclick = () => this.open();
    addEventListener('keydown', e => {
      if (e.code === 'Escape' && !this.card.hidden) this.close();
    });
    const saved = storage.read('gear16', {});
    this.gear = { kit: 'blue', racket: 'team' };
    this.fillWardrobe();
    this.equip({ kit: saved.kit, racket: saved.racket }, false);
    this.label();
  }
  build() {
    const head = make('div', 'tour-head'),
      close = make('button', 'tour-close', '關閉');
    close.type = 'button';
    close.onclick = () => this.close();
    this.total = make('span', 'tour-total');
    head.append(make('h2', '', '闖關賽'), this.total, close);
    this.map = make('div', 'tour-map');
    this.map.setAttribute('role', 'group');
    this.map.setAttribute('aria-label', '關卡');
    this.tiles = Tour.STAGES.map((stage, i) => {
      const b = make('button');
      b.type = 'button';
      b.onclick = () => this.select(i);
      this.map.append(b);
      return b;
    });
    this.detail = make('div', 'tour-detail');
    this.card.append(head, this.map, this.detail);
  }
  get stage() {
    return currentStage();
  }
  /** 主畫面與選單上的按鈕文字：顯示已過幾關。 */
  label() {
    const n = Tour.cleared(this.progress);
    el('padTour').textContent = '闖關 ' + n + '/' + Tour.STAGES.length;
    el('tourOpen').textContent = '闖關賽　' + n + ' / ' + Tour.STAGES.length;
  }
  open(i = Tour.nextStage(this.progress)) {
    const g = this.g;
    if (g.state === 'rally' || g.replay.playing) return;
    g.setMenu?.(false);
    el('resultCard').hidden = true;
    this.card.hidden = false;
    document.body.classList.add('tour-open');
    this.select(i);
  }
  close() {
    this.card.hidden = true;
    document.body.classList.remove('tour-open');
    // 剛打完一關：回到一般的開始畫面。
    if (this.stage) this.g.reset();
  }
  select(i) {
    this.index = i;
    const s = Tour.STAGES[i],
      mask = this.progress[i],
      open = Tour.isOpen(this.progress, i),
      reward = Tour.rewardOf(i);
    this.total.innerHTML = '<i class="on">★</i> ' + Tour.totalStars(this.progress) + ' / ' + 3 * Tour.STAGES.length;
    this.tiles.forEach((b, k) => {
      const free = Tour.isOpen(this.progress, k);
      b.innerHTML =
        '<b>' +
        (k + 1) +
        '</b><span>' +
        Tour.STAGES[k].name +
        '</span><em>' +
        (free ? starsHtml(this.progress[k]) : '未開放') +
        '</em>';
      b.classList.toggle('locked', !free);
      b.setAttribute('aria-pressed', String(k === i));
    });
    const title = make('h3', '', '第 ' + (i + 1) + ' 關　' + s.name),
      facts = make(
        'p',
        'tour-facts',
        (s.single ? '單打' : '雙打') +
          '・' +
          s.points +
          ' 分・對手「' +
          s.rival +
          '」（' +
          AI_STYLES[s.style].name +
          '）',
      ),
      list = make('ul', 'tour-goals');
    Tour.starText(s).forEach((text, k) => {
      const li = make('li', mask & (1 << k) ? 'done' : '', text);
      li.prepend(make('i', mask & (1 << k) ? 'on' : '', '★'));
      list.append(li);
    });
    const won = !!(mask & Tour.STAR.win),
      prize = make('p', 'tour-prize', (won ? '已獲得：' : '獎品：') + reward.label),
      go = make('button', 'primary', open ? (won ? '再打一次' : '開打') : '先打贏第 ' + i + ' 關');
    go.id = 'tourGo';
    go.type = 'button';
    go.disabled = !open;
    go.onclick = () => this.start(i);
    this.detail.replaceChildren(title, facts, make('p', 'tour-story', s.story), list, prize, go);
  }
  start(i) {
    const g = this.g,
      m = g.match,
      s = Tour.STAGES[i];
    if (!Tour.isOpen(this.progress, i)) return;
    this.card.hidden = true;
    document.body.classList.remove('tour-open');
    g.reset();
    this.index = i;
    setStage(s);
    m.single = s.single;
    this.goalDone = false;
    this.rivalLook = g.opponent.look;
    g.opponent.setAppearance(s.look);
    g.opponent.equip(s.kit ? { kit: s.kit } : null);
    g.transition('rally');
    m.start();
    g.onboard.maybeStart();
    toast('第 ' + (i + 1) + ' 關　' + s.name + '｜對手「' + s.rival + '」｜挑戰：' + Tour.starText(s)[2], 5000);
  }
  /** 每分結束時看挑戰做到了沒，做到就先告訴玩家。 */
  check() {
    const s = this.stage;
    if (!s || this.goalDone || Tour.goalCount(s, this.g.match.stats) < s.goal.n) return;
    this.goalDone = true;
    toast('★ 挑戰完成：' + Tour.starText(s)[2], 3000);
  }
  /** 離開關卡（重置、切換模式、開始一般比賽）：還原賽制與對手外觀。 */
  leave() {
    if (!this.stage) return;
    setStage(null);
    this.g.match.single = el('format').value === 'single';
    this.g.opponent.setAppearance(this.rivalLook);
    this.g.opponent.equip(null);
  }
  /** 比賽結束：記錄星星，並把結算卡改成關卡的內容。 */
  finish(card) {
    const s = this.stage;
    card.classList.toggle('tour', !!s);
    el('rcStars').hidden = el('rcReward').hidden = true;
    el('rcAgain').textContent = '再打一場';
    el('rcMenu').textContent = '回選單';
    if (!s) return;
    const { score, stats } = this.g.match,
      i = this.index,
      mask = Tour.earn(s, score, stats),
      result = Tour.settle(this.progress, i, mask),
      win = !!(mask & Tour.STAR.win),
      last = i === Tour.STAGES.length - 1;
    this.progress = result.progress;
    storage.write('tour16', this.progress);
    this.fillWardrobe();
    this.label();
    el('rcTitle').textContent =
      '第 ' + (i + 1) + ' 關　' + s.name + (win ? (last ? '　冠軍！' : '　過關！') : '　再試一次');
    const text = Tour.starText(s);
    el('rcStars').innerHTML = text
      .map(
        (t, k) =>
          '<li class="' +
          (mask & (1 << k) ? 'done' : '') +
          '"><i class="' +
          (mask & (1 << k) ? 'on' : '') +
          '">★</i>' +
          t +
          (k === 2 ? '（' + Tour.goalCount(s, stats) + '）' : '') +
          '</li>',
      )
      .join('');
    el('rcStars').hidden = false;
    el('rcKey').hidden = el('rcPractice').hidden = true;
    el('rcAgain').textContent = win && !last ? '下一關' : '再打一次';
    el('rcAgain').onclick = () => (win && !last ? this.open(i + 1) : this.start(i));
    el('rcMenu').textContent = '關卡表';
    if (!result.reward) return;
    const box = el('rcReward'),
      put = make('button', '', '換上');
    put.type = 'button';
    put.onclick = () => {
      this.equip({ [result.reward.type]: result.reward.key });
      put.textContent = '已換上';
      put.disabled = true;
    };
    box.replaceChildren(make('span', '', '獲得' + result.reward.label), put);
    box.hidden = false;
    el('rcTip').textContent = '';
  }
  /** 外觀編輯器裡的球衣、球拍選單：還沒拿到的列出要打贏第幾關。 */
  fillWardrobe() {
    for (const [id, list] of [
      ['avatarKit', Tour.KITS],
      ['avatarRacket', Tour.RACKETS],
    ]) {
      const select = el(id),
        keep = select.value;
      select.replaceChildren(
        ...Object.entries(list).map(([key, item]) => {
          const has = Tour.owned(this.progress, item),
            o = new Option(item.name + (has ? '' : '（第 ' + item.stage + ' 關獎品）'), key);
          o.disabled = !has;
          return o;
        }),
      );
      if (keep) select.value = keep;
      select.onchange = () => this.equip({ kit: el('avatarKit').value, racket: el('avatarRacket').value });
    }
  }
  /** 換球衣或球拍；沒拿到的不能換（存檔被改過也一樣）。 */
  equip(want, save = true) {
    const pick = (list, key, now) =>
      Object.hasOwn(list, key ?? '') && Tour.owned(this.progress, list[key]) ? key : now;
    this.gear = {
      kit: pick(Tour.KITS, want.kit, this.gear.kit),
      racket: pick(Tour.RACKETS, want.racket, this.gear.racket),
    };
    el('avatarKit').value = this.gear.kit;
    el('avatarRacket').value = this.gear.racket;
    this.wear();
    if (save) storage.write('gear16', this.gear);
  }
  /** 穿上選好的配色。戰術教室的解說用「藍衣」稱呼你，上課時固定穿飛羽藍。 */
  wear(lesson = this.g.tab === 'lessonPanel') {
    const kit = Tour.KITS[lesson ? 'blue' : this.gear.kit],
      racket = Tour.RACKETS[this.gear.racket];
    this.g.player.equip({ kit: kit.tone ? kit : null, racket: racket.tone });
  }
  /** 說明文字裡怎麼稱呼你的球員。 */
  get outfit() {
    return this.gear.kit === 'blue' ? '藍衣球員' : '穿「' + Tour.KITS[this.gear.kit].name + '」球衣的球員';
  }
}

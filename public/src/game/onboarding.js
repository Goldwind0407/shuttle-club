// 第一次比賽的操作引導。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import { el, storage } from './core.js';
import { isTouch, toast } from './prefs.js';

export class Onboarding {
  constructor(g) {
    this.g = g;
    this.step = -1;
    this.pulse = null;
    el('coachSkip').onclick = () => this.finish(true);
  }
  get touch() {
    return isTouch();
  }
  maybeStart(force = false) {
    if (!force && storage.read('onboarded11', false)) return;
    this.step = 0;
    this.enter();
  }
  enter() {
    const g = this.g,
      p = g.player,
      m = g.match,
      touch = this.touch,
      myServe = m.ready && m.server === 0 && (m.single || m.serverPlayer === p);
    this.from = p.root.position.clone();
    this.hits = m.stats?.hits || 0;
    const steps = [
      [
        '① 移動',
        (touch ? '推左下的搖桿移動（' : '用 WASD 或方向鍵移動，也可以點地面跑位（') +
          (g.tour?.outfit || '藍衣球員') +
          '是你）。' +
          (touch ? '走一步試試。' : ''),
        touch ? '#stick' : null,
      ],
      [
        '② 發球',
        myServe
          ? touch
            ? '點右下「高遠發球」開球。'
            : '按空白鍵或「發球開始回合」開球。'
          : '這一分由別人發球，準備接球。',
        touch && myServe ? '#padMain' : null,
      ],
      [
        '③ 擊球',
        touch
          ? '球飛向你時跑到地上的黃圈，球旁出現提示圈就點「揮拍」。'
          : '球飛向你時跑到地上的黃圈，球旁出現提示圈就按空白鍵。',
        touch ? '#padMain' : null,
      ],
      [
        '④ 救球與撲球',
        touch
          ? '球快落地搆不到時點「飛撲」倒地救球；網前高球點「殺球」就是撲球。試一次飛撲！'
          : '球快落地搆不到時按 J 飛撲救球；網前高球按 K（殺球）就是撲球。試一次飛撲！',
        touch ? '#padKill' : null,
      ],
    ];
    const [title, text, target] = steps[this.step];
    el('coachTitle').textContent = title;
    el('coachText').textContent = text;
    el('coachStep').textContent = this.step + 1 + ' / 4';
    el('coachCard').hidden = false;
    this.setPulse(target);
  }
  setPulse(sel) {
    if (this.pulse) this.pulse.classList.remove('onboard-pulse');
    this.pulse = sel ? document.querySelector(sel) : null;
    if (this.pulse) this.pulse.classList.add('onboard-pulse');
  }
  tick() {
    if (this.step < 0) return;
    const g = this.g,
      m = g.match,
      p = g.player;
    if (g.state !== 'rally') {
      this.hide();
      if (g.state !== 'finished') this.step = -1;
      return;
    }
    if (el('coachCard').hidden) this.enter();
    const hits = m.stats?.hits || 0;
    const done =
      this.step === 0
        ? p.root.position.distanceTo(this.from) > 0.8
        : this.step === 1
          ? !m.ready
          : this.step === 2
            ? hits > this.hits
            : !!p.dive || hits >= this.hits + 3;
    if (!done) return;
    if (this.step === 3) this.finish(false);
    else {
      this.step++;
      this.enter();
    }
  }
  hide() {
    el('coachCard').hidden = true;
    this.setPulse(null);
  }
  finish(skipped) {
    this.step = -1;
    this.hide();
    storage.write('onboarded11', true);
    toast((skipped ? '已略過操作教學。' : '完成！') + '想再看一次：選單 → 操作／畫質 → 重看操作教學。', 4500);
  }
}

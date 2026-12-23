// 開始鈕上方的快速設定（觸控裝置）：單雙打、分數、對手強度，不用進選單就能選。
// 按鈕只是選單裡同一組設定的捷徑，兩邊隨時同步。
import { el, storage } from './core.js';

const ROWS = [
  ['format', '賽制', { double: '雙打', single: '單打' }],
  ['pointsTarget', '分數', { 5: '5 分', 15: '15 分', 21: '21 分' }],
  ['aiLevel', '對手強度', { easy: '輕鬆', normal: '標準', hard: '困難' }],
];

export class QuickStart {
  constructor() {
    this.box = el('quickSetup');
    this.buttons = [];
    for (const [id, name, choices] of ROWS) {
      const row = document.createElement('div');
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', name);
      // 物件的數字鍵一定由小排到大，所以分數順序固定是 5、15、21。
      for (const [value, text] of Object.entries(choices)) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.onclick = () => this.pick(id, value);
        row.append(b);
        this.buttons.push([b, id, value]);
      }
      this.box.append(row);
      el(id).addEventListener('change', () => this.sync());
    }
    // 上次選的單雙打也記住（分數和強度原本就會記）。
    const format = el('format');
    format.addEventListener('change', () => storage.write('format15', format.value));
    if (storage.read('format15', 'double') === 'single') this.pick('format', 'single');
    this.sync();
  }
  pick(id, value) {
    const e = el(id);
    if (e.disabled || e.value === value) return;
    e.value = value;
    e.dispatchEvent(new Event('change'));
  }
  sync() {
    for (const [b, id, value] of this.buttons) b.setAttribute('aria-pressed', String(el(id).value === value));
  }
  /** 只在比賽開始前（或打完、關掉結算卡後）顯示。 */
  show(on) {
    if (this.box.hidden === on) this.box.hidden = !on;
  }
}

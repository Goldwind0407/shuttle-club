// 設定與輔助：球種名稱、難度與輔助、裝置偵測、比賽速度、提示訊息、擊球時機回饋。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import { AI_LEVELS, AI_STYLES, PLAYER_STRAIN, blendLevel, tuneLevel } from './ai.js';
import { el, storage, v } from './core.js';

export const shotNames = {
  clear: '揮拍／挑高',
  drop: '吊球／放網',
  kill: '撲球',
  save: '飛撲救球',
  smash: '殺球',
  highServe: '高遠發球',
  lowServe: '低短發球',
};
export const shotLabel = (kind, z = 0) =>
  kind === 'drop' ? (Math.abs(z) > 3 ? '吊球' : '放網') : shotNames[kind] || kind;
export function serveContact(player, kind) {
  const yaw = player.model.rotation.y,
    lateral = kind === 'lowServe' ? -0.2 : 0.33;
  return player.root.position.clone().add(v(lateral * Math.cos(yaw), 1.05, -player.side * 0.22));
}
export const noKeys = new Set();
// 各輔助獨立可調；保留 V8 教學進度與控制設定。
export const presets = {
  beginner: [true, true, true, true, 1],
  intermediate: [true, true, true, true, 0.65],
  practice: [false, false, true, true, 0.25],
  simulation: [false, false, false, false, 0],
};
// 依「輔助程度」決定提早按鍵可保留多久（秒）與可及範圍加長多少（公尺）。擬真＝無輔助。
export const HANDICAP = {
  beginner: { buffer: 0.8, reach: 0.25 },
  intermediate: { buffer: 0.5, reach: 0.12 },
  practice: { buffer: 0.25, reach: 0 },
  simulation: { buffer: 0.12, reach: 0 },
};
export function handicap() {
  return (
    HANDICAP[el('assistLevel').value] || (el('timingAssist').checked ? HANDICAP.intermediate : HANDICAP.simulation)
  );
}
// 闖關賽進行中的關卡：賽制、分數、對手都由關卡決定，不動玩家在選單裡的設定。
let stage = null,
  stageLevel = null;
export function setStage(s) {
  stage = s;
  stageLevel = s && blendLevel(s.level, s.single);
}
export const currentStage = () => stage;
/** 純跑位（自動回球）；闖關賽要自己打，不套用。 */
export const autoReturn = () => !stage && el('footworkOnly').checked;
let styleKey = 'balanced';
/** 比賽開始時決定這場的打法（「隨機」從四種有特色的打法挑一種）。 */
export function pickStyle() {
  const v = stage?.style || el('aiStyle')?.value || 'balanced',
    pool = ['attacker', 'net', 'defender', 'mover'];
  styleKey = v === 'random' ? pool[Math.floor(Math.random() * pool.length)] : AI_STYLES[v] ? v : 'balanced';
  return AI_STYLES[styleKey];
}
export const aiStyle = () => AI_STYLES[styleKey];
/** 對手的實際參數＝選單上的強度＋這場的打法。 */
export const playerStrain = () => stageLevel?.playerStrain ?? PLAYER_STRAIN[el('aiLevel')?.value] ?? 1;
export const aiLevel = () =>
  tuneLevel(stageLevel || AI_LEVELS[el('aiLevel')?.value], aiStyle(), !stage && el('format')?.value === 'single');
// 擊球時機回饋：記下按鍵時間，和球「實際」進入／離開可擊範圍的時間比較，事後告訴玩家早或晚了幾秒。
// 因為要等球真的到了才知道窗口，揮空的回饋會在球進入範圍（太早）或離開範圍（太晚）時才顯示。
// 裝置偵測：手機／平板顯示觸控說明，電腦顯示鍵盤說明。開啟時依裝置判斷（主要指標為觸控、瀏覽器回報行動裝置、
// iPhone／Android／iPad 的 UA，以及偽裝成 Mac 的 iPad），之後依實際輸入切換：觸控螢幕筆電點了螢幕、平板接上鍵盤都會正確顯示。
export const inputMode = {
  touch:
    matchMedia('(pointer:coarse)').matches ||
    navigator.userAgentData?.mobile === true ||
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
};
export const isTouch = () => inputMode.touch;
document.body.classList.add(inputMode.touch ? 'touch-ui' : 'keyboard-ui');
export function setInputMode(touch) {
  if (inputMode.touch === touch) return;
  inputMode.touch = touch;
  document.body.classList.toggle('touch-ui', touch);
  document.body.classList.toggle('keyboard-ui', !touch);
  dispatchEvent(new Event('inputmodechange'));
}
addEventListener(
  'pointerdown',
  e => {
    if (e.pointerType === 'touch') setInputMode(true);
  },
  { capture: true, passive: true },
);
addEventListener(
  'keydown',
  e => {
    if (/^(Key[WASDFJKV]|Space|Arrow)/.test(e.code)) setInputMode(false);
  },
  { capture: true },
);
// 比賽速度（只影響比賽模式；回放與課程各有自己的速度）
export const gameSpeed = () => Number(el('gameSpeed')?.value) || 1;
export let toastTimer = 0;
export function toast(msg, ms = 4000) {
  const t = el('toast');
  if (!t) return;
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
export const ASSIST_HELP = {
  beginner: '入門：全部提示開啟；提早按鍵可保留 0.8 秒等球到再出拍，可及範圍加長 25 cm，落點自動找空檔。',
  intermediate: '進階：提示開啟；提早按鍵保留 0.5 秒，可及範圍加長 12 cm，落點輔助較弱。',
  practice: '實戰：只保留擊球時機與正反拍輔助；提早按鍵保留 0.25 秒，不加長可及範圍。',
  simulation: '擬真：沒有任何輔助，按太早會揮空，拍面、力道與正反拍要自己調。',
  custom: '自訂：依下方勾選的項目。',
};
export class TimingCoach {
  constructor() {
    this.t = 0;
    this.timer = 0;
    this.tally = { ok: 0, early: 0, late: 0, miss: 0, reach: 0, none: 0 };
    this.reset();
  }
  resetTally() {
    for (const k in this.tally) this.tally[k] = 0;
  }
  reset() {
    this.press = null;
    this.whiffed = false;
    this.missed = null;
    this.first = null;
    this.last = null;
    this.done = false;
  }
  tick(dt, inReach) {
    this.t += dt;
    if (this.done || !inReach) return;
    if (this.first == null) {
      this.first = this.t;
      const early = this.missed != null ? this.missed : this.whiffed ? this.press : null;
      if (early != null) {
        this.show(
          'bad',
          '太早 ' + TimingCoach.sec(this.first - early),
          '球還沒到可擊範圍。等高度線變綠、球靠近身旁再按。',
        );
        this.missed = null;
        if (this.whiffed) {
          this.press = null;
          this.whiffed = false;
        }
      }
    }
    this.last = this.t;
  }
  tap() {
    if (this.done || (this.press != null && !this.whiffed)) return;
    if (this.whiffed && this.first == null) this.missed = this.press;
    this.press = this.t;
    this.whiffed = false;
  }
  whiff() {
    if (this.done || this.press == null) return;
    this.whiffed = true;
    if (this.first == null) return;
    if (this.press > this.last + 0.03)
      this.show('bad', '太晚 ' + TimingCoach.sec(this.press - this.last), '球已經過了擊球點。看到球進入身旁就要出拍。');
    else this.show('warn', '時機對，但這球打不了', '例如球太低不能殺，或撲球不在網前高點。換個球種。');
    this.press = null;
    this.whiffed = false;
  }
  hit(height) {
    if (this.done) return;
    this.done = true;
    if (this.press == null || this.whiffed || this.first == null) return;
    const lead = this.first - this.press,
      lag = this.press - this.first,
      at = '擊球點 ' + height.toFixed(1) + ' m';
    if (lead > 0.15)
      this.show('warn', '早 ' + TimingCoach.sec(lead), '有打到，是輔助幫你等球到才出拍。輔助程度選「擬真」時會揮空。');
    else if (lag > 0.28) this.show('warn', '晚 ' + TimingCoach.sec(lag), at + '，偏低較容易失誤，可以再早一點按。');
    else this.show('ok', '準！', at);
  }
  end() {
    if (this.done) return;
    this.done = true;
    if (this.first == null && (this.press != null || this.missed != null))
      this.show('bad', '搆不到', '不是時機的問題：球一直沒進到可擊範圍，要更早跑向落點。');
    else if (this.press == null && this.first != null && this.last - this.first > 0.1)
      this.show(
        'bad',
        '沒出拍',
        '球在可擊範圍內停了 ' + TimingCoach.sec(this.last - this.first) + '，那時按就打得到。',
      );
  }
  show(tone, title, detail) {
    const k =
      title === '準！'
        ? 'ok'
        : /^早/.test(title)
          ? 'early'
          : /^晚/.test(title)
            ? 'late'
            : title === '搆不到'
              ? 'reach'
              : title === '沒出拍'
                ? 'none'
                : 'miss';
    this.tally[k]++;
    const c = el('timingChip');
    if (!c || !el('timingFeedback').checked) return;
    c.dataset.tone = tone;
    c.firstElementChild.textContent = title;
    c.lastElementChild.textContent = detail;
    c.hidden = false;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (c.hidden = true), tone === 'ok' ? 1100 : 2600);
  }
  static sec(x) {
    return Math.max(0, x).toFixed(2) + ' 秒';
  }
}
export const coach = new TimingCoach();
export function trainingPrefs() {
  return {
    ...handicap(),
    landing: el('landingAssist').checked,
    position: el('positionAssist').checked,
    timing: el('timingAssist').checked,
    hand: el('autoHand').checked,
    aim: Number(el('aimStrength').value),
    power: Number(el('shotPower').value) / 100,
    pitch: (Number(el('shotPitch').value) * Math.PI) / 180,
    yaw: (Number(el('shotYaw').value) * Math.PI) / 180,
    back: el('handChoice').value === 'back',
  };
}
export function setupTraining(g) {
  const ids = [
    'assistLevel',
    'assist',
    'landingAssist',
    'positionAssist',
    'timingAssist',
    'timingFeedback',
    'heightGuide',
    'autoHand',
    'handChoice',
    'aimStrength',
    'aimChoice',
    'shotPower',
    'shotPitch',
    'shotYaw',
  ];
  const old = storage.read('training9', {});
  for (const id of ids) {
    if (old[id] !== undefined) {
      const e = el(id);
      if (e.type === 'checkbox') e.checked = !!old[id];
      else {
        const previous = e.value;
        e.value = old[id];
        if (e.value === '') e.value = previous;
      }
    }
  }
  const apply = () => {
    g.match.assist = el('assist').checked;
    g.player.reachAssist = handicap().reach;
    const data = {};
    for (const id of ids) {
      const e = el(id);
      data[id] = e.type === 'checkbox' ? e.checked : e.value;
    }
    storage.write('training9', data);
    el('powerText').textContent = el('shotPower').value + '%';
    el('pitchText').textContent = el('shotPitch').value + '°';
    el('yawText').textContent = el('shotYaw').value + '°';
    el('manualShot').hidden = Number(el('aimStrength').value) === 1;
    el('handChoice').disabled = el('autoHand').checked;
    el('assistHelp').textContent = ASSIST_HELP[el('assistLevel').value] || '';
    // 擬真與自訂要自己調細項，直接展開。
    if (['simulation', 'custom'].includes(el('assistLevel').value)) el('assistMore').open = true;
    g.match.refreshAssist();
  };
  el('assistLevel').onchange = () => {
    const a = presets[el('assistLevel').value];
    if (a) {
      ['landingAssist', 'positionAssist', 'timingAssist', 'autoHand'].forEach((id, i) => (el(id).checked = a[i]));
      el('aimStrength').value = String(a[4]);
      el('assist').checked = true;
    }
    apply();
  };
  for (const id of ids.filter(x => x !== 'assistLevel'))
    el(id).addEventListener('change', () => {
      if (['landingAssist', 'positionAssist', 'timingAssist', 'autoHand', 'aimStrength'].includes(id))
        el('assistLevel').value = 'custom';
      if (id === 'aimChoice') g.match.aimPoint = null;
      apply();
    });
  for (const id of ['shotPower', 'shotPitch', 'shotYaw']) el(id).addEventListener('input', apply);
  el('aimHud').onclick = () => {
    const e = el('aimChoice'),
      a = ['auto', 'left', 'center', 'right'];
    e.value = a[(a.indexOf(e.value) + 1) % a.length];
    g.match.aimPoint = null;
    apply();
  };
  el('recommendedLesson').onclick = () => g.match.training.recommend();
  apply();
  g.match.training.profile();
}

// 平行時空復盤：回到決定這一分的那一拍，用同一套物理比較「如果當時……」。
// ・站位（這一球）：你的半場每 0.5 m 一格，站在那裡能不能及時接到對手實際打的這一球。
// ・站位（對手所有選擇）：對手從同一點還能打的幾種球（後場兩角、網前兩角、直線／對角殺球），
//   站在那裡是否都來得及；雙打會把搭檔當時的位置算進去（任一人來得及就算守住）。
// ・我方出球：你方上一拍改打其他球，對手最多還有多少時間（越少壓力越大）。
// 假設的球路不加隨機失誤，比較的是決策，不是運氣。跑動模型與戰術教練共用（反應、加速、最高速、可及範圍）。
import * as T from 'three';
import * as Phys from '../physics.js';
import { el, ring, v } from './core.js';
import { runTime } from './tactics.js';

// 綠色球場上用青／黃／紅，才看得出來；標記：你＝橘、建議位置＝白、搭檔＝紫、最近可守位置＝黃綠
const GOOD = 0x3fd8e8,
  MAYBE = 0xffd24d,
  BAD = 0xff5a5a;
const colorFor = slack => (slack >= 0.05 ? GOOD : slack >= -0.1 ? MAYBE : BAD);
const sec = x => (x >= 0 ? '還有 ' + x.toFixed(2) + ' 秒' : '慢了 ' + (-x).toFixed(2) + ' 秒');
const NAMES = { clear: '高遠球', drop: '吊球', smash: '殺球', kill: '撲球', lift: '挑球', net: '放網' };

/** 從擊球點 P 打向 aim 的球路（每 1/240 秒一點，含時間）。碰網的球路回傳 null。 */
export function trajectory(P, aim, kind) {
  const start = [P.x, P.y, P.z],
    solved = Phys.solveLaunch(start, [aim.x, 0, aim.z], kind);
  let { u, w } = solved;
  const cap = Phys.SPEED_CAP[kind] || 85,
    speed = Math.hypot(u, w);
  if (speed > cap) {
    u *= cap / speed;
    w *= cap / speed;
  }
  const r = Phys.simulate({ start, dir: solved.dir, u, w, seconds: solved.time + 0.8, record: true });
  if (r.fault === 'net') return null;
  return r.path.map((p, i) => ({ t: (i + 1) * Phys.STEP, x: p[0], y: p[1], z: p[2] }));
}
/** 實際飛行紀錄轉成同樣格式。 */
function recorded(flight) {
  const ss = flight.speedScale || 1;
  return flight.rec.points.map((p, i) => ({ t: (i * Phys.STEP) / ss, x: p.x, y: p.y, z: p.z }));
}
/** 從 from 出發，對這條球路最大的時間餘裕（秒；正值＝來得及）。 */
export function slackFor(from, path, side) {
  let best = -9;
  for (let i = 0; i < path.length; i += 4) {
    const q = path[i];
    if (q.z * side < 0.1 || q.y < 0.15 || q.y > 2.45) continue;
    const s = q.t - runTime(Math.hypot(q.x - from.x, q.z - from.z));
    if (s > best) best = s;
  }
  return best;
}
/** 從擊球點能合理打出的幾種球（目標在 toSide 那半場）。 */
function options(P, toSide) {
  const out = [],
    z = d => toSide * d,
    high = P.y >= 2.0 && Math.abs(P.z) > 1.65,
    net = Math.abs(P.z) < 2.6;
  out.push(
    { kind: 'clear', label: '高遠球到左後場', aim: v(-2.3, 0, z(6.1)) },
    { kind: 'clear', label: '高遠球到右後場', aim: v(2.3, 0, z(6.1)) },
  );
  out.push(
    { kind: 'drop', label: (net ? '放網' : '吊球') + '到左前場', aim: v(-2.0, 0, z(2.3)) },
    { kind: 'drop', label: (net ? '放網' : '吊球') + '到右前場', aim: v(2.0, 0, z(2.3)) },
  );
  if (high)
    out.push(
      { kind: 'smash', label: '直線殺球', aim: v(P.x * 0.9, 0, z(4.3)) },
      { kind: 'smash', label: '對角殺球', aim: v(P.x > 0 ? -2.2 : 2.2, 0, z(4.0)) },
    );
  if (net && P.y >= 1.55) out.push({ kind: 'kill', label: '網前撲球', aim: v(P.x * 0.5, 0, z(3.2)) });
  for (const o of out) o.path = trajectory(P, o.aim, o.kind);
  return out.filter(o => o.path);
}
const frameAt = (frames, t) => {
  let best = frames[0];
  for (const f of frames) {
    if (f.t <= t + 1e-6) best = f;
    else break;
  }
  return best;
};

export class ParallelReview {
  constructor(game) {
    this.g = game;
    this.group = new T.Group();
    this.group.visible = false;
    game.scene.add(this.group);
    const cells = 13 * 13;
    this.cells = new T.InstancedMesh(
      new T.PlaneGeometry(0.46, 0.46),
      new T.MeshBasicMaterial({ transparent: true, opacity: 0.62, depthWrite: false }),
      cells,
    );
    this.cells.rotation.x = -Math.PI / 2;
    this.cells.position.y = 0.025;
    this.group.add(this.cells);
    this.mark = {
      me: ring(this.group, 0.3, 0xffa164, 0.07),
      goal: ring(this.group, 0.3, 0xffffff, 0.07),
      mate: ring(this.group, 0.3, 0xc792ff, 0.07),
      best: ring(this.group, 0.22, 0xcefa69, 0.07),
    };
    for (const m of Object.values(this.mark)) m.position.y = 0.035;
    this.lines = new T.Group();
    this.group.add(this.lines);
    this.mode = 'shot';
  }
  hide() {
    this.group.visible = false;
    el('replayCoach').classList.remove('pv');
  }
  frame() {
    const r = this.g.replay;
    this.group.visible = !!(r.playing && r.parallel && !r.analysis && !r.quiz);
  }

  /** 開啟：找出決定這分的那一拍，跳到那一刻並計算。 */
  open() {
    const g = this.g,
      r = g.replay,
      me = g.player,
      events = r.lastEvents,
      L = r.lastLanding;
    this.data = null;
    if (!events?.length || !r.last?.length) return this.say('這一分沒有足夠的回放資料。');
    const last = events.at(-1),
      fault = !!L && (L.call.net || !L.call.in),
      roster = g.match.teams.flat();
    const opponentWinner = last.side !== me.side && !fault;
    const mine =
      [...events].reverse().find(e => e.side === me.side && e !== last) || (last.side === me.side ? last : null);
    this.data = { last, fault, roster, opponentWinner, mine, frames: r.last, flights: r.lastFlights, side: me.side };
    r.parallel = true;
    // 收起回放的進階按鈕，把畫面留給球場與說明（要用其他功能再按「更多」）
    if (el('replayControls').classList.contains('expanded')) el('replayMore').click();
    el('replayCoach').classList.add('pv');
    this.setMode(opponentWinner ? 'shot' : mine ? 'mine' : 'shot');
  }
  flightOf(ev) {
    return this.data.flights.reduce((a, f) => (!a || Math.abs(f.t0 - ev.t) < Math.abs(a.t0 - ev.t) ? f : a), null);
  }

  setMode(mode) {
    const g = this.g,
      r = g.replay,
      d = this.data;
    if (!d) return;
    this.mode = mode;
    r.parallelWide = mode === 'mine';
    for (const m of Object.values(this.mark)) m.visible = false;
    this.cells.visible = false;
    this.lines.clear();
    if (mode === 'retry') {
      const cp = r.decisivePoint || r.retryPoint;
      if (cp) g.match.retry(cp);
      return;
    }
    const text = mode === 'mine' ? this.compareShots() : this.mapPositions(mode === 'all');
    this.say(text);
    r.renderFrame(0);
  }

  // ── 站位地圖 ──
  mapPositions(all) {
    const g = this.g,
      r = g.replay,
      d = this.data,
      me = g.player,
      ev = d.last;
    if (!d.opponentWinner)
      return d.fault
        ? '這一分是' +
            (ev.side === me.side ? '我方' : '對手') +
            '失誤，沒有需要救的球。看「我方出球」比較上一拍的選擇。'
        : '這一分是我方得分。看「我方出球」比較這一拍還有哪些選擇。';
    r.cursor = ev.t;
    const f0 = frameAt(d.frames, ev.t),
      side = d.side;
    const meIdx = d.roster.indexOf(me),
      mate = d.roster.find(p => p !== me && p.side === side),
      mateIdx = mate ? d.roster.indexOf(mate) : -1;
    const myPos = f0.players[meIdx].pos,
      matePos = mateIdx >= 0 ? f0.players[mateIdx].pos : null;
    const goal = [...d.frames].reverse().find(f => f.t < ev.t - 0.03 && f.goal)?.goal || null;
    const actual = { label: '實際這一球', path: recorded(this.flightOf(ev)) };
    const opts = all ? [actual, ...options(ev.pos, side)] : [actual];
    // 某位置對所有選項的最差餘裕；雙打時任一人來得及就算守住。
    const team = pos =>
      Math.min(...opts.map(o => Math.max(slackFor(pos, o.path, side), matePos ? slackFor(matePos, o.path, side) : -9)));
    const fails = pos =>
      opts.filter(o => Math.max(slackFor(pos, o.path, side), matePos ? slackFor(matePos, o.path, side) : -9) < 0)
        .length;
    const m = new T.Matrix4(),
      c = new T.Color();
    let k = 0,
      nearest = null;
    for (let iz = 0; iz < 13; iz++)
      for (let ix = 0; ix < 13; ix++) {
        const pos = v(-3 + ix * 0.5, 0, side * (0.5 + iz * 0.5)),
          s = team(pos);
        m.makeTranslation(pos.x, -pos.z, 0);
        this.cells.setMatrixAt(k, m);
        this.cells.setColorAt(k, c.setHex(colorFor(s)));
        k++;
        if (s >= 0.05) {
          const dist = Math.hypot(pos.x - myPos.x, pos.z - myPos.z);
          if (!nearest || dist < nearest.dist) nearest = { pos, dist };
        }
      }
    this.cells.count = k;
    this.cells.instanceMatrix.needsUpdate = true;
    if (this.cells.instanceColor) this.cells.instanceColor.needsUpdate = true;
    this.cells.visible = true;
    this.place(this.mark.me, myPos);
    if (goal) this.place(this.mark.goal, goal);
    if (matePos) this.place(this.mark.mate, matePos);
    if (nearest && nearest.dist > 0.3) this.place(this.mark.best, nearest.pos);
    for (const o of opts) this.line(o.path, o === actual ? 0xffffff : 0x9fb3b3, o === actual ? 1 : 0.45);
    const shot = NAMES[ev.kind === 'clear' && ev.pos.y < 1.3 ? 'lift' : ev.kind] || '回球';
    const mine = team(myPos),
      suggested = goal ? team(goal) : null;
    const legend =
      '青色＝來得及、黃＝勉強、紅＝來不及。橘圈是你，白圈是建議位置' +
      (matePos ? '，紫圈是搭檔' : '') +
      (nearest && nearest.dist > 0.3 ? '，黃綠圈是離你最近的青色位置（' + nearest.dist.toFixed(1) + ' m）' : '') +
      '。';
    if (!all)
      return (
        '對手的' +
        shot +
        '：站在青色區域都接得到。你當時' +
        sec(mine) +
        (suggested != null ? '；建議位置' + sec(suggested) : '') +
        '。' +
        legend
      );
    const n = opts.length,
      f = fails(myPos),
      fg = goal ? fails(goal) : null;
    return (
      '對手從那一點還能打 ' +
      (n - 1) +
      ' 種球（' +
      opts
        .slice(1)
        .map(o => o.label)
        .join('、') +
      '）。青色＝這 ' +
      n +
      ' 種' +
      (matePos ? '（加上搭檔）' : '') +
      '都守得住。你當時的位置有 ' +
      f +
      ' 種來不及' +
      (fg != null ? '，建議位置有 ' + fg + ' 種' : '') +
      '。' +
      legend
    );
  }

  // ── 我方出球比較 ──
  compareShots() {
    const g = this.g,
      r = g.replay,
      d = this.data,
      me = g.player,
      ev = d.mine;
    if (!ev) return '這一分我方沒有出手（例如直接被發球得分），沒有可以比較的出球。';
    r.cursor = ev.t;
    const f0 = frameAt(d.frames, ev.t),
      oppSide = -d.side;
    const rivals = d.roster.filter(p => p.side === oppSide).map(p => f0.players[d.roster.indexOf(p)].pos);
    const pressure = path => Math.max(...rivals.map(pos => slackFor(pos, path, oppSide)));
    const actualFlight = this.flightOf(ev),
      actual = { label: '實際：' + (NAMES[ev.kind] || '回球'), path: recorded(actualFlight), actual: true };
    const list = [actual, ...options(ev.pos, oppSide)].map(o => ({ ...o, slack: pressure(o.path) }));
    for (const o of list) this.line(o.path, o.slack < -0.1 ? GOOD : o.slack < 0.15 ? MAYBE : BAD, o.actual ? 1 : 0.7);
    for (const [i, pos] of rivals.entries()) this.place(i ? this.mark.mate : this.mark.me, pos);
    const sorted = list.filter(o => !o.actual).sort((a, b) => a.slack - b.slack),
      better = sorted.filter(o => o.slack < actual.slack - 0.1).slice(0, 2);
    const fmt = o =>
      o.label +
      '：對手' +
      (o.slack >= 0 ? '有 ' + o.slack.toFixed(2) + ' 秒餘裕' : '來不及（差 ' + (-o.slack).toFixed(2) + ' 秒）');
    return (
      (ev === d.last && !d.fault && ev.side === me.side ? '這一拍得分。' : '') +
      fmt(list[0]) +
      '。' +
      (better.length
        ? '壓力更大的選擇：' + better.map(fmt).join('；') + '。'
        : actual.slack > 0.3
          ? '在這個擊球點，其他選擇也沒有明顯更好（對手都來得及）：重點是把球打到位，再站回中心。'
          : '在這個擊球點，你的選擇已經是壓力最大的之一。') +
      '青線＝對手來不及、黃＝勉強、紅＝對手很從容；圓圈是對手當時的位置。（只比較對手接球的時間，風險較高的球路例如貼邊線仍可能出界。）'
    );
  }

  place(mesh, pos) {
    mesh.position.set(pos.x, 0.035, pos.z);
    mesh.visible = true;
  }
  line(path, color, opacity) {
    if (!color) return;
    const pts = path.filter((_, i) => i % 3 === 0).map(q => v(q.x, Math.max(0.04, q.y), q.z));
    const l = new T.Line(
      new T.BufferGeometry().setFromPoints(pts),
      new T.LineBasicMaterial({ color, transparent: true, opacity }),
    );
    this.lines.add(l);
  }
  say(text) {
    const box = el('replayCoach');
    box.hidden = false;
    box.innerHTML =
      '<div class="pv-modes"><button type="button" data-pv="shot">站位：這一球</button><button type="button" data-pv="all">站位：對手所有選擇</button><button type="button" data-pv="mine">我方出球</button><button type="button" data-pv="retry">從這一刻重打</button></div><span class="pv-text"></span>';
    box.querySelector('.pv-text').textContent = text;
    for (const b of box.querySelectorAll('[data-pv]')) {
      b.setAttribute('aria-pressed', b.dataset.pv === this.mode);
      b.onclick = () => this.setMode(b.dataset.pv);
    }
  }
}

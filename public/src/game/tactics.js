// 戰術計算：可及範圍、跑位預測、截擊點、回位與補位規劃、戰術評分。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import { clamp, el, storage, v } from './core.js';
import { shotNames } from './prefs.js';

// 用可到達的截擊點分配接球者，而非只看羽球最終落點。
// 預測截擊與實際擊球共用可及範圍；估算加速、急停及 AI 反應時間。
export function reachAt(p, q, pos, jump = 0) {
  const dx = q.x - pos.x,
    dz = q.z - pos.z,
    f = -dz * p.side,
    D = p.diveReach?.();
  if (D && q.z * p.side > 0.06 && q.y > 0.02 && q.y < 1.15) {
    const along = dx * D.dir.x + dz * D.dir.z,
      lat = Math.abs(dx * D.dir.z - dz * D.dir.x);
    if (along > -0.1 && along < 2.1 && lat < 0.6) return true;
  }
  const ra = p.reachAssist || 0;
  return (
    q.y > 0.14 &&
    q.y < 2.44 + jump &&
    q.z * p.side > 0.06 &&
    Math.hypot(dx, dz) < 1.02 + ra &&
    ((Math.hypot(dx * p.side - 0.235, q.y - jump - 1.24, f) < 1.1 + ra && f > -0.63 - ra) ||
      (q.y < 0.75 && Math.hypot(dx, dz) < 0.64 + ra && f > -0.25 - ra))
  );
}
export function predictRun(p, target, time, delay = 0) {
  let x = p.root.position.x,
    z = p.root.position.z,
    vx = p.vel.x,
    vz = p.vel.z;
  const speed = p.maxSpeed || 4.4;
  for (let t = 0; t < time - 1e-7;) {
    const dt = Math.min(1 / 40, time - t);
    let dx = target.x - x,
      dz = target.z - z,
      d = Math.hypot(dx, dz),
      wx = 0,
      wz = 0;
    if (t >= delay && d >= 0.045) {
      const m = Math.min(speed, Math.sqrt(34 * d), d * 7) / d;
      wx = dx * m;
      wz = dz * m;
    }
    const ax = wx - vx,
      az = wz - vz,
      change = Math.hypot(ax, az),
      limit = (wx * vx + wz * vz < vx * vx + vz * vz ? 20 : 13) * dt;
    const f = change ? Math.min(1, limit / change) : 0;
    vx += ax * f;
    vz += az * f;
    x = clamp(x + vx * dt, -3.05, 3.05);
    z = p.side * clamp((z + vz * dt) * p.side, 0.14, 6.7);
    t += dt;
  }
  return v(x, 0, z);
}
export function interception(ball, p, delay = 0) {
  const n = ball.points.length - 1,
    idx = Math.ceil(ball.t * n);
  let best = null;
  const stride = Math.max(1, Math.floor(0.035 * 240 * ball.speedScale));
  for (let i = idx; i < n; i += stride) {
    const q = ball.points[i],
      time = ((i / n - ball.t) * ball.duration) / ball.speedScale;
    if (q.z * p.side < 0.1 || q.y < 0.22 || q.y > 2.32) continue;
    const target = v(clamp(q.x - p.side * 0.14, -3.05, 3.05), 0, p.side * clamp(q.z * p.side + 0.22, 0.14, 6.7));
    const pos = predictRun(p, target, time, delay);
    const d = Math.hypot(pos.x - q.x, pos.z - q.z),
      reachable = reachAt(p, q, pos);
    const slack = reachable
      ? Math.max(0.001, 1.02 - d) / Math.max(1, p.maxSpeed || 4.4)
      : -Math.max(0.001, d - 0.55) / (p.maxSpeed || 4.4);
    const candidate = { target, time, slack, point: q, index: i };
    if (reachable && q.y >= 0.5 && time >= delay + 0.05) return candidate;
    if (!best || slack > best.slack) best = candidate;
  }
  return (
    best || {
      target: v(clamp(ball.to.x, -3.05, 3.05), 0, p.side * clamp(ball.to.z * p.side + 0.15, 0.14, 6.7)),
      time: 0,
      slack: -5,
      point: ball.to,
      index: n,
    }
  );
}

export function recoveryPlan(team, hitter, kind, ball) {
  const side = hitter.side,
    x = clamp(ball.to.x, -2.5, 2.5),
    attack = ['drop', 'kill', 'smash', 'lowServe'].includes(kind) && ball.fault !== 'net';
  if (team.length === 1) return [v(x * 0.27, 0, side * (attack ? 2.95 : 3.7))];
  const mate = team.find(p => p !== hitter);
  if (attack) {
    const front = hitter.root.position.z * side < mate.root.position.z * side;
    const f = v(x * 0.45, 0, side * 1.85),
      r = v(x * 0.34, 0, side * 4.85);
    return team.map(p => ((p === hitter) === front ? f : r));
  }
  const left = hitter.root.position.x <= mate.root.position.x;
  return team.map(p => v(clamp(((p === hitter) === left ? -1.43 : 1.43) + x * 0.16, -2.4, 2.4), 0, side * 3.65));
}
export function coveragePlan(team, receiver, target) {
  if (team.length === 1) return null;
  const side = receiver.side,
    z = target.z * side,
    x = target.x;
  const mate = team.find(p => p !== receiver);
  let cover;
  if (z < 2.6) cover = v(x * 0.25, 0, side * 4.65);
  else if (z > 4.5 && target.y === 0) cover = v(x * 0.38, 0, side * 2.0);
  else cover = v(clamp(x > 0 ? -1.45 : 1.45, -2.4, 2.4), 0, side * 3.55);
  return { mate, cover };
}
export class TacticsCoach {
  constructor(m) {
    this.m = m;
    this.history = storage
      .read('tacticHistory9', [])
      .filter(
        h =>
          h &&
          typeof h === 'object' &&
          (h.score === null || (Number.isFinite(h.score) && h.score >= 0 && h.score <= 100)) &&
          typeof h.weakness === 'string',
      )
      .slice(-80);
    this.reset();
  }
  reset() {
    this.total = 0;
    this.good = 0;
    this.overlap = 0;
    this.receiveTime = 0;
    this.receiveGood = 0;
    this.supportTime = 0;
    this.supportGood = 0;
    this.choiceGood = 0;
    this.choices = 0;
    this.errors = {};
    this.worst = null;
    this.grace = 0;
    this.lastShot = null;
    this.checkpoints = [];
    this.reason = '';
    this.active = null;
  }
  newShot() {
    this.grace = 0.35;
    this.active = null;
  }
  tick(dt) {
    const m = this.m,
      g = m.game;
    if (m.ready || !m.focus) return;
    this.grace -= dt;
    if (this.grace > 0) return;
    const p = g.player.root.position,
      goal = m.routeGoal || m.focus,
      receive = m.receiving === 0 && m.receiver === g.player,
      d = p.distanceTo(goal),
      toward = goal.clone().sub(p).setY(0).normalize(),
      progress = g.player.vel.dot(toward),
      mateToward = m.single ? 0 : m.mate.vel.dot(p.clone().sub(m.mate.root.position).normalize()),
      over =
        !m.single &&
        p.distanceTo(m.mate.root.position) < 1.0 &&
        g.player.vel.dot(m.mate.root.position.clone().sub(p).normalize()) > 0.2 &&
        mateToward < g.player.vel.length() + 0.2,
      good = (d < (receive ? 1.0 : 1.15) || progress > 0.45) && !over;
    this.total += dt;
    this.good += good ? dt : 0;
    this.overlap += over ? dt : 0;
    if (receive) {
      this.receiveTime += dt;
      this.receiveGood += good ? dt : 0;
    } else {
      this.supportTime += dt;
      this.supportGood += good ? dt : 0;
    }
    const type = over ? '重疊' : receive ? '接球跑位' : '補位';
    if (!good) {
      this.errors[type] = (this.errors[type] || 0) + dt;
      const severity = d + (over ? 2 : 0);
      if (!this.worst || severity > this.worst.severity)
        this.worst = {
          severity,
          type,
          t: g.replay.clock,
          goal: goal.clone(),
          actual: p.clone(),
          reason: over
            ? '與搭檔站得太近，另一側容易形成空檔。'
            : receive
              ? '先移向預測截擊點，讓球在身前。'
              : '擊球後按攻守狀態移到補位區，避免兩人追同一球。',
          checkpoint: this.active,
        };
    }
  }
  choice(kind, point) {
    this.choices++;
    const good =
      kind === 'clear' ||
      kind === 'drop' ||
      (kind === 'smash' && point.y >= 2.0) ||
      (kind === 'kill' && point.y >= 1.65) ||
      kind === 'save';
    if (good) this.choiceGood++;
    else this.errors['球種選擇'] = (this.errors['球種選擇'] || 0) + 1;
  }
  result(feedback, winner) {
    const ratio = (n, d, min = 0.6) => (d >= min ? Math.round((100 * n) / d) : null);
    const move = ratio(this.good, this.total),
      receive = ratio(this.receiveGood, this.receiveTime),
      support = ratio(this.supportGood, this.supportTime),
      choice = ratio(this.choiceGood, this.choices, 1);
    const available = [
        [receive, 45],
        [support, 40],
        [choice, 15],
      ].filter(([x]) => x !== null),
      score = available.length
        ? Math.round(available.reduce((a, [x, w]) => a + x * w, 0) / available.reduce((a, [x, w]) => a + w, 0))
        : null;
    let weakness = Object.entries(this.errors).sort((a, b) => b[1] - a[1])[0]?.[0] || '穩定';
    if (feedback && weakness === '穩定') weakness = '擊球時機';
    const why = this.why;
    this.why = null;
    const reason = why?.text || this.worst?.reason || feedback || '站位合理，繼續觀察對手出球。';
    const result = {
      score,
      receive,
      support,
      choice,
      weakness,
      reason,
      why,
      format: this.m.single ? 'single' : 'double',
      winner,
    };
    this.reason = reason;
    result.retry = !!this.retrying;
    this.history.push(result);
    this.retrying = false;
    this.history = this.history.slice(-80);
    storage.write('tacticHistory9', this.history);
    el('tacticReport').textContent =
      '戰術 ' +
      (score === null ? '資料不足' : score + ' / 100') +
      ' · ' +
      (winner ? '本分失分' : '本分得分') +
      '\n接球跑位 ' +
      (receive ?? '—') +
      ' / 補位 ' +
      (support ?? '—') +
      ' / 球種 ' +
      (choice ?? '—') +
      '\n' +
      reason;
    this.profile();
    return result;
  }
  profile() {
    const recent = this.history.filter(h => !h.retry).slice(-12),
      counts = {};
    for (const h of recent) if (h.weakness !== '穩定') counts[h.weakness] = (counts[h.weakness] || 0) + 1;
    this.weakness = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || '穩定';
    const a = recent.filter(h => h.score !== null);
    el('weaknessReport').textContent = recent.length
      ? '最近 ' +
        recent.length +
        ' 分 · 平均戰術 ' +
        (a.length ? Math.round(a.reduce((n, h) => n + h.score, 0) / a.length) : '—') +
        '\n優先練習：' +
        this.weakness
      : '尚無訓練紀錄。';
  }
  recommend(override = null) {
    const g = this.m.game,
      format = this.m.single ? 'single' : 'double';
    document.querySelector('[data-tab=lessonPanel]').click();
    if (g.tab !== 'lessonPanel') return;
    el('course').value = format;
    g.reset();
    g.transition('lesson');
    const terms =
      override ||
      (this.weakness === '重疊' || this.weakness === '補位'
        ? /補|防守|搭檔|回位/
        : this.weakness === '擊球時機' || this.weakness === '球種選擇'
          ? /撲|殺|網前/
          : /追|回位|接/);
    const i = g.lesson.items.findIndex(x => terms.test(x.title) && !g.lesson.completed.has(g.lesson.items.indexOf(x)));
    g.lesson.index = i < 0 ? 0 : i;
    g.lesson.load();
    if (document.body.classList.contains('landscape-menu')) el('padMenu').click();
  }
}

// ───────── 戰術教練：用物理說明「為什麼」 ─────────
// 每分結束時找出決定這分的那一拍，比較「球多快會過可接的位置」與「接球者從當時位置跑過去要多久」，
// 並和建議位置比較。跑動模型：反應 0.2 秒、加速度 13 m/s²、最高 4.1 m/s，球拍與手臂可及約 0.9 m。
export const RUN = { reaction: 0.2, vmax: 4.1, acc: 13, reach: 0.9 };
export function runTime(distance) {
  const d = Math.max(0, distance - RUN.reach),
    da = RUN.vmax ** 2 / (2 * RUN.acc);
  return RUN.reaction + (d < da ? Math.sqrt((2 * d) / RUN.acc) : RUN.vmax / RUN.acc + (d - da) / RUN.vmax);
}
function frameAt(frames, t) {
  let best = frames[0];
  for (const f of frames) {
    if (f.t <= t + 1e-6) best = f;
    else break;
  }
  return best;
}
// 從 from 出發，沿球的飛行路徑找最有機會接到的點：餘裕＝球到該點的時間－跑過去所需時間（正值＝來得及）。
function chase(m, flight, from, side) {
  const rec = flight.rec,
    ss = flight.speedScale || 1;
  let best = null;
  for (let tau = 0; tau < rec.duration; tau += 0.02) {
    const q = m.ball.positionAt(rec, tau);
    if (q.z * side < 0.1 || q.y < 0.15 || q.y > 2.45) continue;
    const dist = Math.hypot(q.x - from.x, q.z - from.z),
      tb = tau / ss,
      need = runTime(dist),
      slack = tb - need;
    if (!best || slack > best.slack) best = { slack, tb, need, dist: Math.max(0, dist - RUN.reach), point: q.clone() };
  }
  return best;
}
const sec = x => x.toFixed(2) + ' 秒',
  meters = x => x.toFixed(1) + ' m';
// 說明用的球種名稱（按鍵名稱「揮拍／挑高」對玩家來說不是球種）：高點的 clear 是高遠球，低點的是挑球。
function shotName(ev) {
  const k = ev.kind;
  if (k === 'clear') return ev.pos.y < 1.3 ? '挑球' : '高遠球';
  if (k === 'drop') return Math.abs(ev.pos.z) > 3 ? '吊球' : '放網';
  return { kill: '撲球', smash: '殺球', save: '救球', highServe: '高遠發球', lowServe: '低短發球' }[k] || '回球';
}
// 救不到時往前追一拍：是不是上一拍給了對手太好的進攻機會。
function previousShotHint(r) {
  const ev = r.events.at(-2),
    fl = r.flights.at(-2);
  if (!ev || !fl) return '';
  const to = fl.rec.to,
    depth = Math.abs(to?.z ?? 0),
    name = shotName(ev);
  if (['clear', 'highServe'].includes(ev.kind) && depth < 5.4)
    return `問題在上一拍：${name}只打到離網 ${meters(depth)}，對手有空間下壓。高遠球要打到 5.5 m 以後（接近底線）。`;
  if (ev.kind === 'drop' && depth > 2.4)
    return `問題在上一拍：${name}落點離網 ${meters(depth)}，太遠也太高，給了對手撲殺機會。網前球要貼網落下。`;
  if (ev.kind === 'smash' || ev.kind === 'kill') return '上一拍下壓後要立刻收拍準備，對手擋回或抽回的球很快。';
  return '這種球很難救：重點在前一拍就把球打深或打短，不給對手容易進攻的球。';
}
export function explainPoint(m, winner, fault) {
  const r = m.game.replay,
    ev = r.events.at(-1),
    frames = r.frames,
    me = m.game.player;
  if (!ev || !frames.length) return null;
  const fl = r.flights.reduce((a, f) => (!a || Math.abs(f.t0 - ev.t) < Math.abs(a.t0 - ev.t) ? f : a), null);
  if (!fl) return null;
  const name = shotName(ev),
    speed = ev.speed > 80 ? `（${Math.round(ev.speed)} km/h）` : '',
    ours = ev.side === me.side;
  const hitterWho = m.lastHitter === me ? '你' : ours ? '搭檔' : '對手';
  if (fault) {
    if (!ours)
      return { text: `對手的${name}${m.ball.fault === 'net' ? '碰網' : '出界'}，這分是對手失誤。`, margin: null };
    const h = ev.pos.y,
      net = m.ball.fault === 'net';
    return {
      text:
        h < 1.1
          ? `${hitterWho}的${name}擊球點只有 ${meters(h)}，比網子（1.55 m）低，球必須往上打，${net ? '容易碰網' : '力道稍大就出界'}。早一步到位，在較高的點擊球。`
          : `${hitterWho}的${name}${net ? '碰網' : '出界'}（擊球點 ${meters(h)}）。伸展或失去平衡時先求過網、落在界內，再求角度。`,
      margin: null,
    };
  }
  const roster = m.teams.flat(),
    receiver = m.receiver,
    idx = roster.indexOf(receiver),
    f0 = frameAt(frames, ev.t);
  if (idx < 0 || !f0?.players?.[idx]) return null;
  const pos = f0.players[idx].pos,
    at = chase(m, fl, pos, receiver.side);
  if (!at) return { text: `${hitterWho}的${name}${speed}直接落地，沒有可以接的位置。`, margin: null };
  if (ours) {
    return {
      text:
        at.slack < 0
          ? `${hitterWho}的${name}${speed}讓對手來不及：對手要跑 ${meters(at.dist)}、約 ${sec(at.need)}，但球 ${sec(at.tb)} 就過了能接的位置。`
          : `對手其實來得及（還有 ${sec(at.slack)}餘裕），但沒有接好這球${name}${speed}。`,
      margin: null,
    };
  }
  let text = `對手的${name}${speed}從出手到${receiver === me ? '你' : '搭檔'}最後能接的位置${at.tb < 1 ? '只有' : '有'} ${sec(at.tb)}。`;
  if (receiver !== me) {
    text +=
      at.slack >= 0
        ? '搭檔來得及但沒接好；你的補位位置不影響這球。'
        : `搭檔要跑 ${meters(at.dist)}、約 ${sec(at.need)}，來不及。` + previousShotHint(r);
    return { text, margin: at.slack };
  }
  if (at.slack >= 0) {
    // 來得及卻失分：分清楚是沒移動、跑到了沒出拍，還是出拍時機不對。
    const end = frames.at(-1)?.players?.[idx]?.pos,
      moved = end ? Math.hypot(end.x - pos.x, end.z - pos.z) : 0,
      tried = m.lastAttempt;
    text +=
      moved < 0.4
        ? `你有 ${sec(at.slack)}的餘裕可以跑過去，但幾乎沒有移動。對手一出拍就往地上的黃圈跑。`
        : !tried
          ? `你跑到了（還有 ${sec(at.slack)}餘裕），但沒有出拍：球旁出現提示圈就按揮拍。`
          : `你來得及（還有 ${sec(at.slack)}餘裕），問題在出拍：${tried}`;
    return { text, margin: at.slack };
  }
  text += `你當時要跑 ${meters(at.dist)}，含反應約 ${sec(at.need)}，慢了 ${sec(-at.slack)}。`;
  // 建議位置取對手出拍「之前」的回位目標；出拍那一刻已經換成這一球的截擊點了。
  const g = [...frames].reverse().find(f => f.t < ev.t - 0.03 && f.goal)?.goal,
    off = g ? Math.hypot(pos.x - g.x, pos.z - g.z) : 0,
    alt = g && off > 0.4 ? chase(m, fl, g, receiver.side) : null;
  if (alt && alt.slack >= 0)
    text += `如果站在建議位置（離你 ${meters(off)}），只要跑 ${meters(alt.dist)}、約 ${sec(alt.need)}，來得及。下一次對手出拍前先回到建議位置。`;
  else text += (alt ? `就算站在建議位置也要 ${sec(alt.need)}，很難救。` : '') + previousShotHint(r);
  return { text, margin: at.slack };
}

// 比賽：發球、擊球、電腦球員、得分與每分結束流程。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as Rules from '../rules.js';
import * as Director from '../replay-director.js';
import { clamp, contactSound, el, points, v } from './core.js';
import { single } from './lessons.js';
import { CONTACT_AT, Player, SWING_LEAD } from './player.js';
// 電腦前揮：擊球前 0.13 秒開始揮（比玩家的 0.08 秒長，揮拍看得更完整）。
const AI_LEAD = 0.13;
import {
  AI_LEVELS,
  AI_STYLES,
  pickStyle,
  aiLevel,
  coach,
  isTouch,
  noKeys,
  serveContact,
  shotLabel,
  shotNames,
  trainingPrefs,
} from './prefs.js';
import { Shuttlecock } from './shuttle.js';
import { TacticsCoach, coveragePlan, explainPoint, interception, recoveryPlan } from './tactics.js';

export class BadmintonMatch {
  constructor(engine) {
    this.game = engine;
    this.ball = new Shuttlecock(engine.scene);
    this.mate = new Player(engine.scene, 3, 0x20d8bc);
    this.rival = new Player(engine.scene, -3, 0xf99561);
    this.roster = [
      [engine.player, this.mate],
      [engine.opponent, this.rival],
    ];
    this.mate.maxSpeed = 4.1;
    this.rival.maxSpeed = 3.4;
    engine.opponent.maxSpeed = 3.4;
    this.single = false;
    this.assist = true;
    this.training = new TacticsCoach(this);
    this.aimPoint = null;
    this.stop();
  }
  get teams() {
    return this.single ? [[this.game.player], [this.game.opponent]] : this.roster;
  }
  get name() {
    return this.single ? '單打' : '雙打';
  }
  stop() {
    el('format').disabled = false;
    this.pending = null;
    this.serveIn = null;
    el('shotHelp').textContent = '基本揮拍回深球；網前高球按殺球即可撲球；球快落地搆不到時按飛撲救球。';
    this.mate.root.visible = this.rival.root.visible = this.ball.model.visible = false;
    this.training.retrying = false;
    this.over = 0;
    this.overInfo = null;
    el('pointsTarget').disabled = false;
    this.score = [0, 0];
    this.rightCourt = [0, 0];
    this.serveReceiver = null;
    this.ready = false;
    this.focus = null;
    this.autoServeIn = null;
    el('score').textContent = '0 : 0';
    el('match').textContent = '開始' + this.name;
    el('matchInfo').textContent =
      (this.single ? '你與紅衣對手一對一，使用內側單打邊線。' : '你控制藍衣球員，青衣搭檔自動補位。') +
      Rules.scoringText(this.target);
    el('kill').disabled = el('smash').disabled = el('clear').disabled = el('drop').disabled = true;
  }
  formation(server = 0) {
    this.mate.root.visible = this.rival.root.visible = !this.single;
    if (this.single) {
      const x = (this.score[server] % 2 ? -1 : 1) * (server ? -1 : 1);
      this.teams[server][0].reset(server ? -3.7 : 3.7, x);
      this.teams[1 - server][0].reset(server ? 3.7 : -3.7, -x);
      return;
    }
    const parity = this.score[server] % 2,
      serviceX = (server ? -1 : 1) * (parity ? -1 : 1);
    this.serverPlayer = this.teams[server][this.rightCourt[server] ^ parity];
    this.serveReceiver = this.teams[1 - server][this.rightCourt[1 - server] ^ parity];
    this.teams.forEach((team, side) =>
      team.forEach((player, i) => {
        const active = side === server ? player === this.serverPlayer : player === this.serveReceiver;
        const x = side === server ? serviceX : -serviceX;
        player.reset((side ? -1 : 1) * (active ? 2.65 : 4.6), active ? x : -x);
      }),
    );
  }
  get target() {
    return Number(el('pointsTarget').value) || 21;
  }
  start() {
    this.style = pickStyle();
    el('format').disabled = true;
    el('pointsTarget').disabled = true;
    this.stats = {
      tactics: [],
      longest: 0,
      hits: 0,
      receive: [],
      support: [],
      choice: [],
      reaction: [],
      incoming: 0,
      reached: 0,
    };
    this.incomingToMe = false;
    this.react = null;
    coach.resetTally();
    this.serve(0);
  }
  serve(side) {
    this.serveIn = null;
    this.formation(side);
    this.hits = 0;
    this.server = side;
    this.ready = true;
    this.focus = null;
    this.routeGoal = null;
    this.training.reset();
    this.training.retrying = false;
    this.lastAttempt = null;
    this.pending = null;
    this.game.court.cover.visible = false;
    const aiServe = side === 1 || (!this.single && this.serverPlayer !== this.game.player);
    // 對手或搭檔發球：先擺好引拍約 1.4 秒後自動發出（回放與選單開啟時暫停計時）；點按鈕可立即發球。
    this.autoServeIn = aiServe ? 1.4 : null;
    this.aiServeKind = side ? (Math.random() < (this.single ? 0.35 : 0.82) ? 'lowServe' : 'highServe') : null;
    el('match').textContent = side ? '對手準備發球…' : aiServe ? '搭檔準備發球…' : '發球開始回合';
    el('matchInfo').textContent = side
      ? '紅隊取得發球權。準備接球。'
      : !this.single && this.serverPlayer !== this.game.player
        ? '搭檔發球，準備補位。'
        : isTouch()
          ? '點右下「高遠發球」或「低短發球」開球。'
          : '選擇高遠或低短發球，再點發球或按空白鍵開球。';
    el('kill').disabled = el('smash').disabled = el('clear').disabled = el('drop').disabled = true;
  }
  hit(hitter, short, serve = false, kind = short ? 'drop' : 'clear') {
    // 到位率：上一球若是飛向你，看你有沒有及時進入可擊範圍
    if (this.stats && this.incomingToMe) {
      this.stats.incoming++;
      if (coach.first != null) this.stats.reached++;
    }
    this.incomingToMe = false;
    if (!serve && hitter === this.game.player) {
      coach.hit(this.ball.model.position.y);
      if (this.stats) this.stats.hits++;
    }
    coach.reset();
    this.pending = null;
    if (hitter.dive && !serve) {
      kind = 'save';
      short = true;
    }
    const side = hitter.side === 1 ? 0 : 1,
      other = 1 - side,
      team = this.teams[other],
      sign = other ? -1 : 1;
    let depthSave = 0;
    const S = hitter.side < 0 ? aiLevel().style : null;
    const depth =
      sign *
      (serve
        ? kind === 'lowServe'
          ? 2.24
          : this.single
            ? 6.18
            : 5.58
        : kind === 'smash'
          ? 3.6 + Math.random() * 1.65
          : kind === 'kill'
            ? 2.6 + Math.random() * 1.2
            : short
              ? S?.netTight
                ? 0.95 + Math.random() * 0.4
                : 1.1 + Math.random() * 0.65
              : Math.min(6.3, 5.45 + Math.random() * 0.76 + (S?.deep || 0)));
    const L = hitter.side < 0 ? aiLevel() : AI_LEVELS.hard,
      width = Math.min(
        this.single ? 2.3 : 2.75,
        L.width[0] + Math.random() * (this.single ? L.width[1] * 0.7 : L.width[1]),
      );
    const corners = [v(-width, 0, depth), v(width, 0, depth)];
    // 根據對手此刻的位置選擇較空的一側，讓調動對手有實際效果。
    const space = pos => Math.min(...team.map(p => p.root.position.distanceTo(pos)));
    const open = space(corners[0]) > space(corners[1]) ? 0 : 1;
    if (kind === 'save') {
      const b = this.ball.model.position,
        near = Math.abs(b.z) < 2.2 && b.y < 1.2;
      depthSave = sign * (near ? 1.3 + Math.random() * 0.6 : 3.8 + Math.random() * 1.4);
    }
    let dest =
      kind === 'save'
        ? v((Math.random() * 2 - 1) * 1.2, 0, depthSave)
        : serve
          ? v(-Math.sign(hitter.root.position.x || 1) * 1.6, 0, depth)
          : corners[Math.random() < L.open ? open : 1 - open];
    const human = hitter === this.game.player,
      prefs = human && !serve ? trainingPrefs() : null;
    if (prefs) {
      const choice = el('aimChoice').value;
      if (prefs.aim === 0 && choice === 'auto' && !this.aimPoint) dest.x = hitter.root.position.x;
      if (choice !== 'auto') dest.x = { left: -1.85, center: 0, right: 1.85 }[choice];
      if (this.aimPoint) dest = this.aimPoint.clone();
    }
    const start = serve ? serveContact(hitter, kind) : this.ball.model.position;
    if (serve) this.game.replay.begin();
    const incoming = serve ? v() : this.ball.velocity();
    if (prefs) this.training.choice(kind, start);
    hitter.impact(kind, start, prefs && !prefs.hand ? prefs.back : null);
    this.ball.launch(start, dest, short, kind, serve ? null : hitter, false, prefs, incoming);
    hitter.followThrough(this.ball);
    this.game.replay.flight(this.ball);
    this.game.replay.mark(hitter, kind, this.ball.launchSpeed);
    contactSound(true);
    if (hitter === this.game.player) this.lastAttempt = null;
    this.receiving = other;
    this.hits++;
    this.short = short;
    const landing = this.ball.to;
    const candidates = team.map(p => ({
      p,
      ...interception(this.ball, p, p === this.game.player ? 0 : p.side < 0 ? aiLevel().delay : 0.08),
    }));
    candidates.sort(
      (a, b) =>
        Number(b.slack >= 0) - Number(a.slack >= 0) ||
        (a.slack >= 0 && b.slack >= 0 ? a.time - b.time : b.slack - a.slack),
    );
    if (serve && !this.single) {
      const designated = candidates.find(c => c.p === this.serveReceiver);
      if (designated) candidates.splice(0, candidates.length, designated, ...candidates.filter(c => c !== designated));
    }
    this.receiver = candidates[0].p;
    for (const defender of team) defender.prepare();
    this.read(team, kind, serve, landing);
    this.aiSwingStarted = false;
    this.aiSwing = null;
    this.rescueUsed = false;
    this.aiIntercept = candidates[0];
    this.dynamicClock = 0;
    if (this.receiver !== this.game.player)
      this.receiver.target = this.misread ? this.misread.guess : candidates[0].target;
    this.support = null;
    this.lastHitter = hitter;
    this.lastKind = kind;
    const plan = recoveryPlan(this.teams[side], hitter, kind, this.ball);
    if (hitter.side < 0) {
      const R = aiLevel().style.recover;
      if (R) for (const q of plan) q.z = Math.sign(q.z) * clamp(Math.abs(q.z) - R, 1.5, 5.6);
    }
    this.teams[side].forEach((p, i) => {
      if (p === this.game.player) this.support = plan[i];
      else p.target = plan[i];
    });
    const cover = coveragePlan(team, this.receiver, candidates[0].target);
    if (cover) {
      if (cover.mate === this.game.player) this.support = cover.cover;
      else cover.mate.target = cover.cover;
    }
    this.routeGoal = this.receiver === this.game.player ? candidates[0].target : this.support;
    this.incomingToMe = this.receiving === 0 && this.receiver === this.game.player;
    {
      const p = this.game.player;
      /* 反應：要移動超過 1 m 才接得到、而且出手時你是靜止的，才量從出手到開始移動的時間 */ this.react =
        this.incomingToMe && p.vel.length() < 0.8 && this.routeGoal && p.root.position.distanceTo(this.routeGoal) > 1
          ? { t: 0 }
          : null;
    }
    this.focus = this.receiver === this.game.player ? landing : this.support;
    this.label =
      this.receiver === this.game.player ? '你接 · 截擊位置' : this.receiving === 0 ? '搭檔接 · 你補位' : '回位準備';
    this.training.newShot();
    this.ready = false;
    this.shotButtons();
    this.refreshAssist();
    el('match').textContent = '結束' + this.name;
    this.captureCheckpoint();
    this.game.replay.sample(0, true);
  }
  captureCheckpoint() {
    const b = this.ball,
      r = this.game.replay;
    const cp = {
      frame: r.take(),
      points: b.points,
      from: b.from.clone(),
      to: b.to.clone(),
      duration: b.duration,
      t: b.t,
      speedScale: b.speedScale,
      fault: b.fault,
      launchSpeed: b.launchSpeed,
      bounce: b.bounce,
      turn: b.turn,
      after: b.after,
      netCord: b.netCord,
      receiver: this.receiver,
      receiving: this.receiving,
      delay: this.delay,
      score: this.score.slice(),
      hits: this.hits,
      server: this.server,
      rightCourt: this.rightCourt.slice(),
      short: this.short,
      support: this.support?.clone(),
      focus: this.focus?.clone(),
      routeGoal: this.routeGoal?.clone(),
      label: this.label,
      lastHitter: this.lastHitter,
      lastKind: this.lastKind,
      targets: this.teams.flat().map(p => p.target?.clone() || null),
    };
    this.training.active = cp;
    this.training.checkpoints.push(cp);
    this.training.checkpoints = this.training.checkpoints.slice(-12);
  }
  retry(cp) {
    if (!cp) return;
    const g = this.game,
      r = g.replay;
    r.stop();
    if (g.state === 'finished') g.state = 'rally';
    r.show(cp.frame, cp.frame, 0);
    const b = this.ball;
    for (const k of [
      'points',
      'from',
      'to',
      'duration',
      't',
      'speedScale',
      'fault',
      'launchSpeed',
      'bounce',
      'turn',
      'after',
      'netCord',
    ])
      b[k] = cp[k];
    b.model.visible = true;
    this.over = 0;
    this.overInfo = null;
    for (const k of [
      'receiver',
      'receiving',
      'delay',
      'hits',
      'server',
      'short',
      'support',
      'focus',
      'routeGoal',
      'label',
      'lastHitter',
      'lastKind',
    ])
      this[k] = cp[k];
    this.score = cp.score.slice();
    this.rightCourt = cp.rightCourt?.slice() || [0, 0];
    this.teams.flat().forEach((p, i) => {
      p.target = cp.targets[i]?.clone() || null;
      p.footAnchors = [null, null];
    });
    this.ready = false;
    this.pending = null;
    this.lastAttempt = null;
    this.aiSwingStarted = false;
    this.aiSwing = null;
    this.misread = null;
    this.rescueUsed = false;
    this.aiIntercept = null;
    this.dynamicClock = 0.1;
    this.training.reset();
    this.training.retrying = true;
    this.training.active = cp;
    this.training.grace = 0.35;
    r.begin();
    r.flight(b);
    r.sample(0, true);
    el('score').textContent = this.score.join(' : ');
    el('format').disabled = true;
    el('match').textContent = '結束' + this.name;
    this.refreshAssist();
    this.shotButtons();
    g.keys.clear();
    g.stick.set(0, 0);
  }
  dynamic() {
    const p = this.game.player,
      team = this.teams[this.receiving],
      wrong = this.misread && this.misread.left > 0;
    let i = interception(this.ball, this.receiver, Math.max(0, this.delay, wrong ? this.misread.left : 0));
    if (team.length === 2 && this.hits > 1 && !this.rescueUsed && i.slack < -0.08) {
      const mate = team.find(x => x !== this.receiver),
        alt = interception(this.ball, mate, 0.06);
      if (alt.slack >= 0 && alt.time > 0.13) {
        this.receiver = mate;
        i = alt;
        this.rescueUsed = true;
        this.pending = null;
        this.aiSwingStarted = false;
        this.label = mate === p ? '你接 · 緊急補救' : this.receiving === 0 ? '搭檔補救 · 你補位' : '回位準備';
        this.training.newShot();
      }
    }
    if (this.receiver !== p) {
      if (!wrong) this.receiver.target = i.target;
      this.aiIntercept = i;
    }
    for (const q of this.teams.flat())
      q.expect = q === this.receiver && i.slack > -0.3 ? { point: i.point, left: i.time } : null;
    const cover = coveragePlan(team, this.receiver, i.target);
    if (cover) {
      if (cover.mate === p) this.support = cover.cover;
      else cover.mate.target = cover.cover;
    }
    if (this.receiver === p) {
      this.routeGoal = i.target;
      this.focus = this.ball.to;
    } else {
      this.routeGoal = this.support;
      this.focus = this.support;
    }
    this.refreshAssist();
  }
  refreshAssist() {
    if (this.game.state !== 'rally') return;
    const active = !!this.focus && !this.ready,
      receive = this.receiver === this.game.player,
      a = trainingPrefs();
    this.game.court.goal.visible = this.assist && a.landing && active && receive;
    this.game.court.cover.visible = this.assist && a.position && active && !!this.routeGoal;
    if (!active) return;
    // 來球會出界：落點圈變紅，可以不接（接了就算你的回球，不算對方出界）。
    const outCall = receive && this.ball.fault !== 'net' && !this.call().in;
    this.game.court.goal.material.color.setHex(outCall ? 0xff6a55 : 0xcefa69);
    this.game.court.goal.position.set(this.focus.x, 0.03, this.focus.z);
    this.game.court.cover.position.set((this.routeGoal || this.focus).x, 0.025, (this.routeGoal || this.focus).z);
    if (!this.assist || !a.position) {
      el('matchInfo').textContent = '回合進行中 · ' + this.hits + ' 拍';
      return;
    }
    if (this.receiving === 0) {
      el('matchInfo').textContent =
        this.receiver === this.game.player
          ? outCall
            ? '這球會出界（紅圈），可以不接。'
            : '你接球 · 移向藍色截擊區，黃圈是落點。'
          : '搭檔接球，移向藍色區域補位。';
      return;
    }
    el('matchInfo').textContent = this.single
      ? '回到準備區，留意直線回球。'
      : this.short
        ? '前場封網，後場準備接挑球。'
        : '挑高後左右分工，準備防守。';
  }
  shotButtons() {
    const live =
      this.game.state === 'rally' &&
      !this.ready &&
      this.receiving === 0 &&
      this.receiver === this.game.player &&
      !this.game.replay.playing;
    for (const [id, kind] of [
      ['clear', 'clear'],
      ['drop', 'drop'],
      ['kill', 'kill'],
      ['smash', 'smash'],
    ]) {
      // 撲球鍵在整個回合都可按（隨時能撲），其他擊球鍵只在輪到自己接球時可按。
      const b = el(id);
      b.disabled =
        kind === 'kill'
          ? !(this.game.state === 'rally' && !this.ready && !this.over && !this.game.replay.playing)
          : !live;
      b.dataset.ready =
        live &&
        this.assist &&
        trainingPrefs().timing &&
        kind !== 'kill' &&
        (this.canPlay(kind) || (kind === 'smash' && this.canPlay('kill')))
          ? 'yes'
          : 'no';
    }
  }
  diveTarget(p) {
    const b = this.ball,
      tau = b.t * b.duration;
    for (const ahead of [0.3, 0.4, 0.2, 0.5]) {
      const q = b.positionAt(b, tau + ahead);
      if (q.z * p.side > 0.1) return q;
    }
    return b.to.z * p.side > 0 ? b.to.clone() : p.root.position.clone().add(v(0, 0, -p.side));
  }
  canPlay(kind, player = this.game.player) {
    const b = this.ball.model.position;
    if (!this.ball.reachable(player) || player.side * b.z <= 0) return false;
    if (kind === 'kill') return Math.abs(b.z) < 2.12 && b.y >= 1.55;
    if (kind === 'smash')
      return Math.abs(b.z) > 1.65 && b.y >= 1.83 && player.side * (b.z - player.root.position.z) < 0.55;
    return true;
  }
  diagnose(kind) {
    const b = this.ball.model.position,
      p = this.game.player.root.position;
    if (b.z <= 0) return '出拍太早；等球過網並接近身前再揮拍。';
    if (kind === 'smash' && b.y < 1.83) return '殺球擊球點太低；提早退到球後，在頭頂前方出拍。';
    if (kind === 'kill' && (b.y < 1.55 || Math.abs(b.z) >= 2.12)) return '撲球位置不合；靠近網前並在網帶以上出拍。';
    if (b.y > 2.44 + this.game.player.jumpHeight()) return '出拍太早；球仍高於可及範圍。';
    if (b.y < 0.14) return '出拍太晚；下次在球落地前出拍。';
    if (Math.hypot(b.x - p.x, b.z - p.z) > 1.02) return '球離身體太遠；先移到球後或球旁再出拍。';
    return '擊球點未進入拍面可及範圍；調整站位，等球旁提示。';
  }
  /** 前揮：球員正在揮、而且 0.12 秒內會到擊球相位就等它；否則重新起一段 SWING_LEAD 秒的前揮。擊球在相位到達時發生。 */
  lead(kind) {
    const me = this.game.player,
      progress = me.stroke > 0 ? 1 - me.stroke / me.strokeDur : 1;
    let wait = (CONTACT_AT - progress) * (me.strokeDur || 0.36);
    if (!(me.stroke > 0) || progress >= CONTACT_AT || wait > 0.12) {
      me.swingTo(kind, this.ballAhead(SWING_LEAD), SWING_LEAD);
      wait = SWING_LEAD;
    }
    this.pending = { kind, time: wait + 0.075, wait, lead: true };
  }
  /** ahead 秒後的球位置（前揮依這個點選揮拍片段，擊球時才不會換片段）。 */
  ballAhead(ahead) {
    const b = this.ball;
    return b.positionAt(b, Math.min(b.duration, b.t * b.duration + ahead * b.speedScale), v());
  }
  /** ahead 秒後這個球種還打不打得到（只看球的位置，球員不動）。 */
  canPlayAhead(kind, ahead, player = this.game.player) {
    const b = this.ball,
      m = b.model.position,
      t = b.t,
      keep = m.clone(),
      tau = t * b.duration + ahead * b.speedScale;
    if (tau >= b.duration) return false;
    b.positionAt(b, tau, m);
    b.t = tau / b.duration;
    const ok = this.canPlay(kind, player);
    b.t = t;
    m.copy(keep);
    return ok;
  }
  strike(kind) {
    this.hit(this.game.player, kind !== 'clear', false, kind);
    el('shotHelp').textContent =
      (this.game.player.backhand ? '反拍' : '正拍') +
      ' · ' +
      {
        clear: '揮拍命中 · 深球',
        drop: shotLabel('drop', this.ball.from.z) + '命中 · 落在對方前場',
        kill: '撲球命中 · 網前下壓',
        smash: '殺球命中 · 高點下壓',
        save: '飛撲救球 · 把球救回去了',
      }[kind];
  }
  input(short) {
    if (this.game.state !== 'rally' || this.game.replay.playing || this.over > 0) return;
    if (this.ready) {
      if (this.serveIn) return;
      this.autoServeIn = null;
      const kind =
        this.server === 0
          ? el('serveStyle').value
          : this.aiServeKind || (Math.random() < (this.single ? 0.35 : 0.82) ? 'lowServe' : 'highServe');
      this.formation(this.server);
      // 發球也先播引拍與前揮，擊球相位到了才發出（高遠發球約 0.19 秒、短發球約 0.13 秒）。
      const server = this.single ? this.teams[this.server][0] : this.serverPlayer;
      server.swingTo(kind, serveContact(server, kind), 1);
      this.serveIn = { kind, server, time: server.stroke - server.strokeDur * (1 - CONTACT_AT) };
      return;
    }
    const kind = short === true ? 'drop' : short === false ? 'clear' : short;
    // 飛撲鍵（原撲球鍵）＝飛撲救球：任何時候按都會朝球的落點方向飛撲倒地；球在飛撲範圍內才會救起來，且不保證救得好。
    const me = this.game.player;
    if (me.dive) return;
    if (kind === 'kill') {
      if (me.pounce > 0) return;
      const target = this.diveTarget(me),
        mine = this.receiving === 0 && this.receiver === me;
      me.swing('save', target);
      me.startDive(target);
      if (!mine) {
        el('shotHelp').textContent = this.receiving !== 0 ? '飛撲太早：對手還在擊球。' : '搭檔接球，飛撲也救不到。';
        return;
      }
      this.lastAttempt = '飛撲沒救到：球不在飛撲路線上，或撲得太早／太晚。';
      this.pending = { kind: 'save', time: 0.62, wait: 0.1 };
      el('shotHelp').textContent = '飛撲救球！';
      return;
    }
    // 殺球鍵遇到網前高於網帶的球＝撲球（net kill）：向網前撲出、騰空下壓。
    if (kind === 'smash') {
      const b = this.ball.model.position;
      if (
        !(me.pounce > 0) &&
        me.side * b.z > 0 &&
        Math.abs(b.z) < 2.6 &&
        b.y > 1.2 &&
        this.receiving === 0 &&
        this.receiver === me
      ) {
        me.swingTo('kill', b, 0.09);
        me.startPounce(b, 'kill');
        coach.tap();
        this.lastAttempt = this.diagnose('kill');
        this.pending = { kind: 'kill', time: 0.32, wait: 0.09 };
        el('shotHelp').textContent = '撲球！';
        return;
      }
    }
    if (this.receiving !== 0) return;
    if (this.receiver !== this.game.player) {
      el('shotHelp').textContent = '搭檔接球，請準備補位。';
      return;
    }
    this.lastAttempt = this.diagnose(kind);
    coach.tap();
    if (
      kind === 'smash' &&
      this.ball.model.position.y > 2.44 &&
      this.ball.model.position.y < 2.82 &&
      Math.hypot(
        this.ball.model.position.x - this.game.player.root.position.x,
        this.ball.model.position.z - this.game.player.root.position.z,
      ) < 0.95 &&
      trainingPrefs().timing
    )
      this.game.player.startJump();
    if (this.canPlay(kind)) {
      this.lead(kind);
      return;
    }
    if (kind === 'smash' && this.canPlay('clear') && !this.canPlay('smash')) {
      this.lead('clear');
      el('shotHelp').textContent = '這球殺不了（太低或不在身前上方），自動改打高遠球。';
      return;
    }
    // 保留時間較長（入門／進階）時先不揮空，等球到再出拍；真的沒打到才顯示揮空。
    const buffer = trainingPrefs().buffer;
    if (buffer < 0.3) {
      contactSound(false);
      this.game.player.swing(kind, this.ball.model.position);
    }
    this.pending = { kind, time: buffer, whiffLater: buffer >= 0.3 };
    el('shotHelp').textContent =
      kind === 'kill'
        ? '撲球要靠近網前，在球高於網帶時出手。'
        : kind === 'smash'
          ? '殺球要先到球後，在頭頂前方高點出手。'
          : '移到球旁，在球落地前出拍。';
  }
  update(dt) {
    if (this.ready) {
      const server = this.single ? this.teams[this.server][0] : this.serverPlayer;
      if (this.serveIn) {
        const S = this.serveIn;
        S.time -= dt;
        if (S.server !== this.game.player) S.server.pose(dt);
        if (S.time <= 0) {
          this.serveIn = null;
          this.hit(S.server, S.kind === 'lowServe', true, S.kind);
          el('shotHelp').textContent = (this.server ? '紅隊' : '藍隊') + ' · ' + shotNames[S.kind];
        }
        return;
      }
      server.servePrep = this.server === 0 ? el('serveStyle').value : this.aiServeKind || 'lowServe';
      if (server !== this.game.player) server.pose(dt);
      if (this.autoServeIn != null) {
        this.autoServeIn -= dt;
        if (this.autoServeIn <= 0) {
          this.autoServeIn = null;
          this.input(false);
        }
      }
      return;
    }
    if (this.over > 0) {
      this.pointPause(dt);
      return;
    }
    this.ball.update(dt);
    this.delay -= dt;
    coach.tick(dt, this.receiving === 0 && this.receiver === this.game.player && this.canPlay('clear'));
    if (this.react) {
      this.react.t += dt;
      if (this.game.player.vel.length() > 1 || this.react.t > 1.2) {
        this.stats?.reaction.push(Math.min(1.2, this.react.t));
        this.react = null;
      }
    }
    if (this.pending) {
      const P = this.pending;
      this.game.player.contactTarget = P.lead && P.wait > 0 ? this.ballAhead(P.wait) : this.ball.model.position.clone();
    }
    if (
      el('footworkOnly').checked &&
      this.receiving === 0 &&
      this.receiver === this.game.player &&
      this.canPlay('clear')
    ) {
      this.strike(this.canPlay('kill') ? 'kill' : this.canPlay('smash') ? 'smash' : 'clear');
      return;
    }
    if (this.pending) {
      this.pending.time -= dt;
      if (this.pending.wait > 0) this.pending.wait -= dt;
      // 前揮期間：下一幀就打不到了就立刻擊球，不因為前揮動作而多出揮空
      if (
        this.pending.lead &&
        this.pending.wait > 0 &&
        this.canPlay(this.pending.kind) &&
        !this.canPlayAhead(this.pending.kind, dt * 1.5)
      ) {
        this.strike(this.pending.kind);
        return;
      }
      if (this.pending.time < 0) {
        if (this.pending.whiffLater) {
          contactSound(false);
          this.game.player.swing(this.pending.kind, this.ball.model.position);
        }
        if (this.pending.kind !== 'save') coach.whiff();
        this.pending = null;
      } else if (!(this.pending.wait > 0) && this.canPlay(this.pending.kind)) {
        if (!this.pending.lead && this.pending.kind !== 'kill' && this.pending.kind !== 'save') {
          this.lead(this.pending.kind);
          return;
        }
        this.strike(this.pending.kind);
        return;
      } else if (
        !(this.pending.wait > 0) &&
        this.pending.kind === 'smash' &&
        this.canPlay('clear') &&
        !this.canPlay('smash') &&
        (this.ball.model.position.y < 1.83 || this.pending.time < 0.06)
      ) {
        this.strike('clear');
        el('shotHelp').textContent = '這球殺不了（太低或不在身前上方），自動改打高遠球。';
        return;
      } else if (!(this.pending.wait > 0) && this.pending.save && this.canPlay('save')) {
        this.strike('save');
        return;
      }
    }
    this.dynamicClock = (this.dynamicClock || 0) + dt;
    if (this.dynamicClock >= 0.1) {
      this.dynamicClock = 0;
      this.dynamic();
    }
    this.training.tick(dt);
    for (const p of this.teams.flat().filter(p => p !== this.game.player)) {
      p.maxSpeed = p.side < 0 ? aiLevel().speed : 4.1;
      p.update(dt, noKeys);
    }
    if (!this.single)
      for (const [a, b] of this.teams) {
        const delta = b.root.position.clone().sub(a.root.position),
          d = delta.length(),
          gap = 0.47 - d;
        if (gap > 0) {
          if (d < 0.001) delta.set(1, 0, 0);
          else delta.divideScalar(d);
          b.root.position.addScaledVector(delta, gap * 0.5);
          a.root.position.addScaledVector(delta, -gap * 0.5);
        }
      }
    this.shotButtons();
    if (this.misread && this.misread.left > 0) {
      this.misread.left -= dt;
      if (this.misread.left <= 0) this.dynamicClock = 0.1;
    }
    if (this.delay <= 0 && this.delay + dt > 0) this.dynamicClock = 0.1;
    this.jumpCheck();
    if (this.receiver !== this.game.player) {
      const ai = this.receiver;
      const out = this.ball.fault === 'net' || this.call().margin < -0.04;
      // 電腦也先前揮：球快進入可擊範圍時先決定球種、開始揮拍，揮拍相位到擊球點才擊球（球快離開範圍就提早），
      // 揮拍和球飛出去的時間對得上。撲球多留一點時間讓身體先撲出去。飛撲中搆到球就直接救。
      if (!out && ai.dive && this.canPlay('clear', ai)) {
        this.aiSwing = null;
        this.hit(ai, true, false, 'save');
        return;
      }
      let S = this.aiSwing;
      if (S && (S.player !== ai || S.hits !== this.hits || S.wait < -0.3)) S = this.aiSwing = null;
      if (S) S.wait -= dt;
      const now = !out && this.canPlay('clear', ai);
      if (!out && !S && !ai.dive && this.delay <= 0 && (now || this.canPlayAhead('clear', AI_LEAD, ai))) {
        let lead = AI_LEAD;
        if (now) for (lead = 0.03; lead < AI_LEAD && this.canPlayAhead('clear', lead + 0.02, ai); lead += 0.02);
        const kind = this.aiChoose(ai, lead);
        if (kind === 'kill' && !now) lead = Math.max(lead, 0.16);
        const point = this.ballAhead(lead);
        ai.swingTo(kind, point, lead);
        if (kind === 'kill' && !(ai.pounce > 0)) ai.startPounce(point, 'kill');
        S = this.aiSwing = { player: ai, hits: this.hits, kind, wait: lead };
        this.aiSwingStarted = true;
      }
      if (S && now && (S.wait <= 0 || !this.canPlayAhead('clear', dt * 1.5, ai))) {
        const kind = this.canPlay(S.kind, ai) ? S.kind : S.kind === 'drop' ? 'drop' : 'clear';
        this.aiSwing = null;
        ai.plan = null;
        this.hit(ai, kind !== 'clear', false, kind);
        return;
      }
      // 低球差一點搆不到（飛撲可多搆約 1 m）就飛撲救球，而不是直接放棄。
      const plan = this.aiIntercept,
        remaining = plan
          ? ((plan.index / (this.ball.points.length - 1) - this.ball.t) * this.ball.duration) / this.ball.speedScale
          : Infinity;
      if (
        !out &&
        !S &&
        !this.aiSwingStarted &&
        this.delay <= 0 &&
        plan &&
        plan.slack < 0 &&
        plan.slack > -0.4 &&
        plan.point.y < 1.1 &&
        remaining > 0.15 &&
        remaining < 0.42
      ) {
        this.aiSwingStarted = true;
        ai.swing('save', plan.point);
        ai.startDive(plan.point);
      }
    }
    if (this.ball.t < 1) return;
    const call = this.call(),
      fault = this.ball.fault === 'net' || !call.in;
    const winner = fault ? this.receiving : 1 - this.receiving;
    if (!this.single && winner === this.server) this.rightCourt[winner] ^= 1;
    this.score[winner]++;
    el('score').textContent = this.score.join(' : ');
    if (this.stats && this.incomingToMe && !fault) {
      this.stats.incoming++;
      if (coach.first != null) this.stats.reached++;
    }
    this.incomingToMe = false;
    this.react = null;
    if (this.receiving === 0 && this.receiver === this.game.player && !fault) coach.end();
    this.game.replay.landed({ ...call, net: this.ball.fault === 'net' });
    const feedback =
      this.receiving === 0 && this.receiver === this.game.player && !fault
        ? this.lastAttempt || '這球未出拍；提早啟動並觀察球旁提示。'
        : fault && this.receiving === 1
          ? this.ball.fault === 'net'
            ? '回球碰網；下一拍提高擊球點。'
            : '回球出界；減少伸展失衡，站穩再回球。'
          : '';
    this.training.why = explainPoint(this, winner, fault);
    this.game.replay.tacticalResult = this.training.result(feedback, winner);
    if (this.stats) {
      const ts = this.game.replay.tacticalResult?.score;
      if (ts != null) this.stats.tactics.push(ts);
      {
        const tr = this.game.replay.tacticalResult;
        for (const k of ['receive', 'support', 'choice']) if (tr?.[k] != null) this.stats[k].push(tr[k]);
      }
      this.stats.longest = Math.max(this.stats.longest, this.hits);
      const why = this.game.replay.tacticalResult?.why;
      if (winner === 1 && why?.margin != null && (!this.stats.key || why.margin < this.stats.key.margin))
        this.stats.key = { ...why, at: this.score.join(' : ') };
    }
    this.game.replay.critical = this.training.worst;
    this.game.replay.retryPoint =
      this.training.worst?.checkpoint || this.training.checkpoints.at(-1) || this.training.active;
    this.game.replay.decisivePoint = this.training.checkpoints.at(-1) || null;
    this.game.court.goal.visible = this.game.court.cover.visible = false;
    this.focus = null;
    this.routeGoal = null;
    this.pending = null;
    el('kill').disabled = el('smash').disabled = el('clear').disabled = el('drop').disabled = true;
    const mateMiss = !fault && this.receiving === 0 && this.receiver !== this.game.player;
    const callText =
      this.ball.fault === 'net'
        ? '掛網'
        : (call.in ? '界內' : '出界') + ' ' + (call.margin >= 0 ? '+' : '') + Math.round(call.margin * 100) + ' cm';
    el('matchInfo').textContent = (winner ? '紅隊' : '藍隊') + '得分 · ' + callText + ' · ' + this.hits + ' 拍';
    if (feedback) {
      el('shotHelp').textContent = feedback;
      el('matchInfo').textContent += '\n' + feedback;
    } else if (mateMiss) {
      el('shotHelp').textContent = '搭檔未能接到這球；你的補位仍依實際跑位評分。';
      el('matchInfo').textContent += '\n搭檔沒接到這球。';
    }
    // 死球後保留 1 秒：球落地彈跳、球員收步，回放也錄到這段，再進入下一分。
    this.over = 1;
    this.overInfo = { winner, fault, info: el('matchInfo').textContent };
    for (const p of this.teams.flat()) {
      p.target = null;
      p.expect = null;
      p.plan = null;
    }
  }
  call() {
    const b = this.ball;
    return Rules.lineCall(b.to, {
      single: this.single,
      serve: ['lowServe', 'highServe'].includes(this.lastKind),
      serverX: b.from.x,
      receiverSign: this.receiving === 0 ? 1 : -1,
    });
  }
  pointPause(dt) {
    this.ball.update(dt);
    for (const p of this.teams.flat()) if (p !== this.game.player) p.update(dt, noKeys);
    this.over -= dt;
    if (this.over > 0) return;
    const { winner, fault, info } = this.overInfo;
    this.overInfo = null;
    this.over = 0;
    const g = this.game,
      r = g.replay;
    r.finish();
    const done = Rules.gameWinner(this.score, this.target) !== null;
    if (done) {
      g.transition('finished');
      el('format').disabled = el('pointsTarget').disabled = false;
      el('match').textContent = '再打一場';
      el('matchInfo').textContent = (winner ? '紅隊' : '藍隊') + '以 ' + this.score.join(' : ') + ' 獲勝';
      g.showResult?.(winner);
    } else {
      this.serve(winner);
      const mine = this.server === 0 && (this.single || this.serverPlayer === this.game.player);
      el('matchInfo').textContent = info + (mine ? '\n輪到你發球。' : '');
    }
    const mode = el('autoReplay').value,
      highlight = Director.isHighlight({ hits: this.hits, lastKind: this.lastKind, fault, cord: this.ball.netCord });
    // 比賽結束改顯示結算卡（可從卡片看最後一分），不再自動播放。
    if (!done && (mode === 'all' || (mode === 'highlight' && highlight))) r.play(true);
  }
  // AI 依擊球點高度與對手站位選球：網前能撲就撲、高點優先下壓、對手退後就吊網前、對手壓前就打深。
  // 跳殺：預計在頭頂高處（≥2.15 m）擊球、已到位（離擊球點 0.9 m 內）且沒有在快跑時，擊球前 0.12–0.32 秒起跳（離地 0.42 m），
  // 在接近最高點時擊球。玩家一定起跳（按什麼球都在空中擊球）；電腦先決定這球要不要殺，要殺才跳（殺球比例不變）。
  jumpCheck() {
    const R = this.receiver,
      ex = R?.expect;
    if (!ex || this.over || this.ready || R.jump > 0 || R.pounce > 0 || R.dive || R.stroke > 0) return;
    if (
      ex.point.y < 2.15 ||
      ex.left > 0.32 ||
      ex.left < 0.12 ||
      R.vel.length() > 2.6 ||
      Math.hypot(ex.point.x - R.root.position.x, ex.point.z - R.root.position.z) > 0.9
    )
      return;
    // 電腦的決定只對這一拍有效（hits 對得上才算），換人接或下一拍就重新決定。
    if (R !== this.game.player) {
      if (!R.plan || R.plan.hits !== this.hits) {
        const L = R.side < 0 ? aiLevel() : AI_LEVELS.hard,
          S = L.style || AI_STYLES.balanced;
        R.plan = {
          hits: this.hits,
          kind: Math.abs(ex.point.z) > 1.65 && ex.point.y > S.smashY && Math.random() < L.smash ? 'smash' : 'none',
        };
      }
      if (R.plan.kind !== 'smash') return;
    }
    R.startJump(0.42);
  }
  /** 反應：電腦每一球的反應時間不同（指數分佈，殺球、吊球較難讀），偶爾判斷錯方向先往反方向起動 0.18–0.3 秒。搭檔（藍隊）固定 0.08 秒。 */
  read(team, kind, serve, landing) {
    const ai = team[0].side < 0,
      L = aiLevel();
    this.misread = null;
    if (!ai) {
      this.delay = 0.08;
      return;
    }
    const hard = kind === 'smash' || kind === 'kill' ? 1.3 : kind === 'drop' ? 1.5 : 1;
    this.delay = L.delay + (serve ? 0 : -Math.log(1 - Math.random()) * L.read * hard);
    if (!serve && Math.random() < L.misread * (kind === 'drop' || kind === 'smash' ? 1.5 : 1)) {
      // 猜錯：以為是深球卻是短球（或相反），左右也猜反。
      const side = team[0].side,
        deep = Math.abs(landing.z) > 3.4;
      this.misread = {
        left: this.delay + 0.18 + Math.random() * 0.12,
        guess: v(clamp(-landing.x * 0.7, -2.4, 2.4), 0, side * (deep ? 2.0 : 4.7)),
      };
    }
  }
  /** 電腦在 ahead 秒後的位置擊球會選什麼球種（把球暫時移到那個位置再判斷）。 */
  aiChoose(ai, ahead) {
    const b = this.ball,
      m = b.model.position,
      t = b.t,
      keep = m.clone(),
      tau = Math.min(b.duration, t * b.duration + ahead * b.speedScale);
    b.positionAt(b, tau, m);
    b.t = tau / b.duration;
    const plan = ai.plan?.hits === this.hits ? ai.plan.kind : null,
      kind = plan === 'smash' && this.canPlay('smash', ai) ? 'smash' : this.aiShot(ai, plan == null);
    b.t = t;
    m.copy(keep);
    return kind;
  }
  aiShot(ai, allowSmash = true) {
    const y = this.ball.model.position.y,
      r = Math.random(),
      rivals = this.teams[1 - this.receiving],
      depth = rivals.reduce((a, p) => a + Math.abs(p.root.position.z), 0) / rivals.length;
    if (ai.diving()) return 'save';
    const L = ai.side < 0 ? aiLevel() : AI_LEVELS.hard;
    if (this.canPlay('kill', ai) && r < L.kill) return 'kill';
    const S = L.style || AI_STYLES.balanced;
    if (allowSmash && this.canPlay('smash', ai) && y > S.smashY && r < L.smash) return 'smash';
    if (y > S.dropY && depth > S.dropAt && r < L.drop) return 'drop';
    if (depth < 3) return 'clear';
    return y > S.dropY && r < S.lift ? 'drop' : 'clear';
  }
}
// 轉播式回放：球員骨架以 60 Hz 打包取樣；羽球不取樣，直接重播 240 Hz 物理路徑（含翻轉與落地彈跳），慢動作也精確。

// 慢動作回放：錄影、導播鏡頭、鷹眼、戰術分析與跑位測驗。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import * as Director from '../replay-director.js';
import { clamp, el, ring, storage, v } from './core.js';
import { shotLabel, shotNames, toast } from './prefs.js';

export const REPLAY_HZ = 60,
  NODE_FLOATS = 7,
  _ra = new T.Quaternion(),
  _rb = new T.Quaternion(),
  _pa = v(),
  _pb = v();
// 落點圈：界內綠、出界紅。不經過色調映射，否則紅色在木地板上會變成淡粉色。
export const LANDING_COLOR = { in: 0x3dff6e, out: 0xff2020 };
export class PointReplay {
  constructor(game) {
    this.g = game;
    this.camera = new T.PerspectiveCamera(40, 1, 0.05, 110);
    this.camPos = v(0, 7, 13);
    this.camLook = v(0, 1, 0);
    this.camFov = 42;
    this.snap = true;
    this.trail = new T.Line(
      new T.BufferGeometry(),
      new T.LineBasicMaterial({ color: 0xfff1a0, transparent: true, opacity: 0.8 }),
    );
    this.trailAttr = new T.BufferAttribute(new Float32Array(48 * 3), 3);
    this.trail.geometry.setAttribute('position', this.trailAttr);
    this.trail.frustumCulled = false;
    this.trail.visible = false;
    game.scene.add(this.trail);
    this.landMark = ring(game.scene, 0.18, LANDING_COLOR.in, 0.05);
    this.landMark.material.toneMapped = false;
    this.landMark.visible = false;
    this.clear();
    el('replayPause').onclick = () => {
      if (this.quiz) return;
      this.paused = !this.paused;
      if (!this.paused && this.cursor >= this.last.at(-1)?.t) this.cursor = this.last[0].t;
      el('replayPause').textContent = this.paused ? '播放' : '暫停';
    };
    el('replayAgain').onclick = () => {
      this.quiz = false;
      el('quizChoices').hidden = true;
      el('replayCoach').hidden = true;
      this.cursor = this.last[0].t;
      this.i = 0;
      this.paused = false;
      this.snap = true;
      this.hold = 0;
      el('replayPause').textContent = '暫停';
    };
    el('replayExit').onclick = () => this.stop();
    el('replayMore').onclick = () => {
      const c = el('replayControls'),
        open = !c.classList.contains('expanded');
      c.classList.toggle('expanded', open);
      el('replayMore').setAttribute('aria-expanded', open);
      el('replayMore').textContent = open ? '收合' : '更多';
    };
    el('replaySeek').oninput = () => {
      if (this.quiz) {
        this.renderFrame(0);
        return;
      }
      this.cursor = T.MathUtils.lerp(this.last[0].t, this.last.at(-1).t, Number(el('replaySeek').value) / 1000);
      this.paused = true;
      el('replayPause').textContent = '播放';
      this.i = 0;
      this.snap = true;
      this.renderFrame(0);
    };
  }
  clear() {
    this.stop();
    this.frames = [];
    this.last = [];
    this.events = [];
    this.lastEvents = [];
    this.flights = [];
    this.lastFlights = [];
    this.landing = null;
    this.lastLanding = null;
    el('watch').disabled = true;
  }
  begin() {
    this.frames = [];
    this.events = [];
    this.flights = [];
    this.landing = null;
    this.critical = null;
    this.retryPoint = null;
    this.tacticalResult = null;
    this.clock = 0;
    this.next = 0;
    el('watch').disabled = true;
  }
  nodes(p) {
    return p.recordedBones;
  }
  take() {
    const m = this.g.match,
      b = m.ball.model;
    return {
      t: this.clock,
      players: m.teams.flat().map(p => {
        const nodes = this.nodes(p),
          data = new Float32Array(nodes.length * NODE_FLOATS);
        nodes.forEach((n, j) => {
          n.position.toArray(data, j * NODE_FLOATS);
          n.quaternion.toArray(data, j * NODE_FLOATS + 3);
        });
        return {
          pos: p.root.position.clone(),
          vel: p.vel.clone(),
          phase: p.phase,
          stroke: p.stroke || 0,
          strokeDur: p.strokeDur,
          soft: p.soft,
          shot: p.shot,
          backhand: p.backhand,
          split: p.split || 0,
          jump: p.jump || 0,
          lunge: p.lunge || 0,
          data,
        };
      }),
      ball: b.position.clone(),
      spin: b.quaternion.clone(),
      visible: b.visible,
      goal: m.routeGoal?.clone() || null,
      role: m.label || '',
      receive: m.receiving === 0 && m.receiver === this.g.player,
    };
  }
  mark(p, kind, speed) {
    this.events.push({
      t: this.clock,
      kind,
      speed: speed * 3.6,
      pos: this.g.match.ball.model.position.clone(),
      side: p.side,
      label: shotLabel(kind, this.g.match.ball.model.position.z),
    });
    this.sample(0, true);
  }
  flight(ball) {
    this.flights.push({
      t0: this.clock - (ball.t * ball.duration) / ball.speedScale,
      rec: ball.snapshot(),
      speedScale: ball.speedScale,
    });
  }
  landed(call) {
    this.landing = { t: this.clock, pos: this.g.match.ball.to.clone(), call };
  }
  sample(dt, force = false) {
    this.clock += dt;
    if (!force && this.clock + 1e-6 < this.next) return;
    // 有人在揮拍、飛撲、撲球或跳躍時加倍取樣（120 Hz），慢動作回放才看得到完整的前揮與隨揮。
    const busy = this.g.match.teams
      .flat()
      .some(p => p.stroke > 0 || p.dive || p.pounce > 0 || p.jump > 0 || p.motion?.tail);
    this.next = this.clock + 1 / (busy ? REPLAY_HZ * 2 : REPLAY_HZ);
    this.frames.push(this.take());
    while (this.frames.length > 1 && this.clock - this.frames[0].t > 60) this.frames.shift();
    while (this.events.length && this.events[0].t < this.frames[0].t) this.events.shift();
  }
  finish() {
    this.last = this.frames.slice();
    this.lastEvents = this.events.filter(e => e.t >= this.last[0]?.t);
    this.lastFlights = this.flights.slice();
    this.lastLanding = this.landing;
    this.result = this.g.match.score.join(' : ');
    el('watch').disabled = this.last.length < 2;
  }
  show(a, b, t) {
    this.g.match.teams.flat().forEach((p, i) => {
      const l = a.players[i],
        r = b.players[i];
      if (!l || !r) return;
      p.root.position.lerpVectors(l.pos, r.pos, t);
      p.vel.lerpVectors(l.vel, r.vel, t);
      p.phase = T.MathUtils.lerp(l.phase, r.phase, t);
      p.stroke = T.MathUtils.lerp(l.stroke, r.stroke, t);
      p.strokeDur = r.strokeDur;
      p.soft = r.soft;
      p.shot = r.shot;
      p.backhand = r.backhand;
      p.split = T.MathUtils.lerp(l.split, r.split, t);
      p.jump = T.MathUtils.lerp(l.jump || 0, r.jump || 0, t);
      p.lunge = T.MathUtils.lerp(l.lunge || 0, r.lunge || 0, t);
      this.nodes(p).forEach((n, j) => {
        const o = j * NODE_FLOATS;
        n.position.lerpVectors(_pa.fromArray(l.data, o), _pb.fromArray(r.data, o), t);
        n.quaternion.slerpQuaternions(_ra.fromArray(l.data, o + 3), _rb.fromArray(r.data, o + 3), t);
      });
    });
    const ball = this.g.match.ball.model;
    ball.visible = a.visible;
    ball.position.lerpVectors(a.ball, b.ball, t);
    ball.quaternion.slerpQuaternions(a.spin, b.spin, t);
  }
  flightAt(cursor) {
    let f = null;
    for (const x of this.lastFlights) if (x.t0 <= cursor + 1e-6) f = x;
    return f;
  }
  play(auto = false) {
    if (this.playing || this.last.length < 2 || !(this.g.match.ready || this.g.state === 'finished')) return;
    this.g.setMenu?.(false);
    el('hitCue').hidden = true;
    this.restore = this.take();
    this.playing = true;
    this.auto = auto;
    this.hold = 0;
    this.analysis = false;
    this.quiz = false;
    this.parallel = false;
    this.parallelWide = false;
    el('replayCoach').hidden = true;
    el('quizChoices').hidden = true;
    el('replayRetry').disabled = !this.retryPoint;
    this.paused = false;
    this.cursor = auto ? Director.highlightStart(this.lastEvents, this.last[0].t) : this.last[0].t;
    this.i = 0;
    this.snap = true;
    this.g.keys.clear();
    this.g.stick.set(0, 0);
    this.g.player.head.visible = true;
    document.body.classList.add('replaying');
    for (const id of ['broadcast', 'replayControls']) el(id).hidden = false;
    el('replayExit').textContent = auto ? '略過回放' : '返回比賽';
    el('replayPause').textContent = '暫停';
    for (const id of ['view', 'watch', 'match', 'padMain']) el(id).disabled = true;
    this.renderFrame(0);
  }
  rate() {
    const r = el('replayRate').value;
    if (r !== 'auto') return Number(r);
    const rate = this.auto ? Director.quickRate : Director.playbackRate;
    return rate(this.cursor, this.lastEvents, this.lastLanding?.t ?? null);
  }
  update(dt) {
    if (this.quiz) this.paused = true;
    // 自動回放在落地後 0.6 秒就收尾，不用等到死球停留時間結束。
    const land = this.auto && this.lastLanding ? this.lastLanding.t + 0.6 : Infinity,
      end = Math.min(this.last.at(-1).t, land);
    if (!this.paused) {
      this.cursor = Math.min(end, this.cursor + dt * this.rate());
      if (this.cursor >= end) {
        if (this.auto) {
          this.hold += dt;
          if (this.hold > 0.7) {
            this.stop();
            return;
          }
        } else {
          this.paused = true;
          el('replayPause').textContent = '播放';
        }
      }
    }
    this.renderFrame(dt);
  }
  /**
   * 從候選機位挑一個不會被球員擋住、也不會貼著球員的；一樣好就用排在前面的。
   * 每個擊球／落點只決定一次，鏡頭才不會中途跳邊。hitter：目標旁的人是擊球者，本來就該入鏡，不算擋住。
   */
  clearSpot(item, target, from, to, spots, hitter) {
    if (item?.camSpot != null) return spots[item.camSpot];
    const frames = this.last.filter((f, i) => i % 6 === 0 && f.t >= from && f.t <= to),
      crowding = eye => {
        const dx = target.x - eye.x,
          dz = target.z - eye.z,
          len2 = dx * dx + dz * dz || 1;
        let bad = 0;
        for (const f of frames)
          for (const { pos } of f.players) {
            if (hitter && Math.hypot(pos.x - target.x, pos.z - target.z) < 0.9) continue;
            const u = clamp(((pos.x - eye.x) * dx + (pos.z - eye.z) * dz) / len2, 0, 1),
              gap = Math.hypot(pos.x - eye.x - dx * u, pos.z - eye.z - dz * u),
              over = eye.y + (target.y - eye.y) * u > 1.9; // 視線從頭上方通過
            // 站在目標後面（u = 1）的人不會擋住。
            if ((u < 1 && gap < 0.4 && !over) || Math.hypot(pos.x - eye.x, pos.z - eye.z) < 1.3) bad++;
          }
        return bad;
      };
    let best = 0,
      least = crowding(spots[0]);
    // 看台裡、裁判椅旁、或和目標隔著球網的備選機位不考慮。
    for (let k = 1; k < spots.length && least > 0; k++) {
      const { x, z } = spots[k];
      if (Math.abs(x) > 5.6 || (Math.abs(x) > 3.4 && Math.abs(z) < 1) || z * target.z < 0) continue;
      const bad = crowding(spots[k]);
      if (bad < least) [best, least] = [k, bad];
    }
    if (item) item.camSpot = best;
    return spots[best];
  }
  // 鏡頭：依導播選擇的機位求目標，再以指數平滑追蹤（時間常數約 0.17 s），換機位時平順轉場而非硬切。
  shot(name, ball, event, landing, aspect) {
    const extra = Math.max(0, 1 - aspect);
    switch (name) {
      // 擊球特寫：從擊球者斜後上方往網子方向略為俯拍，背景是球場而不是觀眾席；看的是擊球點，不追著已飛走的球。
      case 'close': {
        const p = event?.pos || ball,
          s = event?.side ?? (Math.sign(p.z) || 1),
          look = v(p.x * 0.85, Math.min(p.y, 1.7) * 0.6 + 0.35, p.z - s * 0.9),
          inner = p.x > 0 ? -1 : 1,
          place = side => v(p.x + side * 2.3, 2.6 + extra, clamp(p.z + s * (3.6 + extra * 2), -8.6, 8.6));
        return {
          pos: event
            ? this.clearSpot(event, p, event.t - 0.45, event.t + 0.35, [place(inner), place(-inner)], true)
            : place(inner),
          look,
          fov: 48,
        };
      }
      case 'landing': {
        const p = landing?.pos || ball,
          inner = p.x > 0 ? -1 : 1,
          outer = p.z > 0 ? 1 : -1,
          // 鏡頭留在場邊的廣告板和線審以內
          place = (side, end) => v(clamp(p.x + side * 1.7, -4.7, 4.7), p.y + 0.62, clamp(p.z + end * 1.5, -8.7, 8.7)),
          // 先從底線外往場內拍；被擋住時換另一側，再不行就從場內往外拍。
          spots = [place(inner, outer), place(-inner, outer), place(inner, -outer), place(-inner, -outer)];
        return {
          pos: landing ? this.clearSpot(landing, p, landing.t - 0.3, Infinity, spots, false) : spots[0],
          look: p.clone().setY(0.08),
          fov: 36,
        };
      }
      case 'top': {
        if (!(this.analysis || this.quiz || this.parallel))
          return { pos: v(0.01, 19 + extra * 5, 1), look: v(), fov: 42 };
        // 正上方俯視我方半場（z −1.6～7.0：含網子與對方前場、x ±3.3）。依控制列以上可用的畫面比例 f 算高度，再把半場推到畫面上方。
        const fov = 42,
          tan = Math.tan(T.MathUtils.degToRad(fov / 2)),
          f = this.freeFrac || 1,
          zMin = this.parallelWide ? -7 : -1.6,
          zMax = 7,
          half = 3.3;
        const h = Math.max((zMax - zMin) / (2 * f * tan), half / (tan * aspect)) * 1.04,
          zc = zMin + h * tan * 1.02;
        return { pos: v(0, h, zc + 0.01), look: v(0, 0, zc), fov };
      }
      case 'end':
        return { pos: v(0, 5.5, 13 + extra * 6), look: v(0, 1, 0), fov: 42 };
      case 'side':
        return { pos: v(12 + extra * 6, 6.8, ball.z * 0.3), look: v(0, 1, ball.z * 0.4), fov: 42 };
      default:
        return {
          pos: v(ball.x * 0.15, 6.6 + extra * 3, 12.6 + extra * 5),
          look: v(ball.x * 0.2, 1, ball.z * 0.25),
          fov: 42,
        };
    }
  }
  drawTrail(f) {
    if (!f) {
      this.trail.visible = false;
      return;
    }
    const tau = (this.cursor - f.t0) * f.speedScale,
      n = 48;
    for (let j = 0; j < n; j++) {
      this.g.match.ball.positionAt(f.rec, Math.max(0, Math.min(tau, f.rec.duration) - j * 0.011), _pa);
      this.trailAttr.setXYZ(j, _pa.x, _pa.y, _pa.z);
    }
    this.trailAttr.needsUpdate = true;
    this.trail.visible = tau > 0.02;
  }
  renderFrame(dt) {
    const frames = this.last;
    if (!frames.length) return;
    while (this.i > 0 && frames[this.i].t > this.cursor) this.i--;
    while (this.i + 1 < frames.length - 1 && frames[this.i + 1].t <= this.cursor) this.i++;
    const a = frames[this.i],
      b = frames[Math.min(this.i + 1, frames.length - 1)];
    this.show(a, b, T.MathUtils.clamp((this.cursor - a.t) / Math.max(0.00001, b.t - a.t), 0, 1));
    const ballObj = this.g.match.ball,
      f = a.visible ? this.flightAt(this.cursor) : null;
    if (f) ballObj.poseAt(f.rec, (this.cursor - f.t0) * f.speedScale);
    this.drawTrail(f);
    const L = this.lastLanding;
    this.landMark.visible = !!L && !L.call.net && this.cursor >= L.t - 0.02;
    if (this.landMark.visible) {
      this.landMark.position.set(L.pos.x, 0.03, L.pos.z);
      this.landMark.material.color.setHex(L.call.in ? LANDING_COLOR.in : LANDING_COLOR.out);
    }
    const event = this.lastEvents.reduce(
        (best, e) => (!best || Math.abs(e.t - this.cursor) < Math.abs(best.t - this.cursor) ? e : best),
        null,
      ),
      near = event && Math.abs(event.t - this.cursor) < 0.48;
    const requested = el('replayAngle').value,
      name = requested === 'auto' ? Director.directorShot(this.cursor, this.lastEvents, L?.t ?? null) : requested;
    if (this.analysis || this.quiz || this.parallel) {
      const host = el('viewport').getBoundingClientRect(),
        panel = el('replayControls').getBoundingClientRect();
      this.freeFrac = clamp((panel.top - host.top - 8) / host.height, 0.3, 1);
    }
    // 高度輔助線在近距離鏡頭裡像一根柱子，會擋住球和落點：移到沒有鏡頭看得到的圖層。
    ballObj.stem.layers.set(name === 'close' || name === 'landing' ? 1 : 0);
    const c = this.camera;
    c.aspect = this.g.cam.camera.aspect;
    const want = this.shot(name, ballObj.model.position, event, L, c.aspect);
    const k = this.snap ? 1 : 1 - Math.exp(-dt * 6);
    this.snap = false;
    this.camPos.lerp(want.pos, k);
    this.camLook.lerp(want.look, k);
    this.camFov += (want.fov - this.camFov) * k;
    c.position.copy(this.camPos);
    c.fov = this.camFov;
    c.lookAt(this.camLook);
    c.updateProjectionMatrix();
    const label = {
      close: '擊球特寫',
      top: '高空',
      side: '側線',
      end: '底線',
      landing: '落點鷹眼',
      broadcast: '主轉播',
    }[name];
    const call =
      L && this.cursor >= L.t - 0.02
        ? L.call.net
          ? ' ｜ 掛網'
          : ' ｜ <span class="' +
            (L.call.in ? 'call-in' : 'call-out') +
            '">' +
            (L.call.in ? 'IN 界內' : 'OUT 出界') +
            ' ' +
            (L.call.margin >= 0 ? '+' : '') +
            Math.round(L.call.margin * 100) +
            ' cm</span>'
        : '';
    el('broadcastInfo').innerHTML =
      '藍 ' +
      this.result +
      ' 紅 ｜ ' +
      label +
      (near ? ' ｜ ' + (event.label || shotNames[event.kind]) + ' ' + Math.round(event.speed) + ' km/h' : '') +
      ' ｜ ' +
      this.rate().toFixed(2) +
      '×' +
      call;
    el('replaySeek').value = (1000 * (this.cursor - frames[0].t)) / Math.max(0.001, frames.at(-1).t - frames[0].t);
    this.g.drawReplayAnalysis(a);
  }
  stop() {
    if (!this.playing) return;
    // 第一次自動回放結束後才說明，不擋住回放畫面。
    if (this.auto && !storage.read('replayNote11', false)) {
      storage.write('replayNote11', true);
      toast('剛才是精彩球自動回放。不想看可以關掉：選單 → 復盤／紀錄 → 得分後自動回放。', 5000);
    }
    this.show(this.restore, this.restore, 0);
    this.trail.visible = this.landMark.visible = false;
    this.g.match.ball.stem.layers.set(0);
    this.g.player.head.visible = true;
    this.playing = false;
    this.auto = false;
    this.analysis = false;
    this.quiz = false;
    this.parallel = false;
    this.parallelWide = false;
    this.g.clearAnalysis?.();
    document.body.classList.remove('replaying');
    for (const id of ['broadcast', 'replayControls', 'exitReplay']) el(id).hidden = true;
    el('guide').textContent = '';
    for (const id of ['view', 'watch', 'match', 'padMain']) el(id).disabled = false;
  }
}

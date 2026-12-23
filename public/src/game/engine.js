// 遊戲主體：狀態、主迴圈、畫面更新、介面與輸入綁定。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import { OrbitControls } from 'orbit';
import * as Rules from '../rules.js';
import { CameraController } from './camera.js';
import { base, clamp, el, mesh, points, ring, setupPrefs, storage, v } from './core.js';
import { Court } from './court.js';
import { TacticsLesson, single } from './lessons.js';
import { BadmintonMatch } from './match.js';
import { Onboarding } from './onboarding.js';
import { Player, batchPlayer, setupAvatar } from './player.js';
import {
  aiLevel,
  autoReturn,
  coach,
  gameSpeed,
  setupTraining,
  shotLabel,
  shotNames,
  toast,
  trainingPrefs,
} from './prefs.js';
import { QuickStart } from './quickstart.js';
import { TourCard } from './tourcard.js';
import { setupFullscreen } from './fullscreen.js';
import { PointReplay } from './replay.js';
import { _look } from './shuttle.js';
import { footsteps, play, setupSound } from './sound.js';
import { ParallelReview } from './parallel.js';
import { ABILITIES, measure, record, sparkline, summary, weakest } from './growth.js';

export const transitions = {
  free: ['out', 'rally', 'lesson'],
  lesson: ['free', 'graduated'],
  graduated: ['free'],
  rally: ['free', 'finished'],
  finished: ['free'],
  out: ['back', 'free'],
  back: ['out', 'done', 'free'],
  done: ['free', 'out'],
};
// 第一次比賽的操作引導：移動 → 發球 → 看到提示圈按揮拍 → 飛撲。做到就自動進下一步，可略過，選單可重看。
export class SimulatorEngine {
  constructor() {
    const host = el('viewport');
    this.renderer = new T.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    host.prepend(this.renderer.domElement);
    this.scene = new T.Scene();
    this.scene.background = new T.Color(0x05090d);
    this.scene.add(new T.HemisphereLight(0xffffff, 0xc5d8c6, 1.8));
    const sun = new T.DirectionalLight(0xfff7dc, 2);
    sun.position.set(-4, 10, 3);
    this.scene.add(sun);
    this.keyLight = sun;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.shadowMap.type = T.PCFShadowMap;
    Object.assign(sun.shadow.camera, { left: -7.7, right: 7.7, top: 7.6, bottom: -7.6, near: 2, far: 23 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.normalBias = 0.012;
    this.court = new Court(this.scene);
    this.player = new Player(this.scene, 3.5, 0x248cf4);
    this.player.isHuman = true;
    this.opponent = new Player(this.scene, -3.5, 0xf55747);
    this.cam = new CameraController(this.renderer.domElement, this.player);
    this.state = 'free';
    this.keys = new Set();
    this.match = new BadmintonMatch(this);
    this.replay = new PointReplay(this);
    this.lesson = new TacticsLesson(this);
    this.tab = 'matchPanel';
    this.previewTeams();
    this.stick = new T.Vector2();
    this.notice = 0;
    el('match').disabled = false;
    setupPrefs();
    setupSound();
    setupAvatar(this.player);
    this.bind();
    this.setupMobile10();
    setupTraining(this);
    this.onboard = new Onboarding(this);
    this.quick = new QuickStart();
    this.tour = new TourCard(this);
    setupFullscreen();
    this.setupTacticalReplay();
    el('jumpHud').onclick = () => {
      if (this.state === 'rally' && !this.match.ready && !this.replay.playing) this.player.startJump();
    };
    new ResizeObserver(() => {
      const w = host.clientWidth,
        h = host.clientHeight;
      this.renderer.setSize(w, h, false);
      this.cam.camera.aspect = w / h;
      this.cam.camera.updateProjectionMatrix();
    }).observe(host);
    this.elapsed = 0;
    this.last = performance.now();
    this.accumulator = 0;
    this.lastRender = 0;
    this.contextLost = false;
    this.renderer.domElement.addEventListener('webglcontextlost', e => {
      e.preventDefault();
      this.contextLost = true;
      this.accumulator = 0;
      this.keys.clear();
      this.stick.set(0, 0);
      el('error').textContent = '3D 畫面暫時中斷，恢復後可繼續。';
    });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.accumulator = 0;
      el('error').textContent = '';
    });
    this.renderer.setAnimationLoop(t => this.frame(t));
    el('error').textContent = '';
    el('train').disabled = false;
  }
  /** 目前畫面用的鏡頭：回放、課程或一般比賽。 */
  viewCamera() {
    return this.replay.playing ? this.replay.camera : this.lesson.playing ? this.lesson.camera : this.cam.camera;
  }
  updateCourtVisuals(now) {
    const ball = this.match.ball,
      at = ball.model.position,
      h = Math.max(0, at.y);
    const quality = el('quality').value,
      high = quality === 'high';
    this.court.update(
      now,
      this.visualTime == null ? 0 : clamp((now - this.visualTime) / 1000, 0, 0.1),
      quality,
      this.viewCamera(),
      this.match.score,
    );
    if (this.visualQuality !== quality) {
      this.visualQuality = quality;
      this.keyLight.castShadow = high;
      this.renderer.shadowMap.enabled = high;
      this.renderer.shadowMap.needsUpdate = high;
    }
    for (const p of [this.player, this.opponent, this.match.mate, this.match.rival]) {
      batchPlayer(p);
      p.contactShadow.visible = !high;
      if (p.figure && p.root.visible) {
        const eye = this.viewCamera(),
          far = eye.getWorldPosition(_look).distanceTo(p.root.position);
        p.figure.setDetail(
          quality,
          (this.renderer.domElement.height * eye.projectionMatrix.elements[5]) / Math.max(0.5, far),
        );
      }
    }
    const replay = this.replay,
      scuff = this.court.scuff;
    const landing = replay.playing ? replay.lastLanding : replay.landing;
    scuff.visible =
      quality !== 'eco' &&
      !!landing &&
      (replay.playing ? replay.cursor >= landing.t : this.state === 'rally' && !this.match.ready);
    if (scuff.visible) scuff.position.set(landing.pos.x, 0.012, landing.pos.z);
    if (this.state === 'lesson' && !replay.playing && quality !== 'eco' && ball.model.visible) {
      const lesson = this.lesson,
        rec = lesson.responseRec;
      const finished = lesson.playing
        ? rec && rec.bounce?.length && lesson.clock >= lesson.responseT0 + rec.duration
        : ball.bounce?.length && ball.t >= 1;
      if (finished) {
        const hit = lesson.playing ? rec.points.at(-1) : ball.to;
        scuff.visible = true;
        scuff.position.set(hit.x, 0.012, hit.z);
      }
    }
    let replayHitter, age;
    if (replay.playing && quality !== 'eco') {
      const event = replay.lastEvents.find(e => replay.cursor >= e.t && replay.cursor - e.t < 0.08);
      if (event) {
        age = replay.cursor - event.t;
        let distance = Infinity;
        for (const p of this.match.teams.flat()) {
          if (p.side !== event.side) continue;
          const d = p.racket.localToWorld(_look.set(0, 0.54, 0)).distanceToSquared(event.pos);
          if (d < distance) {
            distance = d;
            replayHitter = p;
          }
        }
      }
    }
    for (const player of this.match.teams.flat()) {
      const seconds = replay.playing
        ? player === replayHitter
          ? age
          : Infinity
        : (now - (player.flashAt ?? -Infinity)) / 1000;
      player.flash.visible = quality !== 'eco' && seconds >= 0 && seconds < 0.08;
      if (player.flash.visible) {
        const t = seconds / 0.08;
        player.flash.scale.set(0.65 + t * 0.85, 0.86 + t, 1);
        player.flash.material.opacity = 0.83 * (1 - t);
      }
    }
    const dt = this.visualTime == null ? 1 / 60 : Math.min(0.1, (now - this.visualTime) / 1000);
    // Reduce only the 3D buffer on a sustained GPU stall. HUD and touch targets stay native.
    if (quality === 'eco' && this.visualTime != null) {
      this.ecoSlowFrames = now - this.visualTime > 42 ? this.ecoSlowFrames + 1 : 0;
      if (this.ecoSlowFrames >= 5 && this.ecoRatio > 0.5) {
        this.ecoRatio = Math.max(0.5, this.ecoRatio - 0.125);
        this.renderer.setPixelRatio(this.ecoRatio);
        this.ecoSlowFrames = 0;
      }
    }
    this.visualTime = now;
    if (!replay.playing) {
      for (const team of this.match.teams)
        for (const p of team) {
          if (
            p.motion &&
            !p.motion.posed &&
            p.root.visible &&
            p.vel.lengthSq() < 0.001 &&
            !p.stroke &&
            !p.jump &&
            !p.pounce &&
            !p.dive
          )
            p.motion.sample(dt);
          if (p.motion) p.motion.posed = false;
        }
    }
    if (!this.replay.playing) {
      const blend = 1 - Math.exp(-10 * Math.max(0, dt));
      for (const player of this.match.teams.flat()) {
        if (player.dive || !player.root.visible) continue;
        const direction = player.upperBody.worldToLocal(_look.copy(at)).sub(player.head.position);
        const yaw = ball.model.visible
          ? clamp(Math.atan2(-direction.x, -direction.z), (-70 * Math.PI) / 180, (70 * Math.PI) / 180)
          : 0;
        const pitch = ball.model.visible
          ? clamp(Math.atan2(direction.y, Math.hypot(direction.x, direction.z)), -Math.PI / 4, Math.PI / 4)
          : 0;
        player.head.rotation.order = 'YXZ';
        player.head.rotation.y += (yaw - player.head.rotation.y) * blend;
        player.head.rotation.x += (pitch - player.head.rotation.x) * blend;
      }
    }
    ball.shadow.visible = ball.model.visible;
    ball.shadow.position.set(at.x, 0.005, at.z);
    ball.shadow.scale.setScalar(0.045 + (0.12 * h) / (1 + h));
    ball.shadow.material.opacity = 0.36 / (1 + 0.55 * h);
    const stem = ball.stem,
      showStem = ball.model.visible && h > 0.06 && el('heightGuide').checked;
    stem.visible = showStem;
    if (showStem) {
      const low = h <= 2.44;
      stem.position.set(at.x, h / 2, at.z);
      stem.scale.set(1, h, 1);
      stem.material.color.setHex(low ? 0xc6ff3d : 0xf1f6f4);
      stem.material.opacity = low ? 0.95 : 0.55;
    }
  }
  frame(t) {
    const d = Math.max(0, (t - this.last) / 1000);
    this.last = t;
    const paused = document.hidden || this.contextLost || document.body.classList.contains('landscape-menu');
    if (paused) {
      play.bed(0);
      this.accumulator = 0;
      return;
    }
    this.accumulator +=
      Math.min(0.12, d) * (this.state === 'rally' && !this.replay.playing && !this.lesson.playing ? gameSpeed() : 1);
    const step = 1 / 120;
    let count = 0;
    while (this.accumulator + 1e-9 >= step && count++ < 15) {
      this.update(step, step, false);
      this.accumulator -= step;
    }
    const fps = el('quality').value === 'eco' ? 30 : 60;
    if (t - this.lastRender >= 1000 / fps - 1) {
      this.lastRender = t;
      this.padLabels();
      if (!this.replay.playing && !this.lesson.playing) {
        this.hitPrompt();
        this.trainingHUD();
      }
      this.updateCourtVisuals(t);
      this.crowdNoise();
      this.renderer.render(this.scene, this.viewCamera());
    }
  }
  /** 觀眾的低語：課程與步法練習時安靜，比賽中隨來回拍數越來越熱鬧。 */
  crowdNoise() {
    const rally = this.state === 'rally' && !this.replay.playing;
    if (this.tab !== 'matchPanel') play.bed(0);
    else play.bed(rally ? 0.4 + 0.6 * Math.min(1, this.match.hits / 24) : 0.3);
  }
  setupMobile10() {
    const landscape = matchMedia('(pointer:coarse) and (orientation:landscape) and (max-height:640px)'),
      aim = el('aimHud'),
      jump = el('jumpHud'),
      pad = el('padActions'),
      host = el('viewport');
    const place = () => {
      for (const b of [aim, jump]) {
        if (landscape.matches) pad.append(b);
        else host.append(b);
      }
    };
    landscape.addEventListener('change', place);
    place();
    const panel = el('matchPanel');
    const menu = key => {
      panel.dataset.menu = key;
      document
        .querySelectorAll('[data-menu]')
        .forEach(b => b.setAttribute('aria-pressed', String(b.dataset.menu === key)));
    };
    document.querySelectorAll('[data-menu]').forEach(b => (b.onclick = () => menu(b.dataset.menu)));
    menu('play');
    const play = panel.querySelector('[data-section=play]'),
      records = panel.querySelector('[data-section=records]');
    play.prepend(el('match'));
    records.prepend(el('watch'));
    el('resumeGame').onclick = () => this.setMenu(false);
    el('footworkOnly').checked = storage.read('footwork10', false) === true;
    // 第一次玩先用「輕鬆、5 分」，幾分鐘就能打完一場；已經玩過的人維持原本的設定。
    const starter = storage.read('onboarded11', false) ? {} : { pointsTarget: '5', aiLevel: 'easy' };
    for (const [id, key] of [
      ['pointsTarget', 'points11'],
      ['autoReplay', 'autoReplay11'],
      ['aiLevel', 'aiLevel11'],
      ['aiStyle', 'aiStyle12'],
      ['gameSpeed', 'gameSpeed11'],
    ]) {
      const e = el(id),
        old = storage.read(key, starter[id] || e.value);
      e.value = old;
      if (starter[id]) storage.write(key, old);
      if (!e.value) e.value = e.options[0].value;
      e.addEventListener('change', () => {
        storage.write(key, e.value);
        if (id === 'pointsTarget' && this.state !== 'rally')
          el('matchInfo').textContent = Rules.scoringText(this.match.target);
      });
    }
    this.match.stop();
    this.previewTeams();
    el('footworkOnly').onchange = () => storage.write('footwork10', el('footworkOnly').checked);
    const q = el('quality');
    q.value = storage.read('quality10', 'auto');
    if (!q.value) q.value = 'auto';
    const quality = () => {
      storage.write('quality10', q.value);
      this.ecoRatio = 0.75;
      this.ecoSlowFrames = 0;
      this.renderer.setPixelRatio(
        q.value === 'eco' ? this.ecoRatio : Math.min(devicePixelRatio, q.value === 'high' ? 2 : 1.5),
      );
      const w = host.clientWidth,
        h = host.clientHeight;
      if (w && h) this.renderer.setSize(w, h, false);
    };
    q.onchange = quality;
    quality();
  }
  previewTeams() {
    this.match.formation();
  }
  transition(next) {
    if (!transitions[this.state].includes(next)) throw Error('無效的訓練狀態轉換');
    this.state = next;
    if (next !== 'finished') el('resultCard').hidden = true;
  }
  reset() {
    this.replay.clear();
    this.match.aimPoint = null;
    this.clearAnalysis();
    if (this.aimMark) this.aimMark.visible = false;
    el('aimHud').hidden = el('jumpHud').hidden = el('tacticHud').hidden = true;
    this.stick.set(0, 0);
    this.lesson.reset();
    this.tour?.leave();
    this.match.stop();
    this.notice = 0;
    this.destination = null;
    if (this.state !== 'free') this.transition('free');
    this.keys.clear();
    this.player.reset(3.5);
    this.opponent.reset(-3.5);
    this.court.goal.visible = this.court.cover.visible = false;
    el('hitCue').hidden = true;
    this.court.route(null, null);
    this.elapsed = 0;
    this.index = 0;
    el('count').textContent = '0 / 6';
    el('time').textContent = '0.0 s';
    el('task').textContent = '依提示到達指定點，再回到中央光圈。完成六趟即可查看用時。';
    el('train').textContent = '開始挑戰';
    el('tip').textContent = '觀察對手擊球，在對手觸球前後做分腿墊步，落地後朝來球方向蹬出第一步。';
  }
  start() {
    this.reset();
    this.order = points.slice();
    for (let i = 5; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
    }
    this.transition('out');
    el('train').textContent = '結束挑戰';
    this.target();
  }
  target() {
    const p = this.order[this.index],
      out = this.state === 'out';
    this.goal = out ? p.pos : base;
    this.court.goal.visible = true;
    this.court.goal.position.set(this.goal.x, 0.03, this.goal.z);
    el('task').textContent = out
      ? '第 ' + (this.index + 1) + ' 趟 · 前往' + p.name + '光圈'
      : '回到中央光圈，準備下一次啟動。';
    el('tip').textContent = !out
      ? '回位時持續面向球網，留意對手可能的直線與對角回球。'
      : p.pos.z < 2
        ? '對手放網前球時，先蹬地啟動，最後一步以持拍腳跨向網前，保持上身平衡。'
        : p.pos.z > 5
          ? '看到對手挑高時，提早轉肩側身後移，爭取在身前上方擊球。'
          : '對手平抽或殺向邊線時，降低重心，以側向蹬步封住來球路線。';
  }
  update(dt, elapsed, visual = true) {
    if (visual) {
      this.padLabels();
      el('hitCue').hidden = true;
    }
    if (document.body.classList.contains('landscape-menu')) return;
    this.court.refs.visible =
      el('markers').getAttribute('aria-pressed') === 'true' && (this.state !== 'rally' || this.match.assist);
    if (this.replay.playing) {
      this.replay.update(dt);
      return;
    }
    if (this.lesson.playing) {
      this.lesson.animate(dt);
      return;
    }
    const forward = this.cam.groundForward();
    const analog = v(-forward.z, 0, forward.x).multiplyScalar(this.stick.x).addScaledVector(forward, -this.stick.y);
    this.player.update(dt, this.keys, analog);
    this.cam.update(dt);
    this.court.route(this.player.root.position, this.player.target);
    for (const team of this.match.teams) footsteps(team, dt, this.player);
    if (this.state === 'rally') {
      this.match.update(dt);
      if (!this.match.ready && this.state === 'rally') this.replay.sample(dt);
    }
    if (this.state === 'lesson') {
      this.lesson.practice(dt);
      const b = this.match.ball;
      if (
        !this.lesson.playing &&
        b.t >= 1 &&
        b.model.visible &&
        !['opening', 'served', 'feed', 'return', 'relay'].includes(this.lesson.phase)
      )
        b.update(dt);
    }
    this.guidance(dt);
    if (visual) {
      this.hitPrompt();
      this.trainingHUD();
    }
    if (this.state !== 'out' && this.state !== 'back') return;
    this.elapsed += elapsed;
    el('time').textContent = this.elapsed.toFixed(1) + ' s';
    if (this.player.root.position.distanceTo(this.goal) > 0.32) return;
    this.arrived(this.state === 'out' ? this.order[this.index].name : '中央');
    if (this.state === 'out') {
      this.transition('back');
      this.target();
      return;
    }
    el('count').textContent = ++this.index + ' / 6';
    if (this.index === 6) {
      this.transition('done');
      this.court.goal.visible = false;
      el('task').textContent = '六趟完成！本次用時 ' + this.elapsed.toFixed(1) + ' 秒。';
      el('train').textContent = '再挑戰一次';
    } else {
      this.transition('out');
      this.target();
    }
  }
  trainingHUD() {
    const m = this.match,
      live = this.state === 'rally' && !m.ready && !this.replay.playing,
      a = trainingPrefs(),
      hud = el('tacticHud');
    el('aimHud').hidden = !live;
    el('jumpHud').hidden = !live;
    el('jumpHud').disabled = !!this.player.jump;
    el('aimHud').textContent = m.aimPoint
      ? '落點：自選'
      : '落點：' + { auto: '自動', left: '左側', center: '中路', right: '右側' }[el('aimChoice').value];
    hud.hidden = !live || !m.assist || !a.position || !m.routeGoal;
    if (!hud.hidden)
      hud.textContent =
        m.label +
        ' ｜ ' +
        (m.receiving === 0
          ? m.receiver === this.player
            ? '先到球後，身前擊球'
            : '別追同一球，守住空檔'
          : ['clear', 'highServe'].includes(m.lastKind)
            ? '挑高後展開防守'
            : '下壓後前後分工');
    this.aimMark.visible = live && m.assist && a.aim > 0 && !!m.aimPoint;
    if (this.aimMark.visible) this.aimMark.position.set(m.aimPoint.x, 0.04, m.aimPoint.z);
  }
  setupTacticalReplay() {
    this.aimMark = ring(this.court.group, 0.28, 0xffd073, 0.06);
    this.aimMark.visible = false;
    this.analysisGroup = new T.Group();
    this.scene.add(this.analysisGroup);
    this.analysisGroup.visible = false;
    const line = color => {
      const l = new T.Line(new T.BufferGeometry(), new T.LineBasicMaterial({ color }));
      this.analysisGroup.add(l);
      return l;
    };
    this.actualLine = line(0xffa164);
    this.suggestedLine = line(0x90e7ff);
    this.analysisGoal = ring(this.analysisGroup, 0.45, 0x90e7ff, 0.055);
    this.coverCells = [];
    for (let z = 0.5; z < 6.7; z += 0.9)
      for (let x = -2.65; x < 3; x += 0.9) {
        const cell = mesh(
          this.analysisGroup,
          new T.PlaneGeometry(0.84, 0.84),
          new T.MeshBasicMaterial({ color: 0xff6161, transparent: true, opacity: 0.18, depthWrite: false }),
          x,
          0.019,
          z,
        );
        cell.rotation.x = -Math.PI / 2;
        this.coverCells.push(cell);
      }
    const r = this.replay;
    const pause = () => {
      r.paused = true;
      el('replayPause').textContent = '播放';
      el('replayAngle').value = 'top';
    };
    el('replayTactic').onclick = () => {
      if (!r.playing) return;
      pause();
      r.analysis = true;
      r.quiz = false;
      el('quizChoices').hidden = true;
      const f = r.last.find(x => x.goal);
      r.cursor = clamp(r.critical?.t ?? f?.t ?? r.cursor, r.last[0].t, r.last.at(-1).t);
      el('replayCoach').hidden = false;
      el('replayCoach').innerHTML =
        '<span></span><div class="legend-row"><span><i style="background:#ffa164"></i>你的實際路線</span><span><i style="background:#90e7ff"></i>建議位置</span><span><i style="background:#ff6161"></i>估計空檔</span><span><i style="background:#ffd073"></i>重疊</span></div>';
      el('replayCoach').firstChild.textContent = r.tacticalResult?.reason || '比較橘色實際路線與藍色建議區域。';
      r.renderFrame(0);
    };
    el('replayQuiz').onclick = () => {
      if (!r.playing) return;
      const f = r.last.find(x => x.goal && x.t >= r.last[0].t + 0.2) || r.last.find(x => x.goal);
      if (!f) {
        el('replayCoach').hidden = false;
        el('replayCoach').textContent = '此回合沒有可測驗的跑位資料。';
        return;
      }
      pause();
      r.analysis = false;
      r.quiz = true;
      r.cursor = f.t;
      this.clearAnalysis();
      el('replayCoach').hidden = false;
      el('replayCoach').textContent = '現在應優先移向哪個區域？（不顯示答案）';
      const answer =
        (f.goal.z < 2.65 ? '前場' : f.goal.z > 4.35 ? '後場' : '中場') +
        (f.goal.x < -0.65 ? '左側' : f.goal.x > 0.65 ? '右側' : '中央');
      const options = [
        answer,
        ...['前場左側', '前場中央', '前場右側', '中場左側', '中場中央', '中場右側', '後場左側', '後場中央', '後場右側']
          .filter(x => x !== answer)
          .sort(() => Math.random() - 0.5)
          .slice(0, 3),
      ].sort();
      const q = el('quizChoices');
      q.hidden = false;
      q.replaceChildren(
        ...options.map(x => {
          const b = document.createElement('button');
          b.textContent = x;
          b.onclick = () => {
            r.quiz = false;
            r.analysis = true;
            q.hidden = true;
            el('replayCoach').textContent =
              (x === answer ? '答對！' : '建議：' + answer) +
              ' ｜ ' +
              (f.receive ? '預先取得身前截擊位置。' : '依搭檔責任與攻守狀態補位。');
            r.renderFrame(0);
          };
          return b;
        }),
      );
      r.renderFrame(0);
    };
    el('replayRetry').onclick = () => {
      const cp = r.retryPoint;
      if (cp) this.match.retry(cp);
    };
    // 平行時空復盤：暫停在決定這分的那一拍，改用俯視鏡頭比較不同站位與出球
    this.parallelView = new ParallelReview(this);
    el('replayParallel').onclick = () => {
      if (!r.playing) return;
      pause();
      r.analysis = false;
      r.quiz = false;
      el('quizChoices').hidden = true;
      this.parallelView.open();
    };
  }
  clearAnalysis() {
    if (this.analysisGroup) this.analysisGroup.visible = false;
    this.parallelView?.hide();
  }
  drawReplayAnalysis(frame) {
    const r = this.replay;
    this.parallelView?.frame();
    if (!this.analysisGroup) return;
    this.analysisGroup.visible = !!r.analysis && !r.quiz;
    if (!this.analysisGroup.visible) return;
    const recent = r.last.filter(f => f.t <= r.cursor && f.t >= r.cursor - 2.2);
    const actual = recent.map(f => f.players[0].pos.clone().setY(0.055));
    const suggested = recent.filter(f => f.goal).map(f => f.goal.clone().setY(0.065));
    const set = (line, pts) => {
      let attr = line.geometry.getAttribute('position');
      if (!attr || attr.count < pts.length) {
        line.geometry.dispose();
        line.geometry = new T.BufferGeometry();
        attr = new T.BufferAttribute(new Float32Array(Math.max(256, pts.length) * 3), 3);
        line.geometry.setAttribute('position', attr);
      }
      pts.forEach((p, i) => attr.setXYZ(i, p.x, p.y, p.z));
      attr.needsUpdate = true;
      line.geometry.setDrawRange(0, pts.length);
      line.frustumCulled = false;
      line.visible = pts.length > 1;
    };
    set(this.actualLine, actual);
    set(this.suggestedLine, suggested);
    this.analysisGoal.visible = !!frame.goal;
    if (frame.goal) this.analysisGoal.position.copy(frame.goal).setY(0.045);
    const own = frame.players.slice(0, this.match.single ? 1 : 2);
    for (const c of this.coverCells) {
      const count = own.filter(p => p.pos.distanceTo(c.position) < 2.0).length;
      c.visible = count !== 1;
      c.material.color.setHex(count === 0 ? 0xff6161 : 0xffcf70);
    }
  }
  hitPrompt() {
    const m = this.match,
      b = m.ball,
      p = this.player,
      live =
        (this.state === 'rally' &&
          !m.ready &&
          m.assist &&
          trainingPrefs().timing &&
          m.receiving === 0 &&
          m.receiver === p) ||
        (this.state === 'lesson' && this.lesson.phase === 'feed' && m.assist && trainingPrefs().timing);
    const cue = el('hitCue');
    cue.hidden = true;
    if (!live || !b.model.visible || !m.canPlay('clear')) return;
    this.cam.camera.updateMatrixWorld();
    const q = b.model.position.clone().project(this.cam.camera);
    if (q.z < -1 || q.z > 1 || Math.abs(q.x) > 1 || Math.abs(q.y) > 1) return;
    cue.hidden = false;
    cue.style.left = (q.x * 0.5 + 0.5) * 100 + '%';
    cue.style.top = (-q.y * 0.5 + 0.5) * 100 + '%';
    cue.firstElementChild.textContent =
      this.state === 'lesson'
        ? '出拍 · ' + this.lesson.requiredName
        : m.canPlay('smash')
          ? '可殺球'
          : m.canPlay('kill')
            ? '按殺球撲球'
            : '現在出拍';
  }
  // 比賽結算卡：勝負、比分、擊球與出拍時機統計、最長回合、戰術平均，以及一句依數據給的建議。
  showResult(winner) {
    const m = this.match,
      s = m.stats || { tactics: [], longest: 0, hits: 0 },
      t = coach.tally,
      card = el('resultCard');
    const win = winner === 0,
      swings = t.ok + t.early + t.late + t.miss;
    card.dataset.win = win ? 'yes' : 'no';
    el('rcTitle').textContent = win ? '藍隊獲勝！' : '紅隊獲勝';
    el('rcScore').textContent = m.score.join(' : ');
    const avg = s.tactics.length ? Math.round(s.tactics.reduce((a, b) => a + b, 0) / s.tactics.length) : null;
    const rows = [
      ['你的擊球', s.hits + ' 次' + (swings ? '（準時 ' + Math.round((100 * t.ok) / swings) + '%）' : '')],
      ['出拍', '準 ' + t.ok + '・早 ' + t.early + '・晚 ' + t.late + '・揮空 ' + t.miss],
      ['最長回合', s.longest + ' 拍'],
      ...(avg != null ? [['戰術平均', avg + ' 分']] : []),
      ...(gameSpeed() < 1 ? [['比賽速度', gameSpeed() + '×']] : []),
      ...(m.style ? [['對手打法', m.style.name]] : []),
    ];
    el('rcStats').innerHTML = rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('');
    {
      const key = s.key,
        k = el('rcKey');
      k.hidden = !key;
      if (key) k.textContent = '關鍵失分（' + key.at + '）：' + key.text;
    }
    el('rcTip').textContent =
      t.reach >= Math.max(2, t.early, t.late)
        ? '常常搆不到：對手一出拍就往落點移動，跟著地上的預測落點跑。'
        : t.none >= Math.max(2, t.early)
          ? '有幾球已經到身旁卻沒按：看到球旁的提示圈就按揮拍。'
          : t.early > t.late && t.early >= 2
            ? '常常太早按：等球進入身旁、提示圈出現再出拍。'
            : t.late >= 2
              ? '常常偏晚：球開始下降就準備好，擊球點會比較高。'
              : win
                ? el('aiLevel').value === 'hard'
                  ? '打得好！連「困難」都贏了，換個對手打法再挑戰。'
                  : '打得好！下一場可以把對手強度調到「' + (el('aiLevel').value === 'easy' ? '標準' : '困難') + '」。'
                : el('aiLevel').value === 'easy'
                  ? '可以把比賽速度調慢，或到「戰術教室」練習接球。'
                  : '下一場可以把對手強度調低一級，或把比賽速度調慢。';
    // 能力：本場數值與「這場之前的近況」比較，再存進紀錄
    const a = measure(s, t),
      before = summary(),
      items = ABILITIES.map(A => ({ ...A, value: a[A.key], prior: before.find(b => b.key === A.key)?.now }));
    record({
      t: Date.now(),
      format: m.single ? 'single' : 'double',
      win,
      score: m.score.slice(),
      speed: gameSpeed(),
      a,
    });
    // 最低分也有 85 以上就不硬找弱點
    const low = weakest(items, 'value'),
      weak = low && low.value < 85 ? low : null;
    el('rcAbilities').innerHTML = items
      .filter(x => x.value != null)
      .map(x => {
        const d = x.prior != null ? x.value - x.prior : null;
        return (
          '<div class="rc-ab' +
          (x === weak ? ' weak' : '') +
          '"><span>' +
          x.name +
          '</span><b>' +
          x.value +
          '</b>' +
          (d ? '<em class="' + (d > 0 ? 'up' : 'down') + '">' + (d > 0 ? '↑' : '↓') + Math.abs(d) + '</em>' : '') +
          (x.key === 'reaction' && a.reactionSec != null ? '<em>' + a.reactionSec.toFixed(2) + ' 秒</em>' : '') +
          '</div>'
        );
      })
      .join('');
    const pb = el('rcPractice');
    pb.hidden = !weak;
    if (weak) {
      pb.textContent = '練弱點：' + weak.practice.label;
      pb.onclick = () => this.practice(weak);
    }
    if (low && !weak) el('rcTip').textContent = '各項能力都在 85 分以上，可以試試提高對手強度或加快比賽速度。';
    if (m.style && m.style.key !== 'balanced')
      el('rcTip').textContent += ' 對付' + m.style.name + '：' + m.style.counter;
    this.renderGrowth();
    el('rcAgain').onclick = () => el('match').click();
    this.tour.finish(card);
    card.hidden = false;
  }
  // 依能力開啟對應練習：步法類到六點步法，其他開對應主題的戰術課程。
  practice(A) {
    el('resultCard').hidden = true;
    if (A.practice.drill) {
      document.querySelector('[data-tab=drillPanel]').click();
      el('train').click();
      toast(A.name + '：六點步法看到目標就啟動，練起步與到位速度。', 3500);
      return;
    }
    this.match.training.recommend(A.practice.lesson);
    if (A.practice.speed && gameSpeed() === 1) toast('練出拍時機時，可以先把比賽速度調到 0.75×。', 3500);
  }
  // 選單「復盤／紀錄」的能力成長：近況、變化、最近 10 場走勢，以及最需要加強的項目。
  renderGrowth() {
    const list = summary(),
      has = list.filter(x => x.now != null);
    el('growthHowList').innerHTML = ABILITIES.map(A => '<dt>' + A.name + '</dt><dd>' + A.how + '</dd>').join('');
    if (!has.length) {
      el('growthReport').textContent = '打完一場比賽後開始記錄。';
      el('growthPractice').hidden = true;
      return;
    }
    el('growthReport').innerHTML =
      has
        .map(
          x =>
            '<div class="g-row"><span>' +
            x.name +
            '</span><span class="g-bar"><i style="width:' +
            x.now +
            '%"></i></span><b>' +
            x.now +
            '</b>' +
            '<span class="g-chg ' +
            (x.change > 0 ? 'up' : x.change < 0 ? 'down' : '') +
            '">' +
            (x.change ? (x.change > 0 ? '↑' : '↓') + Math.abs(x.change) : '—') +
            '</span>' +
            sparkline(x.trend) +
            '</div>',
        )
        .join('') +
      '<p class="g-note">共 ' +
      Math.max(...has.map(x => x.n)) +
      ' 場紀錄。' +
      (has.some(x => x.change != null) ? '' : '打滿 6 場後會顯示與前幾場的比較。') +
      '</p>';
    const low = weakest(list, 'now'),
      weak = low && low.now < 85 ? low : null,
      b = el('growthPractice');
    b.hidden = !weak;
    if (weak) {
      b.textContent = '最需要加強：' + weak.name + ' → 開始練習（' + weak.practice.label + '）';
      b.onclick = () => {
        this.setMenu?.(false);
        this.practice(weak);
      };
    }
  }
  arrived(name) {
    this.notice = 1.15;
    this.arrival = '✓ ' + name + '已到位';
  }
  guidance(dt) {
    const hud = el('guide'),
      p = this.player.root.position;
    if (this.state === 'lesson') {
      if (this.lesson.phase === 'ready') hud.textContent = '按開始實戰演練，準備接下一球';
      return;
    }
    let pos = null,
      label = '';
    if (this.state === 'out' || this.state === 'back') {
      pos = this.goal;
      label = this.state === 'back' ? '回中央' : this.order[this.index].name;
    } else if (this.state === 'rally') {
      pos = this.match.assist && trainingPrefs().position ? this.match.routeGoal : null;
      label = this.match.label;
      if (
        this.match.assist &&
        trainingPrefs().timing &&
        !this.match.ready &&
        this.match.receiver === this.player &&
        this.match.receiving === 0 &&
        this.match.ball.reachable(this.player)
      ) {
        hud.textContent = this.match.canPlay('kill')
          ? '網前高球 · 按殺球撲球'
          : this.match.canPlay('smash')
            ? '頭頂高球 · 可殺球'
            : '可揮拍 · 挑高、吊球或放網';
        return;
      }
    } else if (this.state === 'free') {
      if (this.destination) {
        pos = this.destination;
        label = '指定位置';
        if (!this.player.target) {
          if (p.distanceTo(pos) < 0.32) this.arrived(label);
          this.destination = null;
        }
      } else if (this.cam.first) {
        const near = [{ pos: base, name: '中央' }, ...points].reduce((a, b) =>
          p.distanceTo(a.pos) < p.distanceTo(b.pos) ? a : b,
        );
        pos = near.pos;
        label = near.name;
      }
    }
    this.notice = Math.max(0, this.notice - dt);
    if (this.notice) {
      hud.textContent = this.arrival;
      return;
    }
    if (!pos) {
      hud.textContent = '';
      return;
    }
    const dist = p.distanceTo(pos);
    if (dist <= 0.32) {
      hud.textContent = '✓ ' + label + '已到位';
      return;
    }
    // 使用攝影機的水平朝向換算方位，轉頭後箭頭仍指向目標。
    const forward = this.cam.groundForward();
    const d = pos.clone().sub(p),
      angle = Math.atan2(d.z * forward.x - d.x * forward.z, d.dot(forward));
    const arrow = ['↑', '↗', '→', '↘', '↓', '↙', '←', '↖'][(Math.round(angle / (Math.PI / 4)) + 8) % 8];
    hud.textContent = arrow + ' ' + label + ' · ' + dist.toFixed(1) + ' m';
  }
  padLabels() {
    const btn = this.state === 'rally' && !this.match.ready ? 'end' : 'start';
    if (document.body.dataset.matchBtn !== btn) document.body.dataset.matchBtn = btn;
    {
      const sp = gameSpeed(),
        lab = '速度 ' + sp + '×',
        b = el('padSpeed');
      if (b.textContent !== lab) b.textContent = lab;
      // 開賽前這一格讓給「全螢幕」，比賽中才顯示速度。
      const idle = this.state === 'free' && document.body.classList.contains('can-full');
      b.hidden = this.tab !== 'matchPanel' || this.replay.playing || idle;
      el('padFull').hidden = !idle;
      b.classList.toggle('slow', sp < 1);
    }
    el('watchHint').hidden = !el('watch').disabled;
    {
      const open = !el('resultCard').hidden,
        v = open ? 'hidden' : '';
      if (el('padStatus').style.visibility !== v) el('padStatus').style.visibility = v;
      document.body.classList.toggle('result-open', open);
    }
    this.onboard?.tick();
    const brief = el('mobileBrief'),
      inLesson = this.state === 'lesson';
    // 橫屏時把課程題目、情境與本課要求放在左上角，可收合；直屏仍用球場上方的說明列。
    const card = el('lessonCard');
    card.hidden = !inLesson || this.replay.playing;
    if (inLesson) {
      const L = this.lesson,
        title = L.index + 1 + ' / ' + L.items.length + '　' + L.item.title,
        goal =
          '目標：移到黃圈' +
          (L.required
            ? '，用「' + L.requiredName + '」' + (L.required === 'kill' ? '（網前按殺球鍵）' : '') + '回球'
            : '') +
          (L.item.serve ? '；先' + shotNames[L.item.serve] : '');
      if (el('lessonCardTitle').textContent !== title) {
        el('lessonCardTitle').textContent = title;
        el('lessonCardText').textContent = L.item.story;
        el('lessonCardGoal').textContent = goal;
        {
          const c = !!storage.read('lessonCardCollapsed', false);
          card.classList.toggle('collapsed', c);
          el('lessonCardHint').textContent = c ? '展開' : '收合';
          el('lessonCardToggle').setAttribute('aria-expanded', !c);
        }
      }
    }
    brief.hidden = !inLesson;
    if (inLesson) {
      const text = el('feedback').textContent || el('scenarioText').textContent;
      if (brief.textContent !== text) brief.textContent = text;
    }
    const drill = inLesson && !this.lesson.playing && this.lesson.phase === 'feed';
    const pickServe =
      (inLesson && !this.lesson.playing && this.lesson.phase === 'serve') ||
      (this.state === 'rally' &&
        this.match.ready &&
        this.match.server === 0 &&
        (this.match.single || this.match.serverPlayer === this.player));
    const live = this.state === 'rally' && !this.match.ready;
    const auto = autoReturn() && (live || drill) && !pickServe;
    const controls = pickServe ? 'serve' : auto ? 'footwork' : live || drill ? 'rally' : 'action';
    if (el('padActions').dataset.controls !== controls) el('padActions').dataset.controls = controls;
    const footwork = ['out', 'back', 'done'].includes(this.state)
      ? this.state === 'done'
        ? el('task').textContent
        : '第 ' + Math.min(6, this.index + 1) + ' / 6 趟 · ' + el('time').textContent
      : '';
    const status =
      footwork ||
      (this.state === 'finished' || (this.state === 'rally' && this.match.ready)
        ? el('matchInfo').textContent +
          (this.replay.tacticalResult?.score != null ? ' ｜ 戰術 ' + this.replay.tacticalResult.score + '/100' : '')
        : inLesson && !this.lesson.playing && !drill
          ? el('feedback').textContent
          : '');
    // 底部提示已顯示同一段文字時，上方狀態列不再重複。
    const shown = status && status === el('guide').textContent ? '' : status;
    if (el('padStatus').textContent !== shown) el('padStatus').textContent = shown;
    el('padView').disabled = el('view').disabled;
    el('padReplay').hidden =
      this.replay.playing || el('watch').disabled || (this.state !== 'finished' && !this.match.ready);
    const action =
      this.tab === 'lessonPanel'
        ? el('lesson')
        : this.tab === 'drillPanel'
          ? el('train')
          : live
            ? el('clear')
            : el('match');
    const lobby =
      controls === 'action' &&
      this.tab === 'matchPanel' &&
      (this.state === 'free' || this.state === 'finished') &&
      !this.replay.playing;
    this.quick.show(lobby);
    el('padTour').hidden = !lobby;
    const label = pickServe ? '高遠發球' : live || drill ? '揮拍' : action.textContent;
    if (el('padMain').textContent !== label) el('padMain').textContent = label;
    el('padMain').disabled = this.replay.playing || action.disabled;
    el('padDrop').hidden = !live;
    el('padDrop').disabled = el('drop').disabled;
    for (const [pad, id] of [
      ['padMain', 'clear'],
      ['padDrop', 'drop'],
      ['padKill', 'kill'],
      ['padSmash', 'smash'],
    ]) {
      if (pad !== 'padMain') {
        el(pad).hidden = !live;
        el(pad).disabled = el(id).disabled;
      }
      el(pad).dataset.ready = live ? el(id).dataset.ready : 'no';
    }
    el('padDrop').textContent = pickServe ? '低短發球' : shotLabel('drop', this.player.root.position.z);
    if (drill || pickServe) {
      el('padMain').disabled = this.replay.playing;
      for (const [i, pad] of ['padMain', 'padDrop', 'padKill', 'padSmash'].entries()) {
        el(pad).hidden = pickServe && i > 1;
        el(pad).disabled = this.replay.playing;
        el(pad).dataset.ready =
          drill &&
          this.match.assist &&
          trainingPrefs().timing &&
          i !== 2 &&
          (this.match.canPlay(['clear', 'drop', 'kill', 'smash'][i]) || (i === 3 && this.match.canPlay('kill')))
            ? 'yes'
            : 'no';
      }
    }
    if (auto) {
      el('padMain').textContent = '純跑位 · 自動回球';
      el('padMain').disabled = true;
      for (const id of ['padDrop', 'padKill', 'padSmash']) el(id).hidden = true;
    }
    const board = el('liveScore'),
      serve = this.state === 'rally' ? String(this.match.server) : '';
    board.querySelectorAll('em').forEach((e, i) => {
      const n = String(this.match.score[i]);
      if (e.textContent !== n) e.textContent = n;
    });
    if (board.dataset.serve !== serve) board.dataset.serve = serve;
  }
  bindTouch() {
    const zone = el('stickZone'),
      stick = el('stick'),
      knob = stick.firstElementChild;
    const landscape = matchMedia('(pointer:coarse) and (orientation:landscape) and (max-height:640px)');
    let id = null,
      originX = 0,
      originY = 0;
    const release = () => {
      id = null;
      this.stick.set(0, 0);
      knob.style.transform = '';
      zone.classList.remove('is-held');
    };
    const move = e => {
      if (id !== e.pointerId) return;
      const range = stick.clientWidth * 0.32;
      this.stick.set((e.clientX - originX) / range, (e.clientY - originY) / range).clampLength(0, 1);
      knob.style.transform = 'translate(' + this.stick.x * range + 'px,' + this.stick.y * range + 'px)';
      if (this.stick.length() < 0.13) this.stick.set(0, 0);
    };
    zone.onpointerdown = e => {
      if (id !== null && !zone.hasPointerCapture(id)) release();
      if (id !== null || this.replay.playing || document.body.classList.contains('landscape-menu')) return;
      const r = stick.getBoundingClientRect();
      originX = r.left + r.width / 2;
      originY = r.top + r.height / 2;
      if (landscape.matches) {
        originX = e.clientX;
        originY = e.clientY;
        const bounds = zone.getBoundingClientRect(),
          radius = r.width / 2;
        zone.style.setProperty(
          '--origin-x',
          T.MathUtils.clamp(originX - bounds.left, radius, bounds.width - radius) + 'px',
        );
        zone.style.setProperty(
          '--origin-y',
          T.MathUtils.clamp(originY - bounds.top, radius, bounds.height - radius) + 'px',
        );
        zone.classList.add('is-held');
      }
      id = e.pointerId;
      zone.setPointerCapture(id);
      move(e);
    };
    // 阻止搖桿的指標事件冒泡到 document：OrbitControls 在 document 上監聽 pointermove，否則按住搖桿時拖曳球場會讓鏡頭亂轉。
    zone.onpointermove = e => {
      e.stopPropagation();
      move(e);
    };
    zone.addEventListener('pointerup', e => e.stopPropagation());
    zone.onlostpointercapture =
      zone.onpointercancel =
      zone.onpointerup =
        e => {
          if (e.pointerId === id) release();
        };
    addEventListener('blur', release);
    document.addEventListener('visibilitychange', release);
    const setMenu = open => {
      if (this.replay.playing && open) return;
      this.accumulator = 0;
      release();
      this.keys.clear();
      document.body.classList.toggle('landscape-menu', open);
      el('padMenu').textContent = open ? '返回球場' : '選單';
      el('padMenu').setAttribute('aria-expanded', open);
    };
    this.setMenu = setMenu;
    const arena = zone.closest('.arena');
    // 鎖定縮放（避免橫屏滿版時被放大而裁切畫面）：
    // 1) viewport meta 禁止縮放（Android Chrome）；2) touch-action: pan-x pan-y 停用雙指／雙擊縮放；
    // 3) iOS Safari 忽略 user-scalable=no，改攔 gesture* 與多指 touchmove；4) 觸控板／Ctrl+滾輪、Ctrl +/- 也攔下。
    document.addEventListener(
      'wheel',
      e => {
        if (e.ctrlKey) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      { passive: false, capture: true },
    );
    for (const type of ['gesturestart', 'gesturechange', 'gestureend'])
      document.addEventListener(type, e => e.preventDefault(), { passive: false, capture: true });
    document.addEventListener(
      'touchmove',
      e => {
        if (e.touches.length > 1 || (e.scale !== undefined && e.scale !== 1)) e.preventDefault();
      },
      { passive: false, capture: true },
    );
    document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
    addEventListener(
      'keydown',
      e => {
        if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0'].includes(e.key)) e.preventDefault();
      },
      { capture: true },
    );
    // 若系統無障礙設定強制允許縮放，偵測到放大時提示使用者縮回，避免以為畫面被裁切。
    const vv = window.visualViewport;
    if (vv) {
      const check = () => {
        el('zoomNote').hidden = vv.scale < 1.02;
      };
      vv.addEventListener('resize', check);
      check();
    }
    arena.addEventListener('touchend', e => {
      if (!e.touches.length) release();
    });
    window.addEventListener('pageshow', release);
    window.addEventListener(
      'pointerup',
      e => {
        if (e.pointerId === id) release();
      },
      true,
    );
    window.addEventListener(
      'pointercancel',
      e => {
        if (e.pointerId === id) release();
      },
      true,
    );
    landscape.addEventListener('change', () => setMenu(false));
    // 右上角按鈕改在手指按下時觸發（與擊球鍵相同）。按住搖桿時再點第二指，手機瀏覽器常不送出 click，按鈕會像失靈。
    // 觸控按下即觸發；之後 0.7 秒內同一按鈕的 click 視為同一次點按而忽略（部分瀏覽器的 click.detail 為 0，不能靠 detail 判斷）。
    // 按下後版面可能立刻改變（例如開始比賽後換成發球鍵），放開時的 click 會落到另一顆按鈕，
    // 所以所有觸控按鈕共用同一個時間戳：任何一顆被觸控觸發後 0.7 秒內，這些按鈕的 click 一律忽略。
    // 不能靠 click.detail 判斷（部分瀏覽器為 0），也不能只靠時間窗（裝置忙碌時 click 可能晚 1 秒以上才到）。
    // Chrome／Android 的 click 帶 pointerType，觸控產生的直接忽略；Safari 沒有 pointerType，退回 1 秒時間窗。
    this.lastTouchTap = -1e9;
    const fromTouch = e => e.pointerType === 'touch' || performance.now() - this.lastTouchTap < 1000;
    const fastTap = (button, action) => {
      button.addEventListener('pointerdown', e => {
        if (e.pointerType !== 'touch' || button.disabled) return;
        this.lastTouchTap = performance.now();
        e.preventDefault();
        action();
      });
      button.addEventListener('click', e => {
        if (fromTouch(e)) return;
        action();
      });
    };
    fastTap(el('lessonCardToggle'), () => {
      const card = el('lessonCard'),
        c = !card.classList.contains('collapsed');
      card.classList.toggle('collapsed', c);
      el('lessonCardToggle').setAttribute('aria-expanded', !c);
      el('lessonCardHint').textContent = c ? '展開' : '收合';
      storage.write('lessonCardCollapsed', c);
    });
    fastTap(el('padMenu'), () => setMenu(!document.body.classList.contains('landscape-menu')));
    fastTap(el('padView'), () => el('view').click());
    // 滑鼠／觸控點按後讓按鈕失焦：否則鍵盤焦點留在按鈕上，WASD 被忽略、空白鍵會再按一次該按鈕（例如連續切換視角），看起來像卡住。
    // 鍵盤（Tab）操作的點按 detail 為 0，保留焦點以維持無障礙操作。
    document.addEventListener('click', e => {
      const b = e.target.closest?.('button,select');
      if (b && e.detail > 0 && b.tagName === 'BUTTON') b.blur();
    });
    fastTap(el('padReplay'), () => this.replay.play());
    document.querySelector('aside').addEventListener('click', e => {
      if (e.target.matches('#match,#watch,#lesson,#demo,#train') && !e.target.disabled) setMenu(false);
    });
    for (const [id, kind] of [
      ['padMain', 'clear'],
      ['padDrop', 'drop'],
      ['padKill', 'kill'],
      ['padSmash', 'smash'],
    ]) {
      const button = el(id);
      const activate = () => {
        if (this.replay.playing) return;
        if (this.state === 'lesson' && !this.lesson.playing && this.lesson.phase === 'serve') {
          this.lesson.serveBall(kind === 'clear' ? 'highServe' : 'lowServe');
          return;
        }
        if (this.state === 'rally' && this.match.ready && this.match.server === 0) {
          el('serveStyle').value = kind === 'clear' ? 'highServe' : 'lowServe';
          this.match.input(false);
          return;
        }
        if (this.state === 'lesson' && !this.lesson.playing && this.lesson.phase === 'feed') {
          this.lesson.input(kind);
          return;
        }
        if (this.replay.playing) return;
        if (this.state === 'rally' && !this.match.ready) {
          this.match.input(kind);
          return;
        }
        el(this.tab === 'lessonPanel' ? 'lesson' : this.tab === 'drillPanel' ? 'train' : 'match').click();
      };
      button.onpointerdown = e => {
        const pressedOnTouch = e.pointerType === 'touch' && !button.disabled;
        if (pressedOnTouch) this.lastTouchTap = performance.now();
        if (pressedOnTouch) activate();
      };
      button.onclick = e => {
        if (fromTouch(e)) return;
        activate();
      };
    }
  }
  bind() {
    const c = this.renderer.domElement,
      cam = this.cam;
    el('format').onchange = () => {
      this.replay.stop();
      this.match.single = el('format').value === 'single';
      this.reset();
      this.previewTeams();
      document.querySelector('h1').textContent = this.match.name + '練習賽';
    };
    el('assist').onchange = () => {
      this.match.assist = el('assist').checked;
      this.match.refreshAssist();
    };
    el('resumeMobile').onclick = () => el('resumeLesson').click();
    el('resumeLesson').onclick = () => {
      el('course').value = storage.read('lastCourse', el('course').value) === 'single' ? 'single' : 'double';
      this.reset();
      this.transition('lesson');
      const progress = this.lesson.progress();
      this.lesson.index = T.MathUtils.clamp(progress.index || 0, 0, this.lesson.items.length - 1);
      if (this.lesson.completed.has(this.lesson.index) && this.lesson.completed.size < this.lesson.items.length) {
        do {
          this.lesson.index = (this.lesson.index + 1) % this.lesson.items.length;
        } while (this.lesson.completed.has(this.lesson.index));
      }
      this.lesson.load();
      if (document.body.classList.contains('landscape-menu')) el('padMenu').click();
    };
    this.bindTouch();
    el('watch').onclick = () => this.replay.play();
    el('exitReplay').onclick = () => this.replay.stop();
    document
      .querySelectorAll('[data-practice]')
      .forEach(b => (b.onclick = () => this.lesson.input(b.dataset.practice)));
    document.querySelectorAll('[data-serve]').forEach(b => (b.onclick = () => this.lesson.serveBall(b.dataset.serve)));
    el('lesson').onclick = () => this.lesson.action();
    el('demo').onclick = () => this.lesson.startDemo();
    el('lessonPick').onchange = () => {
      const index = Number(el('lessonPick').value);
      if (this.state !== 'lesson') {
        this.reset();
        this.transition('lesson');
      }
      this.lesson.index = index;
      this.lesson.load();
    };
    document.querySelectorAll('[data-library]').forEach(
      b =>
        (b.onclick = () => {
          if (el('course').value !== b.dataset.library) {
            el('course').value = b.dataset.library;
            this.reset();
            this.lesson.catalog();
          }
        }),
    );
    el('course').onchange = () => {
      this.reset();
      this.transition('lesson');
      this.lesson.load();
    };
    document.querySelectorAll('[data-tab]').forEach(
      btn =>
        (btn.onclick = () => {
          if (this.tab === btn.dataset.tab) return;
          if (this.state === 'rally' && !confirm('切換模式將結束本場比賽，確定離開？')) return;
          this.reset();
          this.tab = btn.dataset.tab;
          this.tour.wear();
          if (this.tab === 'matchPanel') this.previewTeams();
          document.querySelectorAll('[data-tab]').forEach(b => {
            const active = b === btn;
            b.setAttribute('aria-pressed', active);
            el(b.dataset.tab).hidden = !active;
          });
          el('liveScore').hidden = this.tab !== 'matchPanel';
          document.querySelector('h1').textContent = {
            matchPanel: this.match.name + '練習賽',
            lessonPanel: '戰術教室',
            drillPanel: '六點步法',
          }[this.tab];
          this.padLabels();
        }),
    );
    el('match').onclick = () => {
      if (this.state === 'rally') {
        if (this.match.ready) this.match.input(false);
        else {
          if (confirm('確定結束本場比賽？')) {
            this.reset();
            this.previewTeams();
          }
        }
        return;
      }
      this.reset();
      this.transition('rally');
      this.match.start();
      this.onboard.maybeStart();
      {
        const S = this.match.style;
        if (S && S.key !== 'balanced') toast('對手：' + S.name + '｜' + S.desc, 4500);
      }
    };
    // 結算卡、比賽速度快速切換、移到選單裡的重置與六點標記、重看操作教學
    el('rcReplay').onclick = () => this.replay.play();
    this.renderGrowth();
    el('rcMenu').onclick = () => {
      el('resultCard').hidden = true;
      if (this.tour.stage) {
        this.tour.open(this.tour.index);
        return;
      }
      if (matchMedia('(pointer:coarse) and (orientation:landscape) and (max-height:640px)').matches)
        this.setMenu?.(true);
      else el('matchPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    el('padSpeed').onclick = () => {
      const order = ['1', '0.75', '0.5'],
        e = el('gameSpeed');
      e.value = order[(order.indexOf(e.value) + 1) % order.length];
      e.dispatchEvent(new Event('change'));
      toast('比賽速度 ' + e.value + '×' + (e.value === '1' ? '（正常）' : '：球和所有球員都會放慢'), 2200);
    };
    el('markersToggle').onchange = () => {
      if ((el('markers').getAttribute('aria-pressed') === 'true') !== el('markersToggle').checked)
        el('markers').click();
    };
    el('resetMenu').onclick = () => {
      el('reset').click();
      this.setMenu?.(false);
    };
    el('replayTutorial').onclick = () => {
      storage.write('onboarded11', false);
      if (this.state === 'rally') {
        this.setMenu?.(false);
        this.onboard.maybeStart(true);
      } else toast('下一場比賽開始時會重新顯示操作教學。', 3500);
    };
    el('resumeLesson').hidden = el('resumeMobile').hidden = !storage.read('lastCourse', null);
    el('kill').onclick = () => this.match.input('kill');
    el('smash').onclick = () => this.match.input('smash');
    el('clear').onclick = () => this.match.input(false);
    el('drop').onclick = () => this.match.input(true);
    el('view').onclick = () => cam.toggle();
    addEventListener('inputmodechange', () => {
      cam.label();
      if (this.onboard.step >= 0) this.onboard.enter();
    });
    el('reset').onclick = () => {
      if (this.state === 'rally' && !confirm('重置會結束本場比賽，確定？')) return;
      this.reset();
      if (this.tab === 'matchPanel') this.previewTeams();
    };
    el('markers').onclick = () => {
      const refs = this.court.refs;
      refs.visible = el('markers').getAttribute('aria-pressed') !== 'true';
      el('markers').setAttribute('aria-pressed', refs.visible);
      el('markers').textContent = (refs.visible ? '隱藏' : '顯示') + '六點標記';
    };
    el('train').onclick = () => (['out', 'back'].includes(this.state) ? this.reset() : this.start());
    addEventListener('keydown', e => {
      if (e.code === 'Escape' && this.replay.playing) {
        this.replay.stop();
        return;
      }
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        this.replay.playing ||
        document.body.classList.contains('landscape-menu') ||
        /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target?.tagName || '')
      )
        return;
      if (/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code)) {
        e.preventDefault();
        this.keys.add(e.code);
      }
      if (e.repeat) return;
      if (['Space', 'KeyF', 'KeyJ', 'KeyK'].includes(e.code)) {
        const kind = { Space: 'clear', KeyF: 'drop', KeyJ: 'kill', KeyK: 'smash' }[e.code];
        if (this.state === 'rally') {
          e.preventDefault();
          this.match.input(kind);
        } else if (this.state === 'lesson' && !this.lesson.playing && this.lesson.phase === 'feed') {
          e.preventDefault();
          this.lesson.input(kind);
        }
      }
      if (e.code === 'KeyH' && this.state === 'rally' && !this.match.ready) {
        e.preventDefault();
        this.player.startJump();
      }
      if (e.code === 'KeyV' && !this.lesson.playing) cam.toggle();
      if (e.code === 'KeyR') el('reset').click();
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', () => {
      this.last = performance.now();
      this.accumulator = 0;
      this.keys.clear();
    });
    let press = null;
    const pointers = new Set();
    const clearCourtTouch = () => {
      press = null;
      pointers.clear();
    };
    addEventListener('blur', clearCourtTouch);
    document.addEventListener('visibilitychange', clearCourtTouch);
    c.addEventListener('lostpointercapture', e => {
      if (pointers.delete(e.pointerId)) press = null;
    });
    c.addEventListener('pointerdown', e => {
      pointers.add(e.pointerId);
      if (pointers.size > 1) {
        press = null;
        return;
      }
      if (e.button !== 0) return;
      press = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, drag: false };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', e => {
      if (!press) return;
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) press.drag = true;
      if (cam.first) {
        cam.yaw -= 0.005 * (e.clientX - press.lastX);
        cam.pitch = T.MathUtils.clamp(cam.pitch - 0.005 * (e.clientY - press.lastY), -1.15, 1.15);
      }
      press.lastX = e.clientX;
      press.lastY = e.clientY;
    });
    c.addEventListener('pointercancel', e => {
      pointers.delete(e.pointerId);
      press = null;
    });
    c.addEventListener('pointerup', e => {
      pointers.delete(e.pointerId);
      const click = press && !press.drag;
      press = null;
      if (!click || cam.first || this.replay.playing || this.lesson.playing) return;
      const b = c.getBoundingClientRect(),
        ray = new T.Raycaster();
      ray.setFromCamera(
        new T.Vector2((2 * (e.clientX - b.left)) / b.width - 1, 1 - (2 * (e.clientY - b.top)) / b.height),
        cam.camera,
      );
      const pos = ray.ray.intersectPlane(new T.Plane(v(0, 1, 0), 0), v());
      if (
        !document.body.classList.contains('landscape-menu') &&
        pos &&
        this.state === 'rally' &&
        Math.abs(pos.x) <= 3.05 &&
        pos.z < 0 &&
        pos.z >= -6.7
      ) {
        this.match.aimPoint = pos.clone();
        el('aimChoice').value = 'auto';
        return;
      }
      if (
        !document.body.classList.contains('landscape-menu') &&
        !(e.pointerType === 'touch' && this.state === 'rally') &&
        pos &&
        Math.abs(pos.x) <= 3.05 &&
        pos.z >= 0 &&
        pos.z <= 6.7
      ) {
        pos.z = Math.max(0.14, pos.z);
        this.player.target = pos;
        if (this.state === 'free') this.destination = pos.clone();
      }
    });
  }
}

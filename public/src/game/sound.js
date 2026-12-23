// 音效與震動：擊球、揮空、落地、腳步、哨音、觀眾。全部即時合成，不下載音檔。
// 第一次點按後才建立（瀏覽器規定），關掉「音效」就不發聲。
import { clamp, el, storage } from './core.js';

let kit = null;
const settings = { volume: 0.7, crowd: true, vibrate: true };

/** 一組聲音：ctx 可換成 OfflineAudioContext，測試用它量音量與頻率。 */
export function createKit(ctx, volume = settings.volume, crowdOn = settings.crowd) {
  const rate = ctx.sampleRate,
    gain = (value, to) => {
      const g = ctx.createGain();
      g.gain.value = value;
      g.connect(to);
      return g;
    };
  // 最後一關壓縮，歡呼和殺球同時出現也不會破音。
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -10;
  limit.ratio.value = 8;
  limit.attack.value = 0.002;
  limit.release.value = 0.12;
  limit.connect(ctx.destination);
  const master = gain(volume, limit),
    fx = gain(1, master),
    crowd = gain(crowdOn ? 1 : 0, master);
  const buffer = (seconds, fill) => {
    const b = ctx.createBuffer(1, Math.ceil(rate * seconds), rate);
    fill(b.getChannelData(0));
    return b;
  };
  const noise = buffer(2, d => {
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  });
  // 掌聲：3 秒內 420 下長短、大小不一的拍手，前密後疏。
  const claps = buffer(3, d => {
    for (let k = 0; k < 420; k++) {
      const at = Math.floor(Math.random() ** 1.5 * (d.length - rate * 0.03)),
        size = 0.15 + Math.random() * 0.45,
        fade = rate * (0.003 + Math.random() * 0.005);
      for (let i = 0; i < fade * 5; i++) d[at + i] += (Math.random() * 2 - 1) * size * Math.exp(-i / fade);
    }
  });
  /** 播一段雜訊：type／freq／q 是濾波器，shape 是 [時間, 音量] 的包絡線。 */
  const burst = (source, { type = 'bandpass', freq, q = 0.8, to = fx, shape, sweep, rateAt = 1 }) => {
    const now = ctx.currentTime,
      src = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter(),
      g = ctx.createGain(),
      end = shape[shape.length - 1][0];
    src.buffer = source;
    src.loop = source === noise;
    src.playbackRate.value = rateAt;
    filter.type = type;
    filter.frequency.setValueAtTime(freq, now);
    if (sweep) filter.frequency.exponentialRampToValueAtTime(sweep, now + end);
    filter.Q.value = q;
    g.gain.setValueAtTime(0.0001, now);
    for (const [t, value] of shape) g.gain.exponentialRampToValueAtTime(Math.max(0.0001, value), now + t);
    src.connect(filter).connect(g).connect(to);
    src.start(now, source === noise ? Math.random() * 1.2 : 0);
    src.stop(now + end + 0.02);
  };
  const tone = (from, to, shape, { type = 'sine', trill = 0, delay = 0 } = {}) => {
    const now = ctx.currentTime + delay,
      osc = ctx.createOscillator(),
      g = ctx.createGain(),
      end = shape[shape.length - 1][0];
    osc.type = type;
    osc.frequency.setValueAtTime(from, now);
    osc.frequency.exponentialRampToValueAtTime(to, now + end);
    if (trill) {
      const lfo = ctx.createOscillator(),
        depth = ctx.createGain();
      lfo.frequency.value = trill;
      depth.gain.value = from * 0.035;
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(now);
      lfo.stop(now + end + 0.02);
    }
    g.gain.setValueAtTime(0.0001, now);
    for (const [t, value] of shape) g.gain.exponentialRampToValueAtTime(Math.max(0.0001, value), now + t);
    osc.connect(g).connect(fx);
    osc.start(now);
    osc.stop(now + end + 0.02);
  };
  // 場館底噪：遠處觀眾的低語，一直循環，用 bed 的音量控制大小。
  const bed = gain(0, crowd),
    hush = ctx.createBiquadFilter(),
    loop = ctx.createBufferSource();
  hush.type = 'bandpass';
  hush.frequency.value = 480;
  hush.Q.value = 0.5;
  loop.buffer = noise;
  loop.loop = true;
  loop.playbackRate.value = 0.8;
  loop.connect(hush).connect(bed);
  loop.start();
  let level = 0;
  return {
    ctx,
    master,
    crowd,
    /** 擊球：power 0–1（輕放到重殺）。越重越響、越低沉。 */
    hit(power, near = 1) {
      const loud = (1.3 + 1.6 * power) * near;
      burst(noise, {
        freq: 3300 - 1100 * power,
        q: 0.75,
        shape: [
          [0.001, loud],
          [0.1 + 0.05 * power, 0.0001],
        ],
      });
      tone(900 - 180 * power, 260, [
        [0.001, loud * 0.28],
        [0.1, 0.0001],
      ]);
      if (power > 0.7)
        tone(190, 70, [
          [0.002, loud * 0.35],
          [0.18, 0.0001],
        ]);
    },
    whiff() {
      burst(noise, {
        freq: 520,
        sweep: 900,
        shape: [
          [0.06, 0.65],
          [0.17, 0.0001],
        ],
      });
    },
    land() {
      burst(noise, {
        type: 'lowpass',
        freq: 1100,
        shape: [
          [0.001, 1.2],
          [0.09, 0.0001],
        ],
      });
      tone(430, 240, [
        [0.001, 0.42],
        [0.1, 0.0001],
      ]);
    },
    step(size) {
      burst(noise, {
        type: 'lowpass',
        freq: 260,
        q: 0.6,
        shape: [
          [0.004, 1.5 * size],
          [0.1, 0.0001],
        ],
      });
    },
    squeak(size) {
      const f = 1500 + Math.random() * 700;
      tone(
        f,
        f * 1.35,
        [
          [0.015, 0.075 * size],
          [0.06, 0.05 * size],
          [0.1, 0.0001],
        ],
        { type: 'triangle' },
      );
    },
    thud() {
      burst(noise, {
        type: 'lowpass',
        freq: 170,
        q: 0.7,
        shape: [
          [0.006, 3],
          [0.24, 0.0001],
        ],
      });
    },
    whistle(long = false) {
      const blow = (delay, len) =>
        tone(
          2750,
          2820,
          [
            [0.02, 0.08],
            [len - 0.05, 0.07],
            [len, 0.0001],
          ],
          { type: 'triangle', trill: 38, delay },
        );
      blow(0, 0.32);
      if (long) blow(0.45, 0.85);
    },
    /** 歡呼：size 0–1。小＝禮貌鼓掌，大＝滿場喊叫。 */
    cheer(size) {
      const hold = 0.5 + size * 0.9,
        clap = 0.24 + 0.14 * size;
      burst(claps, {
        freq: 1900,
        q: 0.35,
        to: crowd,
        shape: [
          [0.12, clap],
          [hold + 0.4, clap * 0.6],
          [2.6, 0.0001],
        ],
        rateAt: 0.95 + Math.random() * 0.1,
      });
      if (size < 0.3) return;
      for (const [f, part] of [
        [620, 1],
        [1250, 0.55],
      ])
        burst(noise, {
          freq: f,
          sweep: f * 0.86,
          q: 1.1,
          to: crowd,
          shape: [
            [0.16, 0.5 * size * part],
            [Math.min(1.5, hold), 0.3 * size * part],
            [1.95, 0.0001],
          ],
        });
    },
    /** 底噪大小 0–1，慢慢漸變。 */
    bed(value) {
      if (Math.abs(value - level) < 0.02) return;
      level = value;
      bed.gain.setTargetAtTime(value * 0.09, ctx.currentTime, 0.5);
    },
  };
}

const playing = () => kit && el('soundOn').checked && kit.ctx.state === 'running';
function unlock() {
  if (!el('soundOn').checked) return;
  try {
    kit ??= createKit(new (window.AudioContext || window.webkitAudioContext)());
    // iPhone 接完電話後狀態是 interrupted，也要重新啟動。
    if (kit.ctx.state !== 'running') kit.ctx.resume().catch(() => {});
  } catch {}
}
/** 各種聲音的入口：還沒解鎖或關掉音效時什麼都不做。 */
export const play = new Proxy(
  {},
  {
    get:
      (_, name) =>
      (...args) =>
        playing() ? kit[name](...args) : undefined,
  },
);

const POWER = { smash: 1, kill: 0.85, clear: 0.62, highServe: 0.55, save: 0.4, drop: 0.22, lowServe: 0.16 };
/** 擊球聲＋自己擊球時的手機震動。 */
export function hitSound(kind, mine = false) {
  const power = POWER[kind] ?? 0.5;
  play.hit(power, mine ? 1 : 0.72);
  if (mine) buzz(power > 0.8 ? 32 : 14);
}
/** 震動（Android 手機；iPhone 的瀏覽器不支援）。 */
export function buzz(ms) {
  if (settings.vibrate && document.body.classList.contains('touch-ui')) navigator.vibrate?.(ms);
}

const feet = new WeakMap();
/** 腳步聲：依實際跑動距離每 0.68 公尺一步，急停或變向時鞋底吱一聲，跳起落地與飛撲倒地有悶響。 */
export function footsteps(players, dt, own) {
  if (!playing()) return;
  for (const p of players) {
    let s = feet.get(p);
    if (!s) feet.set(p, (s = { far: 0, x: 0, z: 0, wait: 0, air: false, down: false }));
    const near = p === own ? 1 : 0.4,
      speed = Math.hypot(p.vel.x, p.vel.z),
      turn = Math.hypot(p.vel.x - s.x, p.vel.z - s.z),
      k = Math.min(1, dt / 0.12);
    s.x += (p.vel.x - s.x) * k;
    s.z += (p.vel.z - s.z) * k;
    s.wait -= dt;
    const air = p.jump > 0,
      down = !!p.dive && p.dive.t > 0.36;
    if ((s.air && !air) || (down && !s.down)) kit.thud();
    s.air = air;
    s.down = down;
    if (air || p.dive) continue;
    s.far += speed * dt;
    if (s.far > 0.68) {
      s.far = 0;
      kit.step(near * clamp(speed / 3.6, 0.3, 1));
    }
    if (turn > 1.9 && s.wait <= 0) {
      s.wait = 0.5;
      kit.squeak(near);
    }
  }
}

/** 一分結束：我方得分歡呼，對方得分鼓掌，來回越多越熱烈。 */
export function pointSound(mine, hits, last) {
  const long = Math.min(1, hits / 24);
  play.cheer(last ? 1 : mine ? 0.5 + 0.5 * long : 0.12 + 0.4 * long);
  if (last) play.whistle(true);
}

export function setupSound() {
  const saved = storage.read('sound15', {}),
    volume = el('soundVolume');
  if (typeof saved.volume === 'number') volume.value = saved.volume;
  el('crowdOn').checked = saved.crowd !== false;
  el('vibrateOn').checked = saved.vibrate !== false;
  el('vibrateOn').closest('label').hidden = !navigator.vibrate;
  const apply = () => {
    const on = el('soundOn').checked;
    settings.volume = Number(volume.value) / 100;
    settings.crowd = el('crowdOn').checked;
    settings.vibrate = el('vibrateOn').checked;
    el('volumeText').textContent = volume.value + '%';
    volume.disabled = el('crowdOn').disabled = !on;
    storage.write('sound15', { volume: Number(volume.value), crowd: settings.crowd, vibrate: settings.vibrate });
    if (!kit) return;
    kit.master.gain.setTargetAtTime(on ? settings.volume : 0, kit.ctx.currentTime, 0.03);
    kit.crowd.gain.setTargetAtTime(settings.crowd ? 1 : 0, kit.ctx.currentTime, 0.1);
  };
  for (const id of ['soundOn', 'soundVolume', 'crowdOn', 'vibrateOn']) el(id).addEventListener('change', apply);
  volume.addEventListener('input', apply);
  // 調完音量放開手指時敲一下，馬上聽得到大小。
  volume.addEventListener('change', () => play.hit(0.6));
  el('vibrateOn').addEventListener('change', () => buzz(30));
  apply();
  // 觸控要到放開手指才算「使用者操作」，只聽 pointerdown 的話 iPhone 會一直沒有聲音，所以放開和點按也要試。
  // 用 capture：搖桿會擋下事件，不讓它往上傳。
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'])
    document.addEventListener(type, unlock, { passive: true, capture: true });
  // 切到別的 App 或分頁時安靜，回來再繼續。
  document.addEventListener('visibilitychange', () => {
    if (!kit) return;
    if (document.hidden) kit.ctx.suspend().catch(() => {});
    else if (el('soundOn').checked) kit.ctx.resume().catch(() => {});
  });
}

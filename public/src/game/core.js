// 共用小工具：DOM、向量、儲存、音效、基本 3D 物件。不依賴其他遊戲模組。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';

export const el = id => document.getElementById(id);
export const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
// 本機儲存失效時仍可遊玩；不傳送個人資料。
export const storage = {
  read(key, fallback) {
    try {
      const data = JSON.parse(localStorage.getItem('shuttle-v8-' + key));
      if (Array.isArray(fallback)) return Array.isArray(data) ? data : fallback;
      if (fallback && typeof fallback === 'object')
        return data && typeof data === 'object' && !Array.isArray(data) ? data : fallback;
      return typeof data === typeof fallback ? data : fallback;
    } catch {
      return fallback;
    }
  },
  write(key, value) {
    try {
      localStorage.setItem('shuttle-v8-' + key, JSON.stringify(value));
    } catch {}
  },
};
export let audio = null;
export function unlockAudio() {
  if (!el('soundOn').checked) return;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  } catch {}
}
export function contactSound(hit) {
  if (!audio || !el('soundOn').checked || audio.state !== 'running') return;
  const now = audio.currentTime,
    len = hit ? 0.095 : 0.12,
    buf = audio.createBuffer(1, Math.ceil(audio.sampleRate * len), audio.sampleRate),
    data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const t = i / audio.sampleRate;
    data[i] =
      (Math.random() * 2 - 1) * Math.exp(-t / (hit ? 0.012 : 0.038)) * (hit ? 1 : Math.sin((Math.PI * t) / len));
  }
  const src = audio.createBufferSource(),
    filter = audio.createBiquadFilter(),
    gain = audio.createGain();
  src.buffer = buf;
  filter.type = 'bandpass';
  filter.frequency.value = hit ? 2800 : 680;
  filter.Q.value = hit ? 0.75 : 0.8;
  gain.gain.value = hit ? 0.48 : 0.22;
  src.connect(filter).connect(gain).connect(audio.destination);
  src.start(now);
  if (hit) {
    const osc = audio.createOscillator(),
      g = audio.createGain();
    osc.frequency.setValueAtTime(850, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.035);
    g.gain.setValueAtTime(0.17, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(g).connect(audio.destination);
    osc.start(now);
    osc.stop(now + 0.06);
  }
}
export function setupPrefs() {
  const q = storage.read('controls', {});
  el('padSize').value = q.size === 'large' ? 'large' : 'normal';
  el('leftHand').checked = !!q.left;
  el('soundOn').checked = q.sound !== false;
  const apply = () => {
    document.body.classList.toggle('large-pad', el('padSize').value === 'large');
    document.body.classList.toggle('left-handed', el('leftHand').checked);
    storage.write('controls', {
      size: el('padSize').value,
      left: el('leftHand').checked,
      sound: el('soundOn').checked,
    });
  };
  for (const id of ['padSize', 'leftHand', 'soundOn']) el(id).addEventListener('change', apply);
  apply();
  document.addEventListener('pointerdown', unlockAudio, { passive: true });
  document.addEventListener('keydown', unlockAudio);
}
export const mat = color => new T.MeshStandardMaterial({ color, roughness: 0.86 });
export function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geometry, material);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
export function bar(parent, a, b, r, material) {
  const d = b.clone().sub(a),
    p = a.clone().lerp(b, 0.5);
  const m = mesh(parent, new T.CylinderGeometry(r, r, d.length(), 8), material, p.x, p.y, p.z);
  m.quaternion.setFromUnitVectors(v(0, 1, 0), d.normalize());
  return m;
}
export const base = v(0, 0, 3.5);
export const points = [
  [-2, 1, '左前場'],
  [2, 1, '右前場'],
  [-2.2, 3.5, '左側中場'],
  [2.2, 3.5, '右側中場'],
  [-2, 6, '左後場'],
  [2, 6, '右後場'],
].map(([x, z, name]) => ({ pos: v(x, 0, z), name }));
export function ring(parent, r, color, width = 0.032) {
  const m = mesh(parent, new T.RingGeometry(r - width, r, 60), new T.MeshBasicMaterial({ color, side: T.DoubleSide }));
  m.rotation.x = -Math.PI / 2;
  return m;
}
export const clamp = T.MathUtils.clamp;

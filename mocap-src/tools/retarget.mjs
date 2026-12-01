// 把 extract.py 的姿勢資料轉成遊戲骨架的揮拍片段，寫進 public/assets/models/player.glb。
// 用法（在專案根目錄）：node mocap-src/tools/retarget.mjs
// 關節換算沿用第二期（Codex）的作法：由關鍵點方向求各骨骼的世界旋轉，再換成相對父骨骼的旋轉。
// 另外：軀幹前傾限制在 45° 以內（單鏡頭估深度常把前彎放大）。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = path.resolve('.');
const T = await import(pathToFileURL(path.join(root, 'public/assets/three.module.min.js')));
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z), Q = () => new T.Quaternion(), up = V(0, 1, 0);
const out = path.join(root, 'mocap-src/out');

// 名稱、使用的影格（可拼接）、擊球影格、面向網子的方向（度，0＝背對鏡頭往前）、平滑程度、來源說明
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const CLIPS = [
  { name: 'overhead-clear', frames: range(1808, 1840), contact: 1823, heading: 'chest+3', taps: 3, source: 'YouTube S2brZPqx288 (Sikana: How to Hit a Forehand Overhead Clear)' },
  { name: 'overhead-smash', frames: range(260, 300), contact: 286, heading: 'chest+3', taps: 5, source: 'YouTube RccLqcPR6zk (German Open Super Slow-Mo: An Se Young)' },
  { name: 'overhead-drop', frames: range(2112, 2140), contact: 2124, heading: 'chest+3', taps: 3, source: 'YouTube 31O_WuhVbKw (Sikana: How to Hit a Forehand Overhead Drop Shot)' },
  { name: 'lift-bh', frames: range(1972, 2004), contact: 1989, heading: 'velocity', taps: 3, source: 'YouTube -n19e7Juab4 (Sikana: How to Hit an Underhand Backhand Clear)' },
  { name: 'net-bh', frames: range(2914, 2946), contact: 2930, heading: 'reach', taps: 3, source: 'YouTube oMpT-Tpp09c (BWF Shuttle Time: Backhand net shot)' },
  { name: 'serve-high', frames: [...range(92, 111), ...range(181, 200)], contact: 111, heading: -135, taps: 3, source: 'YouTube TeMLHlEOxNA (Forehand Service Technique; freeze-frame 112-180 removed)' },
];

const glbPath = path.join(root, 'public/assets/models/player.glb');
const b = fs.readFileSync(glbPath), jsonLen = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jsonLen));
let bin = Buffer.from(b.subarray(20 + jsonLen + 8));
const names = new Set(CLIPS.map(c => c.name));
// 移除同名舊片段（其緩衝資料留著也無妨，但為了檔案大小，整理後重建緩衝）
j.animations = j.animations.filter(a => !names.has(a.name));
compact();
function compact() {
  const used = new Set();
  for (const m of j.meshes || []) for (const p of m.primitives) { for (const a of Object.values(p.attributes)) used.add(a); if (p.indices !== undefined) used.add(p.indices); }
  for (const s of j.skins || []) if (s.inverseBindMatrices !== undefined) used.add(s.inverseBindMatrices);
  for (const a of j.animations) for (const s of a.samplers) { used.add(s.input); used.add(s.output); }
  const keepAcc = [...used].sort((x, y) => x - y), accMap = new Map(keepAcc.map((a, i) => [a, i]));
  const views = [...new Set(keepAcc.map(a => j.accessors[a].bufferView))].sort((x, y) => x - y), viewMap = new Map();
  const parts = []; let offset = 0;
  const newViews = views.map((v, i) => { viewMap.set(v, i); const bv = j.bufferViews[v], data = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength); const pad = (4 - offset % 4) % 4; if (pad) { parts.push(Buffer.alloc(pad)); offset += pad; } parts.push(data); const nv = { ...bv, byteOffset: offset }; offset += data.length; return nv; });
  j.accessors = keepAcc.map(a => ({ ...j.accessors[a], bufferView: viewMap.get(j.accessors[a].bufferView) }));
  j.bufferViews = newViews; bin = Buffer.concat(parts);
  for (const m of j.meshes || []) for (const p of m.primitives) { for (const k in p.attributes) p.attributes[k] = accMap.get(p.attributes[k]); if (p.indices !== undefined) p.indices = accMap.get(p.indices); }
  for (const s of j.skins || []) if (s.inverseBindMatrices !== undefined) s.inverseBindMatrices = accMap.get(s.inverseBindMatrices);
  for (const a of j.animations) for (const s of a.samplers) { s.input = accMap.get(s.input); s.output = accMap.get(s.output); }
}
function acc(values, size, time = false) {
  const pad = (4 - bin.length % 4) % 4; if (pad) bin = Buffer.concat([bin, Buffer.alloc(pad)]);
  const data = Buffer.from(new Float32Array(values).buffer), view = j.bufferViews.push({ buffer: 0, byteOffset: bin.length, byteLength: data.length }) - 1;
  bin = Buffer.concat([bin, data]);
  return j.accessors.push({ bufferView: view, componentType: 5126, count: values.length / size, type: ({ 1: 'SCALAR', 3: 'VEC3', 4: 'VEC4' })[size], ...(time ? { min: [0], max: [values.at(-1)] } : {}) }) - 1;
}
const dir = (a, c) => c.clone().sub(a).normalize(), mid = (a, c) => a.clone().lerp(c, .5);
function frame(horizontal, vertical) {
  const y = vertical.clone().normalize(), x = horizontal.clone().addScaledVector(y, -horizontal.dot(y)).normalize(), z = x.clone().cross(y);
  return Q().setFromRotationMatrix(new T.Matrix4().makeBasis(x, y, z));
}
const headingOf = (pts, kind, contactIdx, all) => {
  const flat = h => Math.atan2(h.x, -h.z);
  const p = kind === 'chest+3' ? all[Math.min(all.length - 1, contactIdx + 3)] : pts;
  if (kind === 'chest+3') { const span = p[12].clone().sub(p[11]); span.y = 0; return flat(up.clone().cross(span)); }
  if (kind === 'reach') { const r = p[16].clone().sub(p[12]); r.y = 0; return flat(r); }
  if (kind === 'velocity') { const v = all[Math.min(all.length - 1, contactIdx + 2)][16].clone().sub(all[Math.max(0, contactIdx - 2)][16]); v.y = 0; return flat(v); }
  return kind * Math.PI / 180;
};

const report = [];
for (const clip of CLIPS) {
  const data = JSON.parse(fs.readFileSync(path.join(out, clip.name + '.json')));
  const byFrame = new Map(data.frames.map(f => [f.frame, f.world.map(([x, y, z]) => V(x, y, z))]));
  const raw = clip.frames.map(f => { if (!byFrame.has(f)) throw Error(`${clip.name} 缺第 ${f} 幀`); return byFrame.get(f); });
  const w = clip.taps === 5 ? [.1, .2, .4, .2, .1] : [.2, .6, .2], h = (w.length - 1) / 2;
  const poses = raw.map((row, i) => row.map((_, k) => w.reduce((s, wt, t) => s.addScaledVector(raw[Math.min(raw.length - 1, Math.max(0, i + t - h))][k], wt), V())));
  const contactIdx = clip.frames.indexOf(clip.contact);
  const theta = headingOf(poses[contactIdx], clip.heading, contactIdx, poses), yaw = Q().setFromAxisAngle(up, theta);
  const tracks = {}; let maxLean = 0, clamped = 0;
  for (const src of poses) {
    const p = src.map(v => v.clone().applyQuaternion(yaw));
    const globals = {}, add = (n, q) => (globals[n] = q);
    const torso = dir(mid(p[23], p[24]), mid(p[11], p[12])), span = dir(p[11], p[12]);
    // 前傾限制：軀幹向量與垂直的夾角（只算前後方向）超過 45° 時，往直立方向轉回。
    // 以身體自己的前方（肩線的垂直方向）量前傾；繞肩線（左→右）正向旋轉會把前傾轉回直立。
    const side = span.clone().setY(0).normalize(), forward = up.clone().cross(side);
    const lean = Math.atan2(torso.dot(forward), torso.y) * 180 / Math.PI;
    maxLean = Math.max(maxLean, lean);
    if (lean > 45) { torso.applyAxisAngle(side, (lean - 45) * Math.PI / 180); clamped++; }
    const body = frame(span, torso);
    add('Chest', Q().slerp(body, .62)); add('UpperBody', body);
    add('Head', frame(dir(p[7], p[8]), dir(mid(p[9], p[10]), mid(p[2], p[5]))));
    for (const [i, s] of ['L', 'R'].entries()) {
      const sgn = i ? 1 : -1, aim = (rest, a, c) => Q().setFromUnitVectors(rest.normalize(), dir(p[a], p[c]));
      add(s + 'Arm', aim(V(sgn * .065, -.23, 0), 11 + i, 13 + i)); add(s + 'Elbow', aim(V(0, -.17, -.12), 13 + i, 15 + i));
      add(s + 'Hip', aim(V(0, -1, 0), 23 + i, 25 + i)); add(s + 'Knee', aim(V(0, -1, 0), 25 + i, 27 + i)); add(s + 'Foot', aim(V(0, -.04, -.09), 27 + i, 31 + i));
      if (i) add('RHand', frame(dir(p[18], p[20]), dir(p[16], mid(p[18], p[20])).negate()));
    }
    for (const [bone, world] of Object.entries(globals)) {
      const parent = bone === 'Head' || bone.endsWith('Arm') ? 'UpperBody' : bone === 'UpperBody' ? 'Chest' : bone.endsWith('Elbow') ? bone[0] + 'Arm' : bone.endsWith('Knee') ? bone[0] + 'Hip' : bone.endsWith('Foot') ? bone[0] + 'Knee' : bone === 'RHand' ? 'RElbow' : null;
      const q = (globals[parent] || Q()).clone().invert().multiply(world), arr = (tracks[bone] ??= []);
      if (arr.length && q.dot(Q().fromArray(arr, arr.length - 4)) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      arr.push(...q.toArray());
    }
  }
  const times = clip.frames.map((_, i) => i / data.fps), input = acc(times, 1, true);
  const anim = { name: clip.name, extras: { source: clip.source, firstFrame: clip.frames[0], lastFrame: clip.frames.at(-1), fps: data.fps, contactFrame: contactIdx, nonCommercial: true }, samplers: [], channels: [] };
  for (const [bone, values] of Object.entries(tracks)) {
    const node = j.nodes.findIndex(n => n.name === bone); if (node < 0) throw Error('GLB 沒有骨骼 ' + bone);
    const sampler = anim.samplers.push({ input, output: acc(values, 4), interpolation: 'LINEAR' }) - 1;
    anim.channels.push({ sampler, target: { node, path: 'rotation' } });
  }
  j.animations.push(anim);
  report.push(`${clip.name}: ${clip.frames.length} 幀、擊球在第 ${contactIdx} 幀、面向 ${Math.round(theta * 180 / Math.PI)}°、最大前傾 ${Math.round(maxLean)}°${clamped ? `（${clamped} 幀限制到 45°）` : ''}`);
}
j.buffers[0].byteLength = bin.length;
const js = Buffer.from(JSON.stringify(j)), n = (js.length + 3) & ~3, pad = (4 - bin.length % 4) % 4, binLen = bin.length + pad;
const glb = Buffer.alloc(28 + n + binLen);
glb.write('glTF', 0); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8);
glb.writeUInt32LE(n, 12); glb.write('JSON', 16); glb.fill(32, 20, 20 + n); js.copy(glb, 20);
glb.writeUInt32LE(binLen, 20 + n); glb.write('BIN\0', 24 + n); bin.copy(glb, 28 + n);
fs.writeFileSync(glbPath, glb);
console.log(report.join('\n') + `\nplayer.glb：${(glb.length / 1024).toFixed(0)} KB，片段：${j.animations.map(a => a.name).join('、')}`);

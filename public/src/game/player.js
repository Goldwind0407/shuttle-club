// 球員：模型、外觀編輯、揮拍姿勢與 IK、動作捕捉播放（MotionPlayer）。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import { Inertia, depthAt, leanToward, nudge, rotateBy, rotationBetween, solveArm } from './armik.js';
import { bar, clamp, el, mat, mesh, storage, v } from './core.js';
import { lettering } from './court.js';
import { Footwork } from './footwork.js';

export const strokes = {
  smash: [
    [2.45, 1.7, -1.25, 0.65],
    [2.84, 0.12, -0.22, 0.28],
    [0.95, 0.48, -1.85, -0.72],
  ],
  kill: [
    [2.05, 0.95, -0.35, 0.15],
    [1.8, 0.2, -1.25, 0.05],
    [1.58, 0.34, -1.72, -0.04],
  ],
  clear: [
    [0.12, 1.1, -2.3, 0.45],
    [1.03, 0.17, -1.35, 0.22],
    [1.96, 0.65, -0.85, -0.38],
  ],
  drop: [
    [1.1, 0.9, -0.98, 0.3],
    [1.35, 0.29, -1.05, 0.16],
    [1.44, 0.4, -1.28, -0.12],
  ],
  save: [
    [0.55, 0.9, -1.7, 0.35],
    [1.05, 0.15, -1.15, 0.32],
    [1.5, 0.4, -0.85, -0.05],
  ],
  highServe: [
    [-0.42, 0.55, -2.25, 0.48],
    [0.55, 0.18, -1.6, 0.19],
    [1.95, 0.65, -0.85, -0.3],
  ],
  lowServe: [
    [0.73, 1.02, -1.2, -0.18],
    [0.9, 0.55, -1.03, -0.25],
    [1.03, 0.66, -0.98, -0.18],
  ],
};
// 各球種完整揮拍時間（秒）；接觸點固定在 43% 處。殺球、撲球前揮短促，發高遠球引拍較長。
export const STROKE_TIME = {
  save: 0.3,
  smash: 0.3,
  kill: 0.32,
  clear: 0.36,
  drop: 0.34,
  highServe: 0.44,
  lowServe: 0.3,
};
// 前揮：按下時球已在可擊範圍內，先用這段時間播「拍子後掉→往上甩」再擊球，揮拍才不會像點一下。
export const SWING_LEAD = 0.08;
// 甩腕（前臂旋內＋手腕）：擊球瞬間拍頭最快、穿過球往出球方向走。[幅度 rad, 時間常數 s, 出球仰角 rad]；
// 角度 θ(t)=A·tanh(t/τ)：擊球前拍頭在球後方、擊球時剛好在球上、擊球後甩向出球方向，角速度在擊球那一刻最大。
export const WHIP = {
  smash: [1.25, 0.022, -0.2],
  kill: [0.9, 0.02, -0.25],
  clear: [1, 0.028, 0.75],
  lift: [0.9, 0.03, 0.9],
  drop: [0.7, 0.035, 0.15],
  net: [0.3, 0.05, 0.6],
  save: [0.6, 0.03, 0.8],
  highServe: [0.9, 0.03, 0.8],
  lowServe: [0.25, 0.05, 0.25],
};
// 防穿模檢查的球拍取樣點：拍桿兩點、拍框一圈。
const RACKET_POINTS = [
  v(0, 0.14, 0),
  v(0, 0.27, 0),
  ...Array.from({ length: 10 }, (_, i) =>
    v(0.14 * Math.cos((i * Math.PI) / 5), 0.54 + 0.189 * Math.sin((i * Math.PI) / 5), 0),
  ),
];
const _bodyInverse = new T.Matrix4();
const _wa = new T.Vector3(),
  _ws = new T.Vector3(),
  _wl = new T.Vector3(),
  _face = new T.Vector3(),
  _wp2 = new T.Vector3(),
  _wq = new T.Quaternion(),
  _wp = new T.Quaternion();
export const _lk = new T.Vector3(),
  _le = new T.Euler(),
  _lm = new T.Matrix4(),
  PREP_R = ['Chest', 'UpperBody', 'RArm', 'RElbow', 'RHand'],
  PREP_L = ['LArm', 'LElbow'],
  PREP_LOW = [...PREP_R, ...PREP_L];
export const CONTACT_AT = 0.43,
  _qt = new T.Quaternion(),
  _up = v(0, 1, 0),
  _qa = new T.Quaternion(),
  _qe = new T.Quaternion(),
  _qr = new T.Quaternion();
// 骨頭在靜止姿勢的方向：上臂、前臂、拍桿。
const UPPER_ARM = v(0.065, -0.23, 0).normalize(),
  FOREARM = v(0, -0.17, -0.12).normalize(),
  SHAFT = v(0, 1, 0),
  MAX_WRIST = (120 * Math.PI) / 180;
export const hairStyles = {
  crop: '俐落短髮',
  sweep: '側分',
  curls: '短捲髮',
  bob: '短鮑伯',
  pony: '高馬尾',
  bun: '丸子頭',
};
export const avatarPresets = [
  { gender: 'male', skin: '#ce946d', style: 'crop', hair: '#282127' },
  { gender: 'male', skin: '#e2ae88', style: 'sweep', hair: '#663d2d' },
  { gender: 'male', skin: '#88583d', style: 'curls', hair: '#29201e' },
  { gender: 'female', skin: '#b87c58', style: 'pony', hair: '#3b2927' },
  { gender: 'female', skin: '#e6b99b', style: 'bob', hair: '#794539' },
  { gender: 'female', skin: '#965f47', style: 'bun', hair: '#332733' },
];
export const hairLock = new T.SphereGeometry(1, 14, 10);
export const hairCap = new T.SphereGeometry(0.178, 24, 14, 0, Math.PI * 2, 0, 1.36);
export function setupAvatar(player) {
  const editor = el('avatarEditor'),
    preset = el('avatarPreset');
  const fields = {
    gender: el('avatarGender'),
    skin: el('avatarSkin'),
    style: el('avatarStyle'),
    hair: el('avatarHair'),
  };
  for (const [value, label] of Object.entries(hairStyles)) fields.style.add(new Option(label, value));
  avatarPresets.forEach((look, i) =>
    preset.add(new Option((look.gender === 'male' ? '男' : '女') + ' · ' + hairStyles[look.style], String(i))),
  );
  const custom = new Option('自訂', 'custom');
  custom.disabled = true;
  preset.add(custom);
  const saved = storage.read('avatar', {}),
    defaults = avatarPresets[0];
  const color = value => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
  fields.gender.value = saved.gender === 'female' ? 'female' : defaults.gender;
  fields.style.value = Object.hasOwn(hairStyles, saved.style) ? saved.style : defaults.style;
  fields.skin.value = color(saved.skin) ? saved.skin : defaults.skin;
  fields.hair.value = color(saved.hair) ? saved.hair : defaults.hair;
  let renderer, scene, camera, bust;
  function portrait() {
    if (!editor.open) return;
    if (!renderer) {
      renderer = new T.WebGLRenderer({ canvas: el('avatarPortrait'), antialias: true });
      renderer.setSize(240, 280, false);
      scene = new T.Scene();
      scene.background = new T.Color(0x263c45);
      scene.add(new T.HemisphereLight(0xfff7ed, 0xbfced3, 1.9));
      const light = new T.DirectionalLight(0xfff2dc, 2);
      light.position.set(-2, 3, -3);
      scene.add(light);
      camera = new T.OrthographicCamera(-0.3, 0.3, 0.35, -0.35, 0.1, 5);
      camera.position.set(0.64, 1.77, -1.6);
      camera.lookAt(0, 1.52, 0);
      bust = new T.Group();
      scene.add(bust);
    }
    bust.clear();
    for (const part of player.upperBody.children) {
      if (part.isMesh || part === player.head) {
        const copy = portraitPart(part);
        copy.visible = true;
        if (part === player.head) copy.rotation.set(0, 0, 0);
        bust.add(copy);
      } else if (player.arms.includes(part)) {
        const shoulder = new T.Group();
        shoulder.position.copy(part.position);
        for (const segment of part.children) if (segment.isMesh) shoulder.add(portraitPart(segment));
        bust.add(shoulder);
      }
    }
    renderer.render(scene, camera);
  }
  function apply(save) {
    const look = Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value]));
    const index = avatarPresets.findIndex(item => Object.keys(fields).every(key => item[key] === look[key]));
    preset.value = index < 0 ? 'custom' : String(index);
    player.setAppearance(look);
    portrait();
    if (save) storage.write('avatar', look);
  }
  preset.onchange = () => {
    const look = avatarPresets[Number(preset.value)];
    for (const [key, input] of Object.entries(fields)) input.value = look[key];
    apply(true);
  };
  for (const input of Object.values(fields)) {
    if (input.type === 'color') input.addEventListener('input', () => apply(false));
    input.addEventListener('change', () => apply(true));
  }
  editor.addEventListener('toggle', portrait);
  apply(false);
}
// Rigid skin weights batch opaque kit pieces while the original joint transforms
// continue to drive poses, racket contact, and replay.
export function playerBatch(parts, bones) {
  const positions = [],
    normals = [],
    colors = [],
    indices = [],
    joints = [],
    weights = [];
  const pos = v(),
    normal = v(),
    color = new T.Color();
  for (const [source, bone] of parts) {
    const relative = new T.Matrix4().copy(bone.matrixWorld).invert().multiply(source.matrixWorld);
    const normalMatrix = new T.Matrix3().getNormalMatrix(relative),
      g = source.geometry;
    const offset = positions.length / 3,
      j = bones.indexOf(bone),
      attrs = g.attributes;
    for (let i = 0; i < attrs.position.count; i++) {
      pos.fromBufferAttribute(attrs.position, i).applyMatrix4(relative);
      normal.fromBufferAttribute(attrs.normal, i).applyNormalMatrix(normalMatrix);
      color.copy(source.material.color);
      if (attrs.color) color.multiply(_batchColor.fromBufferAttribute(attrs.color, i));
      positions.push(pos.x, pos.y, pos.z);
      normals.push(normal.x, normal.y, normal.z);
      colors.push(color.r, color.g, color.b);
      joints.push(j, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    for (let i = 0; i < (g.index?.count ?? attrs.position.count); i++)
      indices.push(offset + (g.index ? g.index.getX(i) : i));
    source.layers.disable(0);
  }
  const g = new T.BufferGeometry();
  g.setIndex(indices);
  for (const [name, data] of [
    ['position', positions],
    ['normal', normals],
    ['color', colors],
  ])
    g.setAttribute(name, new T.Float32BufferAttribute(data, 3));
  g.setAttribute('skinIndex', new T.Uint16BufferAttribute(joints, 4));
  g.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4));
  const batch = new T.SkinnedMesh(g, _kitMaterial);
  batch.bind(
    new T.Skeleton(
      bones,
      bones.map(() => new T.Matrix4()),
    ),
    new T.Matrix4(),
  );
  batch.frustumCulled = false;
  batch.castShadow = true;
  return batch;
}
export const _batchColor = new T.Color(),
  _kitMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 });
export function batchPlayer(p) {
  if (p.drawRevision === p.kitRevision) return;
  p.drawRevision = p.kitRevision;
  for (const batch of p.batches || []) {
    batch.removeFromParent();
    batch.skeleton.dispose();
    batch.geometry.dispose();
  }
  p.root.updateWorldMatrix(true, true);
  const bones = [
    p.pelvisRig,
    p.upperBody,
    p.head,
    ...p.legs.flatMap(l => [l.hip, l.knee, l.shoe]),
    ...p.arms.flatMap(a => [a, a.userData.elbow]),
    p.racket,
  ];
  const head = [],
    body = [];
  function collect(obj, bone, isHead) {
    if (obj.isSkinnedMesh || (!obj.visible && obj !== p.head)) return;
    const replaced = p.motion?.baseParts.has(obj);
    if (replaced) obj.layers.disable(0);
    if (bones.includes(obj)) bone = obj;
    isHead ||= obj === p.head;
    if (obj.isMesh && obj.material.isMeshStandardMaterial && !obj.material.map && !replaced)
      (isHead ? head : body).push([obj, bone]);
    for (const child of obj.children) collect(child, bone, isHead);
  }
  collect(p.pelvisRig, p.pelvisRig, false);
  p.batches = [playerBatch(body, bones), playerBatch(head, bones)];
  p.root.add(p.batches[0]);
  p.head.add(p.batches[1]);
}
export function portraitPart(part) {
  if (part.isSkinnedMesh) return null;
  const copy = part.clone(false);
  copy.layers.enable(0);
  for (const child of part.children) {
    const sub = portraitPart(child);
    if (sub) copy.add(sub);
  }
  return copy;
}
// 片段時間與遊戲時間分離；未來揮拍素材以原始影格標示接觸點。
export const FOLLOW_RATE = 1.5;
export function captureTime(progress, duration, marker, start = 0, strokeDur = null, p0 = 0) {
  const t = clamp(progress, 0, 1);
  if (!marker) return t * duration;
  const hit = marker.contactFrame / marker.fps;
  // start：引拍已在準備階段播到的位置（擊球時間的比例），揮拍從那裡接著播，不必把整段引拍壓進 0.15 秒。
  // p0：揮拍從哪個相位開始（前揮從接近擊球處才開始），從 start 到擊球的整段引拍都在 p0～擊球之間播完。
  if (t < CONTACT_AT) return hit * (start + (1 - start) * Math.max(0, (t - p0) / (CONTACT_AT - p0)));
  // 擊球後：給了揮拍時間就以接近真實的速度播隨揮（1.5 倍），揮拍結束後由 MotionPlayer 的 tail 接著播完並淡出。
  if (strokeDur) return Math.min(duration, hit + (t - CONTACT_AT) * strokeDur * FOLLOW_RATE);
  return hit + ((duration - hit) * (t - CONTACT_AT)) / (1 - CONTACT_AT);
}
// The authored GLB keeps editable materials. Combine its rigidly weighted body
// surfaces once in bind space, then share the geometry across all four clones.
export function mergeMotionBody(scene, mergeGeometries) {
  const parts = [];
  scene.traverse(o => {
    if (o.isSkinnedMesh && o.material.name !== 'Face') parts.push(o);
  });
  const geometries = parts.map(part => {
    const g = part.geometry.clone(),
      role = part.material.name;
    const slot = role === 'Skin' ? 1 : role === 'Team' || role === 'Jersey' ? 2 : 0;
    g.setAttribute(
      'kitSlot',
      new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(slot), 1),
    );
    return g;
  });
  const merged = mergeGeometries(geometries);
  if (!merged) throw Error('Incompatible player mesh attributes');
  parts[0].geometry = merged;
  parts[0].material = mat(0xffffff);
  parts[0].material.name = 'Body';
  for (const part of parts.slice(1)) part.removeFromParent();
  for (const g of geometries) g.dispose();
}
export const strokeClips = [
  'overhead-clear',
  'overhead-smash',
  'overhead-drop',
  'lift-fh',
  'lift-bh',
  'net-fh',
  'net-bh',
  'serve-high',
  'serve-low',
  'net-kill',
  'dive',
];
export function selectStrokeClip(kind, height, z, backhand) {
  const hand = backhand ? 'bh' : 'fh';
  if (kind === 'highServe') return 'serve-high';
  if (kind === 'lowServe') return 'serve-low';
  if (kind === 'kill') return 'net-kill';
  if (kind === 'drop' && Math.abs(z) <= 3) return 'net-' + hand;
  if (!['clear', 'smash', 'drop'].includes(kind)) return null;
  // Side drives use the nearer of the overhead and underhand contact heights.
  if (height < 1.25) return 'lift-' + hand;
  return 'overhead-' + kind;
}
export class MotionPlayer {
  constructor(player, game, rig, clips, runSpeed, optional) {
    this.player = player;
    this.game = game;
    this.mixer = new T.AnimationMixer(rig);
    this.actions = new Map();
    this.runSpeed = runSpeed;
    for (const clip of clips) {
      const action = this.mixer.clipAction(clip);
      if (['lunge', 'split-step'].includes(clip.name)) {
        action.paused = true;
        action.loop = T.LoopOnce;
        action.clampWhenFinished = true;
      }
      action.setEffectiveWeight(clip.name === 'idle' ? 1 : 0).play();
      this.actions.set(clip.name, action);
    }
    const targets = {
      Pelvis: player.pelvisRig,
      Chest: player.chest,
      UpperBody: player.upperBody,
      Head: player.head,
      Shirt: player.shirt,
    };
    this.links = [];
    this.strokeClips = new Map();
    this.strokeSample = null;
    this.grip = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), -1.6);
    this.headBase = new T.Quaternion();
    this.upperRest = player.upperBody.position.clone();
    this.liftFrame = {
      active: false,
      upper: new T.Quaternion(),
      position: v(),
      arms: player.arms.map(() => new T.Quaternion()),
      rotation: new T.Quaternion(),
      direction: v(),
      axis: v(1, 0, 0),
    };
    for (const [i, side] of ['L', 'R'].entries()) {
      const l = player.legs[i],
        arm = player.arms[i];
      for (const [suffix, node] of Object.entries({
        Hip: l.hip,
        Knee: l.knee,
        Foot: l.shoe,
        Toe: l.toe,
        Arm: arm,
        Elbow: arm.userData.elbow,
      })) {
        const name = side + suffix;
        targets[name] = node;
        this.links.push({ source: rig.getObjectByName(name), node, leg: !['Arm', 'Elbow'].includes(suffix) });
      }
    }
    for (const { clip, marker } of optional) {
      const tracks = [],
        pelvis = {};
      for (const track of clip.tracks) {
        const [name, property] = track.name.split('.');
        if (name === 'Pelvis' && property === 'quaternion') pelvis.rot = track.createInterpolant();
        if (name === 'Pelvis' && property === 'position') pelvis.pos = track.createInterpolant();
        const node = name === 'RHand' ? player.racket : targets[name];
        if (node && property === 'quaternion' && name !== 'Pelvis' && name !== 'Shirt') {
          tracks.push({ name, node, curve: track.createInterpolant(), leg: /^[LR](Hip|Knee|Foot|Toe)$/.test(name) });
        }
      }
      if (['RArm', 'RElbow', 'RHand'].every(name => tracks.some(t => t.name === name)))
        this.strokeClips.set(clip.name, {
          clip,
          marker,
          tracks,
          time: 0,
          pelvis: pelvis.rot && pelvis.pos ? pelvis : null,
        });
    }
    this.hips = rig.getObjectByName('Pelvis');
    this.chest = rig.getObjectByName('Chest');
    const surfaces = [];
    rig.traverse(o => {
      if (o.isSkinnedMesh) surfaces.push(o);
    });
    if (!surfaces.length || this.links.some(l => !l.source) || !this.hips || !this.chest)
      throw Error('Incomplete player rig');
    this.baseParts = new Set();
    const mark = o => {
      if (o === player.skirt || o === player.racket) return;
      if (o === player.head) {
        this.baseParts.add(player.face);
        return;
      }
      if (o.isMesh && o.material.isMeshStandardMaterial && !o.material.map) this.baseParts.add(o);
      for (const c of o.children) if (!c.isSkinnedMesh) mark(c);
    };
    mark(player.pelvisRig);
    this.skin = player.skinMaterial.clone();
    this.skin.vertexColors = true;
    const body = mat(0xffffff);
    body.vertexColors = true;
    const teamTone = new T.Color(player.teamColor);
    body.onBeforeCompile = shader => {
      shader.uniforms.skinTone = { value: this.skin.color };
      shader.uniforms.teamTone = { value: teamTone };
      shader.vertexShader =
        'attribute float kitSlot;\nuniform vec3 skinTone, teamTone;\n' +
        shader.vertexShader.replace(
          '#include <color_vertex>',
          '#include <color_vertex>\nvColor.rgb *= kitSlot > 1.5 ? teamTone : (kitSlot > 0.5 ? skinTone : vec3(1.0));',
        );
    };
    // 所有材質面共用一份骨矩陣。比賽與回放仍指向同一組實際關節。
    const skeleton = surfaces[0].skeleton;
    const bones = skeleton.bones.map(b => targets[b.name]);
    if (bones.some(b => !b)) throw Error('Unknown skin joint');
    skeleton.bones = bones;
    for (const surface of surfaces) {
      const role = surface.material.name;
      surface.material = role === 'Face' ? this.skin : body;
      surface.frustumCulled = false;
      surface.castShadow = true;
      surface.bind(skeleton, new T.Matrix4());
      (role === 'Face' ? player.head : player.root).add(surface);
    }
    this.turn = new T.Quaternion();
    this.inverseTurn = new T.Quaternion();
    this.rotation = new T.Quaternion();
    this.blend = 1;
    this.posed = false;
    this.state = 'idle';
    player.drawRevision = -1;
    // 實拍腿部動作的權重：往前快跑＝1（實拍跑步），側移、後退、慢速調整＝0（程序化步伐）。
    this.legMocap = 1;
    player.footwork = new Footwork(player);
    // 持拍準備姿勢：拍頭舉到頭部高度、在持拍側，非持拍手在身前張開保持平衡（取代實拍待機與側移時垂下的手）。
    const e = (x, y, z) => new T.Quaternion().setFromEuler(new T.Euler(x, y, z));
    this.carry = 0;
    this.carryPose = [
      [player.arms[1], e(0.5, -0.3, 0.5)],
      [player.arms[1].userData.elbow, e(1.25, 0, 0)],
      [player.racket, e(-2.1, 0.3, 0)],
      [player.arms[0], e(0.4, 0, -0.5)],
      [player.arms[0].userData.elbow, e(1.0, 0, 0)],
    ];
  }
  reset() {
    this.restoreLiftFrame();
    this.releaseStroke();
    this.blend = 1;
    this.state = 'idle';
    this.legMocap = 1;
    this.tail = null;
    this.fade = null;
    this.lastStroke = null;
    this.takeOver = false;
    this.grounded = undefined;
    for (const { inertia } of this.blends || []) inertia.clear();
    this.player.footwork?.reset();
    for (const [name, action] of this.actions) {
      action.time = 0;
      action.setEffectiveWeight(name === 'idle' ? 1 : 0);
    }
  }
  restoreLiftFrame() {
    const f = this.liftFrame;
    if (!f.active) return;
    const p = this.player;
    p.upperBody.quaternion.copy(f.upper);
    p.upperBody.position.copy(f.position);
    p.arms.forEach((arm, i) => arm.quaternion.copy(f.arms[i]));
    f.active = false;
  }
  /** 正手挑球時軀幹要往回扶正幾弧度（前傾最多 45 度）。 */
  liftAngle() {
    // 隨揮淡出（tail）期間也要修正，否則揮拍計時結束那一幀修正突然消失，手臂會跳。
    if ((this.strokeSample ?? this.tailSample)?.clip.name !== 'lift-fh') return 0;
    const p = this.player,
      f = this.liftFrame;
    const vertical = f.direction
      .copy(_up)
      .applyQuaternion(f.rotation.copy(p.chest.quaternion).multiply(p.upperBody.quaternion).invert());
    // Rotate about the line joining the shoulders. Lateral lean stays captured.
    const pitch = Math.atan2(vertical.z, vertical.y);
    const limit = Math.acos(Math.min(1, Math.SQRT1_2 / Math.hypot(vertical.y, vertical.z)));
    return Math.max(0, pitch - limit);
  }
  correctLiftTorso(previousAngle) {
    if ((this.strokeSample ?? this.tailSample)?.clip.name !== 'lift-fh') return;
    const p = this.player,
      f = this.liftFrame,
      upper = p.upperBody,
      angle = previousAngle ?? this.liftAngle();
    if (angle === 0) return;
    f.active = true;
    f.upper.copy(upper.quaternion);
    f.position.copy(upper.position);
    f.angle = angle;
    upper.quaternion.multiply(f.rotation.setFromAxisAngle(f.axis, angle));
    const shoulder = p.arms[1].position;
    upper.position
      .add(f.direction.copy(shoulder).applyQuaternion(f.upper))
      .sub(f.direction.copy(shoulder).applyQuaternion(upper.quaternion));
    f.rotation.invert();
    p.arms.forEach((arm, i) => {
      f.arms[i].copy(arm.quaternion);
      arm.quaternion.premultiply(f.rotation);
    });
  }
  releaseStroke() {
    if (this.strokeSample) {
      this.player.upperBody.quaternion.identity();
      this.player.upperBody.position.copy(this.upperRest);
      this.player.head.quaternion.copy(this.headBase);
      this.strokeSample = null;
    }
  }
  sampleStroke(sample, speed, legWeight = null) {
    const p = this.player;
    this.strokeSample = sample;
    this.headBase.copy(p.head.quaternion);
    // 揮拍片段一開始就全權播放，和前一個動作的差距由 blendMotion 平滑收掉；結束後由 tail 繼續播隨揮再淡出。
    const fromPrep = p.prepClip === 'over' ? sample.clip.name.startsWith('overhead-') : sample.clip.name === p.prepClip;
    sample.time = captureTime(
      1 - p.stroke / p.strokeDur,
      sample.clip.duration,
      sample.marker,
      fromPrep || p.strokeP0 ? Math.max(p.strokeStart || 0, p.strokeP0 ? 0.55 : 0) : 0,
      p.strokeDur,
      p.strokeP0 || 0,
    );
    // 站定才用實拍的腿；整個揮拍只在開始時決定一次，中途減速時腿不會突然換動作。
    if (p.blendStroke || sample !== this.lastStroke)
      this.strokeLegs = speed < 0.3 && sample.clip.name.startsWith('overhead-') ? 0.5 : 0;
    const legs = legWeight ?? this.strokeLegs;
    this.tail = { sample, time: sample.time, age: 0, legs };
    for (const { name, node, curve, leg } of sample.tracks) {
      if (leg && !legs) continue;
      this.rotation.fromArray(curve.evaluate(sample.time));
      if (name === 'RHand') this.rotation.multiply(this.grip);
      node.quaternion.slerp(this.rotation, leg ? legs : 1);
      if (name === 'UpperBody') node.position.copy(this.upperRest).applyQuaternion(node.quaternion);
    }
  }
  // 飛撲：遊戲時間軸對應到實拍片段（前傾→出拍最遠→趴地→撐起），骨盆的旋轉與高度也用實拍，
  // 讓身體像真人一樣朝持拍側倒下；滑行距離、方向與時間仍由遊戲決定。
  sampleDive(sample) {
    const p = this.player,
      D = p.dive,
      t = D.t,
      m = sample.marker,
      S = T.MathUtils.smoothstep;
    // 有實拍飛撲時，遊戲的起身不再跪地，直接站起；實拍的低姿防守在最後 0.2 秒平順地站直。
    const keys = [
      [0, 0],
      [0.3, m.reachFrame],
      [0.45, m.landFrame],
      [0.8, m.riseFrame],
      [1.35, m.endFrame],
    ];
    let frame = m.endFrame;
    for (let i = 1; i < keys.length; i++)
      if (t < keys[i][0]) {
        const [t0, f0] = keys[i - 1],
          [t1, f1] = keys[i],
          u = (t - t0) / (t1 - t0);
        frame = f0 + (f1 - f0) * (i === 1 ? Math.pow(u, 1.4) : u);
        break;
      }
    const time = Math.min(sample.clip.duration, frame / m.fps),
      weight = S(t, 0, 0.1) * (1 - S(t, 1.35, 1.55));
    this.strokeSample = sample;
    this.headBase.copy(p.head.quaternion);
    sample.time = time;
    for (const { name, node, curve } of sample.tracks) {
      this.rotation.fromArray(curve.evaluate(time));
      if (name === 'RHand') this.rotation.multiply(this.grip);
      node.quaternion.slerp(this.rotation, weight);
      if (name === 'UpperBody') node.position.copy(this.upperRest).applyQuaternion(node.quaternion);
    }
    // 骨盆：實拍方向再轉到飛撲方向；遊戲骨盆的轉軸在腳下，所以要平移，讓髖部中心落在實拍高度。
    // 遊戲每幀只重設 x、y 旋轉；z（側傾）要先清掉，否則上一幀的實拍側傾會殘留，淡出時身體會翻倒。
    p.pelvisRig.rotation.z = 0;
    this.rotation
      .fromArray(sample.pelvis.rot.evaluate(time))
      .premultiply(this.turn.setFromAxisAngle(_up, D.yaw - p.model.rotation.y));
    p.pelvisRig.quaternion.slerp(this.rotation, weight);
    const height = sample.pelvis.pos.evaluate(time)[1];
    this.pivot ??= v();
    this.pivot.set(0, 0.83, 0).applyQuaternion(p.pelvisRig.quaternion);
    p.pelvisRig.position.set(-this.pivot.x * weight, (height - this.pivot.y) * weight, -this.pivot.z * weight);
    p.model.position.y *= 1 - weight;
    // 落地檢查：實拍與遊戲姿勢交接時，腳或手可能低於地面，整個人往上抬回地面。
    p.root.updateMatrixWorld(true);
    this.pivot ??= v();
    let low = Infinity;
    for (const n of [p.head, ...p.legs.flatMap(l => [l.knee, l.shoe]), ...p.arms.map(a => a.userData.elbow)])
      low = Math.min(low, n.getWorldPosition(this.pivot).y);
    if (low < 0.03) p.pelvisRig.position.y += 0.03 - low;
    this.diveShown = true;
  }
  sample(dt) {
    const p = this.player,
      speed = p.vel.length();
    this.releaseStroke();
    if (this.diveShown && !p.dive) {
      // 飛撲結束：清掉實拍骨盆留下的側傾與位移（遊戲每幀只重設 y 軸旋轉）
      this.diveShown = false;
      p.pelvisRig.rotation.x = p.pelvisRig.rotation.z = 0;
      p.pelvisRig.position.set(0, 0, 0);
      // 起身後 0.25 秒從飛撲最後一幀的姿勢交叉淡化到一般姿勢，腿不會一幀跳回站姿。
      if (this.saved) this.fade = { age: 0, dur: 0.25, pose: this.saved.map(([n, q]) => [n, q.clone()]) };
    }
    if (p.dive) {
      this.blend = 0;
      p.pelvisRig.position.y = 0;
      for (const { toe } of p.legs) toe.quaternion.identity();
      // 位移與時間仍由遊戲控制（影響能不能救到球），姿勢改用實拍。撲出瞬間手臂從持拍姿勢接過去，不先掉回程序化姿勢。
      if (p.dive.t < 0.15 && this.saved) for (const [node, q] of this.saved) node.quaternion.copy(q);
      const dive = this.strokeClips.get('dive');
      if (dive?.pelvis) this.sampleDive(dive);
      this.savePose();
      return;
    }
    // 騰空（跳起擊球、網前撲球）：高度與時間由遊戲控制；腿用墊步（跳）或弓箭步（撲）的實拍隨騰空進度播放，
    // 上半身照常走持拍、準備、隨揮、揮拍，揮拍結束時不會在空中突然變回舊姿勢。
    const airborne = p.pounce > 0 || p.jump > 0;
    if (airborne) for (const { toe } of p.legs) toe.quaternion.identity();
    const active = this.game.state === 'rally' || this.game.state === 'lesson' || p.servePrep;
    const state =
      p.jump > 0
        ? 'split-step'
        : p.pounce > 0 || p.lunge > 0
          ? 'lunge'
          : p.split > 0
            ? 'split-step'
            : speed > 0.14
              ? 'run'
              : active
                ? 'ready'
                : 'idle';
    const ease = 1 - Math.exp(-dt * (state === 'split-step' ? 48 : 22));
    this.blend += (1 - this.blend) * ease;
    this.state = state;
    // 移動方向（相對身體）：往前且夠快才用實拍跑步；側移、後退用待機的上半身＋程序化步伐，
    // 不再把往前跑的腿轉向側面或後面（膝蓋會反折、雙腳交叉）。
    const heading = p.visualYaw || 0,
      rx = p.vel.x * Math.cos(heading) - p.vel.z * Math.sin(heading);
    const rz = p.vel.x * Math.sin(heading) + p.vel.z * Math.cos(heading);
    const forward = speed > 0.05 ? -rz / speed : 1,
      S = T.MathUtils.smoothstep;
    const runW = state === 'run' ? S(forward, 0.45, 0.8) * S(speed, 1.2, 2.2) : 0;
    this.legMocap += ((state === 'run' ? runW : 1) - this.legMocap) * (1 - Math.exp(-dt * 14));
    for (const [name, action] of this.actions) {
      const goal = state === 'run' ? (name === 'run' ? runW : name === 'ready' ? 1 - runW : 0) : name === state ? 1 : 0;
      const weight = T.MathUtils.lerp(action.weight, goal, ease);
      action.setEffectiveWeight(weight < 0.0001 ? 0 : weight);
      if (name === 'run') action.timeScale = speed / this.runSpeed;
      if (name === state && action.paused) {
        const phase =
          name === 'lunge'
            ? p.pounce > 0
              ? p.pounceAge() / (p.pounceP?.total || 0.46)
              : 1 - p.lunge / 0.5
            : p.jump > 0
              ? 1 - p.jump / (p.jumpT || 0.52)
              : 1 - p.split / 0.24;
        action.time = captureTime(phase, action.getClip().duration);
      }
    }
    this.mixer.update(dt);
    const stroke =
      p.stroke && this.strokeClips.get(selectStrokeClip(p.shot, p.strokeHeight, p.strokeZ, p.strokeBackhand));
    // 發球準備直接用發球實拍片段的第一格，發球時從同一格接著播（不再從程序化姿勢跳到實拍）。
    const serveClip = p.servePrep && this.strokeClips.get(p.servePrep === 'highServe' ? 'serve-high' : 'serve-low');
    const upperFree = (!p.stroke || stroke) && (!p.servePrep || serveClip);
    // 實拍跑步的腿只小幅轉向實際位移（±43°），更斜的方向交給程序化步伐。
    const steer = state === 'run' ? T.MathUtils.clamp(Math.atan2(-rx, -rz), -0.75, 0.75) : 0;
    this.turn.setFromAxisAngle(_up, steer);
    this.inverseTurn.copy(this.turn).invert();
    const amount = this.blend;
    for (const { source, node, leg } of this.links) {
      if (!leg && !upperFree) continue;
      this.rotation.copy(source.quaternion);
      if (leg && steer) this.rotation.premultiply(this.turn).multiply(this.inverseTurn);
      node.quaternion.slerp(this.rotation, leg ? amount * this.legMocap : amount);
    }
    if (upperFree) p.chest.quaternion.slerp(this.chest.quaternion, amount);
    p.pelvisRig.position.y = airborne ? 0 : (this.hips.position.y - p.model.position.y) * amount * this.legMocap;
    // 比賽中拍子一直舉在身前；往前快跑時只舉一半，保留擺臂。弓箭步、發球準備用各自的動作。
    const carryGoal =
      !upperFree || state === 'lunge' || p.servePrep ? 0 : !active ? 0.4 : state === 'run' ? 1 - 0.45 * runW : 1;
    this.carry += (carryGoal - this.carry) * (1 - Math.exp(-dt * 10));
    if (upperFree && this.carry > 0.005)
      for (const [node, q] of this.carryPose) node.quaternion.slerp(q, this.carry * amount);
    // 高球準備：球還在空中時就播實拍引拍的前段——軀幹與持拍手取殺球片段（側身、拍頭朝上舉在頭頂），
    // 左手取高遠球片段（舉高指向球）。揮拍開始時從這裡接著播（見 Player.swing 的 strokeStart）。
    if (serveClip && !p.stroke)
      for (const { name, node, curve, leg } of serveClip.tracks) {
        if (leg || name === 'Head') continue;
        this.rotation.fromArray(curve.evaluate(0));
        if (name === 'RHand') this.rotation.multiply(this.grip);
        node.quaternion.slerp(this.rotation, (p.prepBlend || 0) * amount);
        if (name === 'UpperBody') node.position.copy(this.upperRest).applyQuaternion(node.quaternion);
      }
    // 揮拍結束後：隨揮動作照原速度播完，0.3 秒內淡回持拍姿勢（腿與頭不動）。
    this.tailSample = null;
    if (this.tail && !p.stroke && upperFree) {
      const tail = this.tail;
      tail.age += dt;
      const w = 1 - S(tail.age, 0, 0.42);
      if (w <= 0) this.tail = null;
      else {
        this.tailSample = tail.sample;
        const time = Math.min(tail.sample.clip.duration, tail.time + tail.age * FOLLOW_RATE);
        for (const { name, node, curve, leg } of tail.sample.tracks) {
          if (leg && !tail.legs) continue;
          this.rotation.fromArray(curve.evaluate(time));
          if (name === 'RHand') this.rotation.multiply(this.grip);
          node.quaternion.slerp(this.rotation, w * amount * (leg ? tail.legs : 1));
          if (name === 'UpperBody') node.position.copy(this.upperRest).applyQuaternion(node.quaternion);
        }
      }
    }
    const prepR = this.strokeClips.get('overhead-smash'),
      prepL = this.strokeClips.get('overhead-clear');
    const prepLow = p.prepClip !== 'over' && this.strokeClips.get(p.prepClip);
    if (p.prepW > 0.005 && (!p.stroke || p.swingAge < 0.06) && !p.servePrep && (prepLow || (prepR && prepL)))
      for (const [clip, f, names] of prepLow
        ? [[prepLow, p.prepF, PREP_LOW]]
        : [
            [prepR, p.prepF, PREP_R],
            [prepL, 0.2, PREP_L],
          ]) {
        const time = (clip.marker.contactFrame / clip.marker.fps) * f;
        for (const { name, node, curve } of clip.tracks) {
          if (!names.includes(name)) continue;
          this.rotation.fromArray(curve.evaluate(time));
          if (name === 'RHand') this.rotation.multiply(this.grip);
          node.quaternion.slerp(this.rotation, p.prepW * amount);
          if (name === 'UpperBody') node.position.copy(this.upperRest).applyQuaternion(node.quaternion);
        }
      }
    if (stroke) this.sampleStroke(stroke, speed, airborne ? (p.jump > 0 ? 0.45 : 1) : null);
    if (this.fade) {
      const F = this.fade;
      F.age += dt;
      const w = T.MathUtils.smoothstep(F.age, 0, F.dur);
      if (w >= 1) this.fade = null;
      else
        for (const [node, q] of F.pose) {
          this.rotation.copy(node.quaternion);
          node.quaternion.copy(q).slerp(this.rotation, w);
        }
    }
    this.blendMotion(dt, stroke || null, airborne);
    this.savePose();
  }
  /**
   * 跑動→揮拍、步伐→弓箭步／起跳：從畫面上的姿勢和轉動速度接到新動作（慣性過渡，見 armik.js）。
   * 手臂在擊球前收完；軀幹與腿離球遠，多用一點時間。
   */
  blendMotion(dt, stroke, airborne) {
    const p = this.player,
      grounded = !airborne && !(p.lunge > 0),
      newStroke = p.blendStroke || (stroke && stroke !== this.lastStroke),
      newStep = this.grounded !== undefined && grounded !== this.grounded,
      takeOver = this.takeOver;
    this.blends ??= p.shownJoints.map(node => ({
      node,
      leg: p.legs.some(l => [l.hip, l.knee, l.shoe, l.toe].includes(node)),
      torso: [p.chest, p.upperBody, p.head].includes(node),
      inertia: new Inertia(),
    }));
    if (newStroke) this.armRate = T.MathUtils.clamp(4.5 / Math.max(0.05, p.whip?.lead || 0), 16, 56);
    p.blendStroke = this.takeOver = false;
    this.lastStroke = stroke;
    this.grounded = grounded;
    this.legsBlending = false;
    this.blends.forEach(({ node, leg, torso, inertia }, i) => {
      const from = p.shown?.[i];
      if (from && (newStroke || takeOver || (newStep && leg))) {
        const gap = 2 * Math.acos(Math.min(1, Math.abs(from.q.dot(node.quaternion)))),
          own = Math.hypot(...from.v) * dt * 1.5 + 0.04;
        // 本來就接得上的關節不必過渡，踩地的腳才不會被帶著滑動。
        if (gap > own || inertia.active) inertia.start(from.q, node.quaternion, from.v);
      }
      if (!inertia.active) return;
      inertia.apply(node.quaternion, dt, leg ? 20 : torso ? 28 : this.armRate || 20);
      if (leg) this.legsBlending = true;
      if (node === p.upperBody) node.position.copy(this.upperRest).applyQuaternion(node.quaternion);
    });
  }
  // 記下這一幀實際顯示的姿勢：飛撲起撲時從這裡淡入、起身時從這裡淡出。
  savePose() {
    const p = this.player;
    this.saved ??= [
      p.chest,
      p.upperBody,
      ...p.arms,
      ...p.arms.map(a => a.userData.elbow),
      p.racket,
      ...p.legs.flatMap(l => [l.hip, l.knee, l.shoe]),
    ].map(n => [n, new T.Quaternion()]);
    for (const [node, q] of this.saved) q.copy(node.quaternion);
  }
}
export async function loadMotionPlayers(game) {
  try {
    const [{ GLTFLoader }, { clone }, { mergeGeometries }] = await Promise.all([
      import('GLTFLoader'),
      import('SkeletonUtils'),
      import('../../assets/utils/BufferGeometryUtils.js'),
    ]);
    const loader = new GLTFLoader();
    loader.register(parser => ({
      name: 'OptionalStrokeClips',
      beforeRoot() {
        for (const [index, def] of (parser.json.animations || []).entries()) {
          if (!strokeClips.includes(def.name)) continue;
          const clip = Promise.resolve()
            .then(() => parser.loadAnimation(index))
            .catch(error => {
              console.warn('無法讀取揮拍片段', def.name, error);
              return new T.AnimationClip(def.name, 0, []);
            });
          parser.cache.add('animation:' + index, clip);
        }
      },
    }));
    const asset = await loader.loadAsync('./assets/models/player.glb');
    const names = ['idle', 'ready', 'run', 'split-step', 'lunge'];
    const clips = names.map(name => asset.animations.find(clip => clip.name === name));
    const run = asset.parser.json.animations.find(clip => clip.name === 'run')?.extras?.metresPerSecond;
    if (clips.some(clip => !clip) || !(run > 0)) throw Error('Incomplete phase-one clips');
    mergeMotionBody(asset.scene, mergeGeometries);
    const metadata = new Map(asset.parser.json.animations.map(a => [a.name, a.extras]));
    const optional = [];
    for (const clip of asset.animations) {
      if (!strokeClips.includes(clip.name)) continue;
      const marker = metadata.get(clip.name);
      if (
        Number.isInteger(marker?.contactFrame) &&
        marker.contactFrame > 0 &&
        Number.isFinite(marker.fps) &&
        marker.fps > 0 &&
        marker.contactFrame / marker.fps < clip.duration
      )
        optional.push({ clip, marker });
    }
    for (const team of game.match.roster)
      for (const p of team) {
        p.motion = new MotionPlayer(p, game, clone(asset.scene), clips, run, optional);
        p.watch = game.match.ball.model;
      }
    return true;
  } catch (error) {
    console.warn('球員動捕素材未載入，使用原有骨架動畫。', error);
    return false;
  }
}
export class Player {
  constructor(scene, z, color) {
    this.root = new T.Group();
    scene.add(this.root);
    this.root.position.z = z;
    this.model = new T.Group();
    this.root.add(this.model);
    if (z < 0) this.model.rotation.y = Math.PI;
    const skin = mat(0xce946d),
      kit = mat(color),
      dark = mat(0x19303e),
      white = mat(0xeaf2ed);
    this.side = Math.sign(z);
    const joint = (parent, x, y, z) => {
      const g = new T.Bone();
      parent.add(g);
      g.position.set(x, y, z);
      return g;
    };
    this.pelvisRig = joint(this.model, 0, 0, 0);
    this.chest = joint(this.pelvisRig, 0, 0.9, 0);
    this.upperBody = joint(this.chest, 0, -0.9, 0);
    // 截面沿兩個關節之間的軸線排列，粗細隨肌肉與衣料改變。
    const limb = (parent, end, sections, material) => {
      const length = end.length();
      const outline = sections.map(([fraction, radius]) => new T.Vector2(radius, (1 - fraction) * length));
      const part = mesh(parent, new T.LatheGeometry(outline.reverse(), 14), material, end.x, end.y, end.z);
      part.quaternion.setFromUnitVectors(v(0, 1, 0), end.clone().normalize().negate());
      return part;
    };
    // 以腰、胸、肩與領口的截面塑形，球衣背號會隨軀幹轉動。
    const profile = [
      [0.15, 0.9],
      [0.183, 0.96],
      [0.18, 1.04],
      [0.223, 1.2],
      [0.249, 1.32],
      [0.22, 1.38],
      [0.106, 1.425],
    ];
    const shirt = new T.LatheGeometry(
      profile.map(([r, y]) => new T.Vector2(r, y)),
      32,
    );
    const shades = [],
      teamTone = new T.Color(color),
      panel = teamTone.clone().multiplyScalar(0.5);
    const shoulderTone = teamTone.clone().lerp(new T.Color(0xffffff), 0.2);
    const fabric = new T.Color(),
      positions = shirt.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i),
        y = positions.getY(i),
        z = positions.getZ(i);
      fabric.copy(Math.abs(x) > Math.abs(z) * 1.7 ? panel : teamTone);
      if (y > 1.32 + x * 0.23) fabric.lerp(shoulderTone, 0.8);
      shades.push(fabric.r, fabric.g, fabric.b);
    }
    shirt.setAttribute('color', new T.Float32BufferAttribute(shades, 3));
    const body = mesh(this.upperBody, shirt, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 }));
    this.shirt = body;
    body.scale.z = 0.72;
    mesh(this.upperBody, new T.CylinderGeometry(0.088, 0.096, 0.13, 12), skin, 0, 1.45, 0);
    mesh(this.pelvisRig, new T.CapsuleGeometry(0.17, 0.12, 5, 14), dark, 0, 0.84, 0).scale.x = 1.2;
    this.head = joint(this.upperBody, 0, 1.62, -0.035);
    this.face = mesh(this.head, new T.SphereGeometry(0.173, 20, 16), skin);
    this.skinMaterial = skin;
    this.hairMaterial = mat(0x282127);
    this.haircut = new T.Group();
    this.head.add(this.haircut);
    const number = { [0x248cf4]: '07', [0x20d8bc]: '12', [0xf55747]: '09', [0xf99561]: '18' }[color];
    const jersey = lettering(this.upperBody, number, 0.26, 0.16);
    jersey.position.set(0, 1.24, 0.174);
    const collar = mesh(this.upperBody, new T.TorusGeometry(0.105, 0.018, 6, 18), white, 0, 1.43, -0.015);
    collar.rotation.x = Math.PI / 2;
    for (const eye of [-1, 1]) {
      mesh(this.head, new T.SphereGeometry(0.016, 8, 6), dark, eye * 0.068, 0.015, -0.159);
      const brow = mesh(this.head, hairLock, this.hairMaterial, eye * 0.066, 0.046, -0.155);
      brow.scale.set(0.032, 0.007, 0.009);
      brow.rotation.z = eye * 0.1;
    }
    const lip = mat(0x88574c);
    for (const side of [-1, 1]) bar(this.head, v(0, -0.068, -0.159), v(side * 0.034, -0.063, -0.157), 0.0045, lip);
    mesh(this.head, new T.SphereGeometry(0.035, 8, 6), skin, 0, -0.016, -0.177);
    for (const side of [-1, 1]) {
      const ear = mesh(this.head, new T.SphereGeometry(0.039, 8, 6), skin, side * 0.163, -0.008, 0.005);
      ear.scale.set(0.5, 1, 0.72);
      bar(this.upperBody, v(side * 0.211, 1.35, 0.082), v(side * 0.16, 1.04, 0.075), 0.015, white);
    }
    const hem = [
      [0.139, 0.72],
      [0.216, 0.74],
      [0.198, 0.82],
      [0.176, 0.93],
      [0.17, 0.95],
    ];
    this.skirt = mesh(
      this.pelvisRig,
      new T.LatheGeometry(
        hem.map(([r, y]) => new T.Vector2(r, y)),
        24,
      ),
      dark,
    );
    this.skirt.scale.z = 0.87;
    this.setAppearance(avatarPresets[{ '07': 0, 12: 3, '09': 2, 18: 5 }[number] ?? 0]);
    // 髖、膝分別轉動，使承重腳和擺動腳能採取不同姿勢。
    this.legs = [];
    this.arms = [];
    for (const side of [-1, 1]) {
      const hip = joint(this.pelvisRig, side * 0.15, 0.83, 0),
        knee = joint(hip, 0, -0.4, 0);
      const thigh = v(0, -0.4, 0),
        shin = v(0, -0.35, 0);
      limb(
        hip,
        thigh,
        [
          [0, 0.064],
          [0.21, 0.095],
          [0.55, 0.087],
          [0.87, 0.065],
          [1, 0.056],
        ],
        skin,
      );
      limb(
        hip,
        thigh,
        [
          [0, 0.087],
          [0.16, 0.112],
          [0.52, 0.105],
          [0.58, 0.098],
          [0.59, 0.084],
        ],
        dark,
      );
      limb(
        knee,
        shin,
        [
          [0, 0.056],
          [0.22, 0.069],
          [0.38, 0.072],
          [0.72, 0.045],
          [1, 0.042],
        ],
        skin,
      );
      const shoe = joint(knee, 0, -0.35, 0);
      const upper = mesh(shoe, new T.SphereGeometry(0.105, 12, 8), white, 0, 0, -0.045);
      upper.scale.set(0.85, 0.6, 1.5);
      mesh(upper, new T.SphereGeometry(0.105, 12, 8), kit, 0, -0.036, -0.004).scale.set(1, 0.5, 1.02);
      limb(
        knee,
        shin,
        [
          [0.6, 0.057],
          [0.63, 0.059],
          [0.76, 0.052],
          [1, 0.047],
        ],
        white,
      );
      const heel = mesh(upper, new T.SphereGeometry(0.09, 12, 8), kit, 0, 0.006, 0.047);
      heel.scale.set(0.89, 0.84, 0.57);
      this.legs.push({ hip, knee, shoe, toe: joint(shoe, 0, -0.04, -0.09) });
      const shoulder = joint(this.upperBody, side * 0.235, 1.36, 0),
        elbow = joint(shoulder, side * 0.065, -0.23, 0);
      limb(
        shoulder,
        elbow.position,
        [
          [0, 0.058],
          [0.24, 0.078],
          [0.58, 0.07],
          [1, 0.046],
        ],
        skin,
      );
      limb(
        shoulder,
        elbow.position,
        [
          [-0.18, 0.014],
          [-0.1, 0.054],
          [0.08, 0.082],
          [0.4, 0.079],
          [0.54, 0.076],
          [0.56, 0.067],
        ],
        kit,
      );
      const wrist = v(0, -0.17, -0.12);
      limb(
        elbow,
        wrist,
        [
          [0, 0.047],
          [0.22, 0.056],
          [0.55, 0.047],
          [1, 0.033],
        ],
        skin,
      );
      mesh(elbow, new T.SphereGeometry(0.045, 12, 8), skin, wrist.x, wrist.y, wrist.z).scale.set(0.84, 1.14, 1);
      elbow.rotation.x = 0.55;
      bar(elbow, v(0, -0.123, -0.087), v(0, -0.149, -0.105), 0.058, white);
      this.arms.push(shoulder);
      shoulder.userData.elbow = elbow;
      if (side === 1) {
        this.racket = joint(elbow, 0, -0.17, -0.12);
        this.racket.rotation.x = -1.6;
      }
    }
    for (let i = 0; i < 4; i++) {
      const finger = mesh(this.racket, hairLock, skin, -0.006, (i - 1.5) * 0.012, -0.016);
      finger.scale.set(0.024, 0.008, 0.012);
    }
    const thumb = mesh(this.racket, hairLock, skin, 0.016, 0.014, 0.012);
    thumb.scale.set(0.012, 0.024, 0.012);
    thumb.rotation.z = 0.55;
    bar(this.racket, v(0, -0.046, 0), v(0, 0.115, 0), 0.021, dark);
    bar(this.racket, v(0, 0.115, 0), v(0, 0.36, 0), 0.009, white);
    const frame = mesh(this.racket, new T.TorusGeometry(0.14, 0.012, 8, 40), kit, 0, 0.54, 0);
    frame.scale.y = 1.35;
    const strings = [];
    for (let i = -5; i <= 5; i++) {
      const k = i * 0.024,
        h = Math.sqrt(0.14 ** 2 - k * k);
      strings.push(k, 0.54 - 1.35 * h, 0, k, 0.54 + 1.35 * h, 0, -h, 0.54 + k * 1.35, 0, h, 0.54 + k * 1.35, 0);
    }
    const stringBed = new T.BufferGeometry();
    stringBed.setAttribute('position', new T.Float32BufferAttribute(strings, 3));
    this.racket.add(
      new T.LineSegments(stringBed, new T.LineBasicMaterial({ color: 0xe6ece4, transparent: true, opacity: 0.75 })),
    );
    this.flash = mesh(
      this.racket,
      new T.RingGeometry(0.07, 0.125, 28),
      new T.MeshBasicMaterial({ color: 0xffecac, transparent: true, depthWrite: false, side: T.DoubleSide }),
      0,
      0.54,
      0.005,
    );
    this.flash.visible = false;
    const shadow = mesh(
      this.root,
      new T.CircleGeometry(0.35, 32),
      new T.MeshBasicMaterial({ color: 0x14251c, transparent: true, opacity: 0.33 }),
      0,
      0.012,
      0,
    );
    shadow.rotation.x = -Math.PI / 2;
    this.contactShadow = shadow;
    this.vel = v();
    this.phase = 0;
    this.target = null;
    this.teamColor = color;
    this.held = [this.arms[1], this.arms[1].userData.elbow, this.racket];
    this.hitChain = [this.chest, this.upperBody, ...this.held];
    this.shownJoints = [
      ...this.hitChain,
      this.head,
      this.arms[0],
      this.arms[0].userData.elbow,
      ...this.legs.flatMap(l => [l.hip, l.knee, l.shoe, l.toe]),
    ];
    this.recordedBones = [
      this.model,
      this.pelvisRig,
      this.chest,
      this.upperBody,
      this.head,
      ...this.legs.flatMap(l => [l.hip, l.knee, l.shoe, l.toe]),
      ...this.arms.flatMap(a => [a, a.userData.elbow]),
      this.racket,
    ];
  }
  setAppearance(look) {
    this.kitRevision = (this.kitRevision || 0) + 1;
    if (this.motion) this.motion.skin.color.set(look.skin);
    this.skinMaterial.color.set(look.skin);
    this.hairMaterial.color.set(look.hair);
    const female = look.gender === 'female';
    this.skirt.visible = female;
    this.head.scale.set(female ? 0.94 : 1, female ? 1.025 : 1, 1);
    this.shirt.scale.x = female ? 0.94 : 1;
    if (this.hairStyle === look.style) return;
    this.hairStyle = look.style;
    this.haircut.clear();
    const lock = (x, y, z, w, h, d, tilt = 0) => {
      const part = mesh(this.haircut, hairLock, this.hairMaterial, x, y, z);
      part.scale.set(w, h, d);
      part.rotation.z = tilt;
      return part;
    };
    const cap = mesh(this.haircut, hairCap, this.hairMaterial, 0, 0.01, 0);
    cap.rotation.x = 0.22;
    if (look.style === 'sweep') {
      lock(-0.027, 0.118, -0.092, 0.14, 0.059, 0.094, -0.32);
      lock(0.087, 0.109, -0.063, 0.073, 0.05, 0.084, 0.42);
    } else if (look.style === 'curls') {
      for (let row = 0; row < 2; row++) {
        const count = row ? 6 : 10,
          r = row ? 0.079 : 0.135;
        for (let i = 0; i < count; i++) {
          const a = ((i + 0.35 * row) * 2 * Math.PI) / count;
          lock(r * Math.sin(a), row ? 0.166 : 0.104, r * Math.cos(a), 0.058, 0.055, 0.061);
        }
      }
      lock(0, 0.182, 0, 0.069, 0.048, 0.072);
    } else if (look.style === 'bob') {
      lock(0, 0.003, 0.083, 0.171, 0.145, 0.114);
      for (const side of [-1, 1]) lock(side * 0.14, 0.004, -0.014, 0.049, 0.14, 0.09, -side * 0.09);
      lock(-0.04, 0.107, -0.105, 0.115, 0.046, 0.069, -0.23);
    } else if (look.style === 'pony') {
      lock(0, 0.114, 0.142, 0.066, 0.067, 0.065);
      lock(0, 0.016, 0.197, 0.067, 0.137, 0.066).rotation.x = -0.28;
    } else if (look.style === 'bun') {
      lock(0, 0.163, 0.104, 0.094, 0.092, 0.088);
    }
  }
  reset(z, x = 0) {
    // 發球前會把球員排回站位；本來就站在那裡的人從畫面上的姿勢接過去，不跳回待機姿勢。
    const at = this.root.position,
      stay =
        this.shown &&
        !this.stroke &&
        !this.motion?.tail &&
        !this.dive &&
        !this.jump &&
        !this.pounce &&
        Math.hypot(at.x - x, at.z - z) < 0.25,
      shown = stay ? this.shown.map(({ q }) => ({ q: q.clone(), v: [0, 0, 0] })) : null;
    this.motion?.reset();
    this.whip = null;
    this.shown = this.armSolution = this.follow = this.aimed = this.clearance = null;
    this.blendStroke = false;
    this.rise = 0;
    this.visualYaw = this.side < 0 ? Math.PI : 0;
    this.servePrep = null;
    this.prepBlend = 0;
    this.expect = null;
    this.prepW = 0;
    this.prepF = 0.1;
    this.prepClip = 'over';
    this.strokeStart = 0;
    this.swingAge = 0;
    this.root.position.set(x, 0, z);
    this.vel.set(0, 0, 0);
    this.target = null;
    this.phase = 0;
    this.stroke = 0;
    this.split = 0;
    this.jump = 0;
    this.lunge = 0;
    this.pounce = 0;
    this.pounceMode = null;
    this.dive = null;
    this.pelvisRig.rotation.x = 0;
    this.contactTarget = null;
    this.footAnchors = [null, null];
    this.pose(0);
    if (shown && this.motion) {
      this.shown = shown;
      this.armPrev = this.held.map(j => shown[this.shownJoints.indexOf(j)].q.clone());
      this.motion.takeOver = true;
    }
  }
  // 低而前方、或需大幅伸展的球以弓箭步上前（持拍腳在前）。
  lowFront(point) {
    const d = point.clone().sub(this.root.position),
      forward = -d.z * this.side;
    return point.y < 1.15 && (forward > 0.35 || Math.hypot(d.x, d.z) > 0.72);
  }
  startJump(h = 0.33) {
    if ((this.jump || 0) > 0) return;
    this.jumpT = 2 * Math.sqrt((2 * h) / 9.81);
    this.jump = this.jumpT;
    this.footAnchors = [null, null];
  }
  // 網前撲殺：後腳蹬地向網前撲出（約 1.7 m/s），離地約 15 cm、滯空 0.28 s，持拍腳先落地屈膝緩衝。
  // 撲有兩種：kill＝網前撲殺（向網前撲出約 1.7 m/s、離地約 15 cm、滯空 0.28 s）；
  // dive＝撲救（往球的方向低撲約 2.6 m/s、手臂多搆約 40 cm，落地後 0.5 秒內移動變慢，代價是回位慢）。
  startPounce(toward = null, mode = 'kill') {
    if (mode === 'dive') {
      this.startDive(toward);
      return;
    }
    if (this.pounce > 0 || this.jump > 0 || this.dive) return;
    const P =
      mode === 'dive' ? { total: 0.75, air: 0.22, h: 0.06, push: 2.6 } : { total: 0.46, air: 0.28, h: 0.15, push: 1.7 };
    this.pounceMode = mode;
    this.pounceP = P;
    this.pounce = P.total;
    const d = toward ? toward.clone().sub(this.root.position).setY(0) : v();
    if (d.lengthSq() < 0.01) d.set(0, 0, -this.side);
    d.normalize();
    if (mode === 'kill' && d.z * this.side > -0.3) {
      d.z = -0.3 * this.side;
      d.normalize();
    }
    this.pounceDir = d.clone();
    this.vel.addScaledVector(d, P.push).clampLength(0, 5.2);
    this.footAnchors = [null, null];
  }
  pounceAge() {
    return (this.pounceP?.total || 0) - (this.pounce || 0);
  }
  pounceHeight() {
    const P = this.pounceP,
      e = this.pounceAge();
    return this.pounce > 0 && P && e < P.air ? P.h * Math.sin((Math.PI * e) / P.air) : 0;
  }
  // 飛撲救球（倒地）：蹬地後身體前傾到接近水平飛出（含滑行共約 2 m）、騰空約 0.3 秒，胸腹著地滑行，
  // 0.85 秒起撐地跪起、1.55 秒站回。整段無法移動或做其他動作，這是飛撲的代價。
  startDive(toward = null) {
    if (this.dive) return;
    const d = toward ? toward.clone().sub(this.root.position).setY(0) : v();
    if (d.lengthSq() < 0.01) d.set(0, 0, -this.side);
    d.normalize();
    this.dive = { t: 0, dir: d, yaw: Math.atan2(-d.x, -d.z) };
    this.faceSide = null;
    this.pounce = 0;
    this.jump = 0;
    this.lunge = 0;
    this.target = null;
    this.footAnchors = [null, null];
  }
  diving() {
    return !!this.dive;
  }
  // 可擊球窗口：離地後到剛著地滑行時，拍子在身體前方 0～2.1 m 的低空掃過。
  diveReach() {
    return this.dive && this.dive.t > 0.08 && this.dive.t < 0.62 ? this.dive : null;
  }
  jumpHeight() {
    const t = this.jump || 0;
    return Math.max(0, 4.905 * t * ((this.jumpT || 0.52) - t)) + this.pounceHeight();
  }
  prepare() {
    this.split = 0.24;
  }
  contactReach(point) {
    const delta = point.clone().sub(this.root.position);
    const localX = delta.x * this.side;
    const forward = -delta.z * this.side;
    const shoulder = v(0.235, 1.24, 0);
    return (
      (v(localX, delta.y - this.jumpHeight(), -forward).distanceTo(shoulder) < 1.1 && forward > -0.63) ||
      (point.y < 0.75 && Math.hypot(delta.x, delta.z) < 0.64 && forward > -0.25)
    );
  }
  /** 頭、雙腿、非持拍手與地板換到上半身座標，給 IK 與防穿模用（軀幹本身就在這個座標裡）。 */
  bodyShape() {
    this.root.updateMatrixWorld(true);
    const m = this.upperBody.matrixWorld.elements,
      inverse = _bodyInverse.copy(this.upperBody.matrixWorld).invert(),
      at = node => _ws.setFromMatrixPosition(node.matrixWorld).applyMatrix4(inverse).toArray(),
      [off, offElbow] = [this.arms[0], this.arms[0].userData.elbow],
      offHand = offElbow
        .localToWorld(_ws.set(0, -0.17, -0.12))
        .applyMatrix4(inverse)
        .toArray();
    return {
      head: [...at(this.head), 0.173],
      capsules: [
        ...this.legs.flatMap(({ hip, knee, shoe }) => {
          const k = at(knee);
          return [
            [at(hip), k, 0.095],
            [k, at(shoe), 0.06],
          ];
        }),
        [at(off), at(offElbow), 0.06],
        [at(offElbow), offHand, 0.045],
      ],
      floor: [m[1], m[5], m[9], m[13]],
      tilt: [this.heldLift ?? this.motion?.liftAngle() ?? 0, this.arms[1].position.y, this.arms[1].position.z],
    };
  }
  /** 這一拍的參考手勢：實拍片段在擊球那一格的上臂、前臂、手（沒有實拍時用目前姿勢）。 */
  contactPose(current) {
    const sample = !this.dive && this.motion?.strokeSample;
    if (!sample?.marker) return current;
    return (sample.contactPose ??= ['RArm', 'RElbow', 'RHand'].map(name => {
      const q = new T.Quaternion().fromArray(
        sample.tracks.find(t => t.name === name).curve.evaluate(sample.marker.contactFrame / sample.marker.fps),
      );
      return name === 'RHand' ? q.multiply(this.motion.grip) : q;
    }));
  }
  /** 手勢（上臂、前臂、手的旋轉）換成三段骨頭的方向。 */
  armDirections([arm, elbow, racket]) {
    const fore = _wq.copy(arm).multiply(elbow);
    return {
      u: _wa.copy(UPPER_ARM).applyQuaternion(arm).toArray(),
      f: _wa.copy(FOREARM).applyQuaternion(fore).toArray(),
      r: _wa.copy(SHAFT).applyQuaternion(fore.multiply(racket)).toArray(),
    };
  }
  /** 拍面中心對準 point 的手臂解答（上半身座標）。 */
  solveFor(point, ref, prev, hold, square) {
    const body = this.bodyShape();
    return solveArm({
      shoulder: this.arms[1].position.toArray(),
      target: this.upperBody.worldToLocal(_wa.copy(point)).toArray(),
      ref: this.armDirections(ref),
      prev,
      hold,
      body,
      face: this.wantedFace()?.toArray(),
      square,
    });
  }
  /** 球會往哪裡飛（世界座標）：擊球後是實際方向；擊球前還不知道，朝對方場地中央、依球種的仰角估計。 */
  shotDirection(out) {
    const W = this.whip,
      pitch = (W?.spec ?? WHIP.save)[2];
    if (W?.dir) return out.copy(W.dir);
    const c = this.contactTarget || this.root.position;
    out.set(-c.x * 0.3, 0, -this.side * 4 - c.z).normalize();
    return out.multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch));
  }
  /** 想要的拍面法線（上半身座標）：對著出球方向。 */
  wantedFace() {
    if (!this.whip && !this.dive) return null;
    return this.shotDirection(_face).applyQuaternion(this.upperBody.getWorldQuaternion(_wq).invert());
  }
  /** 拍面要繞拍桿轉幾弧度才最接近法線 want；正反兩面都能擊球，選轉得少的。racketQ、want 用同一個座標。 */
  faceRoll(racketQ, want) {
    const shaft = _wa.copy(SHAFT).applyQuaternion(racketQ),
      flat = _wl.copy(want).addScaledVector(shaft, -want.dot(shaft)),
      size = flat.length();
    if (size < 0.1) return 0;
    const now = _wp2.set(0, 0, 1).applyQuaternion(racketQ),
      angle = Math.atan2(shaft.dot(_ws.copy(now).cross(flat)), now.dot(flat));
    // 整個揮拍用同一面，不會中途翻面。
    this.faceSide ??= Math.abs(angle) > Math.PI / 2 ? -1 : 1;
    const roll = this.faceSide > 0 ? angle : angle > 0 ? angle - Math.PI : angle + Math.PI;
    // 拍桿幾乎對著出球方向時沒有正不正的問題，平滑放掉。
    return roll * T.MathUtils.smoothstep(size, 0.1, 0.35);
  }
  /** 這個手勢（上臂、前臂、手的旋轉）的拍面還要繞拍桿轉幾弧度才正。 */
  rollFor([arm, elbow, racket]) {
    const face = this.wantedFace();
    return face ? this.faceRoll(_wq.copy(arm).multiply(elbow).multiply(racket), face) : 0;
  }
  /** 從 from 的手勢出發，只補「把骨頭轉向解答」的最小旋轉，保留動畫原有的扭轉；square＝拍面轉正幾成。 */
  aimArm([arm, elbow, racket], { u, f, r }, square = 1) {
    const aim = (q, rest, want) =>
      q.clone().premultiply(_qt.setFromUnitVectors(_wa.copy(rest).applyQuaternion(q), want));
    const a = aim(arm, UPPER_ARM, _wl.fromArray(u)),
      e = aim(elbow, FOREARM, _wl.fromArray(f).applyQuaternion(_wq.copy(a).invert())),
      h = aim(racket, SHAFT, _wl.fromArray(r).applyQuaternion(_wq.copy(a).multiply(e).invert()));
    if (square) h.multiply(_qt.setFromAxisAngle(SHAFT, square * this.rollFor([a, e, h])));
    return [a, e, h];
  }
  /**
   * 手臂迎向球。解答和實拍擊球姿勢的差距，按 warp（0～1）加在目前播到的動作上，
   * 所以拍子後掉、往上甩的軌跡都保留；direct 為 1 時拍面中心正好在球上。
   */
  reachFor(point, warp, direct) {
    const from = this.held.map(j => j.quaternion.clone()),
      ref = this.contactPose(from),
      s = (this.armSolution = this.solveFor(point, ref, this.armSolution));
    // 拍面轉正的角度另外算、最後只繞拍桿轉：和手臂的旋轉混在一起內插，手腕途中會折過頭。
    const solved = this.aimArm(ref, s, 0),
      exact = direct > 0 ? this.aimArm(from, s, 0) : null,
      roll = this.rollFor(solved) * warp,
      exactRoll = exact ? this.rollFor(exact) : 0;
    this.held.forEach(({ quaternion: q }, i) => {
      rotateBy(
        q,
        rotationBetween(solved[i], ref[i]).map(x => x * warp),
      );
      if (exact) q.slerp(exact[i], direct);
    });
    this.racket.quaternion.multiply(_qt.setFromAxisAngle(SHAFT, T.MathUtils.lerp(roll, exactRoll, direct)));
  }
  /**
   * 球太近或太遠時，由胸口前傾、後仰或轉身分擔，不硬折手腕；
   * 球貼著臉或胸口時（拍框半徑約 15 cm 放不下），身體往另一側讓開。合計最多約 20 度。
   */
  leanFor(point, amount) {
    const body = this.bodyShape(),
      pivot = this.chest.position.toArray(),
      shoulder = this.pelvisRig.worldToLocal(this.arms[1].getWorldPosition(_wa)).toArray(),
      target = this.pelvisRig.worldToLocal(_wa.copy(point)).toArray(),
      lever = shoulder.map((x, i) => x - pivot[i]),
      out = { n: null };
    let turn = leanToward(lever, shoulder, target);
    const near = depthAt(
      this.upperBody.worldToLocal(_wa.copy(point)).toArray(),
      { head: body.head, tilt: body.tilt },
      0.16,
      out,
    );
    if (near) {
      const away = _wa
        .fromArray(out.n)
        .applyQuaternion(this.upperBody.quaternion)
        .applyQuaternion(this.chest.quaternion)
        .negate();
      turn = nudge(pivot, target, away.toArray(), near, 0.35).map((x, i) => x + turn[i]);
    }
    const size = Math.hypot(...turn),
      scale = amount * Math.min(1, 0.35 / Math.max(size, 1e-6));
    rotateBy(
      this.chest.quaternion,
      turn.map(x => x * scale),
    );
  }
  /** 站著打頭頂高球、伸直手臂還差一點時墊高身體（最多 10 cm），擊球後落回。 */
  riseFor(point, dt) {
    let goal = 0;
    if (point && point.y > 1.9 && !this.jump && !this.pounce) {
      const far = this.arms[1].getWorldPosition(_wa).distanceTo(point);
      goal = T.MathUtils.clamp(far - 0.95, 0, 0.1);
    }
    this.rise = (this.rise || 0) + (goal - (this.rise || 0)) * (1 - Math.exp(-dt * (goal ? 40 : 12)));
    if (this.rise > 0.001) this.pelvisRig.position.y += this.rise;
  }
  /** 引拍到擊球：軀幹與手臂迎向球，並記下和原動作的差距，擊球後從這裡平滑放掉。 */
  aimAtBall(point, dt, warp, direct) {
    const base = this.hitChain.map(j => j.quaternion.clone());
    this.leanFor(point, Math.max(warp, direct));
    this.reachFor(point, warp, direct);
    const pose = this.hitChain.map(j => j.quaternion.clone()),
      last = this.aimed,
      rate = (now, before) => rotationBetween(now, before).map(x => x / dt);
    this.aimed = {
      base,
      pose,
      speed: dt > 0 ? last && pose.map((q, i) => rate(q, last.pose[i])) : last?.speed,
      baseSpeed: dt > 0 ? last && base.map((q, i) => rate(q, last.base[i])) : last?.baseSpeed,
    };
    this.follow = null;
  }
  /** 擊球後：不再追著擊球點，從擊球姿勢與手的速度慣性過渡回實拍的隨揮。 */
  followSwing(dt) {
    const A = this.aimed;
    if (A) {
      this.follow = this.hitChain.map((_, i) => {
        const inertia = new Inertia();
        inertia.start(A.pose[i], A.base[i], A.speed?.[i], A.baseSpeed?.[i] || [0, 0, 0], 10);
        return inertia;
      });
      this.aimed = null;
    }
    if (!this.follow) return;
    this.follow.forEach((inertia, i) => {
      const joint = this.hitChain[i];
      if (!inertia.active) return;
      inertia.apply(joint.quaternion, dt, 15);
      if (joint === this.upperBody && this.motion)
        joint.position.copy(this.motion.upperRest).applyQuaternion(joint.quaternion);
    });
    if (!this.follow.some(i => i.active)) this.follow = null;
  }
  /**
   * 球拍、前臂陷進身體或地板時推出來：手腕轉六成、肩膀四成。
   * 修正量從上一幀接著用、慢慢放掉，球拍會貼著身體外側滑過，不會一下推左、一下推右。
   * amount 在擊球那一刻是 0，不動到對準的球。
   */
  keepClear(dt, amount) {
    const fix = (this.clearance ??= { hand: [0, 0, 0], arm: [0, 0, 0] });
    if (!(dt > 0)) return;
    const [arm, elbow, racket] = this.held,
      shoulder = arm.position.toArray(),
      handBase = racket.quaternion.clone(),
      armBase = arm.quaternion.clone(),
      last = { hand: fix.hand, arm: fix.arm },
      fade = Math.exp(-dt * 9);
    fix.hand = last.hand.map(x => x * fade);
    fix.arm = last.arm.map(x => x * fade);
    const place = () => {
      rotateBy(
        racket.quaternion.copy(handBase),
        fix.hand.map(x => x * amount),
      );
      rotateBy(
        arm.quaternion.copy(armBase),
        fix.arm.map(x => x * amount),
      );
    };
    // 甩腕與隨揮加起來可能把球拍折回前臂：手腕最多彎 120 度。
    const shaft = _wa.copy(SHAFT).applyQuaternion(handBase),
      folded = shaft.angleTo(FOREARM) - MAX_WRIST;
    if (folded > 0 && amount > 0) {
      const axis = _wl.copy(shaft).cross(FOREARM).normalize();
      rotateBy(handBase, axis.multiplyScalar(folded * Math.min(1, amount * 4)).toArray());
    }
    place();
    if (amount > 0.02) {
      const body = this.bodyShape(),
        out = { n: null };
      for (let pass = 0; pass < 6; pass++) {
        const fore = _wq.copy(arm.quaternion).multiply(elbow.quaternion),
          joint = _wa.copy(elbow.position).applyQuaternion(arm.quaternion).add(arm.position).toArray(),
          wrist = _wa.copy(racket.position).applyQuaternion(fore).add(_ws.fromArray(joint)).toArray(),
          hand = _wp.copy(fore).multiply(racket.quaternion);
        let worst = 0.002,
          at = null,
          normal = null,
          onRacket = false;
        const check = (p, pad, isRacket) => {
          const d = depthAt(p, body, pad, out);
          if (d > worst) [worst, at, normal, onRacket] = [d, p, out.n, isRacket];
        };
        for (const q of RACKET_POINTS)
          check(_wl.copy(q).applyQuaternion(hand).add(_ws.fromArray(wrist)).toArray(), 0.015, true);
        for (const t of [0, 0.5, 1])
          check(
            joint.map((x, i) => x + (wrist[i] - x) * t),
            t ? 0.025 : 0,
            false,
          );
        if (!at) break;
        // 手腕已經彎到底，就全部由肩膀讓開。
        const share =
          !onRacket || _wa.copy(SHAFT).applyQuaternion(racket.quaternion).angleTo(FOREARM) > MAX_WRIST ? 0 : 0.6;
        const add = (to, x) => x.forEach((k, i) => (to[i] += k));
        if (share)
          add(
            fix.hand,
            _wl
              .fromArray(nudge(wrist, at, normal, worst * share))
              .applyQuaternion(fore.invert())
              .toArray(),
          );
        add(fix.arm, nudge(shoulder, at, normal, worst * (1 - share)));
        // 每秒最多修正 22 弧度，突然撞上時也不會一格彈開。
        for (const k of ['hand', 'arm']) {
          const d = fix[k].map((x, i) => x - last[k][i]),
            n = Math.hypot(...d),
            max = 22 * dt;
          if (n > max) fix[k] = d.map((x, i) => last[k][i] + (x * max) / n);
        }
        place();
      }
    }
    if (Math.hypot(...fix.hand, ...fix.arm) < 1e-3) this.clearance = null;
  }
  /**
   * 飛撲：球靠近時手臂一直指向球，直到碰到球為止。身體在畫面上最多多滑 30 cm 去搆，
   * 碰到球後滑回來；實際位置（root）與擊球判定都不變。
   */
  diveForBall(dt, impacting) {
    const D = this.dive,
      ball = this.watch?.visible ? this.watch.position : null;
    D.shift ??= v();
    D.reach ??= 0;
    this.model.position.x = D.shift.x;
    this.model.position.z = D.shift.z;
    this.root.updateMatrixWorld(true);
    const shoulder = this.arms[1].getWorldPosition(_lk),
      near = p => p && p.distanceTo(shoulder) < 1.9,
      target = impacting || !near(ball) ? this.stroke > 0 && this.contactTarget : ball;
    const want = !D.hit && D.t < 0.66 && near(target) ? 1 : 0;
    if (dt > 0) {
      const goal = _ws.set(0, 0, 0);
      if (want) {
        const gap = goal.copy(target).sub(shoulder).add(D.shift),
          far = gap.length();
        gap.setY(0).setLength(T.MathUtils.clamp(far - 0.95, 0, 0.3));
      }
      D.shift.lerp(goal, 1 - Math.exp(-dt * (want ? 22 : 7)));
      if (D.t > 1.1) D.shift.multiplyScalar(Math.exp(-dt * 20));
      D.reach += (want - D.reach) * (1 - Math.exp(-dt * 24));
    }
    if (impacting) {
      this.aimAtBall(target, 0, 1, 0);
      D.hit = true;
    } else if (!D.hit && target && D.reach > 0.01) this.aimAtBall(target, dt, D.reach, 0);
    else this.followSwing(dt);
  }
  // 接觸瞬間：揮拍停在接觸相位，IK 權重為 1，拍面中心對準羽球。
  impact(kind, point, hand = null) {
    const liftAngle = this.motion?.liftFrame.active ? this.motion.liftFrame.angle : 0;
    this.motion?.restoreLiftFrame();
    this.flashAt = performance.now();
    if (kind === 'kill' && !(this.pounce > 0) && !this.dive) this.startPounce(point, 'kill');
    if (kind === 'save' && !this.dive) this.startDive(point);
    const joints = this.held;
    const before = this.dive ? null : joints.map(j => j.quaternion.clone()),
      handBefore = this.racket.quaternion.clone();
    const torsoBefore = before && this.chest.quaternion.clone();
    const upperBefore = before && this.upperBody.quaternion.clone();
    // 已經在揮同一種球、擊球點高度差不多：沿用揮拍開始時選的片段，不在擊球瞬間換片段。
    const age = this.stroke > 0 ? this.swingAge : null,
      keep =
        age != null && this.shot === kind && Math.abs(point.y - this.strokeHeight) < 0.35
          ? [this.strokeHeight, this.strokeZ, hand ?? this.strokeBackhand]
          : null;
    const whip = this.stroke > 0 ? this.whip : null,
      { blendStroke, armSolution, aimed, faceSide } = this;
    this.swing(kind, point);
    // 接續同一次揮拍：不重新起揮，手臂解答從上一幀接著找。
    if (age != null) Object.assign(this, { blendStroke, armSolution, aimed, faceSide });
    if (hand !== null) this.backhand = this.strokeBackhand = hand;
    if (age != null) this.swingAge = age;
    if (keep) [this.strokeHeight, this.strokeZ, this.strokeBackhand] = keep;
    if (whip && this.whip) Object.assign(this.whip, { age: whip.age, lead: whip.lead });
    if (this.whip) this.whip.t = 0;
    this.stroke = this.strokeDur * (1 - CONTACT_AT);
    this.contactTarget = point.clone();
    this.impacting = true;
    this.heldLift = liftAngle;
    this.pose(0, false);
    this.impacting = false;
    if (this.dive) {
      // 飛撲擊球那一格，拍面最多繞拍桿轉約 34 度，不會突然翻面（只繞拍桿轉，擊球點不變）。
      const { y, w } = _qt.copy(handBefore).invert().multiply(this.racket.quaternion),
        twist = 2 * Math.atan(y / (w || 1e-9));
      this.racket.quaternion.multiply(_qt.setFromAxisAngle(SHAFT, T.MathUtils.clamp(twist, -0.6, 0.6) - twist));
    }
    if (
      before &&
      joints.some((j, i) => j.quaternion.angleTo(before[i]) >= 0.6) &&
      !this.smoothContact(joints, before, point) &&
      this.motion?.strokeSample
    ) {
      // A large seek can also turn the torso before the arm has time to follow.
      const torso = this.chest.quaternion.clone(),
        upper = this.upperBody.quaternion.clone(),
        origin = this.upperBody.position.clone();
      this.chest.quaternion.copy(torsoBefore);
      this.upperBody.quaternion.copy(upperBefore);
      this.upperBody.position.copy(origin).applyQuaternion(upper.clone().invert()).applyQuaternion(upperBefore);
      if (!this.smoothContact(joints, before, point)) {
        this.chest.quaternion.copy(torso);
        this.upperBody.quaternion.copy(upper);
        this.upperBody.position.copy(origin);
      }
    }
    this.struck = true;
    this.heldLift = null;
    this.motion?.correctLiftTorso(liftAngle);
  }
  smoothContact(joints, before, point) {
    // A direct seek can skip the preparation frames. Search for a nearby
    // contact pose within the per-joint angular budget, starting at the IK pose.
    const solved = joints.map(j => j.quaternion.clone()),
      tip = v(),
      toward = v(),
      correction = new T.Quaternion();
    // 先找離目前手勢最近、仍符合關節限制又不穿模的姿勢；一格轉不了那麼多時，拍面少轉一點，先顧手腕和對準球。
    const from = this.armDirections(before);
    for (const square of [9, 0]) {
      const pose = this.solveFor(point, solved, from, 6, square);
      for (const turn of square ? [1, 0.6, 0.3] : [0.3, 0]) {
        const near = this.aimArm(before, pose, turn);
        if (!near.every((q, i) => q.angleTo(before[i]) < 0.595)) continue;
        joints.forEach((j, i) => j.quaternion.copy(near[i]));
        if (this.racket.localToWorld(tip.set(0, 0.54, 0)).distanceTo(point) < 0.115) return true;
        joints.forEach((j, i) => j.quaternion.copy(solved[i]));
      }
    }
    const limit = (joint, i) => {
      const angle = before[i].angleTo(joint.quaternion);
      if (angle > 0.595) joint.quaternion.slerp(before[i], 1 - 0.595 / angle);
    };
    joints.forEach(limit);
    for (let pass = 0; pass < 8; pass++) {
      for (let i = 2; i >= 0; i--) {
        const joint = joints[i];
        this.racket.localToWorld(tip.set(0, 0.54, 0));
        joint.worldToLocal(tip).normalize();
        joint.worldToLocal(toward.copy(point)).normalize();
        correction.setFromUnitVectors(tip, toward);
        joint.quaternion.multiply(correction);
        limit(joint, i);
      }
      if (this.racket.localToWorld(tip.set(0, 0.54, 0)).distanceTo(point) < 0.115) return true;
    }
    joints.forEach((j, i) => j.quaternion.copy(solved[i]));
    return false;
  }
  /** 揮拍並讓擊球相位在 lead 秒後到達（前揮）；lead 最多是整段引拍時間。 */
  swingTo(kind, contact, lead) {
    this.swing(kind, contact);
    this.stroke = this.strokeDur * (1 - CONTACT_AT) + Math.min(lead, this.strokeDur * CONTACT_AT);
    this.strokeP0 = 1 - this.stroke / this.strokeDur;
    const toContact = this.stroke - this.strokeDur * (1 - CONTACT_AT);
    this.whip.t = -toContact;
    this.whip.lead = toContact;
  }
  /** 擊球後依羽球實際飛出的方向甩拍（擊球前用球種的預估方向），拍面也補上最後一點角度（最多約 30 度）。 */
  followThrough(ball) {
    const pts = ball?.points;
    if (!this.whip || !pts || pts.length < 2) return;
    const d = pts[Math.min(6, pts.length - 1)].clone().sub(pts[0]);
    if (d.lengthSq() < 1e-8) return;
    this.whip.dir = d.normalize();
    this.upperBody.updateWorldMatrix(true, false);
    const [arm, elbow, racket] = this.held.map(j => j.quaternion),
      face = this.wantedFace(),
      roll = this.faceRoll(_wq.copy(arm).multiply(elbow).multiply(racket), face);
    racket.multiply(_qt.setFromAxisAngle(SHAFT, T.MathUtils.clamp(roll, -0.55, 0.55)));
  }
  // 甩腕疊加在實拍與 IK 之後：繞「拍桿×出球方向」轉，手腕占 65%、前臂占 35%；擊球那一幀角度為 0，所以 IK 對準的接觸點不變。
  applyWhip() {
    const W = this.whip;
    if (!W) return;
    const [A, tau] = W.spec,
      t = W.t,
      env =
        T.MathUtils.smoothstep(W.age, 0, Math.min(0.06, Math.max(0.02, W.lead))) *
        (1 - T.MathUtils.smoothstep(t, 0.07, 0.26));
    // 擊球前只往後扣一半（從擊球前 0.1 秒才開始扣）：提早擊球時拍子不必一幀轉回很大的角度；擊球後才整個甩出去。
    if (env <= 0.001) return;
    const theta = (t < 0 ? 0.55 * T.MathUtils.smoothstep(t, -0.1, -0.04) : 1) * A * Math.tanh(t / tau) * env;
    if (Math.abs(theta) < 1e-4) return;
    const dir = this.shotDirection(_wa);
    const axis = _ws.set(0, 1, 0).applyQuaternion(this.racket.getWorldQuaternion(_wq)).cross(dir),
      len = axis.length();
    if (len < 0.05) return;
    axis.multiplyScalar(1 / len);
    const k = Math.min(1, len / 0.3);
    for (const [joint, share] of [
      [this.arms[1].userData.elbow, 0.35],
      [this.racket, 0.65],
    ]) {
      joint.parent.getWorldQuaternion(_wp);
      _wl.copy(axis).applyQuaternion(_wp.invert());
      joint.quaternion.premultiply(_wq.setFromAxisAngle(_wl, theta * share * k));
    }
  }
  swing(kind = 'clear', contact = null) {
    this.blendStroke = true;
    this.armSolution = this.aimed = this.follow = null;
    this.strokeHeight = contact?.y ?? 1.7;
    this.strokeZ = contact?.z ?? this.root.position.z;
    this.servePrep = null;
    this.prepBlend = 0;
    if (contact) {
      const delta = contact.clone().sub(this.root.position),
        yaw = this.model.rotation.y;
      const lateral = delta.x * Math.cos(yaw) - delta.z * Math.sin(yaw);
      this.backhand = lateral < -0.08;
      if ((this.prepW || 0) > 0.25 && this.prepClip !== 'over' && Math.abs(lateral) < 0.3)
        this.backhand = this.prepClip === 'lift-bh';
      this.contactTarget = contact.clone();
      if (this.lowFront(contact) && !(this.lunge > 0)) {
        this.lunge = 0.5;
        this.lungePoint = contact.clone();
      }
    } else {
      this.backhand = false;
      this.contactTarget = null;
    }
    this.strokeBackhand = this.backhand;
    this.shot = kind === true ? 'drop' : kind === false ? 'clear' : kind;
    this.strokeDur = STROKE_TIME[this.shot] || 0.36;
    {
      const low = (contact?.y ?? 1.7) < 1.3,
        key = this.shot === 'clear' && low ? 'lift' : this.shot === 'drop' && low ? 'net' : this.shot;
      this.whip = {
        spec: WHIP[key] || WHIP.clear,
        t: -this.strokeDur * CONTACT_AT,
        age: 0,
        lead: this.strokeDur * CONTACT_AT,
        dir: null,
      };
    }
    if (!this.dive) this.faceSide = null;
    this.swingAge = 0;
    this.strokeP0 = 0;
    this.strokeStart =
      (this.prepW || 0) > 0.25
        ? (this.prepClip !== 'over' || this.shot === 'smash' ? this.prepF : 0.45) * Math.min(1, this.prepW / 0.7)
        : 0;
    this.stroke = this.strokeDur;
    this.soft = this.shot === 'drop' || this.shot === 'kill';
  }
  pose(dt, display = true) {
    this.motion?.restoreLiftFrame();
    // 擊球那一格最後顯示的姿勢（含拍面轉向出球方向）是隨揮的起點。
    if (this.struck && dt > 0) {
      this.struck = false;
      if (this.aimed) this.aimed.pose = this.hitChain.map(j => j.quaternion.clone());
    }
    this.model.position.x = this.model.position.z = 0;
    if (!this.motion) this.pelvisRig.position.y = 0;
    if (this.motion) this.head.quaternion.identity();
    const speed = this.vel.length(),
      weight = Math.min(1, speed / 3.5),
      facing = this.side,
      dur = this.strokeDur || 0.36;
    // 預判：預計在頭頂高度（≥1.75 m）擊球時，擊球前 0.95 秒開始側身引拍，0.4 秒內到位；揮拍開始後交給揮拍動作。
    const ex = this.expect;
    if (ex && dt > 0) ex.left -= dt;
    // 頭頂球（≥1.5 m）用殺球＋高遠片段準備；低球（<1.25 m）用挑球片段（依球在身體哪一側選正反手）。
    const ready = ex && !this.stroke && ex.left > -0.1 && !this.dive && !(this.pounce > 0),
      high = ready && ex.point.y >= 1.5,
      low = ready && ex.point.y < 1.25,
      overhead = high || low;
    if (overhead && (this.prepW || 0) < 0.3) {
      const d = ex.point.clone().sub(this.root.position),
        yaw = this.model.rotation.y;
      this.prepClip = high ? 'over' : d.x * Math.cos(yaw) - d.z * Math.sin(yaw) < -0.08 ? 'lift-bh' : 'lift-fh';
    }
    const S0 = T.MathUtils.smoothstep,
      prepGoal = overhead ? (high ? 1 - S0(ex.left, 0.4, 0.95) : 1 - S0(ex.left, 0.3, 0.7)) : 0;
    if (dt > 0) {
      this.prepW =
        (this.prepW || 0) +
        (prepGoal - (this.prepW || 0)) * (1 - Math.exp(-dt * (prepGoal > (this.prepW || 0) ? 7 : 12)));
      this.prepF = overhead
        ? this.prepClip === 'over'
          ? T.MathUtils.lerp(0.1, 0.3, 1 - S0(ex.left, 0.15, 0.8))
          : T.MathUtils.lerp(0.15, 0.5, 1 - S0(ex.left, 0.1, 0.6))
        : this.prepF || 0.1;
    }
    this.phase += dt * speed * 5.8;
    this.stroke = Math.max(0, (this.stroke || 0) - dt);
    this.swingAge = (this.swingAge || 0) + dt;
    this.split = Math.max(0, (this.split || 0) - dt);
    this.lunge = Math.max(0, (this.lunge || 0) - dt);
    const landing = Math.sin((Math.PI * this.split) / 0.24),
      swing = Math.sin((Math.PI * this.stroke) / dur);
    const follow = this.stroke > 0 ? Math.sin(2 * Math.PI * (1 - this.stroke / dur)) * swing : 0;
    // 弓箭步：0.08 秒跨出、維持到接觸後，再蹬回。分腿墊步：對手觸球時小跳 4–5 cm 後落地屈膝。
    const lungeAge = 0.5 - this.lunge,
      lunge = this.lunge > 0 ? (lungeAge < 0.08 ? lungeAge / 0.08 : 1 - T.MathUtils.smoothstep(lungeAge, 0.2, 0.5)) : 0;
    this.pounce = Math.max(0, (this.pounce || 0) - dt);
    const PP = this.pounceP || { total: 0.46, air: 0.28, h: 0.15 },
      pounceAge = PP.total - this.pounce,
      dive = this.pounce > 0 && this.pounceMode === 'dive' ? 1 : 0,
      air = this.pounce > 0 ? this.pounceHeight() / PP.h : 0,
      absorb =
        this.pounce > 0 && pounceAge >= PP.air ? Math.sin((Math.PI * (pounceAge - PP.air)) / (PP.total - PP.air)) : 0,
      pounce = this.pounce > 0 ? Math.max(air, absorb, dive * Math.min(1, this.pounce / 0.25)) : 0;
    const splitAge = 0.24 - this.split,
      hop = this.split > 0 && splitAge < 0.1 ? 0.045 * Math.sin((Math.PI * splitAge) / 0.1) : 0;
    const retreat = Math.max(0, this.vel.z * facing) / 4.4;
    const torsoTurn = retreat * 0.7 * (this.vel.x * facing < 0 ? -1 : 1);
    const smash = this.shot === 'smash' ? swing : 0,
      net = this.shot === 'kill' ? swing : 0;
    this.model.rotation.y =
      (facing < 0 ? Math.PI : 0) + torsoTurn - this.vel.x * facing * 0.085 - swing * (this.soft ? 0.18 : 0.56);
    // 發球落點與拍別沿用原朝向；顯示骨架依實際步速逐步轉髖。
    const baseYaw = facing < 0 ? Math.PI : 0;
    // 往後場退：身體側過來、左肩對網（持拍側在後），步法變成側身滑步；揮拍到擊球點時轉回正面。
    const uncoil = this.stroke > 0 ? T.MathUtils.smoothstep(1 - this.stroke / dur, 0, CONTACT_AT) : 0;
    const retreatYaw = -1.2 * T.MathUtils.smoothstep(Math.max(0, this.vel.z * facing), 0.4, 2.2) * (1 - uncoil);
    const targetYaw =
      baseYaw +
      (this.prepClip === 'over' ? T.MathUtils.lerp(retreatYaw, -0.5, this.prepW || 0) : retreatYaw) -
      this.vel.x * facing * 0.075 -
      follow * 0.2;
    this.visualYaw ??= baseYaw;
    const turnRate = this.stroke > 0 ? 9 : 5;
    this.visualYaw += T.MathUtils.clamp(targetYaw - this.visualYaw, -turnRate * dt, turnRate * dt);
    this.pelvisRig.rotation.y = this.visualYaw - this.model.rotation.y;
    const heading = this.visualYaw,
      cs = Math.cos(heading),
      sn = Math.sin(heading);
    const vx = this.vel.x * cs - this.vel.z * sn,
      vz = this.vel.x * sn + this.vel.z * cs;
    const pelvis =
      0.735 -
      weight * 0.035 +
      0.018 * weight * Math.cos(this.phase * 2) -
      0.135 * net * (1 - air) -
      0.035 * landing +
      0.045 * smash -
      0.17 * lunge -
      (dive ? 0.26 * pounce : 0.11 * absorb);
    const beforeJump = this.jump || 0;
    this.jump = Math.max(0, beforeJump - dt);
    if (beforeJump > 0 && !this.jump) this.split = 0.16;
    const jumpY = this.jumpHeight();
    this.model.position.y = pelvis - 0.83 + jumpY + hop;
    this.chest.rotation.y = (this.backhand ? 1 : -1) * (this.soft ? 0.16 : 0.36) * swing + 0.26 * follow * smash;
    this.chest.rotation.x =
      -0.035 - 0.055 * weight - 0.19 * net + 0.1 * follow * smash - 0.13 * lunge - (dive ? 0.38 : 0.2) * pounce;
    this.chest.rotation.z = -vx * 0.016;
    this.prepBlend = this.servePrep ? Math.min(1, (this.prepBlend || 0) + dt * 5) : 0;
    const target = this.lunge > 0 ? this.lungePoint : this.contactTarget;
    const dx = target ? target.x - this.root.position.x : 0,
      dz = target ? target.z - this.root.position.z : 0;
    const legYaw = T.MathUtils.clamp(Math.atan2(-(dx * cs - dz * sn), Math.max(0.08, -dx * sn - dz * cs)), -1.12, 1.12);
    const lateral = Math.abs(vx) / (speed || 1);
    const pd = this.pounceDir || v(0, 0, -facing),
      plx = pd.x * cs - pd.z * sn,
      plz = pd.x * sn + pd.z * cs,
      pk = (dive ? 1 : 0.65) * pounce;
    this.legs.forEach(({ hip, knee, shoe }, i) => {
      // 將腳踝當作目標，以大腿與小腿長度解髖膝角度。支撐期腳底貼地，換步期才抬腳。
      const phase = (this.phase / (2 * Math.PI) + i * 0.5) % 1,
        stance = phase < 0.55;
      const stride = stance ? 0.5 - phase / 0.55 : -0.5 + (phase - 0.55) / 0.45;
      const trailing = (i ? 1 : -1) * vx < 0;
      const lift = stance
        ? 0
        : Math.sin((Math.PI * (phase - 0.55)) / 0.45) * weight * (0.12 - (trailing ? 0.055 : 0) * lateral);
      let x = (i ? 1 : -1) * (0.055 + 0.055 * landing) + vx * 0.18 * stride;
      const step = (i ? 0.6 : -0.4) * lunge;
      let z =
        vz * 0.18 * stride +
        (i ? -0.36 : 0.19) * net +
        (i ? 1 : -1) * 0.14 * follow * smash -
        step * Math.cos(legYaw) +
        (i ? 0.6 : -0.45) * plz * pk;
      x += (i ? 0.6 : -0.45) * plx * pk - step * Math.sin(legYaw);
      const side = i ? 1 : -1;
      x = side * Math.max(-0.085, side * x);
      if (lunge > 0) x += (i ? 1 : -1) * 0.05 * lunge;
      // 支撐腳固定在世界座標，換步、跨步及跳躍時解鎖；過度伸展時重新落腳。
      this.footAnchors ??= [null, null];
      const lock = stance && weight > 0.08 && net < 0.12 && lunge < 0.05 && !(this.pounce > 0) && !this.jump && dt > 0;
      if (lock) {
        const hipX = (i ? 1 : -1) * 0.15,
          world = v(
            this.root.position.x + (hipX + x) * cs + z * sn,
            0,
            this.root.position.z - (hipX + x) * sn + z * cs,
          );
        let a = this.footAnchors[i];
        if (!a || world.distanceTo(a) > 0.34) a = this.footAnchors[i] = world;
        const dx = a.x - this.root.position.x,
          dz = a.z - this.root.position.z;
        x = dx * cs - dz * sn - hipX;
        z = dx * sn + dz * cs;
      } else this.footAnchors[i] = null;
      const toeYaw = i ? legYaw * Math.max(lunge, pounce) : 0;
      const tx = x * Math.cos(toeYaw) - z * Math.sin(toeYaw);
      z = x * Math.sin(toeYaw) + z * Math.cos(toeYaw);
      x = tx;
      const down = pelvis - 0.064 - lift;
      const span = Math.hypot(down, x),
        length = T.MathUtils.clamp(Math.hypot(span, z), 0.12, 0.748);
      const angle = Math.acos(T.MathUtils.clamp((length ** 2 + 0.4 ** 2 - 0.35 ** 2) / (2 * length * 0.4), -1, 1));
      hip.rotation.order = 'YZX';
      hip.rotation.y = toeYaw;
      hip.rotation.z = Math.atan2(x, down);
      hip.rotation.x = angle - Math.atan2(z, span);
      knee.rotation.x = -Math.acos(T.MathUtils.clamp((length ** 2 - 0.4 ** 2 - 0.35 ** 2) / (0.8 * 0.35), -1, 1));
      shoe.quaternion.copy(hip.quaternion).multiply(knee.quaternion).invert();
      shoe.quaternion.multiply(_qr.setFromAxisAngle(_up, toeYaw));
      const arm = this.arms[i];
      arm.rotation.x =
        0.23 +
        Math.sin(phase * Math.PI * 2) * weight * 0.32 +
        (i ? swing * (this.soft ? 1.12 : 1.85) + 0.9 * smash : -0.3 * swing);
      arm.rotation.y = i && this.backhand ? swing * 1.18 : 0;
      arm.rotation.z =
        (i ? 1 : -1) * (0.19 + 0.12 * weight + 0.22 * smash) + (i && this.shot === 'smash' ? follow * 0.46 : 0);
      arm.userData.elbow.rotation.set(0.55, 0, 0);
      if (i) {
        this.racket.rotation.set(-1.6, 0, 0);
        if (this.servePrep) {
          const prep = strokes[this.servePrep][0],
            mix = this.prepBlend;
          arm.rotation.x = T.MathUtils.lerp(arm.rotation.x, prep[0], mix);
          arm.userData.elbow.rotation.x = T.MathUtils.lerp(0.55, prep[1], mix);
          this.racket.rotation.x = T.MathUtils.lerp(-1.6, prep[2], mix);
          arm.rotation.z = T.MathUtils.lerp(arm.rotation.z, prep[3], mix);
        }
        if (this.stroke > 0) {
          const frames = strokes[this.shot] || strokes.clear,
            progress = 1 - this.stroke / dur;
          const rest = [0.23, 0.55, -1.6, 0.19],
            poses = [rest, ...frames, rest];
          const times = [0, 0.24, CONTACT_AT, 0.7, 1];
          const k = progress < times[1] ? 0 : progress < times[2] ? 1 : progress < times[3] ? 2 : 3;
          const t = T.MathUtils.smoothstep(progress, times[k], times[k + 1]);
          const angle = j => T.MathUtils.lerp(poses[k][j], poses[k + 1][j], t);
          arm.rotation.x = angle(0);
          arm.userData.elbow.rotation.x = angle(1);
          this.racket.rotation.x = angle(2);
          arm.rotation.z = this.backhand ? -angle(3) - 0.46 * swing : angle(3);
          arm.rotation.y = this.backhand ? 1.1 * swing : -0.38 * swing;
        }
      }
    });
    // 腿完全由實拍控制（待機、往前快跑）時不必算步伐；權重開始下降時才接手。
    const fw = this.motion && this.footwork,
      footFree =
        fw &&
        dt > 0 &&
        !(this.lunge > 0) &&
        !(this.pounce > 0) &&
        !this.jump &&
        !this.dive &&
        (this.motion.legMocap < 0.97 || this.motion.state === 'run');
    if (footFree) {
      const hip = fw.update(dt, this.visualYaw);
      this.model.position.y = hip - 0.83;
      fw.solve(this.visualYaw, hip);
    }
    if (this.dive) {
      const D = this.dive;
      D.t += dt;
      const t = D.t,
        S = T.MathUtils.smoothstep;
      if (t >= 1.55) {
        this.dive = null;
        this.pelvisRig.rotation.x = 0;
      } else {
        const pitch = 1.42 * S(t, 0, 0.3) * (1 - S(t, 0.85, 1.45)),
          air = t < 0.42 ? Math.sin((Math.PI * t) / 0.42) : 0,
          lie = S(t, 0.3, 0.45) * (1 - S(t, 0.85, 1.25)),
          kneel = this.motion?.strokeClips.has('dive') ? 0 : Math.sin(Math.PI * S(t, 0.85, 1.55)),
          reach = 1 - S(t, 0.7, 1.0);
        this.visualYaw = D.yaw;
        this.pelvisRig.rotation.order = 'YXZ';
        this.pelvisRig.rotation.y = D.yaw - this.model.rotation.y;
        this.pelvisRig.rotation.x = -pitch;
        this.model.position.y = -0.095 * (1 - pitch / 1.42) + 0.32 * air + 0.12 * lie - 0.3 * kneel;
        this.chest.rotation.set(-0.08 * lie, 0, 0);
        this.legs.forEach(({ hip, knee, shoe }, i) => {
          hip.rotation.set(
            -0.22 * air + 0.06 * lie + (i ? 1.15 : 0.55) * kneel,
            0,
            (i ? -1 : 1) * (0.07 * lie + 0.05 * air),
          );
          knee.rotation.set(-0.12 * lie - (i ? 1.95 : 1.2) * kneel, 0, 0);
          shoe.rotation.set(0.3 * lie + 0.5 * kneel, 0, 0);
        });
        this.arms.forEach((arm, i) => {
          arm.rotation.set(
            T.MathUtils.lerp(0.4, i ? 2.75 : 2.25, reach) + 0.3 * kneel,
            0,
            (i ? 1 : -1) * T.MathUtils.lerp(0.25, 0.12, reach),
          );
          arm.userData.elbow.rotation.set(T.MathUtils.lerp(0.9, 0.12, reach), 0, 0);
        });
        this.racket.rotation.set(T.MathUtils.lerp(-1.6, -0.45, reach), 0, 0);
      }
    }
    if (this.motion) {
      this.motion.sample(dt);
      this.motion.posed = true;
    }
    // 地板保護：揮拍、弓箭步、隨揮的實拍腿可能讓腳踩進地板，整個人往上抬回地面。
    if (
      this.motion &&
      !this.dive &&
      (this.stroke > 0 || this.lunge > 0 || this.motion.tail || this.motion.fade || this.motion.legsBlending)
    ) {
      let low = Infinity;
      for (const { shoe } of this.legs) low = Math.min(low, shoe.getWorldPosition(_lk).y);
      if (low < 0.06) this.pelvisRig.position.y += 0.06 - low;
    }
    // 引拍到擊球逐步迎向球，擊球後慣性過渡回隨揮；拍面不會在擊球那一格瞬移。
    const impacting = this.impacting && this.contactTarget;
    if (this.dive) this.diveForBall(dt, impacting);
    else {
      const progress = 1 - this.stroke / dur,
        p0 = this.strokeP0 || 0,
        u = (progress - p0) / Math.max(0.01, CONTACT_AT - p0);
      const aiming = this.contactTarget && this.stroke > 0 && (impacting || progress <= CONTACT_AT + 1e-6);
      this.riseFor(aiming ? this.contactTarget : null, dt);
      if (aiming)
        this.aimAtBall(
          this.contactTarget,
          dt,
          impacting ? 1 : T.MathUtils.smoothstep(u, 0, 1),
          impacting ? 1 : T.MathUtils.smoothstep(u, 0.45, 1),
        );
      else this.followSwing(dt);
    }
    if (!this.stroke) this.contactTarget = null;
    // 甩腕：揮拍期間時間跟揮拍相位同步，揮完後繼續計時到淡出。
    if (this.whip) {
      const W = this.whip;
      if (dt > 0) W.age += dt;
      if (this.stroke > 0) W.t = this.strokeDur * (1 - CONTACT_AT) - this.stroke;
      else if (dt > 0) W.t += dt;
      if (W.t > 0.3 || (this.dive && W.spec !== WHIP.save)) this.whip = null;
      else this.applyWhip();
    }
    if (
      this.dive ||
      this.stroke > 0 ||
      this.whip ||
      this.follow ||
      this.clearance ||
      this.prepW > 0.05 ||
      this.motion?.tail
    )
      this.keepClear(dt, this.whip && !this.dive ? T.MathUtils.smoothstep(Math.abs(this.whip.t), 0, 0.04) : 1);
    // 安全網：持拍手每幀轉動上限約 72 rad/s（接近頂尖選手前臂旋內速度）。IK 目標與動畫方向接近相反時，
    // 最短旋轉會在兩側之間跳換，造成單幀翻轉；限速後只會平滑追上，正常揮拍不會碰到這個上限。
    const held = this.held;
    if (!this.armPrev || !(dt > 0)) this.armPrev = held.map(j => j.quaternion.clone());
    else
      held.forEach((joint, i) => {
        const prev = this.armPrev[i],
          angle = prev.angleTo(joint.quaternion),
          max = 72 * dt;
        if (angle > max) joint.quaternion.copy(prev.slerp(joint.quaternion, max / angle));
        prev.copy(joint.quaternion);
      });
    // 實拍腿部接手期間，踩地點跟著顯示的腳走，切回步伐時不會跳。
    if (fw && dt > 0 && (!footFree || this.motion.legMocap > 0.95)) fw.sync();
    this.rememberPose(dt);
    if (this.motion) this.lookAround(dt);
    if (display) this.motion?.correctLiftTorso();
  }
  /** 記下畫面上的姿勢與每個關節的角速度：換動作時從這裡接過去。 */
  rememberPose(dt) {
    this.shown ??= this.shownJoints.map(j => ({ q: j.quaternion.clone(), v: [0, 0, 0] }));
    this.shown.forEach((s, i) => {
      const q = this.shownJoints[i].quaternion;
      if (dt > 0) s.v = rotationBetween(q, s.q).map(x => x / dt);
      s.q.copy(q);
    });
  }
  // 眼睛跟著羽球：頭左右最多轉 69°、上下 -34°～+49°，轉速有上限、目標平滑跟隨；揮拍時以實拍動作為主，只保留三成。
  lookAround(dt) {
    const ball = this.watch,
      on = ball?.visible && !this.dive ? 1 : 0,
      head = this.head;
    this.lookW = (this.lookW ?? 0) + (on - (this.lookW ?? 0)) * (1 - Math.exp(-dt * 6));
    this.lookAt ??= v(0, 1.5, 0);
    this.lookYP ??= [0, 0];
    if (on) this.lookAt.lerp(ball.position, dt > 0 ? 1 - Math.exp(-dt * 14) : 0);
    if (this.lookW < 0.01) {
      this.lookYP[0] = this.lookYP[1] = 0;
      return;
    }
    // 沿用上次繪製時的矩陣（最多落後一幀），不必每步重算整條骨架。
    const d = _lk.copy(this.lookAt).applyMatrix4(_lm.copy(head.parent.matrixWorld).invert()).sub(head.position);
    const yaw = T.MathUtils.clamp(Math.atan2(-d.x, -d.z), -1.2, 1.2),
      pitch = T.MathUtils.clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.6, 0.85);
    const max = 7 * dt,
      [y0, p0] = this.lookYP;
    this.lookYP[0] = y0 + T.MathUtils.clamp(yaw - y0, -max, max);
    this.lookYP[1] = p0 + T.MathUtils.clamp(pitch - p0, -max, max);
    this.lookK =
      (this.lookK ?? 1) + ((this.stroke > 0 ? 0.3 : 1) - (this.lookK ?? 1)) * (dt > 0 ? 1 - Math.exp(-dt * 12) : 0);
    const k = this.lookW * this.lookK;
    head.quaternion.premultiply(_qa.setFromEuler(_le.set(this.lookYP[1] * k, this.lookYP[0] * k, 0, 'YXZ')));
  }
  update(dt, keys, analog = null) {
    if (this.dive) {
      const D = this.dive,
        t = D.t,
        sp = t < 0.08 ? 1.5 + (t / 0.08) * 2.2 : t < 0.42 ? 3.7 : t < 0.72 ? 3.7 * (1 - (t - 0.42) / 0.3) : 0,
        pos = this.root.position;
      this.vel.copy(D.dir).multiplyScalar(sp);
      pos.addScaledVector(this.vel, dt);
      pos.set(T.MathUtils.clamp(pos.x, -3.3, 3.3), 0, this.side * T.MathUtils.clamp(pos.z * this.side, 0.14, 7.2));
      this.pose(dt);
      return;
    }
    const pos = this.root.position,
      held = (letter, arrow) => Number(keys.has(letter) || keys.has(arrow)),
      dir = v(
        held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft'),
        0,
        held('KeyS', 'ArrowDown') - held('KeyW', 'ArrowUp'),
      );
    if (analog && !dir.lengthSq()) dir.copy(analog);
    let speed = this.maxSpeed || 4.4;
    if (dir.lengthSq()) this.target = null;
    if (this.target) {
      dir.subVectors(this.target, pos);
      speed = Math.min(speed, Math.sqrt(2 * 17 * dir.length()), dir.length() * 7);
      if (dir.length() < 0.045) {
        pos.copy(this.target);
        this.target = null;
        dir.set(0, 0, 0);
        this.vel.set(0, 0, 0);
      }
    }
    const strength = Math.min(1, dir.length());
    const wanted = dir.normalize().multiplyScalar(speed * (this.target ? 1 : strength));
    const braking = wanted.dot(this.vel) < this.vel.lengthSq();
    const change = wanted
      .sub(this.vel)
      .clampLength(
        0,
        (braking ? 20 : 13) * dt * (this.jump || this.pounceHeight() > 0 ? 0.2 : this.diving() ? 0.35 : 1),
      );
    this.vel.add(change);
    pos.addScaledVector(this.vel, dt);
    const x = T.MathUtils.clamp(pos.x, -3.05, 3.05),
      z = this.side * T.MathUtils.clamp(pos.z * this.side, 0.14, 6.7);
    if (x !== pos.x) this.vel.x = 0;
    if (z !== pos.z) this.vel.z = 0;
    pos.set(x, 0, z);
    this.pose(dt);
  }
}

// 球館：LED 廣告板、環場看台、觀眾、裁判、計分螢幕與燈架。全部用程式產生，不需下載。
// 看台很暗、燈光集中在球場：靜態物件的明暗在建立時就算好存進頂點顏色，手機不必即時打光。
import * as T from 'three';
import { v } from './core.js';

/** 廣告板圍出的範圍（公尺）：side 是左右兩側的 x，end 是兩端的 z。 */
export const BOARD = { side: 5.75, end: 9.6, height: 0.78, panel: 3.84 };
const ROWS = 7,
  PITCH = 0.82, // 每排深度
  RISE = 0.42, // 每排高度差
  SEAT = 0.6; // 座位間距
const FRONT = { side: 6.35, end: 11.0 };
const LED_FONT = '"Barlow Semi Condensed", "Noto Sans TC", "Microsoft JhengHei", Arial, sans-serif';
const _m = new T.Matrix4(),
  _p = v(),
  _n = v(),
  _aim = v(),
  _c = new T.Color();

/** 固定的假亂數（0～1）：每次開啟，觀眾的位置和衣服都一樣。 */
const hash = n => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** 球場燈光照到某一點的亮度：離球場越遠越暗，朝向球場的面較亮。 */
function courtLight(p, n) {
  const dx = Math.max(0, Math.abs(p.x) - 4),
    dz = Math.max(0, Math.abs(p.z) - 8),
    far = Math.hypot(dx, dz, Math.max(0, p.y - 2) * 0.8);
  _aim
    .set(T.MathUtils.clamp(p.x, -2, 2), 4.5, T.MathUtils.clamp(p.z, -6, 6))
    .sub(p)
    .normalize();
  return 0.035 + (0.22 + 0.78 * Math.max(0, n.dot(_aim))) / (1 + (far / 3.1) ** 2);
}
/** 把許多小零件併成一個網格；bake 為真時把燈光一起算進顏色。 */
export class Builder {
  constructor(bake = false) {
    this.bake = bake;
    this.data = { position: [], normal: [], color: [] };
    this.index = [];
  }
  add(geometry, matrix, color, glow = false) {
    const at = geometry.attributes,
      first = this.data.position.length / 3,
      turn = new T.Matrix3().getNormalMatrix(matrix);
    for (let i = 0; i < at.position.count; i++) {
      _p.fromBufferAttribute(at.position, i).applyMatrix4(matrix);
      _n.fromBufferAttribute(at.normal, i).applyNormalMatrix(turn);
      _c.set(color);
      if (this.bake && !glow) _c.multiplyScalar(courtLight(_p, _n));
      this.data.position.push(_p.x, _p.y, _p.z);
      this.data.normal.push(_n.x, _n.y, _n.z);
      this.data.color.push(_c.r, _c.g, _c.b);
    }
    for (const i of geometry.index.array) this.index.push(first + i);
    geometry.dispose();
    return this;
  }
  /** 方塊：中心、尺寸、顏色；long 是沿最長邊切幾段（明暗才會漸變），turn 是繞 y 軸的角度。 */
  box(x, y, z, w, h, d, color, { long = 1, turn = 0, tilt = 0, glow = false } = {}) {
    const g = new T.BoxGeometry(w, h, d, w >= d ? long : 1, 1, d > w ? long : 1);
    _m.makeRotationFromEuler(new T.Euler(0, turn, tilt)).setPosition(x, y, z);
    return this.add(g, _m, color, glow);
  }
  /** 圓桿：從 a 到 b。 */
  rod(a, b, radius, color, sides = 8) {
    const d = b.clone().sub(a),
      q = new T.Quaternion().setFromUnitVectors(v(0, 1, 0), d.clone().normalize());
    _m.compose(a.clone().lerp(b, 0.5), q, v(1, 1, 1));
    return this.add(new T.CylinderGeometry(radius, radius, d.length(), sides), _m, color);
  }
  geometry() {
    const g = new T.BufferGeometry();
    for (const [name, list] of Object.entries(this.data)) g.setAttribute(name, new T.Float32BufferAttribute(list, 3));
    g.setIndex(this.index);
    return g;
  }
}

/** 四面看台共用的座標：side 0/1 是左右兩側、2/3 是兩端。along 沿著看台、out 往外、up 往上。 */
function place(side, along, out, up, target = v()) {
  if (side < 2) return target.set((side ? 1 : -1) * (FRONT.side + out), up, along);
  return target.set(along, up, (side === 3 ? 1 : -1) * (FRONT.end + out));
}
/** 坐在這一面看台、面向球場的旋轉角（模型朝 +z）。 */
const facing = side => [Math.PI / 2, -Math.PI / 2, 0, Math.PI][side];
const halfLength = side => (side < 2 ? 10.8 : 6);

/** LED 廣告板的畫面：每段 3.84 m，四段循環。自己的隊名與標語，沒有真實廠商。 */
function ledTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 104;
  const texture = new T.CanvasTexture(canvas),
    ctx = canvas.getContext('2d');
  texture.colorSpace = T.SRGBColorSpace;
  texture.wrapS = T.RepeatWrapping;
  texture.anisotropy = 8;
  const panels = [
    ['SHUTTLE CLUB', '#0b3d8f', '#1168c9', '#eaf3ff'],
    ['羽步球館', '#05463f', '#0b7a68', '#e6fff4'],
    ['FOOTWORK FIRST', '#101a52', '#2b3fa8', '#dfe6ff'],
    ['飛羽公開賽', '#5a1030', '#a32144', '#ffe9ee'],
  ];
  const feather = (x, y, size, angle) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-size * 0.2, -size * 0.35, -size * 0.17, -size * 0.85, 0, -size);
    ctx.bezierCurveTo(size * 0.17, -size * 0.85, size * 0.2, -size * 0.35, 0, 0);
    ctx.fill();
    ctx.restore();
  };
  const draw = () => {
    panels.forEach(([label, dark, light, ink], i) => {
      const x = i * 512,
        fade = ctx.createLinearGradient(x, 0, x + 512, 104);
      fade.addColorStop(0, dark);
      fade.addColorStop(0.55, light);
      fade.addColorStop(1, dark);
      ctx.fillStyle = fade;
      ctx.fillRect(x, 0, 512, 104);
      ctx.fillStyle = ink;
      for (const a of [-0.5, 0, 0.5]) feather(x + 62, 86, 66, a);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '700 62px ' + LED_FONT;
      ctx.fillText(label, x + 292, 55, 372);
    });
    texture.needsUpdate = true;
  };
  draw();
  document.fonts?.load('700 62px "Barlow Semi Condensed"').then(draw, () => {});
  return texture;
}
/** 廣告板發光的一面（朝球場）。u 以公尺換算，和地板倒影用同一個算法。 */
function ledFaces() {
  const at = [],
    uv = [],
    index = [];
  const face = (ax, az, bx, bz, ua, ub) => {
    const n = at.length / 3;
    at.push(ax, 0.05, az, bx, 0.05, bz, bx, BOARD.height, bz, ax, BOARD.height, az);
    uv.push(ua, 0, ub, 0, ub, 1, ua, 1);
    index.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  const { side: X, end: Z } = BOARD,
    loop = BOARD.panel * 4,
    z = Z - 0.1,
    x = X - 0.1;
  face(-X, z, -X, -z, -z / loop, z / loop);
  face(X, -z, X, z, -z / loop, z / loop);
  face(-x, -Z, x, -Z, -x / loop, x / loop);
  face(x, Z, -x, Z, -x / loop, x / loop);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

// ── 人物：觀眾與裁判共用同一個模型 ────────────────────────────────
// 部位決定顏色（褲、皮膚、頭髮、上衣、鞋、眼睛）；手臂在著色器裡繞肩膀轉，得分時舉手歡呼。
const PANTS = 0,
  SKIN = 1,
  HAIR = 2,
  SHIRT = 3,
  SHOES = 4,
  EYES = 5;
/**
 * 坐姿人物：座面高度為 0、面向 +z。level 2 是裁判和「高畫質」的第一排，1 是其他畫質的第一排，0 是後排。
 * 1 和 0 沒有小腿：看台上一定被前排或矮牆擋住。
 */
function sittingPerson(level) {
  const position = [],
    normal = [],
    part = [],
    index = [],
    detail = level === 2,
    seg = [5, 6, 9][level];
  const add = (g, slot, arm = 0) => {
    const first = position.length / 3;
    position.push(...g.attributes.position.array);
    normal.push(...g.attributes.normal.array);
    for (let i = 0; i < g.attributes.position.count; i++) part.push(slot, arm);
    for (const i of g.index.array) index.push(first + i);
    g.dispose();
  };
  const ball = (x, y, z, w, h, d, slot, top = Math.PI, rows = [3, 4, 7][level], around = seg) => {
    const g = new T.SphereGeometry(1, around, rows, 0, Math.PI * 2, 0, top);
    g.scale(w, h, d).translate(x, y, z);
    add(g, slot);
  };
  const limb = (a, b, ra, rb, slot, arm = 0) => {
    const d = b.clone().sub(a),
      g = new T.CylinderGeometry(rb, ra, d.length(), [3, 4, 6][level], 1, true);
    g.applyMatrix4(
      _m.compose(a.clone().lerp(b, 0.5), new T.Quaternion().setFromUnitVectors(v(0, 1, 0), d.normalize()), v(1, 1, 1)),
    );
    add(g, slot, arm);
  };
  const torso = new T.LatheGeometry(
    [
      [0.125, 0],
      [0.142, 0.1],
      [0.15, 0.26],
      [0.135, 0.37],
      [0.06, 0.44],
      [0.045, 0.5],
    ]
      .filter((_, i) => detail || (i !== 1 && i !== 5))
      .map(([r, y]) => new T.Vector2(r, y)),
    seg,
  );
  add(torso.scale(1.1, 1, 0.74), SHIRT);
  ball(0, 0.6, 0.012, 0.118, 0.132, 0.12, SKIN);
  ball(0, 0.628, -0.014, 0.129, 0.125, 0.13, HAIR, Math.PI * 0.56, detail ? 5 : 2);
  for (const s of [-1, 1]) {
    if (detail) ball(s * 0.042, 0.6, 0.128, 0.013, 0.021, 0.008, EYES, Math.PI, 4, 7);
    limb(v(s * 0.085, 0.045, 0), v(s * 0.1, 0.05, 0.36), 0.078, 0.062, PANTS);
    if (detail) {
      limb(v(s * 0.1, 0.06, 0.35), v(s * 0.1, -0.36, 0.31), 0.058, 0.044, PANTS);
      ball(s * 0.1, -0.37, 0.36, 0.05, 0.045, 0.1, SHOES, Math.PI, 4, 7);
    }
    // 上臂、前臂（手放在膝上）
    limb(v(s * 0.165, 0.36, 0), v(s * 0.2, 0.17, 0.07), 0.052, 0.044, SHIRT, s);
    limb(v(s * 0.2, 0.18, 0.06), v(s * 0.12, 0.12, 0.27), 0.036, 0.032, SKIN, s);
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
  g.setAttribute('part', new T.Float32BufferAttribute(part, 2));
  g.setIndex(index);
  return g;
}
// 看台佔畫面很大：色調映射在頂點算好，每個畫素只要填色。
const SCREEN_TONE = /* glsl */ `
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
varying vec3 vTone;
vec3 screenTone(vec3 c) { return sRGBTransferOETF(vec4(ACESFilmicToneMapping(c), 1.0)).rgb; }
`;
const FILL_FRAGMENT = /* glsl */ `
varying vec3 vTone;
void main() { gl_FragColor = vec4(vTone, 1.0); }`;
const HALL_VERTEX =
  SCREEN_TONE +
  /* glsl */ `
void main() {
  vec3 tone = color;
  vec4 at = vec4(position, 1.0);
#ifdef USE_INSTANCING
  at = instanceMatrix * at;
#endif
#ifdef USE_INSTANCING_COLOR
  tone *= instanceColor;
#endif
  vTone = screenTone(tone);
  gl_Position = projectionMatrix * modelViewMatrix * at;
}`;
const PEOPLE_VERTEX =
  SCREEN_TONE +
  /* glsl */ `
attribute vec2 part;
attribute vec4 look; // 膚色、髮色、個人節奏、受光
uniform float time, cheer;
void main() {
  vec3 q = position, n = normal;
  float beat = look.z * 6.2832, wave = clamp(cheer * 1.7 - look.z * 0.7, 0.0, 1.0);
  if (part.y != 0.0 && wave > 0.0) {
    vec3 hinge = vec3(part.y * 0.165, 0.36, 0.0);
    float a = -wave * (2.35 + 0.35 * sin(time * 10.0 + beat)), c = cos(a), s = sin(a);
    mat3 turn = mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
    q = hinge + turn * (q - hinge);
    float raised = max(0.0, q.y - 0.36); // 手舉過肩後往兩側張開，不會貼著頭
    q.x += part.y * raised * 0.62;
    q.y += raised * 0.30;
    n = turn * n;
  }
  float upper = max(0.0, position.y);
  q.x += upper * 0.03 * sin(time * 1.3 + beat) * step(look.w, 0.95);
  q.y += wave * 0.05 * abs(sin(time * 7.0 + beat));
  vec4 world = instanceMatrix * vec4(q, 1.0);
  n = normalize(mat3(instanceMatrix) * n);
  vec3 aim = normalize(vec3(clamp(world.x, -2.0, 2.0), 5.0, clamp(world.z, -6.0, 6.0)) - world.xyz);
  float shade = 0.30 + 0.70 * max(0.0, dot(n, aim)) + 0.12 * n.y;
  shade *= mix(0.55, 1.0, smoothstep(-0.05, 0.35, position.y)); // 腿部被前排擋住，較暗
  vec3 tone = vec3(0.030, 0.036, 0.048);
  if (part.x > 4.5) tone = vec3(0.012);
  else if (part.x > 3.5) tone = vec3(0.42);
  else if (part.x > 2.5) tone = instanceColor;
  else if (part.x > 1.5) tone = mix(vec3(0.012, 0.010, 0.010), vec3(0.17, 0.075, 0.035), look.y);
  else if (part.x > 0.5) tone = mix(vec3(0.76, 0.46, 0.31), vec3(0.17, 0.075, 0.042), look.x);
  // 觀眾席壓暗、降低彩度，白球飛過時才看得清楚；裁判在場邊，和球員一樣亮
  float lit = step(0.95, look.w);
  tone = mix(mix(vec3(dot(tone, vec3(0.3, 0.6, 0.1))), tone, 0.72) * vec3(0.92, 0.98, 1.12), tone, lit);
  vTone = screenTone(tone * shade * look.w * mix(1.15, 1.9, lit));
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
/** list：{ at, turn, scale, shirt, look } 的清單。 */
function peopleMesh(geometry, material, list) {
  const own = geometry.clone(),
    look = new Float32Array(list.length * 4),
    people = new T.InstancedMesh(own, material, list.length);
  list.forEach((p, i) => {
    people.setMatrixAt(i, _m.makeRotationY(p.turn).scale(_p.setScalar(p.scale)).setPosition(p.at));
    people.setColorAt(i, _c.set(p.shirt));
    look.set(p.look, i * 4);
  });
  own.setAttribute('look', new T.InstancedBufferAttribute(look, 4));
  people.renderOrder = 1;
  return people;
}
const SHIRTS = [
    0x2f6fd0, 0xc93f45, 0x2d8f78, 0x7a4fb0, 0x30363f, 0xa8552c, 0xe0b23c, 0xe07f45, 0xd8dde2, 0x86b7d8, 0xb8c4c9,
  ],
  DARK_SHIRTS = 6; // 前 6 種是深色

/** 一面看台：階梯、椅子、觀眾、後牆。 */
function stand(side, materials, people) {
  const group = new T.Group(),
    hall = new Builder(true),
    half = halfLength(side),
    near = [],
    far = [],
    seats = [];
  const block = (along, out, up, length, deep, high, color, opt) => {
    const c = place(side, along, out, up, v());
    if (side < 2) hall.box(c.x, c.y, c.z, deep, high, length, color, opt);
    else hall.box(c.x, c.y, c.z, length, high, deep, color, opt);
  };
  const count = Math.floor((half * 2) / SEAT),
    aisles = side < 2 ? [Math.round(count / 3), Math.round((count * 2) / 3)] : [Math.round(count / 2)];
  // 看台前緣的矮牆與扶手
  block(0, -0.02, 0.42, half * 2, 0.08, 0.84, 0x24435c, { long: 12 });
  block(0, -0.02, 0.86, half * 2, 0.11, 0.045, 0x9fb6c4, { long: 12 });
  for (let row = 0; row < ROWS; row++) {
    const out = 0.45 + row * PITCH,
      floor = 0.35 + row * RISE;
    block(0, out, floor / 2, half * 2, PITCH, floor, 0x33475a, { long: 12 });
    for (let i = 0; i < count; i++) {
      const along = (i - (count - 1) / 2) * SEAT;
      if (aisles.includes(i)) {
        block(along, out - 0.2, floor + RISE / 4, 0.5, 0.3, RISE / 2, 0x4a6074);
        continue;
      }
      const id = side * 1000 + row * 100 + i,
        at = place(side, along, out + 0.02, floor + 0.43, v()),
        light = courtLight(at, _n.set(0, 1, 0));
      const empty = hash(id) < 0.12;
      if (empty || row === 0) seats.push([at, light]); // 後排有人坐的椅子看不到，不畫
      if (empty) continue;
      (row === 0 ? near : far).push({
        at: at.clone().add(place(side, (hash(id + 0.3) - 0.5) * 0.07, 0, 0, v()).sub(place(side, 0, 0, 0, _p))),
        turn: facing(side) + (hash(id + 0.5) - 0.5) * 0.5,
        scale: 0.93 + hash(id + 0.7) * 0.16,
        // 底線後方就在高遠球的背景：不穿淺色、再暗一些，白球才清楚
        shirt: SHIRTS[Math.floor(hash(id + 0.9) * (side < 2 ? SHIRTS.length : DARK_SHIRTS))],
        look: [
          hash(id + 0.11) ** 1.6,
          hash(id + 0.13) ** 2.2,
          hash(id + 0.17),
          Math.min(0.9, light * 1.3) * (0.8 + hash(id + 0.21) * 0.3) * (side < 2 ? 1 : 0.62),
        ],
      });
    }
  }
  // 後牆往上隱入黑暗，中間一圈細燈帶勾出球館的輪廓
  const back = 0.45 + (ROWS - 0.5) * PITCH,
    top = 0.35 + (ROWS - 1) * RISE;
  block(0, back + 0.1, top + 1.6, half * 2 + 1.2, 0.2, 3.6, 0x2a3c50, { long: 12 });
  block(0, back - 0.02, top + 1.75, half * 2 + 1.2, 0.06, 0.05, 0x0f5a63, { glow: true });
  const steps = new T.Mesh(hall.geometry(), materials.hall);
  steps.renderOrder = 3; // 人和椅子先畫，後面被擋住的階梯就不必上色
  group.add(steps);
  const chair = new Builder(),
    panel = (w, h, y, z, lean) =>
      chair.add(new T.PlaneGeometry(w, h), _m.makeRotationX(lean).setPosition(0, y, z), 0xffffff);
  panel(0.5, 0.42, -0.02, 0.02, -Math.PI / 2);
  panel(0.5, 0.48, 0.23, -0.18, -0.12);
  const chairs = new T.InstancedMesh(chair.geometry(), materials.hall, seats.length);
  seats.forEach(([at, light], i) => {
    chairs.setMatrixAt(i, _m.makeRotationY(facing(side)).setPosition(at));
    chairs.setColorAt(i, _c.set(0x1b4676).multiplyScalar(light * 0.6));
  });
  chairs.renderOrder = 2;
  group.add(chairs);
  const front = peopleMesh(people[2], materials.people, near),
    frontSimple = peopleMesh(people[1], materials.people, near),
    rest = peopleMesh(people[0], materials.people, far);
  group.add(front, frontSimple, rest);
  return {
    group,
    front,
    frontSimple,
    rest,
    chairs,
    back: (side < 2 ? FRONT.side : FRONT.end) + back,
    top: top + 1.2,
  };
}

/** 場邊的立體物件：網柱、裁判椅、線審椅。受場上的燈光照明並投影。 */
function courtside(officials) {
  const b = new Builder(),
    steel = 0x8fa3ad,
    dark = 0x1b2a36,
    blue = 0x14509c;
  for (const s of [-1, 1]) {
    const x = s * 3.05;
    b.rod(v(x, 0.04, 0), v(x, 1.55, 0), 0.021, dark, 14);
    b.rod(v(x, 1.5, 0), v(x, 1.553, 0), 0.026, steel, 14);
    b.box(x + s * 0.17, 0.05, 0, 0.5, 0.1, 0.34, blue).box(x + s * 0.2, 0.13, 0, 0.3, 0.08, 0.26, dark);
    b.rod(v(x, 0.75, 0), v(x + s * 0.3, 0.15, 0), 0.012, steel);
    for (const z of [-0.13, 0.13])
      b.rod(v(x + s * 0.4, 0.06, z - 0.02), v(x + s * 0.4, 0.06, z + 0.02), 0.06, dark, 12);
  }
  // 裁判椅：面向球場（+x），椅面高 1.5 m
  const X = -4.15;
  for (const z of [-1, 1]) {
    b.rod(v(X + 0.42, 0.02, z * 0.36), v(X + 0.16, 1.46, z * 0.27), 0.019, steel);
    b.rod(v(X - 0.46, 0.02, z * 0.36), v(X - 0.2, 2.1, z * 0.27), 0.019, steel);
    b.rod(v(X + 0.42, 0.05, z * 0.36), v(X - 0.46, 0.05, z * 0.36), 0.016, steel);
    b.rod(v(X + 0.34, 0.5, z * 0.33), v(X - 0.36, 0.72, z * 0.33), 0.012, steel);
    b.box(X + 0.02, 1.76, z * 0.3, 0.42, 0.035, 0.06, dark);
  }
  for (let i = 1; i <= 4; i++) b.box(X + 0.45 - i * 0.052, i * 0.28, 0, 0.13, 0.03, 0.6, blue);
  b.box(X, 1.49, 0, 0.46, 0.07, 0.5, blue).box(X - 0.23, 1.85, 0, 0.05, 0.5, 0.5, blue);
  const seat = (x, z, turn, high = 0.44) => {
    const c = Math.cos(turn),
      s = Math.sin(turn),
      put = (dx, y, dz, w, h, d, color) => b.box(x + dx * c + dz * s, y, z - dx * s + dz * c, w, h, d, color, { turn });
    put(0, high - 0.03, 0, 0.44, 0.05, 0.42, blue);
    put(0, high + 0.27, -0.21, 0.44, 0.34, 0.04, blue);
    for (const i of [-1, 1])
      for (const k of [-1, 1]) put(i * 0.19, (high - 0.04) / 2, k * 0.17, 0.03, high - 0.05, 0.03, steel);
  };
  const people = [];
  const sit = (x, y, z, turn, shirt, id) =>
    people.push({ at: v(x, y, z), turn, scale: 1.04, shirt, look: [hash(id) * 0.8, hash(id + 0.4) * 0.4, 0, 1] });
  sit(X + 0.03, 1.54, 0, Math.PI / 2, 0x22304a, 1);
  seat(4.35, 0, -Math.PI / 2);
  sit(4.35, 0.46, 0, -Math.PI / 2, 0x22304a, 2);
  // 線審：底線後方看邊線、兩側看底線
  let id = 3;
  for (const s of [-1, 1])
    for (const k of [-1, 1]) {
      const a = s > 0 ? Math.PI : 0,
        c = (-k * Math.PI) / 2;
      seat(k * 3.0, s * 9.2, a);
      sit(k * 3.0, 0.46, s * 9.2, a, 0xb9322f, id++);
      if (k !== s) continue;
      seat(k * 5.25, s * 6.2, c);
      sit(k * 5.25, 0.46, s * 6.2, c, 0xb9322f, id++);
    }
  const props = new T.Mesh(b.geometry(), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
  props.castShadow = true;
  props.receiveShadow = true;
  return [props, officials(people)];
}
/** 球場上方的燈架，只有從場內抬頭時看得到。 */
function rig() {
  const b = new Builder(true),
    y = 7.6,
    metal = 0x9fb2c0;
  const truss = (a, c) => {
    const steps = Math.round(a.distanceTo(c) / 0.9),
      side = c
        .clone()
        .sub(a)
        .normalize()
        .cross(v(0, 1, 0))
        .multiplyScalar(0.17),
      rails = [side.clone(), side.clone().negate(), v(0, 0.3, 0)];
    for (const r of rails) b.rod(a.clone().add(r), c.clone().add(r), 0.022, metal, 5);
    for (let i = 0; i < steps; i++) {
      const p = a.clone().lerp(c, i / steps),
        q = a.clone().lerp(c, (i + 1) / steps);
      b.rod(p.clone().add(rails[i % 2]), q.clone().add(rails[2]), 0.012, metal, 4);
      b.rod(p.clone().add(rails[2]), q.clone().add(rails[(i + 1) % 2]), 0.012, metal, 4);
    }
  };
  for (const x of [-4.6, 4.6]) truss(v(x, y, -9), v(x, y, 9));
  for (const z of [-9, 9]) truss(v(-4.6, y, z), v(4.6, y, z));
  const beam = { position: [], normal: [], fade: [], index: [] };
  for (const x of [-4.6, 4.6])
    for (let i = 0; i < 6; i++) {
      const z = -7 + i * 2.8,
        s = Math.sign(x);
      b.box(x, y - 0.2, z, 0.5, 0.12, 0.86, 0x3a4853, { tilt: s * 0.5 });
      b.box(x - s * 0.034, y - 0.27, z, 0.44, 0.012, 0.8, 0xffffff, { tilt: s * 0.5, glow: true });
      // 淡淡的光束：由燈往場內斜下，越往下越淡
      const from = v(x - s * 0.05, y - 0.28, z),
        to = v(x - s * 3.1, 1.6, z * 0.86),
        g = new T.CylinderGeometry(0.24, 1.25, from.distanceTo(to), 18, 1, true),
        first = beam.position.length / 3;
      g.applyMatrix4(
        _m.compose(
          from.clone().lerp(to, 0.5),
          new T.Quaternion().setFromUnitVectors(v(0, 1, 0), from.clone().sub(to).normalize()),
          v(1, 1, 1),
        ),
      );
      beam.position.push(...g.attributes.position.array);
      beam.normal.push(...g.attributes.normal.array);
      for (let k = 0; k < g.attributes.uv.count; k++) beam.fade.push(g.attributes.uv.getY(k));
      for (const k of g.index.array) beam.index.push(first + k);
      g.dispose();
    }
  const cones = new T.BufferGeometry();
  cones.setAttribute('position', new T.Float32BufferAttribute(beam.position, 3));
  cones.setAttribute('normal', new T.Float32BufferAttribute(beam.normal, 3));
  cones.setAttribute('fade', new T.Float32BufferAttribute(beam.fade, 1));
  cones.setIndex(beam.index);
  const group = new T.Group();
  group.add(
    new T.Mesh(b.geometry(), new T.MeshBasicMaterial({ vertexColors: true })),
    new T.Mesh(
      cones,
      new T.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: T.DoubleSide,
        blending: T.AdditiveBlending,
        vertexShader: /* glsl */ `
attribute float fade;
varying float vFade;
varying vec3 vN, vEye;
void main() {
  vec4 eye = modelViewMatrix * vec4(position, 1.0);
  vFade = fade; vN = normalMatrix * normal; vEye = eye.xyz;
  gl_Position = projectionMatrix * eye;
}`,
        fragmentShader: /* glsl */ `
varying float vFade;
varying vec3 vN, vEye;
void main() {
  float edge = abs(dot(normalize(vN), normalize(vEye)));
  gl_FragColor = vec4(vec3(0.75, 0.87, 1.0) * 0.075 * vFade * vFade * edge * edge, 1.0);
}`,
      }),
    ),
  );
  return group;
}

export class Arena {
  constructor(parent) {
    this.group = new T.Group();
    parent.add(this.group);
    this.led = ledTexture();
    const clock = (this.clock = { value: 0 }),
      cheer = (this.cheer = { value: 0 });
    const people = excited =>
      new T.ShaderMaterial({
        uniforms: { time: clock, cheer: excited },
        vertexShader: PEOPLE_VERTEX,
        fragmentShader: FILL_FRAGMENT,
      });
    const materials = {
        hall: new T.ShaderMaterial({ vertexColors: true, vertexShader: HALL_VERTEX, fragmentShader: FILL_FRAGMENT }),
        people: people(cheer),
      },
      models = [0, 1, 2].map(sittingPerson);
    this.stands = [0, 1, 2, 3].map(side => stand(side, materials, models));
    for (const s of this.stands) this.group.add(s.group);
    const calm = people({ value: 0 });
    this.group.add(...courtside(list => (this.officials = peopleMesh(models[2], calm, list))));
    // 廣告板：發光面一個網格，外框與背面併在一起
    const boards = new T.Mesh(ledFaces(), new T.MeshBasicMaterial({ map: this.led, color: 0xb4b4b4 })),
      frame = new Builder(true),
      { side: X, end: Z, height: H } = BOARD;
    for (const s of [-1, 1]) {
      frame.box(s * (X + 0.055), H / 2, 0, 0.1, H + 0.03, Z * 2 - 0.12, 0x2c3a46, { long: 12 });
      frame.box(0, H / 2, s * (Z + 0.055), X * 2 - 0.12, H + 0.03, 0.1, 0x2c3a46, { long: 8 });
    }
    this.group.add(boards, new T.Mesh(frame.geometry(), materials.hall));
    this.rig = rig();
    this.group.add(this.rig);
    this.buildScreens();
    this.lastScore = null;
    this.cheerUntil = -Infinity;
  }
  /** 四個角落懸吊的計分螢幕，共用一張貼圖。 */
  buildScreens() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    this.screen = { canvas, ctx: canvas.getContext('2d'), texture: new T.CanvasTexture(canvas) };
    this.screen.texture.colorSpace = T.SRGBColorSpace;
    this.screen.texture.anisotropy = 4;
    const planes = new T.InstancedMesh(
        new T.PlaneGeometry(3.5, 1.75),
        new T.MeshBasicMaterial({ map: this.screen.texture, color: 0xcccccc }),
        4,
      ),
      frame = new Builder(true);
    let i = 0;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = sx * 8.3,
          z = sz * 12.3,
          turn = Math.atan2(-x, -z * 0.8);
        planes.setMatrixAt(i++, _m.makeRotationY(turn).setPosition(x, 3.5, z));
        frame.box(x - Math.sin(turn) * 0.07, 3.5, z - Math.cos(turn) * 0.07, 3.66, 1.91, 0.1, 0x26343f, { turn });
        for (const k of [-1.3, 1.3])
          frame.rod(
            v(x + Math.cos(turn) * k, 4.4, z - Math.sin(turn) * k),
            v(x + Math.cos(turn) * k, 9, z - Math.sin(turn) * k),
            0.015,
            0x3a4a55,
            4,
          );
      }
    this.group.add(planes, new T.Mesh(frame.geometry(), new T.MeshBasicMaterial({ vertexColors: true })));
    document.fonts?.load('700 150px "Barlow Semi Condensed"').then(
      () => this.lastScore && this.drawScore(this.lastScore),
      () => {},
    );
  }
  drawScore([blue, red]) {
    const { ctx, texture } = this.screen;
    ctx.fillStyle = '#050b12';
    ctx.fillRect(0, 0, 512, 256);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (const [x, name, points, color] of [
      [0, 'BLUE', blue, '#2f8df0'],
      [260, 'RED', red, '#ef5148'],
    ]) {
      ctx.fillStyle = color;
      ctx.fillRect(x + 8, 8, 236, 50);
      ctx.fillStyle = '#fff';
      ctx.font = '700 38px ' + LED_FONT;
      ctx.fillText(name, x + 126, 47);
      ctx.fillStyle = '#ffe9a8';
      ctx.font = '700 178px ' + LED_FONT;
      ctx.fillText(points, x + 126, 214);
    }
    texture.needsUpdate = true;
  }
  updateScore(score, now) {
    const last = this.lastScore;
    if (last && last[0] === score[0] && last[1] === score[1]) return;
    // 有人得分（不是重新開始）時，觀眾歡呼約 2.4 秒
    if (last && score[0] + score[1] > last[0] + last[1]) this.cheerUntil = now + 2400;
    this.lastScore = [...score];
    this.drawScore(this.lastScore);
  }
  /** 每個畫格：動畫、省電模式，以及把擋在鏡頭和球場之間的看台藏起來。 */
  update(now, dt, quality, camera) {
    const eco = quality === 'eco',
      eye = camera.position;
    this.clock.value = (now * 0.001) % 3600;
    const goal = now < this.cheerUntil ? 1 : 0;
    this.cheer.value += (goal - this.cheer.value) * (1 - Math.exp(-dt * (goal ? 7 : 2.5)));
    if (!eco) this.led.offset.x = (now * 0.000012) % 1;
    this.stands.forEach((s, side) => {
      const across = side < 2 ? eye.x * (side ? 1 : -1) : eye.z * (side === 3 ? 1 : -1),
        edge = side < 2 ? 3 : 6.7,
        front = side < 2 ? FRONT.side : FRONT.end;
      let hidden = false;
      if (across > s.back) hidden = (eye.y * (s.back - edge)) / (across - edge) < s.top + 2.4;
      else if (across > front - 0.3) hidden = eye.y < 1.9 + ((across - front) / PITCH) * RISE;
      s.group.visible = !hidden;
      s.front.visible = quality === 'high';
      s.frontSimple.visible = !s.front.visible;
      s.rest.visible = s.chairs.visible = !eco; // 省電只留第一排觀眾
    });
    this.rig.visible = !eco && eye.y < 6.4;
  }
}

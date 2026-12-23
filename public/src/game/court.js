// 球場：地板與場地線、球網、落點與走位標記。球館（看台、觀眾、廣告板）在 arena.js。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import { Arena, BOARD, Builder } from './arena.js';
import { mesh, points, ring, v } from './core.js';

export function lettering(parent, label, w, h, color = '#e8f3e7') {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.font = 'italic 900 88px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 66, 500);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return mesh(
    parent,
    new T.PlaneGeometry(w, h),
    new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
  );
}
/** 地板的顆粒與木紋貼圖，可無縫重複。r：細顆粒，g：大塊的深淺不均，b：木板。 */
function floorTexture() {
  const size = 512,
    canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d'),
    image = ctx.createImageData(size, size);
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cells = 8,
    grid = Array.from({ length: cells * cells }, rand),
    soft = t => t * t * (3 - 2 * t);
  const cloud = (x, y) => {
    const u = (x / size) * cells,
      w = (y / size) * cells,
      i = Math.floor(u),
      j = Math.floor(w),
      at = (a, b) => grid[(b % cells) * cells + (a % cells)],
      s = soft(u - i),
      t = soft(w - j);
    return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
  };
  // 木板：直向 8 片，每片接縫錯開；木紋沿長邊拉長
  const board = size / 8,
    planks = Array.from({ length: 8 }, () => [rand(), rand(), rand() * size]);
  const streak = Array.from({ length: size }, rand);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = Math.floor(x / board),
        [one, two, cut] = planks[k],
        second = (y - cut + size) % size > size / 2,
        fromCut = Math.min((y - cut + size) % (size / 2), size / 2 - ((y - cut + size) % (size / 2))),
        seam = x % board < 1.5 || fromCut < 1.2,
        o = (y * size + x) * 4;
      image.data[o] = 128 + (rand() - 0.5) * 150;
      image.data[o + 1] = cloud(x, y) * 255;
      image.data[o + 2] = seam
        ? 40
        : 135 + (second ? one : two) * 80 + (streak[x] - 0.5) * 46 + (cloud(x * 4, y) - 0.5) * 30;
      image.data[o + 3] = 255;
    }
  ctx.putImageData(image, 0, 0);
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.anisotropy = 2;
  return texture;
}
// 整片地板一個網格：場地線、地墊、木地板、燈光範圍和 LED 倒影都在著色器裡畫。
// 線條依畫素寬度反鋸齒，遠處不會閃爍，也沒有多層平面互相重疊的破圖。
const FLOOR = /* glsl */ `
varying vec3 vWorld;
uniform sampler2D grainMap, ledMap;
uniform vec4 board; // x、z 位置，高度，一輪長度
uniform float ledShift;
float inside(vec2 a, vec2 half_) { // 矩形內為 1，邊緣一個畫素
  vec2 d = (half_ - a) / max(fwidth(a), vec2(1e-5)) + 0.5;
  return clamp(min(d.x, d.y), 0.0, 1.0);
}
float stripe(float x, float at, float px) { // 4 cm 的線；遠到比一個畫素還細時改成變淡
  float w = max(0.02, px * 0.55);
  return clamp((w - abs(x - at)) / px + 0.5, 0.0, 1.0) * min(1.0, 0.028 / w + 0.25);
}
float courtLines(vec2 p, vec2 a) {
  vec2 px = max(fwidth(p), vec2(1e-5));
  float up = max(stripe(a.x, 3.03, px.x), stripe(a.x, 2.57, px.x));
  up = max(up, stripe(p.x, 0.0, px.x) * step(1.98, a.y));
  float flat_ = max(max(stripe(a.y, 6.68, px.y), stripe(a.y, 5.94, px.y)), stripe(a.y, 1.98, px.y));
  return max(up, flat_) * inside(a, vec2(3.05, 6.70));
}
vec3 ledMirror(vec2 p, vec3 r) { // 視線在地面反射後打到哪一塊廣告板
  vec3 sum = vec3(0.0);
  float t = ((r.x > 0.0 ? board.x : -board.x) - p.x) / r.x, h = t * r.y, along = p.y + t * r.z;
  float blur = 0.05 + 0.10 * t;
  if (t > 0.0 && abs(along) < board.y)
    sum += texture2D(ledMap, vec2(along * sign(r.x) / board.w + ledShift, clamp(h / board.z, 0.05, 0.95)), 2.5 + t * 0.5).rgb
      * smoothstep(board.z + blur, board.z - blur, h) * smoothstep(-0.02, 0.10, h);
  t = ((r.z > 0.0 ? board.y : -board.y) - p.y) / r.z; h = t * r.y; along = p.x + t * r.x;
  blur = 0.05 + 0.10 * t;
  if (t > 0.0 && abs(along) < board.x)
    sum += texture2D(ledMap, vec2(-along * sign(r.z) / board.w + ledShift, clamp(h / board.z, 0.05, 0.95)), 2.5 + t * 0.5).rgb
      * smoothstep(board.z + blur, board.z - blur, h) * smoothstep(-0.02, 0.10, h);
  return sum;
}
float onCourt, onMat;
`;
function floorMesh(led) {
  const material = new T.MeshLambertMaterial(),
    uniforms = {
      grainMap: { value: floorTexture() },
      ledMap: { value: led },
      board: { value: new T.Vector4(BOARD.side, BOARD.end, BOARD.height, BOARD.panel * 4) },
      ledShift: { value: 0 },
    };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'varying vec3 vWorld;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;',
      );
    shader.fragmentShader =
      FLOOR +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
  vec2 p = vWorld.xz, a = abs(p);
  float fineGrain = 0.5, patchy = 0.5;
  if (ledShift >= 0.0) { // 省電不畫顆粒與深淺
    fineGrain = texture2D(grainMap, p * 1.9).r;
    patchy = texture2D(grainMap, p * 0.11).g;
  }
  onCourt = inside(a, vec2(3.05, 6.70));
  onMat = inside(a, vec2(4.25, 8.30));
  vec3 wood = mix(vec3(0.050, 0.026, 0.012), vec3(0.30, 0.165, 0.080), texture2D(grainMap, p * vec2(0.72, 0.36)).b);
  vec3 mat_ = mix(vec3(0.010, 0.062, 0.085), vec3(0.016, 0.205, 0.140), onCourt);
  mat_ *= 0.86 + 0.16 * fineGrain + 0.14 * patchy;
  // 地墊一捲一捲拼起來的淡淡接縫
  float seam = abs(abs(a.x - 1.0) - 0.53), wide = max(fwidth(p.x), 0.004);
  mat_ *= 1.0 - 0.22 * (0.004 / wide) * clamp(1.5 - seam / wide, 0.0, 1.0);
  vec3 ground = mix(wood, mat_, onMat);
  ground = mix(ground, vec3(0.80, 0.83, 0.82), courtLines(p, a) * (0.90 + 0.10 * fineGrain));
  // 燈光集中在球場，往外漸暗；廣告板外是走道，幾乎全黑
  vec2 beyond = max(a - vec2(3.5, 7.2), 0.0);
  float pool = exp(-dot(beyond, beyond) * 0.13);
  ground *= pool * mix(0.30, 1.0, inside(a, board.xy));
  // 廣告板底部的接觸陰影
  vec2 gap = board.xy - a;
  ground *= 0.35 + 0.65 * smoothstep(0.0, 0.35, min(gap.x, gap.y));
  diffuseColor.rgb = ground;`,
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
  // LED 倒影：越斜看越明顯；由上往下看時幾乎沒有，直接略過
  if (ledShift >= 0.0 && a.x < board.x && a.y < board.y) {
    vec3 ray = reflect(normalize(vWorld - cameraPosition), vec3(0.0, 1.0, 0.0));
    float grazing = 1.0 - ray.y, gloss = (0.05 + 0.75 * grazing * grazing * grazing * grazing) * mix(1.0, 0.42, onMat);
    if (gloss > 0.035) outgoingLight += ledMirror(p, ray) * gloss * (0.8 + 0.4 * patchy);
  }
#include <opaque_fragment>`,
        );
  };
  const floor = new T.Mesh(new T.PlaneGeometry(44, 48), material);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.renderOrder = 4; // 最後畫：被球員、看台擋住的地方不必上色
  floor.userData.uniforms = uniforms;
  return floor;
}
/** 球網：網面依真實的 2 cm 網目在著色器裡畫，近看是一格一格，遠看是均勻的半透明。 */
function netGroup() {
  const group = new T.Group(),
    N = 32,
    top = x => 1.524 + 0.026 * (x / 3.05) ** 2,
    at = [],
    uv = [],
    index = [],
    tape = new Builder(),
    half = 3.03;
  for (let i = 0; i <= N; i++) {
    const x = -half + (2 * half * i) / N;
    at.push(x, top(x) - 0.03, 0, x, top(x) - 0.76, 0);
    uv.push(x, 0.03, x, 0.76);
    if (i < N) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    if (i === N) break;
    // 白色網帶（對折的布，有厚度）與下緣的細繩
    const b = x + (2 * half) / N,
      mid = (top(x) + top(b)) / 2,
      tilt = Math.atan2(top(b) - top(x), b - x);
    tape.box((x + b) / 2, mid - 0.019, 0, b - x + 0.001, 0.038, 0.009, 0xf4f3ec, { tilt });
    tape.box((x + b) / 2, mid - 0.76, 0, b - x, 0.007, 0.007, 0x2a241f, { tilt });
  }
  for (const s of [-1, 1]) tape.box(s * half, top(half) - 0.38, 0, 0.008, 0.76, 0.008, 0x2a241f);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(at, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  const web = new T.Mesh(
    g,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      vertexShader:
        'varying vec2 vAt;\nvoid main() { vAt = uv / 0.02; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
varying vec2 vAt;
void main() {
  vec2 px = fwidth(vAt), wide = vec2(0.15), draw = clamp(wide, px, vec2(0.5)), soft = px * 1.5;
  vec2 d = 1.0 - abs(fract(vAt) * 2.0 - 1.0);
  vec2 cord = smoothstep(draw + soft, draw - soft, d) * clamp(wide / draw, 0.0, 1.0);
  cord = mix(cord, wide, clamp(px * 2.0 - 1.0, 0.0, 1.0));
  gl_FragColor = vec4(vec3(0.016, 0.013, 0.011), mix(cord.x, 1.0, cord.y) * 0.95);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    }),
  );
  const band = new T.Mesh(tape.geometry(), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  band.castShadow = true;
  group.add(web, band);
  return group;
}
export class Court {
  constructor(scene) {
    this.group = new T.Group();
    scene.add(this.group);
    const g = this.group;
    this.arena = new Arena(g);
    this.floor = floorMesh(this.arena.led);
    this.net = netGroup();
    g.add(this.floor, this.net);
    for (const side of [-1, 1]) {
      const stamp = lettering(g, 'SHUTTLE CLUB', 2.9, 0.44, '#7fb3b0');
      stamp.position.set(0, 0.004, side * 7.5);
      stamp.rotation.set(-Math.PI / 2, 0, side > 0 ? 0 : Math.PI);
    }
    this.refs = new T.Group();
    g.add(this.refs);
    for (const p of points) {
      ring(this.refs, 0.24, 0xc6dab4).position.set(p.pos.x, 0.018, p.pos.z);
    }
    this.scuff = mesh(
      g,
      new T.CircleGeometry(1, 20),
      new T.MeshBasicMaterial({ color: 0xe2edbc, transparent: true, opacity: 0.29, depthWrite: false }),
    );
    this.scuff.rotation.x = -Math.PI / 2;
    this.scuff.scale.set(0.095, 0.049, 1);
    this.scuff.visible = false;
    this.goal = ring(g, 0.38, 0xcefa69, 0.075);
    this.goal.visible = false;
    this.cover = mesh(
      g,
      new T.PlaneGeometry(1.75, 1.45),
      new T.MeshBasicMaterial({ color: 0x6cc6f5, transparent: true, opacity: 0.24, depthWrite: false }),
      0,
      0.025,
      0,
    );
    this.cover.rotation.x = -Math.PI / 2;
    this.cover.visible = false;
    const edge = new T.LineLoop(
      new T.BufferGeometry().setFromPoints([
        v(-0.875, -0.725, 0),
        v(0.875, -0.725, 0),
        v(0.875, 0.725, 0),
        v(-0.875, 0.725, 0),
      ]),
      new T.LineBasicMaterial({ color: 0x8dd9ff }),
    );
    this.cover.add(edge);
    this.mark = ring(g, 0.19, 0xffffff);
    this.mark.visible = false;
    this.path = new T.Line(
      new T.BufferGeometry().setFromPoints([v(), v()]),
      new T.LineBasicMaterial({ color: 0xffffff }),
    );
    g.add(this.path);
    this.path.visible = false;
  }
  /** 每個畫格更新球館：計分、觀眾、廣告板捲動、看台顯示。 */
  update(now, dt, quality, camera, score) {
    this.arena.updateScore(score, now);
    this.arena.update(now, dt, quality, camera);
    this.floor.userData.uniforms.ledShift.value = quality === 'eco' ? -1 : this.arena.led.offset.x; // 負數代表省電：不畫倒影與顆粒
  }
  route(from, to) {
    this.path.visible = this.mark.visible = !!to;
    if (!to) return;
    this.mark.position.set(to.x, 0.038, to.z);
    const p = this.path.geometry.attributes.position;
    p.setXYZ(0, from.x, 0.036, from.z);
    p.setXYZ(1, to.x, 0.036, to.z);
    p.needsUpdate = true;
    this.path.geometry.computeBoundingSphere();
  }
}
// 肩部抬升、肘部彎曲、拍柄角度、橫向收拍；各列依序為引拍、擊球、隨揮。

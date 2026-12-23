// 球員的外形：載入 figure.glb（model-src/ 產生）、上色與球衣圖案、髮型與男女體型、精細／簡化切換。
// 骨架與動作不在這裡：外形只是綁在 Player 的關節上，換外形不影響擊球判定。
import * as T from 'three';

/** 頂點權重用的關節編號，順序和 model-src/figure.py 的 BONES 相同。Shirt 沿用上半身的關節。 */
const BONES =
  'Pelvis Chest UpperBody Head Shirt LHip LKnee LFoot LToe LArm LElbow RHip RKnee RFoot RToe RArm RElbow'.split(' ');
const PARTS = [
  'body-m',
  'body-f',
  'head',
  'racket',
  ...['crop', 'sweep', 'curls', 'bob', 'pony', 'bun'].map(s => 'hair-' + s),
];
let library = null;

/** 讀取全部外形（四位球員共用同一份幾何）。缺任何一塊就視為失敗，由呼叫端改用簡易球員。 */
export async function loadFigure(loader) {
  const asset = await loader.loadAsync('./assets/models/figure.glb'),
    found = new Map();
  asset.scene.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry,
      p = g.attributes.position,
      metres = new Float32Array(p.count * 3);
    // 檔案裡的位置是 0.1 mm 的整數
    for (let i = 0; i < p.count; i++) metres.set([p.getX(i) * 1e-4, p.getY(i) * 1e-4, p.getZ(i) * 1e-4], i * 3);
    g.setAttribute('position', new T.BufferAttribute(metres, 3));
    if (g.attributes._kit) g.setAttribute('kit', g.attributes._kit).deleteAttribute('_kit');
    g.computeBoundingSphere();
    found.set(o.name, g);
  });
  for (const name of [...PARTS, ...PARTS.map(p => p + '-lo'), 'number-m', 'number-f'])
    if (!found.has(name)) throw Error('figure.glb 缺少 ' + name);
  library = found;
}

// 球衣圖案直接在著色器裡畫（用綁定姿勢的座標），放大不會糊，也不增加面數。
const PATTERN = /* glsl */ `
varying float vSlot, vGloss, vGirl;
varying vec3 vBind;
uniform vec3 teamTone, teamDeep, teamLight;
float fill(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-5), 0.0, 1.0); } // d < 0 的一側填滿，邊緣剛好一個像素
// 一根羽毛：從 o 往 a 方向長出，回傳遮罩；羽枝越遠越淡，避免閃爍。
float feather(vec2 p, vec2 o, float a, float len, float wide, float px) {
  p -= o;
  float c = cos(a), s = sin(a);
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  float t = p.y / len;
  if (t < 0.0 || t > 1.0) return 0.0;
  p.x += 0.10 * len * t * t;
  float edge = wide * pow(t, 0.55) * sqrt(max(0.0, 1.0 - t * t * t)) - abs(p.x);
  float barb = 0.5 + 0.5 * sin((p.y - abs(p.x) * 1.3) * 420.0);
  float shaft = fill(abs(p.x) - 0.0016);
  return fill(-edge) * max(mix(1.0, 0.62 + 0.38 * barb, smoothstep(0.006, 0.0015, px)), shaft);
}
vec3 jerseyColor(vec3 p) {
  float x = abs(p.x), px = fwidth(p.x) + fwidth(p.y), front = p.z < 0.0 ? 1.0 : -1.0;
  vec3 c = mix(teamDeep, teamTone, smoothstep(0.88, 1.20, p.y));
  // 飛羽：前胸一組往左上散開，背後下襬再一組，像羽球的羽毛
  vec2 q = vec2(p.x * front, p.y);
  float f = 0.0, big = front > 0.0 ? 1.0 : 0.62;
  vec2 root = front > 0.0 ? vec2(0.105, 0.900) : vec2(0.120, 0.885);
  f = max(f, feather(q, root, 0.08, 0.300 * big, 0.030 * big, px) * 0.50);
  f = max(f, feather(q, root, -0.30, 0.345 * big, 0.034 * big, px) * 0.72);
  f = max(f, feather(q, root, -0.70, 0.330 * big, 0.034 * big, px) * 0.95);
  c = mix(c, teamLight, f);
  // 側片
  float side = max(max(abs(p.z) - 0.026 - 0.030 * smoothstep(1.12, 0.90, p.y), p.y - 1.19), 0.10 - x);
  c = mix(c, teamDeep * 0.75, fill(side));
  // 拉克蘭袖：淺色袖子、深色滾邊、隊色雙條袖口
  float raglan = dot(vec2(x - 0.078, p.y - 1.430), vec2(0.8386, 0.5450));
  float arm = dot(vec2(x - 0.235, p.y - 1.36), vec2(0.2720, -0.9623));
  vec3 sleeve = teamLight;
  sleeve = mix(sleeve, teamTone, fill(0.143 - arm));
  sleeve = mix(sleeve, teamTone, fill(abs(arm - 0.131) - 0.0032));
  c = mix(c, sleeve, fill(-raglan));
  return mix(c, teamDeep, fill(abs(raglan) - 0.0030));
}
vec3 shortsColor(vec3 p, vec3 c) {
  if (vGirl > 0.5) { // 褲裙：裙襬一圈隊色、一圈白
    c = mix(c, teamTone, fill(p.y - 0.632));
    return mix(c, vec3(0.86), fill(abs(p.y - 0.6385) - 0.0024));
  }
  float band = abs(p.z + 0.002) - 0.013;
  c = mix(c, vec3(0.86), fill(max(band - 0.004, 0.10 - abs(p.x))));
  return mix(c, teamTone, fill(max(band, 0.10 - abs(p.x))));
}
`;
function dyeKit(shader) {
  Object.assign(shader.uniforms, this.userData.tones);
  shader.vertexShader =
    /* glsl */ `
attribute vec2 kit;
varying float vSlot, vGloss, vGirl;
varying vec3 vBind;
uniform vec3 skinTone, teamTone, hairTone;
uniform float girl;
` +
    shader.vertexShader
      .replace(
        '#include <color_vertex>',
        /* glsl */ `#include <color_vertex>
  vColor.rgb *= color.rgb; // 檔案存的是平方根
  vSlot = kit.x; vGloss = kit.y * 0.01; vBind = position; vGirl = girl;
  if (kit.x == 1.0) vColor.rgb *= skinTone * vec3(1.06, 0.99, 0.95);
  else if (kit.x == 3.0) vColor.rgb *= hairTone;
  else if (kit.x == 5.0) vColor.rgb *= teamTone;`,
      )
      // 女生才有的睫毛、唇色：男生時縮成一點，不必另外一份頭部模型
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  if (kit.x == 4.0 && girl < 0.5) transformed = vec3(0.0);',
      );
  shader.fragmentShader =
    PATTERN +
    shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
  if (vSlot > 1.5 && vSlot < 2.5) diffuseColor.rgb *= jerseyColor(vBind);
  else if (vSlot > 5.5) diffuseColor.rgb = shortsColor(vBind, diffuseColor.rgb);`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vGloss;')
      // 邊緣一點點亮光，球員和深色背景才分得開
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `outgoingLight += diffuseColor.rgb * 0.45 * pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
#include <opaque_fragment>`,
      );
}
/** 背號貼圖：小字隊名＋大號碼。字型載入後會重畫一次。 */
function numberTexture(label) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const texture = new T.CanvasTexture(canvas),
    ctx = canvas.getContext('2d');
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  const draw = () => {
    ctx.clearRect(0, 0, 256, 256);
    ctx.fillStyle = '#f4f8f6';
    ctx.textAlign = 'center';
    ctx.font = '700 34px "Barlow Semi Condensed", Arial, sans-serif';
    ctx.fillText([...'SHUTTLE'].join('\u200a'), 128, 44);
    ctx.font = '700 208px "Barlow Semi Condensed", Arial, sans-serif';
    ctx.fillText(label, 128, 214);
    texture.needsUpdate = true;
  };
  draw();
  document.fonts?.load('700 208px "Barlow Semi Condensed"').then(draw, () => {});
  return texture;
}
/** 拍線：直線 15 條、橫線 19 條，長度貼著拍框。 */
function stringBed() {
  const edge = k => (1 - Math.abs(k) ** 2.35) ** (1 / 2.35),
    at = [];
  for (let i = -7; i <= 7; i++)
    at.push(0.01456 * i, 0.54 - 0.158 * edge(i / 8), 0, 0.01456 * i, 0.54 + 0.158 * edge(i / 8), 0);
  for (let i = -9; i <= 9; i++)
    at.push(-0.1165 * edge(i / 10), 0.54 + 0.0158 * i, 0, 0.1165 * edge(i / 10), 0.54 + 0.0158 * i, 0);
  return new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(at, 3));
}

export class Figure {
  /** joints：關節名稱 → Player 的關節；rest：關節名稱 → 綁定姿勢的位置。 */
  constructor(player, joints, rest) {
    this.player = player;
    const team = new T.Color(player.teamColor),
      { h, s, l } = team.getHSL({}, T.SRGBColorSpace),
      hsl = (a, b, c) => new T.Color().setHSL((a + 1) % 1, Math.min(1, b), c, T.SRGBColorSpace);
    const material = (this.material = new T.MeshStandardMaterial({ vertexColors: true }));
    this.tones = material.userData.tones = {
      skinTone: { value: new T.Color() },
      hairTone: { value: new T.Color() },
      teamTone: { value: team },
      teamDeep: { value: hsl(h + (h > 0.3 ? 0.035 : -0.03), s, l * 0.52) },
      teamLight: { value: hsl(h, s * 0.75, 0.93) },
      girl: { value: 0 },
    };
    material.onBeforeCompile = dyeKit;
    this.home = ['teamTone', 'teamDeep', 'teamLight'].map(k => this.tones[k].value.clone());
    // 球拍用另一份材質：除了隊色可以單獨換，其他都和身體共用。
    const frame = (this.frame = new T.MeshStandardMaterial({ vertexColors: true }));
    frame.userData.tones = { ...this.tones, teamTone: { value: team.clone() } };
    frame.onBeforeCompile = dyeKit;
    const skeleton = new T.Skeleton(
      BONES.map(n => (n === 'Shirt' ? joints.UpperBody : joints[n])),
      BONES.map(n => new T.Matrix4().makeTranslation(rest[n].clone().negate())),
    );
    const skinned = (geometry, mat) => {
      const m = new T.SkinnedMesh(geometry, mat);
      m.bind(skeleton, new T.Matrix4());
      m.frustumCulled = false;
      player.root.add(m);
      return m;
    };
    this.body = skinned(library.get('body-m'), material);
    this.head = skinned(library.get('head'), material);
    this.number = skinned(
      library.get('number-m'),
      new T.MeshStandardMaterial({
        map: numberTexture(player.number),
        transparent: true,
        depthWrite: false,
        roughness: 0.9,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
    this.hair = new T.Mesh(library.get('hair-crop'), material);
    player.head.add(this.hair);
    this.racket = new T.Mesh(library.get('racket'), frame);
    player.racket.add(this.racket);
    for (const m of [this.body, this.head, this.hair, this.racket]) {
      m.castShadow = true;
      m.userData.figure = true;
    }
    player.strings.geometry.dispose();
    player.strings.geometry = stringBed();
    this.fine = true;
    this.headRest = rest.Head;
  }
  /** 換性別、髮型、膚色、髮色。 */
  dress({ gender, style, skin, hair }) {
    this.sex = gender === 'female' ? 'f' : 'm';
    this.style = library.has('hair-' + style) ? style : 'crop';
    this.tones.skinTone.value.set(skin);
    this.tones.hairTone.value.set(hair);
    this.tones.girl.value = gender === 'female' ? 1 : 0;
    this.number.geometry = library.get('number-' + this.sex);
    this.show();
  }
  /** 球衣（kit：tone、deep、light 三色）與球拍（racket：顏色）；沒給就用原本的隊色。 */
  equip(gear) {
    const { teamTone, teamDeep, teamLight } = this.tones,
      kit = gear?.kit;
    [teamTone, teamDeep, teamLight].forEach((u, i) => {
      if (kit) u.value.set([kit.tone, kit.deep, kit.light][i]);
      else u.value.copy(this.home[i]);
    });
    const racket = this.frame.userData.tones.teamTone.value;
    if (gear?.racket) racket.set(gear.racket);
    else racket.copy(teamTone.value);
  }
  show() {
    const part = name => library.get(name + (this.fine ? '' : '-lo'));
    this.body.geometry = part('body-' + this.sex);
    this.head.geometry = part('head');
    this.hair.geometry = part('hair-' + this.style);
    this.racket.geometry = part('racket');
  }
  /**
   * 依畫面上的大小換精細或簡化模型。pixels：球員在畫面上大約多高；
   * 「精緻」一律精細、「省電」一律簡化。換回時留一點緩衝，不會在界線上來回跳。
   */
  setDetail(quality, pixels) {
    const fine = quality === 'high' || (quality !== 'eco' && pixels > (this.fine ? 230 : 270));
    if (fine === this.fine) return;
    this.fine = fine;
    this.show();
  }
  /** 外觀編輯器的半身像：綁定姿勢的靜態複本，共用幾何與材質。 */
  bust() {
    const group = new T.Group(),
      hair = new T.Mesh(library.get('hair-' + this.style), this.material);
    hair.position.copy(this.headRest);
    group.add(
      new T.Mesh(library.get('body-' + this.sex), this.material),
      new T.Mesh(library.get('head'), this.material),
      hair,
    );
    return group;
  }
}

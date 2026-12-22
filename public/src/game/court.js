// 球館：球場、看台、觀眾、計分板與六點標記。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import { bar, mat, mesh, points, ring, v } from './core.js';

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
export function seatedCrowd(group) {
  const vertices = [],
    normals = [],
    colors = [],
    indices = [];
  const sphere = new T.SphereGeometry(1, 8, 6),
    cube = new T.BoxGeometry(),
    P = v(),
    N = v();
  function part(geo, x, y, z, w, h, d, color) {
    const tint = new T.Color(color),
      offset = vertices.length / 3;
    for (let i = 0; i < geo.attributes.position.count; i++) {
      P.fromBufferAttribute(geo.attributes.position, i);
      N.fromBufferAttribute(geo.attributes.normal, i)
        .set(N.x / w, N.y / h, N.z / d)
        .normalize();
      vertices.push(x + w * P.x, y + h * P.y, z + d * P.z);
      normals.push(N.x, N.y, N.z);
      colors.push(tint.r, tint.g, tint.b);
    }
    for (const index of geo.index.array) indices.push(offset + index);
  }
  part(sphere, 0, 0.25, 0, 0.17, 0.24, 0.115, 0x9fb8b2);
  part(sphere, 0, 0.58, 0.006, 0.1, 0.12, 0.1, 0xcb9a79);
  part(sphere, 0, 0.63, -0.006, 0.101, 0.077, 0.102, 0x493931);
  for (const side of [-1, 1]) {
    part(cube, side * 0.091, 0.041, 0.103, 0.133, 0.135, 0.32, 0x344953);
    part(cube, side * 0.091, -0.12, 0.225, 0.095, 0.28, 0.1, 0x344953);
    part(sphere, side * 0.091, -0.25, 0.25, 0.064, 0.045, 0.095, 0x839699);
    part(sphere, side * 0.153, 0.18, 0.08, 0.044, 0.125, 0.052, 0x9fb8b2);
  }
  sphere.dispose();
  cube.dispose();
  const geo = new T.BufferGeometry();
  geo.setIndex(indices);
  for (const [name, array] of [
    ['position', vertices],
    ['normal', normals],
    ['color', colors],
  ])
    geo.setAttribute(name, new T.Float32BufferAttribute(array, 3));
  const clock = { value: 0 },
    material = new T.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = shader => {
    shader.uniforms.crowdTime = clock;
    shader.vertexShader =
      'uniform float crowdTime;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ntransformed.x += max(0.0,position.y)*0.034*sin(crowdTime*1.35+instanceMatrix[3].z*2.9+instanceMatrix[3].x);',
      );
  };
  const people = new T.InstancedMesh(geo, material, 192),
    matrix = new T.Matrix4();
  const palette = [0xcbe3eb, 0xefc8ac, 0x9cb5d7, 0xe1dca9, 0xe8b5ab];
  let n = 0;
  for (const side of [-1, 1])
    for (let row = 0; row < 3; row++)
      for (let seat = 0; seat < 32; seat++) {
        if ((seat * 7 + row * 3 + side + 1) % 9 < 3) continue;
        const scale = 0.88 + 0.035 * ((seat + row) % 6);
        matrix
          .makeRotationY((-side * Math.PI) / 2)
          .scale(v(scale, scale, scale))
          .setPosition(side * (6.6 + row * 0.85), row * 0.48 + 0.66, (seat - 15.5) * 0.66);
        people.setMatrixAt(n, matrix);
        people.setColorAt(n, new T.Color(palette[(seat + row * 3) % palette.length]));
        n++;
      }
  people.count = n;
  group.add(people);
  return { people, clock };
}
export function arenaDetails(group) {
  const pieces = [];
  function box(x, y, z, w, h, d, color, tilt = 0) {
    const matrix = new T.Matrix4()
      .makeRotationZ(tilt)
      .scale(v(w, h, d))
      .setPosition(x, y, z);
    pieces.push([matrix, color]);
  }
  const steel = 0x37505b,
    steps = 0xb4c7c3;
  for (const z of [-0.26, 0.26]) {
    box(-4.12, 0.95, z, 0.05, 1.9, 0.05, steel, -0.21);
    box(-3.64, 0.82, z, 0.05, 1.64, 0.05, steel, 0.11);
    box(-3.79, 1.74, z, 0.36, 0.045, 0.045, steel);
  }
  for (let i = 1; i <= 5; i++) box(-4.32 + i * 0.063, i * 0.29, 0, 0.1, 0.034, 0.52, steps);
  box(-3.81, 1.53, 0, 0.4, 0.09, 0.58, 0x226d6b);
  box(-3.99, 1.77, 0, 0.065, 0.42, 0.56, 0x226d6b);
  for (const side of [-1, 1])
    for (const z of [-7, -2.3, 2.3, 7]) {
      box(side * 6.1, 5.45, z, 0.34, 0.14, 2.05, steel);
      for (const dz of [-0.62, 0.62]) box(side * 6.1, 5.82, z + dz, 0.035, 0.69, 0.035, steel);
    }
  const metal = new T.InstancedMesh(new T.BoxGeometry(), mat(0xffffff), pieces.length);
  pieces.forEach(([matrix, color], i) => {
    metal.setMatrixAt(i, matrix);
    metal.setColorAt(i, new T.Color(color));
  });
  group.add(metal);
  const lamps = new T.InstancedMesh(
    new T.BoxGeometry(0.3, 0.035, 1.96),
    new T.MeshBasicMaterial({ color: 0xfff4ce }),
    8,
  );
  let i = 0;
  for (const x of [-6.1, 6.1])
    for (const z of [-7, -2.3, 2.3, 7]) lamps.setMatrixAt(i++, new T.Matrix4().makeTranslation(x, 5.37, z));
  group.add(lamps);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 176;
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  mesh(group, new T.PlaneGeometry(3.45, 1.19), new T.MeshBasicMaterial({ map: texture }), 0, 1.42, -11.43);
  for (const x of [-5.9, 5.9]) {
    mesh(group, new T.BoxGeometry(4.35, 0.82, 0.08), mat(0x185852), x, 1.06, -11.43);
    lettering(group, 'SHUTTLE  /  CLUB', 3.8, 0.52, '#e4f9b9').position.set(x, 1.06, -11.37);
  }
  const ctx = canvas.getContext('2d');
  let blue = -1,
    red = -1;
  return score => {
    if (score[0] === blue && score[1] === red) return;
    [blue, red] = score;
    ctx.fillStyle = '#11232c';
    ctx.fillRect(0, 0, 512, 176);
    ctx.fillStyle = '#5bd6eb';
    ctx.fillRect(10, 10, 238, 6);
    ctx.fillStyle = '#ff886d';
    ctx.fillRect(264, 10, 238, 6);
    ctx.textAlign = 'center';
    ctx.font = 'bold 25px sans-serif';
    ctx.fillStyle = '#bed5d4';
    ctx.fillText('BLUE', 130, 49);
    ctx.fillText('RED', 382, 49);
    ctx.fillStyle = '#f0f6cc';
    ctx.font = 'bold 102px monospace';
    ctx.fillText(blue, 130, 148);
    ctx.fillText(red, 382, 148);
    texture.needsUpdate = true;
  };
}
export class Court {
  constructor(scene) {
    this.group = new T.Group();
    scene.add(this.group);
    const g = this.group;
    const floor = (x, z, w, h, y, color) => {
      const m = mesh(g, new T.PlaneGeometry(w, h), mat(color), x, y, z);
      m.rotation.x = -Math.PI / 2;
      m.receiveShadow = true;
      return m;
    };
    floor(0, 0, 70, 70, -0.035, 0x233940);
    // 錯縫木地板使用可重複的小紋理，整片地板只需一個網格。
    const wood = document.createElement('canvas');
    wood.width = 512;
    wood.height = 256;
    const grain = wood.getContext('2d'),
      tones = ['#967552', '#a38260', '#9d7c58', '#a88866'];
    grain.fillStyle = '#866a50';
    grain.fillRect(0, 0, 512, 256);
    for (let row = 0; row < 8; row++) {
      for (let col = -1; col < 2; col++) {
        grain.fillStyle = tones[(row * 3 + col + 5) % tones.length];
        grain.fillRect(col * 256 + (row % 2) * 128, row * 32, 255, 31);
      }
    }
    const planks = new T.CanvasTexture(wood);
    planks.colorSpace = T.SRGBColorSpace;
    planks.wrapS = planks.wrapT = T.RepeatWrapping;
    planks.repeat.set(6, 10);
    const apron = floor(0, 0, 20, 24, -0.028, 0xffffff);
    apron.material.map = planks;
    floor(0, 0, 8.5, 16.6, -0.014, 0x17544f);
    floor(0, 0, 6.1, 13.4, 0, 0x277c66);
    // 看台與燈帶共用材質；座椅以實例化幾何體一次繪製。
    const deck = mat(0x243c49),
      wall = mat(0x132b35);
    const seats = new T.InstancedMesh(new T.BoxGeometry(0.52, 0.28, 0.48), mat(0x49777c), 192);
    const backs = new T.InstancedMesh(new T.BoxGeometry(0.09, 0.38, 0.48), mat(0xffffff), 192);
    const seatColors = [0x406870, 0x4e8085, 0x57868b];
    let seat = 0;
    const matrix = new T.Matrix4();
    for (const side of [-1, 1]) {
      mesh(g, new T.BoxGeometry(22, 2, 0.35), wall, 0, 0.95, side * 11.7);
      if (side === 1) {
        const board = lettering(g, 'SHUTTLE CLUB', 4.8, 0.62);
        board.position.set(0, 1.05, 11.48);
        board.rotation.y = Math.PI;
      }
      for (let row = 0; row < 3; row++) {
        const x = side * (6.6 + row * 0.85),
          y = row * 0.48;
        mesh(g, new T.BoxGeometry(0.9, 0.46 + row * 0.48, 22), deck, x, y / 2 + 0.16, 0);
        for (let i = 0; i < 32; i++) {
          const z = (i - 15.5) * 0.66;
          seats.setMatrixAt(seat, matrix.makeTranslation(x, y + 0.51, z));
          matrix.makeRotationZ(-side * 0.12).setPosition(x + side * 0.23, y + 0.78, z);
          backs.setMatrixAt(seat, matrix);
          backs.setColorAt(seat, new T.Color(seatColors[(row + Math.floor(i / 8)) % 3]));
          seat++;
        }
      }
      floor(side * 4.03, 0, 0.055, 15, 0.004, 0xbad88b);
      const stamp = lettering(g, 'SHUTTLE CLUB', 2.5, 0.38, '#9bb4aa');
      stamp.position.set(0, 0, side * 7.45);
      stamp.rotation.x = -Math.PI / 2;
    }
    g.add(seats, backs);
    this.updateScore = arenaDetails(g);
    this.crowd = seatedCrowd(g);
    // 邊線外緣對齊場界。中線只延伸到各半場的前發球線。
    for (const x of [-3.03, -2.57, 2.57, 3.03]) floor(x, 0, 0.04, 13.4, 0.007, 0xffffff);
    for (const z of [-6.68, -5.94, -1.98, 1.98, 5.94, 6.68]) floor(0, z, 6.1, 0.04, 0.008, 0xffffff);
    for (const s of [-1, 1]) floor(0, s * 4.34, 0.04, 4.72, 0.008, 0xffffff);
    const top = x => 1.524 + 0.026 * (x / 3.05) ** 2,
      wire = [];
    const post = mat(0x315664),
      tape = [];
    for (const x of [-3.05, 3.05]) {
      mesh(g, new T.BoxGeometry(0.27, 0.09, 0.34), post, x + Math.sign(x) * 0.105, 0.045, 0);
      bar(g, v(x, 0, 0), v(x, 1.55, 0), 0.035, post);
    }
    for (let i = 0; i <= 100; i++) {
      const x = -3.05 + (6.1 * i) / 100;
      wire.push(x, top(x) - 0.76, 0, x, top(x), 0);
    }
    for (let i = 0; i < 24; i++) {
      const x = -3.05 + (6.1 * i) / 24,
        b = x + 6.1 / 24;
      const aY = top(x),
        bY = top(b),
        hem = 0.038;
      tape.push(x, aY, 0, x, aY - hem, 0, b, bY, 0, b, bY, 0, x, aY - hem, 0, b, bY - hem, 0);
      for (let j = 0; j <= 13; j++) wire.push(x, top(x) - (0.76 * j) / 13, 0, b, top(b) - (0.76 * j) / 13, 0);
    }
    const band = new T.BufferGeometry();
    band.setAttribute('position', new T.Float32BufferAttribute(tape, 3));
    mesh(
      g,
      band,
      new T.MeshBasicMaterial({
        color: 0xf7f5e9,
        side: T.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    const net = new T.BufferGeometry();
    net.setAttribute('position', new T.Float32BufferAttribute(wire, 3));
    g.add(new T.LineSegments(net, new T.LineBasicMaterial({ color: 0x14222c, transparent: true, opacity: 0.65 })));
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

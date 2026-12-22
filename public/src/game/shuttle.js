// 羽球：外觀、飛行軌跡（物理在 ../physics.js）、落地與影子。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import * as Phys from '../physics.js';
import { clamp, mat, mesh, points, v } from './core.js';
import { _up } from './player.js';
import { aiLevel, playerStrain, trainingPrefs } from './prefs.js';
import { reachAt } from './tactics.js';

export const _q = new T.Quaternion(),
  _look = v(),
  _arc = new T.Quaternion(),
  _still = new T.Quaternion();
// 每一步擺姿態時重複使用，不建立新物件。
const _skirt = v(),
  _held = v(),
  _vel = v(),
  _axis = v(),
  _lying = new T.Quaternion();
// 手動拍面的基準：往正前方這個深度（離網公尺）的標準出球；拍面仰角、方向、力道滑桿是在這個基準上調整。
// 以前用固定的速度與角度，不管站在哪裡都一樣，預設值下從後場吊球、殺球常常打不過網。
export const MANUAL_DEPTH = {
  clear: () => 5.6,
  drop: y => (y > 1.5 ? 1.6 : 1.3),
  smash: () => 4.2,
  kill: () => 3,
  save: () => 3.8,
};
export const SHUTTLE_VISUAL_SCALE = { mobileLandscape: 1.8, desktop: 1.3 };
export function shuttleGeometry(parent) {
  const white = mat(0xfffcf1),
    belt = mat(0x294e5e);
  mesh(parent, new T.SphereGeometry(0.0133, 20, 12, 0, 2 * Math.PI, Math.PI / 2, Math.PI / 2), white);
  mesh(parent, new T.CylinderGeometry(0.0133, 0.0133, 0.012, 20), white, 0, 0.006, 0);
  mesh(parent, new T.CylinderGeometry(0.0135, 0.0135, 0.003, 20), belt, 0, 0.009, 0);
  // 羽軸從皮帶往裙口外張，左右羽片在軸線上形成一道摺痕。
  const verts = [],
    indices = [],
    rows = [
      [0, 0.001],
      [0.45, 0.0015],
      [0.58, 0.004],
      [0.86, 0.0058],
      [1, 0.0004],
    ];
  for (const [t, w] of rows) {
    const y = 0.011 + 0.064 * t,
      r = 0.01 + 0.022 * t;
    verts.push(-w, y, r - 0.001, 0, y, r + 0.0008, w, y, r - 0.001);
  }
  for (let j = 0; j < rows.length - 1; j++)
    for (let i = 0; i < 2; i++) {
      const k = 3 * j + i;
      indices.push(k, k + 1, k + 3, k + 1, k + 4, k + 3);
    }
  const blade = new T.BufferGeometry();
  blade.setIndex(indices);
  blade.setAttribute('position', new T.Float32BufferAttribute(verts, 3));
  blade.computeVertexNormals();
  const feather = mat(0xfffdf7);
  feather.side = T.DoubleSide;
  const feathers = new T.InstancedMesh(blade, feather, 16);
  for (let i = 0; i < 16; i++) feathers.setMatrixAt(i, new T.Matrix4().makeRotationY((i * Math.PI) / 8));
  parent.add(feathers);
  for (const h of [0.041, 0.049]) {
    const radius = 0.01 + (0.022 * (h - 0.011)) / 0.064;
    mesh(parent, new T.TorusGeometry(radius, 0.00085, 5, 32), white, 0, h, 0).rotation.x = Math.PI / 2;
  }
  const query = matchMedia('(pointer:coarse) and (orientation:landscape)');
  const resize = () =>
    parent.scale.setScalar(query.matches ? SHUTTLE_VISUAL_SCALE.mobileLandscape : SHUTTLE_VISUAL_SCALE.desktop);
  resize();
  query.addEventListener('change', resize);
}
/**
 * 球碰到網子的時刻與之後的羽毛朝向。路徑上速度在碰網那一步突然改變，直接照速度擺姿態，羽毛會瞬間翻轉並穿過網子。
 * 擦網：網帶把羽毛往上頂，越過網帶時羽毛在後上方。掛網：羽毛留在擊球方，順著網面往下掉。
 */
function netTouch(pts, cord, fault) {
  if (!cord && fault !== 'net') return null;
  const way = Math.sign(pts[1].z - pts[0].z),
    i = cord
      ? pts.findIndex(p => p.z * way > 0)
      : pts.findIndex((p, n) => n + 1 < pts.length && (pts[n + 1].z - p.z) * way < 0);
  if (i < 1) return null;
  const back = pts[0].clone().sub(pts[1]).setY(0).normalize(),
    lift = T.MathUtils.degToRad(cord ? 28 : 55);
  // 掛網那一步球會被移到網前，方向已經不準，所以提早兩步接手。
  return {
    tau: (cord ? i : Math.max(0, i - 2)) * Phys.STEP,
    cord,
    side: cord ? way : -way, // 碰網後球在網子的哪一側
    rest: back.multiplyScalar(Math.cos(lift)).setY(Math.sin(lift)),
  };
}
/** 單位向量 a 沿最短弧轉向 b，t = 0～1；結果寫回 a。 */
function swingTo(a, b, t) {
  return a.applyQuaternion(_arc.setFromUnitVectors(a, b).slerp(_still, 1 - t));
}
/**
 * 裙口比球頭寬，球貼著網面時羽毛會伸到對面。把羽毛轉到裙口剛好碰到網面為止；高過網帶時不必轉。
 * 裙口在球心後方 length、半徑 radius；與網面的夾角至少要 lean - asin(離網距離 / 球心到裙口邊緣)。
 * since：碰網後幾秒。擦網時先讓網帶把羽毛頂過去，之後才介入。
 */
function clearNet(at, skirt, net, since, scale) {
  const smooth = T.MathUtils.smoothstep,
    gap = at.z * net.side - 0.008,
    length = 0.075 * scale,
    radius = 0.032 * scale,
    reach = Math.hypot(length, radius);
  if (gap >= reach || (net.cord && since <= 0.1)) return;
  const lean = Math.atan2(radius, length) - Math.asin(Math.max(0, gap) / reach),
    now = Math.asin(T.MathUtils.clamp(skirt.z * net.side, -1, 1));
  if (now >= lean) return;
  const low = Phys.netTop(at.x) - (at.y + length * skirt.y - radius),
    angle = now + (lean - now) * smooth(low, -0.06, 0) * (net.cord ? smooth(since, 0.1, 0.2) : 1);
  skirt.z = 0;
  if (skirt.lengthSq() < 1e-6) skirt.set(0, 1, 0);
  skirt.setLength(Math.cos(angle)).setZ(Math.sin(angle) * net.side);
}
export class Shuttlecock {
  constructor(scene) {
    this.model = new T.Group();
    scene.add(this.model);
    shuttleGeometry(this.model);
    this.model.visible = false;
    this.shadow = mesh(
      scene,
      new T.CircleGeometry(1, 32),
      new T.MeshBasicMaterial({ color: 0x163531, transparent: true, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.visible = false;
    this.stem = mesh(
      scene,
      new T.CylinderGeometry(0.02, 0.02, 1, 6, 1, true),
      new T.MeshBasicMaterial({ color: 0xf1f6f4, transparent: true, opacity: 0.6, depthWrite: false }),
    );
    this.stem.visible = false;
    this.bounce = [];
    this.after = 0;
    this.turn = { theta0: 0, axis: v(1, 0, 0) };
  }
  launch(from, to, short, kind, player = null, airTarget = false, prefs = null, incoming = v(), noError = false) {
    const start = from.clone(),
      aim = to.clone();
    // 擊球品質：伸展、低點、跑動、飛撲出拍都會讓出球變差；落點輔助最多減半。跳殺、撲球是自動的預定動作，不算跑動或騰空失衡。
    const quality = context =>
      Phys.shotQuality({
        kind,
        y: start.y,
        stretch: Math.hypot(start.x - player.root.position.x, start.z - player.root.position.z) - 0.65,
        speed: player.pounce > 0 ? 0 : player.vel.length(),
        airborne: !!player.diving?.(),
        assist: prefs ? prefs.aim : player.isHuman ? trainingPrefs().aim : player.side < 0 ? aiLevel().assist : 0.3,
        strain: player.isHuman ? playerStrain() : player.side < 0 ? aiLevel().strain : 1,
        ...context,
      });
    this.errorScale = 0;
    const errs = player && !airTarget && !noError;
    if (errs) {
      this.errorScale = quality().scale;
      // 瞄準偏差（深度、左右）：出界主要來自這裡。
      const a = Phys.aimError(kind, this.errorScale),
        dx = aim.x - start.x,
        dz = aim.z - start.z,
        far = Math.hypot(dx, dz);
      if (far > 1e-3) {
        aim.x += (dx * a.depth - dz * a.side) / far;
        aim.z += (dz * a.depth + dx * a.side) / far;
      }
    }
    const solved = Phys.solveLaunch(start.toArray(), aim.toArray(), kind, airTarget);
    let u = solved.u,
      w = solved.w;
    const dir = v(solved.dir[0], 0, solved.dir[1]),
      time = solved.time;
    let q = null;
    if (player) {
      // 高、低擊球點、伸展與跑動影響出球，不再強行將偏差拉回目標。
      q = quality({ along: player.vel.dot(dir) });
      u = u * q.power + q.push;
      w += q.lift;
    }
    // 接觸模型：拍面法向衝量，回彈係數近似 0.48；以實際入射速度計算出射。
    if (prefs && !airTarget) {
      const solvedV = dir.clone().multiplyScalar(u).setY(w);
      const fwd = Math.sign(aim.z - start.z) || -Math.sign(start.z || 1),
        std = Phys.solveLaunch(start.toArray(), [start.x * 0.5, 0, fwd * (MANUAL_DEPTH[kind]?.(start.y) ?? 4)], kind);
      const heading = Math.atan2(std.dir[0], -std.dir[1]) + prefs.yaw;
      const pitch = Math.atan2(std.w, std.u) + prefs.pitch;
      const manual = v(
        Math.sin(heading) * Math.cos(pitch),
        Math.sin(pitch),
        -Math.cos(heading) * Math.cos(pitch),
      ).multiplyScalar((Math.hypot(std.u, std.w) * prefs.power) / 0.7);
      const desired = manual.lerp(solvedV, prefs.aim);
      const normal = desired.clone().sub(incoming).normalize();
      const restitution = 0.48;
      const offset = start.clone().sub(player.root.position);
      const reachPenalty = clamp((Math.hypot(offset.x, offset.z) - 0.6) * 0.25, 0, 0.16);
      const wrongHand = !prefs.hand && player.backhand !== offset.x * player.side < -0.08;
      const racketSpeed = (desired.dot(normal) + restitution * incoming.dot(normal)) / (1 + restitution);
      const effective = racketSpeed * (1 - reachPenalty) * (wrongHand ? 0.72 : 1);
      const impulse = Math.max(0, (1 + restitution) * (effective - incoming.dot(normal)));
      const outgoing = incoming.clone().addScaledVector(normal, impulse);
      u = Math.hypot(outgoing.x, outgoing.z);
      w = outgoing.y;
      dir.set(outgoing.x, 0, outgoing.z).normalize();
      this.contact = {
        normal: normal.clone(),
        racketSpeed: effective,
        incoming: incoming.length(),
        outgoing: outgoing.length(),
      };
    }
    const cap = Phys.SPEED_CAP[kind] || 85;
    const factor = Math.min(1, cap / Math.hypot(u, w));
    u *= factor;
    w *= factor;
    // 出手偏差（速度、上下、方向）：偏差後由物理決定是否掛網或出界。
    if (errs) {
      const e = Phys.applyShotError({ u, w, dir: [dir.x, dir.z] }, kind, q);
      u = e.u;
      w = e.w;
      dir.set(e.dir[0], 0, e.dir[1]).normalize();
    }
    const result = Phys.simulate({
      start: start.toArray(),
      dir: [dir.x, dir.z],
      u,
      w,
      seconds: airTarget ? time : 8,
      record: true,
      point: v,
    });
    this.points = [start, ...result.path];
    if (this.points.length < 2) this.points.push(start.clone());
    // 每一步累計飛了多遠，翻轉的進度看這個。
    const arc = new Float32Array(this.points.length);
    for (let i = 1; i < arc.length; i++) arc[i] = arc[i - 1] + this.points[i].distanceTo(this.points[i - 1]);
    this.fault = result.fault;
    this.netCord = result.cord;
    this.from = start;
    this.to = this.points.at(-1).clone();
    this.duration = (this.points.length - 1) * Phys.STEP;
    this.bounce = result.landed
      ? Phys.bouncePath(this.to.toArray(), result.vel).map(p => v(p[0], p[1] + 0.03, p[2]))
      : [];
    this.t = 0;
    this.after = 0;
    this.speedScale = 1;
    this.launchSpeed = Math.hypot(u, w);
    // 翻轉：球頭原本沿入射方向（發球時朝下），擊球後由阻力力矩翻向新的飛行方向。
    const out = this.points[1].clone().sub(this.points[0]).normalize(),
      inDir = incoming.lengthSq() > 1 ? incoming.clone().normalize() : v(0, -1, 0);
    const a = out.clone().negate(),
      b = inDir.clone().negate(),
      axis = a.clone().cross(b);
    if (axis.lengthSq() < 1e-6) axis.set(-out.z, 0, out.x);
    if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0);
    this.turn = {
      theta0: a.angleTo(b),
      axis: axis.normalize(),
      arc,
      net: netTouch(this.points, result.cord, result.fault),
    };
    this.model.visible = true;
    this.poseAt(this, 0);
  }
  snapshot() {
    return {
      points: this.points,
      duration: this.duration,
      bounce: this.bounce,
      turn: this.turn,
      fault: this.fault,
      netCord: this.netCord,
      to: this.to,
    };
  }
  // 依飛行時間 tau（物理秒）求位置；超過飛行時間則沿落地彈跳路徑。
  positionAt(rec, tau, out = v()) {
    const pts = rec.points;
    if (tau < rec.duration) {
      const n = Math.max(0, tau) / Phys.STEP,
        i = Math.min(Math.floor(n), pts.length - 2);
      return out.lerpVectors(pts[i], pts[i + 1], n - i);
    }
    const bp = rec.bounce;
    if (!bp?.length) return out.copy(pts.at(-1));
    const n = (tau - rec.duration) * 120,
      i = Math.min(Math.floor(n), bp.length - 2);
    if (i < 0 || bp.length < 2) return out.copy(bp[0]);
    return out.lerpVectors(bp[i], bp[Math.min(i + 1, bp.length - 1)], Math.min(1, n - i));
  }
  /** 只看速度與出拍後翻轉的羽毛朝向（球頭在前、羽毛在後），寫入 out；路徑停住時回傳 null。 */
  flightSkirt(rec, tau, out) {
    const pts = rec.points,
      { theta0, axis, arc } = rec.turn,
      n = Math.max(0, Math.min(tau, rec.duration)) / Phys.STEP,
      k = Math.min(Math.floor(n), pts.length - 2);
    // 前後兩步的方向連續內插，不會每 1/240 秒跳一格，不同幀率看到的朝向才會相同。
    _vel.subVectors(pts[k + 1], pts[k]);
    if (k + 2 < pts.length) _vel.lerp(_axis.subVectors(pts[k + 2], pts[k + 1]), n - k);
    if (_vel.lengthSq() < 1e-12) return null;
    _vel.normalize();
    out.copy(_vel).negate();
    _axis.copy(axis).addScaledVector(_vel, -axis.dot(_vel));
    if (_axis.lengthSq() > 1e-6) {
      const metres = arc[k] + (arc[k + 1] - arc[k]) * (n - k);
      out.applyQuaternion(_q.setFromAxisAngle(_axis.normalize(), Phys.tumbleAngle(theta0, metres)));
    }
    return out;
  }
  /** 羽毛朝向，含碰網前後的過渡。回傳共用的暫存向量，要保留請自行複製。 */
  skirtAt(rec, tau) {
    const skirt = this.flightSkirt(rec, tau, _skirt),
      net = rec.turn.net,
      s = net ? tau - net.tau : -1,
      smooth = T.MathUtils.smoothstep;
    if (!skirt || !net || s < -0.035) return skirt;
    if (net.cord) {
      if (s < 0) return swingTo(skirt, net.rest, smooth(s, -0.035, 0));
      return swingTo(_held.copy(net.rest), skirt, smooth(s, 0.12, 0.4));
    }
    if (s < 0) return skirt;
    if (!this.flightSkirt(rec, net.tau, _held)) _held.copy(net.rest);
    return swingTo(swingTo(_held, net.rest, smooth(s, 0, 0.12)), skirt, smooth(s, 0.25, 0.6));
  }
  poseAt(rec, tau) {
    const m = this.model,
      pts = rec.points;
    this.positionAt(rec, tau, m.position);
    if (tau < rec.duration || !rec.bounce?.length) {
      const skirt = this.skirtAt(rec, tau);
      if (!skirt) return;
      if (rec.turn.net) clearNet(m.position, skirt, rec.turn.net, tau - rec.turn.net.tau, m.scale.x);
      m.quaternion.setFromUnitVectors(_up, skirt);
      (this.landQ ??= new T.Quaternion()).copy(m.quaternion);
    } else {
      // 落地後倒向一側：球頭與羽毛邊緣同時著地，軸線略微朝上。
      const h = _vel.subVectors(pts.at(-1), pts.at(-2) || pts.at(-1)).setY(0);
      if (h.lengthSq() < 1e-9) h.set(0, 0, 1);
      h.normalize();
      // 落在網邊時羽毛倒向場內，不會躺進網子裡。
      const net = rec.turn.net;
      if (net && pts.at(-1).z * net.side < 0.09 * m.scale.x) h.z = -net.side * Math.abs(h.z);
      _lying.setFromUnitVectors(_up, _axis.set(-h.x, 0.25, -h.z).normalize());
      m.quaternion.copy(this.landQ || _lying).slerp(_lying, T.MathUtils.smoothstep(tau - rec.duration, 0, 0.3));
    }
  }
  velocity(out = v()) {
    if (!this.points || this.points.length < 2) return out.set(0, 0, 0);
    const i = Math.min(this.points.length - 2, Math.floor(this.t * (this.points.length - 1)));
    return out.subVectors(this.points[i + 1], this.points[i]).multiplyScalar(1 / Phys.STEP);
  }
  update(dt) {
    if (this.t < 1) {
      const tau = this.t * this.duration + dt * this.speedScale;
      this.t = Math.min(1, tau / this.duration);
      if (this.t >= 1) this.after += tau - this.duration;
    } else this.after += dt * this.speedScale;
    this.poseAt(this, this.t * this.duration + (this.t >= 1 ? this.after : 0));
  }
  reachable(player) {
    const p = this.model.position,
      q = player.root.position;
    return this.t > 0.025 && this.t < 1 && reachAt(player, p, q, player.jumpHeight());
  }
}
// 術語依羽球教材：撲球＝網前把過網高球下壓（net kill）；吊球＝後場輕擊落到對方前場；放網＝網前輕擊回網前。

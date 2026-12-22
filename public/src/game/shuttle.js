// 羽球：外觀、飛行軌跡（物理在 ../physics.js）、落地與影子。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import * as Phys from '../physics.js';
import { clamp, mat, mesh, points, v } from './core.js';
import { _up } from './player.js';
import { aiLevel, trainingPrefs } from './prefs.js';
import { reachAt } from './tactics.js';

export const _q = new T.Quaternion(),
  _look = v(),
  _arc = new T.Quaternion(),
  _still = new T.Quaternion();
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
  // 掛網那一步球會被移到網前，方向已經不準，所以從前一步開始接手。
  return { tau: (cord ? i : i - 1) * Phys.STEP, cord, rest: back.multiplyScalar(Math.cos(lift)).setY(Math.sin(lift)) };
}
/** 單位向量 a 沿最短弧轉向 b，t = 0～1；結果寫回 a。 */
function swingTo(a, b, t) {
  return a.applyQuaternion(_arc.setFromUnitVectors(a, b).slerp(_still, 1 - t));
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
    // 失誤倍率：伸展、低點、跑動、飛撲出拍都會放大出球偏差；落點輔助最多減半。跳殺、撲球是自動的預定動作，不算跑動或騰空失衡。
    this.errorScale = 0;
    const errs = player && !airTarget && !noError;
    if (errs) {
      const off = start.clone().sub(player.root.position),
        assist = prefs ? prefs.aim : player.isHuman ? trainingPrefs().aim : player.side < 0 ? aiLevel().assist : 0.3;
      this.errorScale = Phys.errorScale({
        stretch: Math.hypot(off.x, off.z) - 0.65,
        low: Phys.lowContact(kind, start.y),
        speed: player.pounce > 0 ? 0 : player.vel.length(),
        airborne: !!player.diving?.(),
        assist,
      });
      // 瞄準偏差（深度、左右）：出界主要來自這裡。
      const a = Phys.aimError(kind, this.errorScale),
        d = v(aim.x - start.x, 0, aim.z - start.z);
      if (d.lengthSq() > 1e-6) {
        d.normalize();
        aim.x += d.x * a.depth - d.z * a.side;
        aim.z += d.z * a.depth + d.x * a.side;
      }
    }
    const solved = Phys.solveLaunch(start.toArray(), aim.toArray(), kind, airTarget);
    let u = solved.u,
      w = solved.w;
    const dir = v(solved.dir[0], 0, solved.dir[1]),
      time = solved.time;
    if (player) {
      const offset = start.clone().sub(player.root.position);
      const stretch = Math.max(0, Math.hypot(offset.x, offset.z) - 0.65);
      // 跑動與伸展對出球速度的影響：大力球（高遠、殺球）明顯；吊球、放網是控制球，球員會自己收力，只受一點影響，
      // 否則邊退邊放網會少掉兩成速度，幾乎每球都掛網。
      const touch = kind === 'drop';
      u *= 1 - (touch ? 0.04 : 0.12) * stretch;
      u += player.vel.dot(dir) * (touch ? 0.08 : 0.35);
      w += player.vel.z * player.side * 0.12;
      // 高、低擊球點與伸展程度影響出球，不再強行將偏差拉回目標。
      if (kind === 'smash') w -= Math.max(0, 2.28 - start.y) * 2.5;
      if (kind === 'kill') w -= Math.max(0, 1.9 - start.y) * 1.6;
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
      player.root.updateMatrixWorld(true);
      const worldQ = player.racket.getWorldQuaternion(new T.Quaternion()),
        shaft = v(0, 1, 0).applyQuaternion(worldQ),
        face = v(0, 0, 1).applyQuaternion(worldQ),
        projected = normal.clone().addScaledVector(shaft, -normal.dot(shaft));
      if (projected.lengthSq() > 0.001) {
        projected.normalize();
        const angle = Math.atan2(shaft.dot(face.clone().cross(projected)), face.dot(projected));
        player.racket.rotateY(angle);
      }
    }
    const cap = Phys.SPEED_CAP[kind] || 85;
    const factor = Math.min(1, cap / Math.hypot(u, w));
    u *= factor;
    w *= factor;
    // 出手偏差（速度、上下、方向）：偏差後由物理決定是否掛網或出界。
    if (errs) {
      const e = Phys.applyShotError({ u, w, dir: [dir.x, dir.z] }, kind, this.errorScale);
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
    });
    this.points = [start, ...result.path.map(p => v(...p))];
    if (this.points.length < 2) this.points.push(start.clone());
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
    this.turn = { theta0: a.angleTo(b), axis: axis.normalize(), net: netTouch(this.points, result.cord, result.fault) };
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
  /** 只看速度與出拍後翻轉的羽毛朝向（球頭在前、羽毛在後）；路徑停住時回傳 null。 */
  flightSkirt(rec, tau) {
    const pts = rec.points,
      k = Math.min(Math.floor(Math.max(0, Math.min(tau, rec.duration)) / Phys.STEP), pts.length - 2),
      vel = pts[k + 1].clone().sub(pts[k]);
    if (vel.lengthSq() < 1e-12) return null;
    vel.normalize();
    const skirt = vel.clone().negate(),
      axis = rec.turn.axis.clone().addScaledVector(vel, -rec.turn.axis.dot(vel));
    if (axis.lengthSq() > 1e-6)
      skirt.applyQuaternion(_q.setFromAxisAngle(axis.normalize(), Phys.turnoverAngle(rec.turn.theta0, tau)));
    return skirt;
  }
  /** 羽毛朝向，含碰網前後的過渡。 */
  skirtAt(rec, tau) {
    const skirt = this.flightSkirt(rec, tau),
      net = rec.turn.net,
      s = net ? tau - net.tau : -1,
      smooth = T.MathUtils.smoothstep;
    if (!skirt || !net || s < -0.035) return skirt;
    if (net.cord) {
      if (s < 0) return swingTo(skirt, net.rest, smooth(s, -0.035, 0));
      return swingTo(net.rest.clone(), skirt, smooth(s, 0.12, 0.4));
    }
    if (s < 0) return skirt;
    const held = this.flightSkirt(rec, net.tau - Phys.STEP) || net.rest.clone();
    return swingTo(swingTo(held, net.rest, smooth(s, 0, 0.12)), skirt, smooth(s, 0.25, 0.6));
  }
  poseAt(rec, tau) {
    const m = this.model,
      pts = rec.points;
    this.positionAt(rec, tau, m.position);
    if (tau < rec.duration || !rec.bounce?.length) {
      const skirt = this.skirtAt(rec, tau);
      if (!skirt) return;
      m.quaternion.setFromUnitVectors(_up, skirt);
      this.landQ = m.quaternion.clone();
    } else {
      // 落地後倒向一側：球頭與羽毛邊緣同時著地，軸線略微朝上。
      const bp = rec.bounce,
        last = pts.at(-1),
        prev = pts.at(-2) || last,
        h = last.clone().sub(prev).setY(0);
      if (h.lengthSq() < 1e-9) h.set(0, 0, 1);
      h.normalize();
      const lying = new T.Quaternion().setFromUnitVectors(_up, v(-h.x, 0.25, -h.z).normalize()),
        from = this.landQ || lying;
      m.quaternion.copy(from).slerp(lying, T.MathUtils.smoothstep(tau - rec.duration, 0, 0.3));
    }
  }
  velocity() {
    if (!this.points || this.points.length < 2) return v();
    const i = Math.min(this.points.length - 2, Math.floor(this.t * (this.points.length - 1)));
    return this.points[i + 1].clone().sub(this.points[i]).multiplyScalar(240);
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

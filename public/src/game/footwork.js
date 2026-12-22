// 步法：側移、後退與小幅調整時的程序化步伐（往前快跑仍用實拍跑步）。
// 支撐腳固定在球場上不滑動；離理想站位太遠才抬腳換步，落點預留移動量。
// 腿用兩節 IK 解出髖、膝角度，膝蓋一定朝腳尖方向彎；左右腳保持間距，不會交叉。
import * as T from 'three';

const THIGH = 0.4,
  SHIN = 0.35,
  LEG = 0.748,
  SOLE = 0.064,
  HIP = 0.15,
  GAP = 0.17;
const clamp = T.MathUtils.clamp,
  smooth = T.MathUtils.smoothstep;
const _r = new T.Vector3(),
  _f = new T.Vector3(),
  _t = new T.Vector3(),
  _a = new T.Vector3(),
  _h = new T.Vector3();
const _q = new T.Quaternion(),
  _up = new T.Vector3(0, 1, 0);

export class Footwork {
  constructor(player) {
    this.p = player;
    this.feet = [0, 1].map(() => ({ pos: new T.Vector3(), swing: null, lift: 0 }));
    this.ready = false;
    this.last = -1;
    this.pelvis = 0.72;
  }
  reset() {
    this.ready = false;
    this.last = -1;
    for (const f of this.feet) {
      f.swing = null;
      f.lift = 0;
    }
  }
  /** 實拍腿部接手期間只做標記；換回步伐的那一幀，才以畫面上的腳位置（上次繪製的矩陣）作為踩地點，切換時不跳。 */
  sync() {
    this.ready = false;
  }
  capture() {
    const root = this.p.root.position,
      h = this.p.visualYaw || 0,
      r = _r.set(Math.cos(h), 0, -Math.sin(h));
    this.feet.forEach((f, i) => {
      f.pos.setFromMatrixPosition(this.p.legs[i].shoe.matrixWorld);
      f.pos.y = 0;
      f.swing = null;
      f.lift = 0;
      // 剛被移到新位置（換發球站位、重設）還沒重新繪製時，矩陣是舊位置：改用標準站位
      if (Math.hypot(f.pos.x - root.x, f.pos.z - root.z) > 0.8) this.ideal(i, f.pos, root, r, 0.18);
    });
    this.ready = true;
  }
  ideal(i, out, root, r, W) {
    return out
      .copy(root)
      .addScaledVector(r, (i ? 1 : -1) * W)
      .setY(0);
  }
  /** 左右腳至少相距 GAP（沿身體左右方向），落點也不超出腿能搆到的範圍。 */
  constrain(i, target, root, r, reach) {
    const o = this.feet[1 - i],
      other = o.swing ? o.swing.to : o.pos,
      s = i ? 1 : -1;
    const u = _a.subVectors(target, root).dot(r),
      uo = _h.subVectors(other, root).dot(r);
    if (s * (u - uo) < GAP) target.addScaledVector(r, uo + s * GAP - u);
    const hip = _h
        .copy(root)
        .addScaledVector(r, s * HIP)
        .setY(0),
      d = _a.subVectors(target, hip),
      n = d.length();
    if (n > reach) target.copy(hip).addScaledVector(d, reach / n);
    return target;
  }
  /** 每幀：更新換步中的腳、決定下一步，回傳骨盆高度。h＝身體朝向（世界 yaw）。 */
  update(dt, h) {
    const p = this.p,
      root = p.root.position,
      vel = p.vel,
      speed = Math.hypot(vel.x, vel.z);
    if (!this.ready) this.capture();
    const r = _r.set(Math.cos(h), 0, -Math.sin(h));
    const lat = speed > 0.05 ? Math.abs(vel.x * r.x + vel.z * r.z) / speed : 0;
    const move = Math.min(1, speed / 2.2);
    // 移動越快站得越低（側滑步時更明顯），腳也張得越開
    const pelvis = 0.715 - 0.045 * move * (0.4 + 0.6 * lat);
    const reach = Math.sqrt(LEG * LEG - (pelvis - SOLE) ** 2) * 0.93;
    const W = 0.18 + 0.05 * lat * move,
      dur = clamp(0.2 - 0.024 * speed, 0.11, 0.2);
    let hop = 0;
    this.feet.forEach((f, i) => {
      const s = f.swing;
      if (!s) {
        f.lift = 0;
        return;
      }
      s.t += dt;
      const k = Math.min(1, s.t / s.dur);
      // 落點跟著目前速度更新：到落地時身體會移到哪裡，腳就踩在那裡再往前一點
      this.ideal(i, s.to, root, r, W).addScaledVector(vel, Math.max(0, s.dur - s.t) + dur * 0.45);
      this.constrain(i, s.to, root, r, reach);
      f.pos.lerpVectors(s.from, s.to, smooth(k, 0, 1));
      f.lift = s.h * Math.sin(Math.PI * k);
      hop = Math.max(hop, Math.sin(Math.PI * k) * move);
      if (k >= 1) {
        f.pos.copy(s.to);
        f.swing = null;
        f.lift = 0;
      }
    });
    // 快速移動時允許短暫騰空（前一步快落地就起下一步），像側滑步的小跳
    const busy = this.feet.some(f => f.swing && f.swing.t < f.swing.dur * (speed > 2.4 ? 0.7 : 1));
    // 踩地的腳快搆不到（身體離開太快）就算另一腳還在空中也要換步，否則腳會被拖著走
    const stretched = this.feet.some(
      (f, i) =>
        !f.swing &&
        Math.hypot(f.pos.x - root.x - r.x * (i ? HIP : -HIP), f.pos.z - root.z - r.z * (i ? HIP : -HIP)) > reach * 0.97,
    );
    if ((!busy || stretched) && dt > 0) {
      const thr = speed > 0.3 ? 0.05 + 0.32 * speed * dur : 0.13;
      let best = -1,
        score = 0;
      this.feet.forEach((f, i) => {
        if (f.swing) return;
        const want = this.ideal(i, _t, root, r, W).addScaledVector(vel, 0.05),
          err = Math.hypot(f.pos.x - want.x, f.pos.z - want.z);
        if (err < thr) return;
        // 側移時由移動方向那隻腳先跨（側滑步），連續兩步避免同一隻腳
        let sc =
          err + 0.04 * Math.sign((i ? 1 : -1) * (vel.x * r.x + vel.z * r.z)) * lat - (i === this.last ? 0.05 : 0);
        if (sc > score) {
          score = sc;
          best = i;
        }
      });
      if (best >= 0) {
        const f = this.feet[best];
        f.swing = { from: f.pos.clone(), to: f.pos.clone(), t: 0, dur, h: 0.04 + 0.045 * move };
        this.last = best;
      }
    }
    this.pelvis = pelvis + 0.022 * hop - 0.01 * move;
    return this.pelvis;
  }
  /** 兩節腿 IK：腳底踩在 feet[i]，膝蓋朝腳尖方向；腳尖略向外。 */
  solve(h, pelvis) {
    const p = this.p,
      root = p.root.position,
      r = _r.set(Math.cos(h), 0, -Math.sin(h)),
      f = _f.set(-Math.sin(h), 0, -Math.cos(h));
    this.feet.forEach((foot, i) => {
      const s = i ? 1 : -1,
        { hip, knee, shoe } = p.legs[i];
      const d = _a
        .copy(foot.pos)
        .setY(SOLE + foot.lift)
        .sub(
          _h
            .copy(root)
            .addScaledVector(r, s * HIP)
            .setY(pelvis),
        );
      const toeYaw = -s * 0.2;
      let x = d.dot(r),
        z = -d.dot(f);
      const down = -d.y;
      const tx = x * Math.cos(toeYaw) - z * Math.sin(toeYaw);
      z = x * Math.sin(toeYaw) + z * Math.cos(toeYaw);
      x = tx;
      const span = Math.hypot(down, x),
        length = clamp(Math.hypot(span, z), 0.12, LEG);
      const angle = Math.acos(clamp((length ** 2 + THIGH ** 2 - SHIN ** 2) / (2 * length * THIGH), -1, 1));
      hip.rotation.order = 'YZX';
      hip.rotation.set(angle - Math.atan2(z, span), toeYaw, Math.atan2(x, down));
      knee.rotation.set(-Math.acos(clamp((length ** 2 - THIGH ** 2 - SHIN ** 2) / (2 * THIGH * SHIN), -1, 1)), 0, 0);
      // 腳掌保持水平；抬腳時腳尖微微朝下
      shoe.quaternion
        .copy(hip.quaternion)
        .multiply(knee.quaternion)
        .invert()
        .multiply(_q.setFromAxisAngle(_up, toeYaw));
      if (foot.lift > 0.005) shoe.rotateX(-2.5 * foot.lift);
    });
  }
}

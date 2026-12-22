// 球場攝影機：底線轉播、戰術俯視、球員背後視角。
// 由 index.html 拆出；各檔以原生 ES 模組互相匯入，不需建置步驟。
import * as T from 'three';
import { OrbitControls } from 'orbit';
import { base, el, v } from './core.js';
import { isTouch } from './prefs.js';

export class CameraController {
  constructor(canvas, player) {
    this.player = player;
    this.camera = new T.PerspectiveCamera(42, 1, 0.04, 110);
    this.camera.position.set(7.7, 10.6, 13.7);
    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.touches.TWO = null; // 雙指保留給移動與擊球，取消 OrbitControls 的雙指變焦。
    this.orbit.maxPolarAngle = Math.PI * 0.47;
    this.orbit.minDistance = 5;
    this.orbit.maxDistance = 32;
    this.orbit.update();
    this.mode = 0;
    this.first = false;
    this.yaw = 0;
    this.pitch = 0;
    this.blend = 1;
    this.saved = this.camera.position.clone();
    this.aim = v();
    this.orbit.enabled = false;
    this.label();
  }
  // 攝影機在地面上的「畫面往上」方向。俯視角接近垂直時改用攝影機的上方向，避免搖桿方向變成零而無法移動。
  groundForward() {
    const c = this.camera,
      f = c.getWorldDirection(v()).setY(0);
    if (f.lengthSq() < 0.04) {
      const up = v(0, 1, 0).applyQuaternion(c.quaternion).setY(0);
      if (up.lengthSq() > f.lengthSq()) f.copy(up);
    }
    return f.lengthSq() > 1e-8 ? f.normalize() : v(0, 0, -1);
  }
  label() {
    el('mode').textContent = ['底線轉播', '戰術俯視', '球員背後視角'][this.mode];
    el('hint').textContent = this.first
      ? isTouch()
        ? '拖曳轉頭 · 搖桿移動'
        : '拖曳轉頭 · WASD 移動'
      : isTouch()
        ? '點地跑位'
        : 'WASD 移動 · 空白鍵揮拍 · F 吊球／放網 · K 殺球 · J 飛撲 · V 換視角';
  }
  toggle() {
    if (this.mode === 1) {
      this.saved.copy(this.camera.position);
      this.aim.copy(this.orbit.target);
    }
    this.mode = (this.mode + 1) % 3;
    this.first = this.mode === 2;
    this.yaw = this.pitch = 0;
    this.orbit.enabled = false;
    this.from = this.camera.position.clone();
    this.rot = this.camera.quaternion.clone();
    this.blend = 0;
    this.player.head.visible = true;
    this.label();
  }
  broadcast(camera, focus = base) {
    const narrow = Math.max(0, 1 - camera.aspect);
    const wide = camera.aspect >= 1.6 ? 0.7 : 0;
    camera.position.set(focus.x * 0.23, 7.4 + narrow * 4 + wide, 13.1 + narrow * 5 + wide);
    camera.lookAt(focus.x * 0.13, 0.75, Math.max(-0.8, Math.min(0.8, focus.z * 0.09)));
  }
  update(dt) {
    if (this.mode === 1 && this.orbit.enabled) {
      this.orbit.update();
      return;
    }
    const c = this.camera;
    this.blend = Math.min(1, this.blend + dt * 3);
    // 球員背後視角：在球員後上方，越過自己的頭看向整個對場（原本的眼睛高度會被網前的對手擋住）。
    if (this.first) {
      const p = this.player.root.position;
      c.position.set(p.x * 0.85, 2.45, p.z + 2.2);
      c.lookAt(p.x * 0.35, 0.7, p.z - 5.2);
      c.rotateY(this.yaw);
      c.rotateX(this.pitch);
    } else if (this.mode === 0) this.broadcast(c, this.player.root.position);
    else {
      c.position.copy(this.saved);
      c.lookAt(this.aim);
    }
    if (this.blend < 1) {
      const t = this.blend ** 2 * (3 - 2 * this.blend);
      c.position.lerp(this.from, 1 - t);
      c.quaternion.slerp(this.rot, 1 - t);
    } else if (this.mode === 1) {
      this.orbit.target.copy(this.aim);
      this.orbit.enabled = true;
      this.orbit.update();
    }
  }
}
// 羽球：飛行由 src/physics.js 積分（240 Hz、二次阻力），另含碰網、擦網、落地彈跳與擊球後翻轉。

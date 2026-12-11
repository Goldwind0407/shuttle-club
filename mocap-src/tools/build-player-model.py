#!/usr/bin/env python3
"""重建 player.glb 的角色網格（保留骨架與全部動捕片段）。

舊模型是低面數程序化身體：頭大、肢體等粗、平塗。本工具以參數化曲面
重新生成：軀幹有肩/胸/腰收分、四肢有肌肉粗細變化、關節處雙骨權重混合、
頂點色帶側邊拼色與環境遮蔽漸層。骨架、節點、動畫原封不動，
所以遊戲端 IK、步伐、回放都不受影響。

用法：python3 mocap-src/tools/build-player-model.py
輸出：public/assets/models/player.glb（舊檔備份為 player-old.glb）
"""
import json, math, shutil, struct
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
GLB = ROOT / 'public/assets/models/player.glb'

# 骨骼索引（skin joints 順序）
J = {n: i for i, n in enumerate(['Pelvis','Chest','UpperBody','Head','Shirt',
    'LHip','LKnee','LFoot','LToe','LArm','LElbow','RHip','RKnee','RFoot','RToe','RArm','RElbow'])}


class Part:
    def __init__(self):
        self.pos, self.col, self.jnt, self.wgt, self.idx = [], [], [], [], []

    def vert(self, p, color, joints):
        self.pos.append(p); self.col.append(color)
        js = [j for j, _ in joints] + [0] * (4 - len(joints))
        ws = [w for _, w in joints] + [0.0] * (4 - len(joints))
        s = sum(ws) or 1.0
        self.jnt.append(js[:4]); self.wgt.append([w / s for w in ws[:4]])
        return len(self.pos) - 1

    def quad(self, a, b, c, d):
        self.idx += [a, b, c, a, c, d]

    def tube(self, rings, sides=18, cap_start=True, cap_end=True):
        """rings: [(center, rx, rz, color_fn, joints)]，沿路徑的橢圓截面管。
        color_fn(theta, ring_i) -> (r,g,b)；theta=0 在 +x，-z 為正面。"""
        rows = []
        for i, (c, rx, rz, color_fn, joints) in enumerate(rings):
            row = []
            for k in range(sides):
                th = 2 * math.pi * k / sides
                p = (c[0] + rx * math.cos(th), c[1], c[2] + rz * math.sin(th))
                row.append(self.vert(p, color_fn(th, i), joints))
            rows.append(row)
        for i in range(len(rows) - 1):
            for k in range(sides):
                k2 = (k + 1) % sides
                self.quad(rows[i][k], rows[i][k2], rows[i + 1][k2], rows[i + 1][k])
        for cap, row, ring in ((cap_start, rows[0], rings[0]), (cap_end, rows[-1], rings[-1])):
            if not cap:
                continue
            c, _, _, color_fn, joints = ring
            ci = self.vert(c, color_fn(0, 0), joints)
            for k in range(sides):
                k2 = (k + 1) % sides
                if row is rows[0]:
                    self.idx += [ci, row[k2], row[k]]
                else:
                    self.idx += [ci, row[k], row[k2]]

    def ellipsoid(self, center, radii, color, joints, seg=20, rings=14, deform=None):
        rows = []
        for i in range(rings + 1):
            phi = math.pi * i / rings
            row = []
            for k in range(seg):
                th = 2 * math.pi * k / seg
                p = np.array([center[0] + radii[0] * math.sin(phi) * math.cos(th),
                              center[1] + radii[1] * math.cos(phi),
                              center[2] + radii[2] * math.sin(phi) * math.sin(th)])
                if deform:
                    p = deform(p, phi, th)
                shade = 0.86 + 0.14 * max(0.0, math.cos(phi))
                row.append(self.vert(tuple(p), tuple(c * shade for c in color), joints))
            rows.append(row)
        for i in range(rings):
            for k in range(seg):
                k2 = (k + 1) % seg
                self.quad(rows[i][k], rows[i][k2], rows[i + 1][k2], rows[i + 1][k])

    def finish(self):
        pos = np.array(self.pos, dtype=np.float64)
        idx = np.array(self.idx, dtype=np.int64).reshape(-1, 3)
        nrm = np.zeros_like(pos)
        a, b, c = pos[idx[:, 0]], pos[idx[:, 1]], pos[idx[:, 2]]
        fn = np.cross(b - a, c - a)
        for t in range(3):
            np.add.at(nrm, idx[:, t], fn)
        ln = np.linalg.norm(nrm, axis=1, keepdims=True)
        nrm = nrm / np.where(ln == 0, 1, ln)
        return (pos.astype(np.float32), nrm.astype(np.float32),
                np.array(self.col, dtype=np.float32),
                np.array(self.jnt, dtype=np.uint8),
                np.array(self.wgt, dtype=np.float32),
                idx.astype(np.uint32).ravel())


def shade(base, th, side_dark=0.55, front=1.0):
    """側邊拼色 + 正面提亮的頂點色。th: 0=+x, pi/2=+z(背), -pi/2=正面。"""
    side = abs(math.cos(th)) ** 3
    f = front if math.sin(th) < -0.7 else 1.0
    v = (1 - side * (1 - side_dark)) * f
    return tuple(c * v for c in base)


def limb_rings(p0, p1, profile, joint0, joint1, color, blend=0.22):
    """沿 p0->p1 的肢體，profile=[(t, rx, rz)]，兩端與相鄰骨骼混合權重。"""
    rings = []
    for t, rx, rz in profile:
        c = tuple(p0[i] + (p1[i] - p0[i]) * t for i in range(3))
        w1 = min(1.0, max(0.0, (t - (1 - blend)) / blend)) if joint1 is not None else 0.0
        w0 = min(1.0, max(0.0, (blend - t) / blend)) if joint0 is not None else 0.0
        # joint0 是上一段骨骼（起點混合），主骨骼在中間由呼叫端以 joint1=None 表示
        joints = []
        if joint0 is not None and w0 > 0:
            joints.append((joint0, w0))
        main_w = 1.0 - w0 - w1
        rings.append([c, rx, rz, color, joints, main_w, w1])
    return rings


def add_limb(part, p0, p1, profile, main_joint, prev_joint, next_joint, color_fn, sides=18):
    rings = []
    for t, rx, rz in profile:
        c = tuple(p0[i] + (p1[i] - p0[i]) * t for i in range(3))
        joints = []
        if prev_joint is not None and t < 0.25:
            joints.append((prev_joint, (0.25 - t) / 0.25 * 0.55))
        if next_joint is not None and t > 0.75:
            joints.append((next_joint, (t - 0.75) / 0.25 * 0.55))
        joints.append((main_joint, 1.0 - sum(w for _, w in joints)))
        rings.append((c, rx, rz, color_fn, joints))
    part.tube(rings, sides=sides)


WHITE = (1.0, 1.0, 1.0)


def build():
    jersey, skin, face, trim, team = Part(), Part(), Part(), Part(), Part()

    # ── 軀幹球衣：肩寬、胸挺、腰收、下襬微張；正面一條提亮、側邊拼色 ──
    torso = [  # y, rx, rz（Q版：小身體、圓潤寬身）
        (0.84, 0.212, 0.152), (0.92, 0.226, 0.160), (1.00, 0.220, 0.154),
        (1.08, 0.222, 0.156), (1.16, 0.234, 0.160), (1.24, 0.246, 0.162),
        (1.31, 0.254, 0.158), (1.36, 0.256, 0.150), (1.40, 0.232, 0.134),
        (1.435, 0.175, 0.108), (1.455, 0.108, 0.084),
    ]
    rings = []
    for i, (y, rx, rz) in enumerate(torso):
        w_chest = min(1.0, max(0.0, (y - 0.95) / 0.25))
        joints = [(J['UpperBody'], w_chest), (J['Pelvis'], 1 - w_chest)]
        def cf(th, _i, y=y):
            c = shade(WHITE, th, side_dark=0.5)
            if math.sin(th) < -0.92 and 1.02 < y < 1.34:  # 正面中央飾條
                c = tuple(min(1.0, v * 1.25) for v in c)
            if y < 0.90:  # 下襬陰影
                c = tuple(v * 0.8 for v in c)
            return c
        rings.append(((0, y, 0.004), rx, rz, cf, joints))
    jersey.tube(rings, sides=28, cap_start=False)

    # 領口（Trim 白邊）
    trim.tube([((0, 1.448, 0.002), 0.098, 0.076, lambda th, i: (0.92, 0.95, 0.93), [(J['UpperBody'], 1)]),
               ((0, 1.478, 0.0), 0.082, 0.064, lambda th, i: (0.92, 0.95, 0.93), [(J['UpperBody'], 1)])],
              sides=24, cap_start=False, cap_end=False)
    # 脖子
    add_limb(skin, (0, 1.40, -0.005), (0, 1.54, -0.02),
             [(0, 0.062, 0.058), (0.5, 0.056, 0.052), (1, 0.058, 0.054)],
             J['Head'], J['UpperBody'], None, lambda th, i: shade(WHITE, th, 0.82), sides=16)

    # ── 頭：下顎收分、後腦圓潤 ──
    def jaw(p, phi, th):
        t = max(0.0, (phi - 1.9) / 1.24)  # 下半部往下巴收（Q版只收一點）
        p[0] *= 1 - 0.16 * t
        if math.sin(th) < 0:
            p[2] += 0.018 * t
        return p
    face.ellipsoid((0, 1.68, -0.028), (0.232, 0.238, 0.222), WHITE,
                   [(J['Head'], 1)], seg=28, rings=20, deform=jaw)

    for side, sname in ((-1, 'L'), (1, 'R')):
        arm, elbow = J[sname + 'Arm'], J[sname + 'Elbow']
        hip, knee, foot = J[sname + 'Hip'], J[sname + 'Knee'], J[sname + 'Foot']
        sh = (side * 0.235, 1.36, 0)
        el = (side * 0.30, 1.13, 0)
        wr = (side * 0.30, 0.96, -0.12)
        # 袖子（球衣，蓋上臂前 55%）+ 袖口隊色邊
        add_limb(jersey, sh, (side * 0.272, 1.235, 0),
                 [(0, 0.112, 0.110), (0.35, 0.106, 0.104), (0.8, 0.096, 0.094), (1, 0.092, 0.090)],
                 arm, J['UpperBody'], elbow, lambda th, i: shade(WHITE, th, 0.55))
        add_limb(team, (side * 0.272, 1.235, 0), (side * 0.280, 1.205, 0),
                 [(0, 0.080, 0.078), (1, 0.077, 0.075)],
                 arm, None, elbow, lambda th, i: shade(WHITE, th, 0.7))
        # 上臂（三角肌→肱二頭）與前臂（肱橈肌→手腕收細）
        add_limb(skin, sh, el,
                 [(0, 0.096, 0.094), (0.22, 0.092, 0.090), (0.55, 0.080, 0.078),
                  (0.85, 0.066, 0.064), (1, 0.062, 0.060)],
                 arm, J['UpperBody'], elbow, lambda th, i: shade(WHITE, th, 0.85))
        add_limb(skin, el, wr,
                 [(0, 0.064, 0.062), (0.25, 0.070, 0.066), (0.6, 0.058, 0.055),
                  (0.9, 0.046, 0.044), (1, 0.043, 0.041)],
                 elbow, arm, None, lambda th, i: shade(WHITE, th, 0.85))
        # 手掌
        skin.ellipsoid((wr[0], wr[1] - 0.045, wr[2] - 0.01), (0.048, 0.070, 0.052),
                       WHITE, [(elbow, 1)], seg=14, rings=10)

        hp = (side * 0.15, 0.83, 0)
        kn = (side * 0.15, 0.43, 0)
        an = (side * 0.15, 0.08, 0)
        # 大腿（股四頭）與小腿（腓腸肌在上段隆起）
        add_limb(skin, hp, kn,
                 [(0, 0.114, 0.120), (0.25, 0.112, 0.116), (0.55, 0.098, 0.102),
                  (0.85, 0.078, 0.080), (1, 0.070, 0.070)],
                 hip, J['Pelvis'], knee, lambda th, i: shade(WHITE, th, 0.85), sides=20)
        add_limb(skin, kn, an,
                 [(0, 0.068, 0.068), (0.18, 0.080, 0.084), (0.38, 0.076, 0.080),
                  (0.7, 0.056, 0.057), (1, 0.046, 0.047)],
                 knee, hip, foot, lambda th, i: shade(WHITE, th, 0.85), sides=18)
        # 球褲褲管（隊色，蓋大腿上段）+ 褲口白邊
        add_limb(team, (side * 0.15, 0.90, 0), (side * 0.15, 0.52, 0),
                 [(0, 0.134, 0.138), (0.5, 0.128, 0.132), (1, 0.120, 0.124)],
                 hip, J['Pelvis'], knee, lambda th, i: shade(WHITE, th, 0.6), sides=20)
        add_limb(trim, (side * 0.15, 0.535, 0), (side * 0.15, 0.505, 0),
                 [(0, 0.106, 0.110), (1, 0.104, 0.108)],
                 hip, None, knee, lambda th, i: (0.9, 0.93, 0.91), sides=20)
        # 球襪
        add_limb(trim, (side * 0.15, 0.20, 0), (side * 0.15, 0.075, 0),
                 [(0, 0.047, 0.048), (1, 0.040, 0.041)],
                 knee, None, foot, lambda th, i: (0.88, 0.91, 0.89), sides=16)
        # 球鞋：鞋身（白）+ 鞋底（深）+ 隊色飾片
        trim.ellipsoid((side * 0.15, 0.058, -0.05), (0.072, 0.056, 0.155),
                       (0.93, 0.95, 0.94), [(foot, 0.8), (J[sname + 'Toe'], 0.2)], seg=18, rings=12)
        trim.ellipsoid((side * 0.15, 0.018, -0.05), (0.076, 0.024, 0.162),
                       (0.16, 0.20, 0.22), [(foot, 0.8), (J[sname + 'Toe'], 0.2)], seg=18, rings=8)
        team.ellipsoid((side * 0.15, 0.062, 0.045), (0.060, 0.040, 0.055),
                       WHITE, [(foot, 1)], seg=16, rings=10)

    # 連帽：頸後一圈蓬鬆帽兜（隊色）
    jersey.ellipsoid((0, 1.42, 0.115), (0.165, 0.105, 0.085), WHITE,
                     [(J['UpperBody'], 1)], seg=22, rings=14)
    # 骨盆/球褲本體
    rings = []
    for y, rx, rz in [(0.72, 0.210, 0.148), (0.82, 0.222, 0.156), (0.90, 0.212, 0.148), (0.95, 0.195, 0.138)]:
        rings.append(((0, y, 0.002), rx, rz, lambda th, i: shade(WHITE, th, 0.6), [(J['Pelvis'], 1)]))
    team.tube(rings, sides=26, cap_start=False, cap_end=False)

    return [('JerseyMesh', jersey), ('SkinMesh', skin), ('FaceMesh', face),
            ('TrimMesh', trim), ('TeamMesh', team)]


def main():
    data = GLB.read_bytes()
    ln = struct.unpack('<I', data[12:16])[0]
    gltf = json.loads(data[20:20 + ln])
    off = 20 + ln
    bln = struct.unpack('<I', data[off:off + 4])[0]
    old_buf = data[off + 8:off + 8 + bln]

    # 保留所有動畫與 inverseBindMatrices 引用的 bufferView；網格資料附加在後面
    keep_views = set()
    for anim in gltf.get('animations', []):
        for s in anim['samplers']:
            keep_views.add(gltf['accessors'][s['input']]['bufferView'])
            keep_views.add(gltf['accessors'][s['output']]['bufferView'])
    for sk in gltf.get('skins', []):
        keep_views.add(gltf['accessors'][sk['inverseBindMatrices']]['bufferView'])

    buf = bytearray(old_buf)
    def add_view(raw):
        while len(buf) % 4:
            buf.append(0)
        start = len(buf)
        buf.extend(raw)
        gltf['bufferViews'].append({'buffer': 0, 'byteOffset': start, 'byteLength': len(raw)})
        return len(gltf['bufferViews']) - 1

    def add_accessor(view, comp, typ, count, mn=None, mx=None):
        acc = {'bufferView': view, 'componentType': comp, 'type': typ, 'count': count}
        if mn is not None:
            acc['min'], acc['max'] = mn, mx
        gltf['accessors'].append(acc)
        return len(gltf['accessors']) - 1

    parts = build()
    by_name = {m['name']: m for m in gltf['meshes']}
    total = 0
    for name, part in parts:
        pos, nrm, col, jnt, wgt, idx = part.finish()
        total += len(pos)
        prim = by_name[name]['primitives'][0]
        prim['attributes'] = {
            'POSITION': add_accessor(add_view(pos.tobytes()), 5126, 'VEC3', len(pos),
                                     pos.min(0).tolist(), pos.max(0).tolist()),
            'NORMAL': add_accessor(add_view(nrm.tobytes()), 5126, 'VEC3', len(nrm)),
            'COLOR_0': add_accessor(add_view(col.tobytes()), 5126, 'VEC3', len(col)),
            'JOINTS_0': add_accessor(add_view(jnt.tobytes()), 5121, 'VEC4', len(jnt)),
            'WEIGHTS_0': add_accessor(add_view(wgt.tobytes()), 5126, 'VEC4', len(wgt)),
        }
        prim['indices'] = add_accessor(add_view(idx.tobytes()), 5125, 'SCALAR', len(idx))
        print(name, len(pos), 'verts', len(idx) // 3, 'tris')

    # 壓實 buffer：只保留動畫、inverseBindMatrices 與新網格引用的區段
    used = set(keep_views)
    for m in gltf['meshes']:
        for prim in m['primitives']:
            used.add(gltf['accessors'][prim['indices']]['bufferView'])
            for a in prim['attributes'].values():
                used.add(gltf['accessors'][a]['bufferView'])
    new_buf = bytearray()
    for vi in sorted(used):
        view = gltf['bufferViews'][vi]
        raw = bytes(buf[view['byteOffset']:view['byteOffset'] + view['byteLength']])
        while len(new_buf) % 4:
            new_buf.append(0)
        view['byteOffset'] = len(new_buf)
        new_buf.extend(raw)
    buf = new_buf
    gltf['buffers'][0]['byteLength'] = len(buf)
    gltf['asset']['generator'] = 'Shuttle Club (parametric rebuild)'
    js = json.dumps(gltf, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    body = bytes(buf) + b'\0' * ((4 - len(buf) % 4) % 4)
    out = (b'glTF' + struct.pack('<II', 2, 12 + 8 + len(js) + 8 + len(body))
           + struct.pack('<I', len(js)) + b'JSON' + js
           + struct.pack('<I', len(body)) + b'BIN\0' + body)
    backup = ROOT / 'mocap-src/player-old.glb'
    if not backup.exists():
        shutil.copy(GLB, backup)
    GLB.write_bytes(out)
    print(f'total {total} verts, {len(out)//1024} KB (was {len(data)//1024} KB)')


if __name__ == '__main__':
    main()

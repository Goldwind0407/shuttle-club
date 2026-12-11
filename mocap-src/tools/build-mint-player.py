#!/usr/bin/env python3
"""把 Mint「Chibi Boy」(CC0) 綁到現有骨架，保留全部動捕片段。

來源：https://mint.gg/free-3d-models/chibi-boy-character（CC0 1.0）
靜態網格無骨架：先做比例變形對齊現有關節（腳/髖/肩/頭），
再以骨骼線段距離產生權重並沿網格平滑。輸出覆寫 player.glb，
骨架、節點、動畫不動。
"""
import io, json, struct
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'mocap-src/third-party/mint-chibi-boy.glb'
BASE = ROOT / 'mocap-src/player-old.glb'
OUT = ROOT / 'public/assets/models/player.glb'
J = {n: i for i, n in enumerate(['Pelvis','Chest','UpperBody','Head','Shirt',
    'LHip','LKnee','LFoot','LToe','LArm','LElbow','RHip','RKnee','RFoot','RToe','RArm','RElbow'])}


def load_glb(path):
    d = path.read_bytes()
    ln = struct.unpack('<I', d[12:16])[0]
    g = json.loads(d[20:20 + ln]); off = 20 + ln
    bln = struct.unpack('<I', d[off:off + 4])[0]
    return g, d[off + 8:off + 8 + bln]


def accessor(g, buf, i):
    a = g['accessors'][i]; v = g['bufferViews'][a['bufferView']]
    dt = {5126: 'f4', 5123: 'u2', 5125: 'u4', 5121: 'u1'}[a['componentType']]
    n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    return np.frombuffer(buf, dtype=dt, count=a['count'] * n,
                         offset=v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, n).copy()


def warp(p):
    """Mint 座標（腳底 y=0、正面 +z）→ 遊戲骨架座標（正面 -z）。"""
    p = p.copy()
    p[:, 0] *= -0.86           # 左右翻轉（配合 z 翻轉保持手性）+ 收窄
    p[:, 2] *= -0.92
    # 垂直分段對齊：腳0 髖.60→.85 肩1.02→1.36 頭頂1.896→1.94
    src = [0.0, 0.30, 0.60, 0.82, 1.02, 1.30, 1.896]
    dst = [0.0, 0.36, 0.85, 1.12, 1.38, 1.60, 1.94]
    p[:, 1] = np.interp(p[:, 1], src, dst)
    return p


# 骨骼線段（變形後座標）：名稱, 起點, 終點, 影響半徑
def segments():
    segs = [
        ('Pelvis', (0, 0.72, 0), (0, 0.98, 0), 0.30),
        ('UpperBody', (0, 0.98, 0), (0, 1.40, 0), 0.34),
        ('Head', (0, 1.38, -0.02), (0, 1.78, -0.02), 0.42),
    ]
    for s, side in (('L', -1), ('R', 1)):
        segs += [
            (s + 'Arm', (side * 0.24, 1.34, 0), (side * 0.335, 1.10, 0.01), 0.17),
            (s + 'Elbow', (side * 0.335, 1.10, 0.01), (side * 0.375, 0.86, 0.02), 0.15),
            (s + 'Hip', (side * 0.14, 0.85, 0), (side * 0.145, 0.46, 0), 0.24),
            (s + 'Knee', (side * 0.145, 0.46, 0), (side * 0.145, 0.10, 0), 0.19),
            (s + 'Foot', (side * 0.145, 0.10, 0.02), (side * 0.145, 0.03, -0.16), 0.16),
        ]
    return segs


def skin_weights(pos, idx):
    segs = segments()
    w = np.zeros((len(pos), len(J)))
    for name, a, b, radius in segs:
        a, b = np.array(a), np.array(b)
        ab = b - a
        t = np.clip(((pos - a) @ ab) / (ab @ ab), 0, 1)
        d = np.linalg.norm(pos - (a + np.outer(t, ab)), axis=1)
        w[:, J[name]] += np.exp(-(d / radius) ** 2)
    # 頭部強制：y>1.52 幾乎全歸 Head，避免揮拍時頭髮被手臂拉走
    head_k = np.clip((pos[:, 1] - 1.46) / 0.10, 0, 1)
    w *= (1 - head_k)[:, None]
    w[:, J['Head']] += head_k * 2.0
    # 沿網格邊平滑權重，消除接縫硬邊
    tris = idx.reshape(-1, 3)
    edges = np.vstack([tris[:, [0, 1]], tris[:, [1, 2]], tris[:, [2, 0]]])
    edges = np.unique(np.sort(edges, axis=1), axis=0)
    for _ in range(6):
        acc = w.copy(); cnt = np.ones(len(pos))
        np.add.at(acc, edges[:, 0], w[edges[:, 1]])
        np.add.at(acc, edges[:, 1], w[edges[:, 0]])
        np.add.at(cnt, edges[:, 0], 1); np.add.at(cnt, edges[:, 1], 1)
        w = 0.55 * w + 0.45 * (acc / cnt[:, None])
    w /= w.sum(1, keepdims=True)
    top = np.argsort(-w, axis=1)[:, :4]
    tw = np.take_along_axis(w, top, axis=1)
    tw /= tw.sum(1, keepdims=True)
    return top.astype(np.uint8), tw.astype(np.float32)


def main():
    sg, sbuf = load_glb(SRC)
    g, buf0 = load_glb(BASE)
    prim = sg['meshes'][0]['primitives'][0]
    pos = accessor(sg, sbuf, prim['attributes']['POSITION']).astype(np.float64)
    pos[:, 1] += 0.9473
    pos = warp(pos)
    nrm = accessor(sg, sbuf, prim['attributes']['NORMAL']).astype(np.float64)
    nrm[:, 0] *= -1; nrm[:, 2] *= -1
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
    uv = accessor(sg, sbuf, prim['attributes']['TEXCOORD_0']).astype(np.float32)
    idx = accessor(sg, sbuf, prim['indices']).ravel().astype(np.uint32)
    # x/z 同時翻轉是旋轉，三角形繞序不變
    jnt, wgt = skin_weights(pos, idx)
    pos32 = pos.astype(np.float32)

    # 保留動畫與 inverseBindMatrices 的 bufferView，其餘重建
    keep = set()
    for anim in g.get('animations', []):
        for s in anim['samplers']:
            keep.add(g['accessors'][s['input']]['bufferView'])
            keep.add(g['accessors'][s['output']]['bufferView'])
    for sk in g.get('skins', []):
        keep.add(g['accessors'][sk['inverseBindMatrices']]['bufferView'])
    buf = bytearray()
    remap = {}
    for vi in sorted(keep):
        view = g['bufferViews'][vi]
        raw = buf0[view['byteOffset']:view['byteOffset'] + view['byteLength']]
        while len(buf) % 4:
            buf.append(0)
        remap[vi] = len(buf)
        buf.extend(raw)
    for vi, off in remap.items():
        g['bufferViews'][vi]['byteOffset'] = off

    def add_view(raw):
        while len(buf) % 4:
            buf.append(0)
        start = len(buf); buf.extend(raw)
        g['bufferViews'].append({'buffer': 0, 'byteOffset': start, 'byteLength': len(raw)})
        return len(g['bufferViews']) - 1

    def add_acc(view, comp, typ, count, mn=None, mx=None):
        acc = {'bufferView': view, 'componentType': comp, 'type': typ, 'count': count}
        if mn is not None:
            acc['min'], acc['max'] = mn, mx
        g['accessors'].append(acc)
        return len(g['accessors']) - 1

    # 貼圖與材質（Mint 原始三張：diffuse/orm/normal）
    # 只留 diffuse（normal/orm 對這個畫風貢獻小，卻佔近半檔案）
    sg['images'] = sg['images'][:1]
    g['images'] = []
    for img in sg['images']:
        v = sg['bufferViews'][img['bufferView']]
        raw = sbuf[v['byteOffset']:v['byteOffset'] + v['byteLength']]
        g['images'].append({'mimeType': img['mimeType'], 'bufferView': add_view(raw), 'name': img.get('name')})
    g['textures'] = [{'source': 0}]
    g['samplers'] = [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}]
    for t in g['textures']:
        t['sampler'] = 0
    mat = json.loads(json.dumps(sg['materials'][0]))
    mat['name'] = 'Mint'
    mat['pbrMetallicRoughness']['metallicFactor'] = 0.0
    mat['pbrMetallicRoughness']['roughnessFactor'] = 0.85
    mat['pbrMetallicRoughness'].pop('metallicRoughnessTexture', None)
    mat.pop('normalTexture', None)
    g['materials'] = [mat]

    g['meshes'] = [{'name': 'MintMesh', 'primitives': [{
        'attributes': {
            'POSITION': add_acc(add_view(pos32.tobytes()), 5126, 'VEC3', len(pos32),
                                pos32.min(0).tolist(), pos32.max(0).tolist()),
            'NORMAL': add_acc(add_view(nrm.astype(np.float32).tobytes()), 5126, 'VEC3', len(pos32)),
            'TEXCOORD_0': add_acc(add_view(uv.tobytes()), 5126, 'VEC2', len(uv)),
            'JOINTS_0': add_acc(add_view(jnt.tobytes()), 5121, 'VEC4', len(jnt)),
            'WEIGHTS_0': add_acc(add_view(wgt.tobytes()), 5126, 'VEC4', len(wgt)),
        },
        'indices': add_acc(add_view(idx.tobytes()), 5125, 'SCALAR', len(idx)),
        'material': 0,
    }]}]
    # 節點：保留骨骼與 RHand，表面只留一個
    # 節點索引不能動（動畫 channel 以索引指向 RHand 等），表面節點沿用第一個舊表面位置
    surf = next(i for i, n in enumerate(g['nodes']) if 'mesh' in n)
    for i, n in enumerate(g['nodes']):
        if 'mesh' in n:
            g['nodes'][i] = {'name': 'MintSurface', 'mesh': 0, 'skin': 0} if i == surf else {'name': 'UnusedSurface'}
    g['scenes'] = [{'nodes': [0, surf]}]
    g['buffers'][0]['byteLength'] = len(buf)
    g['asset']['generator'] = 'Shuttle Club (Mint Chibi Boy CC0, auto-skinned)'
    g['asset']['copyright'] = 'Character: Mint Chibi Boy, CC0 1.0 (mint.gg)'
    js = json.dumps(g, separators=(',', ':')).encode()
    js += b' ' * ((4 - len(js) % 4) % 4)
    body = bytes(buf) + b'\0' * ((4 - len(buf) % 4) % 4)
    out = (b'glTF' + struct.pack('<II', 2, 12 + 8 + len(js) + 8 + len(body))
           + struct.pack('<I', len(js)) + b'JSON' + js
           + struct.pack('<I', len(body)) + b'BIN\0' + body)
    OUT.write_bytes(out)
    # GitHub 連接器只能推文字檔，附一份 base64 供線上載入（player.js 會解碼）
    import base64
    (OUT.parent / 'player.glb.b64').write_bytes(base64.b64encode(out))
    print(f'{len(pos32)} verts, {len(idx)//3} tris, {len(out)//1024} KB')


if __name__ == '__main__':
    main()

# 把 figure.py 的輸出打包成 public/assets/models/figure.glb。
# 位置用 int16（單位 0.1 mm）、法線 int8、顏色存平方根，檔案約為浮點數的三分之一；figure.js 載入時還原。
import json, pickle, struct, sys
import numpy as np

SRC, DST = sys.argv[1:3]
HEAD = np.array([0, 1.62, -.035])  # 頭髮掛在頭部關節上，用關節的區域座標
g = dict(asset=dict(version='2.0', generator='Shuttle Club model-src'), extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'],
         scene=0, scenes=[dict(nodes=[])], nodes=[], meshes=[], accessors=[], bufferViews=[], buffers=[{}])
blob = bytearray()


def accessor(a, kind, component, target=34962, norm=False):
    """a 每列補到 4 的倍數位元組（glTF 要求）。"""
    size, pad = a.shape[1] * a.itemsize, -(a.shape[1] * a.itemsize) % 4 if target == 34962 else 0
    raw = a.tobytes() if not pad else np.hstack([a.view('u1').reshape(len(a), size), np.zeros((len(a), pad), 'u1')]).tobytes()
    blob.extend(b'\0' * (-len(blob) % 4))
    view = dict(buffer=0, byteOffset=len(blob), byteLength=len(raw), target=target)
    if target == 34962:
        view['byteStride'] = size + pad
    blob.extend(raw)
    g['bufferViews'].append(view)
    x = dict(bufferView=len(g['bufferViews']) - 1, componentType=component, count=len(a), type=kind)
    if norm:
        x['normalized'] = True
    if kind == 'VEC3' and component == 5122:
        x.update(min=a.min(0).tolist(), max=a.max(0).tolist())
    g['accessors'].append(x)
    return len(g['accessors']) - 1


def mesh(name, m):
    v = m['v'] - (HEAD if name.startswith('hair') else 0)
    n = m['n'] / np.maximum(np.linalg.norm(m['n'], axis=1, keepdims=True), 1e-9)
    # 依三角形順序重排頂點，索引較好快取
    order = np.unique(m['f'].ravel(), return_index=True)
    order = order[0][np.argsort(order[1])]
    back = np.zeros(len(v), int)
    back[order] = np.arange(len(order))
    at = dict(POSITION=accessor(np.round(v[order] * 1e4).astype('<i2'), 'VEC3', 5122), NORMAL=accessor(np.round(n[order] * 127).astype('i1'), 'VEC3', 5120, norm=True))
    if 'c' in m:
        at['COLOR_0'] = accessor(np.round(np.sqrt(np.clip(m['c'][order], 0, 1)) * 255).astype('u1'), 'VEC3', 5121, norm=True)
        at['_KIT'] = accessor(np.round(m['k'][order] * [1, 100]).astype('u1'), 'VEC2', 5121)
    if 'uv' in m:
        at['TEXCOORD_0'] = accessor(np.round(m['uv'][order] * 65535).astype('<u2'), 'VEC2', 5123, norm=True)
    if name.split('-')[0] in ('body', 'head', 'number'):
        w = np.maximum(m['w'][order], 0)
        j = np.argsort(-w, 1)[:, :4]
        w = np.take_along_axis(w, j, 1)
        w = np.round(w / w.sum(1, keepdims=True) * 255).astype(int)
        w[:, 0] += 255 - w.sum(1)
        at.update(JOINTS_0=accessor(np.where(w > 0, j, 0).astype('u1'), 'VEC4', 5121), WEIGHTS_0=accessor(w.astype('u1'), 'VEC4', 5121, norm=True))
    g['meshes'].append(dict(name=name, primitives=[dict(attributes=at, indices=accessor(back[m['f']].astype('<u2').reshape(-1, 1), 'SCALAR', 5123, 34963))]))
    g['nodes'].append(dict(name=name, mesh=len(g['meshes']) - 1))
    g['scenes'][0]['nodes'].append(len(g['nodes']) - 1)


for base in ['body-m', 'body-f', 'head', 'racket'] + ['hair-' + s for s in ('crop', 'sweep', 'curls', 'bob', 'pony', 'bun')]:
    for suffix in ('', '-lo'):
        mesh(base + suffix, pickle.load(open(f'{SRC}/{base}{suffix}.pkl', 'rb')))
for v in 'mf':
    mesh('number-' + v, pickle.load(open(f'{SRC}/number-{v}.pkl', 'rb')))
blob.extend(b'\0' * (-len(blob) % 4))
g['buffers'][0]['byteLength'] = len(blob)
js = json.dumps(g, separators=(',', ':')).encode()
js += b' ' * (-len(js) % 4)
open(DST, 'wb').write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(blob)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(blob), 0x004E4942) + blob)
print(f'{DST}：{(28 + len(js) + len(blob)) / 1024:.0f} KB')

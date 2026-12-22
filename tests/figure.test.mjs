// 球員外形檔 figure.glb（model-src/build.py 產生）的檢查：零件齊全、權重正確、簡化版夠省、檔案不會越長越大。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

function readGlb(name) {
  const b = fs.readFileSync(new URL('../public/assets/models/' + name, import.meta.url)), end = 20 + b.readUInt32LE(12);
  return { size: b.length, json: JSON.parse(b.subarray(20, end)), bin: b.subarray(end + 8) };
}
const { size, json, bin } = readGlb('figure.glb');
const mesh = name => json.meshes.find(m => m.name === name)?.primitives[0];
const triangles = name => json.accessors[mesh(name).indices].count / 3;
const styles = ['crop', 'sweep', 'curls', 'bob', 'pony', 'bun'], parts = ['body-m', 'body-f', 'head', 'racket', ...styles.map(s => 'hair-' + s)];
/** 讀出一個頂點屬性，每個頂點一列。 */
function rows(index, read, bytes, width) {
  const a = json.accessors[index], v = json.bufferViews[a.bufferView];
  return Array.from({ length: a.count }, (_, i) => Array.from({ length: width }, (_, k) => bin[read](v.byteOffset + i * v.byteStride + k * bytes)));
}

test('球員外形：男女身體、六種髮型、球拍都有精細版和簡化版', () => {
  for (const p of parts) {
    assert.ok(mesh(p) && mesh(p + '-lo'), '缺少 ' + p);
    assert.ok(triangles(p + '-lo') < triangles(p) * 0.4, `${p} 的簡化版不夠省：${triangles(p + '-lo')} / ${triangles(p)}`);
  }
  for (const [end, limit] of [['', 26000], ['-lo', 7500]])
    for (const s of ['m', 'f']) {
      const total = Math.max(...styles.map(h => triangles('hair-' + h + end))) + triangles('body-' + s + end) + triangles('head' + end) + triangles('racket' + end);
      assert.ok(total <= limit, `一位球員 ${total} 面，上限 ${limit}`);
    }
  assert.ok(size < 1.35e6 && readGlb('player.glb').size < 2.2e5, '模型檔太大');
});

test('球員外形：骨架權重加總為 1、關節編號有效，尺寸合理、左右腳都在地面上', () => {
  for (const p of ['body-m', 'body-f', 'head'].flatMap(p => [p, p + '-lo'])) {
    const at = mesh(p).attributes;
    for (const w of rows(at.WEIGHTS_0, 'readUInt8', 1, 4)) assert.equal(w[0] + w[1] + w[2] + w[3], 255, p + ' 權重');
    for (const j of rows(at.JOINTS_0, 'readUInt8', 1, 4)) assert.ok(Math.max(...j) < 17, p + ' 關節編號');
    const xyz = rows(at.POSITION, 'readInt16LE', 2, 3).map(r => r.map(v => v / 1e4));
    if (!p.startsWith('body')) continue;
    for (const side of [1, -1]) {
      const low = Math.min(...xyz.filter(v => v[0] * side > 0).map(v => v[1]));
      assert.ok(Math.abs(low) < 0.015, `${p} 鞋底高度 ${low}`);
    }
  }
  // 拍面中心在握把往上 0.54 m：擊球判定用的就是這一點
  const ys = rows(mesh('racket').attributes.POSITION, 'readInt16LE', 2, 3).map(r => r.map(v => v / 1e4)), top = Math.max(...ys.map(v => v[1]));
  const wide = ys.reduce((m, v) => (v[0] > m[0] ? v : m));
  assert.ok(Math.abs(wide[1] - 0.54) < 0.04 && top > 0.68 && top < 0.72, `拍面最寬處 ${wide[1]}，拍頂 ${top}`);
});

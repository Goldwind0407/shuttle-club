// 發行檢查：版本號一致、離線快取清單完整。漏改其中一處，離線或慢網路時會混用新舊檔案。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('版本號：package.json、首頁、Service Worker、RELEASE.md 一致', () => {
  const version = JSON.parse(read('package.json')).version, short = 'V' + version.replace(/\.0$/, '');
  const html = read('public/index.html');
  assert.equal(/<meta name="version" content="([^"]*)"/.exec(html)?.[1], version, 'index.html 的 meta version');
  assert.match(html, new RegExp('SHUTTLE CLUB · ' + short.replaceAll('.', '\\.') + '<'), '頁首顯示的版本');
  assert.equal(/const version = '([^']*)'/.exec(read('public/sw.js'))?.[1], version, 'sw.js 的 version');
  assert.equal([...read('RELEASE.md').matchAll(/^## (V[\d.]+)/gm)].at(-1)?.[1], short, 'RELEASE.md 最後一節');
});

test('離線快取清單：包含所有遊戲模組，且列出的檔案都存在', () => {
  const list = /const core = \[([\s\S]*?)\];/.exec(read('public/sw.js'))[1].match(/'([^']+)'/g).map(s => s.slice(1, -1));
  for (const path of list) if (path !== './') assert.ok(fs.existsSync(new URL('../public/' + path, import.meta.url)), '檔案不存在：' + path);
  for (const dir of ['src', 'src/game']) for (const f of fs.readdirSync(new URL('../public/' + dir, import.meta.url)))
    if (f.endsWith('.js')) assert.ok(list.includes(`${dir}/${f}`), '快取清單漏了 ' + dir + '/' + f);
  // 樣式檔和它用到的字型少了任一個，離線時介面會走樣。
  for (const f of fs.readdirSync(new URL('../public/styles', import.meta.url))) {
    assert.ok(list.includes('styles/' + f), '快取清單漏了 styles/' + f);
    for (const [, url] of read('public/styles/' + f).matchAll(/url\('\.\.\/([^']+)'\)/g)) assert.ok(list.includes(url), '快取清單漏了 ' + url);
  }
});

// 端對端測試的工具：內建靜態伺服器 + 無頭 Chrome（直接走 DevTools Protocol，不需安裝任何套件）。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css' };
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 以 public/ 為根目錄的靜態伺服器，隨機埠號。intercept(pathname, res) 回傳 true 表示自行處理（模擬慢網路、壞檔）。 */
export function serve(root, files = new Map(), intercept = null) {
  root = path.resolve(root);
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (intercept?.(pathname, res)) return;
    if (files.has(pathname)) return res.writeHead(200, { 'content-type': 'model/gltf-binary' }).end(files.get(pathname));
    let file = path.join(root, pathname);
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404).end('not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(data);
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}/`, close: () => { server.close(); server.closeAllConnections(); } })));
}

function findChrome() {
  const list = [process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const hit = list.find(p => p && fs.existsSync(p));
  if (!hit) throw Error('找不到 Chrome／Edge；請設定環境變數 CHROME_PATH 指向瀏覽器執行檔。');
  return hit;
}

/** 啟動無頭 Chrome，回傳可開新分頁的 browser 物件。 */
export async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shuttle-e2e-'));
  // GitHub 的 Linux 機器上沙箱與共享記憶體受限；那裡只開自己的測試頁，關掉沙箱沒有風險。
  const ci = process.env.CI && process.platform === 'linux' ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
  const proc = spawn(findChrome(), ['--headless=new', ...ci, '--remote-debugging-port=0', '--user-data-dir=' + profile, '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', 'about:blank'], { stdio: 'ignore' });
  let port;
  for (let i = 0; i < 600 && !port && proc.exitCode === null; i++) { try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await sleep(100); } }
  if (!port) { proc.kill(); throw Error('Chrome 沒有啟動 DevTools（結束代碼 ' + proc.exitCode + '）。'); }
  const base = `http://127.0.0.1:${port}`;
  return {
    async page(opts) { const t = await (await fetch(base + '/json/new?about:blank', { method: 'PUT' })).json(); const p = new Page(t, base); await p.open(opts); return p; },
    close() { proc.kill(); setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} }, 500); },
  };
}

class Page {
  constructor(target, base) { this.target = target; this.base = base; this.id = 0; this.wait = new Map(); this.errors = []; }
  async open({ width = 932, height = 430, mobile = true } = {}) {
    this.ws = new WebSocket(this.target.webSocketDebuggerUrl);
    await new Promise((r, j) => { this.ws.onopen = r; this.ws.onerror = j; });
    this.ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.id && this.wait.has(m.id)) { this.wait.get(m.id)(m); this.wait.delete(m.id); }
      if (m.method === 'Runtime.exceptionThrown') this.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') this.errors.push('console.error: ' + m.params.args.map(a => a.value ?? a.description).join(' '));
    };
    await this.send('Runtime.enable'); await this.send('Page.enable');
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile, ...(mobile ? { screenOrientation: { type: width > height ? 'landscapePrimary' : 'portraitPrimary', angle: width > height ? 90 : 0 } } : {}) });
    if (mobile) {
      await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }] });
    }
  }
  send(method, params = {}) { return new Promise(r => { const i = ++this.id; this.wait.set(i, r); this.ws.send(JSON.stringify({ id: i, method, params })); }); }
  async goto(url) { await this.send('Page.navigate', { url }); for (let i = 0; i < 100; i++) { if (await this.eval('!!window.__game')) return; await sleep(100); } throw Error('遊戲沒有載入：' + await this.eval('document.getElementById("error")?.textContent')); }
  /** 在頁面內執行函式（可為 async），回傳 JSON 可序列化的結果。 */
  async eval(fn, ...args) {
    const expression = typeof fn === 'function' ? `(${fn})(...${JSON.stringify(args)})` : fn;
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw Error('頁面內錯誤：' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
    return r.result?.result?.value;
  }
  async center(sel) { return this.eval(s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? [b.x + b.width / 2, b.y + b.height / 2] : null; }, sel); }
  async tap(sel) {
    const c = await this.center(sel); if (!c) throw Error('看不到按鈕 ' + sel);
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c[0], y: c[1], id: 1 }] }); await sleep(60);
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(350);
  }
  async stick(dx, dy, ms) {
    const c = await this.center('#stickZone'); if (!c) throw Error('看不到搖桿');
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c[0], y: c[1], id: 2 }] });
    for (let k = 1; k <= 5; k++) { await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c[0] + dx * k / 5, y: c[1] + dy * k / 5, id: 2 }] }); await sleep(30); }
    await sleep(ms); await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(150);
  }
  async screenshot(file) { const s = await this.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(s.result.data, 'base64')); }
  close() { try { this.ws.close(); } catch {} fetch(this.base + '/json/close/' + this.target.id).catch(() => {}); }
}

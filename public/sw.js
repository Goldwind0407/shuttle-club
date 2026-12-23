// 網路優先：連線時取得最新部署，離線或網路 3 秒沒回應時用快取。
// Cloudflare 會把 /index.html 308 轉址到 /，因此首頁以 './' 為快取鍵，且不保存轉址回應。
const prefix = 'shuttle-club-' + self.registration.scope + '-';
const version = '16.0.0'; // 要和 index.html 的 <meta name="version"> 相同（單元測試會檢查）
const cacheName = prefix + version;
const PATIENCE = 3000; // 網路超過這個時間沒回應，就先用快取
const scopeUrl = self.registration.scope;
const core = [
  './',
  'game.webmanifest',
  'styles/ui.css',
  'assets/fonts/barlow-semi-condensed-600.woff2',
  'assets/icon-192.png',
  'assets/icon-512.png',
  'assets/three.module.min.js',
  'assets/OrbitControls.js',
  'assets/loaders/GLTFLoader.js',
  'assets/utils/SkeletonUtils.js',
  'assets/utils/BufferGeometryUtils.js',
  'assets/models/player.glb',
  'assets/models/figure.glb',
  'assets/LICENSE',
  'src/physics.js',
  'src/rules.js',
  'src/replay-director.js',
  'src/game/ai.js',
  'src/game/armik.js',
  'src/game/camera.js',
  'src/game/core.js',
  'src/game/arena.js',
  'src/game/court.js',
  'src/game/engine.js',
  'src/game/figure.js',
  'src/game/footwork.js',
  'src/game/fullscreen.js',
  'src/game/growth.js',
  'src/game/lessons.js',
  'src/game/main.js',
  'src/game/match.js',
  'src/game/onboarding.js',
  'src/game/parallel.js',
  'src/game/player.js',
  'src/game/prefs.js',
  'src/game/quickstart.js',
  'src/game/replay.js',
  'src/game/shuttle.js',
  'src/game/sound.js',
  'src/game/tactics.js',
  'src/game/tour.js',
  'src/game/tourcard.js',
];

// 轉址過的回應不能拿來回應頁面導覽，重新包成一般回應再存。
async function plain(response) {
  if (!response.redirected) return response;
  return new Response(await response.blob(), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

self.addEventListener('install', event =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await Promise.all(
        core.map(async path => {
          const url = new URL(path, scopeUrl).href,
            response = await fetch(url, { cache: 'reload' });
          if (response.ok) await cache.put(url, await plain(response));
        }),
      );
      await self.skipWaiting();
    })(),
  ),
);

self.addEventListener('activate', event =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);

// 每次開頁各自決定來源，避免同一頁混用新舊版本的模組（匯出對不上會整個開不起來）：
//   cache  首頁等太久 → 這一頁全部用快取
//   fresh  首頁是新版 → 模組一律等網路，只有連線失敗才用快取
//   same   首頁和快取同版 → 網路優先；任何一個檔案等太久，之後都改用快取
const modes = new Map();
function setMode(id, mode) {
  if (!id) return;
  modes.delete(id);
  modes.set(id, mode);
  if (modes.size > 20) modes.delete(modes.keys().next().value);
}
const versionOf = html => /<meta name="version" content="([^"]*)"/.exec(html)?.[1];
const LATE = Symbol('late');
function within(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise(r => {
      timer = setTimeout(r, ms, LATE);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function openPage(event) {
  const cache = await caches.open(cacheName),
    saved = await cache.match(scopeUrl),
    id = event.resultingClientId,
    giveUp = new AbortController();
  // 內容也要在時限內收完：訊號差時常常只收到標頭就卡住。
  const load = (async () => {
    const response = await fetch(event.request, { signal: giveUp.signal });
    // 導覽遇到轉址時會拿到 opaqueredirect，直接交給瀏覽器跟隨，不寫入快取。
    if (!response.ok || response.type !== 'basic') return { response };
    return { response, copy: response.clone(), html: await response.clone().text() };
  })();
  let result;
  try {
    result = saved ? await within(load, PATIENCE) : await load;
  } catch (error) {
    if (!saved) throw error;
    result = LATE;
  }
  if (result === LATE) {
    load.catch(() => {});
    giveUp.abort(); // 不關掉的話會佔住連線名額，拖慢之後的下載
    setMode(id, 'cache');
    return saved;
  }
  const { response, copy, html } = result;
  if (html !== undefined) {
    const same = !saved || versionOf(html) === versionOf(await saved.text());
    setMode(id, same ? 'same' : 'fresh');
    // 新版首頁不寫進舊版快取；新版 sw.js 安裝時會把整組檔案一起存好。
    if (same)
      event.waitUntil(
        plain(copy)
          .then(r => cache.put(scopeUrl, r))
          .catch(() => {}),
      );
  }
  return response;
}

async function loadFile(event) {
  const { request, clientId } = event,
    cache = await caches.open(cacheName),
    saved = await cache.match(request),
    mode = modes.get(clientId) || 'same',
    giveUp = new AbortController();
  if (mode === 'cache' && saved) return saved;
  const load = fetch(request, { signal: giveUp.signal });
  let response;
  try {
    response = saved && mode === 'same' ? await within(load, PATIENCE) : await load;
  } catch (error) {
    if (saved) return saved;
    throw error;
  }
  if (response === LATE) {
    load.catch(() => {});
    giveUp.abort();
    setMode(clientId, 'cache');
    return saved;
  }
  if (mode === 'same' && response.ok && response.type === 'basic') {
    const copy = response.clone();
    event.waitUntil(
      plain(copy)
        .then(r => cache.put(request, r))
        .catch(() => {}),
    );
  }
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scopeUrl)) return;
  event.respondWith(request.mode === 'navigate' ? openPage(event) : loadFile(event));
});

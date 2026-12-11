// 網路優先：連線時一律取得最新部署（不會因忘記改快取名稱而卡在舊版），離線時才用快取。
// Cloudflare 會把 /index.html 308 轉址到 /，因此首頁以 './' 為快取鍵，且不保存轉址回應。
const prefix = 'shuttle-club-' + self.registration.scope + '-';
const cacheName = prefix + 'v11';
const scopeUrl = self.registration.scope;
const core = ['./', 'game.webmanifest', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/three.module.min.js', 'assets/OrbitControls.js', 'assets/loaders/GLTFLoader.js', 'assets/utils/SkeletonUtils.js', 'assets/utils/BufferGeometryUtils.js', 'assets/models/player.glb', 'assets/LICENSE', 'src/physics.js', 'src/rules.js', 'src/replay-director.js',
  'src/game/camera.js', 'src/game/core.js', 'src/game/court.js', 'src/game/engine.js', 'src/game/footwork.js', 'src/game/growth.js', 'src/game/lessons.js', 'src/game/main.js', 'src/game/match.js', 'src/game/onboarding.js', 'src/game/parallel.js', 'src/game/player.js', 'src/game/prefs.js', 'src/game/replay.js', 'src/game/shuttle.js', 'src/game/tactics.js'];

// 轉址過的回應不能拿來回應頁面導覽，重新包成一般回應再存。
async function plain(response) {
  if (!response.redirected) return response;
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers });
}

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  await Promise.allSettled(core.map(async path => {
    const url = new URL(path, scopeUrl).href, response = await fetch(url, { cache: 'reload' });
    if (response.ok) await cache.put(url, await plain(response));
  }));
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scopeUrl)) return;
  const navigate = request.mode === 'navigate', key = navigate ? scopeUrl : request;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(request, navigate ? undefined : { cache: 'no-cache' });
      // 導覽遇到轉址時會拿到 opaqueredirect，直接交給瀏覽器跟隨，不寫入快取。
      if (response.ok && response.type === 'basic') {
        const copy = response.clone();
        event.waitUntil(plain(copy).then(r => cache.put(key, r)).catch(() => {}));
      }
      return response;
    } catch (error) {
      const hit = await cache.match(key);
      if (hit) return hit;
      throw error;
    }
  })());
});

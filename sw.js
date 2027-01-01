// 오프라인에서도 앱 화면이 열리도록 기본 파일을 저장해둬요
const CACHE = 'coach-v41';   // app.js의 APP_VER와 같게
const FILES = ['./', './index.html', './app.js', './logic.js', './sync.js', './account.js', './member-share.js', './clip.js', './holiday.js', './again.js', './team.js', './rule.js', './ask.js', './manner.js', './config.js', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // Supabase 등 외부 요청은 그대로
  e.respondWith(fetch(e.request).then(r => { const cp = r.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request)));
});

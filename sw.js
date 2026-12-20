// 앱 화면을 기기에 저장해 두어 인터넷이 느리거나 끊겨도 열리게 해요.
const C = 'notejang-v11';
const FILES = ['./', 'index.html', 'app.js', 'config.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(FILES))); self.skipWaiting() });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k))))); self.clients.claim() });
self.addEventListener('fetch', e => {
  const u0 = new URL(e.request.url);
  // 안드로이드 갤러리에서 '공유 → 노트장'
  if (e.request.method === 'POST' && u0.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      const fd = await e.request.formData(); const files = fd.getAll('images').filter(f => f && f.size);
      const c = await caches.open('notejang-share');
      for (const k of await c.keys()) await c.delete(k);
      await Promise.all(files.map((f, i) => c.put(new Request('./shared/' + i), new Response(f, { headers: { 'content-type': f.type || 'image/jpeg' } }))));
      return Response.redirect('./?share=' + files.length, 303);
    })());
    return;
  }
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  const put = r => { if (r && r.ok) { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)) } return r };
  if (u.origin === location.origin) e.respondWith(fetch(e.request).then(put).catch(() => caches.match(e.request)));
  else if (/^(www\.gstatic\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(u.host))
    e.respondWith(caches.match(e.request).then(m => m || fetch(e.request).then(put)));
});

const CACHE_NAME = 'dropsignal-v4-shell';
const SHELL_ASSETS = [
  '/',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/favicon-32.png',
  '/favicon.ico',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok && ['document', 'script', 'style', 'image', 'manifest'].includes(request.destination)) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === 'navigate') return caches.match('/');
        return Response.error();
      }),
  );
});

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let data = { title: 'DropSignal', body: 'New music dropped!', url: '/' };
      try {
        if (event.data) {
          data = { ...data, ...event.data.json() };
        } else {
          let latestUrl = '/api/push/latest';
          try {
            const sub = await self.registration.pushManager.getSubscription();
            if (sub && sub.endpoint) {
              latestUrl = `/api/push/latest?endpoint=${encodeURIComponent(sub.endpoint)}`;
            }
          } catch {
            // ignore subscription lookup failures
          }
          const res = await fetch(latestUrl, { credentials: 'include' });
          if (res.ok) data = { ...data, ...(await res.json()) };
        }
      } catch {
        // Fallback default message
      }
      return self.registration.showNotification(data.title, {
        body: data.body,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        data: { url: data.url || '/' },
      });
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});

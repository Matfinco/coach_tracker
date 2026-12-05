// Offline support: app shell served from cache, refreshed in background when online
const CACHE = 'coach-tracker-v2';
const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
// Fetched by the PDF import, cached ahead so the import works offline too
const PDFJS = [
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs',
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs'
];

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        await cache.addAll(SHELL);
        // Best effort: a failure here must not block the install
        await Promise.all(PDFJS.map(url => cache.add(url).catch(() => {})));
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    const sameOrigin = url.origin === self.location.origin;
    if (!sameOrigin && !PDFJS.includes(url.href)) return;

    // Page: network first so updates show at once, cache when offline or slow
    if (req.mode === 'navigate') {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE);
            try {
                const res = await Promise.race([
                    fetch(req),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 4000))
                ]);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                await cache.put('./index.html', res.clone());
                return res;
            } catch (e) {
                return (await cache.match('./index.html')) || (await cache.match(req, { ignoreSearch: true })) || Response.error();
            }
        })());
        return;
    }

    // Other files: stale-while-revalidate, answer from cache and update it for the next load
    const cachePromise = caches.open(CACHE);
    const network = fetch(req).then(async res => {
        if (res.ok) await (await cachePromise).put(req, res.clone());
        return res;
    });
    event.waitUntil(network.then(() => {}, () => {}));
    event.respondWith((async () => {
        const cache = await cachePromise;
        // Navigations ignore the query string so every entry URL hits the cached page
        const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
        return cached || network;
    })());
});

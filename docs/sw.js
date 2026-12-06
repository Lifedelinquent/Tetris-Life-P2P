// Service worker: makes the game installable and lets Solo / VS CPU run
// offline. Strategy:
//   - code & pages (HTML/JS/CSS/manifest): network-first, so a deploy is
//     picked up on the next load; the cache is only the offline fallback.
//   - images, icons, SFX, fonts, the PeerJS library: cache-first.
//   - music: left to the network. The <audio> element streams it with Range
//     requests (206 responses can't be cached) and the files are huge.
// Bump CACHE_VERSION to evict everything from an older release.

const CACHE_VERSION = 'tlb-v2';
const CORE = [
    './',
    'index.html',
    'style.css',
    'manifest.webmanifest',
    'main.js', 'tetris.js', 'battle.js', 'p2p.js', 'cpu.js', 'controls.js',
    'hud.js', 'vfx.js', 'settings.js', 'config.js', 'arcade_effects.js',
    'icons/app-192.png', 'icons/app-512.png',
    'images/icon_shield.webp', 'images/icon_lightning.webp',
    'images/icon_bomb.webp', 'images/icon_buster.webp',
    'avatars/briannormal.webp', 'avatars/brianhappy.webp', 'avatars/brianexcited.webp',
    'avatars/briansad.webp', 'avatars/brianangry.webp',
    'avatars/fernandonormal.webp', 'avatars/fernandohappy.webp', 'avatars/fernandoexcited.webp',
    'avatars/fernandosad.webp', 'avatars/fernandomad.webp',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_VERSION)
            // addAll is atomic; tolerate a single missing file instead.
            .then(cache => Promise.all(CORE.map(url => cache.add(url).catch(() => null))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

const isCode = (url) => /\.(html|js|css|webmanifest)$/.test(url.pathname) || url.pathname.endsWith('/');
const isStaticAsset = (url) => /\.(png|webp|svg|mp3|woff2?|ttf)$/.test(url.pathname);
const isMusic = (url) => url.pathname.includes('/music/') || /\/(classic|loop)\.mp3$/.test(url.pathname);
const CDN_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'unpkg.com'];

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET' || req.headers.has('range')) return;
    const url = new URL(req.url);
    const sameOrigin = url.origin === self.location.origin;

    if (sameOrigin && isMusic(url)) return; // stream from network

    if (sameOrigin && isCode(url)) {
        event.respondWith(networkFirst(req));
    } else if ((sameOrigin && isStaticAsset(url)) || CDN_HOSTS.includes(url.hostname)) {
        event.respondWith(cacheFirst(req));
    }
    // Everything else (PeerJS signaling, STUN, ...) goes straight to network.
});

async function networkFirst(req) {
    const cache = await caches.open(CACHE_VERSION);
    try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
    } catch (err) {
        // Cache-busting queries (main.js?v=14) still match the cached file.
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === 'navigate') {
            const shell = await cache.match('index.html');
            if (shell) return shell;
        }
        throw err;
    }
}

async function cacheFirst(req) {
    const cache = await caches.open(CACHE_VERSION);
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    // Opaque cross-origin responses (status 0) are fine to cache for fonts/CDN.
    if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
    return res;
}

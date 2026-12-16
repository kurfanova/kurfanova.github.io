// Kurfanova PWA Service Worker
// SW_VERSION must match KURFA_WEB_VERSION in app.js (registered as ./sw.js?v=4.5.1).
// CACHE_NAME embeds that semantic version plus content hashes so registration
// and cache are always aligned after build_perf.mjs runs.
const SW_VERSION = '4.5.1';
const CACHE_NAME = 'kurfanova-shell-4.5.1-e7a4e845_3771dd71';
const FONT_CACHE_NAME = 'kurfanova-fonts-v1';
// Thumbnails get their own long-lived cache (never wiped by shell updates) so
// downloaded/favorite artwork survives offline. ytimg was previously bypassed
// entirely, so every offline cover fell back to the logo.
const THUMB_CACHE_NAME = 'kurfa-thumbs-v1';

const SHELL_ASSETS = [
  './',
  './index.html',
  './tailwind.min.css?v=20261120_v17',
  './style.min.css?v=e7a4e845',
  './app.min.js?v=3771dd71',
  './kurfamuzik_logo_96.webp',
  './kurfamuzik_logo.png',
  './manifest.json',
  './explore-seed.json',
  './assets/fonts/fonts.css',
  './assets/fonts/material-symbols-outlined.woff2',
  './assets/fonts/plus-jakarta-sans-latin.woff2',
  './assets/fonts/plus-jakarta-sans-latin-ext.woff2'
];

const BYPASS_HOSTS = [
  'youtube.com',
  'youtu.be',
  'ytimg.com',
  'googlevideo.com',
  'spotify.com',
  'lrclib.net',
  'audius.co',
  'savenow.to',
  'lbserver.xyz',
  'googleapis.com',
  'github.com',
  'githubusercontent.com'
];

function shouldBypassHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return BYPASS_HOSTS.some((domain) => host === domain || host.endsWith('.' + domain));
}

function isStaticAssetPath(url) {
  const pathname = url.pathname || '';
  if (/\.(?:webp|png|jpg|jpeg|svg|ico|woff2)$/i.test(pathname)) return true;
  if (/(?:^|\/)manifest\.json$/i.test(pathname)) return true;
  if (url.searchParams.has('v') && /\.(?:min\.js|min\.css|js|css)$/i.test(pathname)) return true;
  if (/\.(?:min\.js|min\.css)$/i.test(pathname)) return true;
  return false;
}

function isAppShellPath(pathname) {
  return (
    pathname.endsWith('/') ||
    /(?:^|\/)(?:index|google-auth)\.html$/i.test(pathname) ||
    /\.(?:html|js|css)$/i.test(pathname)
  );
}

async function networkFirst(request, isNavigation) {
  let controller = null;
  let timeoutId = null;
  try {
    const hasOfflineFallback = Boolean(
      (await caches.match(request, { ignoreSearch: true })) ||
      (isNavigation && ((await caches.match('./index.html')) || (await caches.match('./'))))
    );
    if (hasOfflineFallback && typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timeoutId = setTimeout(() => {
        try { controller.abort(); } catch (_) {}
      }, 3500);
    }
    const networkRes = await fetch(request, controller ? { signal: controller.signal } : undefined);
    if (timeoutId) clearTimeout(timeoutId);
    if (networkRes && networkRes.ok && networkRes.type === 'basic') {
      const clone = networkRes.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
    }
    return networkRes;
  } catch (_) {
    if (timeoutId) clearTimeout(timeoutId);
    const exactMatch = await caches.match(request);
    if (exactMatch) return exactMatch;

    const relaxedMatch = await caches.match(request, { ignoreSearch: true });
    if (relaxedMatch) return relaxedMatch;

    if (isNavigation) {
      const fallbackHtml = (await caches.match('./index.html')) || (await caches.match('./'));
      if (fallbackHtml) return fallbackHtml;
    }

    return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  // Versioned bundles are cached under their exact query (app.min.js?v=HASH), so a
  // stale cached index.html can reference a hash that no longer exists in the cache.
  // Offline that used to end in a 503 and a shell with no JavaScript at all. Fall back
  // to whichever bundle is cached, ignoring the version query, until the next online
  // navigation refreshes the shell.
  try {
    const url = new URL(request.url);
    if (/\.(?:min\.js|min\.css)$/i.test(url.pathname)) {
      const relaxed = await caches.match(request.url, { ignoreSearch: true });
      if (relaxed) return relaxed;
    }
  } catch (_) {}

  try {
    const networkRes = await fetch(request);
    if (networkRes && networkRes.ok && networkRes.type === 'basic') {
      const clone = networkRes.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, clone)).catch(() => {});
    }
    return networkRes;
  } catch (_) {
    return new Response('', { status: 503, statusText: 'Service Unavailable' });
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async (cache) => {
        // addAll is all-or-nothing: a single missing optional asset aborted the whole
        // install, so the previous worker and its cache survived indefinitely and the
        // app kept serving a stale shell. Add each asset on its own instead.
        await Promise.all(SHELL_ASSETS.map((asset) => cache.add(asset).catch(() => null)));

        // The shell and the main bundle are non-negotiable: installing a cache without
        // them would replace a working offline app with a broken one, so fail the
        // install (keeping the previous worker) when either is missing.
        const shell = (await cache.match('./index.html')) || (await cache.match('./'));
        const bundleUrl = SHELL_ASSETS.find((asset) => asset.includes('app.min.js')) || './app.min.js';
        const bundle = await cache.match(bundleUrl, { ignoreSearch: true });
        if (!shell || !bundle) throw new Error('critical shell asset missing');
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key !== CACHE_NAME && key !== FONT_CACHE_NAME && key !== THUMB_CACHE_NAME && (key.startsWith('kurfa-') || key.startsWith('kurfanova-'))) {
              return caches.delete(key);
            }
            return Promise.resolve(false);
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!request || request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith((async () => {
      const cache = await caches.open(FONT_CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const netRes = await fetch(request);
        if (netRes && (netRes.ok || netRes.type === 'opaque')) {
          cache.put(request, netRes.clone()).catch(() => {});
        }
        return netRes;
      } catch (_) {
        return new Response('', { status: 503, statusText: 'Service Unavailable' });
      }
    })());
    return;
  }
  if (url.pathname.startsWith('/__kurfa_local_audio/')) return;
  if (url.pathname.startsWith('/__kurfa_native_audio__/')) return;
  if (url.pathname.startsWith('/__kurfa_native_video__/')) return;
  if (url.pathname.startsWith('/__kurfa_prefetch__/')) return;
  if (url.pathname.startsWith('/__kurfa_local_lyrics__')) return;
  if (url.pathname.includes('/api/')) return;
  if (url.hostname === 'i.ytimg.com' || url.hostname.endsWith('.ytimg.com')) {
    if (request.destination === 'image' || /\/vi\/[^/]+\//.test(url.pathname)) {
      event.respondWith((async () => {
        const cache = await caches.open(THUMB_CACHE_NAME);
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        try {
          const netRes = await fetch(request);
          if (netRes && (netRes.ok || netRes.type === 'opaque')) {
            cache.put(request, netRes.clone()).then(async () => {
              try {
                const keys = await cache.keys();
                if (keys.length > 400) {
                  await Promise.all(keys.slice(0, keys.length - 400).map((k) => cache.delete(k)));
                }
              } catch (_) {}
            }).catch(() => {});
          }
          return netRes;
        } catch (_) {
          return new Response('', { status: 503, statusText: 'Service Unavailable' });
        }
      })());
      return;
    }
  }
  if (shouldBypassHost(url.hostname)) return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.toLowerCase().endsWith('.apk') || url.pathname.toLowerCase().endsWith('.exe') || url.pathname.toLowerCase().endsWith('.zip') || url.pathname.toLowerCase().endsWith('.user.js')) return;

  if (isStaticAssetPath(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (request.mode === 'navigate' || isAppShellPath(url.pathname) || url.pathname.endsWith('/explore-seed.json')) {
    event.respondWith(networkFirst(request, request.mode === 'navigate'));
    return;
  }
});

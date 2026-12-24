/* ============================================================================
   Smouha Pick 4.3.0 — Version-Coupled Offline-First Service Worker (sw.js)
   Cache Identity coupled to data/version.json: smouha-pick-shell-v4.3.0-b206
   - Atomic install for CRITICAL_SHELL_ASSETS with strict HTTP 200 (res.status === 200),
     mandatory non-empty Content-Type MIME verification, and non-empty body verification
     (prevents caching empty/204/206 or HTML 200 fallback pages as .js/.css/.json)
   - Resilient install (Promise.allSettled) for OPTIONAL_ICON_ASSETS
   - Scoped activate cache deletion (k.startsWith('smouha-pick'))
   - Namespace-isolated cache lookups via caches.open(CACHE_NAME).then(c => c.match(...))
   - event.waitUntil() lifecycle protection on Pelican Mode CDN cache writes
   ============================================================================ */
const RELEASE_VERSION = '5.3.0';
const RELEASE_BUILD = 250;
const CACHE_NAME = `smouha-pick-shell-v${RELEASE_VERSION}-b${RELEASE_BUILD}`;

const CRITICAL_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './assets/css/smouha-pick-4.css',
  './assets/js/vendor/JsBarcode.all.min.js',
  './assets/js/productCard.js',
  './assets/js/pwa.js',
  './assets/js/app.js',
  './assets/js/appCatalogUi.js',
  './assets/js/appSettingsQuick.js',
  './assets/js/appStore.js',
  './assets/js/barcode.js',
  './assets/js/barcodeTrack.js',
  './assets/js/crossTabSync.js',
  './assets/js/mobileKbToggle.js',
  './assets/js/dmart.js',
  './assets/js/dmartAdjust.js',
  './assets/js/dmartLive.js',
  './assets/js/dmartLiveCard.js',
  './assets/js/dmartLiveParse.js',
  './assets/js/image.js',
  './assets/js/indexeddb.js',
  './assets/js/search-worker.js',
  './assets/js/search.js',
  './assets/js/searchSuggestions.js',
  './assets/js/updater.js',
  './assets/js/utils.js',
  './assets/js/warehouse.js',
  './data/warehouses.json'
];

const OPTIONAL_ICON_ASSETS = [
  './assets/css/smouha-pick-deferred.css',
  './assets/js/cycleCount.js',
  './assets/js/cycleCountBridge.js',
  './assets/js/cycleCountParse.js',
  './assets/js/cycleCountShelf.js',
  './assets/js/cycleCountView.js',
  './assets/js/dmartActivity.js',
  './assets/js/qrcode-generator.js',
  './assets/js/settings.js',
  './assets/js/smartScan.js',
  './assets/img/app-icon-apk.png',
  './assets/img/apple-touch-icon.png',
  './assets/img/favicon-32.png',
  './assets/img/favicon-96.png',
  './assets/img/pwa-icon-192.png',
  './assets/img/pwa-icon-512.png'
];

function isExpectedAssetContentType(assetUrl, contentTypeHeader) {
  const ct = String(contentTypeHeader || '').trim().toLowerCase();
  const cleanUrl = String(assetUrl || '').split('?')[0].toLowerCase();
  if (cleanUrl.endsWith('.js') || cleanUrl.endsWith('.mjs')) {
    if (!ct) return false;
    return (ct.includes('javascript') || ct.includes('ecmascript')) && !ct.includes('text/html');
  }
  if (cleanUrl.endsWith('.css')) {
    if (!ct) return false;
    return ct.includes('text/css') && !ct.includes('text/html');
  }
  if (cleanUrl.endsWith('.json')) {
    if (!ct) return false;
    return ct.includes('json') && !ct.includes('text/html');
  }
  if (cleanUrl === './' || cleanUrl.endsWith('.html')) {
    if (!ct) return false;
    return ct.includes('text/html');
  }
  return Boolean(ct);
}

async function hasNonEmptyResponseBody(res) {
  if (!res) return false;
  if (typeof res.clone === 'function') {
    const clone = res.clone();
    if (typeof clone.arrayBuffer === 'function') {
      const buf = await clone.arrayBuffer();
      return Boolean(buf && buf.byteLength > 0);
    }
    if (typeof clone.text === 'function') {
      const txt = await clone.text();
      return Boolean(txt && txt.length > 0);
    }
  }
  if (typeof res._body === 'string') return res._body.length > 0;
  if (res._body && typeof res._body.byteLength === 'number') return res._body.byteLength > 0;
  return true;
}

function matchInAppCache(reqOrUrl) {
  return caches.open(CACHE_NAME).then((cache) => cache.match(reqOrUrl));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        CRITICAL_SHELL_ASSETS.map(async (assetUrl) => {
          const res = await fetch(assetUrl, { cache: 'reload' });
          if (!res || res.status !== 200) {
            throw new Error(`Critical shell precache failed (HTTP ${res ? res.status : 'no-response'}): ${assetUrl}`);
          }
          const ct = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '';
          if (!isExpectedAssetContentType(assetUrl, ct)) {
            throw new Error(`Critical shell precache MIME mismatch for ${assetUrl}: received '${ct}'`);
          }
          const nonEmpty = await hasNonEmptyResponseBody(res);
          if (!nonEmpty) {
            throw new Error(`Critical shell precache empty body for ${assetUrl}`);
          }
          return cache.put(assetUrl, res);
        })
      );
      await Promise.allSettled(
        OPTIONAL_ICON_ASSETS.map((assetUrl) =>
          fetch(assetUrl, { cache: 'reload' })
            .then((res) => (res && res.status === 200 ? cache.put(assetUrl, res) : null))
            .catch(() => null)
        )
      );
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((k) => {
          if (k !== CACHE_NAME && k.startsWith('smouha-pick')) {
            return caches.delete(k);
          }
          return Promise.resolve();
        })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Offline-resilient Cache-First with Network Fallback for Pelican Mode scanner CDN libraries
  const isTrustedScannerCdn =
    (url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('/npm/@zxing/')) ||
    (url.hostname === 'cdnjs.cloudflare.com' && url.pathname.includes('/ajax/libs/tesseract.js/'));
  if (isTrustedScannerCdn) {
    event.respondWith(
      matchInAppCache(req).then((cached) => {
        if (cached) return cached;
        return fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              event.waitUntil(
                caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {})
              );
            }
            return res;
          })
          .catch(() => matchInAppCache(req));
      })
    );
    return;
  }

  // Never cache other cross-origin calls, version checks, catalog JSON, or APK downloads
  if (
    url.origin !== self.location.origin ||
    url.pathname.endsWith('/data/version.json') ||
    url.pathname.endsWith('/data/products.json') ||
    url.pathname.includes('/downloads/')
  ) {
    return;
  }

  const isLocalDev =
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.hostname.startsWith('192.168.');

  // HTML navigation: Network-First on localhost dev; Instant Cache-First + Background Revalidate in production
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    const netHtmlFetch = () =>
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.status === 200) {
            const ct = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '';
            if (isExpectedAssetContentType('./index.html', ct)) {
              const copy = res.clone();
              event.waitUntil(
                caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy)).catch(() => {})
              );
            }
          }
          return res;
        });

    if (isLocalDev) {
      event.respondWith(
        netHtmlFetch().catch(() => matchInAppCache('./index.html').then((r) => r || matchInAppCache('./')))
      );
      return;
    }

    event.respondWith(
      matchInAppCache('./index.html')
        .then((r) => r || matchInAppCache('./'))
        .then((cached) => {
          if (cached) {
            event.waitUntil(netHtmlFetch().catch(() => {}));
            return cached;
          }
          return netHtmlFetch().catch(() => matchInAppCache('./index.html').then((r) => r || matchInAppCache('./')));
        })
    );
    return;
  }

  // JS & CSS assets: Network-First on localhost dev; Instant Cache-First + Background Revalidate in production
  const isCodeAsset = url.pathname.endsWith('.js') || url.pathname.endsWith('.css');
  if (isLocalDev || isCodeAsset) {
    const netCodeFetch = () =>
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.status === 200) {
            const ct = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '';
            if (isExpectedAssetContentType(url.pathname, ct)) {
              const copy = res.clone();
              event.waitUntil(
                caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {})
              );
            }
          }
          return res;
        });

    if (isLocalDev) {
      event.respondWith(netCodeFetch().catch(() => matchInAppCache(req)));
      return;
    }

    event.respondWith(
      matchInAppCache(req).then((cached) => {
        if (cached) {
          event.waitUntil(netCodeFetch().catch(() => {}));
          return cached;
        }
        return netCodeFetch().catch(() => matchInAppCache(req));
      })
    );
    return;
  }

  // Cache-first with background refresh for static images/icons
  event.respondWith(
    matchInAppCache(req).then((cached) => {
      const netFetch = fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {})
            );
          }
          return res;
        })
        .catch(() => cached);
      return cached || netFetch;
    })
  );
});

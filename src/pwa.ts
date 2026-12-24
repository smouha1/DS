import { recordDiagnostic } from './utils.js';
if (typeof window !== 'undefined' && !window.__smouhaLoadStart) {
  window.__smouhaLoadStart = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}
/* ============================================================================
   pwa.ts — Service Worker Registration, Offline Banner & Stale-Cache Guard
   ============================================================================ */
const EXPECTED_CACHE_NAME = 'smouha-pick-shell-v5.3.0-b250';

(() => {
  function updateOfflineBanner() {
    const banner = document.getElementById('pwaOfflineBanner') as HTMLElement | null;
    if (!banner) return;
    const offline = !navigator.onLine;
    banner.hidden = !offline;
    document.documentElement.classList.toggle('is-offline', offline);
    if (offline) {
      banner.innerHTML =
        '<span class="pwa-offline-dot" aria-hidden="true"></span>' +
        '<span>Offline mode — search & barcodes work from cache. Live stock needs internet.</span>';
    }
  }

  function showUpdateToast(reg: ServiceWorkerRegistration) {
    if (document.getElementById('pwaUpdateToast')) return;
    const el = document.createElement('div');
    el.id = 'pwaUpdateToast';
    el.className = 'pwa-update-toast';
    el.innerHTML =
      '<span>Update available</span>' +
      '<button type="button" id="pwaUpdateBtn">Refresh</button>';
    document.body.appendChild(el);
    const btn = el.querySelector('#pwaUpdateBtn') as HTMLButtonElement | null;
    if (btn) {
      btn.addEventListener('click', () => {
        try {
          if (reg && reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        } catch (e) { recordDiagnostic('pwa.skipWaitingClick', e); }
        window.location.reload();
      });
    }
  }

  async function purgeLegacyCachesOnLocalhost() {
    try {
      if (!('caches' in window)) return;
      const keys = await caches.keys();
      for (const k of keys as string[]) {
        if (k !== 'smouha-pick-shell-v5.3.0-b250' && k !== EXPECTED_CACHE_NAME && k.startsWith('smouha-pick')) {
          await caches.delete(k);
        }
      }
    } catch (e) {}
  }

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    purgeLegacyCachesOnLocalhost();
    navigator.serviceWorker
      .register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then((reg: ServiceWorkerRegistration) => {
        try {
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
          reg.addEventListener('updatefound', () => {
            const w = reg.installing;
            if (!w) return;
            w.addEventListener('statechange', () => {
              if (w.state === 'installed' && navigator.serviceWorker.controller) {
                try { w.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { recordDiagnostic('pwa.skipWaitingAuto', e); }
                showUpdateToast(reg);
              }
            });
          });
          reg.update().catch(() => {});
          setInterval(() => { reg.update().catch(() => {}); }, 60 * 60 * 1000);
        } catch (e) {}
      })
      .catch(() => {});
  }

  window.addEventListener('online', updateOfflineBanner);
  window.addEventListener('offline', updateOfflineBanner);

  function boot() {
    updateOfflineBanner();
    registerSW();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();

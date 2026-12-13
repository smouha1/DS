/* ============================================================================
   productCard.ts — Product Card Renderer, Image Skeleton Lifecycle & Barcode UI
   ----------------------------------------------------------------------------
   Extracted from app.ts in Phase 1 (Build 203 Code Hygiene).
   - Builds and updates the main product card DOM (image wrap, shimmer skeleton,
     product title, favorite pill, primary QR/Code128 barcode, barcode/SKU rows,
     DMart Live card mount, inline Recent rail, and Info/Movements/PNG actions).
   - Manages the `.product-img-skeleton` lifecycle and multi-candidate DMart
     image enrichment (`enrichProductImageFromDmart`) with token-based cancellation.
   - Coordinates barcode format switching (`refreshPrimaryBarcode`, floating
     QR/128 switch, `renderCustomBarcode`, `downloadCode128`) and delegates
     track width synchronization to `barcodeTrack.ts`.
   ============================================================================ */

import * as search from './search.js';
import * as barcodeLib from './barcode.js';
import * as dmartLib from './dmart.js';
import * as dmartLive from './dmartLive.js';
import { extractShelfLocationsFromRawDetail } from './dmartLiveParse.js';
import * as dmartAdjust from './dmartAdjust.js';
import * as warehouse from './warehouse.js';
import * as image from './image.js';
import { store } from './appStore.js';
import { escapeHtml, escapeAttr, copyTextToClipboard } from './utils.js';
import { quickGetSettings } from './appSettingsQuick.js';
import {
  syncBarcodeTrackWidth,
  observeBarcodeWrapWidth,
  disconnectBarcodeTrackObserver,
} from './barcodeTrack.js';

interface ProductCardCallbacks {
  getResultArea: () => HTMLElement | null;
  getSearchInput: () => HTMLInputElement | null;
  toast: (message: any, type?: string) => void;
  renderFavorites: () => void;
  fillInlineRecent: () => void;
  closeSuggestions: () => void;
}

let cardCallbacks: ProductCardCallbacks = {
  getResultArea: () => document.getElementById('resultArea'),
  getSearchInput: () => document.getElementById('searchInput') as any,
  toast: () => {},
  renderFavorites: () => {},
  fillInlineRecent: () => {},
  closeSuggestions: () => {},
};

let lastRenderedProduct: any = null;
let imageLoadToken = 0;
let barcodeRenderGen = 0;

export function configureProductCard(callbacks: ProductCardCallbacks): void {
  cardCallbacks = callbacks;
}

export function getLastRenderedProduct(): any {
  return lastRenderedProduct;
}

function cancelPendingProductCardLoads(): void {
  imageLoadToken += 1;
  barcodeRenderGen += 1;
  disconnectBarcodeTrackObserver();
}

function persistLastViewed(product: any): void {
  if (!product || !product.sku) return;
  try { localStorage.setItem('smouha_last_sku', String(product.sku)); } catch (_e) { /* ignore */ }
}

export function renderEmptyState(): void {
  cancelPendingProductCardLoads();
  const area = cardCallbacks.getResultArea();
  if (!area) return;
  area.innerHTML = `
      <div class="state-panel state-panel-premium">
        <div class="state-icon-wrap" aria-hidden="true">
          <svg class="state-icon-scan" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <path d="M8 16V12a4 4 0 0 1 4-4h4M32 8h4a4 4 0 0 1 4 4v4M40 32v4a4 4 0 0 1-4 4h-4M16 40h-4a4 4 0 0 1-4-4v-4"/>
            <rect x="14" y="18" width="20" height="12" rx="2"/>
            <path d="M18 24h12M18 28h8"/>
          </svg>
        </div>
        <div class="state-title">Start scanning or typing</div>
        <div class="state-sub">Search by SKU or the last 6 digits of a barcode.</div>
        <div class="state-tips">
          <button type="button" class="state-tip" data-tip="focus-search">Type SKU</button>
          <button type="button" class="state-tip" data-tip="focus-search">Last 6 digits</button>
          <button type="button" class="state-tip" data-tip="open-camera">Camera scan</button>
        </div>
      </div>`;
  const tips = area.querySelectorAll('.state-tip[data-tip]');
  tips.forEach((btn: HTMLElement) => {
    btn.addEventListener('click', () => {
      const tip = btn.getAttribute('data-tip');
      const searchInput = cardCallbacks.getSearchInput();
      if (tip === 'open-camera') {
        const cam =
          document.getElementById('smartScanBtn') ||
          document.getElementById('cameraBtn') ||
          (document.querySelector(
            '[data-action="camera"], #btnCamera, .search-cam-btn, .search-pelican-btn'
          ) as any);
        if (cam) cam.click();
        else if (searchInput) searchInput.focus();
        return;
      }
      if (searchInput) {
        searchInput.focus();
        try { searchInput.select(); } catch (_e) { /* ignore */ }
      }
    });
  });
}

export function showSkeleton(): void {
  cancelPendingProductCardLoads();
  const area = cardCallbacks.getResultArea();
  if (!area) return;
  area.innerHTML = `
      <div class="skeleton-card">
        <div class="skel skel-img"></div>
        <div class="skel-lines">
          <div class="skel skel-line skel-line--w60"></div>
          <div class="skel skel-line skel-line--w35"></div>
          <div class="skel skel-line skel-line--w80"></div>
          <div class="skel skel-line skel-line--w50"></div>
        </div>
      </div>`;
}

export function renderState(kind: any, query?: any, count?: any): void {
  cancelPendingProductCardLoads();
  const area = cardCallbacks.getResultArea();
  if (!area) return;
  const states: Record<string, { icon: string; title: string; sub: string }> = {
    invalid: {
      icon: '<path d="M12 9v4M12 17h.01"/><circle cx="12" cy="12" r="10"/>',
      title: 'Invalid characters',
      sub: 'Search only supports letters and numbers.',
    },
    none: {
      icon: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
      title: 'No product found',
      sub: query
        ? `Nothing matches "${escapeHtml(query)}". Check the digits and try again.`
        : 'No matches found.',
    },
    duplicate: {
      icon: '<rect x="3" y="3" width="13" height="13" rx="2"/><path d="M16 8h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-2"/>',
      title: `${count} products share this code`,
      sub: 'Choose the correct product from the popup.',
    },
  };
  const s = states[kind];
  if (!s) return;
  area.innerHTML = `
      <div class="state-panel">
        <svg class="state-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${s.icon}</svg>
        <div class="state-title">${s.title}</div>
        <div class="state-sub">${s.sub}</div>
      </div>`;
}

function ensureBarcodeSvg(wrap: HTMLElement): SVGElement | null {
  if (!wrap) return null;
  let el = (wrap.querySelector('#c128-0') || document.getElementById('c128-0')) as any;
  if (el && wrap.contains(el)) return el;
  el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('id', 'c128-0');
  el.setAttribute('data-barcode-value', '');
  Array.from(wrap.querySelectorAll('svg')).forEach((s: Element) => s.remove());
  Array.from(wrap.querySelectorAll('span')).forEach((s: Element) => {
    if (/could not|invalid/i.test(s.textContent || '')) s.remove();
  });
  wrap.insertBefore(el, wrap.firstChild);
  return el;
}

function wireBarcodeZoom(wrap: HTMLElement): void {
  if (!wrap) return;
  wrap.classList.add('is-zoomable');
  wrap.onclick = () => {
    const e2 = document.getElementById('c128-0') as any;
    if (e2) image.openZoom(barcodeLib.svgToDataUrl(e2));
  };
}

function formatSwitchLabel(): string {
  try {
    if (window.__smouhaFormatOverride === 'qr') return 'QR';
    if (window.__smouhaFormatOverride === '128') return '128';
  } catch (_e) { /* ignore */ }
  try {
    return quickGetSettings().qrCode ? 'QR' : '128';
  } catch (_e) {
    return 'QR';
  }
}

function effectiveUseQr(): boolean {
  const s = quickGetSettings();
  if (s.performanceMode) return false;
  try {
    if (window.__smouhaFormatOverride === 'qr') return true;
    if (window.__smouhaFormatOverride === '128') return false;
  } catch (_e) { /* ignore */ }
  return !!s.qrCode;
}

export function ensureFloatingFormatSwitch(): HTMLElement {
  let btn = document.getElementById('barcodeFormatSwitch') as any;
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'barcodeFormatSwitch';
    btn.className = 'barcode-format-switch is-floating';
    btn.title = 'Toggle QR / Code128 — drag to move';
    btn.setAttribute('aria-label', 'Toggle barcode format');
    btn.innerHTML = '<span class="bfs-label">QR</span>';
    document.body.appendChild(btn);
    wireFloatingFormatSwitch(btn);
  }
  btn.hidden = false;
  const lab = btn.querySelector('.bfs-label') as any;
  if (lab) lab.textContent = formatSwitchLabel();
  return btn;
}

function wireFloatingFormatSwitch(btn: HTMLElement): void {
  if (btn.dataset.wired === '1') return;
  btn.dataset.wired = '1';

  const applyCustomPos = (x: number, y: number) => {
    btn.classList.add('is-custom-pos');
    btn.style.setProperty('--bfs-left', x + 'px');
    btn.style.setProperty('--bfs-top', y + 'px');
  };

  const placeDefault = () => {
    btn.classList.remove('is-custom-pos');
    btn.style.removeProperty('--bfs-left');
    btn.style.removeProperty('--bfs-top');
  };

  try {
    const raw = localStorage.getItem('smouha_fmt_switch_pos');
    if (raw) {
      const p = JSON.parse(raw);
      if (typeof p.x === 'number' && typeof p.y === 'number' && isFinite(p.x) && isFinite(p.y)) {
        const maxX = Math.max(4, window.innerWidth - 56);
        const maxY = Math.max(4, window.innerHeight - 48);
        const x = Math.max(4, Math.min(maxX, p.x));
        const y = Math.max(4, Math.min(maxY, p.y));
        applyCustomPos(x, y);
      } else {
        placeDefault();
      }
    } else {
      placeDefault();
    }
  } catch (_e) {
    placeDefault();
  }

  let dragging = false;
  let moved = false;
  let pid: any = null;
  let startX = 0;
  let startY = 0;
  let origL = 0;
  let origT = 0;

  const onPointerDown = (ev: PointerEvent) => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    dragging = true;
    moved = false;
    pid = ev.pointerId;
    try { btn.setPointerCapture(ev.pointerId); } catch (_e) { /* ignore */ }
    startX = ev.clientX;
    startY = ev.clientY;
    const r = btn.getBoundingClientRect();
    origL = r.left;
    origT = r.top;
    btn.classList.add('is-dragging');
  };

  const onPointerMove = (ev: PointerEvent) => {
    if (!dragging || (pid != null && ev.pointerId !== pid)) return;
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) moved = true;
    if (!moved) return;
    if (ev.cancelable) ev.preventDefault();
    let nx = origL + dx;
    let ny = origT + dy;
    const maxX = window.innerWidth - btn.offsetWidth - 4;
    const maxY = window.innerHeight - btn.offsetHeight - 4;
    nx = Math.max(4, Math.min(maxX, nx));
    ny = Math.max(4, Math.min(maxY, ny));
    applyCustomPos(nx, ny);
  };

  const onPointerUp = (ev: PointerEvent) => {
    if (!dragging || (pid != null && ev.pointerId !== pid)) return;
    dragging = false;
    pid = null;
    btn.classList.remove('is-dragging');
    try { btn.releasePointerCapture(ev.pointerId); } catch (_e) { /* ignore */ }
    try {
      const r = btn.getBoundingClientRect();
      localStorage.setItem('smouha_fmt_switch_pos', JSON.stringify({ x: r.left, y: r.top }));
    } catch (_e) { /* ignore */ }
    if (moved) {
      btn.dataset.skipClick = '1';
      setTimeout(() => {
        try { delete btn.dataset.skipClick; } catch (_e) { /* ignore */ }
      }, 80);
    }
  };

  btn.addEventListener('pointerdown', onPointerDown);
  btn.addEventListener('pointermove', onPointerMove);
  btn.addEventListener('pointerup', onPointerUp);
  btn.addEventListener('pointercancel', onPointerUp);

  btn.addEventListener('click', (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (btn.dataset.skipClick === '1') return;
    try {
      const currentlyQr = effectiveUseQr();
      window.__smouhaFormatOverride = currentlyQr ? '128' : 'qr';
    } catch (_err) {
      window.__smouhaFormatOverride = '128';
    }
    const lab = btn.querySelector('.bfs-label') as any;
    if (lab) lab.textContent = formatSwitchLabel();
    if (lastRenderedProduct) {
      try { refreshPrimaryBarcode(lastRenderedProduct); } catch (_err) { /* ignore */ }
    }
    try {
      window.dispatchEvent(new CustomEvent('smouha:cycle-refresh-barcodes'));
    } catch (_err) { /* ignore */ }
  });
}

export function refreshPrimaryBarcode(product: any = lastRenderedProduct): void {
  if (!product) return;
  const bc = product.barcodes && product.barcodes[0];
  if (!bc) return;

  const gen = ++barcodeRenderGen;
  const useQr = effectiveUseQr();

  let wrap =
    document.getElementById('c128-0')?.parentElement ||
    document.querySelector('.barcode-128-wrap');
  if (!wrap) return;

  observeBarcodeWrapWidth(wrap);

  if (useQr) {
    wrap.classList.add('is-qr');
    ensureBarcodeSvg(wrap);
    syncBarcodeTrackWidth();
    barcodeLib.ensureQrLibraryLoaded()
      .then(
        () =>
          new Promise<any>((resolve: (v?: any) => void) => {
            setTimeout(() => {
              if (gen !== barcodeRenderGen) {
                resolve(null);
                return;
              }
              const el = ensureBarcodeSvg(wrap);
              if (!el) {
                resolve(false);
                return;
              }
              barcodeLib.renderSkuQr(el, bc).then(resolve);
            }, 0);
          })
      )
      .then((ok: any) => {
        if (gen !== barcodeRenderGen) return;
        if (ok === null) return;
        wrap = document.querySelector('.barcode-128-wrap') || wrap;
        if (ok === true && wrap) {
          try {
            wrap.classList.add('is-qr');
            const svg = wrap.querySelector('svg, #c128-0') as any;
            if (svg && svg.classList) {
              svg.classList.add('sp-barcode-svg-qr');
            }
            syncBarcodeTrackWidth();
          } catch (_e) { /* ignore */ }
        }
        if (ok === false) {
          try {
            const el = ensureBarcodeSvg(wrap);
            if (el) {
              el.outerHTML =
                '<span class="barcode-render-err">Could not render QR code</span>';
            }
          } catch (_e) { /* ignore */ }
          return;
        }
        wireBarcodeZoom(wrap);
      })
      .catch(() => {
        if (gen !== barcodeRenderGen) return;
        const w = document.querySelector('.barcode-128-wrap') as any;
        if (w) {
          try {
            const el = w.querySelector('#c128-0, svg') as any;
            if (el) {
              el.outerHTML =
                '<span class="barcode-render-err">Could not load QR library</span>';
            } else {
              w.insertAdjacentHTML(
                'afterbegin',
                '<span class="barcode-render-err">Could not load QR library</span>'
              );
            }
          } catch (_e) { /* ignore */ }
        }
      });
    return;
  }

  // Code128 path (default)
  wrap.classList.remove('is-qr');
  const liveSvg = ensureBarcodeSvg(wrap);
  if (!liveSvg) return;
  try {
    liveSvg.innerHTML = '';
    liveSvg.removeAttribute('viewBox');
  } catch (_e) { /* ignore */ }
  syncBarcodeTrackWidth();
  const applyOk = (ok: any) => {
    if (gen !== barcodeRenderGen) return;
    if (ok) {
      wireBarcodeZoom(wrap);
      syncBarcodeTrackWidth();
    } else {
      try {
        const el = ensureBarcodeSvg(wrap);
        if (el) {
          el.outerHTML =
            '<span class="barcode-render-err">Invalid barcode for Code128</span>';
        }
      } catch (_e) { /* ignore */ }
    }
  };
  if (typeof barcodeLib.renderCode128WhenReady === 'function') {
    barcodeLib
      .renderCode128WhenReady(liveSvg, bc, 3000)
      .then(applyOk)
      .catch(() => applyOk(false));
  } else {
    applyOk(barcodeLib.renderCode128(liveSvg, bc));
  }
}

export function renderCustomBarcode(value: any): void {
  cardCallbacks.closeSuggestions();
  cancelPendingProductCardLoads();
  const area = cardCallbacks.getResultArea();
  if (!area) return;
  const useQr = quickGetSettings().qrCode && !quickGetSettings().performanceMode;
  area.innerHTML = `
      <div class="custom-barcode-card">
        <h3>Custom Barcode</h3>
        <div class="custom-barcode-wrap is-clickable${useQr ? ' is-qr' : ''}" id="customBcWrap" role="button" tabindex="0" title="Tap to enlarge">
          <svg id="customBcSvg"></svg>
        </div>
        <div class="custom-barcode-value">${escapeHtml(value)}</div>
      </div>`;
  const wrap = document.getElementById('customBcWrap') as any;
  if (!wrap) return;

  const wireZoom = () => {
    const open = () => {
      try {
        const live = wrap.querySelector('svg') as any;
        if (live) image.openZoom(barcodeLib.svgToDataUrl(live));
      } catch (_e) { /* ignore */ }
    };
    wrap.onclick = open;
    wrap.onkeydown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    };
  };

  const showFallback = () => {
    wrap.innerHTML = `<div class="custom-barcode-fallback">${escapeHtml(value)}</div>`;
    wireZoom();
  };

  const tryCode128 = () => {
    let svg = wrap.querySelector('svg') as HTMLElement | SVGElement | null;
    if (!svg) {
      wrap.innerHTML = '<svg id="customBcSvg"></svg>';
      wrap.classList.remove('is-qr');
      svg = wrap.querySelector('svg') as HTMLElement | SVGElement | null;
    }
    if (!window.JsBarcode || !svg) {
      showFallback();
      return false;
    }
    const ok = barcodeLib.renderCode128(svg, value);
    if (!ok) {
      showFallback();
      return false;
    }
    if (svg.classList) svg.classList.add('sp-barcode-svg-128');
    wireZoom();
    return true;
  };

  if (useQr) {
    barcodeLib.ensureQrLibraryLoaded()
      .then(() => {
        let svg = wrap.querySelector('svg') as HTMLElement | SVGElement | null;
        if (!svg) {
          wrap.innerHTML = '<svg id="customBcSvg"></svg>';
          svg = wrap.querySelector('svg') as HTMLElement | SVGElement | null;
        }
        wrap.classList.add('is-qr');
        return barcodeLib.renderSkuQr(svg, value);
      })
      .then((ok: any) => {
        if (ok) {
          wrap.classList.add('is-qr');
          const live = wrap.querySelector('svg') as any;
          if (live && live.classList) {
            live.classList.add('sp-barcode-svg-qr');
          }
          wireZoom();
        } else {
          tryCode128();
        }
      })
      .catch(() => {
        tryCode128();
      });
  } else {
    tryCode128();
  }
}

function getImageResolverAdapters() {
  return {
    getDmartImage: (s: string) => (search.getDmartImage && search.getDmartImage(s)) || '',
    setDmartImage: (s: any, u: any) => {
      if (search.setDmartImage) search.setDmartImage(s, u);
    },
    isBridgeOnline: () =>
      Boolean(
        (dmartLive.isBridgeOnline && dmartLive.isBridgeOnline()) ||
          document.documentElement.getAttribute('data-dmart-bridge') === '1'
      ),
    getWarehouseId: () => (warehouse.getSelectedId && warehouse.getSelectedId()) || '',
    isLiveRequestInFlight: (s: any, wid: any) =>
      Boolean(dmartLive.isLiveRequestInFlight && dmartLive.isLiveRequestInFlight(s, wid)),
    awaitLiveRequestSettlement: (s: any, wid: any, maxMs?: any) =>
      dmartLive.awaitLiveRequestSettlement
        ? dmartLive.awaitLiveRequestSettlement(s, wid, maxMs)
        : Promise.resolve(''),
    lookupProductViaBridge: (s: any, wid: any, tms: any) =>
      dmartLive.lookupProductViaBridge
        ? dmartLive.lookupProductViaBridge(s, wid, tms)
        : Promise.resolve(null),
  };
}

function placeholderImg(): string {
  return image.getPlaceholderImageUri();
}

function applyProdImgAttrs(img: any, { highPriority = true }: any = {}): void {
  if (!img) return;
  try { img.decoding = 'async'; } catch (_e) { /* ignore */ }
  try {
    if (highPriority) img.setAttribute('fetchpriority', 'high');
    else img.setAttribute('fetchpriority', 'low');
  } catch (_e) { /* ignore */ }
  try { img.referrerPolicy = 'no-referrer'; } catch (_e) { /* ignore */ }
}

function setProdImgSrc(img: any, url: any, opts?: any): void {
  if (!img || !url) return;
  applyProdImgAttrs(img, opts);
  if (img.src === url) {
    if (img.complete && img.naturalWidth > 0) {
      try { img.dispatchEvent(new Event('load')); } catch (_e) { /* ignore */ }
    }
    return;
  }
  img.src = url;
}

try {
  window.__smouhaMarkBrokenImg = (imgEl: any) => {
    image.handleThumbnailError(imgEl);
  };
} catch (_e) { /* ignore */ }

export function resolveProductThumb(p: any): string {
  if (!p) return placeholderImg();
  return image.resolveProductThumbnail(p, getImageResolverAdapters()).primarySrc;
}

export function resolveProductThumbFallbacks(p: any): string {
  if (!p) return '';
  return image.resolveProductThumbnail(p, getImageResolverAdapters()).fallbackQueue.join('|');
}

function refreshPanelThumbsForSku(sku: string, url: any): void {
  if (!sku || !url) return;
  const safe = String(sku).replace(/"/g, '');
  document
    .querySelectorAll('.panel-item[data-sku="' + safe + '"] .panel-thumb')
    .forEach((img: any) => {
      img.src = url;
    });
  document
    .querySelectorAll('#productRecentList .panel-item[data-sku="' + safe + '"] .panel-thumb')
    .forEach((img: any) => {
      img.src = url;
    });
}

export function handleHubProductImage(d: Record<string, any>): void {
  if (!d || !d.sku || !d.image) return;
  if (search.setDmartImage) search.setDmartImage(String(d.sku), String(d.image));
  if (search.setCatalogImage) search.setCatalogImage(String(d.sku), String(d.image));
  if (lastRenderedProduct && String(lastRenderedProduct.sku) === String(d.sku)) {
    try { lastRenderedProduct.image = String(d.image); } catch (_e) { /* ignore */ }
    const imgEl = document.getElementById('prodImg') as any;
    if (imgEl && d.image && /^https?:\/\//i.test(String(d.image))) {
      const wrap = document.getElementById('prodImgWrap') as any;
      if (wrap) {
        wrap.classList.remove('img-fetching-dmart');
        wrap.classList.remove('loading');
      }
      if (imgEl.src !== d.image) imgEl.src = String(d.image);
    }
  }
  try { refreshPanelThumbsForSku(String(d.sku), String(d.image)); } catch (_e) { /* ignore */ }
  if (d.product && d.product.productId && dmartAdjust && dmartAdjust.rememberProductId) {
    dmartAdjust.rememberProductId(String(d.sku), String(d.product.productId));
  }
}

export async function enrichProductImageFromDmart(product: any): Promise<void> {
  if (!product || !product.sku) return;
  const sku = String(product.sku);
  const token = ++imageLoadToken;
  const adapters = getImageResolverAdapters();

  const stillSame = () =>
    imageLoadToken === token &&
    Boolean(lastRenderedProduct && String(lastRenderedProduct.sku) === sku);

  const clearImageSkeleton = () => {
    const wrap = document.getElementById('prodImgWrap') as any;
    if (wrap) {
      wrap.classList.remove('loading');
      wrap.classList.remove('img-fetching-dmart');
    }
  };

  const setSettledPlaceholder = () => {
    if (!stillSame()) return;
    const img = document.getElementById('prodImg') as any;
    if (img) {
      img.onload = null;
      img.onerror = null;
      img.src = placeholderImg();
    }
    clearImageSkeleton();
  };

  const loadVerifiedUrlIntoDom = (url: string) => {
    if (!url || !image.isHttpImageUrl(url)) return;
    image.markImageUrlVerified(sku, url, adapters);
    try { product.image = url; } catch (_e) { /* ignore */ }
    refreshPanelThumbsForSku(sku, url);
    if (!stillSame()) return;
    const img = document.getElementById('prodImg') as any;
    const wrap = document.getElementById('prodImgWrap') as any;
    if (!img) return;
    if (img.src === url && img.complete && img.naturalWidth > 0) {
      clearImageSkeleton();
      return;
    }
    if (wrap) wrap.classList.add('loading');
    img.onload = () => {
      if (!stillSame()) return;
      clearImageSkeleton();
    };
    img.onerror = () => {
      image.markImageUrlFailed(url);
      if (!stillSame()) return;
      setSettledPlaceholder();
    };
    setProdImgSrc(img, url, { highPriority: true });
  };

  const candidates = image.getOrderedImageCandidates(product, adapters);
  let candidateIdx = 0;

  const tryNextCandidate = () => {
    if (!stillSame()) return;
    while (candidateIdx < candidates.length) {
      const candidateUrl = candidates[candidateIdx++];
      if (image.isImageUrlFailed(candidateUrl)) continue;
      const img = document.getElementById('prodImg') as any;
      const wrap = document.getElementById('prodImgWrap') as any;
      if (!img) return;
      if (wrap) wrap.classList.add('loading');
      img.alt = '';
      img.onload = () => {
        if (!stillSame()) return;
        image.markImageUrlVerified(sku, candidateUrl, adapters);
        refreshPanelThumbsForSku(sku, candidateUrl);
        clearImageSkeleton();
      };
      img.onerror = () => {
        image.markImageUrlFailed(candidateUrl);
        if (!stillSame()) return;
        tryNextCandidate();
      };
      setProdImgSrc(img, candidateUrl, { highPriority: true });
      return;
    }

    const bridgeOnline = adapters.isBridgeOnline();
    const wrap = document.getElementById('prodImgWrap') as any;
    if (bridgeOnline && wrap) {
      wrap.classList.add('loading', 'img-fetching-dmart');
    } else {
      setSettledPlaceholder();
    }

    image
      .requestBridgeImageForSku(sku, adapters, 3800)
      .then((bridgeUrl: any) => {
        if (!stillSame()) return;
        if (bridgeUrl && image.isHttpImageUrl(bridgeUrl)) {
          loadVerifiedUrlIntoDom(bridgeUrl);
        } else {
          setSettledPlaceholder();
        }
      })
      .catch(() => {
        if (!stillSame()) return;
        setSettledPlaceholder();
      });
  };

  tryNextCandidate();
}

function copyText(text: any, btnEl?: any, message?: any): void {
  const exactValue = String(text ?? '');
  if (!exactValue) return;
  copyTextToClipboard(
    exactValue,
    () => {
      cardCallbacks.toast(message);
      if (btnEl) {
        btnEl.classList.add('copied');
        setTimeout(() => {
          btnEl.classList.remove('copied');
        }, 900);
      }
    },
    () => cardCallbacks.toast('Copy failed', 'error')
  );
}


let shelfStripEventsWired = false;
let shelfStripExpanded = false;

export function renderProductShelfStrip(sku?: string, rawDetailInput?: any): void {
  const strip = document.getElementById('prodShelfStrip') as HTMLElement | null;
  if (!strip) return;
  const activeSku = String(sku || strip.getAttribute('data-sku') || (lastRenderedProduct && lastRenderedProduct.sku) || '').trim();
  if (!activeSku || (lastRenderedProduct && String(lastRenderedProduct.sku) !== activeSku)) {
    strip.hidden = true;
    strip.innerHTML = '';
    return;
  }

  const settings = quickGetSettings();
  if (settings && settings.showShelfLocations === false) {
    strip.hidden = true;
    return;
  }

  const rawDetail =
    rawDetailInput ||
    (dmartLive.getRawDetailForSku && dmartLive.getRawDetailForSku(activeSku)) ||
    null;
  const shelves = extractShelfLocationsFromRawDetail(rawDetail);
  if (!shelves.length) {
    strip.hidden = true;
    strip.innerHTML = '';
    return;
  }

  if (!window.__smouhaSelectedShelf && shelves[0]) {
    window.__smouhaSelectedShelf = shelves[0].locationName;
  }
  const selectedShelf = window.__smouhaSelectedShelf || shelves[0].locationName;
  const maxVisible = shelfStripExpanded ? shelves.length : 4;
  const visibleShelves = shelves.slice(0, maxVisible);
  const hiddenCount = Math.max(0, shelves.length - visibleShelves.length);

  const countLabel = shelves.length === 1 ? '1 Shelf' : `${shelves.length} Shelves`;
  const pillsHtml = visibleShelves
    .map((sh: any) => {
      const isSelected = sh.locationName === selectedShelf;
      const expTitle = sh.expiryDate ? ` · Exp: ${sh.expiryDate}` : '';
      return `
        <button type="button" class="prod-shelf-pill ${isSelected ? 'is-selected' : ''}" data-main-shelf-loc="${escapeAttr(sh.locationName)}" data-main-shelf-qty="${escapeAttr(String(sh.quantity))}" title="Shelf ${escapeAttr(sh.locationName)} — Qty: ${escapeAttr(String(sh.quantity))}${escapeAttr(expTitle)} (Click for Location Barcode)">
          <span class="prod-shelf-code">${escapeHtml(sh.locationName)}</span>
          <span class="prod-shelf-sep" aria-hidden="true">·</span>
          <span class="prod-shelf-qty">${escapeHtml(String(sh.quantity))}</span>
        </button>`;
    })
    .join('');

  const moreBtnHtml =
    hiddenCount > 0
      ? `<button type="button" class="prod-shelf-more-btn" data-main-shelf-expand="1" title="Show all ${shelves.length} shelf locations">+${hiddenCount} more</button>`
      : '';

  strip.innerHTML = `
    <div class="prod-shelf-head">
      <span class="prod-shelf-count-tag">${escapeHtml(countLabel)}</span>
    </div>
    <div class="prod-shelf-pills-wrap">
      ${pillsHtml}
      ${moreBtnHtml}
    </div>
  `;
  strip.hidden = false;

  strip.querySelectorAll('[data-main-shelf-loc]').forEach((btn: Element) => {
    btn.addEventListener('click', (ev: Event) => {
      ev.stopPropagation();
      const locName = btn.getAttribute('data-main-shelf-loc') || '';
      const locQty = Number(btn.getAttribute('data-main-shelf-qty') || 0);
      if (!locName) return;
      window.__smouhaSelectedShelf = locName;
      strip.querySelectorAll('[data-main-shelf-loc]').forEach((el: Element) => {
        el.classList.toggle('is-selected', el.getAttribute('data-main-shelf-loc') === locName);
      });
      copyTextToClipboard(
        locName,
        () => cardCallbacks.toast(`Shelf ${locName} copied`),
        () => {}
      );
      try {
        const defCss = document.getElementById('deferredStylesheet') as HTMLLinkElement | null;
        if (defCss && defCss.media !== 'all') defCss.media = 'all';
      } catch (_e) { /* ignore */ }
      import('./cycleCountShelf.js')
        .then((cycleCountShelf: any) => {
          if (cycleCountShelf && typeof cycleCountShelf.openLocationBarcodeModal === 'function') {
            const prod = lastRenderedProduct;
            cycleCountShelf.openLocationBarcodeModal(locName, {
              format: effectiveUseQr() ? 'qr' : 'code128',
              toast: cardCallbacks.toast,
              products: prod
                ? [
                    {
                      sku: String(prod.sku || ''),
                      name: String(prod.name || ''),
                      barcodes: Array.isArray(prod.barcodes) ? prod.barcodes : [],
                      primaryBarcode: (Array.isArray(prod.barcodes) && prod.barcodes[0]) || String(prod.sku || ''),
                      imageUrl: prod.image || '',
                      locationQty: Number.isFinite(locQty) ? locQty : 0,
                      totalSystemQty: Number.isFinite(locQty) ? locQty : 0,
                    },
                  ]
                : [],
            });
          }
        })
        .catch(() => {});
    });
  });

  const expandBtn = strip.querySelector('[data-main-shelf-expand]') as HTMLElement | null;
  if (expandBtn) {
    expandBtn.addEventListener('click', (ev: Event) => {
      ev.stopPropagation();
      shelfStripExpanded = true;
      renderProductShelfStrip(activeSku, rawDetail);
    });
  }
}

function ensureShelfStripGlobalListeners(): void {
  if (shelfStripEventsWired) return;
  shelfStripEventsWired = true;
  window.addEventListener('smouha:settings-changed', (ev: any) => {
    const d = ev && ev.detail;
    if (!d || (d.key && d.key !== 'showShelfLocations')) return;
    if (lastRenderedProduct && lastRenderedProduct.sku) {
      renderProductShelfStrip(String(lastRenderedProduct.sku));
    }
  });
  window.addEventListener('smouha:raw-detail-ready', (ev: any) => {
    const d = ev && ev.detail;
    if (!d || !d.sku) return;
    if (lastRenderedProduct && String(lastRenderedProduct.sku) === String(d.sku)) {
      renderProductShelfStrip(String(d.sku), d.rawDetail);
    }
  });
  window.addEventListener('smouha:warehouse-changed', () => {
    shelfStripExpanded = false;
    const strip = document.getElementById('prodShelfStrip') as HTMLElement | null;
    if (strip) {
      strip.hidden = true;
      strip.innerHTML = '';
    }
  });
}

export function renderProduct(product: any): void {
  cancelPendingProductCardLoads();
  try {
    if (product && product.sku && search.registerDmartProduct) {
      const existing = search.getBySkuList ? search.getBySkuList([product.sku]) : [];
      if (!existing.length || product.fromDmart) {
        search.registerDmartProduct({
          sku: String(product.sku),
          name: product.name || String(product.sku),
          barcodes: Array.isArray(product.barcodes) && product.barcodes.length ? product.barcodes : [String(product.sku)],
          image: product.image || '',
          productId: product.productId || null,
        });
      }
    }
  } catch (_e) { /* ignore */ }
  try { persistLastViewed(product); } catch (_e) { /* ignore */ }
  lastRenderedProduct = product;
  const area = cardCallbacks.getResultArea();
  if (!area) return;

  const isFav = store.isFav(product.sku);
  const downloadIconPath =
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>';
  const favIconPath =
    '<path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/>';

  const barcodesHtml = `
      <div class="barcode-block barcode-block-128">
        <div class="barcode-128-wrap">
          <svg id="c128-0" data-barcode-value="${escapeAttr(product.barcodes[0] || '')}"></svg>
        </div>
        <div class="barcode-numbers-list">
          ${product.barcodes
            .map((bc: any, i: number) => {
              const slotBadge =
                product.barcodes.length > 1
                  ? `<span class="barcode-slot-index">#${i + 1}</span>`
                  : '';
              return `
            <div class="barcode-number-item" data-copy="${escapeAttr(bc)}" role="button" tabindex="0" title="Tap or click to copy barcode ${escapeAttr(bc)}" aria-label="Copy barcode ${escapeAttr(bc)}">
              ${slotBadge}
              <span class="barcode-number-value" dir="ltr">${escapeHtml(bc)}</span>
            </div>`;
            })
            .join('')}
          <div class="barcode-number-item barcode-sku-item" id="skuField" data-copy="${escapeAttr(product.sku)}" role="button" tabindex="0" title="Tap or click to copy SKU ${escapeAttr(product.sku)}" aria-label="Copy SKU ${escapeAttr(product.sku)}">
            <span class="barcode-number-label">SKU</span>
            <span class="barcode-number-value" dir="ltr">${escapeHtml(product.sku)}</span>
          </div>
        </div>
      </div>
    `;

  area.innerHTML = `
      <div class="product-card">
        <div class="product-top-row">
          <div class="product-live-col">
            ${dmartLive.liveCardHtml(product.sku)}
          </div>
          <div class="product-image-col">
            <div class="product-image-wrap loading" id="prodImgWrap">
              ${product.fromDmart ? '<span class="dmart-source-badge" title="Loaded from DMart">DMart</span>' : ''}
              <div class="product-img-skeleton" id="prodImgSkeleton" aria-hidden="true">
                <div class="product-img-skeleton-shimmer"></div>
                <div class="product-img-skeleton-badge">
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
                </div>
              </div>
              <img id="prodImg" alt="" loading="eager" decoding="async" fetchpriority="high" src="">
              <span class="image-zoom-hint"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg> Zoom</span>
            </div>
            <div class="product-name-under-img" title="${escapeAttr(product.name)}">${escapeHtml(product.name)}</div>
            <button type="button" class="act-btn product-fav-pill ${isFav ? 'active' : ''}" id="favBtn" aria-pressed="${isFav}" aria-label="Toggle favorite">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${favIconPath}</svg>
              <span class="fav-pill-label">${isFav ? 'Saved in Favorites' : 'Add to Favorites'}</span>
            </button>
            <div class="product-shelf-strip" id="prodShelfStrip" data-sku="${escapeAttr(product.sku)}" hidden aria-live="polite"></div>
          </div>
          <div class="product-barcodes-col barcodes-section">
            ${barcodesHtml}
          </div>
          <div class="product-recent-col recent-rail" id="productRecentCol" hidden>
            <div class="product-recent-head recent-rail-head">
              <span class="recent-rail-title">Recent</span>
              <button type="button" class="panel-clear recent-rail-clear" id="inlineClearRecent">Clear</button>
            </div>
            <div class="product-recent-list recent-rail-list" id="productRecentList"></div>
          </div>
        </div>
        <div class="product-details-row">
          <div class="product-activity-actions">
            <button type="button" class="act-btn" id="productInfoBtn" title="Full DMart product details (I)">Info</button>
            <button type="button" class="act-btn" id="productMovementsBtn" title="Stock Activity History (M)">Movements</button>
            <button type="button" class="act-btn" id="barcodeFieldDownload" data-c128-idx="0" data-barcode="${escapeAttr(product.barcodes[0] || '')}" title="Download Barcode PNG" aria-label="Download barcode PNG">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${downloadIconPath}</svg>
              <span>Barcode PNG</span>
            </button>
          </div>
        </div>
      </div>
    `;

  try { window.__smouhaLastSku = String(product.sku || ''); } catch (_e) { /* ignore */ }
  const infoBtn = document.getElementById('productInfoBtn') as any;
  if (infoBtn) {
    infoBtn.addEventListener('click', () => {
      try {
        const defCss = document.getElementById('deferredStylesheet') as HTMLLinkElement | null;
        if (defCss && defCss.media !== 'all') defCss.media = 'all';
      } catch (_e) { /* ignore */ }
      import('./dmartActivity.js')
        .then((dmartActivity: any) => {
          if (dmartActivity.initDmartActivity) dmartActivity.initDmartActivity();
          const raw =
            (dmartLive.getRawDetailForSku && dmartLive.getRawDetailForSku(product.sku)) || null;
          dmartActivity.openInfoModal({
            sku: product.sku,
            productId:
              (dmartAdjust.resolveProductId && dmartAdjust.resolveProductId(product.sku)) || null,
            rawDetail: raw,
            name: product.name,
            barcodes: product.barcodes,
          });
        })
        .catch(() => {});
    });
  }
  const movBtn = document.getElementById('productMovementsBtn') as any;
  if (movBtn) {
    movBtn.addEventListener('click', () => {
      try {
        const defCss = document.getElementById('deferredStylesheet') as HTMLLinkElement | null;
        if (defCss && defCss.media !== 'all') defCss.media = 'all';
      } catch (_e) { /* ignore */ }
      import('./dmartActivity.js')
        .then((dmartActivity: any) => {
          if (dmartActivity.initDmartActivity) dmartActivity.initDmartActivity();
          dmartActivity.openMovementsDrawer({
            sku: product.sku,
            productId:
              product.productId ||
              (dmartAdjust.resolveProductId && dmartAdjust.resolveProductId(product.sku)) ||
              null,
            name: product.name,
          });
        })
        .catch(() => {});
    });
  }

  const img = document.getElementById('prodImg') as any;
  const wrap = document.getElementById('prodImgWrap') as any;
  if (img && wrap && img.complete && img.naturalWidth > 0) {
    wrap.classList.remove('loading');
  }

  image.wireProductImageInteractions(wrap, img, quickGetSettings);
  refreshPrimaryBarcode(product);
  ensureFloatingFormatSwitch();

  area.querySelectorAll('.barcode-number-item').forEach((item: any) => {
    const isSkuRow = item.id === 'skuField' || item.classList.contains('barcode-sku-item');
    const rawVal = isSkuRow ? String(product.sku || '') : String(item.dataset.copy || '');
    const labelMsg = isSkuRow ? 'SKU Copied' : 'Barcode Copied';
    const doCopy = (ev?: any) => {
      if (ev) ev.stopPropagation();
      if (!rawVal) return;
      copyText(rawVal, item, labelMsg);
    };
    item.addEventListener('click', doCopy);
    item.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        doCopy(e);
      }
    });
  });

  (document.getElementById('favBtn') as any)?.addEventListener('click', (e: MouseEvent) => {
    store.toggleFav(product.sku);
    const btn = e.currentTarget as HTMLElement;
    const nowFav = store.isFav(product.sku);
    btn.classList.toggle('active', nowFav);
    btn.setAttribute('aria-pressed', String(nowFav));
    (btn.querySelector('svg') as any)?.setAttribute('fill', nowFav ? 'currentColor' : 'none');
    const lbl = btn.querySelector('.fav-pill-label') as any;
    if (lbl) lbl.textContent = nowFav ? 'Saved in Favorites' : 'Add to Favorites';
    btn.classList.add('pulse');
    setTimeout(() => btn.classList.remove('pulse'), 350);
    cardCallbacks.renderFavorites();
    cardCallbacks.toast(nowFav ? 'Added to favorites' : 'Removed from favorites');
  });

  const dmartBtn = area.querySelector('a.dmart-check-btn') as any;
  if (dmartBtn) {
    dmartBtn.href = dmartLib.buildDmartInventoryUrl(product.sku);
    dmartBtn.addEventListener('click', (e: MouseEvent) => {
      e.preventDefault();
      const url = dmartLib.buildDmartInventoryUrl(product.sku);
      window.open(url, '_blank', 'noopener,noreferrer');
    });
  }

  shelfStripExpanded = false;
  ensureShelfStripGlobalListeners();
  try { renderProductShelfStrip(product.sku); } catch (_e) { /* ignore */ }
  try { dmartLive.requestLiveForProduct(product.sku); } catch (_e) { /* ignore */ }
  try { enrichProductImageFromDmart(product); } catch (_e) { /* ignore */ }
  try { cardCallbacks.fillInlineRecent(); } catch (_e) { /* ignore */ }
  try { syncBarcodeTrackWidth(); } catch (_e) { /* ignore */ }

  (document.getElementById('barcodeFieldDownload') as any)?.addEventListener('click', (e: MouseEvent) => {
    const ct = e.currentTarget as HTMLElement;
    downloadCode128(ct.dataset.c128Idx, ct.dataset.barcode, product.sku);
  });
}


function downloadCode128(idx: any, barcode: any, sku: string): void {
  const svgEl = document.getElementById(`c128-${idx}`) as any;
  if (!svgEl) {
    cardCallbacks.toast('Barcode not ready yet', 'error');
    return;
  }
  const isQr =
    Boolean(svgEl.closest('.is-qr')) ||
    svgEl.getAttribute('data-barcode-format') === 'qr' ||
    effectiveUseQr();
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const vb = (clone.getAttribute('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const vbW = vb.length === 4 && Number.isFinite(vb[2]) && vb[2] > 0 ? vb[2] : isQr ? 180 : 260;
  const vbH = vb.length === 4 && Number.isFinite(vb[3]) && vb[3] > 0 ? vb[3] : isQr ? 180 : 84;
  const exportW = isQr ? 300 : Math.max(260, Math.round(vbW));
  const exportH = isQr ? 300 : Math.max(84, Math.round(vbH));
  clone.setAttribute('width', String(exportW));
  clone.setAttribute('height', String(exportH));

  const xml = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  img.onload = () => {
    const canvas = document.createElement('canvas');
    const scale = 3;
    canvas.width = (img.naturalWidth || exportW) * scale;
    canvas.height = (img.naturalHeight || exportH) * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      URL.revokeObjectURL(url);
      cardCallbacks.toast('Download failed', 'error');
      return;
    }
    try {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const pngDataUrl = canvas.toDataURL('image/png');
      URL.revokeObjectURL(url);
      const link = document.createElement('a');
      const prefix = isQr ? 'QR' : 'CODE128';
      link.download = `${prefix}_${sku}_${barcode}.png`;
      link.href = pngDataUrl;
      link.click();
      cardCallbacks.toast('Barcode Downloaded');
    } catch (_err) {
      URL.revokeObjectURL(url);
      cardCallbacks.toast('Download failed', 'error');
    }
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    cardCallbacks.toast('Download failed', 'error');
  };
  img.src = url;
}

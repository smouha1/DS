/* ============================================================================
   image.ts — Unified ProductImageResolver, 620x680 Hover Preview & Zoom Modal
   ----------------------------------------------------------------------------
   Single authoritative module for:
   1. ProductImageResolver (shared across Main Product, Recent, Favorites,
      Search Suggestions, Cycle Count, Wall-to-Wall, Hover Preview, and Zoom)
   2. Bounded-TTL negative URL cache + verified DMart image cache priority
   3. In-flight SKU request deduplication & stale-selection cancellation
   4. Desktop 2x Hover Preview (620x680 target with dynamic viewport clamping)
   5. Full-screen click-to-zoom modal
   ============================================================================ */

import { isDesktopPointer } from './utils.js';
import { imageUrlFromBarcodes } from './barcode.js';

interface ZoomElements {
  zoomBackdrop: HTMLElement | null;
  zoomImg: HTMLImageElement | null;
  zoomClose: HTMLElement | null;
}

interface ImageSettingsState {
  performanceMode?: boolean;
  hoverPreview?: boolean;
}

interface ProductImageInput {
  sku: string;
  name?: string;
  barcodes?: string[];
  image?: string;
  liveImage?: string;
  dmartImage?: string;
}

interface ImageResolverAdapters {
  getDmartImage?: (sku: string) => string;
  setDmartImage?: (sku: string, url: string) => void;
  isBridgeOnline?: () => boolean;
  isLiveRequestInFlight?: (sku: string, warehouseId?: string) => boolean;
  awaitLiveRequestSettlement?: (sku: string, warehouseId?: string, maxWaitMs?: number) => Promise<string>;
  getWarehouseId?: () => string;
  lookupProductViaBridge?: (sku: string, warehouseId: string, timeoutMs?: number) => Promise<Record<string, any> | null>;
}

/* --------------------------------------------------------------------------
   1. DESIGNED PLACEHOLDER SVG (Immediate, Zero-CLS Fallback)
   -------------------------------------------------------------------------- */
const PLACEHOLDER_SVG_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
      <defs>
        <linearGradient id="spPhBg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#FAF6F2"/>
          <stop offset="100%" stop-color="#F2ECE4"/>
        </linearGradient>
      </defs>
      <rect width="200" height="200" rx="20" fill="url(#spPhBg)"/>
      <rect x="62" y="54" width="76" height="64" rx="12" fill="#FFFFFF" stroke="#E4D9CE" stroke-width="2"/>
      <circle cx="83" cy="76" r="7" fill="#FF5A00" fill-opacity="0.28"/>
      <path d="M70 106l18-16 14 12 12-9 16 13" fill="none" stroke="#FF5A00" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="100" y="146" font-family="Inter,system-ui,sans-serif" font-size="11.5" font-weight="700" fill="#64748B" text-anchor="middle">No Product Image</text>
    </svg>`
  );

export function getPlaceholderImageUri(): string {
  return PLACEHOLDER_SVG_URI;
}

/* --------------------------------------------------------------------------
   2. BOUNDED-TTL NEGATIVE CACHE & VERIFIED URL CACHE
   -------------------------------------------------------------------------- */
const FAILED_URL_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_FAILED_CACHE_SIZE = 1500;

const failedUrlCache = new Map<string, number>(); // url -> timestamp
const verifiedUrlSet = new Set<string>();
const verifiedSkuUrlMap = new Map<string, string>(); // sku -> verified working url
const inFlightBridgeLookups = new Map<string, Promise<string>>(); // `${wid}:${sku}` -> Promise<url>

export function isHttpImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(trimmed);
}

export function isImageUrlFailed(url: unknown): boolean {
  if (!isHttpImageUrl(url)) return true;
  const key = url.trim();
  const failedAt = failedUrlCache.get(key);
  if (failedAt === undefined) return false;
  if (Date.now() - failedAt > FAILED_URL_TTL_MS) {
    failedUrlCache.delete(key);
    return false;
  }
  return true;
}

export function markImageUrlFailed(url: unknown): void {
  if (!isHttpImageUrl(url)) return;
  const key = url.trim();
  verifiedUrlSet.delete(key);
  if (failedUrlCache.size >= MAX_FAILED_CACHE_SIZE && !failedUrlCache.has(key)) {
    const oldestKey = failedUrlCache.keys().next().value;
    if (oldestKey !== undefined) failedUrlCache.delete(oldestKey);
  }
  failedUrlCache.set(key, Date.now());
}

export function markImageUrlVerified(sku: string, url: unknown, adapters?: ImageResolverAdapters): void {
  if (!isHttpImageUrl(url)) return;
  const cleanUrl = url.trim();
  failedUrlCache.delete(cleanUrl);
  verifiedUrlSet.add(cleanUrl);
  if (sku) {
    const cleanSku = String(sku).trim();
    verifiedSkuUrlMap.set(cleanSku, cleanUrl);
    if (adapters?.setDmartImage) {
      try {
        adapters.setDmartImage(cleanSku, cleanUrl);
      } catch (_e) {
        /* ignore storage write error */
      }
    }
  }
}

export function clearInFlightBridgeLookups(warehouseId?: string): void {
  if (!warehouseId) {
    inFlightBridgeLookups.clear();
    return;
  }
  const prefix = `${warehouseId}:`;
  for (const key of [...inFlightBridgeLookups.keys()]) {
    if (!key.startsWith(prefix)) {
      inFlightBridgeLookups.delete(key);
    }
  }
}

export function clearImageResolverCachesForTest(): void {
  failedUrlCache.clear();
  verifiedUrlSet.clear();
  verifiedSkuUrlMap.clear();
  inFlightBridgeLookups.clear();
}

/**
 * Returns ordered candidate URLs for a product following strict priority:
 * 1. Verified in-session or cached local DMart image URL (`getDmartImage(sku)`)
 * 2. Valid URL from latest live/detail response (`product.liveImage` / `product.dmartImage`)
 * 3. Official barcode-derived image URL (`EGY_...JPG`), unless in negative cache
 * 4. Verified catalog-provided URL (`product.image`), unless in negative cache
 */
export function getOrderedImageCandidates(
  product: ProductImageInput | null | undefined,
  adapters?: ImageResolverAdapters
): string[] {
  if (!product) return [];
  const sku = String(product.sku || '').trim();
  const candidates: string[] = [];
  const pushCandidate = (rawUrl: unknown): void => {
    if (!isHttpImageUrl(rawUrl)) return;
    const u = rawUrl.trim();
    if (isImageUrlFailed(u)) return;
    if (!candidates.includes(u)) candidates.push(u);
  };

  // Priority 1: In-memory verified SKU map & local DMart image cache
  if (sku && verifiedSkuUrlMap.has(sku)) {
    pushCandidate(verifiedSkuUrlMap.get(sku));
  }
  if (sku && adapters?.getDmartImage) {
    try {
      pushCandidate(adapters.getDmartImage(sku));
    } catch (_e) {
      /* ignore */
    }
  }

  // Priority 2: Live / detail verified URL attached to product
  pushCandidate(product.liveImage);
  pushCandidate(product.dmartImage);

  // Priority 3: Official barcode-derived URL (unless negatively cached)
  const barcodes = Array.isArray(product.barcodes) ? product.barcodes : [];
  if (barcodes.length > 0) {
    const bcUrl = imageUrlFromBarcodes(barcodes);
    pushCandidate(bcUrl);
  }

  // Priority 4: Catalog-provided URL (unless negatively cached)
  pushCandidate(product.image);

  return candidates;
}

/**
 * Synchronous thumbnail resolver for Recent, Favorites, Suggestions, Cycle Count & W2W.
 * Returns the highest-priority non-failed candidate URL, or the immediate placeholder SVG.
 */
export function resolveProductThumbnail(
  product: ProductImageInput | null | undefined,
  adapters?: ImageResolverAdapters
): { primarySrc: string; fallbackQueue: string[] } {
  const candidates = getOrderedImageCandidates(product, adapters);
  if (candidates.length === 0) {
    return { primarySrc: PLACEHOLDER_SVG_URI, fallbackQueue: [] };
  }
  return {
    primarySrc: candidates[0],
    fallbackQueue: candidates.slice(1),
  };
}

/**
 * Shared thumbnail error handler for Recent / Favorites / Suggestions / Cycle Count / W2W.
 * Marks the failing URL in the negative cache and advances to the next candidate if available,
 * otherwise sets the clean SVG placeholder immediately with zero layout shift.
 */
export function handleThumbnailError(imgEl: HTMLImageElement | null): void {
  if (!imgEl) return;
  const failedSrc = imgEl.getAttribute('src') || imgEl.src || '';
  if (failedSrc && !failedSrc.startsWith('data:')) {
    markImageUrlFailed(failedSrc);
  }
  const rawFallbacks = imgEl.getAttribute('data-fallbacks') || '';
  const queue = rawFallbacks
    .split('|')
    .map((s: string) => s.trim())
    .filter((s: string) => isHttpImageUrl(s) && !isImageUrlFailed(s));

  if (queue.length > 0) {
    const nextUrl = queue[0];
    const rest = queue.slice(1);
    if (rest.length > 0) {
      imgEl.setAttribute('data-fallbacks', rest.join('|'));
    } else {
      imgEl.removeAttribute('data-fallbacks');
    }
    imgEl.src = nextUrl;
    return;
  }

  imgEl.onerror = null;
  imgEl.removeAttribute('data-fallbacks');
  imgEl.src = PLACEHOLDER_SVG_URI;
  imgEl.classList.add('is-fallback-thumb');
}

function extractImageFromBridgeLookup(lookupResult: Record<string, any> | null): string {
  if (!lookupResult || typeof lookupResult !== 'object') return '';
  const nested =
    (lookupResult.product as Record<string, any> | undefined) ||
    (lookupResult.data as Record<string, any> | undefined) ||
    {};
  let raw: unknown = lookupResult.image || nested.image || nested.imageUrl || '';
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, any>;
    raw = obj.url || obj.imageUrl || '';
  }
  const str = String(raw || '').trim();
  return isHttpImageUrl(str) && !isImageUrlFailed(str) ? str : '';
}

/**
 * Deduplicated, bounded bridge image lookup for a single SKU.
 * Never blocks UI rendering and shares a single in-flight Promise per `${wid}:${sku}`.
 */
export function requestBridgeImageForSku(
  sku: string,
  adapters: ImageResolverAdapters,
  timeoutMs: number = 3800
): Promise<string> {
  const cleanSku = String(sku || '').trim();
  if (!cleanSku) return Promise.resolve('');

  const cached = adapters.getDmartImage ? adapters.getDmartImage(cleanSku) : '';
  if (cached && isHttpImageUrl(cached) && !isImageUrlFailed(cached)) {
    return Promise.resolve(cached.trim());
  }

  const bridgeOnline = Boolean(
    (adapters.isBridgeOnline && adapters.isBridgeOnline()) ||
      (typeof document !== 'undefined' &&
        document.documentElement?.getAttribute('data-dmart-bridge') === '1')
  );
  const wid = (adapters.getWarehouseId && adapters.getWarehouseId()) || '';
  if (!bridgeOnline || !wid || !adapters.lookupProductViaBridge) {
    return Promise.resolve('');
  }

  const dedupeKey = `${wid}:${cleanSku}`;
  const existing = inFlightBridgeLookups.get(dedupeKey);
  if (existing) return existing;

  const lookupFn = adapters.lookupProductViaBridge;
  const promise = (async (): Promise<string> => {
    let cleanupHubListener: (() => void) | null = null;
    try {
      const latestCached = adapters.getDmartImage ? adapters.getDmartImage(cleanSku) : '';
      if (latestCached && isHttpImageUrl(latestCached) && !isImageUrlFailed(latestCached)) {
        return latestCached.trim();
      }
      let resolveCoalesced: ((val: string) => void) | null = null;
      let liveSettledExplicitlyWithoutImage = false;
      const hubCoalescePromise = new Promise<string>((res: (val: string) => void) => {
        resolveCoalesced = res;
      });

      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        const onHubImg = (ev: Event) => {
          const d = ev && ev.detail;
          if (!d || String(d.sku || '').trim() !== cleanSku) return;
          if (d.warehouseId && String(d.warehouseId).trim() !== wid) return;
          const u = String(d.image || '').trim();
          if (isHttpImageUrl(u) && !isImageUrlFailed(u)) {
            if (resolveCoalesced) resolveCoalesced(u);
          }
        };
        const onLiveSettled = (ev: Event) => {
          const d = ev && ev.detail;
          if (!d || String(d.sku || '').trim() !== cleanSku) return;
          if (d.warehouseId && String(d.warehouseId).trim() !== wid) return;
          const u = String(d.image || '').trim();
          if (isHttpImageUrl(u) && !isImageUrlFailed(u)) {
            if (resolveCoalesced) resolveCoalesced(u);
          } else {
            liveSettledExplicitlyWithoutImage = true;
            if (resolveCoalesced) resolveCoalesced('');
          }
        };
        cleanupHubListener = () => {
          try { window.removeEventListener('smouha:hub-product-image', onHubImg); } catch (_e) { /* ignore */ }
          try { window.removeEventListener('smouha:live-request-settled', onLiveSettled); } catch (_e) { /* ignore */ }
          cleanupHubListener = null;
        };
        window.addEventListener('smouha:hub-product-image', onHubImg);
        window.addEventListener('smouha:live-request-settled', onLiveSettled);
      }

      const liveInFlight = Boolean(
        adapters.isLiveRequestInFlight && adapters.isLiveRequestInFlight(cleanSku, wid)
      );
      if (liveInFlight) {
        const liveLifecycleMs = Math.max(timeoutMs || 3800, 4000);
        let liveWaitTimer: ReturnType<typeof setTimeout> | null = null;
        const directAwaitPromise = adapters.awaitLiveRequestSettlement
          ? adapters.awaitLiveRequestSettlement(cleanSku, wid, liveLifecycleMs)
          : hubCoalescePromise;
        const coalescedUrl = await Promise.race([
          hubCoalescePromise,
          directAwaitPromise,
          new Promise<string>((r: (val: string) => void) => {
            liveWaitTimer = setTimeout(() => r(''), liveLifecycleMs);
          }),
        ]);
        if (liveWaitTimer) clearTimeout(liveWaitTimer);
        if (coalescedUrl && isHttpImageUrl(coalescedUrl) && !isImageUrlFailed(coalescedUrl)) {
          markImageUrlVerified(cleanSku, coalescedUrl, adapters);
          return coalescedUrl;
        }
        const afterWaitCached = adapters.getDmartImage ? adapters.getDmartImage(cleanSku) : '';
        if (afterWaitCached && isHttpImageUrl(afterWaitCached) && !isImageUrlFailed(afterWaitCached)) {
          return afterWaitCached.trim();
        }
        // If the primary live request is STILL in-flight (did not explicitly settle without an image),
        // never emit a duplicate SMOUHA_PICK_DMART_LOOKUP while SMOUHA_PICK_DMART_REQUEST is active.
        const stillInFlight = Boolean(
          !liveSettledExplicitlyWithoutImage &&
            adapters.isLiveRequestInFlight &&
            adapters.isLiveRequestInFlight(cleanSku, wid)
        );
        if (stillInFlight) {
          return '';
        }
      }

      // Only invoke SMOUHA_PICK_DMART_LOOKUP if no in-flight DMART_REQUEST was active,
      // or if the primary request explicitly settled without image metadata.
      const lookupPromise = (async (): Promise<string> => {
        const res = await lookupFn(cleanSku, wid, timeoutMs);
        return extractImageFromBridgeLookup(res);
      })();

      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const url = await new Promise<string>((resolveWinner: (val: string) => void) => {
        let finished = false;
        let pendingCount = 2;
        const handleCandidate = (candidate: string) => {
          if (finished) return;
          if (candidate && isHttpImageUrl(candidate) && !isImageUrlFailed(candidate)) {
            finished = true;
            if (fallbackTimer) clearTimeout(fallbackTimer);
            resolveWinner(candidate);
            return;
          }
          pendingCount -= 1;
          if (pendingCount <= 0) {
            finished = true;
            if (fallbackTimer) clearTimeout(fallbackTimer);
            resolveWinner('');
          }
        };
        lookupPromise.then(handleCandidate).catch(() => handleCandidate(''));
        Promise.race([
          hubCoalescePromise,
          new Promise<string>((r: (val: string) => void) => {
            fallbackTimer = setTimeout(() => r(''), timeoutMs);
          }),
        ]).then(handleCandidate).catch(() => handleCandidate(''));
      });

      if (url) {
        markImageUrlVerified(cleanSku, url, adapters);
        return url;
      }
      return '';
    } catch (_err) {
      return '';
    } finally {
      if (cleanupHubListener) cleanupHubListener();
      inFlightBridgeLookups.delete(dedupeKey);
    }
  })();

  inFlightBridgeLookups.set(dedupeKey, promise);
  return promise;
}

/* --------------------------------------------------------------------------
   3. ZOOM MODAL
   -------------------------------------------------------------------------- */
let zoomBackdropEl: HTMLElement | null = null;
let zoomImgEl: HTMLImageElement | null = null;
let zoomCloseEl: HTMLButtonElement | null = null;
let onZoomClose: (() => void) | null = null;

export function initZoom(elements: ZoomElements, onClose?: () => void): void {
  zoomBackdropEl = elements.zoomBackdrop;
  zoomImgEl = elements.zoomImg;
  zoomCloseEl = elements.zoomClose;
  onZoomClose = onClose || null;

  zoomCloseEl?.addEventListener('click', () => closeZoom());
  zoomBackdropEl?.addEventListener('click', (e: MouseEvent) => {
    if (e.target === zoomBackdropEl) closeZoom();
  });
}

export function openZoom(src: string): void {
  try {
    const win = window as unknown as { __smouhaIgnoreTapUntil?: number };
    if (win.__smouhaIgnoreTapUntil && Date.now() < win.__smouhaIgnoreTapUntil) return;
  } catch (_e) {
    /* ignore */
  }
  if (!zoomImgEl || !zoomBackdropEl) return;
  zoomImgEl.src = src || PLACEHOLDER_SVG_URI;
  zoomBackdropEl.classList.add('open');
}

export function closeZoom(opts: { silent?: boolean } = {}): void {
  if (!zoomBackdropEl) return;
  const wasOpen = zoomBackdropEl.classList.contains('open');
  zoomBackdropEl.classList.remove('open');
  const silent = opts.silent === true;
  if (wasOpen && onZoomClose && !silent) onZoomClose();
}

/* --------------------------------------------------------------------------
   4. DESKTOP 2x HOVER PREVIEW (620x680 Target with Dynamic Viewport Clamping)
   -------------------------------------------------------------------------- */
export const HOVER_W = 620;
export const HOVER_H = 680;
const HOVER_GAP = 20;
const HOVER_DELAY_MS = 65;

let hoverPreviewEl: HTMLElement | null = null;
let hoverShowTimer: ReturnType<typeof setTimeout> | null = null;
let hoverMoveHandler: ((e: MouseEvent) => void) | null = null;
let hoverImgLoadHandler: (() => void) | null = null;
let hoverSugClosedHandler: (() => void) | null = null;
let hoverActiveImg: HTMLImageElement | null = null;
let hoverThumbRect: DOMRect | null = null;
let hoverActiveWrap: HTMLElement | null = null;
let hoverReadyPending = false;
let hoverLastClientX = 0;
let hoverLastClientY = 0;

function ensureHoverPreviewEl(): HTMLElement {
  if (hoverPreviewEl && hoverPreviewEl.isConnected) return hoverPreviewEl;
  const el = document.createElement('div');
  el.id = 'productHoverPreview';
  el.className = 'product-hover-preview';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<div class="product-hover-preview-stage"><img alt="" draggable="false" /></div>';
  document.body.appendChild(el);
  hoverPreviewEl = el;
  return el;
}

export function computeHoverPreviewGeometry(
  clientX: number,
  clientY: number,
  vw: number,
  vh: number,
  renderedW?: number,
  renderedH?: number
): { left: number; top: number; width: number; height: number } {
  const safeMargin = 12;
  const maxAllowedW = Math.max(260, Math.min(HOVER_W, Math.round(vw * 0.48), vw - safeMargin * 2));
  const maxAllowedH = Math.max(280, Math.min(HOVER_H, Math.round(vh * 0.84), vh - safeMargin * 2));

  const boxW = renderedW && renderedW > 100 ? Math.min(renderedW, maxAllowedW) : maxAllowedW;
  const boxH = renderedH && renderedH > 100 ? Math.min(renderedH, maxAllowedH) : maxAllowedH;

  // Prefer placing to the RIGHT of the pointer; flip to the LEFT if right edge lacks space
  let left = clientX + HOVER_GAP;
  if (left + boxW > vw - safeMargin) {
    const leftSideCandidate = clientX - HOVER_GAP - boxW;
    if (leftSideCandidate >= safeMargin) {
      left = leftSideCandidate;
    } else {
      left = Math.max(safeMargin, vw - boxW - safeMargin);
    }
  }

  let top = clientY - Math.round(boxH * 0.38);
  if (top < safeMargin) top = safeMargin;
  if (top + boxH > vh - safeMargin) {
    top = Math.max(safeMargin, vh - boxH - safeMargin);
  }

  return { left, top, width: maxAllowedW, height: maxAllowedH };
}

function positionHoverPreview(clientX: number, clientY: number): void {
  const el = hoverPreviewEl;
  if (!el) return;
  const vw = window.innerWidth || document.documentElement.clientWidth || 1366;
  const vh = window.innerHeight || document.documentElement.clientHeight || 768;

  const rect = el.getBoundingClientRect();
  const geom = computeHoverPreviewGeometry(clientX, clientY, vw, vh, rect.width, rect.height);

  el.style.width = `${geom.width}px`;
  el.style.height = `${geom.height}px`;
  el.style.left = `${geom.left}px`;
  el.style.top = `${geom.top}px`;
}

function hideProductHoverPreview(): void {
  if (hoverShowTimer) {
    clearTimeout(hoverShowTimer);
    hoverShowTimer = null;
  }
  if (hoverMoveHandler) {
    document.removeEventListener('mousemove', hoverMoveHandler);
    hoverMoveHandler = null;
  }
  if (hoverImgLoadHandler && hoverActiveImg) {
    try { hoverActiveImg.removeEventListener('load', hoverImgLoadHandler); } catch (_e) {}
  }
  hoverImgLoadHandler = null;
  hoverActiveImg = null;
  if (hoverSugClosedHandler) {
    try { window.removeEventListener('smouha:suggestions-closed', hoverSugClosedHandler); } catch (_e) {}
    hoverSugClosedHandler = null;
  }
  hoverReadyPending = false;
  hoverThumbRect = null;
  hoverActiveWrap = null;
  if (hoverPreviewEl) {
    hoverPreviewEl.classList.remove('is-visible');
    hoverPreviewEl.setAttribute('aria-hidden', 'true');
    const im = hoverPreviewEl.querySelector('img') as HTMLImageElement | null;
    if (im) im.removeAttribute('src');
  }
}

function showProductHoverPreview(src: string, clientX: number, clientY: number): void {
  if (!src || src.startsWith('data:image/svg+xml')) return;
  // Do not open hover preview while search suggestions or stock adjust modal are open
  const suggestionsOpen = document.querySelector('#suggestionsBox.open') as HTMLElement | null;
  const adjustModalOpen = document.querySelector('#dmartAdjustModal.is-open') as HTMLElement | null;
  if (suggestionsOpen || adjustModalOpen) return;

  const el = ensureHoverPreviewEl();
  const im = el.querySelector('img') as HTMLImageElement | null;
  if (im && im.getAttribute('src') !== src) {
    im.src = src;
  }
  positionHoverPreview(clientX, clientY);
  el.classList.add('is-visible');
  el.setAttribute('aria-hidden', 'false');
}

try {
  window.addEventListener('smouha:hover-preview-off', () => {
    hideProductHoverPreview();
  });
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') hideProductHoverPreview();
  });
} catch (_e) {
  /* ignore in non-browser environment */
}

export function wireProductImageInteractions(
  wrap: HTMLElement | null,
  img: HTMLImageElement | null,
  getSettings?: () => ImageSettingsState
): void {
  if (!wrap || !img) return;
  hideProductHoverPreview();

  wrap.addEventListener('click', () => {
    hideProductHoverPreview();
    openZoom(img.src);
  });

  if (!isDesktopPointer()) return;

  const tryOpenHover = (cx: number, cy: number): boolean => {
    if (hoverActiveWrap !== wrap) return false;
    const s = getSettings ? getSettings() : {};
    if (s.performanceMode || s.hoverPreview === false) return false;
    const suggestionsOpen = document.querySelector('#suggestionsBox.open') as HTMLElement | null;
    const adjustModalOpen = document.querySelector('#dmartAdjustModal.is-open') as HTMLElement | null;
    if (suggestionsOpen || adjustModalOpen) {
      hoverReadyPending = true;
      return false;
    }
    const currentSrc = img.currentSrc || img.src || '';
    const loadedRealImg = Boolean(
      currentSrc &&
      !currentSrc.startsWith('data:image/svg+xml') &&
      (!('complete' in img) || img.complete)
    );
    if (!loadedRealImg) {
      hoverReadyPending = true;
      return false;
    }
    hoverReadyPending = false;
    showProductHoverPreview(currentSrc, cx, cy);
    return true;
  };

  wrap.addEventListener('mouseenter', (ev: MouseEvent) => {
    const settings = getSettings ? getSettings() : {};
    if (settings.performanceMode || settings.hoverPreview === false) {
      hideProductHoverPreview();
      return;
    }

    hoverActiveWrap = wrap;
    hoverActiveImg = img;
    hoverThumbRect = wrap.getBoundingClientRect();
    hoverLastClientX = ev.clientX;
    hoverLastClientY = ev.clientY;
    hoverReadyPending = true;

    if (hoverShowTimer) clearTimeout(hoverShowTimer);
    hoverShowTimer = setTimeout(() => {
      hoverShowTimer = null;
      tryOpenHover(hoverLastClientX, hoverLastClientY);
    }, HOVER_DELAY_MS);

    if (hoverImgLoadHandler) {
      try { img.removeEventListener('load', hoverImgLoadHandler); } catch (_e) {}
    }
    hoverImgLoadHandler = () => {
      if (hoverReadyPending && hoverActiveWrap === wrap && !hoverShowTimer) {
        tryOpenHover(hoverLastClientX, hoverLastClientY);
      }
    };
    img.addEventListener('load', hoverImgLoadHandler);

    if (hoverSugClosedHandler) {
      try { window.removeEventListener('smouha:suggestions-closed', hoverSugClosedHandler); } catch (_e) {}
    }
    hoverSugClosedHandler = () => {
      if (hoverReadyPending && hoverActiveWrap === wrap && !hoverShowTimer) {
        tryOpenHover(hoverLastClientX, hoverLastClientY);
      }
    };
    window.addEventListener('smouha:suggestions-closed', hoverSugClosedHandler);

    if (hoverMoveHandler) document.removeEventListener('mousemove', hoverMoveHandler);
    hoverMoveHandler = (e: MouseEvent) => {
      const s2 = getSettings ? getSettings() : {};
      if (s2.hoverPreview === false || s2.performanceMode) {
        hideProductHoverPreview();
        return;
      }
      hoverLastClientX = e.clientX;
      hoverLastClientY = e.clientY;
      const rect = hoverThumbRect || wrap.getBoundingClientRect();
      const outside =
        e.clientX < rect.left - 4 ||
        e.clientX > rect.right + 4 ||
        e.clientY < rect.top - 4 ||
        e.clientY > rect.bottom + 4;
      if (outside) {
        hideProductHoverPreview();
        return;
      }
      if (hoverPreviewEl && hoverPreviewEl.classList.contains('is-visible')) {
        positionHoverPreview(e.clientX, e.clientY);
      } else if (hoverReadyPending && !hoverShowTimer) {
        tryOpenHover(e.clientX, e.clientY);
      }
    };
    document.addEventListener('mousemove', hoverMoveHandler, { passive: true });
  });

  wrap.addEventListener('mouseleave', () => {
    if (hoverActiveWrap === wrap) hideProductHoverPreview();
  });
}

/* --------------------------------------------------------------------------
   5. BACKGROUND CACHE WARMING (Connection-Aware, Bounded Concurrency)
   -------------------------------------------------------------------------- */
const warmedUrls = new Set<string>();
const inflightWarm = new Map<string, Promise<boolean>>();

function connectionAwareLimit(requested: number): number {
  try {
    const nav = navigator as unknown as {
      connection?: { saveData?: boolean; effectiveType?: string };
    };
    const c = nav.connection;
    if (c) {
      if (c.saveData) return Math.min(requested, 4);
      const t = String(c.effectiveType || '');
      if (t.includes('2g')) return Math.min(requested, 3);
      if (t === '3g') return Math.min(requested, 8);
    }
  } catch (_e) {
    /* ignore */
  }
  return requested;
}

function warmImageUrl(url: string): Promise<boolean> {
  if (!isHttpImageUrl(url) || isImageUrlFailed(url)) return Promise.resolve(false);
  const clean = url.trim();
  if (warmedUrls.has(clean)) return Promise.resolve(true);
  const existing = inflightWarm.get(clean);
  if (existing) return existing;

  const p = new Promise<boolean>((resolve: (v: boolean) => void) => {
    try {
      const img = new Image();
      img.decoding = 'async';
      try {
        img.referrerPolicy = 'no-referrer';
      } catch (_e) {
        /* ignore */
      }
      img.onload = async () => {
        try {
          if (typeof img.decode === 'function') await img.decode();
        } catch (_e) {
          /* ignore */
        }
        warmedUrls.add(clean);
        verifiedUrlSet.add(clean);
        inflightWarm.delete(clean);
        resolve(true);
      };
      img.onerror = () => {
        markImageUrlFailed(clean);
        inflightWarm.delete(clean);
        resolve(false);
      };
      img.src = clean;
    } catch (_e) {
      inflightWarm.delete(clean);
      resolve(false);
    }
  });
  inflightWarm.set(clean, p);
  return p;
}

export function preloadImages(products: Array<{ image?: string } | null>, limit: number = 16): void {
  const max = connectionAwareLimit(limit);
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const p of products || []) {
    if (!p || !p.image) continue;
    const u = String(p.image).trim();
    if (!isHttpImageUrl(u) || isImageUrlFailed(u) || seen.has(u) || warmedUrls.has(u)) continue;
    seen.add(u);
    urls.push(u);
    if (urls.length >= max) break;
  }
  const concurrency = connectionAwareLimit(4);
  let i = 0;
  function pump(): void {
    while (i < urls.length && inflightWarm.size < concurrency) {
      const u = urls[i++];
      warmImageUrl(u).then(() => pump());
    }
  }
  pump();
}


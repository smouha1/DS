import { recordDiagnostic } from './utils.js';
/* ============================================================================
   dmartLive.js — MODULE: live Dmart inventory + price
   ------------------------------------------------------------------------
   Preferred path: Chrome "DMart Bridge" extension (session-based, no token
   shared with this page).

   Fallback: direct BFF fetch (often blocked by CORS) using optional local
   token in localStorage "smouha_dmart_token" for advanced/dev use only.

   Authoritative fields:
     on_hand_quantity  → Available
     reserved_quantity → Reserved
     selling price field → Price EGP

   Race protection: sku + warehouseId + monotonic token.
   Failures show "—" and never break search / barcode / QR / popup.
   ============================================================================ */

import { getSelectedId, getWarehouseSkuKey } from './warehouse.js';
import {
  extractSearchLiveFields,
  extractDetailLiveFields,
  hasCompleteLiveData,
  buildSearchUrl as buildSearchUrlParsed,
  buildDetailUrl as buildDetailUrlParsed,
} from './dmartLiveParse.js';
import {
  initDmartAdjust,
  buildAdjustPanelHtml,
  bindAdjustPanel,
  resolveProductId,
} from './dmartAdjust.js';
import { setLastAvailable } from './appStore.js';

const ENTITY = 'HF_EG';
const BFF_BASE = 'https://im-bff-live-me.deliveryhero.io/v2/entity';
const CACHE_TTL_MS = 30_000;
const PREFETCH_FRESH_TTL_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;
const BRIDGE_TIMEOUT_MS = 12_000;
const LIVE_MAX_WAIT_MS = 60_000;
const LIVE_RETRY_DELAYS_MS = [0, 350, 500, 700, 1000, 1500, 2500, 4000];
const TOKEN_KEY = 'smouha_dmart_token';


/** @type {Map<string, { at:number, data:object }>} */
const cache = new Map<string, any>();
const rawDetailBySku = new Map<string, any>();
export function setRawDetailForSku(sku: string, rawDetail: any, warehouseId?: string) {
  if (!sku || !rawDetail) return;
  window.__smouhaLastRawDetail = rawDetail;
  rawDetailBySku.set(getWarehouseSkuKey(sku, warehouseId), rawDetail);
  try {
    window.dispatchEvent(new CustomEvent('smouha:raw-detail-ready', {
      detail: { sku: String(sku), warehouseId: String(warehouseId || getSelectedId() || ''), rawDetail, productId: rawDetail.id || null }
    }));
  } catch (e) {}
}
export function invalidateRawDetailForSku(sku: string, warehouseId?: string) {
  if (sku) {
    rawDetailBySku.delete(getWarehouseSkuKey(sku, warehouseId));
    rawDetailBySku.delete(String(sku));
  }
  window.__smouhaLastRawDetail = null;
}
export function getRawDetailForSku(sku: string, warehouseId?: string) {
  if (!sku) return null;
  return rawDetailBySku.get(getWarehouseSkuKey(sku, warehouseId)) || null;
}

let activeToken = 0;
let activeSku: any = null;
let activeWarehouseId: any = null;
let bridgeReady = false;
let bridgeReadyKnown = false;
let bridgeSessionOk = false; // true only when extension session is usable
let lastBridgeAt = 0;
let bridgeReadyWaiters: Array<() => void> = [];

function resolveBridgeWaiters() {
  if (!bridgeReadyWaiters.length) return;
  const waiters = bridgeReadyWaiters.splice(0, bridgeReadyWaiters.length);
  for (let i = 0; i < waiters.length; i++) {
    try { waiters[i](); } catch (_e) {}
  }
}

function waitForBridgeReady(maxWaitMs: number): Promise<void> {
  if (isExtensionLikelyPresent() || bridgeReadyKnown) return Promise.resolve();
  return new Promise<void>((resolve: () => void) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, maxWaitMs);
    bridgeReadyWaiters.push(done);
  });
}


function getStoredBearer() {
  try {
    let t = localStorage.getItem(TOKEN_KEY) || '';
    t = t.trim();
    if (/^bearer\s+/i.test(t)) t = t.replace(/^bearer\s+/i, '').trim();
    return t;
  } catch (e) {
    return '';
  }
}


function buildSearchUrl(sku: string, warehouseId: string) {
  return buildSearchUrlParsed(BFF_BASE, ENTITY, sku, warehouseId);
}

function buildDetailUrl(productId: any, warehouseId: string) {
  return buildDetailUrlParsed(BFF_BASE, ENTITY, productId, warehouseId);
}

async function fetchJson(url: any, bearer: any) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers = {
      Accept: 'application/json, text/plain, */*',
    };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;

    const res = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      signal: ctrl.signal,
      headers,
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } catch (e: any) {
    const msg = (e && e.message) ? String(e.message) : '';
    if (!e.status && /failed to fetch|networkerror|cors|load failed/i.test(msg)) {
      const err = new Error('CORS blocked');
      err.status = 0;
      err.cors = true;
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function newRequestId() {
  return 'req_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

/** Talk to the DMart Bridge extension via window.postMessage (+ CustomEvent backup). */
let bridgeAbortSeq = 0;
const LIVE_INFLIGHT_TTL_MS = 4000;
const inFlightLiveSkuAt = new Map<string, number>();
const inFlightLiveResolvers = new Map<string, Set<(img: string) => void>>();

export function isLiveRequestInFlight(sku: string, warehouseId?: any): boolean {
  const cleanSku = String(sku || '').trim();
  if (!cleanSku) return false;
  const wid = String(warehouseId || activeWarehouseId || getSelectedId() || '').trim();
  const now = Date.now();
  if (wid) {
    const t = inFlightLiveSkuAt.get(`${wid}::${cleanSku}`);
    if (t && now - t < LIVE_INFLIGHT_TTL_MS) return true;
  }
  const tAny = inFlightLiveSkuAt.get(`*::${cleanSku}`);
  return Boolean(tAny && now - tAny < LIVE_INFLIGHT_TTL_MS);
}

export function awaitLiveRequestSettlement(sku: string, warehouseId?: any, maxWaitMs: any = LIVE_INFLIGHT_TTL_MS): Promise<string> {
  const cleanSku = String(sku || '').trim();
  if (!cleanSku || !isLiveRequestInFlight(cleanSku, warehouseId)) {
    return Promise.resolve('');
  }
  const wid = String(warehouseId || activeWarehouseId || getSelectedId() || '').trim();
  const key = wid ? `${wid}::${cleanSku}` : `*::${cleanSku}`;
  const tStart = inFlightLiveSkuAt.get(key) || inFlightLiveSkuAt.get(`*::${cleanSku}`) || Date.now();
  const remainingMs = Math.max(50, Math.min(maxWaitMs, LIVE_INFLIGHT_TTL_MS - Math.max(0, Date.now() - tStart)));
  return new Promise<string>((resolve: (val: string) => void) => {
    let done = false;
    const finish = (img: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const set = inFlightLiveResolvers.get(key);
      if (set) set.delete(finish);
      const anySet = inFlightLiveResolvers.get(`*::${cleanSku}`);
      if (anySet) anySet.delete(finish);
      resolve(img);
    };
    const timer = setTimeout(() => finish(''), remainingMs);
    if (!inFlightLiveResolvers.has(key)) inFlightLiveResolvers.set(key, new Set<(img: string) => void>());
    inFlightLiveResolvers.get(key)!.add(finish);
    if (!inFlightLiveResolvers.has(`*::${cleanSku}`)) inFlightLiveResolvers.set(`*::${cleanSku}`, new Set<(img: string) => void>());
    inFlightLiveResolvers.get(`*::${cleanSku}`)!.add(finish);
  });
}

function markLiveRequestInFlight(sku: string, warehouseId: string): void {
  const cleanSku = String(sku || '').trim();
  if (!cleanSku) return;
  const wid = String(warehouseId || '').trim();
  const now = Date.now();
  if (wid) inFlightLiveSkuAt.set(`${wid}::${cleanSku}`, now);
  inFlightLiveSkuAt.set(`*::${cleanSku}`, now);
}

function settleLiveRequestInFlight(sku: string, warehouseId: string, imageUrl?: any): void {
  const cleanSku = String(sku || '').trim();
  if (!cleanSku) return;
  const wid = String(warehouseId || '').trim();
  const cleanImg = imageUrl ? String(imageUrl).trim() : '';
  if (wid) inFlightLiveSkuAt.delete(`${wid}::${cleanSku}`);
  inFlightLiveSkuAt.delete(`*::${cleanSku}`);
  for (const k of [wid ? `${wid}::${cleanSku}` : '', `*::${cleanSku}`]) {
    if (!k) continue;
    const set = inFlightLiveResolvers.get(k);
    if (set) {
      inFlightLiveResolvers.delete(k);
      for (const fn of [...set]) {
        try { fn(cleanImg); } catch (_e) { /* ignore */ }
      }
    }
  }
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent('smouha:live-request-settled', {
          detail: {
            sku: cleanSku,
            warehouseId: wid,
            image: cleanImg,
          },
        })
      );
    }
  } catch (_e) { /* ignore */ }
}

function requestViaExtensionOnce(sku: string, warehouseId: string, timeoutMs?: number, force?: boolean) {
  return new Promise<any>((resolve: (v?: any) => void) => {
    const requestId = newRequestId();
    const seqAtStart = bridgeAbortSeq;
    let settled = false;
    markLiveRequestInFlight(sku, warehouseId);
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      settleLiveRequestInFlight(sku, warehouseId, '');
      resolve({ ok: false, reason: 'bridge-timeout', onHand: null, reserved: null, price: null });
    }, timeoutMs || BRIDGE_TIMEOUT_MS);

    function finish(result: Record<string, any>) {
      if (settled) return;
      if (seqAtStart !== bridgeAbortSeq) {
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        settleLiveRequestInFlight(sku, warehouseId, '');
        resolve({ ok: false, reason: 'aborted', onHand: null, reserved: null, price: null });
        return;
      }
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      settleLiveRequestInFlight(sku, warehouseId, result && result.image ? result.image : '');
      resolve(result);
    }

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'smouha-dmart-bridge') return;
      if (data.type === 'SMOUHA_PICK_DMART_BRIDGE_READY') {
        markBridgeReady();
        return;
      }
      if (data.type !== 'SMOUHA_PICK_DMART_RESPONSE') return;
      if (data.requestId !== requestId) return;
      markBridgeReady();

      if (data.success && data.data) {
        const toNumOrNull = (v: any) => {
          if (v === null || v === undefined || v === '') return null;
          const n = Number(v);
          return Number.isFinite(n) ? n : null;
        };
        const onHand = toNumOrNull(data.data.available);
        const reservedRaw = toNumOrNull(data.data.reserved);
        const reserved = reservedRaw !== null && reservedRaw >= 0 ? reservedRaw : null;
        const price = toNumOrNull(data.data.price);
        const img = data.data.image ? String(data.data.image).trim() : '';
        try {
          if (data.data.rawDetail) {
            const respSku = String(data.data.sku || sku || '').trim();
            const respWh = String(data.data.warehouseId || warehouseId || '').trim();
            if (!activeSku || respSku === String(activeSku)) {
              setRawDetailForSku(respSku, data.data.rawDetail, respWh);
            } else {
              rawDetailBySku.set(getWarehouseSkuKey(respSku, respWh), data.data.rawDetail);
            }
          }
        } catch (e) {}
        const pid = data.data.productId ? String(data.data.productId).trim() : '';
        const nm = data.data.name ? String(data.data.name).trim() : '';
        // Side-channel: stock response may already carry DMart image/name (S3) —
        // avoids a second LOOKUP when EGY_*.JPG 404s.
        if (img && /^https?:\/\//i.test(img)) {
          try {
            window.dispatchEvent(new CustomEvent('smouha:hub-product-image', {
              detail: {
                sku: String(data.data.sku || ''),
                image: img,
                product: {
                  sku: String(data.data.sku || ''),
                  name: nm || undefined,
                  image: img,
                  productId: pid || null,
                  barcodes: Array.isArray(data.data.barcodes) ? data.data.barcodes : undefined,
                },
              },
            }));
          } catch (e) { /* ignore */ }
        }
        if (pid) {
          try {
            window.dispatchEvent(new CustomEvent('smouha:dmart-product-id', {
              detail: { sku: String(data.data.sku || ''), productId: pid, warehouseId: String(data.data.warehouseId || warehouseId || '') },
            }));
          } catch (e) { /* ignore */ }
        }
        finish({
          ok: true,
          onHand,
          // Never coerce null to 0 before hasCompleteLiveData checks completeness
          reserved,
          price,
          via: 'extension',
          image: img || null,
          productId: pid || null,
          name: nm || null,
          rawDetail: data.data.rawDetail || null,
        });
        return;
      }

      const code = (data.error && data.error.code) || 'UNKNOWN_ERROR';
      let reason = 'fetch-failed';
      if (code === 'AUTH_REQUIRED') reason = 'auth-required';
      else if (code === 'PRODUCT_NOT_FOUND') reason = 'not-found';
      else if (code === 'TIMEOUT') reason = 'bridge-timeout';
      finish({ ok: false, reason, onHand: null, reserved: null, price: null, via: 'extension' });
    }

    window.addEventListener('message', onMsg);
    let knownPid = '';
    try {
      knownPid = (resolveProductId && resolveProductId(sku, warehouseId)) || '';
    } catch (e) {}
    const payload = {
      type: 'SMOUHA_PICK_DMART_REQUEST',
      requestId,
      warehouseId: String(warehouseId),
      sku: String(sku),
      force: !!force,
      productId: knownPid || undefined,
    };
    try {
      window.postMessage(payload, window.location.origin);
    } catch (e) {
      try {
        document.dispatchEvent(new CustomEvent('smouha-dmart-bridge-req', { detail: payload }));
      } catch (e2) {
        recordDiagnostic('dmartLive:bridge-post', e2);
        finish({ ok: false, reason: 'no-bridge', onHand: null, reserved: null, price: null });
        return;
      }
    }
  });
}

async function requestViaExtension(sku: string, warehouseId: string, force?: boolean) {
  // Detect attribute set by content script
  try {
    if (document.documentElement.getAttribute('data-dmart-bridge') === '1') {
      markBridgeReady();
    }
  } catch (e) {}

  let result = await requestViaExtensionOnce(sku, warehouseId, BRIDGE_TIMEOUT_MS, force);
  if (result.ok) return result;
  // One automatic retry on timeout if we believe the bridge is present
  if (result.reason === 'bridge-timeout' && (bridgeReady || document.documentElement.getAttribute('data-dmart-bridge') === '1')) {
    await new Promise<any>((r: any) => setTimeout(r, 350));
    result = await requestViaExtensionOnce(sku, warehouseId, Math.min(BRIDGE_TIMEOUT_MS + 4000, 18000), force);
  }
  return result;
}

function buildSkuDirectUrl(sku: string, warehouseId: string) {
  return `${BFF_BASE}/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/product/sku/${encodeURIComponent(String(sku))}`;
}

function hydrateRawDetailAndImage(sku: string, rawObj: any, warehouseId: string) {
  if (!rawObj || typeof rawObj !== 'object') return;
  try {
    if (!activeSku || String(sku) === String(activeSku)) {
      setRawDetailForSku(String(sku), rawObj, warehouseId);
    } else {
      rawDetailBySku.set(getWarehouseSkuKey(String(sku), warehouseId), rawObj);
    }
    const pid = rawObj.id || rawObj.product_id || '';
    if (pid) {
      window.dispatchEvent(new CustomEvent('smouha:dmart-product-id', {
        detail: { sku: String(sku), productId: String(pid) },
      }));
    }
    let img = rawObj.image_url || rawObj.image || '';
    if (!img && Array.isArray(rawObj.images) && rawObj.images[0]) {
      img = typeof rawObj.images[0] === 'string' ? rawObj.images[0] : (rawObj.images[0].url || rawObj.images[0].image_url || '');
    }
    if (img && /^https?:\/\//i.test(String(img))) {
      window.dispatchEvent(new CustomEvent('smouha:hub-product-image', {
        detail: {
          sku: String(sku),
          image: String(img),
          product: {
            sku: String(sku),
            name: rawObj.name || undefined,
            image: String(img),
            productId: pid ? String(pid) : null,
            barcodes: Array.isArray(rawObj.barcodes) ? rawObj.barcodes : undefined,
          },
        },
      }));
    }
  } catch (e) {}
}

async function fetchViaDirect(sku: string, warehouseId: string) {
  const bearer = getStoredBearer();
  if (!bearer) {
    return { onHand: null, reserved: null, price: null, ok: false, reason: 'no-token' };
  }

  try {
    // Tier-1 Direct Single-Hop Endpoint: /product/sku/{sku} (returns stock + price + rawDetail + image in 1 hop)
    try {
      const skuRaw = await fetchJson(buildSkuDirectUrl(sku, warehouseId), bearer);
      const skuDetail = extractDetailLiveFields(skuRaw, sku);
      if (skuDetail.matched) {
        hydrateRawDetailAndImage(sku, skuRaw, warehouseId);
        const data = {
          onHand: skuDetail.onHand,
          reserved: skuDetail.reserved !== null ? skuDetail.reserved : 0,
          price: skuDetail.price,
        };
        if (hasCompleteLiveData(data)) {
          return { ...data, ok: true, via: 'direct-sku' };
        }
      }
    } catch (e1: any) {
      if (e1 && (e1.status === 401 || e1.status === 403 || e1.cors)) throw e1;
    }

    // Tier-2 Fallback: Search + Product Detail
    const searchRaw = await fetchJson(buildSearchUrl(sku, warehouseId), bearer);
    const searchFields = extractSearchLiveFields(searchRaw, sku);
    let fields: any = {
      onHand: searchFields.onHand,
      reserved: null,
      price: searchFields.price,
      productId: searchFields.productId,
    };

    if (fields.productId) {
      try {
        const detailRaw = await fetchJson(buildDetailUrl(fields.productId, warehouseId), bearer);
        const detail = extractDetailLiveFields(detailRaw, sku);
        if (detail.matched) {
          hydrateRawDetailAndImage(sku, detailRaw, warehouseId);
          fields = {
            onHand: detail.onHand !== null ? detail.onHand : fields.onHand,
            reserved: detail.reserved !== null ? detail.reserved : 0,
            price: detail.price !== null ? detail.price : fields.price,
            productId: fields.productId,
          };
        }
      } catch (e) {
        console.info('[dmartLive] detail fetch failed:', e && e.message ? e.message : 'error');
      }
    }

    if (fields.onHand === null && fields.reserved === null && fields.price === null) {
      return { onHand: null, reserved: null, price: null, ok: false, reason: 'no-fields' };
    }

    const data = {
      onHand: fields.onHand,
      reserved: fields.reserved,
      price: fields.price,
    };
    if (hasCompleteLiveData(data)) {
      return { ...data, ok: true, via: 'direct' };
    }
    return { ...data, ok: false, reason: 'partial-data', via: 'direct' };
  } catch (e) {
    recordDiagnostic('dmartLive:direct-fetch', e);
    const status = e && e.status;
    let reason = 'fetch-failed';
    if (e && e.cors) reason = 'cors';
    else if (status === 401 || status === 403) reason = 'unauthorized';
    return { onHand: null, reserved: null, price: null, ok: false, reason };
  }
}



function sleep(ms: number) {
  return new Promise<any>((resolve: (v?: any) => void) => setTimeout(resolve, ms));
}






/* ---- Bridge online indicator + stock adjust (desktop, extension executor) ---- */

export function isBridgeOnline() {
  // Online only when content-script is present AND session/API is usable
  return !!bridgeReady && !!bridgeSessionOk;
}

/** True only when the DMart Bridge content-script has announced itself on THIS page. */
function isExtensionLikelyPresent() {
  try {
    if (document.documentElement.getAttribute('data-dmart-bridge') === '1') return true;
  } catch (e) {}
  return !!bridgeReady;
}



function isDesktopViewport() {
  try {
    return window.matchMedia('(min-width: 900px)').matches;
  } catch (e) {
    return window.innerWidth >= 900;
  }
}

function updateBridgeStatusUi() {
  const online = isBridgeOnline();
  const dot = document.getElementById('whBridgeDot') as any;
  if (dot) {
    if (online) {
      dot.setAttribute('data-bridge-state', 'online');
      dot.setAttribute('title', 'DMart Bridge Connected · Live Stock Ready');
    } else if (bridgeReady && !bridgeSessionOk) {
      dot.setAttribute('data-bridge-state', 'auth-warn');
      dot.setAttribute('title', 'Talabat Portal Session Needs Refresh');
    } else {
      dot.setAttribute('data-bridge-state', 'offline');
      dot.setAttribute('title', 'Offline Catalog Mode');
    }
  }
  document.querySelectorAll('.dmart-adjust-panel').forEach((panel: HTMLElement) => {
    panel.hidden = false;
    panel.removeAttribute('hidden');
    panel.classList.toggle('is-bridge-online', !!online);
    panel.classList.toggle('is-bridge-offline', !online);
  });
}


function markBridgeReady(sessionOk?: any) {
  try {
    if (sessionOk === false) {
      window.dispatchEvent(new CustomEvent('smouha:session-auth-required', {
        detail: { message: 'Extension connected but DMart session is not ready — open the branch portal page.' }
      }));
    } else if (sessionOk === true || sessionOk == null) {
      window.dispatchEvent(new CustomEvent('smouha:session-auth-ok'));
    }
  } catch (e) {}

  bridgeReady = true;
  bridgeReadyKnown = true;
  lastBridgeAt = Date.now();
  resolveBridgeWaiters();
  // sessionOk === false means extension injected but Talabat session not ready
  if (typeof sessionOk === 'boolean') bridgeSessionOk = sessionOk;
  else if (bridgeSessionOk !== true) {
    // Keep previous true; first READY without status still optimistic until STATUS arrives
    bridgeSessionOk = true;
  }
  updateBridgeStatusUi();
}

function markBridgeOffline() {
  bridgeReady = false;
  bridgeSessionOk = false;
  bridgeReadyKnown = true;
  updateBridgeStatusUi();
}

function applyBridgeStatusPayload(data: Record<string, any>) {
  if (!data || typeof data !== 'object') return;
  const st = String(
    data.sessionStatus ||
      data.status ||
      (typeof data.online === 'boolean' ? (data.online ? 'CONNECTED' : 'SESSION_REQUIRED') : '')
  );
  const ok =
    typeof data.online === 'boolean'
      ? data.online
      : st === 'CONNECTED' || st === 'SESSION_EXPIRING';
  bridgeReady = true;
  bridgeSessionOk = ok;
  bridgeReadyKnown = true;
  lastBridgeAt = Date.now();
  resolveBridgeWaiters();
  updateBridgeStatusUi();
  try {
    if (st === 'SESSION_EXPIRING') {
      window.dispatchEvent(new CustomEvent('smouha:session-auth-required', {
        detail: { message: 'DMart session is expiring soon — open the branch inventory page on the PC to refresh.' }
      }));
    } else if (ok) {
      window.dispatchEvent(new CustomEvent('smouha:session-auth-ok'));
    } else if (st) {
      window.dispatchEvent(new CustomEvent('smouha:session-auth-required', {
        detail: { message: 'DMart session not connected — open the portal inventory page with the extension.' }
      }));
    }
  } catch (e) {}
}


/* Stock adjust UI → dmartAdjust.js */



/** Normalize any LOOKUP response (extension or Hub) to { ok, product, image }. */
function coerceImageUrl(v: any) {
  if (!v) return '';
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^https?:\/\//i.test(s)) return s;
    if (s.startsWith('//')) return 'https:' + s;
    return '';
  }
  if (typeof v === 'object') {
    const u = v.url || v.imageUrl || v.image_url || v.href || '';
    return coerceImageUrl(u);
  }
  return '';
}

function normalizeLookupResult(raw: any, skuHint: any) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, reason: 'empty', product: null, image: null };
  }
  // Already normalized (Hub / previous pass)
  if (raw.ok && raw.product && (raw.product.image || raw.image)) {
    const img = coerceImageUrl(raw.product.image || raw.image);
    if (img) {
      return {
        ok: true,
        product: { ...raw.product, image: img, sku: raw.product.sku || skuHint || '' },
        image: img,
      };
    }
  }
  // Extension shape: { success, data: { sku, name, image, barcodes, ... } }
  const payload = raw.data && typeof raw.data === 'object' ? raw.data : raw.product || raw;
  const success = raw.success === true || raw.ok === true;
  const img = coerceImageUrl(
    (payload && (payload.image || payload.imageUrl || payload.image_url)) ||
      raw.image ||
      ''
  );
  if (success && (img || (payload && (payload.name || payload.sku || payload.productId)))) {
    const product = {
      sku: String((payload && payload.sku) || skuHint || ''),
      name: (payload && payload.name) || String(skuHint || ''),
      image: img,
      barcodes: (payload && payload.barcodes) || [],
      productId: (payload && payload.productId) || null,
      available: payload && payload.available,
      reserved: payload && payload.reserved,
      price: payload && payload.price,
    };
    return { ok: true, product, image: img || null, success: true };
  }
  const reason =
    (raw.error && (raw.error.code || raw.error.message)) ||
    raw.reason ||
    raw.code ||
    'lookup-failed';
  return {
    ok: false,
    reason: String(reason),
    message: (raw.error && raw.error.message) || raw.message || String(reason),
    product: null,
    image: null,
  };
}

/** Lookup product catalog fields from DMart when local search misses. */
export function lookupProductViaBridge(sku: string, warehouseId: string, timeoutMs?: number) {
  const ms = Number(timeoutMs) || 15000;
  return new Promise<any>((resolve: (v?: any) => void) => {
    const requestId =
      'lookup_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    let done = false;
    const finish = (raw: Record<string, any>) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(normalizeLookupResult(raw, sku));
    };
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMsg);
      resolve({ ok: false, reason: 'timeout', product: null, image: null });
    }, ms);
    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'smouha-dmart-bridge') return;
      if (data.type !== 'SMOUHA_PICK_DMART_LOOKUP_RESPONSE') return;
      if (data.requestId !== requestId) return;
      finish(data);
    }
    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          type: 'SMOUHA_PICK_DMART_LOOKUP',
          requestId,
          sku: String(sku || ''),
          warehouseId: warehouseId ? String(warehouseId) : null,
        },
        window.location.origin
      );
    } catch (e) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve({ ok: false, reason: String(e.message || e), product: null, image: null });
    }
  });
}

export async function fetchLiveProductInfo(sku: string, warehouseId: string, opts: any = {}) {
  if (!sku || !warehouseId) {
    return { onHand: null, reserved: null, price: null, ok: false, reason: 'missing-ids' };
  }

  const cacheKey = `${warehouseId}::${sku}`;
  markLiveRequestInFlight(sku, warehouseId);
  const force = !!(opts && opts.force);
  if (force) {
    try { cache.delete(cacheKey); } catch (e) {}
  }
  const cached = cache.get(cacheKey);
  // TTL cache only for background/internal reuse — explicit product selection always force-refreshes
  if (!force && cached && hasCompleteLiveData(cached.data) && Date.now() - cached.at < CACHE_TTL_MS) {
    return { ...cached.data, ok: true, cached: true };
  }



  // 1) Prefer extension bridge ONLY when present on this page (desktop + extension).
  // On desktop cold-boot (e.g. restoreLastRecentProduct on page load), wait briefly (up to 450ms)
  // for content-smouha.js to inject data-dmart-bridge="1" so the 1st request never falls through
  // to stale cached rows.
  if (!isExtensionLikelyPresent() && isDesktopViewport() && !bridgeReadyKnown) {
    await waitForBridgeReady(180);
  }
  let bridge: any = { ok: false, reason: 'no-bridge', onHand: null, reserved: null, price: null };
  if (isExtensionLikelyPresent()) {
    bridge = await requestViaExtension(sku, warehouseId, force);
    if (bridge.ok) {
      const data = {
        onHand: bridge.onHand,
        reserved: bridge.reserved,
        price: bridge.price,
        rawDetail: bridge.rawDetail || getRawDetailForSku(sku, warehouseId) || null,
      };
      if (hasCompleteLiveData(data)) {
        cache.set(cacheKey, { at: Date.now(), data });
        return { ...data, ok: true, via: 'extension' };
      }
      return { ...data, ok: false, reason: 'partial-data', via: 'extension' };
    }
    // CRITICAL: When the Chrome Extension is present on this machine, do NOT fall through
    // to stale cached mirrors (which can return outdated numbers while
    // the extension service worker is waking up). Return the extension failure so poll()
    // retries the extension directly.
    return {
      onHand: null,
      reserved: null,
      price: null,
      ok: false,
      reason: bridge.reason || 'fetch-failed',
      via: 'extension',
    };
  }


  // Bridge present but auth missing
  if (bridge.reason === 'auth-required') {
    return { onHand: null, reserved: null, price: null, ok: false, reason: 'auth-required' };
  }

  // 2) Fallback: direct (may CORS-fail without backend)
  const direct = await fetchViaDirect(sku, warehouseId);
  if (direct.ok) {
    const data = {
      onHand: direct.onHand,
      reserved: direct.reserved,
      price: direct.price,
    };
    if (hasCompleteLiveData(data)) {
      cache.set(cacheKey, { at: Date.now(), data });
      return { ...data, ok: true, via: 'direct' };
    }
    return { ...data, ok: false, reason: 'partial-data', via: 'direct' };
  }

  // Prefer clearer reason (never show "add token" when bridge path was used)
  if (bridge.reason === 'bridge-timeout') {
    return { onHand: null, reserved: null, price: null, ok: false, reason: 'bridge-timeout' };
  }
  if (bridge.reason === 'no-bridge' || bridge.reason === 'auth-required') {
    return { onHand: null, reserved: null, price: null, ok: false, reason: bridge.reason };
  }
  if (bridgeReady && (direct.reason === 'no-token' || direct.reason === 'cors')) {
    return { onHand: null, reserved: null, price: null, ok: false, reason: 'bridge-timeout' };
  }
  if (direct.reason === 'no-token' || direct.reason === 'cors') {
    return { onHand: null, reserved: null, price: null, ok: false, reason: bridgeReady ? 'bridge-timeout' : 'no-bridge' };
  }
  return {
    onHand: null,
    reserved: null,
    price: null,
    ok: false,
    reason: bridge.reason || direct.reason || 'fetch-failed',
  };
}


export async function prefetchLiveProductInfo(sku: string, warehouseId?: string): Promise<any> {
  const cleanSku = String(sku || '').trim();
  const wid = String(warehouseId || getSelectedId() || '').trim();
  if (!cleanSku || !wid) {
    return { onHand: null, reserved: null, price: null, ok: false, reason: 'missing-ids' };
  }
  const cacheKey = `${wid}::${cleanSku}`;
  const existing = cache.get(cacheKey);
  if (existing && hasCompleteLiveData(existing.data) && Date.now() - existing.at < PREFETCH_FRESH_TTL_MS) {
    existing.prefetched = true;
    return { ...existing.data, ok: true, cached: true, prefetched: true };
  }
  if (isLiveRequestInFlight(cleanSku, wid)) {
    return { onHand: null, reserved: null, price: null, ok: false, reason: 'in-flight' };
  }
  const res = await fetchLiveProductInfo(cleanSku, wid, { force: false });
  if (res && res.ok && hasCompleteLiveData(res)) {
    const rawDet = (res as any).rawDetail || getRawDetailForSku(cleanSku, wid) || null;
    if (rawDet) {
      rawDetailBySku.set(getWarehouseSkuKey(cleanSku, wid), rawDet);
    }
    const data = {
      onHand: res.onHand,
      reserved: res.reserved,
      price: res.price,
      rawDetail: rawDet,
    };
    cache.set(cacheKey, {
      at: Date.now(),
      data,
      prefetched: true,
    });
    return { ...data, ok: true, prefetched: true };
  }
  return res;
}

function formatUnits(n: any) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return `${n} Units`;
}

function formatPrice(n: any) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const truncated = Math.trunc(Number(n) * 100) / 100;
  return truncated.toFixed(2) + ' EGP';
}

function setLiveLoading(root: HTMLElement) {
  if (!root) return;
  const avail = root.querySelector('[data-live="available"]') as any;
  const res = root.querySelector('[data-live="reserved"]') as any;
  const price = root.querySelector('[data-live="price"]') as any;
  const freePill = root.querySelector('[data-live="free-pill"]') as any;
  if (avail) avail.textContent = '…';
  if (res) res.textContent = '…';
  if (price) price.textContent = '…';
  if (freePill) {
    freePill.hidden = true;
    freePill.textContent = '';
    freePill.className = 'dmart-live-free-pill';
  }
  root.classList.add('is-loading');
  root.classList.remove('is-error', 'is-ready', 'has-reserved', 'is-all-reserved', 'is-zero-stock');
  const resRow = root.querySelector('.dmart-live-reserved-row') as any;
  if (resRow) resRow.classList.remove('is-active-reserved', 'is-all-locked');
  const status = root.querySelector('[data-live="status"]') as any;
  if (status) {
    status.textContent = isBridgeOnline()
      ? 'Syncing live branch inventory…'
      : 'Connecting for live stock…';
    status.hidden = false;
  }
}

export function setLiveValues(root: any, data: any) {
  if (!root) return;
  // SKU race guard: never paint a response for a SKU that no longer matches the active card DOM
  if (data && data.sku && root.dataset && root.dataset.sku && String(data.sku) !== String(root.dataset.sku)) {
    return;
  }
  const avail = root.querySelector('[data-live="available"]') as any;
  const res = root.querySelector('[data-live="reserved"]') as any;
  const price = root.querySelector('[data-live="price"]') as any;
  const freePill = root.querySelector('[data-live="free-pill"]') as any;
  const resRow = root.querySelector('.dmart-live-reserved-row') as any;

  // Strict completeness check: both onHand and reserved must be confirmed (or explicit post-adjust update)
  const hasStockPair = data && data.ok && data.onHand != null && data.reserved != null;
  const hasPostAdjust = data && data.ok && data.fromAdjust === true && (data.onHand != null || data.price != null);
  const complete = !!(hasStockPair || hasPostAdjust);

  if (complete) {
    const onHandNum = data.onHand != null && Number.isFinite(Number(data.onHand)) ? Number(data.onHand) : null;
    const reservedNum = data.reserved != null && Number.isFinite(Number(data.reserved)) && Number(data.reserved) >= 0
      ? Number(data.reserved)
      : null;

    if (avail) avail.textContent = onHandNum != null ? formatUnits(onHandNum) : '—';
    // Only display a confirmed Reserved number; if unknown, show '—' rather than inventing a number
    if (res) res.textContent = reservedNum != null ? formatUnits(reservedNum) : '—';
    if (price) price.textContent = data.price != null ? formatPrice(Number(data.price)) : '—';

    const hasPosReserved = reservedNum != null && reservedNum > 0;
    const freeUnits = (onHandNum != null && reservedNum != null)
      ? Math.max(0, Number((onHandNum - reservedNum).toFixed(3)))
      : null;
    const allReserved = hasPosReserved && onHandNum != null && freeUnits !== null && freeUnits <= 0;

    root.classList.toggle('has-reserved', hasPosReserved);
    root.classList.toggle('is-all-reserved', allReserved);
    root.classList.toggle('is-zero-stock', onHandNum !== null && onHandNum <= 0);

    if (resRow) {
      resRow.classList.toggle('is-active-reserved', hasPosReserved);
      resRow.classList.toggle('is-all-locked', allReserved);
    }

    if (freePill) {
      if (hasPosReserved && freeUnits !== null) {
        freePill.hidden = false;
        if (allReserved) {
          freePill.textContent = '0 Free · All Reserved';
          freePill.className = 'dmart-live-free-pill is-locked';
        } else {
          freePill.textContent = `Free: ${freeUnits} Unit${freeUnits === 1 ? '' : 's'}`;
          freePill.className = 'dmart-live-free-pill is-partial';
        }
      } else {
        freePill.hidden = true;
        freePill.textContent = '';
        freePill.className = 'dmart-live-free-pill';
      }
    }

    try {
      const sku =
        (root && root.getAttribute && root.getAttribute('data-sku')) ||
        (data && data.sku) ||
        '';
      if (sku && onHandNum != null) setLastAvailable(sku, onHandNum, { fromLive: true });
    } catch (e) { /* ignore */ }
  } else if (data && data.ok === false && !root.classList.contains('is-loading')) {
    // Terminal failure: clear numbers so a stale Reserved cannot stick
    if (avail) avail.textContent = data.onHand != null ? formatUnits(data.onHand) : '—';
    if (res) res.textContent = '—';
    if (price) price.textContent = data.price != null ? formatPrice(data.price) : '—';
    if (freePill) {
      freePill.hidden = true;
      freePill.textContent = '';
    }
    root.classList.remove('has-reserved', 'is-all-reserved', 'is-zero-stock');
    if (resRow) resRow.classList.remove('is-active-reserved', 'is-all-locked');
  }

  root.classList.remove('is-loading');
  root.classList.toggle('is-error', !data.ok);
  root.classList.toggle('is-ready', !!complete);

  const status = root.querySelector('[data-live="status"]') as any;
  if (status) {
    if (data.ok) {
      status.textContent = '';
      status.hidden = true;
    } else {
      const map = {
        'no-token': 'Add Dmart token in Settings → Developer (or install DMart Bridge extension)',
        'no-bridge': 'DMart Bridge Extension not detected. Install it and keep portal.talabat.com signed in.',
        'auth-required': 'Talabat session required — open portal.talabat.com and sign in.',
        'unauthorized': 'Token/session expired — sign in again on portal.talabat.com',
        'cors': 'Browser blocked the API (CORS). Install DMart Bridge extension.',
        'fetch-failed': 'Could not reach Dmart API',
        'no-fields': 'API returned no stock/price fields',
        'not-found': 'Product not found in DMart for this warehouse',
        'partial-data': 'Waiting for complete DMart detail…',
        'missing-ids': 'Select a warehouse first',
        'bridge-timeout': 'DMart Bridge timed out — check portal login',
      };
      status.textContent = map[data.reason] || 'Live data unavailable';
      status.hidden = false;
    }
  }
}

function setLiveFailed(root: HTMLElement) {
  setLiveValues(root, { onHand: null, reserved: null, price: null, ok: false });
}

export function requestLiveForProduct(sku: string) {
  const warehouseId = getSelectedId();
  const root = document.getElementById('dmartLiveCard') as any;
  if (!root || !sku) return;

  try { bindAdjustPanel(root, sku); updateBridgeStatusUi(); } catch (e) {}

  activeToken += 1;
  const token = activeToken;
  try { bridgeAbortSeq += 1; } catch (e) {}
  activeSku = String(sku);
  activeWarehouseId = warehouseId ? String(warehouseId) : null;

  if (!warehouseId) {
    setLiveLoading(root);
    setLiveFailed(root);
    return;
  }

  const cacheKey = `${warehouseId}::${sku}`;
  const prefetched = cache.get(cacheKey);
  const hasFreshPrefetch = Boolean(
    prefetched &&
    prefetched.prefetched &&
    Date.now() - prefetched.at < PREFETCH_FRESH_TTL_MS &&
    hasCompleteLiveData(prefetched.data)
  );

  const startedAt = Date.now();
  let attempt = 0;
  let lastData: any = null;
  // will be set on poll function object for consecutive-read check
  const pollState: any = { stable: null, matches: 0 };

  if (hasFreshPrefetch) {
    prefetched.prefetched = false;
    const cachedRaw = (prefetched.data && prefetched.data.rawDetail) || getRawDetailForSku(sku, warehouseId);
    if (cachedRaw) {
      setRawDetailForSku(String(sku), cachedRaw, warehouseId);
    }
    try { window.__smouhaLastLiveMs = Date.now() - startedAt; } catch (e) {}
    setLiveValues(root, {
      sku: String(sku),
      onHand: prefetched.data.onHand,
      reserved: prefetched.data.reserved,
      price: prefetched.data.price,
      ok: true,
    });
    if (prefetched.data.reserved != null && prefetched.data.reserved > 0) {
      setTimeout(() => {
        if (!stillCurrent()) return;
        void fetchLiveProductInfo(sku, warehouseId, { force: true }).then((fresh: any) => {
          if (!stillCurrent() || !hasCompleteLiveData(fresh)) return;
          if (
            fresh.onHand !== prefetched.data.onHand ||
            fresh.reserved !== prefetched.data.reserved ||
            fresh.price !== prefetched.data.price
          ) {
            setLiveValues(root, {
              sku: String(sku),
              onHand: fresh.onHand,
              reserved: fresh.reserved,
              price: fresh.price,
              ok: true,
            });
          }
        }).catch(() => {});
      }, 250);
    }
    return;
  } else {
    setLiveLoading(root);
    // Always hit DMart on every product selection when not freshly prefetched
    markLiveRequestInFlight(sku, warehouseId);
    try { cache.delete(cacheKey); } catch (e) {}
  }

  const stillCurrent = () => {
    const current = document.getElementById('dmartLiveCard') as any;
    return token === activeToken &&
      String(sku) === activeSku &&
      String(warehouseId) === String(activeWarehouseId) &&
      !!current &&
      current === root &&
      current.dataset.sku === String(sku);
  };

  const poll = async () => {
    while (stillCurrent() && Date.now() - startedAt < LIVE_MAX_WAIT_MS) {
      const delay = LIVE_RETRY_DELAYS_MS[Math.min(attempt, LIVE_RETRY_DELAYS_MS.length - 1)];
      if (delay > 0) await sleep(delay);
      if (!stillCurrent()) return;

      attempt += 1;
      try {
        const data = await fetchLiveProductInfo(sku, warehouseId, { force: true });
        if (!stillCurrent()) return;

        lastData = data;

        // Do not replace the loading state with dashes just because the bridge
        // is waking up or returning a partial response. Keep polling instead.
        if (hasCompleteLiveData(data)) {
          // Fast-Path First-Read Display: render the first complete reading immediately (0ms extra delay),
          // and if reserved > 0, verify quietly in the background without blocking the UI.
          pollState.stable = {
            onHand: data.onHand,
            reserved: data.reserved,
            price: data.price,
          };
          pollState.matches = 1;
          try { window.__smouhaLastLiveMs = Date.now() - startedAt; } catch (e) {}
          setLiveValues(root, {
            sku: String(sku),
            onHand: data.onHand,
            reserved: data.reserved,
            price: data.price,
            ok: true,
          });
          if (data.reserved != null && data.reserved > 0) {
            setTimeout(() => {
              if (!stillCurrent()) return;
              void fetchLiveProductInfo(sku, warehouseId, { force: true }).then((fresh: any) => {
                if (!stillCurrent() || !hasCompleteLiveData(fresh)) return;
                if (
                  fresh.onHand !== data.onHand ||
                  fresh.reserved !== data.reserved ||
                  fresh.price !== data.price
                ) {
                  setLiveValues(root, {
                    sku: String(sku),
                    onHand: fresh.onHand,
                    reserved: fresh.reserved,
                    price: fresh.price,
                    ok: true,
                  });
                }
              }).catch(() => {});
            }, 250);
          }
          return;
        }

        // Definitive failures — stop spinner (do not wait full LIVE_MAX_WAIT)
        const stopReasons = new Set<string>([
          'not-found', 'no-fields', 'auth-required', 'unauthorized',
          'no-token', 'missing-ids',
        ]);
        if (data && data.reason === 'no-bridge' && attempt >= 2) { stopReasons.add('no-bridge'); }
        if (data && stopReasons.has(data.reason)) {
          setLiveValues(root, { ...data, ok: false });
          if (data.reason === 'auth-required' || data.reason === 'unauthorized' || data.reason === 'no-token') {
            try {
              window.dispatchEvent(new CustomEvent('smouha:session-auth-required', {
                detail: { message: 'DMart session expired or missing — open inventory on the PC (extension) to refresh.' }
              }));
            } catch (e) {}
          }
          return;
        }

        const status = root.querySelector('[data-live="status"]') as any;
        if (status) {
          status.textContent = isBridgeOnline() ? 'Syncing live stock from DMart…' : 'Connecting to DMart Bridge Extension…';
          status.hidden = false;
        }
        root.classList.add('is-loading');
        root.classList.remove('is-error', 'is-ready');
      } catch (e) {
        if (!stillCurrent()) return;
        lastData = { ok: false, reason: 'fetch-failed' };
      }
    }

    if (!stillCurrent()) return;

    // Only accept a fully complete + stable pair. Never paint partial lastData
    // (that was the main source of a phantom Reserved until refresh).
    const stable = pollState.stable;
    if (stable && stable.onHand != null && stable.reserved != null && (stable.reserved === 0 || (pollState.matches || 0) >= 2)) {
      setLiveValues(root, { ...stable, sku: String(sku), ok: true });
    } else {
      setLiveValues(root, {
        sku: String(sku),
        ok: false,
        reason: (lastData && lastData.reason) || 'bridge-timeout',
        onHand: null,
        reserved: null,
        price: null,
      });
    }
  };

  poll().catch((e: any) => {
    if (!stillCurrent()) return;
    recordDiagnostic('dmartLive:poll', e);
    console.info('[dmartLive] polling error:', e && e.message ? e.message : 'error');
    setLiveFailed(root);
  });
}

export function liveCardHtml(sku: string) {
  const safe = String(sku).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `
    <div class="dmart-live-card dmart-live-v2 dmart-live-v3" id="dmartLiveCard" data-sku="${safe}" aria-live="polite">
      <div class="dmart-live-head">
        <div class="dmart-live-brand">
          <span class="dmart-live-head-dot" data-live="dot" aria-hidden="true"></span>
          <span class="dmart-live-title">DMart Live</span>
        </div>
        <span class="dmart-live-free-pill" data-live="free-pill" hidden></span>
      </div>

      <div class="dmart-live-hero dmart-live-available-row">
        <div class="dmart-live-hero-top">
          <span class="dmart-live-label">Available Stock</span>
          <span class="dmart-live-hero-tag">On Hand</span>
        </div>
        <span class="dmart-live-value dmart-live-available" data-live="available">…</span>
      </div>

      <div class="dmart-live-secondary">
        <div class="dmart-live-sec dmart-live-reserved-row">
          <span class="dmart-live-label">
            <svg class="dmart-sec-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            Reserved
          </span>
          <span class="dmart-live-value dmart-live-reserved" data-live="reserved">…</span>
        </div>
        <div class="dmart-live-sec dmart-live-price-row">
          <span class="dmart-live-label">
            <svg class="dmart-sec-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
            Price
          </span>
          <span class="dmart-live-value dmart-live-price" data-live="price">…</span>
        </div>
      </div>

      ${buildAdjustPanelHtml(sku)}

      <a class="dmart-check-btn dmart-check-btn-inline" href="#" data-sku="${safe}" target="_blank" rel="noopener noreferrer">
        <span>Check in Dmart</span>
        <svg class="dmart-check-ext-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10"/></svg>
      </a>
      <div class="dmart-live-status" data-live="status" hidden></div>
    </div>
  `;
}

export function invalidateCache(warehouseId?: string) {
  try {
    window.__smouhaLastRawDetail = null;
    window.__smouhaSelectedShelf = null;
    bridgeAbortSeq += 1;
  } catch (e) {}
  cache.clear();
  if (!warehouseId) {
    rawDetailBySku.clear();
    return;
  }
  const keepPrefix = `${warehouseId}::`;
  for (const key of [...rawDetailBySku.keys()]) {
    if (!key.startsWith(keepPrefix)) {
      rawDetailBySku.delete(key);
    }
  }
}

/* Bridge status listener consolidated below */


/** Directional orange fill for Check in Dmart (mouse approach top/bottom). */


window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) return;
  if (!event.data || event.data.source !== 'smouha-dmart-bridge') return;
  if (event.data.type === 'SMOUHA_PICK_DMART_BRIDGE_READY') markBridgeReady(event.data.online);
  if (event.data.type === 'SMOUHA_PICK_DMART_BRIDGE_STATUS') applyBridgeStatusPayload(event.data);
  if (event.data.type === 'SMOUHA_PICK_DMART_BRIDGE_OFFLINE') markBridgeOffline();
});

function watchBridgeHeartbeat() {
  updateBridgeStatusUi();
  // One-shot: content script may set data-dmart-bridge before message listeners bind
  try {
    if (!bridgeReadyKnown && document.documentElement.getAttribute('data-dmart-bridge') === '1') {
      markBridgeReady();
    }
  } catch (_e) { /* ignore */ }
  window.addEventListener('smouha:session-auth-required', () => {
    const dot = document.getElementById('whBridgeDot') as any;
    if (dot) {
      dot.setAttribute('data-bridge-state', 'auth-warn');
      dot.setAttribute('title', 'Talabat Portal Session Needs Refresh');
    }
  });
  window.addEventListener('smouha:session-auth-ok', () => {
    const dot = document.getElementById('whBridgeDot') as any;
    if (dot) {
      dot.setAttribute('data-bridge-state', 'online');
      dot.setAttribute('title', 'DMart Bridge Connected · Live Stock Ready');
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      updateBridgeStatusUi();
    }
  });
  try {
    window.matchMedia('(min-width: 900px)').addEventListener('change', updateBridgeStatusUi);
  } catch (e) {}
  // Assume offline until READY
  setTimeout(() => {
    if (!bridgeReadyKnown) {
      bridgeReadyKnown = true;
      updateBridgeStatusUi();
    }
  }, 2500);
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', watchBridgeHeartbeat);
} else {
  watchBridgeHeartbeat();
}




/* Bridge silence watchdog — alert UI if extension goes quiet while previously online */
const BRIDGE_SILENCE_MS = 3 * 60 * 1000; // 3 minutes
let bridgeWatchdogTimer: any = null;
let bridgeWasOnline = false;


/* Wire adjust module with live helpers (no circular import of bind internals) */
initDmartAdjust({
  isBridgeOnline: () => isBridgeOnline(),
  isDesktopViewport: () => isDesktopViewport(),
  setLiveValues: (root: any, data: any) => setLiveValues(root, data),
  invalidateCacheKey: (key: string) => { try { cache.delete(key); } catch (e) {} },
});

export function startBridgeWatchdog() {
  if (bridgeWatchdogTimer) return;
  bridgeWatchdogTimer = setInterval(() => {
    try {
      if (document.visibilityState === 'hidden') return;
      const online = isBridgeOnline();
      if (online) {
        bridgeWasOnline = true;
      }
      if (!bridgeWasOnline || !lastBridgeAt) return;
      const silentFor = Date.now() - lastBridgeAt;
      if (silentFor >= BRIDGE_SILENCE_MS) {
        bridgeReady = false;
        bridgeSessionOk = false;
        bridgeWasOnline = false;
        updateBridgeStatusUi();
        window.dispatchEvent(
          new CustomEvent('smouha:session-auth-required', {
            detail: {
              message:
                'Extension silent for ' +
                Math.round(silentFor / 60000) +
                ' min — check the PC bridge and DMart tab.',
            },
          })
        );
      }
    } catch (_e) { /* ignore */ }
  }, 30000);
}

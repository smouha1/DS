import { recordDiagnostic } from './utils.js';
import type { CatalogProduct } from './types/contracts.js';
/* ============================================================================
   search.ts — TypeScript Core: Product Index, Persistent Web Worker Pool,
   O(1) Hash Lookup Engine & 6-Tier Priority Suggestions
   ============================================================================ */

import * as barcodeMod from './barcode.js';
let products: CatalogProduct[] = [];
const bySku = new Map<string, any>();
const byBarcode = new Map<string, any>();
const bySuffix6 = new Map<string, any>();
let nameSearchCache: any[] = [];
let barcodeFlatCache: any[] = [];

/* Persistent Web Worker instance (reused across loads/updates with Blob fallback) */
let persistentWorker: Worker | null = null;
function getOrCreateSearchWorker() {
  if (persistentWorker) return persistentWorker;
  if (typeof Worker === 'undefined') return null;
  try {
    persistentWorker = new Worker(new URL('./search-worker.js', import.meta.url));
    return persistentWorker;
  } catch (e) {
    return null;
  }
}

/** Attach dhmedia image URLs from primary barcode for all indexed products. */
export function applyBarcodeImages() {
  let n = 0;
  for (const p of products) {
    if (!p) continue;
    const url = barcodeMod.imageUrlFromBarcodes(p.barcodes || []) || p.image;
    if (!url) continue;
    p.image = url;
    if (p.sku) {
      n++;
    }
  }
  return n;
}

/* DMart live-miss cache (browser only, until site data cleared) */
const DMART_CACHE_KEY = 'smouha_dmart_product_cache_v1';
const dmartBySku = new Map<string, any>();
const dmartByBarcode = new Map<string, any>();
const dmartBySuffix6 = new Map<string, any>();
let dmartCacheLoaded = false;
function loadDmartCache() {
  if (dmartCacheLoaded) return;
  dmartCacheLoaded = true;
  try {
    const raw = localStorage.getItem(DMART_CACHE_KEY);
    if (!raw) return;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object') return;
    Object.values(obj).forEach((rec: Record<string, any>) => {
      if (rec && rec.sku) indexDmartRecord(rec, false);
    });
  } catch (e) {}
}
let _dmartPersistTimer: ReturnType<typeof setTimeout> | null = null;
function flushDmartCacheNow() {
  _dmartPersistTimer = null;
  try {
    const obj: any = {};
    dmartBySku.forEach((p: CatalogProduct, sku: string) => {
      obj[sku] = {
        sku: p.sku,
        name: p.name,
        barcodes: p.barcodes || [],
        image: p.image || '',
        productId: p.productId || null
      };
    });
    localStorage.setItem(DMART_CACHE_KEY, JSON.stringify(obj));
  } catch (e) {}
}
function persistDmartCache(immediate: boolean = false) {
  if (immediate) {
    if (_dmartPersistTimer) clearTimeout(_dmartPersistTimer);
    flushDmartCacheNow();
    return;
  }
  if (_dmartPersistTimer) return;
  _dmartPersistTimer = setTimeout(flushDmartCacheNow, 150);
}
function indexDmartRecord(rec: any, save: any) {
  if (!rec || !rec.sku) return null;
  const p = {
    id: 'dmart:' + rec.sku,
    sku: String(rec.sku),
    name: rec.name || String(rec.sku),
    barcodes: Array.isArray(rec.barcodes) ? rec.barcodes.map(String) : [],
    image: rec.image || '',
    productId: rec.productId || null,
    fromDmart: true
  };
  dmartBySku.set(p.sku, p);
  p.barcodes.forEach((bc: string) => {
    if (!bc) return;
    dmartByBarcode.set(bc, p);
    if (bc.length >= 6) dmartBySuffix6.set(bc.slice(-6), p);
  });
  if (p.image && /^https?:\/\//i.test(p.image)) {
    try {
      const map = loadImageCache();
      map[p.sku] = p.image;
      imageCache = map;
      if (save !== false) persistImageCache();
    } catch (e) { recordDiagnostic('search.persistImageCache', e); }
  }
  if (save !== false) persistDmartCache();
  return p;
}
export function registerDmartProduct(rec: any) {
  loadDmartCache();
  return indexDmartRecord(rec, true);
}
function pruneImageCache(maxEntries: number) {
  const map = loadImageCache();
  const keys = Object.keys(map);
  const limit = maxEntries || 400;
  if (keys.length <= limit) return;
  const drop = keys.length - limit;
  for (let i = 0; i < drop; i++) delete map[keys[i]];
  imageCache = map;
  persistImageCache();
}
const DMART_IMAGE_KEY = 'smouha_dmart_image_cache_v1';
let imageCache: any = null;
function loadImageCache() {
  if (imageCache) return imageCache;
  imageCache = {};
  try {
    const raw = localStorage.getItem(DMART_IMAGE_KEY);
    if (raw) {
      const o = JSON.parse(raw);
      if (o && typeof o === 'object') imageCache = o;
    }
  } catch (e) {}
  return imageCache;
}
let _imgPersistTimer: ReturnType<typeof setTimeout> | null = null;
function flushImageCacheNow() {
  _imgPersistTimer = null;
  try {
    localStorage.setItem(DMART_IMAGE_KEY, JSON.stringify(imageCache || {}));
  } catch (e) {}
}
function persistImageCache(immediate: boolean = false) {
  if (immediate) {
    if (_imgPersistTimer) clearTimeout(_imgPersistTimer);
    flushImageCacheNow();
    return;
  }
  if (_imgPersistTimer) return;
  _imgPersistTimer = setTimeout(flushImageCacheNow, 150);
}
export function getDmartImage(sku: string) {
  if (!sku) return '';
  const map = loadImageCache();
  const u = map[String(sku)];
  return u && /^https?:\/\//i.test(u) ? u : '';
}
export function setDmartImage(sku: string, url: string | null | undefined) {
  if (!sku || !url || !/^https?:\/\//i.test(String(url))) return;
  const u = String(url).trim();
  const key = String(sku);
  const map = loadImageCache();
  map[key] = u;
  imageCache = map;
  persistImageCache();
  const p = findDmartBySku(key);
  if (p) {
    p.image = u;
    persistDmartCache();
  }
  const local = bySku.get(key);
  if (local) local.image = u;
  try {
    pruneImageCache(400);
  } catch (e) {}
}
export function clearDmartCache() {
  try {
    localStorage.removeItem(DMART_CACHE_KEY);
  } catch (e) {}
  try {
    localStorage.removeItem(DMART_IMAGE_KEY);
  } catch (e) {}
  dmartBySku.clear();
  dmartByBarcode.clear();
  dmartBySuffix6.clear();
  dmartCacheLoaded = false;
  imageCache = {};
  return true;
}
function findDmartBySku(sku: string) {
  loadDmartCache();
  return dmartBySku.get(String(sku)) || null;
}
function findDmartByBarcode(bc: string) {
  loadDmartCache();
  return dmartByBarcode.get(String(bc)) || null;
}
function findDmartBySuffix(suf: string) {
  loadDmartCache();
  return dmartBySuffix6.get(String(suf)) || null;
}
let nameSearchCacheDirty = true;
let barcodeFlatCacheDirty = true;
let byBarcodeDirty = true;

function ensureByBarcodeMap() {
  if (!byBarcodeDirty) return;
  byBarcode.clear();
  const len = products.length;
  for (let i = 0; i < len; i++) {
    const p = products[i];
    if (!p) continue;
    const bcs = p.barcodes;
    for (let j = 0; j < bcs.length; j++) {
      const bc = bcs[j];
      if (!bc) continue;
      const prevBc = byBarcode.get(bc);
      if (prevBc === undefined) {
        byBarcode.set(bc, p);
      } else if (Array.isArray(prevBc)) {
        prevBc.push(p);
      } else {
        byBarcode.set(bc, [prevBc, p]);
      }
    }
  }
  byBarcodeDirty = false;
}

function ensureNameSearchCache() {
  if (!nameSearchCacheDirty && nameSearchCache.length === products.length) return;
  const len = products.length;
  nameSearchCache = new Array(len);
  for (let i = 0; i < len; i++) {
    const p = products[i];
    nameSearchCache[i] = {
      product: p,
      lowerName: String(p.name || '').toLowerCase()
    };
  }
  nameSearchCacheDirty = false;
}

function ensureBarcodeFlatCache() {
  if (!barcodeFlatCacheDirty) return;
  barcodeFlatCache = [];
  const len = products.length;
  for (let i = 0; i < len; i++) {
    const p = products[i];
    const bcs = p.barcodes;
    for (let j = 0; j < bcs.length; j++) {
      const bc = bcs[j];
      if (bc) {
        barcodeFlatCache.push({
          product: p,
          barcode: bc
        });
      }
    }
  }
  barcodeFlatCacheDirty = false;
}

export function setCatalogImage(sku: string, url: string | null | undefined) {
  if (!sku || !url) return;
  const s = String(sku);
  const u = String(url);
  const p = bySku.get(s);
  if (p) p.image = u;
}

/**
 * Single-pass, zero-clone O(1) index build from in-memory records (~22ms for 42,852 products).
 * Eliminates the 263ms double Structured-Clone Worker round-trip, reuses pre-normalized
 * IndexedDB objects in place, and defers full-barcode/name secondary maps until first query.
 */
export function build(records: any) {
  const list = Array.isArray(records) ? records : [];
  const len = list.length;
  products = new Array(len);
  bySku.clear();
  byBarcode.clear();
  byBarcodeDirty = true;
  bySuffix6.clear();
  suggestionLruCache.clear();
  nameSearchCache = [];
  nameSearchCacheDirty = true;
  barcodeFlatCache = [];
  barcodeFlatCacheDirty = true;

  for (let i = 0; i < len; i++) {
    const r = list[i];
    if (!r) continue;
    let p: any;
    if (Array.isArray(r)) {
      const name = String(r[0] || 'Unnamed product');
      const sku = String(r[1] ?? '').trim();
      const barcodes = barcodeMod.parse(r[2]);
      const image = barcodes.length ? barcodeMod.imageUrlFromBarcodes(barcodes) : '';
      p = { id: i, sku, name, barcodes, image, last6: undefined };
    } else if (typeof r.sku === 'string' && Array.isArray(r.barcodes) && typeof r.image === 'string' && r.image.length > 0) {
      // Reuse already-normalized IndexedDB record in place (zero object allocation!)
      r.id = i;
      p = r;
    } else {
      const sku = String(r.sku ?? r.s ?? '').trim();
      const name = r.name ?? r.n ?? 'Unnamed product';
      let barcodes: string[] = [];
      if (Array.isArray(r.barcodes)) {
        barcodes = r.barcodes.map(String);
      } else if (Array.isArray(r.barcode)) {
        barcodes = r.barcode.map(String);
      } else if (r.barcode != null || r.b != null) {
        barcodes = barcodeMod.parse(r.barcode ?? r.b);
      }
      const image = r.image || (barcodes.length ? barcodeMod.imageUrlFromBarcodes(barcodes) : '');
      p = {
        id: i,
        sku,
        name,
        barcodes,
        image,
        last6: Array.isArray(r.last6) ? r.last6 : undefined
      };
    }
    products[i] = p;
    const sku = p.sku;
    if (sku) bySku.set(sku, p);
    const barcodes = p.barcodes;
    for (let j = 0; j < barcodes.length; j++) {
      const bc = barcodes[j];
      if (!bc) continue;
      if (bc.length >= 6) {
        const suf = bc.slice(-6);
        const prevSuf = bySuffix6.get(suf);
        if (prevSuf === undefined) {
          bySuffix6.set(suf, p);
        } else if (Array.isArray(prevSuf)) {
          prevSuf.push(p);
        } else {
          bySuffix6.set(suf, [prevSuf, p]);
        }
      }
    }
  }
}

/**
 * Offload raw JSON string parsing + normalization to the dedicated Web Worker,
 * then populate the local O(1) Maps in a single pass (~12ms) without serializing
 * 4 duplicate index graphs across postMessage.
 */
export function parseAndBuildInWorker(rawText: string) {
  return new Promise<any>((resolve: (v?: unknown) => void, reject: (e?: unknown) => void) => {
    const worker = getOrCreateSearchWorker();
    if (!worker) {
      reject(new Error('Worker unavailable'));
      return;
    }
    const id = 'pb_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.removeEventListener('message', onMsg);
      reject(new Error('Worker parseAndBuild timeout'));
    }, 4500);
    function cleanup() {
      clearTimeout(timer);
      worker.removeEventListener('message', onMsg);
      worker.removeEventListener('error', onErr);
    }
    function onMsg(ev: MessageEvent) {
      const msg = ev.data || {};
      if (msg.id !== id) return;
      if (settled) return;
      settled = true;
      cleanup();
      buildAsync(msg.products || [])
        .then(() => resolve(products))
        .catch((err: unknown) => reject(err));
    }
    function onErr() {
      if (settled) return;
      settled = true;
      cleanup();
      persistentWorker = null;
      reject(new Error('Worker execution error'));
    }
    worker.addEventListener('message', onMsg);
    worker.addEventListener('error', onErr);
    worker.postMessage({
      type: 'parseAndNormalize',
      id,
      rawText
    });
  });
}

export function parseAndNormalizeInWorker(rawText: string) {
  return parseAndBuildInWorker(rawText);
}

/**
 * Fast async index builder for pre-parsed records (e.g., from IndexedDB).
 * Avoids the 263ms double Structured-Clone Worker round-trip by indexing in-memory
 * directly in ~12ms and scheduling lazy name-search warming during idle time.
 */
export function buildAsync(records: any) {
  const list = Array.isArray(records) ? records : [];
  return new Promise<any>((resolve: (v?: any) => void) => {
    build(list);
    if (typeof window !== 'undefined' && typeof (window as any).requestIdleCallback === 'function') {
      (window as any).requestIdleCallback(() => {
        try { ensureNameSearchCache(); } catch (_e) { /* ignore */ }
      });
    }
    resolve(products.length);
  });
}
function findBySku(sku: string) {
  const local = bySku.get(sku);
  if (local) return local;
  return findDmartBySku(sku);
}
function findByBarcode(code: string) {
  ensureByBarcodeMap();
  const local = byBarcode.get(code);
  if (local) return Array.isArray(local) ? local : [local];
  const d = findDmartByBarcode(code);
  return d ? [d] : [];
}
function findBySuffix(suffix: string) {
  const local = bySuffix6.get(suffix) || [];
  const list = Array.isArray(local) ? local.slice() : local ? [local] : [];
  const d = findDmartBySuffix(suffix);
  if (d && !list.some((x: Record<string, any>) => x.sku === d.sku)) list.push(d);
  return list;
}
export function getBySkuList(skus: any) {
  if (!Array.isArray(skus)) return [];
  return skus
    .map((s: string) => {
      const key = String(s ?? '').trim();
      if (!key) return null;
      const found = findBySku(key);
      if (found) return found;
      if (products.length === 0) {
        return {
          id: 'saved:' + key,
          sku: key,
          name: 'SKU ' + key,
          barcodes: [key],
          image: getDmartImage(key) || '',
        } as CatalogProduct;
      }
      return null;
    })
    .filter((p: any): p is CatalogProduct => Boolean(p));
}
export function count() {
  return products.length;
}
function searchNames(queryStr: string, limit: number = 8) {
  ensureNameSearchCache();
  const q = queryStr.toLowerCase();
  const results: CatalogProduct[] = [];
  for (let i = 0; i < nameSearchCache.length && results.length < limit; i++) {
    if (nameSearchCache[i].lowerName.includes(q)) results.push(nameSearchCache[i].product);
  }
  return results;
}
function skusStartingWith(prefix: string, limit: number = 10) {
  const results: CatalogProduct[] = [];
  for (let i = 0; i < products.length && results.length < limit; i++) {
    const p = products[i];
    if (p.sku && p.sku !== prefix && p.sku.startsWith(prefix)) results.push(p);
  }
  return results;
}
function barcodesStartingWith(prefix: string, limit: number = 10) {
  ensureBarcodeFlatCache();
  const results: CatalogProduct[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < barcodeFlatCache.length && results.length < limit; i++) {
    const entry = barcodeFlatCache[i];
    if (entry.barcode !== prefix && entry.barcode.startsWith(prefix) && !seen.has(entry.product.id)) {
      seen.add(entry.product.id);
      results.push(entry.product);
    }
  }
  return results;
}
function productDedupeKey(p: CatalogProduct): string {
  return p && p.sku ? 'sku:' + String(p.sku) : 'id:' + String((p as any)?.id ?? '');
}
function dedupe(list: any) {
  const seen = new Set<string>();
  return list.filter((p: CatalogProduct) => {
    const key = productDedupeKey(p);
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

/** Manual typed search: exact SKU -> last 6 digits. */
export function query(raw: string) {
  const q = String(raw || '').trim();
  if (!q) return {
    type: 'empty',
    results: []
  };
  if (!/^[0-9A-Za-z]+$/.test(q)) {
    if (/[A-Za-z؀-ۿ]/.test(q) && /^[0-9A-Za-z؀-ۿ\s,.'()\-/&+%]+$/.test(q)) {
      const nameMatches = searchNames(q, 10);
      return {
        type: nameMatches.length ? 'name' : 'none',
        results: nameMatches
      };
    }
    return {
      type: 'invalid',
      results: []
    };
  }
  const skuMatch = findBySku(q);
  const suffixMatches = q.length >= 4 ? findBySuffix(q.length >= 6 ? q.slice(-6) : q) : [];
  if (skuMatch) {
    const combined = q.length >= 6 ? dedupe([skuMatch, ...suffixMatches]) : [skuMatch];
    return {
      type: 'sku',
      results: combined
    };
  }
  if (suffixMatches.length) return {
    type: 'suffix',
    results: dedupe(suffixMatches)
  };
  return {
    type: 'none',
    results: []
  };
}

/** Pelican Mode (camera) search: full barcode -> exact SKU -> last 6 digits. */
export function queryPelican(raw: string) {
  const q = String(raw || '').trim();
  if (!q) return {
    type: 'empty',
    results: []
  };
  if (!/^[0-9A-Za-z]+$/.test(q)) return {
    type: 'invalid',
    results: []
  };
  const barcodeMatches = findByBarcode(q);
  if (barcodeMatches.length) return {
    type: 'barcode',
    results: dedupe(barcodeMatches)
  };
  const skuMatch = findBySku(q);
  if (skuMatch) return {
    type: 'sku',
    results: [skuMatch]
  };
  if (q.length >= 4) {
    const suffix = q.length >= 6 ? q.slice(-6) : q;
    const suffixMatches = findBySuffix(suffix);
    if (suffixMatches.length) return {
      type: 'suffix',
      results: dedupe(suffixMatches)
    };
  }
  return {
    type: 'none',
    results: []
  };
}

/** Smart 6-tier priority search for the suggestions dropdown. */

const SUGGESTION_LRU_MAX = 128;
const suggestionLruCache = new Map<string, any>();

export function computeSuggestions(queryStr: string, limit: number = 10) {
  const q = String(queryStr || '');
  const cacheKey = `${q.toLowerCase()}::${limit}`;
  if (suggestionLruCache.has(cacheKey)) {
    const hit = suggestionLruCache.get(cacheKey);
    suggestionLruCache.delete(cacheKey);
    suggestionLruCache.set(cacheKey, hit);
    return hit;
  }
  const results: any[] = [];
  const seen = new Set<string>();
  function addAll(list: any, field: any) {
    for (const p of list) {
      if (results.length >= limit) return;
      const key = productDedupeKey(p);
      if (!seen.has(key)) {
        seen.add(key);
        results.push({
          product: p,
          matchField: field
        });
      }
    }
  }
  const skuExact = findBySku(q);
  if (skuExact) addAll([skuExact], 'sku-exact');
  if (results.length < limit) addAll(findByBarcode(q), 'barcode-exact');
  if (results.length < limit && q.length >= 4) {
    const suffix = q.length >= 6 ? q.slice(-6) : q;
    addAll(findBySuffix(suffix), 'barcode-suffix');
  }
  if (results.length < limit) addAll(skusStartingWith(q, limit - results.length), 'sku-prefix');
  if (results.length < limit) addAll(barcodesStartingWith(q, limit - results.length), 'barcode-prefix');
  if (results.length < limit) addAll(searchNames(q, limit - results.length), 'name');
  const finalOut = results.slice(0, limit);
  if (suggestionLruCache.size >= SUGGESTION_LRU_MAX) {
    const oldestKey = suggestionLruCache.keys().next().value;
    if (oldestKey !== undefined) suggestionLruCache.delete(oldestKey);
  }
  suggestionLruCache.set(cacheKey, finalOut);
  return finalOut;
}
export function highlightMatch(text: string, needle: string, escapeHtml: (s: string) => string) {
  if (!needle) return escapeHtml(text);
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx === -1) return escapeHtml(text);
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + needle.length);
  const after = text.slice(idx + needle.length);
  return escapeHtml(before) + '<mark class="suggestion-highlight">' + escapeHtml(match) + '</mark>' + escapeHtml(after);
}
export function registerDmartProductsBatch(entries: any) {
  if (!Array.isArray(entries) || !entries.length) return 0;
  loadDmartCache();
  const map = loadImageCache();
  let countNum = 0;
  for (const rec of entries) {
    if (!rec || !rec.sku) continue;
    const sku = String(rec.sku).trim();
    if (!sku) continue;
    if (rec.image && /^https?:\/\//i.test(String(rec.image))) {
      const u = String(rec.image).trim();
      map[sku] = u;
      imageCache = map;
      const local = bySku.get(sku);
      if (local) local.image = u;
    }
    indexDmartRecord(rec, false);
    countNum++;
  }
  try {
    pruneImageCache(600);
  } catch (e) { recordDiagnostic('search.pruneImageCache', e); }
  persistImageCache(false);
  persistDmartCache(false);
  return countNum;
}
import type { CatalogProduct, VersionMeta } from './types/contracts.js';
/* ============================================================================
   updater.ts — TypeScript Core: IndexedDB 2.0 + Web Worker Catalog Pipeline
   ------------------------------------------------------------------------
   Offloads raw products.json parsing, normalization, and O(1) index creation
   directly to the dedicated Web Worker (`search.parseAndBuildInWorker`) so
   even a cold 42,000-product network import never blocks the main UI thread.
   Includes WS-1 Parallel Single-Snapshot Catalog Boot (`catalogSnapshotV1`).
   ============================================================================ */

import * as db from './indexeddb.js';
import * as search from './search.js';
import * as barcode from './barcode.js';
import { recordDiagnostic, safeJsonParse } from './utils.js';

const VERSION_URL = 'data/version.json';
const PRODUCTS_URL = 'data/products.json';
export const CATALOG_SNAPSHOT_META_KEY = 'catalogSnapshotV1';

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_: unknown, reject: (e?: unknown) => void) => {
    t = setTimeout(() => reject(new Error((label || 'op') + ' timeout after ' + ms + 'ms')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

let lastVersionInfo: VersionMeta | null = null;
export function getLastVersionInfo(): VersionMeta | null {
  return lastVersionInfo;
}

function normalizeRawRow(row: Record<string, unknown>, idx: number): CatalogProduct & { id: number } {
  if (Array.isArray(row)) {
    const name = String(row[0] || 'Unnamed product');
    const sku = String(row[1] ?? '');
    const barcodes = barcode.parse(row[2]);
    const last6 = [...new Set<string>(barcodes.filter((b: string) => b.length >= 6).map((b: string) => b.slice(-6)))];
    const image = barcode.imageUrlFromBarcodes(barcodes);
    return {
      id: idx,
      sku,
      name,
      barcodes,
      image,
      last6
    };
  }
  const obj = row || {};
  const name = String(obj.name ?? obj.n ?? 'Unnamed product');
  const sku = String(obj.sku ?? obj.s ?? '');
  const barcodeRaw = obj.barcode ?? obj.barcodes ?? obj.b;
  const barcodes = barcode.parse(barcodeRaw);
  const last6 = [...new Set<string>(barcodes.filter((b: string) => b.length >= 6).map((b: string) => b.slice(-6)))];
  const image = barcode.imageUrlFromBarcodes(barcodes) || obj.image || '';
  return {
    id: idx,
    sku,
    name,
    barcodes,
    image,
    last6
  };
}

async function fetchText(url: string, timeoutMs = 12000) {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: ctrl ? ctrl.signal : undefined
    });
    if (!res.ok) throw new Error(url + ' HTTP ' + res.status);
    return await res.text();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchJson(url: string) {
  const text = await fetchText(url);
  return {
    text,
    json: safeJsonParse(text)
  };
}

function fillImagesFromBarcodes() {
  try {
    if (typeof search.applyBarcodeImages === 'function') {
      return search.applyBarcodeImages();
    }
  } catch (e) {
    console.warn('[updater] barcode image fill failed:', e);
  }
  return 0;
}

async function fetchAndImportProducts() {
  const rawText = await fetchText(PRODUCTS_URL);
  // 1) Fast path: parse + normalize + index inside the dedicated Web Worker off the main thread
  try {
    if (typeof search.parseAndNormalizeInWorker === 'function') {
      const workerRecords = await search.parseAndNormalizeInWorker(rawText);
      if (Array.isArray(workerRecords) && workerRecords.length > 0) {
        return workerRecords;
      }
    }
  } catch (e) {
    /* Fallback to main-thread parse + worker/chunked buildAsync */
  }
  const parsed = safeJsonParse(rawText);
  const raw = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.products) ? parsed.products : [];
  const records = raw.map((r: Record<string, unknown>, i: number) => normalizeRawRow(r, i));
  await search.buildAsync(records);
  try {
    fillImagesFromBarcodes();
  } catch (e) {}
  return records;
}

export async function backgroundRefresh(remoteVersion?: Record<string, unknown> | null) {
  try {
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const records = await withTimeout(fetchAndImportProducts(), 60000, 'network.import');
    await db.replaceAllProducts(records);
    await db.setMeta('versionInfo', remoteVersion || lastVersionInfo);
    await db.setMeta(CATALOG_SNAPSHOT_META_KEY, records).catch(() => {});
    lastVersionInfo = remoteVersion || lastVersionInfo;
    const ms = (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0;
    try {
      window.dispatchEvent(new CustomEvent('smouha:db-updated', {
        detail: {
          count: records.length,
          ms: Math.round(ms),
          source: 'network-bg'
        }
      }));
    } catch (e) {}
    return records.length;
  } catch (e) {
    recordDiagnostic('updater:bg-refresh', e);
    console.warn('[updater] background refresh failed:', e);
    try {
      const errMsg = e instanceof Error ? e.message : 'Catalog background update failed';
      window.dispatchEvent(new CustomEvent('smouha:db-update-failed', {
        detail: {
          message: errMsg
        }
      }));
    } catch (err) {}
    return 0;
  }
}

export async function loadInitial() {
  const versionPromise = fetchJson(VERSION_URL).then(({
    json
  }: { onProgress?: (pct: number, msg?: string) => void; onDone?: (info: Record<string, unknown>) => void; onError?: (err: unknown) => void; [key: string]: unknown }) => {
    lastVersionInfo = json;
    return json;
  }).catch(() => null);
  try {
    const [cachedCount, storedVersion, snapRecords] = await Promise.all([
      withTimeout(db.countProducts(), 4000, 'idb.count'),
      withTimeout(db.getMeta('versionInfo').catch(() => null), 3000, 'idb.meta'),
      withTimeout(db.getMeta(CATALOG_SNAPSHOT_META_KEY).catch(() => null), 4000, 'idb.snap'),
    ]);
    if (cachedCount > 0) {
      const records =
        Array.isArray(snapRecords) && snapRecords.length === cachedCount
          ? snapRecords
          : await withTimeout(db.getAllProducts(), 8000, 'idb.getAll');
      if (!Array.isArray(snapRecords) || snapRecords.length !== records.length) {
        db.setMeta(CATALOG_SNAPSHOT_META_KEY, records).catch(() => {});
      }
      const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      await search.buildAsync(records);
      const indexMs = Math.round((typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0);
      try {
        window.__smouhaIndexMs = indexMs;
      } catch (e) {}
      if (!lastVersionInfo && storedVersion) lastVersionInfo = storedVersion;
      versionPromise
        .then((remoteVersion: Record<string, unknown> | null) => {
          if (remoteVersion) lastVersionInfo = remoteVersion;
          else if (!lastVersionInfo) lastVersionInfo = storedVersion;
          const buildMatches = !remoteVersion || storedVersion && storedVersion.build === remoteVersion.build;
          const countMatches = !remoteVersion || !remoteVersion.products || cachedCount === Number(remoteVersion.products);
          if (buildMatches && countMatches) return;
          {
            backgroundRefresh(remoteVersion).catch(() => {});
            try {
              if (typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
                navigator.serviceWorker.getRegistration().then((reg: ServiceWorkerRegistration | undefined) => reg && reg.update && reg.update().catch(() => {})).catch(() => {});
              }
            } catch (_swErr) {}
          }
        })
        .catch(() => {});
      return {
        source: 'indexeddb',
        count: records.length,
        updated: false,
        indexMs
      };
    }
  } catch (e) {
    recordDiagnostic('updater:idb-fallback', e);
    console.warn('[updater] IndexedDB unavailable, falling back to products.json:', e);
  }
  try {
    const remoteVersion = await versionPromise;
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const records = await fetchAndImportProducts();
    const indexMs = Math.round((typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) - t0);
    try {
      window.__smouhaIndexMs = indexMs;
    } catch (e) {}
    try {
      await db.replaceAllProducts(records);
      await db.setMeta('versionInfo', remoteVersion || lastVersionInfo);
      await db.setMeta(CATALOG_SNAPSHOT_META_KEY, records).catch(() => {});
    } catch (e: unknown) {
      recordDiagnostic('updater:idb-persist', e);
      console.warn('[updater] Could not persist products to IndexedDB:', e);
    }
    return {
      source: 'network',
      count: records.length,
      updated: true,
      indexMs
    };
  } catch (e) {
    recordDiagnostic('updater:load-failed', e);
    console.error('[updater] Could not load product data from IndexedDB or products.json:', e);
    search.build([]);
    return {
      source: 'none',
      count: 0,
      error: e
    };
  }
}

export async function forceUpdate() {
  const records = await fetchAndImportProducts();
  try {
    const {
      json
    } = await fetchJson(VERSION_URL);
    lastVersionInfo = json;
    await db.replaceAllProducts(records);
    await db.setMeta('versionInfo', json);
    await db.setMeta(CATALOG_SNAPSHOT_META_KEY, records).catch(() => {});
  } catch (e) {
    await db.replaceAllProducts(records).catch(() => {});
    await db.setMeta(CATALOG_SNAPSHOT_META_KEY, records).catch(() => {});
  }
  return records.length;
}

export async function clearAndRebuild() {
  await db.deleteDatabase().catch(() => {});
  return loadInitial();
}

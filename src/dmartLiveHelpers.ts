/**
 * dmartLiveHelpers.ts — Pure URL builders, normalization & small runtime helpers.
 * Extracted from src/dmartLive.ts (Build 236 Modular Split).
 */
import { buildSearchUrl as buildSearchUrlParsed, buildDetailUrl as buildDetailUrlParsed } from './dmartLiveParse.js';

const ENTITY = 'HF_EG';
const BFF_BASE = 'https://api.talabat.com/vendor-inventory/api';

export function buildSearchUrl(sku: string, warehouseId: string) {
  return buildSearchUrlParsed(BFF_BASE, ENTITY, sku, warehouseId);
}

export function buildDetailUrl(productId: string | number | null | undefined, warehouseId: string) {
  return buildDetailUrlParsed(BFF_BASE, ENTITY, productId, warehouseId);
}

export function newRequestId() {
  return 'req_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

export function buildSkuDirectUrl(sku: string, warehouseId: string) {
  return `${BFF_BASE}/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/product/sku/${encodeURIComponent(String(sku))}`;
}

export function sleep(ms: number) {
  return new Promise<void>((resolve: () => void) => setTimeout(resolve, ms));
}

export function isDesktopViewport() {
  try {
    return window.matchMedia('(min-width: 900px)').matches;
  } catch (e) {
    return window.innerWidth >= 900;
  }
}

function coerceImageUrl(v: unknown): string {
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

export function normalizeLookupResult(raw: Record<string, unknown> | null | undefined, skuHint: string | number | null | undefined) {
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

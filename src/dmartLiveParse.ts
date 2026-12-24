/* dmartLiveParse.js — pure helpers for DMart live field extraction (no UI state) */
function findNumericField(root: unknown, keys: string[]) {
  if (!root || typeof root !== 'object') return null;
  for (const key of keys) {
    if (root[key] == null || root[key] === '') continue;
    const n = Number(root[key]);
    if (Number.isFinite(n)) return n;
  }
  // nested common bags
  for (const bag of ['inventory', 'stock', 'quantities', 'pricing', 'price_info', 'warehouse_stock']) {
    const node = root[bag];
    if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
    for (const key of keys) {
      if (node[key] == null || node[key] === '') continue;
      const n = Number(node[key]);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function findStringField(root: unknown, keys: string[]) {
  if (!root || typeof root !== 'object') return null;
  for (const key of keys) {
    if (root[key] == null || root[key] === '') continue;
    return String(root[key]);
  }
  return null;
}

function isSearchListPayload(raw: unknown) {
  if (!raw || typeof raw !== 'object') return false;
  if (Array.isArray(raw)) return true;
  for (const key of ['results', 'products', 'items', 'records', 'content']) {
    if (Array.isArray(raw[key])) return true;
    if (raw[key] && typeof raw[key] === 'object' && Array.isArray(raw[key].results)) return true;
  }
  if (Array.isArray(raw.data)) return true;
  if (raw.data && typeof raw.data === 'object' && Array.isArray(raw.data.results)) return true;
  return false;
}

function asList(data: unknown) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (typeof data !== 'object') return [];
  for (const key of ['results', 'data', 'products', 'items', 'records']) {
    if (Array.isArray(data[key])) return data[key];
    if (data[key] && Array.isArray(data[key].results)) return data[key].results;
    if (data[key] && Array.isArray(data[key].data)) return data[key].data;
  }
  return [data];
}

function pickMatchingProduct(data: unknown, sku: string) {
  if (!data || typeof data !== 'object') return null;
  // Single-product detail unwrap ({ product: {...} } or direct detail object)
  if (!Array.isArray(data) && !isSearchListPayload(data)) {
    if (data.product && typeof data.product === 'object' && !Array.isArray(data.product)) {
      return data.product;
    }
    if (data.data && typeof data.data === 'object' && !Array.isArray(data.data)) {
      return data.data;
    }
    if (
      data.id != null ||
      data.sku != null ||
      data.on_hand_quantity != null ||
      data.onHandQuantity != null ||
      Array.isArray(data.locations_with_expiry_date)
    ) {
      return data;
    }
  }
  const list = asList(data);
  const skuStr = String(sku).trim();
  if (!skuStr) return null;
  // Pass 1: exact primary SKU match
  const exactSku = list.find((row: Record<string, any>) => {
    if (!row || typeof row !== 'object') return false;
    const primary = [
      row.sku, row.SKU, row.product_sku, row.productSku, row.sku_code, row.skuCode,
    ].filter((x: unknown) => x != null).map((x: unknown) => String(x).trim());
    return primary.includes(skuStr);
  });
  if (exactSku) return exactSku;
  // Pass 2: secondary / barcode candidates
  const match = list.find((row: Record<string, any>) => {
    if (!row || typeof row !== 'object') return false;
    const candidates = [
      row.external_id, row.externalId, row.barcode, row.product_barcode,
      row.merchant_sku, row.merchantSku, row.item_sku, row.itemSku,
    ].filter((x: unknown) => x != null).map((x: unknown) => String(x).trim());
    return candidates.includes(skuStr);
  });
  return match || null;
}

const PRICE_KEYS = [
  'selling_price', 'sellingPrice',
  'unit_selling_price', 'unitSellingPrice',
  'final_price', 'finalPrice',
  'retail_price', 'retailPrice',
  'platform_price', 'platformPrice',
  'vat_price', 'vatPrice',
  'price',
  'unit_price', 'unitPrice',
];

/**
 * Search-list extractor: NEVER trusts `reserved_quantity` from `/products?query=...`
 * because the BFF search index holds stale/cached reservation counts.
 */
export function extractSearchLiveFields(raw: unknown, sku: string) {
  const node = pickMatchingProduct(raw, sku);
  if (!node) {
    return { onHand: null, reserved: null, price: null, productId: null, matched: false };
  }
  const onHand = findNumericField(node, [
    'on_hand_quantity', 'onHandQuantity', 'on_hand', 'onHand',
  ]);
  const price = findNumericField(node, PRICE_KEYS);
  const productId = findStringField(node, [
    'id', 'product_id', 'productId', 'uuid', 'product_uuid', 'productUuid',
  ]);
  return {
    onHand: onHand === null ? null : onHand,
    reserved: null,
    price: price === null ? null : price,
    productId,
    matched: true,
  };
}

/**
 * Authoritative single-product detail extractor (`/product/{productId}`).
 * On a valid detail payload, omitted/null `reserved_quantity` means 0 active reservations.
 */
export function extractDetailLiveFields(raw: unknown, sku: string) {
  if (!raw || typeof raw !== 'object' || isSearchListPayload(raw)) {
    return { onHand: null, reserved: null, price: null, productId: null, matched: false };
  }
  const node = pickMatchingProduct(raw, sku);
  if (!node || typeof node !== 'object') {
    return { onHand: null, reserved: null, price: null, productId: null, matched: false };
  }
  let onHand = findNumericField(node, [
    'on_hand_quantity', 'onHandQuantity', 'on_hand', 'onHand',
  ]);
  if (onHand === null && Array.isArray(node.locations_with_expiry_date)) {
    onHand = 0;
    for (const r of node.locations_with_expiry_date) {
      if (r && typeof r === 'object') {
        const q = Number(r.qty ?? r.quantity ?? r.on_hand_quantity ?? 0);
        if (Number.isFinite(q) && q > 0) onHand += q;
      }
    }
  }
  const rawReserved = findNumericField(node, [
    'reserved_quantity', 'reservedQuantity', 'reserved_qty', 'reservedQty',
  ]);
  const hasDetailIdentity =
    onHand !== null ||
    node.id != null ||
    node.sku != null ||
    Array.isArray(node.locations_with_expiry_date);
  const reserved =
    rawReserved !== null && rawReserved >= 0
      ? rawReserved
      : hasDetailIdentity
        ? 0
        : null;
  const price = findNumericField(node, PRICE_KEYS);
  const productId = findStringField(node, [
    'id', 'product_id', 'productId', 'uuid', 'product_uuid', 'productUuid',
  ]);
  return {
    onHand: onHand === null ? null : onHand,
    reserved,
    price: price === null ? null : price,
    productId,
    matched: !!hasDetailIdentity,
  };
}


export function hasCompleteLiveData(data: Record<string, unknown> | null | undefined) {
  if (!data) return false;
  // Stock truth needs BOTH on-hand and reserved confirmed from detail.
  return data.onHand != null && data.reserved != null;
}

export function buildSearchUrl(base: string, entity: string, sku: string, warehouseId: string) {
  const q = encodeURIComponent(sku);
  const w = encodeURIComponent(warehouseId);
  return `${base}/${entity}/warehouse/${w}/products?per_page=20&page=1&sort=PRODUCT_NAME_ASC&query=${q}`;
}

export function buildDetailUrl(base: string, entity: string, productId: string | number | null | undefined, warehouseId: string) {
  const w = encodeURIComponent(warehouseId);
  const id = encodeURIComponent(productId);
  return `${base}/${entity}/warehouse/${w}/product/${id}`;
}

import type { ShelfLocationSummary } from './types/contracts.js';

/**
 * Pure helper: extracts aggregated shelf location summaries (`[Location · Qty]`)
 * directly from an already-fetched DMart rawDetail payload without any extra network call.
 */
export function extractShelfLocationsFromRawDetail(rawDetail: unknown): ShelfLocationSummary[] {
  if (!rawDetail || typeof rawDetail !== 'object') return [];
  const d =
    rawDetail.data && typeof rawDetail.data === 'object' && !Array.isArray(rawDetail.data)
      ? rawDetail.data
      : rawDetail.product && typeof rawDetail.product === 'object'
        ? rawDetail.product
        : rawDetail;
  const rawLocs = Array.isArray(d.locations_with_expiry_date)
    ? d.locations_with_expiry_date
    : Array.isArray(d.location_expiry_mapping)
      ? d.location_expiry_mapping
      : Array.isArray(d.locations)
        ? d.locations
        : [];
  if (!rawLocs.length) return [];

  const byLoc = new Map<string, ShelfLocationSummary>();
  for (const row of rawLocs) {
    if (!row || typeof row !== 'object') continue;
    const locName = String(row.location || row.location_name || row.locationName || row.name || '').trim();
    if (!locName || locName === 'DEFAULT' || locName.toUpperCase() === 'UNSPECIFIED-LOCATION') continue;
    const locType = String(row.location_type || row.locationType || row.type || 'NORMAL').trim().toUpperCase();
    let qtyRaw =
      row.qty !== undefined && row.qty !== null
        ? Number(row.qty)
        : row.quantity !== undefined && row.quantity !== null
          ? Number(row.quantity)
          : row.systemQty !== undefined && row.systemQty !== null
            ? Number(row.systemQty)
            : row.on_hand_quantity !== undefined && row.on_hand_quantity !== null
              ? Number(row.on_hand_quantity)
              : null;
    if ((qtyRaw === null || !Number.isFinite(qtyRaw)) && Array.isArray(row.quantities) && row.quantities.length) {
      qtyRaw = row.quantities.reduce((s: number, q: Record<string, unknown>) => s + (Number(q.quantity ?? q.qty ?? 0) || 0), 0);
    }
    const cleanQty = qtyRaw !== null && Number.isFinite(qtyRaw) ? Number(qtyRaw.toFixed(3)) : 0;
    const expRaw =
      row.expiry_date ||
      row.expiryDate ||
      row.expiry ||
      (Array.isArray(row.quantities) && row.quantities[0] && (row.quantities[0].expiry_date || row.quantities[0].expiryFormatted)) ||
      null;
    const expStr = expRaw ? String(expRaw).slice(0, 10) : null;

    const existing = byLoc.get(locName);
    if (existing) {
      existing.quantity = Number((existing.quantity + cleanQty).toFixed(3));
      if (expStr && (!existing.expiryDate || expStr < existing.expiryDate)) {
        existing.expiryDate = expStr;
      }
    } else {
      byLoc.set(locName, {
        locationName: locName,
        locationType: locType,
        quantity: cleanQty,
        expiryDate: expStr,
      });
    }
  }

  return Array.from(byLoc.values()).sort((a: ShelfLocationSummary, b: ShelfLocationSummary) =>
    a.locationName.localeCompare(b.locationName, undefined, { numeric: true, sensitivity: 'base' })
  );
}

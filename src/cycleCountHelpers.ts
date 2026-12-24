import type { CycleBatchRecord, CycleProductGroup, CycleLocationRow } from './types/contracts.js';

interface CycleDraftEntry {
  checked?: boolean;
  countVal?: string;
}
interface LiveStockEntry {
  loading?: boolean;
  locationsTotal?: number | string | null;
  available?: number | string | null;
}

export const SNAPSHOT_STORAGE_PREFIX = 'smouha_cycle_snapshot_v1_';

export function draftKey(batchId: string, sku: string, locationName: string) {
  return `${String(batchId)}::${String(sku)}::${String(locationName || 'UNSPECIFIED-LOCATION').toUpperCase()}`;
}

export function loadWarehouseSnapshot(warehouseId: string) {
  if (!warehouseId) return null;
  try {
    const raw = localStorage.getItem(SNAPSHOT_STORAGE_PREFIX + warehouseId);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

export function getBatchProgress(
  batch: CycleBatchRecord,
  getLocationDraftFn: (batchId: string, sku: string, locationName: string) => CycleDraftEntry
) {
  if (!batch || !Array.isArray(batch.products)) {
    return { checkedLocations: 0, totalLocations: 0, pct: 0, localDiscrepancies: 0 };
  }
  let checkedLocations = 0;
  let totalLocations = 0;
  let localDiscrepancies = 0;
  for (const p of batch.products) {
    for (const loc of p.locations || []) {
      totalLocations += 1;
      const d = getLocationDraftFn(batch.id, p.sku, loc.locationName);
      const hasLocalCount = d.countVal !== '' && !Number.isNaN(Number(d.countVal));
      const isChecked = !!d.checked || hasLocalCount || loc.effectivePortalCount != null;
      if (isChecked) checkedLocations += 1;
      if (hasLocalCount) {
        const diff = Number(d.countVal) - loc.systemQty;
        if (Math.abs(diff) > 0.0001) localDiscrepancies += 1;
      } else if (loc.portalDiscrepancy != null && Math.abs(loc.portalDiscrepancy) > 0.0001) {
        localDiscrepancies += 1;
      }
    }
  }
  const pct = totalLocations > 0 ? Math.round((checkedLocations / totalLocations) * 100) : 0;
  return { checkedLocations, totalLocations, pct, localDiscrepancies };
}

export function isProductFullyChecked(
  batchId: string,
  product: CycleProductGroup,
  getLocationDraftFn: (batchId: string, sku: string, locationName: string) => CycleDraftEntry
) {
  if (!product || !Array.isArray(product.locations) || !product.locations.length) return false;
  return product.locations.every((loc: CycleLocationRow) => {
    const d = getLocationDraftFn(batchId, product.sku, loc.locationName);
    return !!d.checked || (d.countVal !== '' && !Number.isNaN(Number(d.countVal))) || loc.effectivePortalCount != null;
  });
}

export function doesProductHaveDiscrepancy(
  batchId: string,
  product: CycleProductGroup,
  getLocationDraftFn: (batchId: string, sku: string, locationName: string) => CycleDraftEntry
) {
  if (!product || !Array.isArray(product.locations)) return false;
  return product.locations.some((loc: CycleLocationRow) => {
    const d = getLocationDraftFn(batchId, product.sku, loc.locationName);
    if (d.countVal !== '' && !Number.isNaN(Number(d.countVal))) {
      return Math.abs(Number(d.countVal) - loc.systemQty) > 0.0001;
    }
    return loc.portalDiscrepancy != null && Math.abs(loc.portalDiscrepancy) > 0.0001;
  });
}

export function getProductEffectiveTotalQty(p: CycleProductGroup | null | undefined, liveStockBySku: Map<string, LiveStockEntry>) {
  if (!p) return 0;
  const live = liveStockBySku.get(String(p.sku || ''));
  if (live && !live.loading) {
    if (Number.isFinite(Number(live.locationsTotal)) && Number(live.locationsTotal) > 0) {
      return Number(live.locationsTotal);
    }
    if (Number.isFinite(Number(live.available))) {
      return Number(live.available);
    }
  }
  if (Array.isArray(p.locations) && p.locations.length > 0) {
    const sumLocs = p.locations.reduce((sum: number, l: CycleLocationRow) => {
      if (l.isUnspecified || (l.locationType === 'RECEIVING' && Number(l.systemQty || 0) <= 0)) return sum;
      return sum + Math.max(0, Number(l.systemQty || 0));
    }, 0);
    if (sumLocs > 0) return Number(sumLocs.toFixed(3));
  }
  if (Number.isFinite(Number(p.totalSystemQty))) return Number(p.totalSystemQty);
  return Number(p.onHandQty || 0);
}

export function sortProductsArray(list: CycleProductGroup[], itemSort: string, liveStockBySku: Map<string, LiveStockEntry>) {
  if (itemSort === 'aisle') {
    list.sort((a: CycleProductGroup, b: CycleProductGroup) =>
      a.primaryAisleSortKey.localeCompare(b.primaryAisleSortKey, undefined, { numeric: true, sensitivity: 'base' }) ||
      (a.portalIndex - b.portalIndex)
    );
  } else if (itemSort === 'qty_asc') {
    list.sort((a: CycleProductGroup, b: CycleProductGroup) =>
      (getProductEffectiveTotalQty(a, liveStockBySku) - getProductEffectiveTotalQty(b, liveStockBySku)) ||
      a.primaryAisleSortKey.localeCompare(b.primaryAisleSortKey, undefined, { numeric: true, sensitivity: 'base' }) ||
      (a.portalIndex - b.portalIndex)
    );
  } else if (itemSort === 'qty_desc') {
    list.sort((a: CycleProductGroup, b: CycleProductGroup) =>
      (getProductEffectiveTotalQty(b, liveStockBySku) - getProductEffectiveTotalQty(a, liveStockBySku)) ||
      a.primaryAisleSortKey.localeCompare(b.primaryAisleSortKey, undefined, { numeric: true, sensitivity: 'base' }) ||
      (a.portalIndex - b.portalIndex)
    );
  } else if (itemSort === 'multi_first') {
    list.sort((a: CycleProductGroup, b: CycleProductGroup) => (b.locationCount - a.locationCount) || (a.portalIndex - b.portalIndex));
  } else {
    list.sort((a: CycleProductGroup, b: CycleProductGroup) => a.portalIndex - b.portalIndex);
  }
  return list;
}

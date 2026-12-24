import type { CycleProductGroup, CycleLocationRow } from './types/contracts.js';
/* ============================================================================
   cycleCountParse.js — Pure Data Normalization & Walk-Path Sorting for Cycle Count
   ----------------------------------------------------------------------------
   Parses DMart BFF payloads:
     - GET /v1/entity/HF_EG/warehouse/{wh}/cycle-count/kpi
     - GET /v3/entity/HF_EG/warehouse/{wh}/cycle-count/list?page=&per_page=
   Handles:
     - Single & Multi-Location items (`location_expiry_mapping[]`)
     - Multi-expiry quantities within the same shelf location
     - Portal recorded counts (`counts[]`: count, recount, im_recount)
     - Natural warehouse aisle sorting (A01-01-001 -> A03-09-004 -> Z99)
     - Realistic DS60 sample batch fallback for offline preview/training
   ============================================================================ */


import {
  formatExpiryDate,
  extractProductBarcodes,
  resolveCycleProductImage,
  hydrateW2WTaskDetail,
  normalizeW2WTaskListPayload,
  parseW2WBarcodesStrict,
  formatNullableQty,
  normalizeW2WDetailAggregate,
  mergeW2WIncrementalWave,
} from './cycleCountW2wParse.js';
import { getBuiltInHarFallbackSnapshot } from './cycleCountHarFallback.js';

/** Formats ISO timestamp to readable short date/time (`24 Oct · 14:30`). */
export function formatShortTimestamp(isoStr: string | number | Date | null | undefined) {
  if (!isoStr) return '—';
  const s = String(isoStr).trim();
  if (!s) return '—';
  try {
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return s.slice(0, 16);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const day = String(d.getDate()).padStart(2, '0');
    const mon = months[d.getMonth()] || '';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${day} ${mon} · ${hh}:${mm}`;
  } catch (e) {
    return s.slice(0, 16);
  }
}

/** Normalizes KPI payload from `/v1/entity/HF_EG/warehouse/{wh}/cycle-count/kpi`. */
export function normalizeCycleKpi(raw: any) {
  const src = (raw && raw.kpi && typeof raw.kpi === 'object') ? raw.kpi : (raw || {});
  const num = (v: unknown, def: number = 0) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : def;
  };
  return {
    completedCycles: num(src.number_cycle_count_completed),
    countedSkus: num(src.total_distinct_counted_sku),
    assortmentPct: num(src.share_of_assortment_pct),
    skuDefectPct: num(src.sku_level_defect_rate_pct),
    unitDefectPct: num(src.unit_level_defect_rate_pct),
  };
}

function normalizeProductLocations(prod: any, onHandQty: any) {
  const rawLocs = Array.isArray(prod && prod.location_expiry_mapping)
    ? prod.location_expiry_mapping
    : [];
  const rawCounts = Array.isArray(prod && prod.counts) ? prod.counts : [];

  // Map counts by location_name (case-insensitive)
  const countsByLoc = new Map<string, any>();
  for (const c of rawCounts) {
    if (!c || typeof c !== 'object') continue;
    const k = String(c.location_name || c.location || 'UNSPECIFIED-LOCATION').trim().toUpperCase();
    countsByLoc.set(k, c);
  }

  const locations: any[] = [];
  const seenLocKeys = new Set<string>();

  for (const locRow of rawLocs) {
    if (!locRow || typeof locRow !== 'object') continue;
    const locName = String(locRow.location_name || locRow.location || 'UNSPECIFIED-LOCATION').trim() || 'UNSPECIFIED-LOCATION';
    const locKey = locName.toUpperCase();
    seenLocKeys.add(locKey);

    const locType = String(locRow.location_type || locRow.type || 'NORMAL').trim().toUpperCase();
    const isUnspecified = locKey === 'UNSPECIFIED-LOCATION' || locKey === 'NONE' || locKey === 'UNKNOWN';

    const rawQtys = Array.isArray(locRow.quantities) ? locRow.quantities : [];
    const quantities: any[] = [];
    let locSystemQty = 0;

    for (const qItem of rawQtys) {
      if (!qItem || typeof qItem !== 'object') continue;
      const qVal = Number(qItem.quantity ?? qItem.qty ?? 0);
      const cleanQty = Number.isFinite(qVal) ? qVal : 0;
      locSystemQty += cleanQty;
      const expRaw = qItem.expiry_date || qItem.expiry || '';
      const expFmt = formatExpiryDate(expRaw);
      quantities.push({
        expiryRaw: expRaw ? String(expRaw) : null,
        expiryFormatted: expFmt || null,
        quantity: cleanQty,
      });
    }

    // If quantities[] was empty on a single-location item, fall back to onHandQty
    if (!rawQtys.length && rawLocs.length === 1 && Number.isFinite(onHandQty)) {
      locSystemQty = onHandQty;
    }

    const cRow = countsByLoc.get(locKey) || null;
    const portalCount = cRow && cRow.count != null && Number.isFinite(Number(cRow.count)) ? Number(cRow.count) : null;
    const portalRecount = cRow && cRow.recount != null && Number.isFinite(Number(cRow.recount)) ? Number(cRow.recount) : null;
    const portalImRecount = cRow && cRow.im_recount != null && Number.isFinite(Number(cRow.im_recount)) ? Number(cRow.im_recount) : null;

    const effectivePortalCount =
      portalImRecount != null
        ? portalImRecount
        : portalRecount != null
          ? portalRecount
          : portalCount;

    const portalDiscrepancy =
      effectivePortalCount != null ? Number((effectivePortalCount - locSystemQty).toFixed(3)) : null;

    locations.push({
      locationName: locName,
      locationType: locType,
      isUnspecified,
      systemQty: Number(locSystemQty.toFixed(3)),
      quantities,
      hasExpiry: quantities.some((q: any) => !!q.expiryFormatted),
      portalCount,
      portalRecount,
      portalImRecount,
      effectivePortalCount,
      portalDiscrepancy,
      scanTimestamp: cRow ? (cRow.scan_timestamp || null) : null,
      setQtyTimestamp: cRow ? (cRow.set_qty_timestamp || null) : null,
    });
  }

  // Include any orphan counts[] whose location wasn't in location_expiry_mapping
  for (const c of rawCounts) {
    if (!c || typeof c !== 'object') continue;
    const locName = String(c.location_name || c.location || 'UNSPECIFIED-LOCATION').trim() || 'UNSPECIFIED-LOCATION';
    const locKey = locName.toUpperCase();
    if (seenLocKeys.has(locKey)) continue;
    seenLocKeys.add(locKey);

    const portalCount = c.count != null && Number.isFinite(Number(c.count)) ? Number(c.count) : null;
    const portalRecount = c.recount != null && Number.isFinite(Number(c.recount)) ? Number(c.recount) : null;
    const portalImRecount = c.im_recount != null && Number.isFinite(Number(c.im_recount)) ? Number(c.im_recount) : null;
    const effectivePortalCount = portalImRecount ?? portalRecount ?? portalCount;
    const sysQ = !rawLocs.length && Number.isFinite(onHandQty) ? onHandQty : 0;

    locations.push({
      locationName: locName,
      locationType: 'NORMAL',
      isUnspecified: locKey === 'UNSPECIFIED-LOCATION',
      systemQty: sysQ,
      quantities: [],
      hasExpiry: false,
      portalCount,
      portalRecount,
      portalImRecount,
      effectivePortalCount,
      portalDiscrepancy: effectivePortalCount != null ? Number((effectivePortalCount - sysQ).toFixed(3)) : null,
      scanTimestamp: c.scan_timestamp || null,
      setQtyTimestamp: c.set_qty_timestamp || null,
    });
  }

  // Fallback if both location_expiry_mapping and counts were empty
  if (!locations.length) {
    locations.push({
      locationName: 'UNSPECIFIED-LOCATION',
      locationType: 'NONE',
      isUnspecified: true,
      systemQty: Number.isFinite(onHandQty) ? onHandQty : 0,
      quantities: [],
      hasExpiry: false,
      portalCount: null,
      portalRecount: null,
      portalImRecount: null,
      effectivePortalCount: null,
      portalDiscrepancy: null,
      scanTimestamp: null,
      setQtyTimestamp: null,
    });
  }

  // Sort locations within an item: physical shelf codes (A01..Z99) first in natural order, UNSPECIFIED last
  locations.sort((a: any, b: any) => {
    if (a.isUnspecified !== b.isUnspecified) return a.isUnspecified ? 1 : -1;
    return a.locationName.localeCompare(b.locationName, undefined, { numeric: true, sensitivity: 'base' });
  });

  return locations;
}

/**
 * Normalizes a full `/v3/entity/HF_EG/warehouse/{wh}/cycle-count/list` response.
 */
export function normalizeCycleListPayload(rawPayload: any) {
  const root = (rawPayload && rawPayload.raw && typeof rawPayload.raw === 'object')
    ? rawPayload.raw
    : (rawPayload || {});

  let rawItems: any[] = [];
  if (Array.isArray(root.items)) rawItems = root.items;
  else if (Array.isArray(root.results)) rawItems = root.results;
  else if (Array.isArray(root.data)) rawItems = root.data;
  else if (Array.isArray(root)) rawItems = root;

  const cycles: any[] = [];
  const flatBatches: any[] = [];

  for (const cyc of rawItems) {
    if (!cyc || typeof cyc !== 'object') continue;
    const cycleId = String(cyc.id || cyc.uuid || '');
    const cycleRef = cyc.reference != null ? String(cyc.reference) : (cycleId.slice(0, 8) || '—');
    const strategy = String(cyc.strategy || 'MANUAL').toUpperCase();
    const isDeletable = !!cyc.is_deletable;
    const createdAt = cyc.created_at || cyc.createdAt || null;
    const updatedAt = cyc.updated_at || cyc.updatedAt || null;

    const rawBatches = Array.isArray(cyc.batches) ? cyc.batches : [];
    const normalizedBatches: any[] = [];

    for (const b of rawBatches) {
      if (!b || typeof b !== 'object') continue;
      const batchId = String(b.id || b.uuid || `${cycleId}_${b.reference || 0}`);
      const batchRef = b.reference != null ? String(b.reference) : (batchId.slice(0, 8) || '—');
      const status = String(b.status || 'UNASSIGNED').toUpperCase();
      const pickedBy = b.picked_by || b.pickedBy || b.picker_name || null;
      const batchUpdatedAt = b.updated_at || b.updatedAt || updatedAt || null;
      const batchCompletedAt = b.completed_at || b.completedAt || null;

      const rawProducts = Array.isArray(b.products) ? b.products : [];
      const products: any[] = [];
      let totalLocationsCount = 0;
      let multiLocationSkusCount = 0;
      let totalExpectedUnits = 0;
      let portalCountedLocations = 0;
      let portalDiscrepancyCount = 0;

      for (let idx = 0; idx < rawProducts.length; idx++) {
        const p = rawProducts[idx];
        if (!p || typeof p !== 'object') continue;
        const sku = String(p.sku || p.SKU || p.product_sku || '').trim();
        const productId = String(p.id || p.product_id || sku || idx);
        const name = String(p.name || p.product_name || sku || 'Unnamed Product').trim();
        const onHandRaw = Number(p.on_hand_quantity ?? p.onHandQuantity ?? 0);
        const onHandQty = Number.isFinite(onHandRaw) ? Number(onHandRaw.toFixed(3)) : 0;
        const isWeighted = !!p.is_weighted;
        const weightBuffer = Number(p.weight_buffer || 0);

        const barcodes = extractProductBarcodes(p, sku);
        const imageUrl = resolveCycleProductImage(p, barcodes);
        const locations = normalizeProductLocations(p, onHandQty);
        const shelfLocSum = locations.reduce((acc: number, l: CycleLocationRow) => {
          if (l.isUnspecified || (l.locationType === 'RECEIVING' && Number(l.systemQty || 0) <= 0)) return acc;
          return acc + Math.max(0, Number(l.systemQty || 0));
        }, 0);
        const totalSystemQty = shelfLocSum > 0 ? Number(shelfLocSum.toFixed(3)) : onHandQty;

        totalLocationsCount += locations.length;
        if (locations.length > 1) multiLocationSkusCount += 1;
        totalExpectedUnits += onHandQty;

        let itemHasPortalDiscrepancy = false;
        for (const loc of locations) {
          if (loc.effectivePortalCount != null) {
            portalCountedLocations += 1;
            if (loc.portalDiscrepancy !== 0) {
              itemHasPortalDiscrepancy = true;
            }
          }
        }
        if (itemHasPortalDiscrepancy) portalDiscrepancyCount += 1;

        const firstShelfLoc = locations.find((l: CycleLocationRow) => !l.isUnspecified) || locations[0];
        const primaryAisleSortKey = firstShelfLoc && !firstShelfLoc.isUnspecified
          ? firstShelfLoc.locationName
          : 'ZZZZ-UNSPECIFIED-' + sku;

        products.push({
          portalIndex: idx + 1,
          id: productId,
          sku,
          name,
          barcodes,
          primaryBarcode: barcodes[0] || '',
          imageUrl,
          onHandQty: totalSystemQty,
          totalSystemQty,
          rawOnHandQty: onHandQty,
          isWeighted,
          weightBuffer,
          locations,
          locationCount: locations.length,
          isMultiLocation: locations.length > 1,
          itemHasPortalDiscrepancy,
          primaryAisleSortKey,
        });
      }

      const batchObj = {
        id: batchId,
        reference: batchRef,
        cycleId,
        cycleReference: cycleRef,
        strategy,
        isDeletable,
        status,
        isCompleted: status === 'COMPLETED' || status === 'CLOSED' || status === 'DONE',
        pickedBy: pickedBy ? String(pickedBy) : null,
        updatedAt: batchUpdatedAt,
        completedAt: batchCompletedAt,
        products,
        skuCount: products.length,
        totalLocationsCount,
        multiLocationSkusCount,
        totalExpectedUnits: Number(totalExpectedUnits.toFixed(2)),
        portalCountedLocations,
        portalDiscrepancyCount,
      };

      normalizedBatches.push(batchObj);
      flatBatches.push(batchObj);
    }

    cycles.push({
      id: cycleId,
      reference: cycleRef,
      strategy,
      isDeletable,
      createdAt,
      updatedAt,
      batches: normalizedBatches,
    });
  }

  return {
    cycles,
    batches: flatBatches,
    totalCycles: Number(root.total || root.total_count || cycles.length),
  };
}

/**
 * Checks if a Cycle Count product matches a user search or barcode scan query.
 * Supports:
 *   1) Exact or substring match on SKU
 *   2) Exact or substring match on any barcode in `barcodes[]`
 *   3) Last-6 digits suffix match on SKU or any barcode
 *   4) Location code match (e.g. `A03-09` or `E01-06-003`)
 *   5) Product name substring match
 */
export function productMatchesCycleQuery(product: CycleProductGroup, queryRaw: unknown) {
  if (!product || !queryRaw) return true;
  const q = String(queryRaw).trim().toLowerCase();
  if (!q) return true;

  const skuLower = String(product.sku || '').toLowerCase();
  if (skuLower === q || skuLower.includes(q)) return true;

  for (const bc of product.barcodes || []) {
    const bcl = String(bc).toLowerCase();
    if (bcl === q || bcl.includes(q)) return true;
    if (q.length >= 5 && bcl.endsWith(q)) return true;
  }

  for (const loc of product.locations || []) {
    if (String(loc.locationName || '').toLowerCase().includes(q)) return true;
  }

  if (String(product.name || '').toLowerCase().includes(q)) return true;
  return false;
}

/**
 * Exact scan resolver within a batch (for Zebra / Pelican scanner jump):
 * Prioritizes exact barcode -> exact SKU -> last-6 barcode/SKU suffix.
 */
export function findProductByScanCode(products: CycleProductGroup[], codeRaw: unknown) {
  if (!Array.isArray(products) || !codeRaw) return null;
  const code = String(codeRaw).trim();
  if (!code) return null;

  // 1) Exact barcode match
  let hit = products.find((p: CycleProductGroup) => (p.barcodes || []).some((bc: string) => String(bc) === code));
  if (hit) return hit;

  // 2) Exact SKU match
  hit = products.find((p: CycleProductGroup) => String(p.sku) === code);
  if (hit) return hit;

  // 3) Last-6 suffix match on barcode or SKU
  if (code.length >= 6) {
    const suffix6 = code.slice(-6);
    hit = products.find(
      (p: any) =>
        (p.barcodes || []).some((bc: string) => String(bc).endsWith(suffix6)) ||
        String(p.sku).endsWith(suffix6)
    );
    if (hit) return hit;
  }

  return null;
}



export {
  hydrateW2WTaskDetail,
  normalizeW2WTaskListPayload,
  parseW2WBarcodesStrict,
  formatNullableQty,
  normalizeW2WDetailAggregate,
  mergeW2WIncrementalWave,
  getBuiltInHarFallbackSnapshot,
};

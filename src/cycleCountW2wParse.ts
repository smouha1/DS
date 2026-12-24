import { safeJsonParse } from './utils.js';
import * as barcodeLib from './barcode.js';
import type { CycleLocationRow } from './types/contracts.js';

/* ============================================================================
   cycleCountW2wParse.ts — Pure Wall-to-Wall (W2W) & Shared Barcode/Expiry Parsers
   ============================================================================ */

/** Formats ISO date string (`2026-05-14T00:00:00Z`) to `2026-05-14`. */
export function formatExpiryDate(isoStr: any) {
  if (!isoStr) return '';
  const s = String(isoStr).trim();
  if (!s) return '';
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  try {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  } catch (e) {}
  return s.slice(0, 10);
}


/** Extracts clean barcode list from product node; guarantees at least 1 scannable code (SKU fallback). */
export function extractProductBarcodes(prod: any, skuStr: any) {
  const seen = new Set<string>();
  const out: any[] = [];
  const pushCode = (val: any) => {
    if (val == null) return;
    const parsed = barcodeLib.parse(String(val));
    if (parsed.length) {
      for (const c of parsed) {
        if (!seen.has(c)) {
          seen.add(c);
          out.push(c);
        }
      }
    } else {
      const s = String(val).trim();
      if (s && /^[0-9A-Za-z_-]{4,36}$/.test(s) && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
  };

  if (Array.isArray(prod.barcodes)) prod.barcodes.forEach(pushCode);
  if (Array.isArray(prod.barcode_list)) prod.barcode_list.forEach(pushCode);
  if (prod.barcode) pushCode(prod.barcode);
  if (prod.product_barcode) pushCode(prod.product_barcode);
  if (!out.length && skuStr) pushCode(skuStr);
  return out;
}

/** Resolves best product image URL from cycle payload or EGY_<barcode>.JPG fallback. */
export function resolveCycleProductImage(prod: any, barcodes: any) {
  if (!prod) return '';
  if (typeof prod.image_url === 'string' && /^https?:\/\//i.test(prod.image_url.trim())) {
    return prod.image_url.trim();
  }
  if (prod.image && typeof prod.image === 'object' && typeof prod.image.url === 'string') {
    const u = prod.image.url.trim();
    if (/^https?:\/\//i.test(u)) return u;
  }
  if (typeof prod.image === 'string' && /^https?:\/\//i.test(prod.image.trim())) {
    return prod.image.trim();
  }
  return barcodeLib.imageUrlFromBarcodes(barcodes) || '';
}

/**
 * Normalizes `location_expiry_mapping[]` and merges portal `counts[]` per location.
 */

/* --------------------------------------------------------------------------
   Wall-to-Wall (cycle-count-w2w) Normalizer — Per Batch/Location & Per SKUs
   Matches Build 175 batch & product schema 100%
   -------------------------------------------------------------------------- */


function formatLocationSampleLabel(sampleRaw: any) {
  const s = String(sampleRaw || '').trim().toLowerCase();
  if (!s) return 'Store Location';
  if (s.includes('partial')) return 'Partial Store Location';
  if (s.includes('full')) return 'Full Store Location';
  return s.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase());
}

export function hydrateW2WTaskDetail(taskBatch: any, detailPayload: any) {
  if (!taskBatch || !detailPayload) return taskBatch;
  const locItems = Array.isArray(detailPayload.locations && detailPayload.locations.items)
    ? detailPayload.locations.items
    : Array.isArray(detailPayload.locations)
      ? detailPayload.locations
      : [];
  const skuItems = Array.isArray(detailPayload.skus && detailPayload.skus.items)
    ? detailPayload.skus.items
    : Array.isArray(detailPayload.skus)
      ? detailPayload.skus
      : [];

  const skuMap = new Map<string, any>();

  const ensureSkuEntry = (rawProd: any) => {
    const sku = String(rawProd.sku ?? rawProd.SKU ?? rawProd.product_sku ?? '').trim();
    if (!sku) return null;
    if (!skuMap.has(sku)) {
      const barcodes = extractProductBarcodes(rawProd, sku);
      const imageUrl = resolveCycleProductImage(rawProd, barcodes);
      skuMap.set(sku, {
        id: String(rawProd.id || sku),
        sku,
        name: String(rawProd.name || rawProd.product_name || sku || 'Unnamed Product').trim(),
        barcodes,
        primaryBarcode: barcodes[0] || '',
        imageUrl,
        isWeighted: !!rawProd.is_weighted,
        locationsByName: new Map<string, any>(),
      });
    } else {
      const entry = skuMap.get(sku);
      if (rawProd.id && (!entry.id || entry.id === sku)) entry.id = String(rawProd.id);
      const bcs = extractProductBarcodes(rawProd, sku);
      for (const b of bcs) {
        if (!entry.barcodes.includes(b)) entry.barcodes.push(b);
      }
      if (!entry.imageUrl) entry.imageUrl = resolveCycleProductImage(rawProd, entry.barcodes);
    }
    return skuMap.get(sku);
  };

  // 1) Ingest from /locations/list (each item has location_name and skus[] or products[])
  for (const locObj of locItems) {
    if (!locObj || typeof locObj !== 'object') continue;
    const locName = String(locObj.location_name || locObj.name || 'UNSPECIFIED-LOCATION').trim();
    const rawProds = Array.isArray(locObj.skus)
      ? locObj.skus
      : Array.isArray(locObj.products)
        ? locObj.products
        : [];
    for (const p of rawProds) {
      const entry = ensureSkuEntry(p);
      if (!entry) continue;
      const sysQtyRaw = Number(p.qty ?? p.stock_on_hand ?? p.on_hand_quantity ?? 0);
      const sysQty = Number.isFinite(sysQtyRaw) ? Number(sysQtyRaw.toFixed(3)) : 0;
      const portalCount = p.counted != null && p.counted !== '' && Number.isFinite(Number(p.counted)) ? Number(p.counted) : null;
      const portalRecount = p.recounted != null && p.recounted !== '' && Number.isFinite(Number(p.recounted)) ? Number(p.recounted) : null;
      const portalImRecount = p.im_recount != null && p.im_recount !== '' && Number.isFinite(Number(p.im_recount)) ? Number(p.im_recount) : null;
      const effectivePortalCount = portalImRecount ?? portalRecount ?? portalCount;
      const portalDiscrepancy = effectivePortalCount != null ? Number((effectivePortalCount - sysQty).toFixed(3)) : null;

      entry.locationsByName.set(locName, {
        locationName: locName,
        locationType: 'NORMAL',
        isUnspecified: false,
        systemQty: sysQty,
        quantities: [],
        hasExpiry: false,
        portalCount,
        portalRecount,
        portalImRecount,
        effectivePortalCount,
        portalDiscrepancy,
        scanTimestamp: p.last_activity_at || null,
        setQtyTimestamp: null,
      });
    }
  }

  // 2) Also ingest from /sku/list (each item has location_data[] or counts[])
  for (const sItem of skuItems) {
    if (!sItem || typeof sItem !== 'object') continue;
    const entry = ensureSkuEntry(sItem);
    if (!entry) continue;
    const locData = Array.isArray(sItem.location_data)
      ? sItem.location_data
      : Array.isArray(sItem.counts)
        ? sItem.counts
        : [];
    for (const c of locData) {
      if (!c || typeof c !== 'object') continue;
      const locName = String(c.location_name || c.location || '').trim();
      if (!locName) continue;
      const sysQtyRaw = Number(c.qty ?? c.stock_on_hand ?? 0);
      const sysQty = Number.isFinite(sysQtyRaw) ? Number(sysQtyRaw.toFixed(3)) : 0;
      const portalCount = c.counted != null && c.counted !== '' && Number.isFinite(Number(c.counted)) ? Number(c.counted) : null;
      const portalRecount = (c.recount_qty ?? c.recounted) != null && Number.isFinite(Number(c.recount_qty ?? c.recounted)) ? Number(c.recount_qty ?? c.recounted) : null;
      const portalImRecount = (c.im_recount_qty ?? c.im_recount) != null && Number.isFinite(Number(c.im_recount_qty ?? c.im_recount)) ? Number(c.im_recount_qty ?? c.im_recount) : null;
      const effectivePortalCount = portalImRecount ?? portalRecount ?? portalCount;
      const portalDiscrepancy = effectivePortalCount != null ? Number((effectivePortalCount - sysQty).toFixed(3)) : null;

      const quantities: any[] = [];
      if (Array.isArray(c.expiry_dates)) {
        for (const exp of c.expiry_dates) {
          const ef = formatExpiryDate(exp && (exp.expiry_date || exp));
          if (ef) quantities.push({ expiryRaw: String(exp), expiryFormatted: ef, quantity: sysQty });
        }
      }

      if (!entry.locationsByName.has(locName)) {
        entry.locationsByName.set(locName, {
          locationName: locName,
          locationType: 'NORMAL',
          isUnspecified: false,
          systemQty: sysQty,
          quantities,
          hasExpiry: quantities.length > 0,
          portalCount,
          portalRecount,
          portalImRecount,
          effectivePortalCount,
          portalDiscrepancy,
          scanTimestamp: c.date || null,
          setQtyTimestamp: null,
        });
      } else if (quantities.length > 0) {
        const ex = entry.locationsByName.get(locName);
        ex.quantities = quantities;
        ex.hasExpiry = true;
      }
    }
  }

  // 3) Build finalized SKU products with totalSystemQty across ALL locations of that SKU
  const finalizedSkuMap = new Map<string, any>();
  const skuProducts: any[] = [];
  let idxCounter = 0;
  let totalLocationsCount = 0;
  let multiLocationSkusCount = 0;
  let totalExpectedUnits = 0;

  for (const [sku, entry] of skuMap.entries()) {
    idxCounter += 1;
    const locations = Array.from(entry.locationsByName.values()).sort((a: any, b: any) =>
      String(a.locationName).localeCompare(String(b.locationName), undefined, { numeric: true, sensitivity: 'base' })
    );
    const totalSystemQty = Number(
      locations.reduce((sum: number, l: CycleLocationRow) => sum + Math.max(0, Number(l.systemQty || 0)), 0).toFixed(3)
    );
    totalLocationsCount += locations.length;
    if (locations.length > 1) multiLocationSkusCount += 1;
    totalExpectedUnits += totalSystemQty;

    const firstShelfLoc = locations[0];
    const primaryAisleSortKey = firstShelfLoc ? firstShelfLoc.locationName : 'ZZZZ-' + sku;

    const prodObj = {
      portalIndex: idxCounter,
      id: entry.id,
      sku: entry.sku,
      name: entry.name,
      barcodes: entry.barcodes,
      primaryBarcode: entry.primaryBarcode,
      imageUrl: entry.imageUrl,
      onHandQty: totalSystemQty,
      totalSystemQty,
      rawOnHandQty: totalSystemQty,
      isWeighted: entry.isWeighted,
      weightBuffer: 0,
      locations,
      locationCount: locations.length,
      isMultiLocation: locations.length > 1,
      itemHasPortalDiscrepancy: locations.some((l: CycleLocationRow) => l.portalDiscrepancy != null && l.portalDiscrepancy !== 0),
      primaryAisleSortKey,
    };
    finalizedSkuMap.set(sku, prodObj);
    skuProducts.push(prodObj);
  }

  // 4) Build Location Groups for Per Batch/Location (بير باث لوكييشن) sorted in natural shelf pick-path order
  const locationGroups: any[] = [];
  const sortedLocItems = [...locItems].sort((a: any, b: any) =>
    String(a && (a.location_name || a.name) || '').localeCompare(
      String(b && (b.location_name || b.name) || ''),
      undefined,
      { numeric: true, sensitivity: 'base' }
    )
  );

  for (const locObj of sortedLocItems) {
    if (!locObj || typeof locObj !== 'object') continue;
    const locName = String(locObj.location_name || locObj.name || 'UNSPECIFIED-LOCATION').trim();
    const locStatus = String(locObj.status || locObj.batch_status || 'UNASSIGNED').trim().toUpperCase();
    const locPicker = String(locObj.picker_name || locObj.picker || '').trim() || 'Unassigned';
    const rawProds = Array.isArray(locObj.skus)
      ? locObj.skus
      : Array.isArray(locObj.products)
        ? locObj.products
        : [];
    const groupProducts: any[] = [];
    let groupUnits = 0;

    for (let i = 0; i < rawProds.length; i++) {
      const rp = rawProds[i];
      const sku = String(rp.sku ?? rp.SKU ?? '').trim();
      const fullProd = finalizedSkuMap.get(sku);
      if (!fullProd) continue;
      const thisLocRow = fullProd.locations.find((l: CycleLocationRow) => l.locationName === locName) || fullProd.locations[0];
      const locSysQty = thisLocRow ? Number(thisLocRow.systemQty || 0) : Number(rp.qty || 0);
      groupUnits += Math.max(0, locSysQty);

      // Put the current shelf location first so the picker verifies this shelf immediately,
      // while preserving all locations of the item and its totalSystemQty across all locations!
      const orderedLocs = [
        ...(thisLocRow ? [thisLocRow] : []),
        ...fullProd.locations.filter((l: CycleLocationRow) => l !== thisLocRow),
      ];

      groupProducts.push({
        ...fullProd,
        portalIndex: i + 1,
        activeLocationName: locName,
        locationQty: locSysQty,
        locations: orderedLocs,
      });
    }

    locationGroups.push({
      locationId: String(locObj.id || locName),
      locationName: locName,
      status: locStatus,
      isCompleted: locStatus === 'COMPLETED' || locStatus === 'CLOSED' || locStatus === 'DONE',
      pickerName: locPicker,
      productsCount: groupProducts.length,
      totalUnits: Number(groupUnits.toFixed(2)),
      products: groupProducts,
    });
  }

  taskBatch.locationGroups = locationGroups;
  taskBatch.products = skuProducts;
  taskBatch.skuCount = skuProducts.length || taskBatch.skuCount || 0;
  taskBatch.totalLocationsCount = locationGroups.length || totalLocationsCount || taskBatch.totalLocationsCount || 0;
  taskBatch.multiLocationSkusCount = multiLocationSkusCount;
  taskBatch.totalExpectedUnits = Number((totalExpectedUnits || taskBatch.totalExpectedUnits || 0).toFixed(2));
  taskBatch.detailHydrated = true;
  return taskBatch;
}

export function normalizeW2WTaskListPayload(rawListPayload: any, detailsByTaskId: any = {}) {
  const root = (rawListPayload && rawListPayload.raw && typeof rawListPayload.raw === 'object')
    ? rawListPayload.raw
    : (rawListPayload || {});
  const items = Array.isArray(root.items)
    ? root.items
    : Array.isArray(root)
      ? root
      : [];

  const tasks: any[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const taskId = String(item.id || '').trim();
    if (!taskId) continue;
    const refCode = item.reference_code != null ? String(item.reference_code) : taskId.slice(0, 8);
    const refName = String(item.reference_name || 'Wall To Wall').trim();
    const status = String(item.status || 'IN_PROGRESS').trim().toUpperCase();
    const locSample = String(item.location_sample || 'partial_store_location').trim();
    const locationsCount = Number(item.locations_count || 0);
    const skuCount = Number(item.sku_count || 0);
    const totalUnits = Number(item.total_units || 0);
    const discrepanciesCount = Number(item.discrepancies_count || 0);

    const taskBatch: any = {
      isW2W: true,
      id: 'w2w_' + taskId,
      taskId,
      reference: refName ? `${refCode} (${refName})` : refCode,
      referenceCode: refCode,
      referenceName: refName,
      cycleId: taskId,
      cycleReference: refCode,
      strategy: formatLocationSampleLabel(locSample),
      locationSampleLabel: formatLocationSampleLabel(locSample),
      isDeletable: false,
      status,
      isCompleted: status === 'COMPLETED' || status === 'CLOSED' || status === 'DONE',
      pickedBy: 'Wall-to-Wall',
      updatedAt: item.placed_at || null,
      completedAt: null,
      products: [],
      locationGroups: [],
      skuCount,
      totalLocationsCount: locationsCount,
      multiLocationSkusCount: 0,
      totalExpectedUnits: totalUnits,
      portalCountedLocations: 0,
      portalDiscrepancyCount: discrepanciesCount,
      detailHydrated: false,
    };

    const det = detailsByTaskId && detailsByTaskId[taskId];
    if (det) {
      taskBatch.w2wDetail = normalizeW2WDetailAggregate(det);
      hydrateW2WTaskDetail(taskBatch, det);
    }
    tasks.push(taskBatch);
  }

  return {
    tasks,
    totalTasks: Number(root.total_items || tasks.length),
  };
}


/* ============================================================================
   Smouha Pick 4.0 — HAR-Verified W2W Strict Read-Only Normalizers
   - Preserves leading zeros on all barcodes (plain string & JSON array string)
   - Never substitutes SKU when barcode is missing
   - Never collapses null quantity fields into 0
   - Preserves live Portal tasks named "Test" (reference_code: 787491) as live provenance
   ============================================================================ */

export function parseW2WBarcodesStrict(rawBarcodeField: any) {
  if (rawBarcodeField == null) return [];
  const out: any[] = [];
  const pushValid = (val: any) => {
    const s = String(val ?? '').trim();
    if (!s) return;
    if (/^[0-9A-Za-z_-]{4,32}$/.test(s) && !out.includes(s)) {
      out.push(s);
    }
  };
  if (Array.isArray(rawBarcodeField)) {
    for (const item of rawBarcodeField) {
      for (const sub of parseW2WBarcodesStrict(item)) pushValid(sub);
    }
    return out;
  }
  const rawStr = String(rawBarcodeField).trim();
  if (!rawStr) return [];
  if (rawStr.startsWith('[') && rawStr.endsWith(']')) {
    try {
      const parsed = safeJsonParse(rawStr);
      if (Array.isArray(parsed)) {
        for (const item of parsed) pushValid(item);
        return out;
      }
    } catch (e) {}
  }
  const tokens = rawStr.replace(/[\[\]"']/g, ' ').split(/[,;|/+\s]+/);
  for (const t of tokens) pushValid(t);
  return out;
}

export function formatNullableQty(val: any) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  return Number.isFinite(n) ? String(n) : String(val);
}

export function normalizeW2WDetailAggregate(detailPayload: any) {
  const d = detailPayload || {};
  const skusEnvelope = d.skus || (d.raw && d.raw.skus) || { items: [], pagination: { page: 1, per_page: 10, total_items: 0, total_pages: 0 } };
  const locationsEnvelope = d.locations || (d.raw && d.raw.locations) || { items: [], pagination: { page: 1, per_page: 10, total_items: 0, total_pages: 0 } };
  const recountsEnvelope = d.recounts || (d.raw && d.raw.recounts) || { items: [], pagination: { page: 1, per_page: 10, total_items: 0, total_pages: 0 } };
  const filtersEnvelope = d.filters || (d.raw && d.raw.filters) || {};

  const normalizeSkuList = (items: any) => {
    if (!Array.isArray(items)) return [];
    return items.map((item: any) => {
      const sku = String(item.sku ?? '').trim();
      const barcodes = parseW2WBarcodesStrict(item.barcode);
      const imageUrl = item.image_url ? String(item.image_url).trim() : (barcodes.length ? resolveCycleProductImage(item, barcodes) : '');
      const locRows = Array.isArray(item.location_data) ? item.location_data.map((lr: any) => ({
        location_name: String(lr.location_name ?? '—').trim(),
        qty: lr.qty !== undefined && lr.qty !== null ? Number(lr.qty) : null,
        counted: lr.counted !== undefined && lr.counted !== null ? Number(lr.counted) : null,
        recount_qty: lr.recount_qty !== undefined && lr.recount_qty !== null ? Number(lr.recount_qty) : null,
        im_recount_qty: lr.im_recount_qty !== undefined && lr.im_recount_qty !== null ? Number(lr.im_recount_qty) : null,
        discrepancy_text: lr.discrepancy_text != null ? String(lr.discrepancy_text) : '',
        discrepancy_value: lr.discrepancy_value !== undefined && lr.discrepancy_value !== null ? Number(lr.discrepancy_value) : null,
        date: lr.date != null ? String(lr.date) : null,
        expiry_dates: lr.expiry_dates ?? null,
        adjusted_stock_delta: lr.adjusted_stock_delta !== undefined && lr.adjusted_stock_delta !== null ? Number(lr.adjusted_stock_delta) : null,
        discrepancies: lr.discrepancies ? {
          damaged_items: lr.discrepancies.damaged_items !== undefined && lr.discrepancies.damaged_items !== null ? Number(lr.discrepancies.damaged_items) : null,
          expired_items: lr.discrepancies.expired_items !== undefined && lr.discrepancies.expired_items !== null ? Number(lr.discrepancies.expired_items) : null,
          other_notes: lr.discrepancies.other_notes != null ? String(lr.discrepancies.other_notes) : '',
        } : null,
      })) : [];
      return {
        sku,
        name: String(item.name || sku || 'Unnamed Product').trim(),
        rawBarcode: item.barcode ?? null,
        barcodes,
        primaryBarcode: barcodes[0] || '',
        hasValidBarcode: barcodes.length > 0,
        image_url: imageUrl,
        enable_location_only_adjustment: !!item.enable_location_only_adjustment,
        is_weighted: !!item.is_weighted,
        location_data: locRows,
      };
    });
  };

  const allSkus = normalizeSkuList(skusEnvelope.items || []);
  const locLevelSkus = filtersEnvelope.location_level && Array.isArray(filtersEnvelope.location_level.items)
    ? normalizeSkuList(filtersEnvelope.location_level.items)
    : allSkus.filter((s: any) => s.enable_location_only_adjustment);
  const totalStockSkus = filtersEnvelope.total_stock && Array.isArray(filtersEnvelope.total_stock.items)
    ? normalizeSkuList(filtersEnvelope.total_stock.items)
    : allSkus.filter((s: any) => s.location_data.some((l: any) => l.discrepancy_value !== null && l.discrepancy_value !== 0));

  const normalizeLocationItems = (rawItems: any) => {
    if (!Array.isArray(rawItems)) return [];
    return rawItems.map((loc: any) => ({
      location_name: String(loc.location_name || '—').trim(),
      picker_name: loc.picker_name != null ? String(loc.picker_name) : null,
      status: loc.status != null ? String(loc.status) : null,
      batch_status: loc.batch_status != null ? String(loc.batch_status) : null,
      skus: Array.isArray(loc.skus) ? loc.skus.map((s: any) => {
        const barcodes = parseW2WBarcodesStrict(s.barcode);
        return {
          sku: String(s.sku ?? '').trim(),
          name: String(s.name || s.sku || 'Unnamed Product').trim(),
          rawBarcode: s.barcode ?? null,
          barcodes,
          primaryBarcode: barcodes[0] || '',
          hasValidBarcode: barcodes.length > 0,
          image_url: s.image_url ? String(s.image_url).trim() : (barcodes.length ? resolveCycleProductImage(s, barcodes) : ''),
          qty: s.qty !== undefined && s.qty !== null ? Number(s.qty) : null,
          counted: s.counted !== undefined && s.counted !== null ? Number(s.counted) : null,
          im_recount: s.im_recount !== undefined && s.im_recount !== null ? Number(s.im_recount) : null,
          discrepancy_details: s.discrepancy_details != null ? String(s.discrepancy_details) : '',
          last_activity_at: s.last_activity_at != null ? String(s.last_activity_at) : null,
          is_weighted: !!s.is_weighted,
        };
      }) : [],
    }));
  };

  const locations = normalizeLocationItems(locationsEnvelope.items || []);
  const rawLocByStatus = d.locationsByStatus || (d.raw && d.raw.locationsByStatus) || null;
  const seenLocNames = new Set<string>(locations.map((l: any) => String(l.location_name || '')));

  const extractStatusBucket = (statusKey: 'UNASSIGNED' | 'IN_PROGRESS' | 'COMPLETED') => {
    const env = rawLocByStatus && rawLocByStatus[statusKey];
    if (env && Array.isArray(env.items)) {
      const normItems = normalizeLocationItems(env.items);
      for (const item of normItems) {
        const k = String(item.location_name || '');
        if (k && !seenLocNames.has(k)) {
          seenLocNames.add(k);
          locations.push(item);
        }
      }
      const pag = env.pagination || {
        page: 1,
        per_page: 50,
        total_items: normItems.length,
        loaded_items: normItems.length,
        total_pages: 1,
        loaded_pages: 1,
        has_more: false,
      };
      return {
        items: normItems,
        pagination: pag,
        total: Number(pag.total_items != null ? pag.total_items : normItems.length),
      };
    }
    const filtered = locations.filter(
      (l: any) => String((l && l.status) || '').trim().toUpperCase() === statusKey
    );
    return {
      items: filtered,
      pagination: {
        page: 1,
        per_page: 50,
        total_items: filtered.length,
        loaded_items: filtered.length,
        total_pages: 1,
        loaded_pages: 1,
        has_more: false,
      },
      total: filtered.length,
    };
  };

  const unassignedBucket = extractStatusBucket('UNASSIGNED');
  const inProgressBucket = extractStatusBucket('IN_PROGRESS');
  const completedBucket = extractStatusBucket('COMPLETED');
  const allLocPag = locationsEnvelope.pagination || {
    page: 1,
    per_page: 10,
    total_items: locations.length,
    total_pages: 1,
  };
  const allLocTotal = Math.max(
    Number(allLocPag.total_items || 0),
    locations.length,
    unassignedBucket.total + inProgressBucket.total + completedBucket.total
  );

  const recounts = Array.isArray(recountsEnvelope.items) ? recountsEnvelope.items.map((rec: any) => ({
    batch_id: String(rec.batch_id || '—'),
    recount_id: rec.recount_id != null ? rec.recount_id : '—',
    status: rec.status != null ? String(rec.status) : null,
    batch_status: rec.batch_status != null ? String(rec.batch_status) : null,
    picker_name: rec.picker_name != null ? String(rec.picker_name) : null,
    products: Array.isArray(rec.products) ? rec.products.map((p: any) => {
      const barcodes = parseW2WBarcodesStrict(p.barcode);
      return {
        sku: String(p.sku ?? '').trim(),
        name: String(p.name || p.sku || 'Unnamed Product').trim(),
        rawBarcode: p.barcode ?? null,
        barcodes,
        primaryBarcode: barcodes[0] || '',
        hasValidBarcode: barcodes.length > 0,
        image_url: p.image_url ? String(p.image_url).trim() : (barcodes.length ? resolveCycleProductImage(p, barcodes) : ''),
        is_weighted: !!p.is_weighted,
        location_name: p.location_name != null ? String(p.location_name) : '—',
        total_stock: p.total_stock !== undefined && p.total_stock !== null ? Number(p.total_stock) : null,
        counted: p.counted !== undefined && p.counted !== null ? Number(p.counted) : null,
        recounted: p.recounted !== undefined && p.recounted !== null ? Number(p.recounted) : null,
        discrepancy_value: p.discrepancy_value !== undefined && p.discrepancy_value !== null ? Number(p.discrepancy_value) : null,
        discrepancy_details: p.discrepancy_details != null ? String(p.discrepancy_details) : '',
        date: p.date != null ? String(p.date) : null,
      };
    }) : [],
  })) : [];

  return {
    provenance: d.provenance || 'live',
    fetchedAt: d.fetchedAt || Date.now(),
    skus: allSkus,
    skusPagination: skusEnvelope.pagination || { page: 1, per_page: 10, total_items: allSkus.length, total_pages: 1 },
    skusByFilter: {
      all: allSkus,
      location_level: locLevelSkus,
      total_stock: totalStockSkus,
    },
    locations,
    locationsPagination: allLocPag,
    locationsByStatus: {
      ALL: locations,
      UNASSIGNED: unassignedBucket.items,
      IN_PROGRESS: inProgressBucket.items,
      COMPLETED: completedBucket.items,
    },
    locationsPaginationByStatus: {
      ALL: allLocPag,
      UNASSIGNED: unassignedBucket.pagination,
      IN_PROGRESS: inProgressBucket.pagination,
      COMPLETED: completedBucket.pagination,
    },
    locationStatusTotals: {
      ALL: allLocTotal,
      UNASSIGNED: unassignedBucket.total,
      IN_PROGRESS: inProgressBucket.total,
      COMPLETED: completedBucket.total,
    },
    recounts,
    recountsPagination: recountsEnvelope.pagination || { page: 1, per_page: 10, total_items: recounts.length, total_pages: 1 },
  };
}

/**
 * Appends an incremental wave of W2W `skus` or `locations` items (`SMOUHA_PICK_W2W_LOAD_MORE`)
 * into an already-normalized `w2wDetail` aggregate without duplicating rows.
 */
export function mergeW2WIncrementalWave(
  w2wDetail: any,
  section: 'skus' | 'locations',
  rawWaveItems: any[],
  pagination?: any,
  statusFilter?: string | null
) {
  if (!w2wDetail || !Array.isArray(rawWaveItems)) return w2wDetail;
  const freshNormalized = normalizeW2WDetailAggregate({
    provenance: w2wDetail.provenance || 'live',
    skus: section === 'skus' ? { items: rawWaveItems, pagination } : { items: [] },
    locations: section === 'locations' ? { items: rawWaveItems, pagination } : { items: [] },
    recounts: { items: [] },
  });

  if (section === 'skus') {
    const existing = Array.isArray(w2wDetail.skus) ? w2wDetail.skus : [];
    const seen = new Set<string>(existing.map((s: any) => String(s.sku || '')));
    for (const item of freshNormalized.skus) {
      const k = String(item.sku || '');
      if (k && !seen.has(k)) {
        seen.add(k);
        existing.push(item);
      }
    }
    w2wDetail.skus = existing;
    if (w2wDetail.skusByFilter) {
      w2wDetail.skusByFilter.all = existing;
    }
    if (pagination) {
      const prevSkuPages = Number(w2wDetail.skusPagination?.loaded_pages || 0);
      const nextSkuPages = Math.max(prevSkuPages, Number(pagination.loaded_pages || 1));
      const totalSkuPages = Number(pagination.total_pages || w2wDetail.skusPagination?.total_pages || 1);
      w2wDetail.skusPagination = {
        ...(w2wDetail.skusPagination || {}),
        ...pagination,
        loaded_items: existing.length,
        loaded_pages: nextSkuPages,
        has_more: Boolean(pagination.has_more || nextSkuPages < totalSkuPages),
      };
    }
  } else if (section === 'locations') {
    const existing = Array.isArray(w2wDetail.locations) ? w2wDetail.locations : [];
    const seen = new Set<string>(existing.map((l: any) => String(l.location_name || '')));
    for (const loc of freshNormalized.locations) {
      const k = String(loc.location_name || '');
      if (k && !seen.has(k)) {
        seen.add(k);
        existing.push(loc);
      }
    }
    w2wDetail.locations = existing;
    const cleanSt = statusFilter ? String(statusFilter).trim().toUpperCase() : 'ALL';
    if (cleanSt === 'UNASSIGNED' || cleanSt === 'IN_PROGRESS' || cleanSt === 'COMPLETED') {
      if (!w2wDetail.locationsByStatus) w2wDetail.locationsByStatus = {};
      const stList = Array.isArray(w2wDetail.locationsByStatus[cleanSt])
        ? w2wDetail.locationsByStatus[cleanSt]
        : [];
      const seenSt = new Set<string>(stList.map((l: any) => String(l.location_name || '')));
      for (const loc of freshNormalized.locations) {
        const k = String(loc.location_name || '');
        if (k && !seenSt.has(k)) {
          seenSt.add(k);
          stList.push(loc);
        }
      }
      w2wDetail.locationsByStatus[cleanSt] = stList;
      if (pagination) {
        if (!w2wDetail.locationsPaginationByStatus) w2wDetail.locationsPaginationByStatus = {};
        const prevLoadedPages = Number(w2wDetail.locationsPaginationByStatus[cleanSt]?.loaded_pages || 0);
        const nextLoadedPages = Math.max(prevLoadedPages, Number(pagination.loaded_pages || 1));
        const totalStPages = Number(pagination.total_pages || w2wDetail.locationsPaginationByStatus[cleanSt]?.total_pages || 1);
        w2wDetail.locationsPaginationByStatus[cleanSt] = {
          ...(w2wDetail.locationsPaginationByStatus[cleanSt] || {}),
          ...pagination,
          loaded_items: stList.length,
          loaded_pages: nextLoadedPages,
          has_more: Boolean(pagination.has_more || nextLoadedPages < totalStPages),
        };
        if (!w2wDetail.locationStatusTotals) w2wDetail.locationStatusTotals = {};
        if (pagination.total_items != null) {
          w2wDetail.locationStatusTotals[cleanSt] = Number(pagination.total_items);
        }
      }
    } else if (pagination) {
      const prevLocPages = Number(w2wDetail.locationsPagination?.loaded_pages || 0);
      const nextLocPages = Math.max(prevLocPages, Number(pagination.loaded_pages || 1));
      const totalLocPages = Number(pagination.total_pages || w2wDetail.locationsPagination?.total_pages || 1);
      w2wDetail.locationsPagination = {
        ...(w2wDetail.locationsPagination || {}),
        ...pagination,
        loaded_items: existing.length,
        loaded_pages: nextLocPages,
        has_more: Boolean(pagination.has_more || nextLocPages < totalLocPages),
      };
      if (w2wDetail.locationsPaginationByStatus) {
        w2wDetail.locationsPaginationByStatus.ALL = w2wDetail.locationsPagination;
      }
    }
    if (w2wDetail.locationsByStatus) {
      w2wDetail.locationsByStatus.ALL = existing;
    }
  }
  return w2wDetail;
}


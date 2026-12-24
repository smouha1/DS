/**
 * dmartActivityHelpers.ts — Pure presentation & pricing helpers for
 * Stock Activity History Drawer and Full Product Info Modal.
 */

const MOV_ICON_INBOUND_SVG = `<svg class="mov-tbl-type-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5"/><path d="M3.5 13.5v2a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5v-2"/></svg>`;
const MOV_ICON_ORDER_SVG = `<svg class="mov-tbl-type-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 5.5h11l-1 10.5a1.5 1.5 0 0 1-1.5 1.35H7a1.5 1.5 0 0 1-1.5-1.35L4.5 5.5Z"/><path d="M7.2 5.5a2.8 2.8 0 0 1 5.6 0"/></svg>`;
const MOV_ICON_ADJUST_SVG = `<svg class="mov-tbl-type-icon" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h12M4 14h12"/><circle cx="7.5" cy="6" r="2" fill="currentColor"/><circle cx="12.5" cy="14" r="2" fill="currentColor"/></svg>`;
export const MOV_QTY_UP_SVG = `<svg class="mov-qty-icon is-up" viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 11V3.2M7 3.2 3.8 6.4M7 3.2l3.2 3.2"/></svg>`;
export const MOV_QTY_DOWN_SVG = `<svg class="mov-qty-icon is-down" viewBox="0 0 14 14" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3v7.8M7 10.8 3.8 7.6M7 10.8l3.2-3.2"/></svg>`;

export function getMovementBadgeMeta(eventType: string): { cls: string; svg: string } {
  const t = String(eventType || '');
  if (t === 'PurchaseOrderInbounded' || t === 'PurchaseOrderPutawayComplete' || /inbound|putaway|receiv/i.test(t)) {
    return { cls: 'is-inbound', svg: MOV_ICON_INBOUND_SVG };
  }
  if (t === 'CustomerOrderCompleted' || /customer.*order/i.test(t)) {
    return { cls: 'is-order', svg: MOV_ICON_ORDER_SVG };
  }
  return { cls: 'is-adjust', svg: MOV_ICON_ADJUST_SVG };
}

export function formatDayDividerLabel(dateKey: string): string {
  if (!dateKey || dateKey === '—') return 'Unknown Date';
  const now = new Date();
  const pad = (n: number) => (n < 10 ? '0' + n : '' + n);
  const todayKey = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`;
  const yest = new Date(now.getTime() - 86400000);
  const yestKey = `${yest.getFullYear()}.${pad(yest.getMonth() + 1)}.${pad(yest.getDate())}`;
  if (dateKey === todayKey) return `Today · ${dateKey}`;
  if (dateKey === yestKey) return `Yesterday · ${dateKey}`;
  return dateKey;
}

export function buildMovementsSkeletonHtml(): string {
  const row = `
    <tr class="mov-skel-row" aria-hidden="true">
      <td><div class="mov-skel mov-skel-date"></div><div class="mov-skel mov-skel-time"></div></td>
      <td><div class="mov-skel-type-wrap"><div class="mov-skel mov-skel-icon"></div><div class="mov-skel-lines"><div class="mov-skel mov-skel-title"></div><div class="mov-skel mov-skel-meta"></div></div></div></td>
      <td class="mov-tbl-qty"><div class="mov-skel mov-skel-pill"></div></td>
      <td class="mov-tbl-onhand"><div class="mov-skel mov-skel-num"></div></td>
    </tr>`;
  return `
    <div class="mov-table-wrap">
      <table class="mov-table" aria-label="Loading Stock Activity History">
        <thead>
          <tr>
            <th class="mov-th-date">MOVE DATE</th>
            <th class="mov-th-type">MOVE TYPE</th>
            <th class="mov-th-qty">QTY MOVE</th>
            <th class="mov-th-onhand">NEW ON HAND</th>
          </tr>
        </thead>
        <tbody>${row.repeat(5)}</tbody>
      </table>
    </div>`;
}

function readVendorPriceValue(raw: unknown): number | string | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string') {
    const s = raw.trim();
    return s !== '' ? s : null;
  }
  if (typeof raw === 'object') {
    const candidate = raw.price ?? raw.value ?? raw.amount ?? raw.selling_price ?? raw.gross_price ?? null;
    if (candidate != null && candidate !== '') return candidate;
  }
  return null;
}

export function getExpiryPillMeta(expiryDate: string | null, minShelfLifeDays: number | null): { cls: string; label: string } {
  if (!expiryDate) return { cls: 'is-none', label: 'No expiry' };
  const ms = Date.parse(expiryDate);
  if (!Number.isFinite(ms)) return { cls: 'is-none', label: expiryDate };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((ms - today.getTime()) / 86400000);
  if (diffDays < 0) return { cls: 'is-expired', label: `${expiryDate} · Expired` };
  const warnWindow = minShelfLifeDays && minShelfLifeDays > 0 ? minShelfLifeDays : 30;
  if (diffDays <= warnWindow) return { cls: 'is-soon', label: `${expiryDate} · ${diffDays}d` };
  return { cls: 'is-safe', label: expiryDate };
}

export function buildInfoSkeletonHtml(): string {
  return `
    <div class="info-hero is-skel" aria-hidden="true">
      <div class="mov-skel info-skel-title"></div>
      <div class="mov-skel info-skel-ar"></div>
    </div>
    <div class="info-kpi-grid" aria-hidden="true">
      <div class="info-kpi-card"><div class="mov-skel info-skel-kpi-lbl"></div><div class="mov-skel info-skel-kpi-val"></div></div>
      <div class="info-kpi-card"><div class="mov-skel info-skel-kpi-lbl"></div><div class="mov-skel info-skel-kpi-val"></div></div>
      <div class="info-kpi-card"><div class="mov-skel info-skel-kpi-lbl"></div><div class="mov-skel info-skel-kpi-val"></div></div>
      <div class="info-kpi-card"><div class="mov-skel info-skel-kpi-lbl"></div><div class="mov-skel info-skel-kpi-val"></div></div>
    </div>
    <div class="apk-info-section" aria-hidden="true">
      <div class="mov-skel info-skel-sec"></div>
      <div class="mov-skel info-skel-shelf"></div>
      <div class="mov-skel info-skel-shelf"></div>
    </div>`;
}

export function formatMoveDateParts(ts: string | number | Date | null | undefined): { date: string; time: string } {
  if (ts === null || ts === undefined || ts === '' || ts === 0) return { date: '—', time: '' };
  let ms = Number(ts);
  if (!Number.isFinite(ms)) {
    const parsed = Date.parse(String(ts));
    if (!Number.isFinite(parsed)) return { date: String(ts), time: '' };
    ms = parsed;
  } else if (ms > 1e14) {
    ms = Math.floor(ms / 1e6);
  } else if (ms < 1e11) {
    ms = ms * 1000;
  }
  const d = new Date(ms);
  if (isNaN(d.getTime())) return { date: '—', time: '' };
  const pad = (n: number) => (n < 10 ? '0' + n : '' + n);
  return {
    date: `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
  };
}

export function formatEventTitle(typeStr: string | null | undefined) {
  const s = String(typeStr || '').trim();
  if (!s) return 'Stock Movement';
  if (s === 'CustomerOrderCompleted') return 'Customer Order Completed';
  if (s === 'InventoryAdjustment') return 'Inventory Adjustment';
  if (s === 'PurchaseOrderPutawayComplete') return 'Purchase Order Putaway Complete';
  if (s === 'PurchaseOrderInbounded') return 'Purchase Order Inbounded';
  if (/^[A-Z0-9_]+$/.test(s)) {
    return s
      .toLowerCase()
      .split('_')
      .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return s.replace(/([a-z])([A-Z])/g, '$1 $2');
}

export function buildMovementDetailRows(it: Record<string, unknown>): Array<[string, string, boolean]> {
  const t = String(it.eventType || '');
  const rows: Array<[string, string, boolean]> = [];
  if (t === 'PurchaseOrderPutawayComplete') {
    rows.push(['Inbound Id', it.inboundId || '', !!it.inboundId]);
    rows.push(['Order Id', it.platformOrderId || '', !!it.platformOrderId]);
    rows.push(['Putaway Id', it.putawayId || '', !!it.putawayId]);
    rows.push(['Purchase ID', it.poReference || '', !!it.poReference]);
    return rows;
  }
  if (t === 'PurchaseOrderInbounded') {
    rows.push(['Inbound Id', it.inboundId || '', !!it.inboundId]);
    rows.push(['Order Id', it.platformOrderId || '', !!it.platformOrderId]);
    rows.push(['Purchase ID', it.poReference || '', !!it.poReference]);
    return rows;
  }
  if (t === 'CustomerOrderCompleted') {
    rows.push(['Order Id', it.platformOrderId || '', !!it.platformOrderId]);
    rows.push(['Order Origin', it.orderOrigin || '', false]);
    return rows;
  }
  if (it.inboundId) rows.push(['Inbound Id', it.inboundId, true]);
  if (it.platformOrderId) rows.push(['Order Id', it.platformOrderId, true]);
  if (it.putawayId) rows.push(['Putaway Id', it.putawayId, true]);
  if (it.transferId) rows.push(['Transfer Id', it.transferId, true]);
  if (it.poReference) rows.push(['Purchase ID', it.poReference, true]);
  if (it.adjReason) rows.push(['Reason', formatEventTitle(it.adjReason), false]);
  if (it.adjType) rows.push(['Type', it.adjType, false]);
  if (it.actorEmail) rows.push(['Email', it.actorEmail, true]);
  if (it.location) rows.push(['Location', it.location, false]);
  if (it.notes) rows.push(['Notes', it.notes, false]);
  if (it.orderOrigin) rows.push(['Order Origin', it.orderOrigin, false]);
  return rows;
}

function extractArabicName(d: Record<string, unknown>) {
  if (!d || typeof d !== 'object') return '—';
  const bags = [
    d.name_translated,
    d.nameTranslated,
    d.translated_names,
    d.translatedNames,
    d.translations,
    d.localized_names,
  ];
  for (const tn of bags) {
    if (!tn || typeof tn !== 'object') continue;
    const ar =
      tn['ar-EG'] ||
      tn['ar_EG'] ||
      tn.ar ||
      tn.AR ||
      tn['ar-SA'] ||
      tn['ar-AE'] ||
      Object.entries(tn).find(([k, v]: [string, unknown]) => /^ar/i.test(k) && Boolean(v))?.[1];
    if (ar && typeof ar === 'string' && ar.trim()) return ar.trim();
    if (ar && typeof ar === 'object' && (ar.name || ar.title)) return String(ar.name || ar.title).trim();
  }
  const direct = d.name_ar || d.arabic_name || d.arabicName || d.title_ar || d.local_name || '';
  if (direct && String(direct).trim()) return String(direct).trim();
  return '—';
}

export function formatDistinctValue(val: unknown, suffix: string = '') {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '—';
    return suffix ? `${val}${suffix}` : String(val);
  }
  const s = String(val).trim();
  if (!s) return '—';
  return suffix ? `${s}${suffix}` : s;
}

export function extractFullProductInfo(rawDetail: Record<string, unknown> | null | undefined, fallback: Record<string, unknown> = {}) {
  const root = (rawDetail && typeof rawDetail === 'object') ? rawDetail : {};
  const d =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? root.data
      : root.product && typeof root.product === 'object' && !Array.isArray(root.product)
        ? root.product
        : root;
  const sku = String(d.sku ?? fallback.sku ?? '—').trim() || '—';
  const pid = String(d.id ?? d.product_id ?? fallback.productId ?? '—').trim() || '—';

  const enFromBag =
    (d.name_translated && (d.name_translated['en-EG'] || d.name_translated.en)) ||
    (d.translated_names && (d.translated_names['en-EG'] || d.translated_names.en)) ||
    '';
  const englishName = String(d.name || enFromBag || fallback.name || '—').trim() || '—';
  const arabicName = extractArabicName(d);

  const rawBarcodes = Array.isArray(d.barcodes) && d.barcodes.length
    ? d.barcodes
    : Array.isArray(fallback.barcodes)
      ? fallback.barcodes
      : d.barcode
        ? [d.barcode]
        : [];
  const allBarcodes = rawBarcodes.map((b: string) => String(b ?? '').trim()).filter(Boolean);

  // Pricing: support both `vendor_price: { "783758": 212.45, "791515": ... }` and `chains: [...]`
  let tMartVal: number | string | null = null;
  let tKioskVal: number | string | null = null;
  const extraChains: Array<{ label: string; value: string }> = [];

  const vpBag =
    (d.vendor_price && typeof d.vendor_price === 'object' && !Array.isArray(d.vendor_price))
      ? d.vendor_price
      : (d.vendor_prices && typeof d.vendor_prices === 'object' && !Array.isArray(d.vendor_prices))
        ? d.vendor_prices
        : null;
  if (vpBag) {
    for (const [rawVid, rawPrice] of Object.entries(vpBag)) {
      const vid = String(rawVid).trim();
      const vprice = readVendorPriceValue(rawPrice);
      if (vprice === null) continue;
      if (vid === '783758') {
        tMartVal = vprice;
      } else if (vid === '791515') {
        tKioskVal = vprice;
      } else {
        extraChains.push(`${vid}: ${vprice} EGP`);
      }
    }
  }
  if (Array.isArray(d.chains)) {
    for (const ch of d.chains) {
      if (!ch || typeof ch !== 'object') continue;
      const cid = String(ch.id ?? ch.vendor_id ?? ch.vendorId ?? ch.chain_id ?? '').trim();
      const cname = String(ch.name ?? ch.vendor_name ?? '').trim();
      const cprice = readVendorPriceValue(ch.price ?? ch.vendor_price ?? ch);
      if (cprice === null) continue;
      if (cid === '783758' || /tmart/i.test(cname)) {
        if (tMartVal === null) tMartVal = cprice;
      } else if (cid === '791515' || /tkiosk|kiosk/i.test(cname)) {
        if (tKioskVal === null) tKioskVal = cprice;
      } else if (cid || cname) {
        extraChains.push(`${cname || cid}: ${cprice} EGP`);
      }
    }
  }
  if (tMartVal === null && d.price != null && d.price !== '') {
    tMartVal = d.price;
  }

  const tMartPrice = tMartVal !== null ? `${tMartVal} EGP` : '—';
  const tKioskPrice = tKioskVal !== null ? `${tKioskVal} EGP` : '—';

  // Quantities & inventory flags — distinguish null ('—') from 0 ('0')
  const onHand = d.on_hand_quantity ?? d.onHandQuantity ?? null;
  const reserved = d.reserved_quantity ?? d.reservedQuantity ?? null;
  const inTransitIn = d.intransit_incoming_qty ?? d.in_transit_incoming_quantity ?? null;
  const inTransitOut = d.intransit_outgoing_qty ?? d.in_transit_outgoing_quantity ?? null;
  const blockedQty = d.blocked_qty ?? d.blocked_quantity ?? null;
  const pendingQty = d.blocked_pending_qty ?? d.pending_quantity ?? null;
  const salesBuffer = d.sales_buffer ?? d.salesBuffer ?? null;
  const minShelfLife = d.min_shelf_life ?? d.minimum_shelf_life ?? d.min_shelf_life_days ?? null;
  const canExpire = d.can_expire ?? d.is_expiry_required ?? null;
  const soldByPiece = d.sold_by_piece ?? d.is_sold_by_piece ?? null;
  const isWeighted = d.is_weighted ?? null;
  const catalogCategoryId = d.catalog_category_id ?? d.category_id ?? null;

  const blockedPendingStr =
    blockedQty !== null || pendingQty !== null
      ? `${formatDistinctValue(blockedQty)} / ${formatDistinctValue(pendingQty)}`
      : '—';

  const soldWeightedStr =
    soldByPiece !== null || isWeighted !== null
      ? `${formatDistinctValue(soldByPiece)} / ${formatDistinctValue(isWeighted)}`
      : '—';

  const fields = [
    ['English Name', englishName, false, false],
    ['Arabic Name (ar-EG)', arabicName, false, true],
    ['SKU', sku, true, false],
    ['Product UUID', pid, true, false],
    ['All Barcodes', allBarcodes.length ? allBarcodes.join(', ') : '—', true, false],
    ['tMart Price (783758)', tMartPrice, true, false],
    ['tKiosk Price (791515)', tKioskPrice, true, false],
    ['On Hand Quantity', formatDistinctValue(onHand), true, false],
    ['Reserved Quantity', formatDistinctValue(reserved), true, false],
    ['In-Transit Incoming', formatDistinctValue(inTransitIn), true, false],
    ['In-Transit Outgoing', formatDistinctValue(inTransitOut), true, false],
    ['Blocked / Pending Qty', blockedPendingStr, true, false],
    ['Sales Buffer', formatDistinctValue(salesBuffer), true, false],
    ['Min Shelf Life (Days)', formatDistinctValue(minShelfLife), true, false],
    ['Can Expire', formatDistinctValue(canExpire), true, false],
    ['Sold By Piece / Weighted', soldWeightedStr, true, false],
    ['Catalog Category ID', formatDistinctValue(catalogCategoryId), true, false],
  ];

  if (d.unit_of_measurement != null && d.unit_of_measurement !== '') {
    fields.push(['Unit of Measurement', String(d.unit_of_measurement), true, false]);
  }
  if (d.width_in_cm != null || d.height_in_cm != null || d.length_in_cm != null || d.weight_in_gm != null) {
    fields.push([
      'Dimensions (W×H×L cm / g)',
      `${formatDistinctValue(d.width_in_cm)} × ${formatDistinctValue(d.height_in_cm)} × ${formatDistinctValue(d.length_in_cm)} cm · ${formatDistinctValue(d.weight_in_gm)} g`,
      true,
      false,
    ]);
  }
  const supplierVal = d.supplier_names
    ? (Array.isArray(d.supplier_names) ? d.supplier_names.join(', ') : String(d.supplier_names))
    : (d.supplier_name ? String(d.supplier_name) : '');
  if (supplierVal) {
    fields.push(['Supplier', supplierVal, false, false]);
  }
  const catBrand = [d.category_name || d.category, d.sub_category_name || d.sub_category, d.brand_name || d.brand]
    .filter(Boolean)
    .join(' · ');
  if (catBrand) {
    fields.push(['Category / Brand', catBrand, false, false]);
  }
  if (d.is_active !== undefined || d.is_batch_tracked !== undefined || d.is_sample !== undefined) {
    const flags: string[] = [];
    if (d.is_active !== undefined) flags.push(`Active: ${formatDistinctValue(d.is_active)}`);
    if (d.is_batch_tracked !== undefined) flags.push(`Batch Tracked: ${formatDistinctValue(d.is_batch_tracked)}`);
    if (d.is_sample !== undefined) flags.push(`Sample: ${formatDistinctValue(d.is_sample)}`);
    fields.push(['Status Flags', flags.join(' · '), false, false]);
  }
  if (extraChains.length) {
    fields.push(['Additional Chains', extraChains.join(' · '), true, false]);
  }

  // Dynamic discovery of any remaining primitive/array fields returned by DMart BFF
  const handledKeys = new Set<string>([
    'id', 'product_id', 'sku', 'name', 'name_translated', 'nameTranslated',
    'translated_names', 'translatedNames', 'translations', 'localized_names',
    'name_ar', 'arabic_name', 'arabicName', 'title_ar', 'local_name',
    'barcode', 'barcodes', 'price', 'vendor_price', 'chains',
    'on_hand_quantity', 'onHandQuantity', 'reserved_quantity', 'reservedQuantity',
    'intransit_incoming_qty', 'in_transit_incoming_quantity',
    'intransit_outgoing_qty', 'in_transit_outgoing_quantity',
    'blocked_qty', 'blocked_quantity', 'blocked_pending_qty', 'pending_quantity',
    'sales_buffer', 'salesBuffer', 'min_shelf_life', 'minimum_shelf_life', 'min_shelf_life_days',
    'can_expire', 'is_expiry_required', 'sold_by_piece', 'is_sold_by_piece', 'is_weighted',
    'catalog_category_id', 'category_id', 'unit_of_measurement',
    'width_in_cm', 'height_in_cm', 'length_in_cm', 'weight_in_gm',
    'supplier_names', 'supplier_name', 'category_name', 'category',
    'sub_category_name', 'sub_category', 'brand_name', 'brand',
    'is_active', 'is_batch_tracked', 'is_sample',
    'locations_with_expiry_date', 'image', 'image_url', 'images',
  ]);

  for (const k of Object.keys(d)) {
    if (handledKeys.has(k)) continue;
    const val = d[k];
    if (val === null || val === undefined || val === '') continue;
    const label = k.replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase());
    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      fields.push([label, formatDistinctValue(val), typeof val === 'number' || typeof val === 'boolean', false]);
    } else if (Array.isArray(val) && val.length && val.every((x: unknown) => typeof x === 'string' || typeof x === 'number')) {
      fields.push([label, val.join(', '), true, false]);
    }
  }

  // Normalize shelf locations & expiry batches
  const rawLocs = Array.isArray(d.locations_with_expiry_date) ? d.locations_with_expiry_date : [];
  const locations = rawLocs.map((row: Record<string, unknown>) => {
    const locName = String(row.location || row.location_name || row.name || 'DEFAULT').trim();
    const locType = String(row.location_type || row.type || 'NORMAL').trim();
    let exp = row.expiry_date || row.expiry || '';
    let qty =
      row.quantity !== undefined && row.quantity !== null
        ? row.quantity
        : row.qty !== undefined && row.qty !== null
          ? row.qty
          : row.on_hand_quantity !== undefined && row.on_hand_quantity !== null
            ? row.on_hand_quantity
            : null;
    if (Array.isArray(row.quantities) && row.quantities.length) {
      if (!exp && row.quantities[0].expiry_date) exp = row.quantities[0].expiry_date;
      if (qty === null) {
        qty = row.quantities.reduce((s: number, q: Record<string, unknown>) => s + (Number(q.quantity ?? q.qty ?? 0) || 0), 0);
      }
    }
    return {
      locationName: locName,
      locationType: locType,
      quantity: qty !== null && Number.isFinite(Number(qty)) ? Number(qty) : null,
      expiryDate: exp ? String(exp).slice(0, 10) : null,
    };
  });

  return {
    sku,
    productId: pid,
    englishName,
    arabicName,
    allBarcodes,
    tMartPrice,
    tKioskPrice,
    fields,
    locations,
  };
}

/**
 * Pure helper: extracts aggregated shelf location summaries (`[Location · Qty]`)
 * directly from an already-fetched DMart rawDetail payload without any extra network call.
 */

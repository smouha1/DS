/* ============================================================================
   cycleCountShelfHelpers.ts — Pure W2W/Cycle Summary & Live Card Helpers
   Extracted from cycleCountShelf.ts (Build 232 Modular Split).
   ============================================================================ */

import { escapeHtml as esc } from './utils.js';
import * as warehouse from './warehouse.js';

interface W2WLiveLocationEntry {
  locationName?: string;
  location?: string;
  qty?: number | string | null;
}
interface W2WLiveStockSnapshot {
  loading?: boolean;
  error?: string | null;
  available?: number | string | null;
  locationsTotal?: number | string | null;
  locations?: W2WLiveLocationEntry[];
}
interface BatchProgressSummary {
  checkedLocations: number;
  totalLocations: number;
  pct: number;
  localDiscrepancies: number;
}
interface ShelfDraftEntry {
  checked?: boolean;
  countVal?: string;
}

export function exportBatchSummaryText(
  batch: CycleBatchRecord,
  ctx: {
    getBatchProgress: (b: Record<string, unknown>) => BatchProgressSummary;
    getLocationDraft: (batchId: string, sku: string, locName: string) => ShelfDraftEntry;
    copyToClipboard: (text: string, label?: string) => void;
  }
) {
  if (!batch) return;
  const prog = ctx.getBatchProgress(batch);
  const whName = warehouse.getDisplayName ? warehouse.getDisplayName() : 'Smouha DS60';
  const lines = [
    `📋 Smouha Pick — Cycle Count Summary`,
    `Warehouse: ${whName}`,
    `Cycle #${batch.cycleReference} · Batch #${batch.reference} (${batch.status})`,
    `Progress: ${prog.checkedLocations}/${prog.totalLocations} Locations Checked (${prog.pct}%)`,
    `----------------------------------------`,
  ];

  const discrepancies: string[] = [];
  const checkedRows: string[] = [];

  for (const p of batch.products || []) {
    for (const loc of p.locations || []) {
      const d = ctx.getLocationDraft(batch.id, p.sku, loc.locationName);
      const localNum = d.countVal !== '' && !Number.isNaN(Number(d.countVal)) ? Number(d.countVal) : null;
      const effectiveCount = localNum != null ? localNum : loc.effectivePortalCount;
      if (effectiveCount != null) {
        const diff = Number((effectiveCount - loc.systemQty).toFixed(3));
        const rowStr = `• [${loc.locationName}] SKU ${p.sku} (${p.name.slice(0, 32)}): System=${loc.systemQty} | Counted=${effectiveCount} (${diff === 0 ? 'OK' : (diff > 0 ? '+' + diff : diff)})`;
        if (Math.abs(diff) > 0.0001) {
          discrepancies.push(rowStr);
        } else {
          checkedRows.push(rowStr);
        }
      } else if (d.checked) {
        checkedRows.push(`• [${loc.locationName}] SKU ${p.sku}: Verified (${loc.systemQty})`);
      }
    }
  }

  if (discrepancies.length) {
    lines.push(`⚠️ DISCREPANCIES (${discrepancies.length}):`);
    lines.push(...discrepancies);
    lines.push(`----------------------------------------`);
  } else {
    lines.push(`✅ Zero discrepancies recorded.`);
  }

  if (checkedRows.length) {
    lines.push(`✓ MATCHED / VERIFIED LOCATIONS (${checkedRows.length}):`);
    lines.push(...checkedRows.slice(0, 50));
    if (checkedRows.length > 50) lines.push(`...and ${checkedRows.length - 50} more matched locations.`);
  }

  ctx.copyToClipboard(lines.join('\n'), 'Batch Summary Copied to Clipboard');
}

let _w2wSlotSeq = 0;
export function renderW2WQrBoxHtml(sku: string, barcodes: string[], hasValidBarcode: boolean) {
  const bcList = Array.isArray(barcodes) ? barcodes : [];
  const primary = hasValidBarcode && bcList.length > 0 ? bcList[0] : '';
  const slotUid = `w2w-${String(sku || '').replace(/[^0-9A-Za-z_-]/g, '')}-${++_w2wSlotSeq}`;
  if (!primary) {
    return `
      <div class="w2w-qr-panel">
        <div class="w2w-qr-slot">
          <div class="w2w-no-barcode">No barcode available</div>
        </div>
        <div class="w2w-bc-pill">Barcode: —</div>
      </div>
    `;
  }
  return `
    <div class="w2w-qr-panel">
      <div class="w2w-qr-slot cyc-bc-wrap" data-bc-value="${esc(primary)}" data-force-qr="1" data-slot-uid="${esc(slotUid)}" title="Click to enlarge QR Code (${esc(primary)})">
        <svg></svg>
      </div>
      ${bcList.map((bc: string, idx: number) => `
        <button type="button" class="w2w-bc-pill cyc-br-item ${idx === 0 ? 'is-active' : ''}" data-select-bc-sku="${esc(sku)}" data-select-bc-idx="${idx}" data-select-bc-val="${esc(bc)}" title="Click to copy barcode ${esc(bc)}">${bcList.length > 1 ? `<span class="barcode-slot-index">#${idx + 1}</span> ` : ''}${esc(bc)}</button>
      `).join('')}
    </div>
  `;
}

function renderW2WLiveBreakdownStripHtml(live: W2WLiveStockSnapshot | null | undefined): string {
  if (!live || live.loading) return '';
  const avail = live.available != null ? live.available : (live.locationsTotal != null ? live.locationsTotal : '—');
  const resv = live.reserved != null ? live.reserved : 0;
  const locStr = Array.isArray(live.locations) && live.locations.length
    ? live.locations.map((l: W2WLiveLocationEntry) => `${esc(l.locationName)}: <strong>${esc(l.qty)}</strong>`).join(' &middot; ')
    : 'Main Shelf';
  return `<div class="cyc-live-breakdown-strip">
    <span>👁 Live DMart: Total <strong>${esc(avail)}</strong></span>
    <span>&middot; Reserved <strong>${esc(resv)}</strong></span>
    <span>&middot; ${locStr}</span>
  </div>`;
}

export function renderW2WCardLiveControlsHtml(skuRaw: string, snapTotalRaw: number | string | null | undefined, liveMap?: Map<string, W2WLiveStockSnapshot>) {
  const sku = String(skuRaw || '').trim();
  const snapTotal = Number.isFinite(Number(snapTotalRaw)) ? Number(snapTotalRaw) : 0;
  const live = liveMap && typeof liveMap.get === 'function' ? liveMap.get(sku) : null;
  const hasLive = !!(live && !live.loading && (live.available != null || live.locationsTotal != null));
  const effTotal = hasLive
    ? (live.locationsTotal != null && live.locationsTotal > 0
        ? Number(live.locationsTotal)
        : (live.available != null ? Number(live.available) : snapTotal))
    : snapTotal;
  const pillLiveCls = hasLive ? (effTotal !== snapTotal ? 'is-live-diff' : 'is-live-fresh') : '';
  const eyeBtnCls = live && live.loading
    ? 'is-loading'
    : (hasLive ? (effTotal !== snapTotal ? 'is-live-diff' : 'is-live-ok') : '');

  const pillsHtml = `
    <div class="cyc-total-onhand-pill ${effTotal <= 0 ? 'is-zero-qty' : ''} ${pillLiveCls}" data-live-total-pill="${esc(sku)}" data-snap-total="${snapTotal}" title="Aggregated Live vs System Quantity across all shelf locations">
      <span class="cyc-total-onhand-lbl">${hasLive ? 'Live Total:' : 'System Qty:'}</span>
      <strong class="cyc-total-onhand-val">${effTotal}</strong>
    </div>
    <button type="button" class="cyc-live-eye-btn ${eyeBtnCls}" data-live-eye-sku="${esc(sku)}" title="Instant DMart Live Stock check per location &amp; total (علامة العين للفحص الفوري)">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
      <span data-live-eye-lbl="${esc(sku)}">${live && live.loading ? '...' : (hasLive ? 'Live ✓' : 'Live')}</span>
    </button>
  `;

  const breakdownSlotHtml = `
    <div class="cyc-live-breakdown-slot" data-live-breakdown-sku="${esc(sku)}" ${hasLive ? '' : 'hidden'}>
      ${renderW2WLiveBreakdownStripHtml(live)}
    </div>
  `;

  return { pillsHtml, breakdownSlotHtml, hasLive, live, effTotal };
}

export function resolveW2WLiveLocWell(locNameRaw: string, snapQtyRaw: number | string | null | undefined, live: W2WLiveStockSnapshot | null | undefined, hasLive: boolean, singleLoc: boolean) {
  const snapQty = Number.isFinite(Number(snapQtyRaw)) ? Number(snapQtyRaw) : 0;
  let effQty: number | string | null | undefined = snapQtyRaw;
  if (hasLive && live) {
    const locNorm = String(locNameRaw || '').trim().toUpperCase();
    const liveLocs = Array.isArray(live.locations) ? live.locations : [];
    const matchLoc = liveLocs.find(
      (ll: W2WLiveLocationEntry) => String((ll && (ll.locationName || ll.location)) || '').trim().toUpperCase() === locNorm
    );
    const isGenericShelf = !locNorm || locNorm === 'MAIN-SHELF' || locNorm === 'UNSPECIFIED-LOCATION' || locNorm === '—';
    if (matchLoc) {
      effQty = Number(matchLoc.qty || 0);
    } else if (liveLocs.length > 0 && !isGenericShelf) {
      effQty = 0;
    } else if (singleLoc && live.available != null) {
      effQty = Number(live.available);
    }
  }
  const wellLiveCls = hasLive ? (Number(effQty) !== snapQty ? 'is-live-diff' : 'is-live-fresh') : '';
  return {
    snapQty,
    effQty,
    wellLiveCls,
    label: hasLive ? 'Live Qty' : 'System Qty (qty)',
  };
}

export function hasW2WLiveDiscrepancy(
  skuRaw: string,
  snapTotalRaw: number | string | null | undefined,
  shelfLocations: Array<{ locationName: string; snapQty: number }>,
  liveMap?: Map<string, W2WLiveStockSnapshot>
): boolean {
  const sku = String(skuRaw || '').trim();
  if (!sku || !liveMap || typeof liveMap.get !== 'function') return false;
  const live = liveMap.get(sku);
  if (!live || live.loading || (live.available == null && live.locationsTotal == null)) return false;

  const snapTotal = Number.isFinite(Number(snapTotalRaw)) ? Number(snapTotalRaw) : 0;
  const effTotal =
    live.locationsTotal != null && live.locationsTotal > 0
      ? Number(live.locationsTotal)
      : live.available != null
        ? Number(live.available)
        : snapTotal;
  if (Math.abs(effTotal - snapTotal) > 0.0001) return true;

  const singleLoc = shelfLocations.length === 1;
  for (const loc of shelfLocations) {
    const well = resolveW2WLiveLocWell(loc.locationName, loc.snapQty, live, true, singleLoc);
    if (Math.abs(Number(well.effQty || 0) - Number(well.snapQty || 0)) > 0.0001) return true;
  }
  return false;
}


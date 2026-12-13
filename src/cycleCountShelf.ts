import type { CycleBatchRecord, CycleLocationRow, W2WSkuItemRaw, W2WSkuLocationRow, W2WLocationItemRaw, W2WRecountItemRaw } from './types/contracts.js';
/* ============================================================================
   cycleCountShelf.ts — Shelf Product Resolver, Multi-Product Shelf QR Modal,
   Batch Summary Exporter & Read-Only Wall-to-Wall (W2W) Detail View Renderer
   ----------------------------------------------------------------------------
   Extracted from cycleCount.ts in Phase 1 (Build 203 Code Hygiene) to keep
   shelf barcode resolution, multi-product QR modal rendering, and W2W read-only
   inspection views modular, pure/near-pure, and single-responsibility.
   ============================================================================ */

import { escapeHtml as esc, copyTextToClipboard } from './utils.js';
import { formatNullableQty } from './cycleCountParse.js';
import * as image from './image.js';
import * as search from './search.js';
import * as warehouse from './warehouse.js';
import * as barcodeLib from './barcode.js';

export function resolveShelfProductsForBatch(batch: any, locationName: string) {
  const locNorm = String(locationName || '').trim().toUpperCase();
  if (!batch || !locNorm) return [];
  const matches: any[] = [];
  const seenSkus = new Set<string>();

  // 1) Check W2W detailed aggregate if present
  const det = batch.w2wDetail || null;
  if (det) {
    for (const item of det.skus || []) {
      const locRow = (item.location_data || []).find(
        (lr: CycleLocationRow) => String(lr.location_name || '').trim().toUpperCase() === locNorm
      );
      if (locRow && !seenSkus.has(item.sku)) {
        seenSkus.add(item.sku);
        matches.push({
          sku: item.sku,
          name: item.name,
          barcodes: Array.isArray(item.barcodes) ? item.barcodes : [],
          primaryBarcode: item.primaryBarcode || (item.barcodes && item.barcodes[0]) || '',
          hasValidBarcode: !!item.hasValidBarcode,
          locationName: locRow.location_name,
          systemQty: locRow.qty,
          countedQty: locRow.counted,
          recountQty: locRow.recount_qty,
          imRecountQty: locRow.im_recount_qty,
          discrepancyValue: locRow.discrepancy_value,
        });
      }
    }
    for (const locGroup of det.locations || []) {
      if (String(locGroup.location_name || '').trim().toUpperCase() !== locNorm) continue;
      for (const s of locGroup.skus || []) {
        if (seenSkus.has(s.sku)) continue;
        seenSkus.add(s.sku);
        matches.push({
          sku: s.sku,
          name: s.name,
          barcodes: Array.isArray(s.barcodes) ? s.barcodes : [],
          primaryBarcode: s.primaryBarcode || (s.barcodes && s.barcodes[0]) || '',
          hasValidBarcode: !!s.hasValidBarcode,
          locationName: locGroup.location_name,
          systemQty: s.qty,
          countedQty: s.counted,
          recountQty: null,
          imRecountQty: s.im_recount,
          discrepancyValue: null,
        });
      }
    }
  }

  // 2) Check Cycle Count or hydrated batch.products
  for (const prod of batch.products || []) {
    if (seenSkus.has(prod.sku)) continue;
    const locRow = (prod.locations || []).find(
      (l: CycleLocationRow) => String(l.locationName || '').trim().toUpperCase() === locNorm
    );
    if (locRow) {
      seenSkus.add(prod.sku);
      const bcs = Array.isArray(prod.barcodes) ? prod.barcodes.filter((b: string) => b && b !== prod.sku) : [];
      const validBcs = bcs.length ? bcs : (Array.isArray(prod.barcodes) ? prod.barcodes : []);
      matches.push({
        sku: prod.sku,
        name: prod.name,
        barcodes: validBcs,
        primaryBarcode: validBcs[0] || '',
        hasValidBarcode: validBcs.length > 0,
        locationName: locRow.locationName,
        systemQty: locRow.systemQty,
        countedQty: locRow.portalCount,
        recountQty: locRow.portalRecount,
        imRecountQty: locRow.portalImRecount,
        discrepancyValue: locRow.portalDiscrepancy,
      });
    }
  }

  return matches;
}

function buildShelfQrModalInnerHtml(
  locCode: string,
  matches: any[],
  activeProdIdx: number,
  activeBcIdx: number,
  copyAffordanceHtml: string,
  locBarcodeFmt: 'qr' | 'code128' = 'qr'
): { html: string; activeBc: string } {
  const activeProd = matches[activeProdIdx] || null;
  const activeBc =
    activeProd && activeProd.barcodes && activeProd.barcodes[activeBcIdx]
      ? activeProd.barcodes[activeBcIdx]
      : activeProd
        ? activeProd.primaryBarcode
        : '';

  const fmtToggleLabel = locBarcodeFmt === 'qr' ? 'Switch to Code 128' : 'Switch to QR';
  const fmtBadgeLabel = locBarcodeFmt === 'qr' ? 'QR 2D' : 'CODE 128';

  const choicesHtml =
    matches.length > 0
      ? `<div class="shelf-qr-choices-wrap">
           <div class="shelf-qr-choices-lbl">Products on Shelf ${esc(locCode)} (${matches.length}):</div>
           <div class="shelf-qr-choices-list">
             ${matches
               .map(
                 (m: any, idx: number) => `
               <button type="button" class="shelf-qr-choice-btn ${idx === activeProdIdx ? 'is-active' : ''}" data-shelf-choice-idx="${idx}" data-shelf-prod-idx="${idx}">
                 <span class="shelf-qr-choice-sku">SKU ${esc(m.sku)}</span>
                 <span class="shelf-qr-choice-name">${esc(m.name)}</span>
                 <span class="shelf-qr-choice-qty">Qty: ${esc(formatNullableQty(m.systemQty))}</span>
               </button>
             `
               )
               .join('')}
           </div>
         </div>`
      : '';

  const bcPillsHtml =
    activeProd && activeProd.barcodes && activeProd.barcodes.length > 1
      ? `<div class="shelf-qr-bc-switcher">
           ${activeProd.barcodes
             .map(
               (bc: any, bIdx: any) => `
             <button type="button" class="shelf-qr-bc-pill ${bIdx === activeBcIdx ? 'is-active' : ''}" data-shelf-bc-idx="${bIdx}">
               <span>#${bIdx + 1}</span>
               <span>${esc(bc)}</span>
             </button>
           `
             )
             .join('')}
         </div>`
      : '';

  const html = `
      <div class="act-modal-backdrop" id="cycShelfQrBackdrop" data-close-shelf-qr="1"></div>
      <div class="act-modal-card shelf-qr-modal-card">
        <div class="act-modal-head">
          <div class="act-modal-head-text">
            <h3 class="act-modal-title">Shelf Location & Product Barcode</h3>
            <div class="act-modal-sub">📍 Shelf ${esc(locCode)} &middot; ${matches.length} Matching Product${matches.length === 1 ? '' : 's'}</div>
          </div>
          <div class="cyc-shelf-qr-head-actions">
            <button type="button" class="cyc-loc-fmt-toggle-btn" id="cycLocFmtToggleBtn" title="Toggle Shelf Location Barcode Format (${esc(fmtToggleLabel)})">
              <span>${esc(fmtBadgeLabel)}</span>
            </button>
            <button type="button" class="act-close-btn" id="cycShelfQrCloseBtn" data-close-shelf-qr="1" aria-label="Close">×</button>
          </div>
        </div>
        <div class="act-modal-body shelf-qr-modal-body">
          <div class="shelf-qr-canvas-stage cyc-location-hero-stage" id="cycLocationBarcodeStage">
            <div class="shelf-qr-svg-box" id="cycLocationSvgMount" data-location-code="${esc(locCode)}"></div>
            <div class="shelf-qr-bc-readout cyc-loc-copy-code-pill" data-copy-loc-code="${esc(locCode)}" role="button" tabindex="0" title="Click to copy location code ${esc(locCode)}">
              <span class="cyc-loc-copy-code-val">${esc(locCode)}</span>
              ${copyAffordanceHtml || '<span class="cyc-loc-copy-hint">Copy</span>'}
            </div>
            <div class="cyc-shelf-qr-active-code">Scan shelf location barcode above with Pelican / PDA scanner</div>
          </div>
          ${choicesHtml}
          ${
            activeProd
              ? `
            <div class="shelf-qr-prod-summary">
              <div class="shelf-qr-prod-title" id="cycShelfQrActiveTitle">${esc(activeProd.name)}</div>
              <div class="shelf-qr-prod-meta" id="cycShelfQrActiveCode">SKU: <b>${esc(activeProd.sku)}</b> &middot; Shelf: <b>${esc(locCode)}</b></div>
            </div>
            <div class="shelf-qr-canvas-stage cyc-shelf-prod-barcode-stage">
              ${
                activeBc
                  ? `
                <div class="shelf-qr-svg-box" id="cycShelfQrSvgMount"></div>
                <div class="shelf-qr-bc-readout" data-copy-shelf-bc="${esc(activeBc)}" role="button" tabindex="0" title="Click to copy barcode">
                  <span>${esc(activeBc)}</span>
                  ${copyAffordanceHtml}
                </div>
                ${bcPillsHtml}
              `
                  : `
                <div class="w2w-qr-missing">No valid product barcode available for SKU ${esc(activeProd.sku)}</div>
              `
              }
            </div>
            <div class="w2w-qty-grid shelf-qr-qty-grid">
              <div class="w2w-qty-well">
                <span class="w2w-qty-k">System Qty</span>
                <span class="w2w-qty-v">${esc(formatNullableQty(activeProd.systemQty))}</span>
              </div>
              <div class="w2w-qty-well">
                <span class="w2w-qty-k">Counted</span>
                <span class="w2w-qty-v">${esc(formatNullableQty(activeProd.countedQty))}</span>
              </div>
              <div class="w2w-qty-well">
                <span class="w2w-qty-k">Recount</span>
                <span class="w2w-qty-v">${esc(formatNullableQty(activeProd.recountQty))}</span>
              </div>
              <div class="w2w-qty-well">
                <span class="w2w-qty-k">IM Recount</span>
                <span class="w2w-qty-v">${esc(formatNullableQty(activeProd.imRecountQty))}</span>
              </div>
              <div class="w2w-qty-well">
                <span class="w2w-qty-k">Discrepancy</span>
                <span class="w2w-qty-v">${esc(formatNullableQty(activeProd.discrepancyValue))}</span>
              </div>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `;
  return { html, activeBc };
}

export function exportBatchSummaryText(
  batch: CycleBatchRecord,
  ctx: {
    getBatchProgress: (b: any) => any;
    getLocationDraft: (batchId: string, sku: string, locName: any) => any;
    copyToClipboard: (text: any, label?: any) => void;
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

  const discrepancies: any[] = [];
  const checkedRows: any[] = [];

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
function renderW2WQrBoxHtml(sku: any, barcodes: any, hasValidBarcode: any) {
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
      ${bcList.map((bc: any, idx: number) => `
        <button type="button" class="w2w-bc-pill cyc-br-item ${idx === 0 ? 'is-active' : ''}" data-select-bc-sku="${esc(sku)}" data-select-bc-idx="${idx}" data-select-bc-val="${esc(bc)}" title="Click to copy barcode ${esc(bc)}">${bcList.length > 1 ? `<span class="barcode-slot-index">#${idx + 1}</span> ` : ''}${esc(bc)}</button>
      `).join('')}
    </div>
  `;
}

function renderW2WLiveBreakdownStripHtml(live: any): string {
  if (!live || live.loading) return '';
  const avail = live.available != null ? live.available : (live.locationsTotal != null ? live.locationsTotal : '—');
  const resv = live.reserved != null ? live.reserved : 0;
  const locStr = Array.isArray(live.locations) && live.locations.length
    ? live.locations.map((l: any) => `${esc(l.locationName)}: <strong>${esc(l.qty)}</strong>`).join(' &middot; ')
    : 'Main Shelf';
  return `<div class="cyc-live-breakdown-strip">
    <span>👁 Live DMart: Total <strong>${esc(avail)}</strong></span>
    <span>&middot; Reserved <strong>${esc(resv)}</strong></span>
    <span>&middot; ${locStr}</span>
  </div>`;
}

function renderW2WCardLiveControlsHtml(skuRaw: any, snapTotalRaw: any, liveMap?: Map<string, any>) {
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

function resolveW2WLiveLocWell(locNameRaw: any, snapQtyRaw: any, live: any, hasLive: boolean, singleLoc: boolean) {
  const snapQty = Number.isFinite(Number(snapQtyRaw)) ? Number(snapQtyRaw) : 0;
  let effQty: any = snapQtyRaw;
  if (hasLive && live) {
    const locNorm = String(locNameRaw || '').trim().toUpperCase();
    const liveLocs = Array.isArray(live.locations) ? live.locations : [];
    const matchLoc = liveLocs.find(
      (ll: any) => String((ll && (ll.locationName || ll.location)) || '').trim().toUpperCase() === locNorm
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
  skuRaw: any,
  snapTotalRaw: any,
  shelfLocations: Array<{ locationName: string; snapQty: number }>,
  liveMap?: Map<string, any>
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

export const W2W_PAGE_WINDOW_SIZE = 50;

function prepareW2WDetailContext(
  batch: CycleBatchRecord,
  w2wState: any,
  liveStockBySku?: Map<string, any>
) {
  const det = (batch && batch.w2wDetail) || null;
  const activeTab = w2wState?.w2wTab || w2wState?.w2wActiveTab || 'locations';
  const activeFilter = w2wState?.w2wDiscrepancyFilter || 'all';
  const activeLocStatusFilter = String(w2wState?.w2wLocationStatusFilter || 'ALL').trim().toUpperCase();
  const searchQ = String(w2wState?.w2wSearchQuery || '').trim().toLowerCase();
  const windowLimit = Math.max(W2W_PAGE_WINDOW_SIZE, Number(w2wState?.w2wRenderLimit) || W2W_PAGE_WINDOW_SIZE);
  const liveDiffOnly = Boolean(w2wState?.w2wLiveDiffOnly);

  if (!det) {
    return {
      det: null,
      activeTab,
      activeFilter,
      activeLocStatusFilter,
      searchQ,
      windowLimit,
      liveDiffOnly,
      liveDiffCount: 0,
      locLevelCount: 0,
      totalStockCount: 0,
      locStatusCounts: { ALL: 0, UNASSIGNED: 0, IN_PROGRESS: 0, COMPLETED: 0 },
      skuSnapTotalMap: new Map<string, number>(),
      skusForFilter: [] as any[],
      locationsList: [] as any[],
      recountsList: [] as any[],
      rawRecountsList: [] as any[],
      totalServerSkus: 0,
      loadedServerSkus: 0,
      hasMoreServerSkus: false,
      totalAllServerLocs: 0,
      totalServerLocs: 0,
      loadedServerLocs: 0,
      hasMoreServerLocs: false,
    };
  }

  const rawSkusForFilter = (det.skusByFilter && det.skusByFilter[activeFilter]) || det.skus || [];
  const rawAllSkus = det.skus || [];
  const locLevelCount = det.skusByFilter && det.skusByFilter.location_level ? det.skusByFilter.location_level.length : 0;
  const totalStockCount = det.skusByFilter && det.skusByFilter.total_stock ? det.skusByFilter.total_stock.length : 0;
  const rawLocationsList = det.locations || [];
  const rawRecountsList = det.recounts || [];

  const skuSnapTotalMap = new Map<string, number>();
  for (const item of rawAllSkus) {
    const skuKey = String((item && item.sku) || '').trim();
    if (!skuKey) continue;
    const sum = (item.location_data || []).reduce(
      (acc: number, lr: any) => acc + Math.max(0, Number((lr && lr.qty) || 0)),
      0
    );
    skuSnapTotalMap.set(skuKey, Number(sum.toFixed(3)));
  }
  const locSumBySku = new Map<string, number>();
  for (const loc of rawLocationsList) {
    for (const s of (loc && loc.skus) || []) {
      const skuKey = String((s && s.sku) || '').trim();
      if (!skuKey) continue;
      const cur = locSumBySku.get(skuKey) || 0;
      locSumBySku.set(skuKey, Number((cur + Math.max(0, Number(s.qty || 0))).toFixed(3)));
    }
  }
  for (const [skuKey, locSum] of locSumBySku.entries()) {
    if (!skuSnapTotalMap.has(skuKey) || (skuSnapTotalMap.get(skuKey) === 0 && locSum > 0)) {
      skuSnapTotalMap.set(skuKey, locSum);
    }
  }
  if (Array.isArray(batch.products)) {
    for (const p of batch.products) {
      const skuKey = String((p && p.sku) || '').trim();
      if (skuKey && !skuSnapTotalMap.has(skuKey)) {
        skuSnapTotalMap.set(skuKey, Number((p as any).totalSystemQty || 0));
      }
    }
  }

  const localLocCounts: Record<string, number> = {
    ALL: rawLocationsList.length,
    UNASSIGNED: 0,
    IN_PROGRESS: 0,
    COMPLETED: 0,
  };
  for (const loc of rawLocationsList) {
    const st = String(loc && loc.status ? loc.status : '').trim().toUpperCase();
    if (st === 'UNASSIGNED') localLocCounts.UNASSIGNED += 1;
    else if (st === 'IN_PROGRESS') localLocCounts.IN_PROGRESS += 1;
    else if (st === 'COMPLETED') localLocCounts.COMPLETED += 1;
  }
  const serverTotals = det.locationStatusTotals || {};
  const locStatusCounts: Record<string, number> = {
    ALL: Math.max(Number(serverTotals.ALL || 0), localLocCounts.ALL),
    UNASSIGNED: Math.max(Number(serverTotals.UNASSIGNED || 0), localLocCounts.UNASSIGNED),
    IN_PROGRESS: Math.max(Number(serverTotals.IN_PROGRESS || 0), localLocCounts.IN_PROGRESS),
    COMPLETED: Math.max(Number(serverTotals.COMPLETED || 0), localLocCounts.COMPLETED),
  };

  const matchesSearch = (skuStr: string, nameStr: string, barcodes: string[], locs: string[]) => {
    if (!searchQ) return true;
    if (skuStr && skuStr.toLowerCase().includes(searchQ)) return true;
    if (nameStr && nameStr.toLowerCase().includes(searchQ)) return true;
    for (const bc of barcodes) {
      const b = String(bc || '').toLowerCase();
      if (b.includes(searchQ) || (searchQ.length === 6 && b.endsWith(searchQ))) return true;
    }
    for (const lc of locs) {
      if (String(lc || '').toLowerCase().includes(searchQ)) return true;
    }
    return false;
  };

  const searchFilteredSkus = rawSkusForFilter.filter((item: any) =>
    matchesSearch(
      String(item.sku || ''),
      String(item.name || ''),
      Array.isArray(item.barcodes) ? item.barcodes : [],
      Array.isArray(item.location_data) ? item.location_data.map((l: any) => l.location_name) : []
    )
  );

  const isSkuItemLiveDiscrepant = (item: any) => {
    const skuKey = String((item && item.sku) || '').trim();
    const locDataArr = Array.isArray(item?.location_data) ? item.location_data : [];
    const snapTotal = skuSnapTotalMap.has(skuKey)
      ? Number(skuSnapTotalMap.get(skuKey))
      : locDataArr.reduce((acc: number, lr: any) => acc + Math.max(0, Number(lr.qty || 0)), 0);
    const shelfLocs = locDataArr.map((lr: any) => ({
      locationName: String(lr.location_name || ''),
      snapQty: Number(lr.qty || 0),
    }));
    return hasW2WLiveDiscrepancy(skuKey, snapTotal, shelfLocs, liveStockBySku);
  };

  const skusForFilter = liveDiffOnly
    ? searchFilteredSkus.filter(isSkuItemLiveDiscrepant)
    : searchFilteredSkus;

  const statusBucketLocs =
    activeLocStatusFilter !== 'ALL' &&
    det.locationsByStatus &&
    Array.isArray(det.locationsByStatus[activeLocStatusFilter]) &&
    det.locationsByStatus[activeLocStatusFilter].length > 0
      ? det.locationsByStatus[activeLocStatusFilter]
      : rawLocationsList;

  const searchFilteredLocations = statusBucketLocs.filter((loc: any) => {
    if (activeLocStatusFilter !== 'ALL' && String(loc.status || '').trim().toUpperCase() !== activeLocStatusFilter) {
      return false;
    }
    if (!searchQ) return true;
    if (String(loc.location_name || '').toLowerCase().includes(searchQ)) return true;
    if (String(loc.picker_name || '').toLowerCase().includes(searchQ)) return true;
    return (loc.skus || []).some((s: any) =>
      matchesSearch(String(s.sku || ''), String(s.name || ''), Array.isArray(s.barcodes) ? s.barcodes : [], [loc.location_name])
    );
  });

  const isLocSkuLiveDiscrepant = (locName: any, s: any) => {
    const skuKey = String((s && s.sku) || '').trim();
    const skuSnapTotal = skuSnapTotalMap.has(skuKey)
      ? Number(skuSnapTotalMap.get(skuKey))
      : Number.isFinite(Number(s?.qty))
        ? Number(s.qty)
        : 0;
    return hasW2WLiveDiscrepancy(
      skuKey,
      skuSnapTotal,
      [{ locationName: String(locName || ''), snapQty: Number(s?.qty || 0) }],
      liveStockBySku
    );
  };

  const locationsList = liveDiffOnly
    ? searchFilteredLocations
        .map((loc: any) => {
          const matchingSkus = (loc.skus || []).filter((s: any) => isLocSkuLiveDiscrepant(loc.location_name, s));
          return matchingSkus.length > 0 ? { ...loc, skus: matchingSkus } : null;
        })
        .filter(Boolean)
    : searchFilteredLocations;

  const discrepantSkuSet = new Set<string>();
  if (activeTab === 'products') {
    for (const item of searchFilteredSkus) {
      if (isSkuItemLiveDiscrepant(item)) discrepantSkuSet.add(String(item.sku || '').trim());
    }
  } else {
    for (const loc of searchFilteredLocations) {
      for (const s of loc.skus || []) {
        if (isLocSkuLiveDiscrepant(loc.location_name, s)) {
          discrepantSkuSet.add(String(s.sku || '').trim());
        }
      }
    }
    for (const item of searchFilteredSkus) {
      if (isSkuItemLiveDiscrepant(item)) discrepantSkuSet.add(String(item.sku || '').trim());
    }
  }
  const liveDiffCount = discrepantSkuSet.size;

  const recountsList = rawRecountsList.filter((rec: any) => {
    if (!searchQ) return true;
    if (String(rec.recount_id || '').toLowerCase().includes(searchQ)) return true;
    if (String(rec.picker_name || '').toLowerCase().includes(searchQ)) return true;
    return (rec.products || []).some((p: any) =>
      matchesSearch(String(p.sku || ''), String(p.name || ''), Array.isArray(p.barcodes) ? p.barcodes : [], [p.location_name])
    );
  });

  const skuPag = det.skusPagination || {
    total_items: Number(batch.skuCount || rawAllSkus.length),
    loaded_items: rawAllSkus.length,
    total_pages: 1,
    loaded_pages: 1,
    has_more: false,
  };
  const baseLocPag = det.locationsPagination || {
    total_items: Number(batch.totalLocationsCount || rawLocationsList.length),
    loaded_items: rawLocationsList.length,
    total_pages: 1,
    loaded_pages: 1,
    has_more: false,
  };
  const locPag =
    activeLocStatusFilter !== 'ALL' &&
    det.locationsPaginationByStatus &&
    det.locationsPaginationByStatus[activeLocStatusFilter] &&
    Number(det.locationsPaginationByStatus[activeLocStatusFilter].total_items || 0) > 0
      ? det.locationsPaginationByStatus[activeLocStatusFilter]
      : baseLocPag;

  const totalServerSkus = Math.max(Number(skuPag.total_items || 0), Number(batch.skuCount || 0), rawAllSkus.length);
  const loadedServerSkus = rawAllSkus.length;
  const hasMoreServerSkus = Boolean(skuPag.has_more || loadedServerSkus < totalServerSkus);

  const totalAllServerLocs = Math.max(Number(baseLocPag.total_items || 0), Number(batch.totalLocationsCount || 0), rawLocationsList.length);
  const totalServerLocs =
    activeLocStatusFilter === 'ALL'
      ? totalAllServerLocs
      : Math.max(Number(locPag.total_items || 0), locStatusCounts[activeLocStatusFilter] || 0, statusBucketLocs.length);
  const loadedServerLocs = activeLocStatusFilter === 'ALL' ? rawLocationsList.length : statusBucketLocs.length;
  const hasMoreServerLocs = Boolean(locPag.has_more || loadedServerLocs < totalServerLocs);

  return {
    det,
    activeTab,
    activeFilter,
    activeLocStatusFilter,
    searchQ,
    windowLimit,
    liveDiffOnly,
    liveDiffCount,
    locLevelCount,
    totalStockCount,
    locStatusCounts,
    skuSnapTotalMap,
    skusForFilter,
    locationsList,
    recountsList,
    rawRecountsList,
    totalServerSkus,
    loadedServerSkus,
    hasMoreServerSkus,
    totalAllServerLocs,
    totalServerLocs,
    loadedServerLocs,
    hasMoreServerLocs,
  };
}

function renderW2WProductTabCardHtml(
  item: W2WSkuItemRaw & { barcodes?: string[]; hasValidBarcode?: boolean },
  skuSnapTotalMap: Map<string, number>,
  liveStockBySku?: Map<string, any>
): string {
  const locDataArr = Array.isArray(item.location_data) ? item.location_data : [];
  const skuKey = String(item.sku || '').trim();
  const snapTotal = skuSnapTotalMap.has(skuKey)
    ? Number(skuSnapTotalMap.get(skuKey))
    : locDataArr.reduce((acc: number, lr: any) => acc + Math.max(0, Number(lr.qty || 0)), 0);
  const liveCtrl = renderW2WCardLiveControlsHtml(item.sku, snapTotal, liveStockBySku);
  const singleLoc = locDataArr.length === 1;
  const thumbResolved = image.resolveProductThumbnail(
    { sku: item.sku, barcodes: item.barcodes, image: item.image_url },
    { getDmartImage: (k: string) => (search.getDmartImage && search.getDmartImage(k)) || '' }
  );

  const locRowsHtml = locDataArr.map((lr: W2WSkuLocationRow) => {
    const dv = lr.discrepancy_value;
    const dvClass = dv == null ? 'is-null' : (dv > 0 ? 'is-surplus' : (dv < 0 ? 'is-shortage' : ''));
    const well = resolveW2WLiveLocWell(lr.location_name, lr.qty, liveCtrl.live, liveCtrl.hasLive, singleLoc);
    return `
      <div class="w2w-loc-subcard">
        <div class="w2w-loc-subcard-head">
          <button type="button" class="w2w-shelf-qr-btn" data-shelf-qr="${esc(lr.location_name)}" data-open-shelf-qr="${esc(lr.location_name)}" data-shelf-sku="${esc(item.sku)}" title="Click to open Shelf Location Barcode ${esc(lr.location_name)}">
            <span>📍 Shelf: ${esc(lr.location_name)}</span>
            <span class="w2w-shelf-qr-hint">Barcode ↗</span>
          </button>
          <span class="w2w-loc-subcard-meta">
            Date: ${esc(lr.date || '—')} &middot; Expiry: ${esc(lr.expiry_dates ? JSON.stringify(lr.expiry_dates) : '—')}
          </span>
        </div>
        <div class="w2w-qty-grid">
          <div class="w2w-qty-well cyc-loc-sys-qty ${well.wellLiveCls}" data-live-loc-box="${esc(lr.location_name)}" data-snap-qty="${well.snapQty}">
            <span class="w2w-qty-k cyc-sys-lbl">${well.label}</span>
            <span class="w2w-qty-v cyc-sys-val ${well.effQty == null ? 'is-null' : ''}">${esc(formatNullableQty(well.effQty))}</span>
          </div>
          <div class="w2w-qty-well">
            <span class="w2w-qty-k">Counted (counted)</span>
            <span class="w2w-qty-v ${lr.counted == null ? 'is-null' : ''}">${esc(formatNullableQty(lr.counted))}</span>
          </div>
          <div class="w2w-qty-well">
            <span class="w2w-qty-k">Recount (recount_qty)</span>
            <span class="w2w-qty-v ${lr.recount_qty == null ? 'is-null' : ''}">${esc(formatNullableQty(lr.recount_qty))}</span>
          </div>
          <div class="w2w-qty-well">
            <span class="w2w-qty-k">IM Recount (im_recount_qty)</span>
            <span class="w2w-qty-v ${lr.im_recount_qty == null ? 'is-null' : ''}">${esc(formatNullableQty(lr.im_recount_qty))}</span>
          </div>
          <div class="w2w-qty-well">
            <span class="w2w-qty-k">Discrepancy Value</span>
            <span class="w2w-qty-v ${dvClass}">${esc(formatNullableQty(lr.discrepancy_value))} ${lr.discrepancy_text ? `(${esc(lr.discrepancy_text)})` : ''}</span>
          </div>
          <div class="w2w-qty-well">
            <span class="w2w-qty-k">Adjusted Delta</span>
            <span class="w2w-qty-v ${lr.adjusted_stock_delta == null ? 'is-null' : ''}">${esc(formatNullableQty(lr.adjusted_stock_delta))}</span>
          </div>
        </div>
        ${lr.discrepancies ? `
          <div class="w2w-loc-notes-row">
            <span>Damaged Items: <strong>${esc(formatNullableQty(lr.discrepancies.damaged_items))}</strong></span>
            <span>Expired Items: <strong>${esc(formatNullableQty(lr.discrepancies.expired_items))}</strong></span>
            <span>Other Notes: <strong>${esc(lr.discrepancies.other_notes || '—')}</strong></span>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');

  return `
    <article class="w2w-prod-card cyc-item-card" data-sku="${esc(item.sku)}" data-w2w-sku="${esc(item.sku)}">
      ${renderW2WQrBoxHtml(item.sku, item.barcodes, item.hasValidBarcode)}
      <div>
        <div class="w2w-prod-row">
          <div class="w2w-prod-main">
            <img src="${esc(thumbResolved.primarySrc)}" data-fallbacks="${esc(thumbResolved.fallbackQueue.join('|'))}" data-zoom-src="${esc(thumbResolved.primarySrc)}" alt="" class="w2w-prod-thumb" loading="lazy" decoding="async" title="Click to enlarge product image">
            <div>
              <h3 class="w2w-prod-title">${esc(item.name)}</h3>
              <div class="w2w-prod-badges">
                <button type="button" class="w2w-badge-sku" data-copy-sku="${esc(item.sku)}" title="Click to copy SKU ${esc(item.sku)}">SKU: ${esc(item.sku)}</button>
                <span class="w2w-badge-neutral">Weighted: ${item.is_weighted ? 'Yes' : 'No'}</span>
                <span class="w2w-badge-neutral">Loc-Only Adj: ${item.enable_location_only_adjustment ? 'Enabled' : 'Disabled'}</span>
              </div>
            </div>
          </div>
          <div class="w2w-prod-actions">
            ${liveCtrl.pillsHtml}
            <button type="button" class="w2w-shelf-qr-btn" data-open-picker-sku="${esc(item.sku)}" title="Open SKU ${esc(item.sku)} in Main Picker / DMart Live">Picker / Adjust ↗</button>
            <span class="w2w-readonly-pill">Read-Only</span>
          </div>
        </div>
        ${liveCtrl.breakdownSlotHtml}
        ${locRowsHtml}
      </div>
    </article>
  `;
}

function renderW2WLocationTabSectionHtml(
  loc: W2WLocationItemRaw,
  skuSnapTotalMap: Map<string, number>,
  liveStockBySku?: Map<string, any>
): string {
  return `
    <section class="w2w-section-card" data-w2w-location="${esc(loc.location_name)}">
      <div class="w2w-section-head">
        <div class="w2w-section-badges">
          <button type="button" class="w2w-shelf-qr-btn" data-shelf-qr="${esc(loc.location_name)}" data-open-shelf-qr="${esc(loc.location_name)}" title="Click to open Shelf Location Barcode ${esc(loc.location_name)}">
            <span>📍 Shelf: ${esc(loc.location_name)}</span>
            <span class="w2w-shelf-qr-hint">View Shelf Barcode (${(loc.skus || []).length}) ↗</span>
          </button>
          <span class="w2w-section-stat">Status: <strong>${esc(loc.status || '—')}</strong></span>
          <span class="w2w-section-stat">Batch Status: <strong>${esc(loc.batch_status || '—')}</strong></span>
          <span class="w2w-section-stat">Picker: <strong>${esc(loc.picker_name || 'Unassigned')}</strong></span>
        </div>
        <span class="w2w-section-count">${(loc.skus || []).length} SKUs</span>
      </div>
      ${(loc.skus || []).map((s: any) => {
        const skuKey = String(s.sku || '').trim();
        const skuSnapTotal = skuSnapTotalMap.has(skuKey)
          ? Number(skuSnapTotalMap.get(skuKey))
          : Number.isFinite(Number(s.qty))
            ? Number(s.qty)
            : 0;
        const liveCtrl = renderW2WCardLiveControlsHtml(s.sku, skuSnapTotal, liveStockBySku);
        const well = resolveW2WLiveLocWell(loc.location_name, s.qty, liveCtrl.live, liveCtrl.hasLive, true);
        const thumbResolved = image.resolveProductThumbnail(
          { sku: s.sku, barcodes: s.barcodes, image: s.image_url },
          { getDmartImage: (k: string) => (search.getDmartImage && search.getDmartImage(k)) || '' }
        );
        return `
          <article class="w2w-prod-card cyc-item-card" data-sku="${esc(s.sku)}" data-w2w-sku="${esc(s.sku)}">
            ${renderW2WQrBoxHtml(s.sku, s.barcodes, s.hasValidBarcode)}
            <div>
              <div class="w2w-prod-row">
                <div class="w2w-prod-main">
                  <img src="${esc(thumbResolved.primarySrc)}" data-fallbacks="${esc(thumbResolved.fallbackQueue.join('|'))}" data-zoom-src="${esc(thumbResolved.primarySrc)}" alt="" class="w2w-prod-thumb-sm" loading="lazy" decoding="async" title="Click to enlarge product image">
                  <div>
                    <h4 class="w2w-prod-title-sm">${esc(s.name)}</h4>
                    <div class="w2w-prod-submeta">
                      <button type="button" class="w2w-badge-sku" data-copy-sku="${esc(s.sku)}" title="Click to copy SKU ${esc(s.sku)}">SKU: ${esc(s.sku)}</button> &middot; Weighted: ${s.is_weighted ? 'Yes' : 'No'} &middot; Last Activity: ${esc(s.last_activity_at || '—')}
                    </div>
                  </div>
                </div>
                <div class="w2w-prod-actions">
                  ${liveCtrl.pillsHtml}
                  <button type="button" class="w2w-shelf-qr-btn" data-open-picker-sku="${esc(s.sku)}" title="Open SKU ${esc(s.sku)} in Main Picker / DMart Live">Picker / Adjust ↗</button>
                </div>
              </div>
              ${liveCtrl.breakdownSlotHtml}
              <div class="w2w-qty-grid">
                <div class="w2w-qty-well cyc-loc-sys-qty ${well.wellLiveCls}" data-live-loc-box="${esc(loc.location_name)}" data-snap-qty="${well.snapQty}">
                  <span class="w2w-qty-k cyc-sys-lbl">${well.label}</span>
                  <span class="w2w-qty-v cyc-sys-val ${well.effQty == null ? 'is-null' : ''}">${esc(formatNullableQty(well.effQty))}</span>
                </div>
                <div class="w2w-qty-well">
                  <span class="w2w-qty-k">Counted (counted)</span>
                  <span class="w2w-qty-v ${s.counted == null ? 'is-null' : ''}">${esc(formatNullableQty(s.counted))}</span>
                </div>
                <div class="w2w-qty-well">
                  <span class="w2w-qty-k">IM Recount (im_recount)</span>
                  <span class="w2w-qty-v ${s.im_recount == null ? 'is-null' : ''}">${esc(formatNullableQty(s.im_recount))}</span>
                </div>
                <div class="w2w-qty-well">
                  <span class="w2w-qty-k">Discrepancy Details</span>
                  <span class="w2w-qty-v w2w-qty-v--note">${esc(s.discrepancy_details || '—')}</span>
                </div>
              </div>
            </div>
          </article>
        `;
      }).join('')}
    </section>
  `;
}

export function renderW2WIncrementalSliceHtml(
  batch: CycleBatchRecord,
  w2wState: any,
  startIndex: number,
  endIndex: number,
  liveStockBySku?: Map<string, any>
): {
  sliceHtml: string;
  renderedCount: number;
  totalLocalFiltered: number;
  remainingLocal: number;
  hasMoreServer: boolean;
  totalServer: number;
  section: 'skus' | 'locations';
  liveDiffCount: number;
} {
  const ctx = prepareW2WDetailContext(batch, w2wState, liveStockBySku);
  if (ctx.activeTab === 'products') {
    const totalLocalFiltered = ctx.skusForFilter.length;
    const safeStart = Math.max(0, Math.min(startIndex, totalLocalFiltered));
    const safeEnd = Math.max(safeStart, Math.min(endIndex, totalLocalFiltered));
    const sliceHtml = ctx.skusForFilter
      .slice(safeStart, safeEnd)
      .map((item: any) => renderW2WProductTabCardHtml(item, ctx.skuSnapTotalMap, liveStockBySku))
      .join('');
    const renderedCount = safeEnd;
    const remainingLocal = Math.max(0, totalLocalFiltered - renderedCount);
    return {
      sliceHtml,
      renderedCount,
      totalLocalFiltered,
      remainingLocal,
      hasMoreServer: ctx.hasMoreServerSkus,
      totalServer: ctx.totalServerSkus,
      section: 'skus',
      liveDiffCount: ctx.liveDiffCount,
    };
  }

  const totalLocalFiltered = ctx.locationsList.length;
  const safeStart = Math.max(0, Math.min(startIndex, totalLocalFiltered));
  const safeEnd = Math.max(safeStart, Math.min(endIndex, totalLocalFiltered));
  const sliceHtml = ctx.locationsList
    .slice(safeStart, safeEnd)
    .map((loc: any) => renderW2WLocationTabSectionHtml(loc, ctx.skuSnapTotalMap, liveStockBySku))
    .join('');
  const renderedCount = safeEnd;
  const remainingLocal = Math.max(0, totalLocalFiltered - renderedCount);
  return {
    sliceHtml,
    renderedCount,
    totalLocalFiltered,
    remainingLocal,
    hasMoreServer: ctx.hasMoreServerLocs,
    totalServer: ctx.totalServerLocs,
    section: 'locations',
    liveDiffCount: ctx.liveDiffCount,
  };
}

export function collectW2WVisibleSkusForLiveEye(
  batch: any,
  w2wState: any,
  liveStockBySku?: Map<string, any>
): Array<{ sku: string; id: string | null }> {
  if (!batch) return [];
  const det = batch.w2wDetail || null;
  if (!det) {
    return Array.isArray(batch.products)
      ? batch.products.map((p: any) => ({ sku: String(p.sku || ''), id: p.id || null })).filter((x: any) => x.sku)
      : [];
  }
  const ctx = prepareW2WDetailContext(batch, w2wState, liveStockBySku);
  const seen = new Set<string>();
  const out: Array<{ sku: string; id: string | null }> = [];
  const pushSku = (skuVal: any) => {
    const s = String(skuVal || '').trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push({ sku: s, id: null });
  };

  if (ctx.activeTab === 'locations') {
    for (const loc of ctx.locationsList.slice(0, ctx.windowLimit)) {
      for (const s of loc.skus || []) pushSku(s.sku);
    }
  } else if (ctx.activeTab === 'recounts') {
    for (const rec of ctx.recountsList) {
      for (const p of rec.products || []) pushSku(p.sku);
    }
  } else {
    for (const it of ctx.skusForFilter.slice(0, ctx.windowLimit)) {
      pushSku(it.sku);
    }
  }

  if (!out.length && !ctx.liveDiffOnly) {
    for (const it of (det.skus || []).slice(0, ctx.windowLimit)) pushSku(it.sku);
  }
  return out;
}

export function renderW2WReadOnlyDetailHtml(
  batch: CycleBatchRecord,
  w2wState: any,
  liveStockBySku?: Map<string, any>
) {
  const det = batch.w2wDetail || null;
  const prov = (det && det.provenance) || w2wState.w2wProvenance || 'live';
  const provLabel = prov === 'cached' ? 'Cached Snapshot' : 'Live Portal BFF';

  if (w2wState.w2wDetailLoading && !det) {
    return `
      <div class="w2w-detail-header-card">
        <div class="cyc-detail-bar-top">
          <button type="button" class="cyc-back-batches-btn" id="cycBackToBatchesBtn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m15 18-6-6 6-6"/></svg>
            <span>All W2W Tasks</span>
          </button>
          <span class="w2w-readonly-pill">Read-Only W2W Inspection</span>
        </div>
        <div class="cyc-empty-card">
          <div class="cyc-spinner-lg"></div>
          <h3>Loading W2W Task Details via Direct Extension BFF…</h3>
          <p>Fetching all pages of SKU details, shelf locations, and recount history for Task #${esc(batch.cycleReference)} (${esc(batch.referenceName || 'Test')}).</p>
        </div>
      </div>
    `;
  }

  if (!det) {
    return `
      <div class="w2w-detail-header-card">
        <div class="cyc-detail-bar-top">
          <button type="button" class="cyc-back-batches-btn" id="cycBackToBatchesBtn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m15 18-6-6 6-6"/></svg>
            <span>All W2W Tasks</span>
          </button>
          <span class="w2w-readonly-pill">Read-Only W2W Inspection</span>
        </div>
        <div class="cyc-empty-card">
          <h3>W2W Task Detail Unavailable</h3>
          <p>${esc(w2wState.w2wDetailError || 'Connect the DMart Bridge extension with an active Talabat Portal session and click Retry.')}</p>
          <div class="cyc-empty-actions">
            <button type="button" class="cyc-btn-primary" id="w2wRetryDetailBtn">Retry Direct BFF Fetch</button>
          </div>
        </div>
      </div>
    `;
  }

  const ctx = prepareW2WDetailContext(batch, w2wState, liveStockBySku);
  const {
    activeTab,
    activeFilter,
    activeLocStatusFilter,
    searchQ,
    windowLimit,
    liveDiffOnly,
    liveDiffCount,
    locLevelCount,
    totalStockCount,
    locStatusCounts,
    skusForFilter,
    locationsList,
    recountsList,
    rawRecountsList,
    totalServerSkus,
    loadedServerSkus,
    hasMoreServerSkus,
    totalAllServerLocs,
    totalServerLocs,
    loadedServerLocs,
    hasMoreServerLocs,
  } = ctx;

  let tabBodyHtml = '';
  let windowFooterHtml = '';

  if (activeTab === 'products') {
    if (!skusForFilter.length) {
      tabBodyHtml = `
        <div class="cyc-empty-card">
          <h3>0 Products Match Filter (${esc(liveDiffOnly ? 'Live Diff Only' : activeFilter)})</h3>
          <p>${liveDiffOnly ? 'No live stock discrepancies found among checked SKUs. Run "Live Check All" or click the Live Eye on items to compare Live DMart Stock vs W2W Snapshot.' : 'No loaded SKUs matched your filter criteria.'}</p>
        </div>
      `;
    } else {
      const sliceRes = renderW2WIncrementalSliceHtml(batch, w2wState, 0, windowLimit, liveStockBySku);
      tabBodyHtml = sliceRes.sliceHtml;
      const remainingLocalSkus = sliceRes.remainingLocal;
      if (remainingLocalSkus > 0 || hasMoreServerSkus) {
        windowFooterHtml = `
          <div class="w2w-window-footer" id="w2wScrollSentinel" data-w2w-sentinel-section="skus" data-w2w-remaining-local="${remainingLocalSkus}" data-w2w-has-more-server="${hasMoreServerSkus ? '1' : '0'}">
            <span class="w2w-window-meta">Rendering ${sliceRes.renderedCount.toLocaleString()} of ${skusForFilter.length.toLocaleString()} loaded SKUs (Server Total: ${totalServerSkus.toLocaleString()})</span>
            <div class="w2w-window-actions">
              ${remainingLocalSkus > 0 ? `<button type="button" class="cyc-action-btn" data-w2w-expand-window="100">Show Next ${Math.min(100, remainingLocalSkus)} Loaded SKUs</button>` : ''}
              ${hasMoreServerSkus ? `<button type="button" class="cyc-action-btn w2w-load-more-btn" data-w2w-load-more="250" data-w2w-section="skus" ${w2wState.w2wLoadingMore ? 'disabled' : ''}>${w2wState.w2wLoadingMore ? 'Auto-Syncing Next Wave…' : 'Load Next 250 SKUs'}</button>` : ''}
            </div>
          </div>
        `;
      }
    }
  } else if (activeTab === 'locations') {
    if (!locationsList.length) {
      tabBodyHtml = `
        <div class="cyc-empty-card">
          <h3>0 Locations Match Filter (${esc(liveDiffOnly ? 'Live Diff Only' : activeLocStatusFilter)})</h3>
          <p>${liveDiffOnly ? 'No live stock discrepancies found on loaded shelf locations. Run "Live Check All" or click the Live Eye on items to compare Live DMart Stock vs W2W Snapshot.' : (hasMoreServerLocs ? `No loaded locations match ${esc(activeLocStatusFilter)} yet — click "Load Next 250 Locations" above to fetch more pages.` : 'No shelf locations matched your filter criteria.')}</p>
        </div>
      `;
    } else {
      const sliceRes = renderW2WIncrementalSliceHtml(batch, w2wState, 0, windowLimit, liveStockBySku);
      tabBodyHtml = sliceRes.sliceHtml;
      const remainingLocalLocs = sliceRes.remainingLocal;
      if (remainingLocalLocs > 0 || hasMoreServerLocs) {
        windowFooterHtml = `
          <div class="w2w-window-footer" id="w2wScrollSentinel" data-w2w-sentinel-section="locations" data-w2w-remaining-local="${remainingLocalLocs}" data-w2w-has-more-server="${hasMoreServerLocs ? '1' : '0'}">
            <span class="w2w-window-meta">Rendering ${sliceRes.renderedCount.toLocaleString()} of ${locationsList.length.toLocaleString()} loaded Locations (Server Total: ${totalServerLocs.toLocaleString()})</span>
            <div class="w2w-window-actions">
              ${remainingLocalLocs > 0 ? `<button type="button" class="cyc-action-btn" data-w2w-expand-window="100">Show Next ${Math.min(100, remainingLocalLocs)} Loaded Locations</button>` : ''}
              ${hasMoreServerLocs ? `<button type="button" class="cyc-action-btn w2w-load-more-btn" data-w2w-load-more="250" data-w2w-section="locations" ${w2wState.w2wLoadingMore ? 'disabled' : ''}>${w2wState.w2wLoadingMore ? 'Auto-Syncing Next Wave…' : 'Load Next 250 Locations'}</button>` : ''}
            </div>
          </div>
        `;
      }
    }
  } else {
    if (!recountsList.length) {
      tabBodyHtml = `
        <div class="cyc-empty-card">
          <h3>0 Recount Batches Found</h3>
          <p>No recount batches matched your search criteria.</p>
        </div>
      `;
    } else {
      tabBodyHtml = recountsList.map((rec: W2WRecountItemRaw) => `
        <section class="w2w-section-card">
          <div class="w2w-section-head">
            <div class="w2w-section-badges">
              <span class="w2w-recount-tag">
                Recount #${esc(rec.recount_id)}
              </span>
              <span class="w2w-batch-id-text">Batch ID: ${esc(rec.batch_id)}</span>
              <span class="w2w-section-stat">Status: <strong>${esc(rec.status || '—')}</strong></span>
              <span class="w2w-section-stat">Batch Status: <strong>${esc(rec.batch_status || '—')}</strong></span>
              <span class="w2w-section-stat">Picker: <strong>${esc(rec.picker_name || '—')}</strong></span>
            </div>
            <span class="w2w-section-count">${(rec.products || []).length} Products</span>
          </div>
          ${(rec.products || []).map((p: any) => {
            const liveCtrl = renderW2WCardLiveControlsHtml(p.sku, p.total_stock, liveStockBySku);
            const well = resolveW2WLiveLocWell(p.location_name, p.total_stock, liveCtrl.live, liveCtrl.hasLive, true);
            const thumbResolved = image.resolveProductThumbnail(
              { sku: p.sku, barcodes: p.barcodes, image: p.image_url },
              { getDmartImage: (k: string) => (search.getDmartImage && search.getDmartImage(k)) || '' }
            );
            return `
              <article class="w2w-prod-card cyc-item-card" data-sku="${esc(p.sku)}" data-w2w-sku="${esc(p.sku)}">
                ${renderW2WQrBoxHtml(p.sku, p.barcodes, p.hasValidBarcode)}
                <div>
                  <div class="w2w-prod-row">
                    <div class="w2w-prod-main">
                      <img src="${esc(thumbResolved.primarySrc)}" data-fallbacks="${esc(thumbResolved.fallbackQueue.join('|'))}" data-zoom-src="${esc(thumbResolved.primarySrc)}" alt="" class="w2w-prod-thumb-sm" loading="lazy" decoding="async" title="Click to enlarge product image">
                      <div>
                        <h4 class="w2w-prod-title-sm">${esc(p.name)}</h4>
                        <div class="w2w-prod-submeta">
                          <button type="button" class="w2w-badge-sku" data-copy-sku="${esc(p.sku)}" title="Click to copy SKU ${esc(p.sku)}">SKU: ${esc(p.sku)}</button> &middot; <button type="button" class="w2w-shelf-qr-btn is-inline" data-shelf-qr="${esc(p.location_name)}" data-open-shelf-qr="${esc(p.location_name)}" data-shelf-sku="${esc(p.sku)}" title="Open Shelf Barcode for ${esc(p.location_name)}">📍 ${esc(p.location_name)} (Barcode)</button> &middot; Date: ${esc(p.date || '—')}
                        </div>
                      </div>
                    </div>
                    <div class="w2w-prod-actions">
                      ${liveCtrl.pillsHtml}
                      <button type="button" class="w2w-shelf-qr-btn" data-open-picker-sku="${esc(p.sku)}" title="Open SKU ${esc(p.sku)} in Main Picker / DMart Live">Picker / Adjust ↗</button>
                    </div>
                  </div>
                  ${liveCtrl.breakdownSlotHtml}
                  <div class="w2w-qty-grid">
                    <div class="w2w-qty-well cyc-loc-sys-qty ${well.wellLiveCls}" data-live-loc-box="${esc(p.location_name)}" data-snap-qty="${well.snapQty}">
                      <span class="w2w-qty-k cyc-sys-lbl">${liveCtrl.hasLive ? 'Live Qty' : 'Total Stock (total_stock)'}</span>
                      <span class="w2w-qty-v cyc-sys-val ${well.effQty == null ? 'is-null' : ''}">${esc(formatNullableQty(well.effQty))}</span>
                    </div>
                    <div class="w2w-qty-well">
                      <span class="w2w-qty-k">Counted (counted)</span>
                      <span class="w2w-qty-v ${p.counted == null ? 'is-null' : ''}">${esc(formatNullableQty(p.counted))}</span>
                    </div>
                    <div class="w2w-qty-well">
                      <span class="w2w-qty-k">Recounted (recounted)</span>
                      <span class="w2w-qty-v ${p.recounted == null ? 'is-null' : ''}">${esc(formatNullableQty(p.recounted))}</span>
                    </div>
                    <div class="w2w-qty-well">
                      <span class="w2w-qty-k">Discrepancy Value</span>
                      <span class="w2w-qty-v ${p.discrepancy_value == null ? 'is-null' : (p.discrepancy_value > 0 ? 'is-surplus' : 'is-shortage')}">${esc(formatNullableQty(p.discrepancy_value))}</span>
                    </div>
                    <div class="w2w-qty-well">
                      <span class="w2w-qty-k">Discrepancy Details</span>
                      <span class="w2w-qty-v w2w-qty-v--note">${esc(p.discrepancy_details || '—')}</span>
                    </div>
                  </div>
                </div>
              </article>
            `;
          }).join('')}
        </section>
      `).join('');
    }
  }

  const isSkusTab = activeTab === 'products';
  const isLocsTab = activeTab === 'locations';
  const showPagingBar =
    (isSkusTab && (hasMoreServerSkus || totalServerSkus > W2W_PAGE_WINDOW_SIZE)) ||
    (isLocsTab && (hasMoreServerLocs || totalServerLocs > W2W_PAGE_WINDOW_SIZE));

  const syncSection = isLocsTab ? 'locations' : 'skus';
  const loadedCount = isLocsTab ? loadedServerLocs : loadedServerSkus;
  const totalCount = isLocsTab ? totalServerLocs : totalServerSkus;
  const hasMoreServer = isLocsTab ? hasMoreServerLocs : hasMoreServerSkus;
  const unitNoun = isLocsTab ? 'Locations' : 'SKUs';
  const isSyncingAll = Boolean(w2wState.w2wSyncingAll);

  const scaleStatusBarHtml = showPagingBar
    ? `
    <div class="w2w-scale-status-bar" id="w2wScaleStatusBar">
      <div class="w2w-scale-status-info">
        <span class="w2w-scale-count-pill">Loaded <strong>${loadedCount.toLocaleString()}</strong> of <strong>${totalCount.toLocaleString()}</strong> ${unitNoun}</span>
        ${
          searchQ
            ? `<span class="w2w-scale-filter-pill">Filtered: <strong>${(isLocsTab ? locationsList.length : skusForFilter.length).toLocaleString()}</strong> match "${esc(searchQ)}"</span>`
            : ''
        }
      </div>
      <div class="w2w-scale-status-actions">
        ${
          hasMoreServer
            ? `
          <button type="button" class="cyc-action-btn w2w-load-more-btn" data-w2w-load-more="250" data-w2w-section="${syncSection}" ${w2wState.w2wLoadingMore ? 'disabled' : ''}>
            <span>${w2wState.w2wLoadingMore && !isSyncingAll ? 'Loading Wave…' : `Load Next 250 ${unitNoun}`}</span>
          </button>
          <button type="button" class="cyc-action-btn w2w-sync-all-btn ${isSyncingAll ? 'is-syncing' : ''}" data-w2w-load-all="${syncSection}">
            <span>${isSyncingAll ? `Pause / Stop (${loadedCount.toLocaleString()} / ${totalCount.toLocaleString()})` : `Sync All ${totalCount.toLocaleString()} ${unitNoun}`}</span>
          </button>
        `
            : `<span class="w2w-scale-complete-badge">All ${totalCount.toLocaleString()} ${unitNoun} Loaded ✓</span>`
        }
      </div>
    </div>
  `
    : '';

  const liveDiffChipHtml =
    activeTab === 'products' || activeTab === 'locations'
      ? `<button type="button" class="w2w-filter-chip is-live-diff-chip ${liveDiffOnly ? 'is-active' : ''}" id="w2wLiveDiffOnlyBtn" data-w2w-live-diff-toggle="1" title="Show only items where Live DMart Stock differs from W2W Snapshot">
           ⚡ Live Diff Only (${liveDiffCount})
         </button>`
      : '';

  return `
    <div class="w2w-detail-header-card">
      <div class="w2w-detail-banner-row">
        <div class="w2w-detail-banner-left">
          <button type="button" class="cyc-back-batches-btn" id="cycBackToBatchesBtn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m15 18-6-6 6-6"/></svg>
            <span>All W2W Tasks</span>
          </button>
          <div>
            <div class="w2w-detail-title-row">
              <span class="cyc-cycle-tag">Wall-to-Wall #${esc(batch.cycleReference)}</span>
              <h2 class="w2w-detail-title">${esc(batch.referenceName || ('Task #' + batch.cycleReference))}</h2>
              <span class="cyc-status-badge ${batch.isCompleted ? 'is-completed' : 'is-open'}">${esc(batch.status)}</span>
              <span class="w2w-readonly-pill">Read-Only Display</span>
              <span class="w2w-provenance-pill ${prov === 'cached' ? 'is-cached' : ''}">Provenance: ${esc(provLabel)}</span>
            </div>
            <div class="w2w-detail-timestamps">
              Task ID: ${esc(batch.taskId || batch.id)} &middot; Placed: ${esc(batch.updatedAt || '—')} &middot; Locations: ${totalServerLocs.toLocaleString()} &middot; SKUs: ${totalServerSkus.toLocaleString()} &middot; Recounts: ${rawRecountsList.length}
            </div>
          </div>
        </div>
        <div class="cyc-detail-actions">
          <button type="button" class="cyc-btn-sm cyc-live-all-btn" id="cycLiveEyeAllBtn" title="Fetch instant live DMart stock &amp; shelf breakdown for all visible W2W items">
            👁 Live Check All
          </button>
        </div>
      </div>

      <div class="w2w-detail-tabs-row">
        <div class="w2w-detail-tabs" role="tablist" aria-label="W2W Read-Only Detail Sections">
          <button type="button" class="w2w-tab-btn ${activeTab === 'locations' ? 'is-active' : ''}" data-w2w-tab="locations">
            <span>Per Batch Location</span>
            <span class="cyc-mode-pill-count">${totalAllServerLocs.toLocaleString()}</span>
          </button>
          <button type="button" class="w2w-tab-btn ${activeTab === 'products' ? 'is-active' : ''}" data-w2w-tab="products">
            <span>Products (SKUs)</span>
            <span class="cyc-mode-pill-count">${totalServerSkus.toLocaleString()}</span>
          </button>
          <button type="button" class="w2w-tab-btn ${activeTab === 'recounts' ? 'is-active' : ''}" data-w2w-tab="recounts">
            <span>Recounts</span>
            <span class="cyc-mode-pill-count">${rawRecountsList.length}</span>
          </button>
        </div>

        <div class="w2w-search-filter-cluster">
          <div class="w2w-detail-search-wrap">
            <input
              type="search"
              id="w2wDetailSearchInput"
              class="cyc-list-search-input w2w-detail-search-input"
              placeholder="Filter W2W by SKU, barcode, product name, or shelf location…"
              value="${esc(w2wState.w2wSearchQuery || '')}"
              autocomplete="off"
            />
          </div>
          ${activeTab === 'products' ? `
            <div class="w2w-filter-group" role="group" aria-label="Discrepancy Type Filters">
              <button type="button" class="w2w-filter-chip ${activeFilter === 'all' ? 'is-active' : ''}" data-w2w-disc-filter="all">
                All SKUs (${totalServerSkus.toLocaleString()})
              </button>
              <button type="button" class="w2w-filter-chip ${activeFilter === 'total_stock' ? 'is-active' : ''}" data-w2w-disc-filter="total_stock">
                Total Stock Discrepancy (${totalStockCount})
              </button>
              <button type="button" class="w2w-filter-chip ${activeFilter === 'location_level' ? 'is-active' : ''}" data-w2w-disc-filter="location_level">
                Location Level (${locLevelCount})
              </button>
              ${liveDiffChipHtml}
            </div>
          ` : activeTab === 'locations' ? `
            <div class="w2w-filter-group" role="group" aria-label="Location Status Filters">
              <button type="button" class="w2w-filter-chip ${activeLocStatusFilter === 'ALL' ? 'is-active' : ''}" data-w2w-loc-status-filter="ALL">
                All Locations (${totalAllServerLocs.toLocaleString()})
              </button>
              <button type="button" class="w2w-filter-chip ${activeLocStatusFilter === 'UNASSIGNED' ? 'is-active' : ''}" data-w2w-loc-status-filter="UNASSIGNED">
                Unassigned (${locStatusCounts.UNASSIGNED})
              </button>
              <button type="button" class="w2w-filter-chip ${activeLocStatusFilter === 'IN_PROGRESS' ? 'is-active' : ''}" data-w2w-loc-status-filter="IN_PROGRESS">
                In Progress (${locStatusCounts.IN_PROGRESS})
              </button>
              <button type="button" class="w2w-filter-chip ${activeLocStatusFilter === 'COMPLETED' ? 'is-active' : ''}" data-w2w-loc-status-filter="COMPLETED">
                Completed (${locStatusCounts.COMPLETED})
              </button>
              ${liveDiffChipHtml}
            </div>
          ` : ''}
        </div>
      </div>
      ${scaleStatusBarHtml}
    </div>

    <div class="cyc-items-list" id="cycItemsList">
      ${tabBodyHtml}
      ${windowFooterHtml}
    </div>
  `;
}

export async function openLocationBarcodeModal(
  locationName: string,
  opts: {
    batch?: any;
    products?: any[];
    preferredSku?: string;
    format?: string;
    toast?: (msg: string, type?: string) => void;
  } = {}
) {
  const copyFn = (text: any, label?: any) => {
    copyTextToClipboard(
      String(text ?? ''),
      () => {
        if (typeof opts.toast === 'function') opts.toast(label || 'Copied');
      },
      () => {}
    );
  };
  return openShelfProductQrModalForBatch(
    opts.batch || null,
    locationName,
    opts.preferredSku || '',
    copyFn,
    '',
    opts.products,
    opts.format === 'code128' ? 'code128' : 'qr'
  );
}

export async function openShelfProductQrModalForBatch(
  batch: any,
  locationName: string,
  preferredSku: any = '',
  copyToClipboard: (text: any, label?: any) => void = () => {},
  copyAffordanceHtml: any = '',
  explicitProducts?: any[],
  initialLocFormat: 'qr' | 'code128' = 'qr'
) {
  const locCode = String(locationName || '').trim();
  if (!locCode) return;
  let matches = resolveShelfProductsForBatch(batch, locCode);
  if (!matches.length && Array.isArray(explicitProducts) && explicitProducts.length) {
    matches = explicitProducts.map((p: any) => ({
      sku: String(p.sku || ''),
      name: String(p.name || p.sku || ''),
      barcodes: Array.isArray(p.barcodes) ? p.barcodes : [],
      primaryBarcode: p.primaryBarcode || (Array.isArray(p.barcodes) && p.barcodes[0]) || String(p.sku || ''),
      hasValidBarcode: Boolean((Array.isArray(p.barcodes) && p.barcodes.length) || p.primaryBarcode),
      locationName: locCode,
      systemQty: p.locationQty ?? p.totalSystemQty ?? p.systemQty ?? 0,
      countedQty: p.countedQty ?? null,
      recountQty: p.recountQty ?? null,
      imRecountQty: p.imRecountQty ?? null,
      discrepancyValue: p.discrepancyValue ?? null,
    }));
  }

  let modal = document.getElementById('cycShelfQrModal') as any;
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'cycShelfQrModal';
    modal.className = 'act-modal is-open';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
  }
  modal.hidden = false;
  modal.classList.add('is-open');

  let activeProdIdx = 0;
  if (preferredSku && matches.length > 1) {
    const foundIdx = matches.findIndex((m: Record<string, any>) => String(m.sku) === String(preferredSku));
    if (foundIdx >= 0) activeProdIdx = foundIdx;
  }
  let activeBcIdx = 0;
  let locBarcodeFmt: 'qr' | 'code128' = initialLocFormat === 'code128' ? 'code128' : 'qr';

  const closeModal = () => {
    modal!.classList.remove('is-open');
    modal!.hidden = true;
  };

  const renderModalState = async () => {
    const { html, activeBc } = buildShelfQrModalInnerHtml(
      locCode,
      matches,
      activeProdIdx,
      activeBcIdx,
      copyAffordanceHtml,
      locBarcodeFmt
    );
    modal!.innerHTML = html;

    (modal!.querySelector('#cycShelfQrCloseBtn') as any)?.addEventListener('click', closeModal);
    (modal!.querySelector('#cycShelfQrBackdrop') as any)?.addEventListener('click', closeModal);
    (modal!.querySelector('#cycLocFmtToggleBtn') as any)?.addEventListener('click', () => {
      locBarcodeFmt = locBarcodeFmt === 'qr' ? 'code128' : 'qr';
      renderModalState();
    });
    (modal!.querySelector('[data-copy-loc-code]') as any)?.addEventListener('click', (ev: MouseEvent) => {
      const lc = (ev.currentTarget as any)?.getAttribute('data-copy-loc-code') || locCode;
      if (lc) copyToClipboard(lc, `Location ${lc} Copied`);
    });
    modal!.querySelectorAll('[data-shelf-choice-idx]').forEach((btn: HTMLElement) => {
      btn.addEventListener('click', () => {
        activeProdIdx = Number(btn.getAttribute('data-shelf-choice-idx')) || 0;
        activeBcIdx = 0;
        renderModalState();
      });
    });
    modal!.querySelectorAll('[data-shelf-bc-idx]').forEach((btn: HTMLElement) => {
      btn.addEventListener('click', () => {
        activeBcIdx = Number(btn.getAttribute('data-shelf-bc-idx')) || 0;
        renderModalState();
      });
    });
    (modal!.querySelector('[data-copy-shelf-bc]') as any)?.addEventListener('click', (ev: MouseEvent) => {
      const bc = (ev.currentTarget as any)?.getAttribute('data-copy-shelf-bc');
      if (bc) copyToClipboard(bc, `Barcode ${bc} Copied`);
    });

    const locMount: any = modal!.querySelector('#cycLocationSvgMount');
    if (locMount && locCode) {
      locMount.setAttribute('data-location-code', locCode);
      await barcodeLib.renderBarcodeInSlot(locMount, locCode, {
        useQr: locBarcodeFmt === 'qr',
        slotId: 'shelf-location-hero-svg',
      });
      const locSvg = locMount.querySelector('svg');
      if (locSvg) {
        locSvg.setAttribute('data-barcode-value', locCode);
        locSvg.setAttribute('data-location-barcode', locCode);
      }
    }

    const mount: any = modal!.querySelector('#cycShelfQrSvgMount');
    if (mount && activeBc) {
      await barcodeLib.renderBarcodeInSlot(mount, activeBc, {
        useQr: true,
        slotId: 'shelf-modal-qr-svg',
      });
    }
  };

  await renderModalState();
}

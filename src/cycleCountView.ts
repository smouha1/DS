import type { CycleBatchRecord, CycleProductGroup, CycleLocationRow } from './types/contracts.js';
/* ============================================================================
   cycleCountView.ts — Pure HTML View Template Builders for Cycle Count & W2W
   ----------------------------------------------------------------------------
   Single-Responsibility View Module (pure HTML template builders, zero RPC transport):
     • Pure HTML template builders (`renderTopHeaderHtml`,
       `renderBatchListViewHtml`, `renderItemCardHtml`,
       `renderW2WLocationGroupsHtml`, `renderBatchDetailViewHtml`,
       `applyLiveEyeDomUpdate`, `doesCycleProductHaveLiveDiff`)
   ============================================================================ */
import { escapeHtml as esc } from './utils.js';
import {
  formatNullableQty,
  formatShortTimestamp,
} from './cycleCountParse.js';
import { renderW2WReadOnlyDetailHtml as renderW2WReadOnlyDetailHtmlHelper } from './cycleCountShelf.js';
import * as warehouse from './warehouse.js';
import * as dmartLive from './dmartLive.js';
import * as search from './search.js';
import * as image from './image.js';
/* --------------------------------------------------------------------------
   2. Pure HTML Template Builders
   -------------------------------------------------------------------------- */
function getStatusBadgeClass(isCompleted: boolean): string {
  return isCompleted ? 'is-completed' : 'is-open';
}
export function doesCycleProductHaveLiveDiff(p: CycleProductGroup | any, liveMap?: Map<string, any>): boolean {
  if (!p || !liveMap || typeof liveMap.get !== 'function') return false;
  const sku = String(p.sku || '').trim();
  if (!sku) return false;
  const live = liveMap.get(sku);
  if (!live || live.loading || (live.available == null && live.locationsTotal == null)) return false;
  let snapTotal = 0;
  if (Array.isArray(p.locations) && p.locations.length > 0) {
    const sumLocs = p.locations.reduce((sum: number, l: CycleLocationRow) => {
      if (l.isUnspecified || (l.locationType === 'RECEIVING' && Number(l.systemQty || 0) <= 0)) return sum;
      return sum + Math.max(0, Number(l.systemQty || 0));
    }, 0);
    if (sumLocs > 0) snapTotal = Number(sumLocs.toFixed(3));
    else if (Number.isFinite(Number(p.totalSystemQty))) snapTotal = Number(p.totalSystemQty);
    else snapTotal = Number(p.onHandQty || 0);
  } else if (Number.isFinite(Number(p.totalSystemQty))) {
    snapTotal = Number(p.totalSystemQty);
  } else {
    snapTotal = Number(p.onHandQty || 0);
  }
  const effTotal =
    Number.isFinite(Number(live.locationsTotal)) && Number(live.locationsTotal) > 0
      ? Number(live.locationsTotal)
      : Number.isFinite(Number(live.available))
        ? Number(live.available)
        : snapTotal;
  if (Math.abs(effTotal - snapTotal) > 0.0001) return true;
  const locs = Array.isArray(p.locations) ? p.locations : [];
  const liveLocs = Array.isArray(live.locations) ? live.locations : [];
  for (const loc of locs) {
    const locNorm = String(loc.locationName || '').trim().toUpperCase();
    const sysQty = Number(loc.systemQty || 0);
    const matchLoc = liveLocs.find(
      (ll: any) => String((ll && (ll.locationName || ll.location)) || '').trim().toUpperCase() === locNorm
    );
    const isGenericShelf = !locNorm || locNorm === 'MAIN-SHELF' || locNorm === 'UNSPECIFIED-LOCATION' || locNorm === '—';
    let effSysQty = sysQty;
    if (matchLoc) {
      effSysQty = Number(matchLoc.qty || 0);
    } else if (liveLocs.length > 0 && !isGenericShelf) {
      effSysQty = 0;
    } else if (locs.length === 1 && live.available != null) {
      effSysQty = Number(live.available);
    }
    if (Math.abs(effSysQty - sysQty) > 0.0001) return true;
  }
  return false;
}
export function renderTopHeaderHtml(state: any, useQr: boolean): string {
  const whName = warehouse.getDisplayName ? warehouse.getDisplayName() : 'Smouha DS60';
  const bridgeOnline = !!(dmartLive.isBridgeOnline && dmartLive.isBridgeOnline());
  const statusLabel = state.fromCache
    ? 'Cached Snapshot'
    : bridgeOnline
      ? 'DMart Live Connected'
      : 'Bridge Standby';
  const statusCls = state.fromCache
    ? 'is-cached'
    : bridgeOnline
      ? 'is-online'
      : 'is-offline';
  const k = state.kpi || {};
  return `
    <div class="cyc-top-bar">
      <div class="cyc-top-left">
        <button type="button" class="cyc-back-picker-btn" id="cycBackToPickerBtn" title="Return to Main Barcode Picker">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
          <span>Picker</span>
        </button>
        <div class="cyc-title-cluster">
          <div class="cyc-title-row">
            <h1 class="cyc-main-title">Cycle Count</h1>
            <span class="cyc-wh-pill" title="Active Warehouse">${esc(whName)}</span>
            <span class="cyc-conn-pill ${statusCls}">
              <span class="cyc-conn-dot"></span>
              ${esc(statusLabel)}
            </span>
          </div>
          <p class="cyc-subtitle">Multi-Location Shelf Verification &amp; Instant QR / Code128 Scanner</p>
        </div>
      </div>
      <div class="cyc-top-actions">
        <div class="cyc-fmt-segmented" role="group" aria-label="Barcode Format Switch">
          <button type="button" class="cyc-fmt-btn ${useQr ? 'is-active' : ''}" data-cyc-fmt="qr" aria-pressed="${useQr}" title="Render item barcodes as QR Code">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3zM14 19h2M19 14v2"/></svg>
            <span>QR Code</span>
          </button>
          <button type="button" class="cyc-fmt-btn ${!useQr ? 'is-active' : ''}" data-cyc-fmt="128" aria-pressed="${!useQr}" title="Render item barcodes as Code 128">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 5v14M6 5v14M10 5v14M13 5v14M17 5v14M21 5v14"/></svg>
            <span>Code 128</span>
          </button>
        </div>
        <button type="button" class="cyc-action-btn cyc-refresh-btn ${state.loading ? 'is-spinning' : ''}" id="cycRefreshBtn" ${state.loading ? 'disabled' : ''} title="Fetch fresh Cycle Count data from DMart">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>
          <span>${state.loading ? 'Syncing…' : 'Refresh'}</span>
        </button>
        <a class="cyc-action-btn cyc-portal-link" href="https://portal.talabat.com/pv2/eg/p/inventory/cycle/w/${encodeURIComponent((warehouse.getSelectedId && warehouse.getSelectedId()) || 'd24a9f96-f6bc-43b0-af78-b7067f0c901c')}?search=&page=1" target="_blank" rel="noopener noreferrer" title="Open Cycle Count on Talabat Portal">
          <span>Portal</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M7 7h10v10"/></svg>
        </a>
      </div>
    </div>
    <div class="cyc-kpi-strip" aria-label="Cycle Count KPIs">
      <div class="cyc-kpi-card">
        <span class="cyc-kpi-label">Completed Cycles</span>
        <span class="cyc-kpi-value">${Number(k.completedCycles || 0).toLocaleString()}</span>
      </div>
      <div class="cyc-kpi-card">
        <span class="cyc-kpi-label">Distinct Counted SKUs</span>
        <span class="cyc-kpi-value">${Number(k.countedSkus || 0).toLocaleString()}</span>
      </div>
      <div class="cyc-kpi-card">
        <span class="cyc-kpi-label">Share of Assortment</span>
        <span class="cyc-kpi-value">${Number(k.assortmentPct || 0).toFixed(2)}%</span>
      </div>
      <div class="cyc-kpi-card">
        <span class="cyc-kpi-label">SKU Defect Rate</span>
        <span class="cyc-kpi-value ${k.skuDefectPct > 5 ? 'is-warn' : ''}">${Number(k.skuDefectPct || 0).toFixed(2)}%</span>
      </div>
      <div class="cyc-kpi-card">
        <span class="cyc-kpi-label">Unit Defect Rate</span>
        <span class="cyc-kpi-value">${Number(k.unitDefectPct || 0).toFixed(2)}%</span>
      </div>
    </div>
    <div class="cyc-mode-switch-bar">
      <div class="cyc-mode-pills" role="tablist" aria-label="Cycle Count Task Mode">
        <button type="button" class="cyc-mode-pill-btn ${state.taskMode === 'cycle' ? 'is-active' : ''}" data-cyc-task-mode="cycle">
          <span>Cycle Count Tasks</span>
          <span class="cyc-mode-pill-count">${(state.batches || []).length}</span>
        </button>
        <button type="button" class="cyc-mode-pill-btn ${state.taskMode === 'w2w' ? 'is-active' : ''}" data-cyc-task-mode="w2w">
          <span>Wall To Wall Count Tasks</span>
          <span class="cyc-mode-pill-count">${(state.w2wTasks || []).length}</span>
        </button>
      </div>
    </div>
  `;
}
function renderBatchCardHtml(b: CycleBatchRecord, getBatchProgress: (batch: CycleBatchRecord) => any): string {
  const prog = getBatchProgress(b);
  const statusClass = getStatusBadgeClass(b.isCompleted);
  const updatedStr = formatShortTimestamp(b.completedAt || b.updatedAt);
  return `
    <article class="cyc-batch-card ${statusClass}" data-open-batch="${esc(b.id)}" tabindex="0" role="button" aria-label="Open Batch ${esc(b.reference)}">
      <div class="cyc-batch-card-top">
        <div class="cyc-batch-ids">
          <span class="cyc-cycle-tag">${b.isW2W ? 'Wall To Wall #' : 'Cycle #'}${esc(b.cycleReference)}</span>
          <h3 class="cyc-batch-title">${b.isW2W ? esc(b.referenceName || ('Task #' + b.cycleReference)) : ('Batch #' + esc(b.reference))}</h3>
        </div>
        <span class="cyc-status-badge ${statusClass}">${esc(b.status)}</span>
      </div>
      <div class="cyc-batch-metrics">
        <div class="cyc-metric-pill">
          <span class="cyc-metric-num">${b.skuCount}</span>
          <span class="cyc-metric-lbl">SKUs</span>
        </div>
        <div class="cyc-metric-pill is-locations">
          <span class="cyc-metric-num">${b.totalLocationsCount}</span>
          <span class="cyc-metric-lbl">Shelf Locations</span>
        </div>
        <div class="cyc-metric-pill ${b.multiLocationSkusCount > 0 ? 'is-multi-highlight' : ''}">
          <span class="cyc-metric-num">${b.multiLocationSkusCount}</span>
          <span class="cyc-metric-lbl">Multi-Loc Items</span>
        </div>
        <div class="cyc-metric-pill">
          <span class="cyc-metric-num">${b.totalExpectedUnits}</span>
          <span class="cyc-metric-lbl">Total Units</span>
        </div>
      </div>
      <div class="cyc-batch-progress-block">
        <div class="cyc-progress-labels">
          <span>Floor Verification Progress</span>
          <strong>${prog.checkedLocations} / ${prog.totalLocations} Locations (${prog.pct}%)</strong>
        </div>
        <div class="cyc-progress-track">
          <progress class="cyc-progress-fill cyc-progress-native" max="100" value="${prog.pct}" aria-label="Progress ${prog.pct}%"></progress>
        </div>
      </div>
      <div class="cyc-batch-card-foot">
        <div class="cyc-batch-meta">
          <span>Strategy: <strong>${esc(b.strategy)}</strong></span>
          <span>&middot;</span>
          <span>Picker: <strong>${esc(b.pickedBy || 'Unassigned')}</strong></span>
          <span>&middot;</span>
          <span>${esc(updatedStr)}</span>
        </div>
        ${b.isW2W ? `
          <span class="w2w-eye-btn" data-w2w-eye="${esc(b.id)}" title="Load Read-Only SKU, Location &amp; Recount Details via Direct Extension BFF">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
            <span>View Details</span>
          </span>
        ` : `
          <span class="cyc-open-batch-cta">
            Open Batch
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>
          </span>
        `}
      </div>
    </article>
  `;
}
export function renderBatchListViewHtml(
  state: any,
  allBatches: any[],
  filtered: any[],
  getBatchProgress: (batch: CycleBatchRecord) => any
): string {
  const openCount = allBatches.filter((b: CycleBatchRecord) => !b.isCompleted).length;
  const doneCount = allBatches.filter((b: CycleBatchRecord) => b.isCompleted).length;
  let statusBannerHtml = '';
  if (state.error) {
    statusBannerHtml = `
      <div class="cyc-notice-banner is-warning">
        <div class="cyc-notice-text">
          <strong>Connection Notice:</strong> ${esc(state.error)}
        </div>
        <div class="cyc-notice-actions">
          <button type="button" class="cyc-btn-sm cyc-btn-primary" id="cycRetryLoadBtn">
            Retry Live Connection
          </button>
        </div>
      </div>
    `;
  }
  if (state.loading && !allBatches.length) {
    return `
      ${statusBannerHtml}
      <div class="cyc-empty-card">
        <div class="cyc-spinner-lg"></div>
        <h3>Loading Cycle Count Tasks from DMart…</h3>
        <p>Fetching active cycles, batches, and shelf location mappings for this warehouse.</p>
      </div>
    `;
  }
  if (!allBatches.length) {
    return `
      ${statusBannerHtml}
      <div class="cyc-empty-card">
        <svg class="cyc-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="m9 14 2 2 4-4"/></svg>
        <h3>No Cycle Count Batches Loaded</h3>
        <p>Ensure the Talabat Portal tab is signed in with DMart Bridge active on the branch PC (or connected via LAN Hub), then refresh to load active warehouse batches.</p>
        <div class="cyc-empty-actions">
          <button type="button" class="cyc-btn-primary" id="cycEmptyRetryBtn">
            Retry Live Fetch
          </button>
        </div>
      </div>
    `;
  }
  const cardsHtml = filtered.map((b: CycleBatchRecord) => renderBatchCardHtml(b, getBatchProgress)).join('');
  return `
    ${statusBannerHtml}
    <div class="cyc-list-toolbar">
      <div class="cyc-filter-tabs" role="tablist">
        <button type="button" class="cyc-tab-btn ${state.batchFilter === 'all' ? 'is-active' : ''}" data-batch-filter="all">
          All Batches <span class="cyc-tab-count">${allBatches.length}</span>
        </button>
        <button type="button" class="cyc-tab-btn ${state.batchFilter === 'open' ? 'is-active' : ''}" data-batch-filter="open">
          Open / Unassigned <span class="cyc-tab-count">${openCount}</span>
        </button>
        <button type="button" class="cyc-tab-btn ${state.batchFilter === 'completed' ? 'is-active' : ''}" data-batch-filter="completed">
          Completed <span class="cyc-tab-count">${doneCount}</span>
        </button>
      </div>
      <div class="cyc-list-search-wrap">
        <svg class="cyc-search-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input type="text" class="cyc-list-search-input" id="cycBatchSearchInput" placeholder="Filter by Batch ID, Cycle ID, SKU, Barcode, or Location (e.g. A03)..." value="${esc(state.batchSearchQuery)}" autocomplete="off">
        ${state.batchSearchQuery ? '<button type="button" class="cyc-input-clear" id="cycBatchSearchClear" aria-label="Clear filter">&times;</button>' : ''}
      </div>
    </div>
    <div class="cyc-batches-grid">
      ${cardsHtml || '<div class="cyc-empty-inline">No batches match your current filter.</div>'}
    </div>
    <div class="cyc-pagination-bar">
      <div class="cyc-page-info">
        Page <strong>${state.page}</strong> &middot; Showing <strong>${allBatches.length}</strong> batches across <strong>${state.cycles.length}</strong> cycles
      </div>
      <div class="cyc-page-btns">
        <button type="button" class="cyc-btn-sm" id="cycPrevPageBtn" ${state.page <= 1 || state.loading ? 'disabled' : ''}>&larr; Previous Page</button>
        <button type="button" class="cyc-btn-sm" id="cycNextPageBtn" ${state.loading || state.cycles.length < state.perPage ? 'disabled' : ''}>Next Page &rarr;</button>
      </div>
    </div>
  `;
}
function renderLiveBreakdownHtml(live: any): string {
  if (!live || live.loading) return '';
  const avail = live.available != null ? live.available : (live.locationsTotal != null ? live.locationsTotal : '—');
  const resv = live.reserved != null ? live.reserved : 0;
  const locStr = Array.isArray(live.locations) && live.locations.length
    ? live.locations.map((l: CycleLocationRow) => `${esc(l.locationName)}: <strong>${esc(l.qty)}</strong>`).join(' &middot; ')
    : 'Main Shelf';
  return `<div class="cyc-live-breakdown-strip">
    <span>👁 Live DMart: Total <strong>${esc(avail)}</strong></span>
    <span>&middot; Reserved <strong>${esc(resv)}</strong></span>
    <span>&middot; ${locStr}</span>
  </div>`;
}
function renderLocationRowHtml(
  batch: CycleBatchRecord,
  product: CycleProductGroup,
  loc: CycleLocationRow,
  locIdx: any,
  helpers: any
): string {
  const d = helpers.getLocationDraft(batch.id, product.sku, loc.locationName);
  const hasLocalVal = d.countVal !== '' && !Number.isNaN(Number(d.countVal));
  const localNum = hasLocalVal ? Number(d.countVal) : null;
  const isVerified = !!d.checked || hasLocalVal || loc.effectivePortalCount != null;
  let deltaBadgeHtml = '';
  const activeCount = localNum != null ? localNum : loc.effectivePortalCount;
  if (activeCount != null) {
    const diff = Number((activeCount - loc.systemQty).toFixed(3));
    if (Math.abs(diff) <= 0.0001) {
      deltaBadgeHtml = `<span class="cyc-loc-delta is-match" title="Count matches system stock">✓ Match (${activeCount})</span>`;
    } else if (diff > 0) {
      deltaBadgeHtml = `<span class="cyc-loc-delta is-over" title="Surplus vs system stock">+${diff} Over</span>`;
    } else {
      deltaBadgeHtml = `<span class="cyc-loc-delta is-short" title="Shortage vs system stock">${diff} Short</span>`;
    }
  }
  let expiryHtml = '';
  if (loc.quantities && loc.quantities.length) {
    const withExp = loc.quantities.filter((q: any) => q.expiryFormatted);
    if (withExp.length === 1) {
      expiryHtml = `<span class="cyc-exp-pill" title="Registered Expiry Date">Exp: <strong>${esc(withExp[0].expiryFormatted)}</strong></span>`;
    } else if (withExp.length > 1) {
      expiryHtml = withExp
        .map(
          (q: any) =>
            `<span class="cyc-exp-pill is-split" title="Split batch expiry at this location">Exp: <strong>${esc(q.expiryFormatted)}</strong> (${q.quantity})</span>`
        )
        .join('');
    }
  }
  if (!expiryHtml) {
    expiryHtml = `<span class="cyc-exp-pill is-none">No Expiry</span>`;
  }
  let portalRecordedHtml = '';
  if (loc.portalCount != null || loc.portalRecount != null || loc.portalImRecount != null) {
    const parts: string[] = [];
    if (loc.portalCount != null) parts.push(`Count: <strong>${loc.portalCount}</strong>`);
    if (loc.portalRecount != null) parts.push(`Pelican Recount: <strong>${loc.portalRecount}</strong>`);
    if (loc.portalImRecount != null) parts.push(`IM Recount: <strong>${loc.portalImRecount}</strong>`);
    portalRecordedHtml = `<div class="cyc-loc-portal-history">Portal Recorded &rarr; ${parts.join(' &middot; ')}</div>`;
  }
  return `
    <div class="cyc-loc-row ${isVerified ? 'is-verified' : ''} ${loc.isUnspecified ? 'is-unspecified' : ''}" data-loc-name="${esc(loc.locationName)}">
      <div class="cyc-loc-main">
        <span class="cyc-loc-idx">${locIdx + 1}</span>
        <div class="cyc-loc-code-group">
          <div class="cyc-loc-code-line">
            <button type="button" class="cyc-loc-code-btn" data-shelf-qr="${esc(loc.locationName)}" data-shelf-sku="${esc(product.sku)}" data-copy-loc="${esc(loc.locationName)}" title="Tap to open Product QR for shelf ${esc(loc.locationName)}">
              <span class="cyc-loc-pin">📍</span>
              <span class="cyc-loc-code">${esc(loc.locationName)}</span>
            </button>
            ${!loc.isUnspecified ? `
              <button type="button" class="cyc-loc-bc-btn" data-shelf-qr="${esc(loc.locationName)}" data-shelf-sku="${esc(product.sku)}" data-scan-loc="${esc(loc.locationName)}" title="Open Product QR for shelf ${esc(loc.locationName)}">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 5v14M7 5v14M11 5v14M15 5v14M19 5v14"/></svg>
                <span>Loc Scan</span>
              </button>
            ` : ''}
            ${loc.locationType && loc.locationType !== 'NORMAL' && loc.locationType !== 'NONE'
              ? `<span class="cyc-loc-type-tag">${esc(loc.locationType)}</span>`
              : ''}
          </div>
          <div class="cyc-loc-exp-line">
            ${expiryHtml}
          </div>
          ${portalRecordedHtml}
        </div>
      </div>
      <div class="cyc-loc-controls">
        ${(() => {
          const live = helpers.liveStockBySku.get(String(product.sku));
          const hasLive = !!(live && !live.loading && (live.available != null || live.locationsTotal != null));
          let effSysQty = loc.systemQty;
          if (hasLive) {
            const locNorm = String(loc.locationName || '').trim().toUpperCase();
            const liveLocs = Array.isArray(live.locations) ? live.locations : [];
            const matchLoc = liveLocs.find(
              (ll: any) => String((ll && (ll.locationName || ll.location)) || '').trim().toUpperCase() === locNorm
            );
            const isGenericShelf = !locNorm || locNorm === 'MAIN-SHELF' || locNorm === 'UNSPECIFIED-LOCATION' || locNorm === '—';
            if (matchLoc) effSysQty = Number(matchLoc.qty || 0);
            else if (liveLocs.length > 0 && !isGenericShelf) effSysQty = 0;
            else if ((product.locations || []).length === 1 && live.available != null) effSysQty = Number(live.available);
          }
          const liveCls = hasLive ? (effSysQty !== loc.systemQty ? 'is-live-diff' : 'is-live-fresh') : '';
          return `
            <div class="cyc-loc-sys-qty ${liveCls}" data-live-loc-box="${esc(loc.locationName)}" data-snap-qty="${loc.systemQty}" title="Expected System Quantity at this Location">
              <span class="cyc-sys-lbl">${hasLive ? 'Live Qty' : 'System Qty'}</span>
              <strong class="cyc-sys-val">${effSysQty}</strong>
            </div>
          `;
        })()}
        <div class="cyc-loc-sys-qty" title="Portal Recorded Count at this Location">
          <span class="cyc-sys-lbl">Counted</span>
          <strong class="cyc-sys-val">${esc(formatNullableQty(loc.effectivePortalCount))}</strong>
        </div>
        <div class="cyc-loc-sys-qty" title="Portal Discrepancy at this Location">
          <span class="cyc-sys-lbl">Discrepancy</span>
          <strong class="cyc-sys-val">${esc(formatNullableQty(loc.portalDiscrepancy))}</strong>
        </div>
      </div>
      ${deltaBadgeHtml ? `<div class="cyc-loc-delta-row">${deltaBadgeHtml}</div>` : ''}
    </div>
  `;
}
export function renderItemCardHtml(batch: CycleBatchRecord, product: CycleProductGroup, helpers: any): string {
  const selectedBcIdx = helpers.state.selectedBarcodeIdxBySku.get(product.sku) || 0;
  const barcodes = product.barcodes && product.barcodes.length ? product.barcodes : [product.sku];
  const safeIdx = selectedBcIdx < barcodes.length ? selectedBcIdx : 0;
  const activeBc = barcodes[safeIdx] || product.sku;
  const fullyChecked = helpers.isProductFullyChecked(batch.id, product);
  const hasDiscrepancy = helpers.doesProductHaveDiscrepancy(batch.id, product);
  const locBadgeClass = product.isMultiLocation ? 'is-multi-loc' : 'is-single-loc';
  const locBadgeText = product.isMultiLocation
    ? `⚠️ ${product.locationCount} Shelf Locations`
    : `1 Shelf Location`;
  const thumbResolved = image.resolveProductThumbnail(
    { sku: product.sku, barcodes, image: product.imageUrl },
    { getDmartImage: (s: string) => (search.getDmartImage && search.getDmartImage(s)) || '' }
  );
  const imgSrc = thumbResolved.primarySrc;
  const imgFallbacks = thumbResolved.fallbackQueue.join('|');
  const brPillsHtml = barcodes.map((bc: string, idx: number) => {
    const activeCls = idx === safeIdx ? 'is-active' : '';
    return `
      <button
        type="button"
        class="cyc-br-item ${activeCls}"
        data-select-bc-sku="${esc(product.sku)}"
        data-select-bc-idx="${idx}"
        data-select-bc-val="${esc(bc)}"
        title="Switch barcode #${idx + 1} (${esc(bc)}) &amp; copy"
      >
        ${barcodes.length > 1 ? `<span class="cyc-br-lbl">#${idx + 1}</span>` : ''}
        <span class="cyc-br-val">${esc(bc)}</span>
      </button>
    `;
  }).join('');
  const locationsRowsHtml = (product.locations || [])
    .map((loc: CycleLocationRow, lIdx: number) => renderLocationRowHtml(batch, product, loc, lIdx, helpers))
    .join('');
  const liveMap = helpers.liveStockBySku;
  return `
    <article
      class="cyc-item-card ${fullyChecked ? 'is-card-checked' : ''} ${hasDiscrepancy ? 'is-card-discrepancy' : ''} ${product.isMultiLocation ? 'is-card-multi' : ''}"
      id="cyc-item-${esc(product.sku)}"
      data-sku="${esc(product.sku)}"
    >
      <header class="cyc-item-card-head">
        <div class="cyc-item-head-left">
          <span class="cyc-item-seq">#${product.portalIndex}</span>
          <button type="button" class="cyc-sku-chip" data-copy-sku="${esc(product.sku)}" title="Tap to copy SKU">
            <span class="cyc-sku-prefix">SKU</span>
            <strong>${esc(product.sku)}</strong>
          </button>
          <span class="cyc-loc-count-badge ${locBadgeClass}">
            ${esc(locBadgeText)}
          </span>
          ${product.isWeighted ? '<span class="cyc-weighted-badge" title="Weighted product">⚖️ Weighted</span>' : ''}
        </div>
        <div class="cyc-item-head-right">
          ${(() => {
            const live = liveMap.get(String(product.sku));
            const snapTotal = helpers.getProductEffectiveTotalQty({ ...product, sku: '__snap_only__' });
            const effTotal = helpers.getProductEffectiveTotalQty(product);
            const hasLive = !!(live && !live.loading && (live.available != null || live.locationsTotal != null));
            const pillLiveCls = hasLive ? (effTotal !== snapTotal ? 'is-live-diff' : 'is-live-fresh') : '';
            const eyeBtnCls = live && live.loading
              ? 'is-loading'
              : hasLive
                ? (effTotal !== snapTotal ? 'is-live-diff' : 'is-live-ok')
                : '';
            return `
              <div class="cyc-total-onhand-pill ${effTotal <= 0 ? 'is-zero-qty' : ''} ${pillLiveCls}" data-live-total-pill="${esc(product.sku)}" data-snap-total="${snapTotal}" title="Aggregated Total Quantity across all locations">
                <span class="cyc-total-onhand-lbl">${hasLive ? 'Live Total:' : (product.locationCount > 1 ? `Total (${product.locationCount} Locs):` : 'Total On-Hand:')}</span>
                <strong class="cyc-total-onhand-val">${effTotal}</strong>
              </div>
              <button type="button" class="cyc-live-eye-btn ${eyeBtnCls}" data-live-eye-sku="${esc(product.sku)}" data-live-eye-pid="${esc(product.id || '')}" title="Instant DMart Live Stock check per location &amp; total (علامة العين للفحص الفوري)">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                <span data-live-eye-lbl="${esc(product.sku)}">${live && live.loading ? '...' : (hasLive ? 'Live ✓' : 'Live')}</span>
              </button>
            `;
          })()}
          <button type="button" class="cyc-open-picker-btn" data-open-picker-sku="${esc(product.sku)}" title="Open this SKU in Main Picker for Live Stock &amp; Stock Adjust (±)">
            <span>Picker / Adjust</span>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M7 7h10v10"/></svg>
          </button>
        </div>
      </header>
      <div class="cyc-item-card-body">
        <div class="cyc-item-col-product">
          <div class="cyc-item-img-wrap" data-zoom-src="${esc(imgSrc)}" title="Tap to zoom image">
            <img
              class="cyc-item-img"
              src="${esc(imgSrc)}"
              alt="${esc(product.name)}"
              loading="lazy"
              decoding="async"
              data-fallbacks="${esc(imgFallbacks)}"
            >
            <span class="cyc-img-zoom-tag">🔍</span>
          </div>
          <div class="cyc-item-info">
            <h4 class="cyc-item-title">${esc(product.name)}</h4>
            <div class="cyc-item-QuickMeta">
              <span>Primary Aisle: <strong>${esc(product.locations[0]?.locationName || '—')}</strong></span>
            </div>
            <div class="cyc-live-breakdown-slot" data-live-breakdown-sku="${esc(product.sku)}" ${liveMap.has(String(product.sku)) && !liveMap.get(String(product.sku)).loading ? '' : 'hidden'}>
              ${renderLiveBreakdownHtml(liveMap.get(String(product.sku)))}
            </div>
          </div>
        </div>
        <div class="cyc-item-col-locations">
          <div class="cyc-locations-header">
            <span class="cyc-locations-heading">
              Shelf Locations Breakdown (${product.locationCount})
            </span>
            ${product.isMultiLocation
              ? '<span class="cyc-multi-hint">Check all listed locations before confirming</span>'
              : ''}
          </div>
          <div class="cyc-locations-list">
            ${locationsRowsHtml}
          </div>
        </div>
        <div class="cyc-item-col-barcode">
          <div
            class="cyc-bc-wrap ${helpers.effectiveCycleUseQr() ? 'is-qr' : 'is-code128'}"
            data-bc-value="${esc(activeBc)}"
            title="Tap barcode to enlarge for long-range scanning"
            role="button"
            tabindex="0"
          >
            <svg id="cyc-bc-svg-${esc(product.sku.replace(/[^0-9A-Za-z_-]/g, ''))}"></svg>
          </div>
          <div class="cyc-bc-actions-row">
            <span class="cyc-bc-scan-hint">Tap barcode to Zoom &middot; Scan Ready</span>
            <button type="button" class="cyc-bc-fmt-mini" data-toggle-fmt="1" title="Switch between QR Code and Code 128">
              Switch QR / 128
            </button>
          </div>
          <div class="cyc-br-list">
            ${brPillsHtml}
          </div>
        </div>
      </div>
    </article>
  `;
}
export function renderW2WLocationGroupsHtml(batch: CycleBatchRecord, helpers: any): string {
  const groups = Array.isArray(batch.locationGroups) ? batch.locationGroups : [];
  const locFilter = helpers.state.w2wLocFilter || 'ALL';
  const blocks: string[] = [];
  for (const grp of groups) {
    if (locFilter !== 'ALL' && grp.locationName !== locFilter) continue;
    const filteredProds = (grp.products || []).filter((p: any) => helpers.filterSingleProduct(batch.id, p));
    if (!filteredProds.length) continue;
    helpers.sortProductsArray(filteredProds);
    const statusCls = getStatusBadgeClass(grp.isCompleted);
    blocks.push(`
      <section class="cyc-w2w-loc-group" data-w2w-group="${esc(grp.locationName)}">
        <div class="cyc-w2w-loc-banner">
          <div class="cyc-w2w-loc-banner-left">
            <span class="cyc-w2w-loc-badge">${esc(grp.locationName)}</span>
            <span class="cyc-status-badge ${statusCls}">${esc(grp.status)}</span>
            <span class="cyc-w2w-loc-meta-pill">${filteredProds.length} SKUs &middot; ${grp.totalUnits} Units on Shelf</span>
          </div>
          <div class="cyc-w2w-loc-banner-right">
            <span class="cyc-w2w-loc-meta-pill">Picker: <strong>${esc(grp.pickerName || '—')}</strong></span>
          </div>
        </div>
        <div class="cyc-items-list">
          ${filteredProds.map((p: any) => renderItemCardHtml(batch, p, helpers)).join('')}
        </div>
      </section>
    `);
  }
  if (!blocks.length) {
    return '<div class="cyc-empty-inline">No locations or items match your current filter.</div>';
  }
  return blocks.join('');
}
export function renderBatchDetailViewHtml(batch: CycleBatchRecord, helpers: any): string {
  if (batch && batch.isW2W) return renderW2WReadOnlyDetailHtmlHelper(batch, helpers.state, helpers.liveStockBySku);
  if (!batch) return '';
  const state = helpers.state;
  const prog = helpers.getBatchProgress(batch);
  const allProducts = batch.products || [];
  const multiCount = allProducts.filter((p: CycleProductGroup) => p.isMultiLocation).length;
  const zeroQtyCount = allProducts.filter((p: CycleProductGroup) => Number(p.onHandQty || 0) <= 0).length;
  const uncheckedCount = allProducts.filter((p: CycleProductGroup) => !helpers.isProductFullyChecked(batch.id, p)).length;
  const checkedCount = allProducts.length - uncheckedCount;
  const discCount = allProducts.filter((p: CycleProductGroup) => helpers.doesProductHaveDiscrepancy(batch.id, p)).length;
  const liveDiffFn = helpers.doesCycleProductHaveLiveDiff || doesCycleProductHaveLiveDiff;
  const liveDiffCount = allProducts.filter((p: CycleProductGroup) => liveDiffFn(p, helpers.liveStockBySku)).length;
  const visibleProducts = helpers.getFilteredAndSortedBatchProducts(batch);
  const statusClass = getStatusBadgeClass(batch.isCompleted);
  const initialSlice = visibleProducts.length > 40 ? visibleProducts.slice(0, 35) : visibleProducts;
  const itemsHtml = initialSlice.map((p: CycleProductGroup) => renderItemCardHtml(batch, p, helpers)).join('');
  return `
    <div class="cyc-detail-sticky-bar">
      <div class="cyc-detail-bar-top">
        <div class="cyc-detail-nav">
          <button type="button" class="cyc-back-batches-btn" id="cycBackToBatchesBtn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
            <span>All Batches</span>
          </button>
          <div class="cyc-detail-batch-ident">
            <span class="cyc-cycle-tag">Cycle #${esc(batch.cycleReference)}</span>
            <h2 class="cyc-detail-title">Batch #${esc(batch.reference)}</h2>
            <span class="cyc-status-badge ${statusClass}">${esc(batch.status)}</span>
          </div>
        </div>
        <div class="cyc-detail-progress-cluster">
          <div class="cyc-detail-prog-text">
            <span>Verified: <strong>${prog.checkedLocations} / ${prog.totalLocations}</strong> Locations (${prog.pct}%)</span>
            ${prog.localDiscrepancies > 0
              ? `<span class="cyc-disc-pill">⚠️ ${prog.localDiscrepancies} Discrepancies</span>`
              : '<span class="cyc-ok-pill">✓ 0 Discrepancies</span>'}
          </div>
          <div class="cyc-progress-track is-compact">
            <progress class="cyc-progress-fill cyc-progress-native" max="100" value="${prog.pct}" aria-label="Progress ${prog.pct}%"></progress>
          </div>
        </div>
        <div class="cyc-detail-actions">
          <button type="button" class="cyc-btn-sm" id="cycLiveEyeAllBtn" title="Fetch instant live DMart stock for all items in this batch (Shift+Click to force re-check)">
            👁 Live Check All
          </button>
          <button type="button" class="cyc-btn-sm cyc-btn-primary" id="cycExportSummaryBtn" title="Copy summary of checked locations &amp; discrepancies">
            📋 Copy Summary
          </button>
          <button type="button" class="cyc-btn-sm" id="cycResetDraftsBtn" title="Clear local floor checkmarks for this batch">
            Reset Local Checks
          </button>
        </div>
      </div>
      <div class="cyc-detail-controls-row">
        <div class="cyc-scan-jump-wrap">
          <svg class="cyc-search-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 5v14M7 5v14M11 5v14M15 5v14M19 5v14"/></svg>
          <input
            type="text"
            id="cycItemScanInput"
            class="cyc-scan-jump-input"
            placeholder="Scan barcode or type SKU / Last 6 / Location (e.g. A03-09) to jump..."
            value="${esc(state.itemSearchQuery)}"
            autocomplete="off"
          >
          ${state.itemSearchQuery ? '<button type="button" class="cyc-input-clear" id="cycItemScanClear" aria-label="Clear search">&times;</button>' : ''}
          <button type="button" class="cyc-pelican-scan-btn" id="cycPelicanCamBtn" title="Scan item with Camera (Pelican Mode)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          </button>
        </div>
        <div class="cyc-item-filter-pills" role="tablist">
          <button type="button" class="cyc-pill-btn ${state.itemFilter === 'all' ? 'is-active' : ''}" data-item-filter="all">
            All (${allProducts.length})
          </button>
          <button type="button" class="cyc-pill-btn is-multi-pill ${state.itemFilter === 'multi' ? 'is-active' : ''}" data-item-filter="multi">
            Multi-Location (${multiCount})
          </button>
          <button type="button" class="cyc-pill-btn is-zero-pill ${state.itemFilter === 'zero' ? 'is-active' : ''}" data-item-filter="zero" title="Show only items with 0 Total System On-Hand Qty">
            0 Qty (${zeroQtyCount})
          </button>
          <button type="button" class="cyc-pill-btn ${state.itemFilter === 'unchecked' ? 'is-active' : ''}" data-item-filter="unchecked">
            Unchecked (${uncheckedCount})
          </button>
          <button type="button" class="cyc-pill-btn is-disc-pill ${state.itemFilter === 'discrepancy' ? 'is-active' : ''}" data-item-filter="discrepancy">
            Discrepancies (${discCount})
          </button>
          <button type="button" class="cyc-pill-btn is-disc-pill ${state.itemFilter === 'live_diff' ? 'is-active' : ''}" id="cycLiveDiffFilterBtn" data-item-filter="live_diff" title="Show only items where Live DMart Qty differs from System On-Hand Qty">
            ⚡ Live Diff (${liveDiffCount})
          </button>
          <button type="button" class="cyc-pill-btn ${state.itemFilter === 'checked' ? 'is-active' : ''}" data-item-filter="checked">
            Done (${checkedCount})
          </button>
        </div>
        <div class="cyc-sort-wrap">
          <label for="cycItemSortSelect" class="cyc-sort-lbl">Sort:</label>
          <select id="cycItemSortSelect" class="cyc-sort-select" aria-label="Sort batch items by location or Total System On-Hand Quantity">
            <option value="aisle" ${state.itemSort === 'aisle' ? 'selected' : ''}>Walk-Path (Aisle A01 &rarr; Z99)</option>
            <option value="qty_asc" ${state.itemSort === 'qty_asc' ? 'selected' : ''}>Quantity: Low &rarr; High (0 Qty First)</option>
            <option value="qty_desc" ${state.itemSort === 'qty_desc' ? 'selected' : ''}>Quantity: High &rarr; Low (System On-Hand)</option>
            <option value="multi_first" ${state.itemSort === 'multi_first' ? 'selected' : ''}>Multi-Location First</option>
            <option value="portal" ${state.itemSort === 'portal' ? 'selected' : ''}>Portal Sequence (#1 &rarr; #N)</option>
          </select>
        </div>
      </div>
    </div>
    ${batch.isW2W ? `
      <div class="cyc-w2w-subbar">
        <div class="cyc-mode-pills" role="tablist" aria-label="Wall to Wall View Mode">
          <button type="button" class="cyc-mode-pill-btn ${state.w2wViewMode === 'location' ? 'is-active' : ''}" data-w2w-view-mode="location">
            <span>Per Batch/Location</span>
            <span class="cyc-mode-pill-count">${(batch.locationGroups || []).length}</span>
          </button>
          <button type="button" class="cyc-mode-pill-btn ${state.w2wViewMode === 'sku' ? 'is-active' : ''}" data-w2w-view-mode="sku">
            <span>Per SKUs</span>
            <span class="cyc-mode-pill-count">${allProducts.length}</span>
          </button>
        </div>
        ${state.w2wViewMode === 'location' && Array.isArray(batch.locationGroups) && batch.locationGroups.length ? `
          <div class="cyc-w2w-loc-pills">
            <button type="button" class="cyc-w2w-loc-chip ${state.w2wLocFilter === 'ALL' ? 'is-active' : ''}" data-w2w-loc-filter="ALL">
              All Locations (${batch.locationGroups.length})
            </button>
            ${batch.locationGroups.map((g: any) => `
              <button type="button" class="cyc-w2w-loc-chip ${state.w2wLocFilter === g.locationName ? 'is-active' : ''}" data-w2w-loc-filter="${esc(g.locationName)}">
                ${esc(g.locationName)} (${(g.products || []).length})
              </button>
            `).join('')}
          </div>
        ` : ''}
      </div>
    ` : ''}
    <div class="cyc-items-list" id="cycItemsList">
      ${
        batch.isW2W && state.w2wViewMode === 'location'
          ? renderW2WLocationGroupsHtml(batch, helpers)
          : (itemsHtml || '<div class="cyc-empty-inline">No items in this batch match your current filter.</div>')
      }
    </div>
  `;
}
export function applyLiveEyeDomUpdate(mountEl: HTMLElement, skuStr: string, liveRec: any): number {
  const liveLocMap = new Map<string, any>();
  for (const ll of liveRec.locations) {
    if (ll && ll.locationName) liveLocMap.set(String(ll.locationName).trim().toUpperCase(), Number(ll.qty || 0));
  }
  const liveTotalVal =
    liveRec.locationsTotal != null && liveRec.locationsTotal > 0
      ? liveRec.locationsTotal
      : liveRec.available != null
        ? liveRec.available
        : 0;
  mountEl.querySelectorAll(`.cyc-item-card[data-sku="${CSS.escape(skuStr)}"]`).forEach((card: HTMLElement) => {
    const totalPill = card.querySelector(`[data-live-total-pill="${CSS.escape(skuStr)}"]`) as HTMLElement | null;
    const snapTotal = totalPill ? Number(totalPill.getAttribute('data-snap-total') || 0) : liveTotalVal;
    const isTotalDiff = liveTotalVal !== snapTotal;
    if (totalPill) {
      totalPill.classList.remove('is-live-fresh', 'is-live-diff');
      totalPill.classList.add(isTotalDiff ? 'is-live-diff' : 'is-live-fresh');
      const lbl = totalPill.querySelector('.cyc-total-onhand-lbl') as HTMLElement | null;
      const val = totalPill.querySelector('.cyc-total-onhand-val') as HTMLElement | null;
      if (lbl) lbl.textContent = 'Live Total:';
      if (val) val.textContent = String(liveTotalVal);
    }
    const eyeBtn = card.querySelector(`[data-live-eye-sku="${CSS.escape(skuStr)}"]`) as HTMLButtonElement | null;
    if (eyeBtn) {
      eyeBtn.classList.remove('is-loading', 'is-live-ok', 'is-live-diff');
      eyeBtn.classList.add(isTotalDiff ? 'is-live-diff' : 'is-live-ok');
      const lbl = eyeBtn.querySelector(`[data-live-eye-lbl="${CSS.escape(skuStr)}"]`) as HTMLElement | null;
      if (lbl) lbl.textContent = 'Live ✓';
    }
    const breakdownSlot = card.querySelector(`[data-live-breakdown-sku="${CSS.escape(skuStr)}"]`) as HTMLElement | null;
    if (breakdownSlot) {
      breakdownSlot.innerHTML = renderLiveBreakdownHtml(liveRec);
      breakdownSlot.hidden = false;
      breakdownSlot.removeAttribute('hidden');
    }
    const hasExplicitLiveLocs = liveLocMap.size > 0;
    const locBoxes = card.querySelectorAll<HTMLElement>('[data-live-loc-box]');
    locBoxes.forEach((box: HTMLElement) => {
      const locName = (box.getAttribute('data-live-loc-box') || '').trim().toUpperCase();
      const snapQty = Number(box.getAttribute('data-snap-qty') || 0);
      const isGenericShelf = !locName || locName === 'MAIN-SHELF' || locName === 'UNSPECIFIED-LOCATION' || locName === '—';
      const newLocQty = liveLocMap.has(locName)
        ? liveLocMap.get(locName)
        : hasExplicitLiveLocs && !isGenericShelf
          ? 0
          : locBoxes.length === 1 && liveRec.available != null
            ? liveRec.available
            : snapQty;
      box.classList.remove('is-live-fresh', 'is-live-diff');
      box.classList.add(newLocQty !== snapQty ? 'is-live-diff' : 'is-live-fresh');
      const sLbl = box.querySelector('.cyc-sys-lbl') as HTMLElement | null;
      const sVal = box.querySelector('.cyc-sys-val') as HTMLElement | null;
      if (sLbl) sLbl.textContent = 'Live Qty';
      if (sVal) sVal.textContent = String(newLocQty);
    });
  });
  return liveTotalVal;
}

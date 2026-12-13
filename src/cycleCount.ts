import type { CycleBatchRecord, CycleProductGroup, CycleLocationRow } from './types/contracts.js';
/* cycleCount.ts — Cycle Count & Read-Only W2W Workspace Controller */
import * as barcodeLib from './barcode.js';
import { copyTextToClipboard } from './utils.js';
import { resolveShelfProductsForBatch, openShelfProductQrModalForBatch, exportBatchSummaryText as exportBatchSummaryTextHelper, W2W_PAGE_WINDOW_SIZE, collectW2WVisibleSkusForLiveEye, renderW2WIncrementalSliceHtml } from './cycleCountShelf.js';
import { requestW2WDetailBridgeOnly, requestW2WMorePages, requestLiveProductStockForEye, requestBatchLiveProductStockForEye, cancelBatchLiveProductStockForEye, fetchCycleDataSmart, } from './cycleCountBridge.js';
import { renderTopHeaderHtml as renderTopHeaderHtmlView, renderBatchListViewHtml as renderBatchListViewHtmlView, renderItemCardHtml as renderItemCardHtmlView, renderW2WLocationGroupsHtml as renderW2WLocationGroupsHtmlView, renderBatchDetailViewHtml as renderBatchDetailViewHtmlView, applyLiveEyeDomUpdate, doesCycleProductHaveLiveDiff } from './cycleCountView.js';
import * as warehouse from './warehouse.js';
import * as dmartAdjust from './dmartAdjust.js';
import * as search from './search.js';
import * as image from './image.js';
import { quickGetSettings } from './appSettingsQuick.js';
import { normalizeCycleKpi, normalizeCycleListPayload, normalizeW2WTaskListPayload, hydrateW2WTaskDetail, normalizeW2WDetailAggregate, mergeW2WIncrementalWave, productMatchesCycleQuery, findProductByScanCode, getBuiltInHarFallbackSnapshot, } from './cycleCountParse.js';
const SNAPSHOT_STORAGE_PREFIX = 'smouha_cycle_snapshot_v1_';
const DRAFTS_STORAGE_KEY = 'smouha_cycle_drafts_v1';
const LIVE_EYE_FRESH_TTL_MS = 30_000;
let mountEl: any = null;
let headerBtnEl: any = null;
let appCallbacks = { toast: () => {}, playScanFeedback: () => {}, openInPicker: () => {},
  openPelicanScanner: () => {}, };
const liveStockBySku = new Map<string, any>();
let w2wDetailRequestSeq = 0;
const state: any = { isOpen: false,
  taskMode: 'cycle',      // 'cycle' (Cycle Count Tasks) | 'w2w' (Wall To Wall Count Tasks)
  w2wTab: 'locations',    // 'locations' | 'products' | 'recounts'
  w2wDiscrepancyFilter: 'all', // 'all' | 'location_level' | 'total_stock'
  w2wLocationStatusFilter: 'ALL', // 'ALL' | 'UNASSIGNED' | 'IN_PROGRESS' | 'COMPLETED'
  w2wLiveDiffOnly: false, w2wViewMode: 'location', w2wLocFilter: 'ALL',
  w2wProvenance: 'unavailable', // 'live' | 'cached' | 'unavailable'
  w2wDetailLoading: false, w2wDetailError: null, w2wSearchQuery: '', w2wRenderLimit: W2W_PAGE_WINDOW_SIZE,
  w2wLoadingMore: false, w2wSyncingAll: false, w2wTasks: [], domRenderLimit: 120,
  subView: 'batches', // 'batches' | 'detail'
  loading: false, error: null, fromCache: false, fetchedAt: null, page: 1, perPage: 10,
  kpi: normalizeCycleKpi({}), cycles: [], batches: [], totalCycles: 0,
  batchFilter: 'all', // 'all' | 'open' | 'completed'
  batchSearchQuery: '', activeBatchId: null,
  itemFilter: 'all', // 'all' | 'multi' | 'unchecked' | 'discrepancy' | 'checked'
  itemSort: 'aisle', // 'aisle' | 'qty_asc' | 'qty_desc' | 'multi_first' | 'portal'
  itemSearchQuery: '',
  selectedBarcodeIdxBySku: new Map<string, any>(), // sku -> index in barcodes[]
  drafts: {}, // "${batchId}::${sku}::${locationName}" -> { checked: bool, countVal: string, at: number }
};
let barcodeObserver: any = null;
function loadDrafts() { try { const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
    if (raw) { const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') { state.drafts = parsed;
        return; } }
  } catch (e) {}
  state.drafts = {}; }
let _draftSaveTimer: any = null;
function saveDrafts() { if (_draftSaveTimer) clearTimeout(_draftSaveTimer);
  _draftSaveTimer = setTimeout(() => { _draftSaveTimer = null;
    try { const keys = Object.keys(state.drafts);
      if (keys.length > 2500) {
        const sorted = keys.sort((a: string, b: string) => (state.drafts[a]?.at || 0) - (state.drafts[b]?.at || 0));
        for (let i = 0; i < sorted.length - 2000; i++) { delete state.drafts[sorted[i]]; } }
      localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(state.drafts));
    } catch (e) {}
  }, 60); }
function draftKey(batchId: string, sku: string, locationName: string) {
  return `${String(batchId)}::${String(sku)}::${String(locationName || 'UNSPECIFIED-LOCATION').toUpperCase()}`; }
function getLocationDraft(batchId: string, sku: string, locationName: string) {
  return state.drafts[draftKey(batchId, sku, locationName)] || { checked: false, countVal: '' }; }
function setLocationDraft(batchId: string, sku: string, locationName: string, patch: any) {
  const k = draftKey(batchId, sku, locationName);
  const prev = state.drafts[k] || { checked: false, countVal: '' };
  state.drafts[k] = { checked: patch.checked !== undefined ? !!patch.checked : !!prev.checked,
    countVal: patch.countVal !== undefined ? String(patch.countVal) : String(prev.countVal ?? ''),
    at: Date.now(), };
  saveDrafts(); }
function clearBatchDrafts(batchId: string) {
  const prefix = `${String(batchId)}::`;
  for (const k of Object.keys(state.drafts)) { if (k.startsWith(prefix)) delete state.drafts[k]; }
  saveDrafts(); }
let _snapSaveTimer: any = null;
function saveWarehouseSnapshot(warehouseId: string, kpi: any, rawList: any, fetchedAt: any, w2wData: any = null) {
  if (!warehouseId) return;
  if (_snapSaveTimer) clearTimeout(_snapSaveTimer);
  _snapSaveTimer = setTimeout(() => { _snapSaveTimer = null;
    try { let savedW2W = w2wData;
      if (!savedW2W) { try { const prev = loadWarehouseSnapshot(warehouseId);
          if (prev && prev.w2wData) savedW2W = prev.w2wData;
        } catch (e) {} }
      const payload = { warehouseId, kpi, rawList, w2wData: savedW2W || null,
        fetchedAt: fetchedAt || Date.now(), };
      localStorage.setItem(SNAPSHOT_STORAGE_PREFIX + warehouseId, JSON.stringify(payload));
    } catch (e) {}
  }, 30); }
function loadWarehouseSnapshot(warehouseId: string) { if (!warehouseId) return null;
  try { const raw = localStorage.getItem(SNAPSHOT_STORAGE_PREFIX + warehouseId);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) { return null; } }
function effectiveCycleUseQr() { const s = quickGetSettings();
  if (s.performanceMode) return false;
  try { if (window.__smouhaCycleFmtOverride === 'qr') return true;
    if (window.__smouhaCycleFmtOverride === '128') return false;
  } catch (e) {}
  return false; }
function toggleGlobalBarcodeFormat(targetFormat?: any) {
  const nextQr = targetFormat ? targetFormat === 'qr' : !effectiveCycleUseQr();
  try { window.__smouhaCycleFmtOverride = nextQr ? 'qr' : '128';
    window.__smouhaFormatOverride = nextQr ? 'qr' : '128';
  } catch (e) {}
  try { const floatBtn = document.getElementById('barcodeFormatSwitch') as any;
    if (floatBtn) { const lab = floatBtn.querySelector('.bfs-label') as any;
      if (lab) lab.textContent = nextQr ? 'QR' : '128'; }
  } catch (e) {}
  try { window.dispatchEvent(new CustomEvent('smouha:settings-barcode'));
  } catch (e) {}
  refreshVisibleCycleBarcodes(); }
function warmAppCachesFromBatches(batches: any) { if (!Array.isArray(batches) || !batches.length) return;
  setTimeout(() => { try { const toPreload: any[] = [];
      const batchEntries: any[] = [];
      const seen = new Set<string>();
      for (const b of batches || []) { for (const p of b.products || []) { if (!p || !p.sku) continue;
          if (p.id && dmartAdjust && dmartAdjust.rememberProductId) {
            dmartAdjust.rememberProductId(p.sku, p.id); }
          if (!seen.has(p.sku)) { seen.add(p.sku);
            batchEntries.push({ sku: p.sku, name: p.name, barcodes: p.barcodes, image: p.imageUrl || '',
              productId: p.id || null, });
            if (p.imageUrl && toPreload.length < 18) {
              toPreload.push({ sku: p.sku, image: p.imageUrl }); } } } }
      if (search.registerDmartProductsBatch) { search.registerDmartProductsBatch(batchEntries); }
      if (toPreload.length && image.preloadImages) { image.preloadImages(toPreload, 18); }
    } catch (e) {}
  }, 45); }
async function loadCycles({ force = false, keepSubView = true }: any = {}) {
  const whId = (warehouse.getSelectedId && warehouse.getSelectedId()) || 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';
  state.loading = true;
  state.error = null;
  if (!keepSubView) { state.subView = 'batches';
    state.activeBatchId = null; }
  renderCycleWorkspace();
  const res = await fetchCycleDataSmart(whId, { page: state.page, perPage: state.perPage, force, });
  state.loading = false;
  if (res.ok && (res.listData || res.w2wData)) { state.fromCache = false;
    state.fetchedAt = (res.listData && res.listData.fetchedAt) || (res.w2wData && res.w2wData.fetchedAt) || Date.now();
    if (res.kpiData) { state.kpi = normalizeCycleKpi(res.kpiData); }
    if (res.listData) { const parsed = normalizeCycleListPayload(res.listData);
      state.cycles = parsed.cycles;
      state.batches = parsed.batches;
      state.totalCycles = parsed.totalCycles;
      warmAppCachesFromBatches(state.batches); }
    if (res.w2wData && (res.w2wData.raw || res.w2wData.list)) {
      const rawW2W = res.w2wData.raw || res.w2wData.list;
      const w2wNorm = normalizeW2WTaskListPayload(rawW2W, res.w2wData.detailsByTaskId || {});
      state.w2wTasks = w2wNorm.tasks || [];
      state.w2wProvenance = 'live';
      if (state.w2wTasks.length) { warmAppCachesFromBatches(state.w2wTasks); } }
    saveWarehouseSnapshot( whId, state.kpi, res.listData ? (res.listData.raw || res.listData) : null,
      state.fetchedAt, res.w2wData || null );
    updateHeaderBadge();
    renderCycleWorkspace();
    return; }
  const DEFAULT_DS60_WAREHOUSE_ID = 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';
  const snap =
    loadWarehouseSnapshot(whId) ||
    (whId === DEFAULT_DS60_WAREHOUSE_ID ? getBuiltInHarFallbackSnapshot() : null);
  if (snap && snap.w2wData && (snap.w2wData.raw || snap.w2wData.list)) {
    const w2wNorm = normalizeW2WTaskListPayload(snap.w2wData.raw || snap.w2wData.list, snap.w2wData.detailsByTaskId || {});
    state.w2wTasks = w2wNorm.tasks || [];
    state.w2wProvenance = 'cached';
    if (state.w2wTasks.length) { warmAppCachesFromBatches(state.w2wTasks); }
  } else { state.w2wTasks = [];
    state.w2wProvenance = 'unavailable'; }
  if (snap && snap.rawList) { state.fromCache = true;
    state.fetchedAt = snap.fetchedAt || null;
    if (snap.kpi) state.kpi = normalizeCycleKpi(snap.kpi);
    const parsed = normalizeCycleListPayload(snap.rawList);
    state.cycles = parsed.cycles;
    state.batches = parsed.batches;
    state.totalCycles = parsed.totalCycles;
    state.error = (res.error && res.error.message) || 'Showing last cached snapshot (Bridge offline)';
    warmAppCachesFromBatches(state.batches);
    updateHeaderBadge();
    renderCycleWorkspace();
    return; }
  state.error = (res.error && res.error.message) || 'Could not connect to DMart Bridge.';
  updateHeaderBadge();
  renderCycleWorkspace(); }
function getBatchProgress(batch: CycleBatchRecord) { if (!batch || !Array.isArray(batch.products)) {
    return { checkedLocations: 0, totalLocations: 0, pct: 0, localDiscrepancies: 0 }; }
  let checkedLocations = 0;
  let totalLocations = 0;
  let localDiscrepancies = 0;
  for (const p of batch.products) { for (const loc of p.locations || []) { totalLocations += 1;
      const d = getLocationDraft(batch.id, p.sku, loc.locationName);
      const hasLocalCount = d.countVal !== '' && !Number.isNaN(Number(d.countVal));
      const isChecked = !!d.checked || hasLocalCount || loc.effectivePortalCount != null;
      if (isChecked) checkedLocations += 1;
      if (hasLocalCount) { const diff = Number(d.countVal) - loc.systemQty;
        if (Math.abs(diff) > 0.0001) localDiscrepancies += 1;
      } else if (loc.portalDiscrepancy != null && Math.abs(loc.portalDiscrepancy) > 0.0001) {
        localDiscrepancies += 1; } } }
  const pct = totalLocations > 0 ? Math.round((checkedLocations / totalLocations) * 100) : 0;
  return { checkedLocations, totalLocations, pct, localDiscrepancies }; }
function isProductFullyChecked(batchId: string, product: CycleProductGroup) {
  if (!product || !Array.isArray(product.locations) || !product.locations.length) return false;
  return product.locations.every((loc: CycleLocationRow) => {
    const d = getLocationDraft(batchId, product.sku, loc.locationName);
    return !!d.checked || (d.countVal !== '' && !Number.isNaN(Number(d.countVal))) || loc.effectivePortalCount != null; }); }
function doesProductHaveDiscrepancy(batchId: string, product: CycleProductGroup) {
  if (!product || !Array.isArray(product.locations)) return false;
  return product.locations.some((loc: CycleLocationRow) => {
    const d = getLocationDraft(batchId, product.sku, loc.locationName);
    if (d.countVal !== '' && !Number.isNaN(Number(d.countVal))) {
      return Math.abs(Number(d.countVal) - loc.systemQty) > 0.0001; }
    return loc.portalDiscrepancy != null && Math.abs(loc.portalDiscrepancy) > 0.0001; }); }
function updateHeaderBadge() { if (!headerBtnEl) return;
  const openBatches = (state.batches || []).filter((b: CycleBatchRecord) => !b.isCompleted).length;
  let badge = headerBtnEl.querySelector('.cycle-header-badge') as any;
  if (openBatches > 0) { if (!badge) { badge = document.createElement('span');
      badge.className = 'cycle-header-badge';
      headerBtnEl.appendChild(badge); }
    badge.textContent = String(openBatches);
    badge.hidden = false;
  } else if (badge) { badge.hidden = true; } }
function copyToClipboard(text: any, label: string = 'Copied') {
  copyTextToClipboard(text, () => appCallbacks.toast(label)); }
const COPY_AFFORDANCE_HTML =
  '<span class="barcode-copy-affordance" aria-hidden="true"><svg class="copy-icon-svg" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></span>';
async function openShelfProductQrModal(locationName: string, preferredSku: any = '') {
  return openShelfProductQrModalForBatch(getActiveBatch(), locationName, preferredSku, copyToClipboard, COPY_AFFORDANCE_HTML); }
function disconnectBarcodeObserver() { if (barcodeObserver) { barcodeObserver.disconnect();
    barcodeObserver = null; } }
let _cycSlotFallbackSeq = 0;
async function renderCardBarcodeSlot(cardEl: any) { if (!cardEl) return;
  const wrap = cardEl.querySelector('.cyc-bc-wrap') as any;
  if (!wrap) return;
  const sku = cardEl.dataset.sku || '';
  const bcValue = wrap.dataset.bcValue || sku;
  if (!bcValue) return;
  const hasExplicitOverride =
    typeof (window as any).__smouhaCycleFmtOverride === 'string' &&
    ((window as any).__smouhaCycleFmtOverride === 'qr' || (window as any).__smouhaCycleFmtOverride === '128');
  const useQr =
    !quickGetSettings().performanceMode && wrap.dataset.forceQr === '1' && !hasExplicitOverride
      ? true
      : effectiveCycleUseQr();
  if (!wrap.dataset.slotUid) {
    wrap.dataset.slotUid = `${sku.replace(/[^0-9A-Za-z_-]/g, '')}-${++_cycSlotFallbackSeq}`; }
  const slotId = `cyc-bc-svg-${wrap.dataset.slotUid}`;
  const currentRenderedVal = wrap.dataset.renderedVal || '';
  const currentRenderedFmt = wrap.dataset.renderedFmt || '';
  const targetFmt = useQr ? 'qr' : '128';
  if (currentRenderedVal === bcValue && currentRenderedFmt === targetFmt && wrap.querySelector('svg')) {
    return; }
  wrap.dataset.renderedVal = bcValue;
  wrap.dataset.renderedFmt = targetFmt;
  const svg = await barcodeLib.renderBarcodeInSlot(wrap, bcValue, { useQr, slotId, });
  if (svg && wrap.isConnected) { wrap.onclick = (e: Event) => { e.stopPropagation();
      const liveSvg = wrap.querySelector('svg') as any;
      if (liveSvg) { image.openZoom(barcodeLib.svgToDataUrl(liveSvg)); }
    }; } }
function setupBarcodeLazyObserver() { disconnectBarcodeObserver();
  if (!mountEl) return;
  const cards = Array.from(mountEl.querySelectorAll('.cyc-item-card')) as HTMLElement[];
  if (!cards.length) return;
  if (!('IntersectionObserver' in window)) { cards.forEach((c: HTMLElement) => renderCardBarcodeSlot(c));
    return; }
  barcodeObserver = new IntersectionObserver( (entries: any) => { for (const entry of entries) {
        if (entry.isIntersecting) { renderCardBarcodeSlot(entry.target); } }
    }, { rootMargin: '360px 0px', threshold: 0.01 } );
  cards.forEach((card: any, idx: number) => { card.dataset.w2wBcObserved = '1';
    if (idx < 6) { renderCardBarcodeSlot(card); }
    barcodeObserver.observe(card); }); }
/** Called when user toggles QR <-> Code128 from either floating button or toolbar. */
export function refreshVisibleCycleBarcodes() { if (!state.isOpen || !mountEl) return;
  const useQr = effectiveCycleUseQr();
  mountEl.querySelectorAll('[data-cyc-fmt]').forEach((btn: HTMLElement) => {
    const isThisActive = (btn.dataset.cycFmt === 'qr') === useQr;
    btn.classList.toggle('is-active', isThisActive);
    btn.setAttribute('aria-pressed', String(isThisActive)); });
  mountEl.querySelectorAll('.cyc-item-card').forEach((card: HTMLElement) => {
    const wrap = card.querySelector('.cyc-bc-wrap') as any;
    if (wrap) { wrap.dataset.renderedFmt = ''; }
    renderCardBarcodeSlot(card); }); }
function exportBatchSummaryText(batch: CycleBatchRecord) { exportBatchSummaryTextHelper(batch, {
    getBatchProgress, getLocationDraft, copyToClipboard, }); }
function getViewHelpers() { return { state, liveStockBySku, getLocationDraft, getBatchProgress,
    isProductFullyChecked, doesProductHaveDiscrepancy, doesCycleProductHaveLiveDiff,
    getProductEffectiveTotalQty, filterSingleProduct, sortProductsArray, getFilteredAndSortedBatchProducts,
    effectiveCycleUseQr, }; }
function getActiveModeBatches() {
  return state.taskMode === 'w2w' ? (state.w2wTasks || []) : (state.batches || []); }
function getFilteredBatches() { let list = getActiveModeBatches();
  if (state.batchFilter === 'open') { list = list.filter((b: CycleBatchRecord) => !b.isCompleted);
  } else if (state.batchFilter === 'completed') {
    list = list.filter((b: CycleBatchRecord) => b.isCompleted); }
  const q = String(state.batchSearchQuery || '').trim().toLowerCase();
  if (q) { list = list.filter((b: CycleBatchRecord) => {
      if (String(b.reference).toLowerCase().includes(q)) return true;
      if (String(b.cycleReference).toLowerCase().includes(q)) return true;
      if (String(b.status).toLowerCase().includes(q)) return true;
      if (b.pickedBy && String(b.pickedBy).toLowerCase().includes(q)) return true;
      return (b.products || []).some((p: any) => productMatchesCycleQuery(p, q)); }); }
  return list; }
function getActiveBatch() { if (!state.activeBatchId) return null;
  return (
    (state.batches || []).find((b: CycleBatchRecord) => String(b.id) === String(state.activeBatchId)) ||
    (state.w2wTasks || []).find((b: CycleBatchRecord) => String(b.id) === String(state.activeBatchId)) ||
    null
  ); }
function getProductEffectiveTotalQty(p: any) { if (!p) return 0;
  const live = liveStockBySku.get(String(p.sku || ''));
  if (live && !live.loading) {
    if (Number.isFinite(Number(live.locationsTotal)) && Number(live.locationsTotal) > 0) {
      return Number(live.locationsTotal); }
    if (Number.isFinite(Number(live.available))) { return Number(live.available); } }
  if (Array.isArray(p.locations) && p.locations.length > 0) {
    const sumLocs = p.locations.reduce((sum: any, l: CycleLocationRow) => {
      if (l.isUnspecified || (l.locationType === 'RECEIVING' && Number(l.systemQty || 0) <= 0)) return sum;
      return sum + Math.max(0, Number(l.systemQty || 0));
    }, 0);
    if (sumLocs > 0) return Number(sumLocs.toFixed(3)); }
  if (Number.isFinite(Number(p.totalSystemQty))) return Number(p.totalSystemQty);
  return Number(p.onHandQty || 0); }
function filterSingleProduct(batchId: string, p: any) {
  if (state.itemFilter === 'multi' && !p.isMultiLocation) return false;
  if (state.itemFilter === 'zero' && getProductEffectiveTotalQty(p) > 0) return false;
  if (state.itemFilter === 'unchecked' && isProductFullyChecked(batchId, p)) return false;
  if (state.itemFilter === 'checked' && !isProductFullyChecked(batchId, p)) return false;
  if (state.itemFilter === 'discrepancy' && !doesProductHaveDiscrepancy(batchId, p)) return false;
  if (state.itemFilter === 'live_diff' && !doesCycleProductHaveLiveDiff(p, liveStockBySku)) return false;
  if (state.itemSearchQuery && !productMatchesCycleQuery(p, state.itemSearchQuery)) return false;
  return true; }
function sortProductsArray(list: any) { if (state.itemSort === 'aisle') { list.sort((a: any, b: any) =>
      a.primaryAisleSortKey.localeCompare(b.primaryAisleSortKey, undefined, { numeric: true, sensitivity: 'base' }) ||
      (a.portalIndex - b.portalIndex) );
  } else if (state.itemSort === 'qty_asc') { list.sort((a: any, b: any) =>
      (getProductEffectiveTotalQty(a) - getProductEffectiveTotalQty(b)) ||
      a.primaryAisleSortKey.localeCompare(b.primaryAisleSortKey, undefined, { numeric: true, sensitivity: 'base' }) ||
      (a.portalIndex - b.portalIndex) );
  } else if (state.itemSort === 'qty_desc') { list.sort((a: any, b: any) =>
      (getProductEffectiveTotalQty(b) - getProductEffectiveTotalQty(a)) ||
      a.primaryAisleSortKey.localeCompare(b.primaryAisleSortKey, undefined, { numeric: true, sensitivity: 'base' }) ||
      (a.portalIndex - b.portalIndex) );
  } else if (state.itemSort === 'multi_first') {
    list.sort((a: any, b: any) => (b.locationCount - a.locationCount) || (a.portalIndex - b.portalIndex));
  } else { list.sort((a: any, b: any) => a.portalIndex - b.portalIndex); }
  return list; }
function getFilteredAndSortedBatchProducts(batch: CycleBatchRecord) {
  if (!batch || !Array.isArray(batch.products)) return [];
  const list = batch.products.filter((p: any) => filterSingleProduct(batch.id, p));
  return sortProductsArray(list); }
function renderTopHeaderHtml() { return renderTopHeaderHtmlView(state, effectiveCycleUseQr()); }
function renderBatchListViewHtml() {
  return renderBatchListViewHtmlView(state, getActiveModeBatches(), getFilteredBatches(), getBatchProgress); }
function renderItemCardHtml(batch: CycleBatchRecord, product: CycleProductGroup) {
  return renderItemCardHtmlView(batch, product, getViewHelpers()); }
function renderW2WLocationGroupsHtml(batch: CycleBatchRecord) {
  return renderW2WLocationGroupsHtmlView(batch, getViewHelpers()); }
function renderBatchDetailViewHtml(batch: CycleBatchRecord) {
  return renderBatchDetailViewHtmlView(batch, getViewHelpers()); }
const CURSOR_INITIAL_BATCH = 35;
const CURSOR_CHUNK_SIZE = 45;
const CYCLE_DOM_WINDOW_STEP = 120;
let itemListRenderGen = 0;
let virtualScrollObserver: IntersectionObserver | null = null;
let w2wScrollObserver: IntersectionObserver | null = null;
let activeBatchLiveRequestId: string | null = null;
let batchLiveCancelRequested = false;
function disconnectVirtualScrollObservers(): void { if (virtualScrollObserver) {
    virtualScrollObserver.disconnect();
    virtualScrollObserver = null; }
  if (w2wScrollObserver) { w2wScrollObserver.disconnect();
    w2wScrollObserver = null; } }
function observeVisibleBarcodes(rootContainer: HTMLElement | null): void { if (!rootContainer) return;
  setupBarcodeLazyObserver();
  wireItemsListFloorInputs(rootContainer);
  rootContainer.querySelectorAll('.cyc-item-img-wrap').forEach((wrap: Element) => {
    const htmlWrap = wrap as HTMLElement;
    const imgEl = htmlWrap.querySelector('img') as any;
    if (imgEl && image.wireProductImageInteractions) {
      image.wireProductImageInteractions(htmlWrap, imgEl, quickGetSettings); }
  }); }
function expandW2WWindowIncrementally(step = 100): boolean { const batch = getActiveBatch();
  if (!batch || !batch.isW2W || !batch.w2wDetail) return false;
  const itemsList = document.getElementById('cycItemsList');
  const sentinel = document.getElementById('w2wScrollSentinel');
  if (!itemsList || !sentinel) return false;
  const prevLimit = Math.max(W2W_PAGE_WINDOW_SIZE, Number(state.w2wRenderLimit) || W2W_PAGE_WINDOW_SIZE);
  const nextLimit = prevLimit + step;
  const sliceRes = renderW2WIncrementalSliceHtml(batch, state, prevLimit, nextLimit, liveStockBySku);
  if (!sliceRes.sliceHtml) return false;
  state.w2wRenderLimit = nextLimit;
  sentinel.insertAdjacentHTML('beforebegin', sliceRes.sliceHtml);
  itemsList.querySelectorAll('.w2w-prod-thumb, .w2w-prod-thumb-sm').forEach((imgEl: any) => {
    if (imgEl.dataset.w2wThumbWired === '1') return;
    imgEl.dataset.w2wThumbWired = '1';
    if (image.wireProductImageInteractions) image.wireProductImageInteractions(imgEl, imgEl, quickGetSettings); });
  itemsList.querySelectorAll('[data-shelf-qr], [data-open-shelf-qr]').forEach((btn: any) => {
    if (btn.dataset.w2wShelfQrWired === '1') return;
    btn.dataset.w2wShelfQrWired = '1';
    btn.addEventListener('click', (ev: MouseEvent) => { ev.preventDefault(); ev.stopPropagation();
      openShelfProductQrModal(btn.getAttribute('data-shelf-qr') || btn.getAttribute('data-open-shelf-qr') || '', btn.getAttribute('data-shelf-sku') || ''); }); });
  itemsList.querySelectorAll('.cyc-item-card').forEach((card: any) => {
    if (card.dataset.w2wBcObserved === '1') return;
    card.dataset.w2wBcObserved = '1';
    if (barcodeObserver) barcodeObserver.observe(card); else void renderCardBarcodeSlot(card); });
  sentinel.setAttribute('data-w2w-remaining-local', String(sliceRes.remainingLocal));
  sentinel.setAttribute('data-w2w-has-more-server', sliceRes.hasMoreServer ? '1' : '0');
  const unitLabel = sliceRes.section === 'locations' ? 'Locations' : 'SKUs';
  const metaEl = sentinel.querySelector('.w2w-window-meta');
  if (metaEl) metaEl.textContent = `Rendering ${sliceRes.renderedCount.toLocaleString()} of ${sliceRes.totalLocalFiltered.toLocaleString()} loaded ${unitLabel} (Server Total: ${sliceRes.totalServer.toLocaleString()})`;
  const expandBtn = sentinel.querySelector('[data-w2w-expand-window]') as HTMLElement | null;
  if (expandBtn) {
    if (sliceRes.remainingLocal > 0) expandBtn.textContent = `Show Next ${Math.min(100, sliceRes.remainingLocal)} Loaded ${unitLabel}`;
    else expandBtn.remove(); }
  if (sliceRes.remainingLocal <= 0 && !sliceRes.hasMoreServer) {
    if (w2wScrollObserver) { w2wScrollObserver.disconnect(); w2wScrollObserver = null; }
    sentinel.remove(); }
  return true; }
function updateLiveDiffButtonCountInDom() { const batch = getActiveBatch();
  if (!batch || !mountEl) return;
  if (batch.isW2W) { const btn = document.getElementById('w2wLiveDiffOnlyBtn');
    if (btn && batch.w2wDetail) {
      const { liveDiffCount } = renderW2WIncrementalSliceHtml(batch, state, 0, 0, liveStockBySku);
      btn.textContent = `⚡ Live Diff Only (${liveDiffCount})`; }
  } else { const btn = document.getElementById('cycLiveDiffFilterBtn');
    if (btn) {
      const cnt = (batch.products || []).filter((p: any) => doesCycleProductHaveLiveDiff(p, liveStockBySku)).length;
      btn.textContent = `⚡ Live Diff (${cnt})`; } } }
function appendOrUpdateVirtualScrollFooter( batch: CycleBatchRecord, listEl: HTMLElement,
  renderedCount: number, totalFilteredCount: number
): void { const existingFooter = document.getElementById('cycVirtualScrollFooter');
  if (existingFooter) existingFooter.remove();
  if (renderedCount >= totalFilteredCount) return;
  const remaining = totalFilteredCount - renderedCount;
  const nextStep = Math.min(CYCLE_DOM_WINDOW_STEP, remaining);
  const footerHtml = `
    <div class="cyc-virtual-scroll-footer" id="cycVirtualScrollFooter">
      <span class="cyc-virtual-scroll-meta">Showing <strong>${renderedCount.toLocaleString()}</strong> of <strong>${totalFilteredCount.toLocaleString()}</strong> items</span>
      <button type="button" class="cyc-action-btn" data-cyc-load-more-dom="${nextStep}">
        Show Next ${nextStep} Items (${remaining.toLocaleString()} remaining)
      </button>
    </div>
  `;
  listEl.insertAdjacentHTML('afterend', footerHtml);
  const footerEl = document.getElementById('cycVirtualScrollFooter');
  if (!footerEl) return;
  const expandWindow = () => {
    const prevLimit = Math.max(CYCLE_DOM_WINDOW_STEP, Number(state.domRenderLimit) || CYCLE_DOM_WINDOW_STEP);
    const nextLimit = Math.min(totalFilteredCount, prevLimit + CYCLE_DOM_WINDOW_STEP);
    if (nextLimit <= prevLimit) return;
    state.domRenderLimit = nextLimit;
    const slice = getFilteredAndSortedBatchProducts(batch).slice(prevLimit, nextLimit);
    if (slice.length) { listEl.insertAdjacentHTML( 'beforeend',
        slice.map((p: CycleProductGroup) => renderItemCardHtml(batch, p)).join('') );
      observeVisibleBarcodes(listEl); }
    appendOrUpdateVirtualScrollFooter(batch, listEl, nextLimit, totalFilteredCount); };
  const btn = footerEl.querySelector('[data-cyc-load-more-dom]') as HTMLElement | null;
  if (btn) btn.onclick = expandWindow;
  if ('IntersectionObserver' in window) { if (virtualScrollObserver) virtualScrollObserver.disconnect();
    virtualScrollObserver = new IntersectionObserver( (entries: IntersectionObserverEntry[]) => {
        for (const entry of entries) { if (entry.isIntersecting) { expandWindow();
            break; } }
      }, { rootMargin: '400px 0px', threshold: 0.01 } );
    virtualScrollObserver.observe(footerEl); } }
function scheduleRemainingItemChunks( batch: CycleBatchRecord, filtered: CycleProductGroup[],
  startIdx: number, gen: number
): void { const domCap = Math.min( filtered.length,
    Math.max(CYCLE_DOM_WINDOW_STEP, Number(state.domRenderLimit) || CYCLE_DOM_WINDOW_STEP) );
  let cursor = startIdx;
  const step = () => { if (gen !== itemListRenderGen || !state.isOpen || state.subView !== 'detail') return;
    const listEl = document.getElementById('cycItemsList') as any;
    if (!listEl) return;
    const slice = filtered.slice(cursor, Math.min(domCap, cursor + CURSOR_CHUNK_SIZE));
    if (!slice.length) { appendOrUpdateVirtualScrollFooter(batch, listEl, domCap, filtered.length);
      return; }
    const chunkHtml = slice.map((p: CycleProductGroup) => renderItemCardHtml(batch, p)).join('');
    listEl.insertAdjacentHTML('beforeend', chunkHtml);
    cursor += slice.length;
    observeVisibleBarcodes(listEl);
    if (cursor < domCap) { requestAnimationFrame(step);
    } else { appendOrUpdateVirtualScrollFooter(batch, listEl, domCap, filtered.length); } };
  requestAnimationFrame(step); }
function applyItemsFilterAndRender(batch: CycleBatchRecord, listEl: HTMLElement): void {
  itemListRenderGen += 1;
  const gen = itemListRenderGen;
  disconnectVirtualScrollObservers();
  const oldFooter = document.getElementById('cycVirtualScrollFooter');
  if (oldFooter) oldFooter.remove();
  if (batch.isW2W && state.w2wViewMode === 'location') {
    listEl.innerHTML = renderW2WLocationGroupsHtml(batch);
    observeVisibleBarcodes(listEl);
    return; }
  const filtered = getFilteredAndSortedBatchProducts(batch);
  if (!filtered.length) {
    listEl.innerHTML = '<div class="cyc-empty-inline">No items in this batch match your current filter.</div>';
    return; }
  const domCap = Math.min( filtered.length,
    Math.max(CYCLE_DOM_WINDOW_STEP, Number(state.domRenderLimit) || CYCLE_DOM_WINDOW_STEP) );
  if (filtered.length <= 40) {
    listEl.innerHTML = filtered.slice(0, domCap).map((p: CycleProductGroup) => renderItemCardHtml(batch, p)).join('');
    observeVisibleBarcodes(listEl);
    appendOrUpdateVirtualScrollFooter(batch, listEl, domCap, filtered.length);
    return; }
  const firstBatch = filtered.slice(0, CURSOR_INITIAL_BATCH);
  listEl.innerHTML = firstBatch.map((p: CycleProductGroup) => renderItemCardHtml(batch, p)).join('');
  observeVisibleBarcodes(listEl);
  scheduleRemainingItemChunks(batch, filtered, CURSOR_INITIAL_BATCH, gen); }
function renderCycleWorkspace() { itemListRenderGen += 1;
  if (!mountEl || !state.isOpen) return;
  disconnectBarcodeObserver();
  const activeBatch = state.subView === 'detail' ? getActiveBatch() : null;
  if (state.subView === 'detail' && !activeBatch) { state.subView = 'batches'; }
  const bodyHtml =
    state.subView === 'detail' && activeBatch
      ? renderBatchDetailViewHtml(activeBatch)
      : renderBatchListViewHtml();
  mountEl.innerHTML = `
    <div class="cyc-container">
      ${renderTopHeaderHtml()}
      <div class="cyc-body-stage">
        ${bodyHtml}
      </div>
    </div>
  `;
  wireCycleWorkspaceEvents();
  if (state.subView === 'detail' && activeBatch) { setupBarcodeLazyObserver();
    if (!activeBatch.isW2W) { const visibleProducts = getFilteredAndSortedBatchProducts(activeBatch);
      const listEl = document.getElementById('cycItemsList') as HTMLElement | null;
      if (visibleProducts.length > 40) {
        scheduleRemainingItemChunks(activeBatch, visibleProducts, CURSOR_INITIAL_BATCH, itemListRenderGen);
      } else if (listEl) {
        appendOrUpdateVirtualScrollFooter(activeBatch, listEl, visibleProducts.length, visibleProducts.length); } } } }
function updateBatchProgressDomInPlace() { const batch = getActiveBatch();
  if (!batch || !mountEl) return;
  const prog = getBatchProgress(batch);
  const progCluster = mountEl.querySelector('.cyc-detail-progress-cluster') as any;
  if (progCluster) {
    progCluster.innerHTML = `
      <div class="cyc-detail-prog-text">
        <span>Verified: <strong>${prog.checkedLocations} / ${prog.totalLocations}</strong> Locations (${prog.pct}%)</span>
        ${prog.localDiscrepancies > 0
          ? `<span class="cyc-disc-pill">⚠️ ${prog.localDiscrepancies} Discrepancies</span>`
          : '<span class="cyc-ok-pill">✓ 0 Discrepancies</span>'}
      </div>
      <div class="cyc-progress-track is-compact">
        <progress class="cyc-progress-fill cyc-progress-native" max="100" value="${prog.pct}" aria-label="Progress ${prog.pct}%"></progress>
      </div>
    `; } }
function wireCycleWorkspaceEvents() { if (!mountEl) return;
  const backPickerBtn = document.getElementById('cycBackToPickerBtn') as any;
  if (backPickerBtn) { backPickerBtn.onclick = () => closeCycleView(); }
  const refreshBtn = document.getElementById('cycRefreshBtn') as any;
  if (refreshBtn) { refreshBtn.onclick = () => loadCycles({ force: true, keepSubView: true }); }
  mountEl.querySelectorAll('[data-cyc-fmt]').forEach((btn: HTMLElement) => { btn.onclick = () => {
      const fmt = btn.dataset.cycFmt;
      toggleGlobalBarcodeFormat(fmt); }; });
  const retryBtn = document.getElementById('cycRetryLoadBtn') || document.getElementById('cycEmptyRetryBtn');
  if (retryBtn) retryBtn.onclick = () => loadCycles({ force: true, keepSubView: true });
  mountEl.querySelectorAll('[data-cyc-task-mode]').forEach((btn: HTMLElement) => { btn.onclick = () => {
      const m = btn.getAttribute('data-cyc-task-mode');
      if (!m || m === state.taskMode) return;
      state.taskMode = m;
      state.subView = 'batches';
      state.activeBatchId = null;
      renderCycleWorkspace(); }; });
  mountEl.querySelectorAll('[data-w2w-tab]').forEach((btn: HTMLElement) => { btn.onclick = () => {
      const t = btn.getAttribute('data-w2w-tab');
      if (!t || t === state.w2wTab) return;
      state.w2wTab = t;
      state.w2wRenderLimit = W2W_PAGE_WINDOW_SIZE;
      renderCycleWorkspace(); }; });
  mountEl.querySelectorAll('[data-w2w-disc-filter]').forEach((btn: HTMLElement) => { btn.onclick = () => {
      const f = btn.getAttribute('data-w2w-disc-filter');
      if (!f || f === state.w2wDiscrepancyFilter) return;
      state.w2wDiscrepancyFilter = f;
      state.w2wRenderLimit = W2W_PAGE_WINDOW_SIZE;
      renderCycleWorkspace(); }; });
  const w2wLiveDiffToggleBtn = document.getElementById('w2wLiveDiffOnlyBtn');
  if (w2wLiveDiffToggleBtn) { w2wLiveDiffToggleBtn.onclick = () => {
      state.w2wLiveDiffOnly = !state.w2wLiveDiffOnly;
      state.w2wRenderLimit = W2W_PAGE_WINDOW_SIZE;
      renderCycleWorkspace(); }; }
  mountEl.querySelectorAll('[data-w2w-loc-status-filter]').forEach((btn: HTMLElement) => {
    btn.onclick = async () => { const st = btn.getAttribute('data-w2w-loc-status-filter') || 'ALL';
      if (st === state.w2wLocationStatusFilter) return;
      state.w2wLocationStatusFilter = st;
      state.w2wRenderLimit = W2W_PAGE_WINDOW_SIZE;
      renderCycleWorkspace();
      const batch = getActiveBatch();
      if ( batch &&
        batch.w2wDetail &&
        st !== 'ALL' &&
        !state.w2wLoadingMore &&
        (!batch.w2wDetail.locationsByStatus || !Array.isArray(batch.w2wDetail.locationsByStatus[st]) || batch.w2wDetail.locationsByStatus[st].length === 0) &&
        !(batch.w2wDetail.locations || []).some((l: any) => String(l && l.status ? l.status : '').trim().toUpperCase() === st)
      ) { await loadNextW2WWave(batch, 'locations', 2, 0); }
    }; });
  const w2wSearchInp = document.getElementById('w2wDetailSearchInput') as HTMLInputElement | null;
  if (w2wSearchInp) { w2wSearchInp.oninput = () => { state.w2wSearchQuery = w2wSearchInp.value || '';
      state.w2wRenderLimit = W2W_PAGE_WINDOW_SIZE;
      const pos = w2wSearchInp.selectionStart || 0;
      renderCycleWorkspace();
      const nextInp = document.getElementById('w2wDetailSearchInput') as HTMLInputElement | null;
      if (nextInp) { nextInp.focus();
        try { nextInp.setSelectionRange(pos, pos); } catch (_e) {} } }; }
  mountEl.querySelectorAll('[data-w2w-expand-window]').forEach((btn: HTMLElement) => { btn.onclick = () => {
      const step = Math.max(50, Number(btn.getAttribute('data-w2w-expand-window')) || 100);
      if (!expandW2WWindowIncrementally(step)) {
        state.w2wRenderLimit = Math.max(W2W_PAGE_WINDOW_SIZE, Number(state.w2wRenderLimit) || W2W_PAGE_WINDOW_SIZE) + step;
        renderCycleWorkspace(); } }; });
  const loadNextW2WWave = async (batch: any, section: 'skus' | 'locations', pageCount = 5, explicitLoadedPages?: number): Promise<boolean> => {
    if (!batch || !batch.w2wDetail) return false;
    const det = batch.w2wDetail;
    const activeLocStatus = String(state.w2wLocationStatusFilter || 'ALL').trim().toUpperCase();
    const pag =
      section === 'locations'
        ? (activeLocStatus !== 'ALL' && det.locationsPaginationByStatus && det.locationsPaginationByStatus[activeLocStatus]) || det.locationsPagination || {}
        : (det.skusPagination || {});
    const defaultLoadedPages = Math.max( 1, Number(pag.loaded_pages) ||
        Math.ceil( ( (section === 'locations'
              ? (activeLocStatus !== 'ALL' && det.locationsByStatus && det.locationsByStatus[activeLocStatus]) || det.locations
              : det.skus) || []
          ).length / 50
        ) ||
        1 );
    const loadedPages = explicitLoadedPages !== undefined ? explicitLoadedPages : defaultLoadedPages;
    const totalPages = Math.max(1, Number(pag.total_pages) || 1);
    if (explicitLoadedPages === undefined && loadedPages >= totalPages && !pag.has_more) return false;
    const whId = (warehouse.getSelectedId && warehouse.getSelectedId()) || 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';
    state.w2wLoadingMore = true;
    renderCycleWorkspace();
    const res = await requestW2WMorePages({ warehouseId: whId,
      taskId: batch.taskId || batch.cycleId || batch.id, section, startPage: loadedPages + 1, pageCount,
      perPage: 50, status: section === 'locations' && activeLocStatus !== 'ALL' ? activeLocStatus : null, });
    state.w2wLoadingMore = false;
    if (res && res.success && res.data && Array.isArray(res.data.items)) {
      mergeW2WIncrementalWave(batch.w2wDetail, section, res.data.items, res.data.pagination, activeLocStatus);
      hydrateW2WTaskDetail(batch, { skus: { items: batch.w2wDetail.skus },
        locations: { items: batch.w2wDetail.locations }, });
      renderCycleWorkspace();
      return Boolean(res.data.pagination && res.data.pagination.has_more); }
    renderCycleWorkspace();
    return false; };
  const w2wSentinel = document.getElementById('w2wScrollSentinel');
  if (w2wSentinel && 'IntersectionObserver' in window) {
    if (w2wScrollObserver) w2wScrollObserver.disconnect();
    w2wScrollObserver = new IntersectionObserver( (entries: IntersectionObserverEntry[]) => {
        for (const entry of entries) { if (!entry.isIntersecting) continue;
          const remLocal = Number(w2wSentinel.getAttribute('data-w2w-remaining-local') || 0);
          const hasMoreSrv = w2wSentinel.getAttribute('data-w2w-has-more-server') === '1';
          const sec = w2wSentinel.getAttribute('data-w2w-sentinel-section') === 'locations' ? 'locations' : 'skus';
          const forceAuto = w2wSentinel.getAttribute('data-w2w-force-autoscroll') === '1';
          if (remLocal > 0) { if (!expandW2WWindowIncrementally(100)) {
              state.w2wRenderLimit = Math.max(W2W_PAGE_WINDOW_SIZE, Number(state.w2wRenderLimit) || W2W_PAGE_WINDOW_SIZE) + 100;
              renderCycleWorkspace(); }
            if (remLocal <= 50 && hasMoreSrv && !state.w2wLoadingMore && (window.scrollY > 20 || forceAuto)) {
              const activeB = getActiveBatch();
              if (activeB) { void loadNextW2WWave(activeB, sec, 5); break; } } break;
          } else if (hasMoreSrv && !state.w2wLoadingMore && (window.scrollY > 20 || forceAuto)) {
            const activeB = getActiveBatch();
            if (activeB) {
              state.w2wRenderLimit = Math.max(W2W_PAGE_WINDOW_SIZE, Number(state.w2wRenderLimit) || W2W_PAGE_WINDOW_SIZE) + 100;
              void loadNextW2WWave(activeB, sec, 5); break; } } }
      }, { rootMargin: '420px 0px', threshold: 0.01 } );
    w2wScrollObserver.observe(w2wSentinel); }
  mountEl.querySelectorAll('[data-w2w-load-more]').forEach((btn: HTMLElement) => { btn.onclick = async () => {
      const batch = getActiveBatch();
      if (!batch || state.w2wLoadingMore) return;
      const section = btn.getAttribute('data-w2w-section') === 'locations' ? 'locations' : 'skus';
      await loadNextW2WWave(batch, section, 5); }; });
  mountEl.querySelectorAll('[data-w2w-load-all]').forEach((btn: HTMLElement) => { btn.onclick = async () => {
      const batch = getActiveBatch();
      if (!batch) return;
      if (state.w2wSyncingAll) { state.w2wSyncingAll = false;
        renderCycleWorkspace();
        return; }
      const section = btn.getAttribute('data-w2w-load-all') === 'locations' ? 'locations' : 'skus';
      state.w2wSyncingAll = true;
      renderCycleWorkspace();
      while (state.w2wSyncingAll && state.isOpen && state.subView === 'detail') {
        const hasMore = await loadNextW2WWave(batch, section, 5);
        if (!hasMore) break; }
      state.w2wSyncingAll = false;
      renderCycleWorkspace(); }; });
  const w2wRetryBtn = document.getElementById('w2wRetryDetailBtn') as any;
  if (w2wRetryBtn) { w2wRetryBtn.onclick = async () => { const batch = getActiveBatch();
      if (!batch || !batch.isW2W) return;
      const reqSeq = ++w2wDetailRequestSeq;
      const whId = (warehouse.getSelectedId && warehouse.getSelectedId()) || 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';
      state.w2wDetailLoading = true;
      state.w2wDetailError = null;
      renderCycleWorkspace();
      const detRes = await requestW2WDetailBridgeOnly(whId, batch.taskId || batch.id, true, 18000);
      if (reqSeq !== w2wDetailRequestSeq) return;
      state.w2wDetailLoading = false;
      if (detRes && detRes.success && detRes.data) {
        batch.w2wDetail = normalizeW2WDetailAggregate(detRes.data);
        hydrateW2WTaskDetail(batch, detRes.data);
      } else {
        state.w2wDetailError = (detRes && detRes.error && detRes.error.message) || 'Failed to load W2W details from extension BFF.'; }
      renderCycleWorkspace(); }; }
  mountEl.querySelectorAll('[data-w2w-view-mode]').forEach((btn: HTMLElement) => { btn.onclick = () => {
      const vm = btn.getAttribute('data-w2w-view-mode');
      if (!vm || vm === state.w2wViewMode) return;
      state.w2wViewMode = vm;
      renderCycleWorkspace(); }; });
  mountEl.querySelectorAll('[data-w2w-loc-filter]').forEach((btn: HTMLElement) => { btn.onclick = () => {
      const lf = btn.getAttribute('data-w2w-loc-filter') || 'ALL';
      state.w2wLocFilter = lf;
      renderCycleWorkspace(); }; });
  if (state.subView === 'batches') {
    mountEl.querySelectorAll('[data-batch-filter]').forEach((btn: HTMLElement) => { btn.onclick = () => {
        state.batchFilter = btn.dataset.batchFilter || 'all';
        renderCycleWorkspace(); }; });
    const batchSearch = document.getElementById('cycBatchSearchInput') as any;
    if (batchSearch) { batchSearch.oninput = (e: any) => { state.batchSearchQuery = e.target.value || '';
        const pos = batchSearch.selectionStart;
        renderCycleWorkspace();
        const nextInput = document.getElementById('cycBatchSearchInput') as any;
        if (nextInput) { nextInput.focus();
          try { nextInput.setSelectionRange(pos, pos); } catch (err) {} } }; }
    const batchClear = document.getElementById('cycBatchSearchClear') as any;
    if (batchClear) { batchClear.onclick = () => { state.batchSearchQuery = '';
        renderCycleWorkspace(); }; }
    mountEl.querySelectorAll('[data-open-batch]').forEach((card: HTMLElement) => {
      const openFn = async () => { const bid = card.dataset.openBatch;
        if (!bid) return;
        state.activeBatchId = bid;
        state.subView = 'detail';
        state.itemFilter = 'all';
        state.itemSearchQuery = '';
        state.domRenderLimit = CYCLE_DOM_WINDOW_STEP;
        state.w2wSearchQuery = '';
        state.w2wRenderLimit = W2W_PAGE_WINDOW_SIZE;
        state.w2wLiveDiffOnly = false;
        state.w2wSyncingAll = false;
        state.w2wLocFilter = 'ALL';
        const batch = getActiveBatch();
        if (batch && batch.isW2W) { state.w2wTab = 'locations';
          state.w2wDiscrepancyFilter = 'all';
          state.w2wLocationStatusFilter = 'ALL';
          if (!batch.w2wDetail) { const reqSeq = ++w2wDetailRequestSeq;
            const whId = (warehouse.getSelectedId && warehouse.getSelectedId()) || 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';
            state.w2wDetailLoading = true;
            state.w2wDetailError = null;
            renderCycleWorkspace();
            const detRes = await requestW2WDetailBridgeOnly(whId, batch.taskId || batch.id, false, 18000);
            if (reqSeq !== w2wDetailRequestSeq) return; // Stale request guard
            state.w2wDetailLoading = false;
            if (detRes && detRes.success && detRes.data) {
              batch.w2wDetail = normalizeW2WDetailAggregate(detRes.data);
              hydrateW2WTaskDetail(batch, detRes.data);
            } else {
              state.w2wDetailError = (detRes && detRes.error && detRes.error.message) || 'Failed to load W2W details from extension BFF.'; } } }
        try {
          history.pushState({ smouhaView: 'cycle-batch', batchId: bid }, '', '#/cycle/batch/' + encodeURIComponent(bid));
        } catch (e) {}
        renderCycleWorkspace();
        window.scrollTo({ top: 0, behavior: 'smooth' }); };
      card.onclick = openFn;
      card.onkeydown = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault();
          openFn(); }
      }; });
    const prevBtn = document.getElementById('cycPrevPageBtn') as any;
    if (prevBtn) { prevBtn.onclick = () => { if (state.page > 1) { state.page -= 1;
          loadCycles({ force: false, keepSubView: false }); } }; }
    const nextBtn = document.getElementById('cycNextPageBtn') as any;
    if (nextBtn) { nextBtn.onclick = () => { state.page += 1;
        loadCycles({ force: false, keepSubView: false }); }; }
    return; }
  const backBatchesBtn = document.getElementById('cycBackToBatchesBtn') as any;
  if (backBatchesBtn) { backBatchesBtn.onclick = () => { state.subView = 'batches';
      state.activeBatchId = null;
      try { history.pushState({ smouhaView: 'cycle' }, '', '#/cycle');
      } catch (e) {}
      renderCycleWorkspace(); }; }
  mountEl.querySelectorAll('[data-shelf-qr], [data-open-shelf-qr]').forEach((btn: any) => {
    btn.dataset.w2wShelfQrWired = '1';
    btn.addEventListener('click', (ev: MouseEvent) => { ev.preventDefault();
      ev.stopPropagation();
      openShelfProductQrModal(
        btn.getAttribute('data-shelf-qr') || btn.getAttribute('data-open-shelf-qr') || '',
        btn.getAttribute('data-shelf-sku') || ''
      ); }); });
  const exportBtn = document.getElementById('cycExportSummaryBtn') as any;
  if (exportBtn) { exportBtn.onclick = () => exportBatchSummaryText(getActiveBatch()); }
  const resetBtn = document.getElementById('cycResetDraftsBtn') as any;
  if (resetBtn) { resetBtn.onclick = () => { const b = getActiveBatch();
      if (!b) return;
      if (!confirm(`Clear all local floor checks & counted numbers for Batch #${b.reference}?`)) return;
      clearBatchDrafts(b.id);
      renderCycleWorkspace();
      appCallbacks.toast('Local batch checks cleared'); }; }
  mountEl.querySelectorAll('[data-item-filter]').forEach((btn: HTMLElement) => { btn.onclick = () => {
      state.itemFilter = btn.dataset.itemFilter || 'all';
      state.domRenderLimit = CYCLE_DOM_WINDOW_STEP;
      renderCycleWorkspace(); }; });
  const sortSelect = document.getElementById('cycItemSortSelect') as any;
  if (sortSelect) { sortSelect.onchange = () => { state.itemSort = sortSelect.value || 'aisle';
      state.domRenderLimit = CYCLE_DOM_WINDOW_STEP;
      renderCycleWorkspace(); }; }
  const liveAllBtn = document.getElementById('cycLiveEyeAllBtn') as any;
  if (liveAllBtn) { liveAllBtn.onclick = async (ev: MouseEvent) => { const batch = getActiveBatch();
      if (!batch) return;
      if (liveAllBtn.classList.contains('is-checking-all')) { batchLiveCancelRequested = true;
        if (activeBatchLiveRequestId) {
          cancelBatchLiveProductStockForEye(activeBatchLiveRequestId).catch(() => {}); }
        return; }
      const forceFullRefresh = Boolean(ev && ev.shiftKey);
      const listToCheck = batch.isW2W
        ? collectW2WVisibleSkusForLiveEye(batch, state, liveStockBySku)
        : (getFilteredAndSortedBatchProducts(batch).length ? getFilteredAndSortedBatchProducts(batch) : (batch.products || []));
      const total = listToCheck.length;
      if (!total) return;
      const now = Date.now();
      const freshItems: Array<{ skuStr: string; cached: any }> = [];
      const staleOrUncheckedItems: any[] = [];
      for (const p of listToCheck) { const skuStr = String(p.sku || '').trim();
        if (!skuStr) continue;
        const cached = liveStockBySku.get(skuStr);
        const isFresh = !forceFullRefresh && cached && !cached.loading && (cached.available != null || cached.locationsTotal != null) && typeof cached.fetchedAt === 'number' && now - cached.fetchedAt < LIVE_EYE_FRESH_TTL_MS;
        if (isFresh) freshItems.push({ skuStr, cached }); else staleOrUncheckedItems.push(p); }
      for (const item of freshItems) { if (mountEl) applyLiveEyeDomUpdate(mountEl, item.skuStr, item.cached); }
      let completed = freshItems.length;
      if (staleOrUncheckedItems.length === 0) { updateLiveDiffButtonCountInDom();
        appCallbacks.toast(`All ${completed} items are already up-to-date (<30s cache · Shift+Click to force re-check)`);
        return; }
      batchLiveCancelRequested = false;
      liveAllBtn.classList.add('is-checking-all');
      const WAVE_SIZE = 18;
      const CONCURRENCY = 6;
      for (let i = 0; i < staleOrUncheckedItems.length; i += WAVE_SIZE) {
        if (batchLiveCancelRequested || !state.isOpen || state.subView !== 'detail') break;
        const wave = staleOrUncheckedItems.slice(i, i + WAVE_SIZE);
        const reqId = 'live_wave_' + Date.now().toString(36) + '_' + i;
        activeBatchLiveRequestId = reqId;
        liveAllBtn.textContent = `⏹ Cancel (${completed}/${total})…`;
        for (const p of wave) { const skuStr = String(p.sku || '');
          if (!skuStr) continue;
          liveStockBySku.set(skuStr, { loading: true });
          if (mountEl) {
            mountEl.querySelectorAll(`[data-live-eye-sku="${CSS.escape(skuStr)}"]`).forEach((b: HTMLElement) => {
              b.classList.add('is-loading'); }); } }
        const waveRes = await requestBatchLiveProductStockForEye(
          wave.map((p: any) => ({ sku: p.sku, productId: p.id || null })),
          { concurrency: CONCURRENCY, requestId: reqId, force: true } );
        if (waveRes && waveRes.ok && waveRes.results) { for (const p of wave) {
            const skuStr = String(p.sku || '');
            const r = waveRes.results[skuStr];
            if (r && r.ok) { const liveRec = { loading: false,
                available: r.available != null ? Number(r.available) : null,
                reserved: r.reserved != null ? Number(r.reserved) : 0,
                price: r.price != null ? Number(r.price) : null,
                locations: Array.isArray(r.locations) ? r.locations : [],
                locationsTotal: r.locationsTotal != null ? Number(r.locationsTotal) : null,
                fetchedAt: Date.now(), };
              liveStockBySku.set(skuStr, liveRec);
              if (mountEl) applyLiveEyeDomUpdate(mountEl, skuStr, liveRec);
              completed += 1;
            } else { liveStockBySku.delete(skuStr);
              if (mountEl) {
                mountEl.querySelectorAll(`[data-live-eye-sku="${CSS.escape(skuStr)}"]`).forEach((b: HTMLElement) => {
                  b.classList.remove('is-loading'); }); } } }
        } else {
          // Fallback to single-SKU checks if extension is on an older protocol
          for (const p of wave) { if (batchLiveCancelRequested) break;
            await triggerLiveEyeCheck(p.sku, p.id, false);
            completed += 1;
            liveAllBtn.textContent = `⏹ Cancel (${completed}/${total})…`; } }
        liveAllBtn.textContent = `⏹ Cancel (${completed}/${total})…`; }
      activeBatchLiveRequestId = null;
      liveAllBtn.classList.remove('is-checking-all');
      liveAllBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
        <span>Live Check All</span>
      `;
      updateLiveDiffButtonCountInDom();
      if (batchLiveCancelRequested) {
        appCallbacks.toast(`Live check stopped (${completed}/${total} items updated)`);
      } else {
        appCallbacks.toast(`Updated live DMart quantities for ${completed} items (6x parallel BFF)`); }
      batchLiveCancelRequested = false;
      if (state.w2wLiveDiffOnly || state.itemFilter === 'live_diff' || state.itemSort === 'qty_asc' || state.itemSort === 'qty_desc') {
        renderCycleWorkspace(); } }; }
  const scanInput = document.getElementById('cycItemScanInput') as any;
  if (scanInput) { let scanDebounce: any = null;
    scanInput.oninput = () => { state.itemSearchQuery = scanInput.value || '';
      if (scanDebounce) clearTimeout(scanDebounce);
      scanDebounce = setTimeout(() => { const batch = getActiveBatch();
        const listEl = document.getElementById('cycItemsList') as any;
        if (!batch || !listEl) return;
        applyItemsFilterAndRender(batch, listEl);
      }, 85); };
    scanInput.onkeydown = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault();
        const q = (scanInput.value || '').trim();
        if (q) handleExternalScanInCycle(q); } }; }
  const scanClear = document.getElementById('cycItemScanClear') as any;
  if (scanClear) { scanClear.onclick = () => { state.itemSearchQuery = '';
      renderCycleWorkspace(); }; }
  const pelicanCamBtn = document.getElementById('cycPelicanCamBtn') as any;
  if (pelicanCamBtn) { pelicanCamBtn.onclick = () => {
      const mainSmartBtn = document.getElementById('smartScanBtn') as any;
      if (mainSmartBtn) mainSmartBtn.click(); }; }
  const itemsList = document.getElementById('cycItemsList') as any;
  if (itemsList) { itemsList.querySelectorAll('.cyc-item-img-wrap').forEach((wrap: HTMLElement) => {
      const imgEl = wrap.querySelector('img') as any;
      if (imgEl && image.wireProductImageInteractions) {
        image.wireProductImageInteractions(wrap, imgEl, quickGetSettings); } });
    itemsList.onclick = (e: any) => { const zoomImgEl: any = e.target.closest('[data-zoom-src]');
      if (zoomImgEl) { const zSrc = zoomImgEl.getAttribute('data-zoom-src') || zoomImgEl.src || '';
        if (zSrc && image.openZoom) { image.openZoom(zSrc); return; } }
      const copySkuBtn: any = e.target.closest('[data-copy-sku]');
      if (copySkuBtn) {
        copyToClipboard(copySkuBtn.dataset.copySku, `SKU ${copySkuBtn.dataset.copySku} Copied`);
        return; }
      const shelfQrBtn: any = e.target.closest('[data-shelf-qr]');
      if (shelfQrBtn) { const locName = shelfQrBtn.dataset.shelfQr;
        const prefSku = shelfQrBtn.dataset.shelfSku || '';
        openShelfProductQrModal(locName, prefSku);
        return; }
      const copyLocBtn: any = e.target.closest('[data-copy-loc]');
      if (copyLocBtn) {
        openShelfProductQrModal(copyLocBtn.dataset.copyLoc, copyLocBtn.dataset.shelfSku || '');
        return; }
      const scanLocBtn: any = e.target.closest('[data-scan-loc]');
      if (scanLocBtn) {
        openShelfProductQrModal(scanLocBtn.dataset.scanLoc, scanLocBtn.dataset.shelfSku || '');
        return; }
      const openPickerBtn: any = e.target.closest('[data-open-picker-sku]');
      if (openPickerBtn) { const sku = openPickerBtn.dataset.openPickerSku;
        const batch = getActiveBatch();
        let prod = batch && (batch.products || []).find((p: any) => String(p.sku) === String(sku));
        if (!prod && batch && batch.w2wDetail && Array.isArray(batch.w2wDetail.skus)) {
          const wSku = batch.w2wDetail.skus.find((s: any) => String(s.sku) === String(sku));
          if (wSku) { prod = { sku: String(wSku.sku), name: String(wSku.name || wSku.sku),
              barcodes: Array.isArray(wSku.barcodes) ? wSku.barcodes : [],
              imageUrl: wSku.image_url || '', }; } }
        closeCycleView();
        if (appCallbacks.openInPicker) { appCallbacks.openInPicker(sku, prod || null); }
        return; }
      const toggleFmtBtn: any = e.target.closest('[data-toggle-fmt]');
      if (toggleFmtBtn) { toggleGlobalBarcodeFormat();
        return; }
      const selectBcBtn: any = e.target.closest('[data-select-bc-sku]');
      if (selectBcBtn) { const sku = selectBcBtn.dataset.selectBcSku;
        const idx = Number(selectBcBtn.dataset.selectBcIdx) || 0;
        const val = selectBcBtn.dataset.selectBcVal || '';
        state.selectedBarcodeIdxBySku.set(sku, idx);
        copyToClipboard(val, `Barcode ${val} Copied`);
        const card = selectBcBtn.closest('.cyc-item-card') as any;
        if (card) { card.querySelectorAll('.cyc-br-item').forEach((b: Element, i: number) => {
            b.classList.toggle('is-active', i === idx); });
          const wrap = card.querySelector('.cyc-bc-wrap') as any;
          if (wrap) { wrap.dataset.bcValue = val;
            wrap.dataset.renderedVal = '';
            renderCardBarcodeSlot(card); } }
        return; }
      const liveEyeBtn: any = e.target.closest('[data-live-eye-sku]');
      if (liveEyeBtn) { e.stopPropagation();
        const sku = liveEyeBtn.dataset.liveEyeSku;
        const pid = liveEyeBtn.dataset.liveEyePid || '';
        triggerLiveEyeCheck(sku, pid, true);
        return; }
      const checkBtn: any = e.target.closest('[data-check-sku]');
      if (checkBtn) { const batch = getActiveBatch();
        if (!batch) return;
        const sku = checkBtn.dataset.checkSku;
        const locName = checkBtn.dataset.checkLoc;
        const sysQty = checkBtn.dataset.sysQty;
        const cur = getLocationDraft(batch.id, sku, locName);
        const nextChecked = !cur.checked;
        const nextCountVal = nextChecked && cur.countVal === '' ? String(sysQty) : cur.countVal;
        setLocationDraft(batch.id, sku, locName, { checked: nextChecked, countVal: nextCountVal });
        if (state.itemFilter !== 'all') { renderCycleWorkspace();
          return; }
        const row: any = checkBtn.closest('.cyc-loc-row');
        if (row) { row.classList.toggle('is-verified', nextChecked);
          const inp = row.querySelector('.cyc-floor-input') as any;
          if (inp && nextChecked && inp.value === '') inp.value = nextCountVal; }
        checkBtn.classList.toggle('is-checked', nextChecked);
        checkBtn.setAttribute('aria-pressed', String(nextChecked));
        const sp = checkBtn.querySelector('span') as any;
        if (sp) sp.textContent = nextChecked ? 'Done' : 'Verify';
        updateCardStatusInPlace(batch, sku);
        updateBatchProgressDomInPlace();
        return; } };
    wireItemsListFloorInputs(itemsList); } }
function updateCardStatusInPlace(batch: CycleBatchRecord, sku: string) { if (!mountEl || !batch) return;
  const prod = (batch.products || []).find((p: any) => String(p.sku) === String(sku));
  if (!prod) return;
  const fullyChecked = isProductFullyChecked(batch.id, prod);
  const hasDisc = doesProductHaveDiscrepancy(batch.id, prod);
  mountEl.querySelectorAll(`.cyc-item-card[data-sku="${CSS.escape(String(sku))}"]`).forEach((card: HTMLElement) => {
    card.classList.toggle('is-card-checked', fullyChecked);
    card.classList.toggle('is-card-discrepancy', hasDisc); }); }
function wireItemsListFloorInputs(containerEl: any) { if (!containerEl) return;
  containerEl.querySelectorAll('.cyc-floor-input').forEach((input: any) => { input.oninput = () => {
      const batch = getActiveBatch();
      if (!batch) return;
      const sku = input.dataset.draftSku;
      const locName = input.dataset.draftLoc;
      const val = input.value.trim();
      setLocationDraft(batch.id, sku, locName, { countVal: val, checked: val !== '', });
      const row: any = input.closest('.cyc-loc-row');
      if (row) { const isVer = val !== '';
        row.classList.toggle('is-verified', isVer); }
      updateCardStatusInPlace(batch, sku);
      updateBatchProgressDomInPlace(); };
    input.onchange = () => { if (state.itemFilter !== 'all') { renderCycleWorkspace(); }
    }; }); }
async function triggerLiveEyeCheck(sku: string, productId?: any, showToast: any = true) {
  const skuStr = String(sku || '').trim();
  if (!skuStr || !mountEl) return;
  liveStockBySku.set(skuStr, { loading: true });
  mountEl.querySelectorAll(`[data-live-eye-sku="${CSS.escape(skuStr)}"]`).forEach((btn: HTMLElement) => {
    btn.classList.add('is-loading');
    const lbl = btn.querySelector(`[data-live-eye-lbl="${CSS.escape(skuStr)}"]`) as any;
    if (lbl) lbl.textContent = '...'; });
  const res = await requestLiveProductStockForEye(skuStr, productId);
  if (!res || !res.success || !res.data) { liveStockBySku.delete(skuStr);
    mountEl.querySelectorAll(`[data-live-eye-sku="${CSS.escape(skuStr)}"]`).forEach((btn: HTMLElement) => {
      btn.classList.remove('is-loading');
      const lbl = btn.querySelector(`[data-live-eye-lbl="${CSS.escape(skuStr)}"]`) as any;
      if (lbl) lbl.textContent = 'Live'; });
    if (showToast) {
      appCallbacks.toast((res && res.error && res.error.message) || `Live check failed for SKU ${skuStr}`, 'error'); }
    return; }
  const d = res.data;
  const liveRec = { loading: false, available: d.available != null ? Number(d.available) : null,
    reserved: d.reserved != null ? Number(d.reserved) : 0, price: d.price != null ? Number(d.price) : null,
    locations: Array.isArray(d.locations) ? d.locations : [],
    locationsTotal: d.locationsTotal != null ? Number(d.locationsTotal) : null, fetchedAt: Date.now(), };
  liveStockBySku.set(skuStr, liveRec);
  const liveTotalVal = applyLiveEyeDomUpdate(mountEl, skuStr, liveRec);
  updateLiveDiffButtonCountInDom();
  if (showToast) {
    appCallbacks.toast(`👁 SKU ${skuStr} Live: Total ${liveTotalVal} (Reserved: ${liveRec.reserved})`); } }
export function handleExternalScanInCycle(codeRaw: any) { const code = String(codeRaw || '').trim();
  if (!code) return false;
  appCallbacks.playScanFeedback();
  if (state.subView === 'batches') { for (const b of state.batches || []) {
      const hit = findProductByScanCode(b.products || [], code);
      if (hit) { state.activeBatchId = b.id;
        state.subView = 'detail';
        state.itemFilter = 'all';
        state.itemSearchQuery = '';
        renderCycleWorkspace();
        setTimeout(() => scrollToAndHighlightCycleSku(hit.sku), 60);
        return true; } }
    state.batchSearchQuery = code;
    renderCycleWorkspace();
    appCallbacks.toast(`Filtered batches for: ${code}`);
    return true; }
  const batch = getActiveBatch();
  if (!batch) return false;
  const hit = findProductByScanCode(batch.products || [], code);
  if (hit) { if (state.itemFilter !== 'all' || state.itemSearchQuery) { state.itemFilter = 'all';
      state.itemSearchQuery = '';
      renderCycleWorkspace(); }
    setTimeout(() => scrollToAndHighlightCycleSku(hit.sku), 40);
    return true; }
  appCallbacks.toast(`Code ${code} not found in Batch #${batch.reference}`, 'error');
  return true; }
function scrollToAndHighlightCycleSku(sku: string) {
  let card = document.getElementById(`cyc-item-${sku}`) as any;
  if (!card) { const batch = getActiveBatch();
    const listEl = document.getElementById('cycItemsList') as HTMLElement | null;
    if (batch && listEl) { const filtered = getFilteredAndSortedBatchProducts(batch);
      const targetIdx = filtered.findIndex((p: any) => String(p.sku) === String(sku));
      if (targetIdx >= 0) { state.domRenderLimit = Math.max(CYCLE_DOM_WINDOW_STEP, targetIdx + 25);
        listEl.innerHTML = filtered
          .slice(0, state.domRenderLimit)
          .map((p: CycleProductGroup) => renderItemCardHtml(batch, p))
          .join('');
        observeVisibleBarcodes(listEl);
        appendOrUpdateVirtualScrollFooter(batch, listEl, Math.min(filtered.length, state.domRenderLimit), filtered.length);
        card = document.getElementById(`cyc-item-${sku}`) as any; } } }
  if (!card) return;
  renderCardBarcodeSlot(card);
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  card.classList.remove('is-scan-flash');
  void card.offsetWidth;
  card.classList.add('is-scan-flash');
  const firstInput = card.querySelector('.cyc-floor-input') as any;
  if (firstInput) { try { firstInput.focus({ preventScroll: true });
      firstInput.select();
    } catch (e) {} }
  setTimeout(() => card.classList.remove('is-scan-flash'), 2200); }
export function isCycleViewOpen() { return !!state.isOpen; }
function openCycleView({ pushHash = true }: any = {}) {
  if (!mountEl) mountEl = document.getElementById('cycleWorkspace');
  if (!mountEl) return;
  state.isOpen = true;
  document.documentElement.classList.add('cycle-view-active');
  mountEl.hidden = false;
  mountEl.removeAttribute('hidden');
  if (headerBtnEl) headerBtnEl.classList.add('is-active');
  if (pushHash && !window.location.hash.startsWith('#/cycle')) { try {
      history.pushState({ smouhaView: 'cycle' }, '', '#/cycle');
    } catch (e) {} }
  if (!state.batches.length && !state.loading) { loadCycles({ force: false, keepSubView: true });
  } else { renderCycleWorkspace(); } }
function closeCycleView({ fromPopState = false }: any = {}) { if (!state.isOpen) return;
  state.isOpen = false;
  disconnectBarcodeObserver();
  document.documentElement.classList.remove('cycle-view-active');
  if (mountEl) { mountEl.hidden = true;
    mountEl.setAttribute('hidden', ''); }
  if (headerBtnEl) headerBtnEl.classList.remove('is-active');
  if (!fromPopState && window.location.hash.startsWith('#/cycle')) { try {
      history.pushState({ smouhaView: 'picker' }, '', window.location.pathname + window.location.search);
    } catch (e) {} } }
export function initCycleCount(callbacks: any = {}) { appCallbacks = { ...appCallbacks, ...callbacks };
  if (callbacks && callbacks.openImmediately) { setTimeout(() => openCycleView({ pushHash: true }), 0); }
  loadDrafts();
  mountEl = document.getElementById('cycleWorkspace');
  headerBtnEl = document.getElementById('cycleCountBtn');
  if (headerBtnEl) { headerBtnEl.addEventListener('click', (e: MouseEvent) => { e.preventDefault();
      if (state.isOpen) { closeCycleView();
      } else { openCycleView({ pushHash: true }); }
    }); }
  if (warehouse.onChange) { warehouse.onChange(() => { liveStockBySku.clear();
      state.selectedBarcodeIdxBySku.clear();
      state.activeBatchId = null;
      state.subView = 'batches';
      if (state.isOpen) { loadCycles({ force: true, keepSubView: false });
      } else { const wid = warehouse.getSelectedId && warehouse.getSelectedId();
        const snap = loadWarehouseSnapshot(wid);
        if (snap && snap.rawList) { const parsed = normalizeCycleListPayload(snap.rawList);
          state.batches = parsed.batches;
          updateHeaderBadge(); } }
    }); }
  window.addEventListener('popstate', () => { const h = window.location.hash || '';
    if (h.startsWith('#/cycle/batch/')) { const bid = decodeURIComponent(h.replace('#/cycle/batch/', ''));
      if (!state.isOpen) openCycleView({ pushHash: false });
      state.activeBatchId = bid;
      state.subView = 'detail';
      renderCycleWorkspace();
    } else if (h.startsWith('#/cycle')) { if (!state.isOpen) { openCycleView({ pushHash: false });
      } else if (state.subView === 'detail') { state.subView = 'batches';
        state.activeBatchId = null;
        renderCycleWorkspace(); }
    } else if (state.isOpen) { closeCycleView({ fromPopState: true }); } });
  setTimeout(() => { try {
      const wid = (warehouse.getSelectedId && warehouse.getSelectedId()) || 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';
      const snap = loadWarehouseSnapshot(wid);
      if (snap && snap.rawList && !state.batches.length) {
        const parsed = normalizeCycleListPayload(snap.rawList);
        state.cycles = parsed.cycles;
        state.batches = parsed.batches;
        if (snap.kpi) state.kpi = normalizeCycleKpi(snap.kpi);
        updateHeaderBadge(); }
      if (window.location.hash.startsWith('#/cycle')) { openCycleView({ pushHash: false }); }
    } catch (e) {}
  }, 250); }
export { resolveShelfProductsForBatch };

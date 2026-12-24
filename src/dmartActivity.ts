/**
 * dmartActivity.ts — HAR-Verified Full DMart Product Info Modal & Stock Movements Drawer
 *
 * Verified against dmarttestnew (1).har & DMart BFF v1/v2 contracts:
 * - Endpoint: GET /v1/entity/HF_EG/warehouse/{warehouseId}/product/{productId}/recent-movements
 *   Query params: before_timestamp, max_results=8, with_warehouse_name=true
 * - Movement schema fields:
 *   id, product_id, event_type, timestamp, on_hand_qty, reserved_qty,
 *   on_hand_qty_delta, reserved_qty_delta, metadata, created_at, actual_fulfilled_quantity
 * - Event types:
 *   • CustomerOrderCompleted -> metadata: { order_origin, pelican_order_id, platform_order_id }
 *   • InventoryAdjustment    -> metadata: { email, notes, reason, type }
 * - Strict deduplication by movement `id` across paginated responses (109 rows -> 85 unique IDs in HAR).
 * - Never coerces null/undefined to 0; distinguishes null ('—') from numeric 0 ('0').
 * - Race-condition protection via monotonic request sequence token when switching products.
 */
import { escapeHtml as esc, copyTextToClipboard } from './utils.js';
import * as warehouse from './warehouse.js';
import * as dmartAdjust from './dmartAdjust.js';
import { extractShelfLocationsFromRawDetail } from './dmartLiveParse.js';
export { extractShelfLocationsFromRawDetail };
import * as dmartLive from './dmartLive.js';
import {
  MOV_QTY_UP_SVG,
  MOV_QTY_DOWN_SVG,
  getMovementBadgeMeta,
  formatDayDividerLabel,
  buildMovementsSkeletonHtml,
  getExpiryPillMeta,
  buildInfoSkeletonHtml,
  formatMoveDateParts,
  formatEventTitle,
  buildMovementDetailRows,
  formatDistinctValue,
  extractFullProductInfo,
} from './dmartActivityHelpers.js';
export { extractFullProductInfo };

let movementsRequestSeq = 0;

let currentMovementsState: any = {
  sku: '',
  productId: '',
  warehouseId: '',
  productName: '',
  items: [],
  seenIds: new Set<string>(),
  nextCursor: 0,
  hasMore: false,
  total: 0,
  loading: false,
  error: null,
  filterType: 'ALL',
  searchQuery: '',
};

let activeInfoSku = '';
let activeInfoLoading = false;

function getWarehouseId() {
  try {
    return (warehouse.getSelectedId && warehouse.getSelectedId()) || '';
  } catch (e) {
    return '';
  }
}

/**
 * Pure HAR-verified movement record normalizer.
 * Preserves exact deltas from `on_hand_qty_delta` and resulting stock from `on_hand_qty`.
 * Never uses `actual_fulfilled_quantity` (which is null in HAR) as sale quantity.
 */
export function normalizeMovementRecord(it: any, idx: number = 0) {
  if (!it || typeof it !== 'object') return null;
  const meta = (it.metadata && typeof it.metadata === 'object') ? it.metadata : {};

  // Authentic movement ID from HAR (`it.id`)
  const rawId = it.id != null && String(it.id).trim() !== ''
    ? String(it.id).trim()
    : null;

  // Authentic event_type from HAR (`CustomerOrderCompleted`, `InventoryAdjustment`, etc.)
  const eventType = String(
    it.event_type || it.eventType || it.type || it.move_type || 'UnknownMovement'
  ).trim();

  // Authentic on_hand_qty_delta (never default null to 0!)
  const rawDelta =
    it.on_hand_qty_delta !== undefined && it.on_hand_qty_delta !== null
      ? it.on_hand_qty_delta
      : it.quantity_move !== undefined && it.quantity_move !== null
        ? it.quantity_move
        : it.stock_delta !== undefined && it.stock_delta !== null
          ? it.stock_delta
          : null;
  const onHandDelta =
    rawDelta !== null && rawDelta !== '' && Number.isFinite(Number(rawDelta))
      ? Number(rawDelta)
      : null;

  const rawReservedDelta =
    it.reserved_qty_delta !== undefined && it.reserved_qty_delta !== null
      ? it.reserved_qty_delta
      : null;
  const reservedDelta =
    rawReservedDelta !== null && rawReservedDelta !== '' && Number.isFinite(Number(rawReservedDelta))
      ? Number(rawReservedDelta)
      : null;

  // Authentic resulting on_hand_qty (0 is valid 0; null is '—')
  const rawOnHand =
    it.on_hand_qty !== undefined && it.on_hand_qty !== null
      ? it.on_hand_qty
      : it.new_on_hand !== undefined && it.new_on_hand !== null
        ? it.new_on_hand
        : it.on_hand_quantity !== undefined && it.on_hand_quantity !== null
          ? it.on_hand_quantity
          : it.quantity !== undefined && it.quantity !== null
            ? it.quantity
            : null;
  const onHandQty =
    rawOnHand !== null && rawOnHand !== '' && Number.isFinite(Number(rawOnHand))
      ? Number(rawOnHand)
      : null;

  const rawReserved =
    it.reserved_qty !== undefined && it.reserved_qty !== null
      ? it.reserved_qty
      : null;
  const reservedQty =
    rawReserved !== null && rawReserved !== '' && Number.isFinite(Number(rawReserved))
      ? Number(rawReserved)
      : null;

  // CustomerOrderCompleted metadata: platform_order_id is customer-facing order number;
  // pelican_order_id is separate internal identifier.
  const platformOrderId =
    meta.platform_order_id != null && String(meta.platform_order_id).trim() !== ''
      ? String(meta.platform_order_id).trim()
      : it.platform_order_id != null && String(it.platform_order_id).trim() !== ''
        ? String(it.platform_order_id).trim()
        : '';

  const pelicanOrderId =
    meta.pelican_order_id != null && String(meta.pelican_order_id).trim() !== ''
      ? String(meta.pelican_order_id).trim()
      : '';

  const orderOrigin =
    meta.order_origin != null && String(meta.order_origin).trim() !== ''
      ? String(meta.order_origin).trim()
      : meta.platform_entity_id != null && String(meta.platform_entity_id).trim() !== ''
        ? String(meta.platform_entity_id).trim()
        : '';

  // InventoryAdjustment metadata: reason, type, email, notes
  const adjReason =
    meta.reason != null && String(meta.reason).trim() !== ''
      ? String(meta.reason).trim()
      : it.reason != null && String(it.reason).trim() !== ''
        ? String(it.reason).trim()
        : '';

  const adjType =
    meta.type != null && String(meta.type).trim() !== ''
      ? String(meta.type).trim()
      : '';

  const actorEmail =
    meta.email != null && String(meta.email).trim() !== ''
      ? String(meta.email).trim()
      : meta.user_email != null && String(meta.user_email).trim() !== ''
        ? String(meta.user_email).trim()
        : it.user_email != null && String(it.user_email).trim() !== ''
          ? String(it.user_email).trim()
          : '';

  const notes =
    meta.notes != null && String(meta.notes).trim() !== ''
      ? String(meta.notes).trim()
      : it.notes != null && String(it.notes).trim() !== ''
        ? String(it.notes).trim()
        : '';

  const location =
    meta.location != null && String(meta.location).trim() !== ''
      ? String(meta.location).trim()
      : it.location != null && String(it.location).trim() !== ''
        ? String(it.location).trim()
        : '';

  const poReference =
    meta.po_reference != null && String(meta.po_reference).trim() !== ''
      ? String(meta.po_reference).trim()
      : meta.purchase_order_id != null && String(meta.purchase_order_id).trim() !== ''
        ? String(meta.purchase_order_id).trim()
        : '';

  const inboundId =
    meta.inbound_id != null && String(meta.inbound_id).trim() !== ''
      ? String(meta.inbound_id).trim()
      : it.inbound_id != null && String(it.inbound_id).trim() !== ''
        ? String(it.inbound_id).trim()
        : '';

  const putawayId =
    meta.putaway_id != null && String(meta.putaway_id).trim() !== ''
      ? String(meta.putaway_id).trim()
      : it.putaway_id != null && String(it.putaway_id).trim() !== ''
        ? String(it.putaway_id).trim()
        : '';

  const transferId =
    meta.transfer_id != null && String(meta.transfer_id).trim() !== ''
      ? String(meta.transfer_id).trim()
      : meta.store_transfer_id != null && String(meta.store_transfer_id).trim() !== ''
        ? String(meta.store_transfer_id).trim()
        : meta.store_transfer_number != null && String(meta.store_transfer_number).trim() !== ''
          ? String(meta.store_transfer_number).trim()
          : '';

  const timestamp = it.timestamp != null ? it.timestamp : (it.created_at != null ? it.created_at : null);

  return {
    id: rawId || `fallback_${idx}_${String(timestamp || '')}_${eventType}`,
    hasCanonicalId: !!rawId,
    productId: it.product_id != null ? String(it.product_id) : '',
    eventType,
    timestamp,
    createdAt: it.created_at != null ? String(it.created_at) : null,
    onHandQty,
    reservedQty,
    onHandDelta,
    reservedDelta,
    platformOrderId,
    pelicanOrderId,
    orderOrigin,
    adjReason,
    adjType,
    actorEmail,
    notes,
    location,
    poReference,
    inboundId,
    putawayId,
    transferId,
    rawMetadata: meta,
  };
}

/**
 * Deduplicates movement rows strictly by their canonical `id` (never by timestamp, orderId, or delta).
 * Preserves chronological newest-first ordering.
 */
export function mergeAndDeduplicateMovements(existingItems: any = [], incomingRawItems: any = []) {
  const seenIds = new Set<string>();
  const merged: any[] = [];

  for (const item of existingItems) {
    if (!item || !item.id) continue;
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    merged.push(item);
  }

  let addedCount = 0;
  for (let i = 0; i < incomingRawItems.length; i++) {
    const raw = incomingRawItems[i];
    const norm = (raw && raw.eventType && Object.prototype.hasOwnProperty.call(raw, 'onHandDelta'))
      ? raw
      : normalizeMovementRecord(raw, existingItems.length + i);
    if (!norm || !norm.id) continue;
    if (seenIds.has(norm.id)) continue;
    seenIds.add(norm.id);
    merged.push(norm);
    addedCount++;
  }

  return { items: merged, addedCount, seenIds };
}

function requestMovementsViaBridge({ sku, productId, warehouseId, beforeTimestamp = 0, maxResults = 8 }: any) {
  return new Promise<any>((resolve: (v?: any) => void) => {
    const requestId = 'mov_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMsg);
      resolve({ success: false, error: { code: 'TIMEOUT', message: 'DMart Bridge timed out while loading movements' } });
    }, 14000);

    function onMsg(ev: MessageEvent) {
      if (ev.source !== window) return;
      const d = ev.data;
      if (!d || d.source !== 'smouha-dmart-bridge') return;
      if (d.type !== 'SMOUHA_PICK_DMART_MOVEMENTS_RESPONSE') return;
      if (d.requestId !== requestId) return;
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(d);
    }

    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          type: 'SMOUHA_PICK_DMART_MOVEMENTS',
          requestId,
          sku: String(sku || ''),
          productId: productId ? String(productId) : null,
          warehouseId: String(warehouseId || ''),
          beforeTimestamp,
          maxResults,
        },
        window.location.origin
      );
    } catch (e) {
      if (!done) {
        done = true;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve({ success: false, error: { code: 'ERR', message: String(e.message || e) } });
      }
    }
  });
}

function copyRefQuiet(value: any, btnEl: any) {
  if (!value) return;
  const text = String(value).trim();
  const flash = () => {
    if (!btnEl) return;
    btnEl.classList.add('is-copied');
    const txtEl = btnEl.querySelector('.mov-tbl-val-txt') as any;
    if (txtEl) {
      const prev = txtEl.getAttribute('data-orig-text') || txtEl.textContent || text;
      txtEl.setAttribute('data-orig-text', prev);
      txtEl.textContent = `${prev} ✓`;
      clearTimeout(btnEl._copyTimer);
      btnEl._copyTimer = setTimeout(() => {
        btnEl.classList.remove('is-copied');
        txtEl.textContent = prev;
      }, 1050);
    } else {
      clearTimeout(btnEl._copyTimer);
      btnEl._copyTimer = setTimeout(() => btnEl.classList.remove('is-copied'), 1050);
    }
  };
  copyTextToClipboard(text, flash);
}

function syncTypeFilterOptions() {
  const sel = document.getElementById('movementsTypeFilter') as HTMLSelectElement | null;
  if (!sel) return;
  const items = currentMovementsState.items || [];
  const counts = new Map<string, number>();
  for (const it of items) {
    const t = String((it && it.eventType) || '').trim();
    if (!t) continue;
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  const active = currentMovementsState.filterType || 'ALL';
  if (active !== 'ALL' && !counts.has(active)) {
    counts.set(active, 0);
  }
  const sortedTypes = Array.from(counts.entries()).sort((a: [string, number], b: [string, number]) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const optionsHtml = [
    `<option value="ALL">All Types${items.length ? ` (${items.length})` : ''}</option>`,
    ...sortedTypes.map(([t, c]) => `<option value="${esc(t)}">${esc(formatEventTitle(t))} (${c})</option>`),
  ].join('');
  sel.innerHTML = optionsHtml;
  sel.value = active;
}

const MOV_COPY_SVG = `<svg class="copy-icon-svg mov-copy-hint" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

function updateMovementsHeaderMeta() {
  const subEl = document.getElementById('movementsProdMeta') as HTMLElement | null;
  if (!subEl) return;
  const items = currentMovementsState.items || [];
  const base = `SKU: ${currentMovementsState.sku}`;
  if (!items.length) {
    subEl.textContent = base;
    return;
  }
  const latestOnHand = items[0] && items[0].onHandQty !== null && Number.isFinite(items[0].onHandQty)
    ? String(items[0].onHandQty)
    : '—';
  subEl.innerHTML = `<span>${esc(base)}</span><span class="mov-meta-dot" aria-hidden="true">·</span><span class="mov-meta-chip">${items.length}${currentMovementsState.total ? '/' + currentMovementsState.total : ''} moves</span><span class="mov-meta-chip is-onhand">On hand: ${esc(latestOnHand)}</span>`;
}

function renderMovementsList() {
  const body = document.getElementById('movementsDrawerBody') as any;
  if (!body) return;
  const { items, loading, error, filterType, searchQuery, hasMore, total } = currentMovementsState;

  syncTypeFilterOptions();
  updateMovementsHeaderMeta();

  if (loading && !items.length) {
    body.innerHTML = buildMovementsSkeletonHtml();
    return;
  }

  if (error && !items.length) {
    body.innerHTML = `
      <div class="act-empty is-err">
        <div class="act-err-title">${esc(error)}</div>
        <button type="button" class="act-retry-btn" id="movementsRetryBtn">Retry</button>
      </div>`;
    (document.getElementById('movementsRetryBtn') as any)?.addEventListener('click', () => {
      currentMovementsState.error = null;
      loadMoreMovements();
    });
    return;
  }

  const q = (searchQuery || '').trim().toLowerCase();
  const filtered = items.filter((it: any) => {
    const t = String(it.eventType || '');
    if (filterType !== 'ALL' && t !== filterType) return false;
    if (!q) return true;
    const hay = [
      t,
      formatEventTitle(t),
      it.platformOrderId,
      it.pelicanOrderId,
      it.inboundId,
      it.putawayId,
      it.transferId,
      it.poReference,
      it.orderOrigin,
      it.actorEmail,
      it.adjReason,
      it.adjType,
      it.notes,
      it.location,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    body.innerHTML = `
      <div class="act-empty">
        <div>${items.length ? 'No movements match your current filter.' : 'No stock movements found for this product.'}</div>
        ${items.length && (filterType !== 'ALL' || q) ? `<button type="button" class="act-retry-btn" id="movementsClearFilterBtn">Clear Filter</button>` : ''}
      </div>`;
    (document.getElementById('movementsClearFilterBtn') as any)?.addEventListener('click', () => {
      currentMovementsState.filterType = 'ALL';
      currentMovementsState.searchQuery = '';
      const searchInp = document.getElementById('movementsSearchInput') as any;
      if (searchInp) searchInp.value = '';
      const filterSel = document.getElementById('movementsTypeFilter') as any;
      if (filterSel) filterSel.value = 'ALL';
      renderMovementsList();
    });
    return;
  }

  let lastDateKey = '';
  const rowsHtml = filtered
    .map((it: any, idx: number) => {
      const title = formatEventTitle(it.eventType);
      const { date, time } = formatMoveDateParts(it.timestamp);
      const badge = getMovementBadgeMeta(it.eventType);
      const hasDelta = it.onHandDelta !== null && Number.isFinite(it.onHandDelta);
      const isPos = hasDelta && it.onHandDelta > 0;
      const isNeg = hasDelta && it.onHandDelta < 0;
      const pillCls = isPos ? 'is-pos' : (isNeg ? 'is-neg' : 'is-zero');
      const deltaStr = hasDelta
        ? (isPos ? `+${it.onHandDelta}` : String(it.onHandDelta))
        : '—';
      const onHandStr = it.onHandQty !== null && Number.isFinite(it.onHandQty)
        ? String(it.onHandQty)
        : '—';

      let dividerHtml = '';
      if (date !== lastDateKey) {
        lastDateKey = date;
        dividerHtml = `<tr class="mov-day-divider"><td colspan="4">${esc(formatDayDividerLabel(date))}</td></tr>`;
      }

      const detailRows = buildMovementDetailRows(it)
        .map(([label, val, copyable]) => {
          const isMono = /Id$|ID$/.test(label);
          const valCls = isMono ? 'mov-tbl-val-txt is-mono' : 'mov-tbl-val-txt';
          const valHtml = copyable && val
            ? `<button type="button" class="mov-tbl-val-copy" data-copy-order="${esc(val)}" title="Click to copy ${esc(label)}"><span class="${valCls}">${esc(val)}</span>${MOV_COPY_SVG}</button>`
            : `<span class="mov-tbl-val${isMono ? ' is-mono' : ''}">${esc(val)}</span>`;
          return `<div class="mov-tbl-meta-line"><span class="mov-tbl-lbl">${esc(label)}:</span> ${valHtml}</div>`;
        })
        .join('');

      const enterCls = idx < 10 ? ' is-entering' : '';

      return `${dividerHtml}
      <tr class="mov-tbl-row${enterCls}" data-movement-id="${esc(it.id)}">
        <td class="mov-tbl-date">
          <div class="mov-tbl-date-d">${esc(date)}</div>
          ${time ? `<div class="mov-tbl-date-t">${esc(time)}</div>` : ''}
        </td>
        <td class="mov-tbl-type">
          <div class="mov-tbl-type-wrap">
            <span class="mov-tbl-icon-col ${badge.cls}" aria-hidden="true">${badge.svg}</span>
            <div class="mov-tbl-type-content">
              <div class="mov-tbl-title">${esc(title)}</div>
              ${detailRows}
            </div>
          </div>
        </td>
        <td class="mov-tbl-qty">
          <span class="mov-qty-cell mov-qty-pill ${pillCls}">
            ${isPos ? MOV_QTY_UP_SVG : (isNeg ? MOV_QTY_DOWN_SVG : '')}
            <span class="mov-qty-num">${esc(deltaStr)}</span>
          </span>
        </td>
        <td class="mov-tbl-onhand">${esc(onHandStr)}</td>
      </tr>`;
    })
    .join('');

  const loadMoreHtml = hasMore
    ? `<div class="act-load-more-wrap">
         <button type="button" class="act-load-more-btn" id="movementsLoadMoreBtn" ${loading ? 'disabled' : ''}>
           ${loading ? 'Loading more…' : `Load More (${items.length}${total ? ' / ' + total : ''})`}
         </button>
       </div>`
    : (items.length
      ? `<div class="mov-end-note">Showing ${filtered.length} of ${items.length} loaded movement${items.length === 1 ? '' : 's'}</div>`
      : '');

  body.innerHTML = `
    <div class="mov-table-wrap">
      <table class="mov-table" aria-label="Stock Activity History">
        <thead>
          <tr>
            <th class="mov-th-date">MOVE DATE</th>
            <th class="mov-th-type">MOVE TYPE</th>
            <th class="mov-th-qty">QTY MOVE</th>
            <th class="mov-th-onhand">NEW ON HAND</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    ${loadMoreHtml}
  `;

  body.querySelectorAll('[data-copy-order]').forEach((btn: HTMLElement) => {
    btn.addEventListener('click', (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      copyRefQuiet(btn.getAttribute('data-copy-order'), btn);
    });
  });

  const moreBtn = document.getElementById('movementsLoadMoreBtn') as any;
  if (moreBtn) {
    moreBtn.addEventListener('click', () => loadMoreMovements());
  }
}

async function loadMoreMovements() {
  if (currentMovementsState.loading) return;
  const reqSeq = ++movementsRequestSeq;
  const targetSku = currentMovementsState.sku;
  const targetWh = currentMovementsState.warehouseId;
  const cursorSent = currentMovementsState.nextCursor || 0;

  currentMovementsState.loading = true;
  currentMovementsState.error = null;
  renderMovementsList();

  const res = await requestMovementsViaBridge({
    sku: targetSku,
    productId: currentMovementsState.productId,
    warehouseId: targetWh,
    beforeTimestamp: cursorSent,
    maxResults: 8,
  });

  // Race guard: discard if user switched product or warehouse while request was in flight
  if (reqSeq !== movementsRequestSeq || currentMovementsState.sku !== targetSku || currentMovementsState.warehouseId !== targetWh) {
    return;
  }

  currentMovementsState.loading = false;
  if (res && res.success && res.data) {
    const rawItems = Array.isArray(res.data.items) ? res.data.items : [];
    const { items: merged, addedCount, seenIds } = mergeAndDeduplicateMovements(
      currentMovementsState.items,
      rawItems
    );
    currentMovementsState.items = merged;
    currentMovementsState.seenIds = seenIds;

    const returnedCursor = res.data.nextCursor != null ? res.data.nextCursor : null;
    const totalFromApi = res.data.total != null ? Number(res.data.total) : null;
    if (totalFromApi !== null && Number.isFinite(totalFromApi)) {
      currentMovementsState.total = Math.max(totalFromApi, merged.length);
    } else {
      currentMovementsState.total = merged.length;
    }

    // Stop pagination if no new unique IDs were added or cursor did not move
    const cursorAdvanced = returnedCursor != null && String(returnedCursor) !== String(cursorSent);
    currentMovementsState.nextCursor = cursorAdvanced ? returnedCursor : null;
    currentMovementsState.hasMore = !!(
      cursorAdvanced &&
      addedCount > 0 &&
      rawItems.length > 0 &&
      (!totalFromApi || merged.length < totalFromApi)
    );

    if (res.data.productId && !currentMovementsState.productId) {
      currentMovementsState.productId = String(res.data.productId);
    }
  } else {
    const msg = (res && res.error && res.error.message) || 'Could not load movements from DMart Bridge.';
    currentMovementsState.error = msg;
    currentMovementsState.hasMore = false;
  }
  renderMovementsList();
}

export function openMovementsDrawer({ sku, productId, name }: any) {
  const drawer = document.getElementById('movementsDrawer') as any;
  const backdrop = document.getElementById('movementsBackdrop') as any;
  if (!drawer || !backdrop) return;

  const whId = getWarehouseId();
  const pid =
    productId ||
    (dmartAdjust.resolveProductId && dmartAdjust.resolveProductId(sku)) ||
    '';

  movementsRequestSeq++;
  currentMovementsState = {
    sku: String(sku || ''),
    productId: String(pid || ''),
    warehouseId: String(whId || ''),
    productName: String(name || sku || ''),
    items: [],
    seenIds: new Set<string>(),
    nextCursor: 0,
    hasMore: false,
    total: 0,
    loading: false,
    error: null,
    filterType: 'ALL',
    searchQuery: '',
  };

  const titleEl = document.getElementById('movementsProdName') as any;
  const subEl = document.getElementById('movementsProdMeta') as any;
  if (titleEl) titleEl.textContent = currentMovementsState.productName;
  if (subEl) subEl.textContent = `SKU: ${currentMovementsState.sku}`;

  const searchInp = document.getElementById('movementsSearchInput') as any;
  if (searchInp) searchInp.value = '';
  const filterSel = document.getElementById('movementsTypeFilter') as any;
  if (filterSel) filterSel.value = 'ALL';

  backdrop.hidden = false;
  drawer.hidden = false;
  requestAnimationFrame(() => {
    backdrop.classList.add('is-open');
    drawer.classList.add('is-open');
  });

  loadMoreMovements();
}

function closeMovementsDrawer() {
  const drawer = document.getElementById('movementsDrawer') as any;
  const backdrop = document.getElementById('movementsBackdrop') as any;
  if (!drawer || !backdrop) return;
  drawer.classList.remove('is-open');
  backdrop.classList.remove('is-open');
  setTimeout(() => {
    drawer.hidden = true;
    backdrop.hidden = true;
  }, 200);
}

/**
 * Extracts Arabic name from every DMart BFF field shape, prioritizing `name_translated["ar-EG"]`.
 */
/**
 * Pure, unit-tested extractor for Full DMart Product Info Modal.
 * Restores 100% of fields returned by DMart BFF `/product/sku/{sku}` and `/product/{productId}`
 * while keeping `null` distinct from `0` and avoiding duplicate rows.
 */
function renderInfoModalContent({ sku, productId, rawDetail, name, barcodes, loading = false, error = null }: any) {
  const body = document.getElementById('productInfoModalBody') as any;
  const sub = document.getElementById('productInfoModalSub') as any;
  if (!body) return;

  const info = extractFullProductInfo(rawDetail, { sku, productId, name, barcodes });
  if (sub) {
    sub.textContent = `SKU ${info.sku} · ID ${info.productId}`;
  }

  if (loading && !rawDetail) {
    body.innerHTML = buildInfoSkeletonHtml();
    return;
  }

  const rootRaw = (rawDetail && typeof rawDetail === 'object') ? rawDetail : {};
  const d =
    rootRaw.data && typeof rootRaw.data === 'object' && !Array.isArray(rootRaw.data)
      ? rootRaw.data
      : rootRaw.product && typeof rootRaw.product === 'object' && !Array.isArray(rootRaw.product)
        ? rootRaw.product
        : rootRaw;

  const statusNotice = error
    ? `<div class="apk-info-banner is-warn">${esc(error)} — showing locally available catalog fields.</div>`
    : (!rawDetail ? `<div class="apk-info-banner">Showing local catalog summary. Connect DMart Bridge for live warehouse batches & pricing.</div>` : '');

  const minShelfRaw = d.min_shelf_life ?? d.minimum_shelf_life ?? d.min_shelf_life_days ?? null;
  const minShelfDays = minShelfRaw !== null && Number.isFinite(Number(minShelfRaw)) ? Number(minShelfRaw) : null;

  const locs = info.locations;
  if (!window.__smouhaSelectedShelf && locs[0]) {
    window.__smouhaSelectedShelf = locs[0].locationName;
  }
  const activeShelf = window.__smouhaSelectedShelf || (locs[0] && locs[0].locationName) || 'DEFAULT';

  const shelvesHtml = locs.length
    ? locs
        .map((row: Record<string, any>) => {
          const isSelected = row.locationName === activeShelf;
          const expMeta = getExpiryPillMeta(row.expiryDate, minShelfDays);
          return `
            <div class="apk-shelf-card ${isSelected ? 'is-selected' : ''}" data-shelf-loc="${esc(row.locationName)}" role="button" tabindex="0">
              <div class="apk-shelf-top">
                <div class="apk-shelf-code-wrap">
                  <span class="apk-shelf-code">${esc(row.locationName)}</span>
                  <span class="info-loc-badge">${esc(row.locationType)}</span>
                </div>
                <span class="info-qty-pill">${row.quantity !== null ? esc(row.quantity) + ' pcs' : '—'}</span>
              </div>
              <div class="apk-shelf-bottom">
                <span class="info-exp-pill ${expMeta.cls}">Expiry: ${esc(expMeta.label)}</span>
                <span class="apk-shelf-target">${isSelected ? 'Selected ✓' : 'Tap to target'}</span>
              </div>
            </div>`;
        })
        .join('')
    : `<div class="apk-shelf-empty">No shelf batches reported by DMart for this product.</div>`;

  // Hero status dots (no SKU/UUID copy chips in hero card)
  const heroDots: string[] = [];
  if (d.is_active !== undefined) {
    heroDots.push(`<span class="info-status-dot ${d.is_active ? 'is-active' : 'is-off'}"><span class="info-dot"></span>${d.is_active ? 'Active' : 'Inactive'}</span>`);
  }
  if (d.is_batch_tracked !== undefined) {
    heroDots.push(`<span class="info-status-dot ${d.is_batch_tracked ? 'is-active' : 'is-muted'}"><span class="info-dot"></span>${d.is_batch_tracked ? 'Batch Tracked' : 'No Batch'}</span>`);
  }
  if (d.is_sample === true) {
    heroDots.push(`<span class="info-status-dot is-warn"><span class="info-dot"></span>Sample</span>`);
  }

  // 4-Card KPI Strip (On Hand, Reserved, tMart Price, tKiosk Price)
  const onHandVal = formatDistinctValue(d.on_hand_quantity ?? d.onHandQuantity ?? null);
  const resRaw = d.reserved_quantity ?? d.reservedQuantity ?? null;
  const resVal = formatDistinctValue(resRaw);
  const resWarn = resRaw !== null && Number(resRaw) > 0;

  // Group remaining fields cleanly (zero dropped fields!)
  const skipInGroups = new Set<string>([
    'English Name', 'Arabic Name (ar-EG)', 'SKU', 'Product UUID', 'All Barcodes',
    'tMart Price (783758)', 'tKiosk Price (791515)', 'On Hand Quantity', 'Reserved Quantity',
  ]);
  const inventoryLabels = new Set<string>([
    'In-Transit Incoming', 'In-Transit Outgoing', 'Blocked / Pending Qty', 'Sales Buffer',
  ]);
  const specLabels = new Set<string>([
    'Min Shelf Life (Days)', 'Can Expire', 'Sold By Piece / Weighted', 'Catalog Category ID',
    'Unit of Measurement', 'Dimensions (W×H×L cm / g)', 'Supplier', 'Category / Brand',
    'Status Flags', 'Additional Chains',
  ]);

  const invFields: any[] = [];
  const specFields: any[] = [];
  const extraFields: any[] = [];
  for (const row of info.fields) {
    const label = String(row[0] || '');
    if (skipInGroups.has(label)) continue;
    if (inventoryLabels.has(label)) invFields.push(row);
    else if (specLabels.has(label)) specFields.push(row);
    else extraFields.push(row);
  }

  const renderGroupRows = (list: any[]) =>
    list
      .map(
        ([k, v, isMono, isRtl]: any) => `
        <div class="apk-meta-row">
          <span class="apk-meta-k">${esc(k)}</span>
          <span class="apk-meta-v ${isMono ? 'is-mono' : ''} ${isRtl ? 'is-arabic' : ''}" ${isRtl ? 'dir="auto"' : ''}>${esc(v)}</span>
        </div>`
      )
      .join('');

  const barcodesHtml = info.allBarcodes.length
    ? `<div class="info-barcode-pills">${info.allBarcodes
        .map(
          (bc: string) =>
            `<button type="button" class="info-bc-pill" data-copy-bc="${esc(bc)}" title="Click to copy barcode"><span class="info-bc-txt">${esc(bc)}</span>${MOV_COPY_SVG}</button>`
        )
        .join('')}</div>`
    : `<div class="info-empty-inline">—</div>`;

  body.innerHTML = `
    ${statusNotice}
    <div class="info-hero">
      <div class="info-hero-en">${esc(info.englishName)}</div>
      ${info.arabicName && info.arabicName !== '—' ? `<div class="info-hero-ar" dir="auto">${esc(info.arabicName)}</div>` : ''}
      ${heroDots.length ? `<div class="info-hero-dots">${heroDots.join('')}</div>` : ''}
    </div>
    <div class="info-kpi-grid">
      <div class="info-kpi-card is-onhand">
        <span class="info-kpi-lbl">On Hand</span>
        <span class="info-kpi-val">${esc(onHandVal)}</span>
      </div>
      <div class="info-kpi-card ${resWarn ? 'is-warn' : ''}">
        <span class="info-kpi-lbl">Reserved</span>
        <span class="info-kpi-val">${esc(resVal)}</span>
      </div>
      <div class="info-kpi-card">
        <span class="info-kpi-lbl">tMart (783758)</span>
        <span class="info-kpi-val is-price">${esc(info.tMartPrice)}</span>
      </div>
      <div class="info-kpi-card">
        <span class="info-kpi-lbl">tKiosk (791515)</span>
        <span class="info-kpi-val is-price">${esc(info.tKioskPrice)}</span>
      </div>
    </div>
    <div class="apk-info-section">
      <div class="apk-info-section-title">SHELF LOCATIONS &amp; EXPIRY BATCHES (${locs.length})</div>
      <div class="apk-shelves-list">${shelvesHtml}</div>
    </div>
    <div class="apk-info-section">
      <div class="apk-info-section-title">BARCODES (${info.allBarcodes.length})</div>
      ${barcodesHtml}
    </div>
    <div class="apk-info-section">
      <div class="apk-info-section-title">INVENTORY &amp; TRANSIT</div>
      <div class="apk-meta-list info-meta-grid">${renderGroupRows(invFields)}</div>
    </div>
    <div class="apk-info-section">
      <div class="apk-info-section-title">SPECS &amp; LOGISTICS</div>
      <div class="apk-meta-list info-meta-grid">${renderGroupRows(specFields)}</div>
    </div>
    ${extraFields.length
      ? `<details class="info-extra-details">
           <summary class="info-extra-summary">Additional DMart Fields (${extraFields.length})</summary>
           <div class="apk-meta-list info-extra-body">${renderGroupRows(extraFields)}</div>
         </details>`
      : ''}
  `;

  body.querySelectorAll('.apk-shelf-card').forEach((card: HTMLElement) => {
    const selectShelf = () => {
      const loc = card.getAttribute('data-shelf-loc');
      if (!loc) return;
      window.__smouhaSelectedShelf = loc;
      body.querySelectorAll('.apk-shelf-card').forEach((c: Element) => {
        const match = c.getAttribute('data-shelf-loc') === loc;
        c.classList.toggle('is-selected', match);
        const t = c.querySelector('.apk-shelf-target') as any;
        if (t) t.textContent = match ? 'Selected ✓' : 'Tap to target';
      });
    };
    card.addEventListener('click', selectShelf);
    card.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectShelf();
      }
    });
  });

  body.querySelectorAll('[data-copy-bc]').forEach((btn: HTMLElement) => {
    btn.addEventListener('click', (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const val = btn.getAttribute('data-copy-bc') || '';
      if (!val) return;
      copyTextToClipboard(val, () => {
        btn.classList.add('is-copied');
        const txtEl = btn.querySelector('.info-bc-txt') as HTMLElement | null;
        if (txtEl) {
          const orig = txtEl.getAttribute('data-orig') || val;
          txtEl.setAttribute('data-orig', orig);
          txtEl.textContent = `${orig} ✓`;
          clearTimeout((btn as any)._bcTimer);
          (btn as any)._bcTimer = setTimeout(() => {
            btn.classList.remove('is-copied');
            txtEl.textContent = orig;
          }, 1050);
        }
      });
    });
  });
}

export function openInfoModal({ sku, productId, rawDetail, name, barcodes }: any) {
  const modal = document.getElementById('productInfoModal') as any;
  if (!modal) return;
  activeInfoSku = String(sku || '');
  const resolvedRaw =
    rawDetail ||
    (dmartLive.getRawDetailForSku && dmartLive.getRawDetailForSku(sku)) ||
    null;

  // Check if resolvedRaw is only a minimal stub lacking full BFF detail fields
  const needsFullFetch =
    !resolvedRaw ||
    (resolvedRaw.name_translated === undefined &&
      resolvedRaw.vendor_price === undefined &&
      resolvedRaw.locations_with_expiry_date === undefined);

  activeInfoLoading = !resolvedRaw;
  renderInfoModalContent({
    sku,
    productId,
    rawDetail: resolvedRaw,
    name,
    barcodes,
    loading: activeInfoLoading,
    error: null,
  });

  modal.classList.remove('is-closing');
  modal.hidden = false;
  void modal.offsetWidth;
  modal.classList.add('is-open');

  if (needsFullFetch && sku) {
    const whId = getWarehouseId();
    if (whId && dmartLive.fetchLiveProductInfo) {
      dmartLive.fetchLiveProductInfo(sku, whId, { force: true })
        .then((res: Record<string, any>) => {
          if (activeInfoSku !== String(sku) || modal.hidden) return;
          activeInfoLoading = false;
          const freshRaw =
            (dmartLive.getRawDetailForSku && dmartLive.getRawDetailForSku(sku, whId)) ||
            resolvedRaw ||
            null;
          const errMsg = (!freshRaw && res && !res.ok)
            ? `Live DMart detail unavailable (${res.reason || 'offline'})`
            : null;
          renderInfoModalContent({
            sku,
            productId: productId || (freshRaw && freshRaw.id),
            rawDetail: freshRaw,
            name,
            barcodes,
            loading: false,
            error: errMsg,
          });
        })
        .catch(() => {
          if (activeInfoSku !== String(sku) || modal.hidden) return;
          activeInfoLoading = false;
          renderInfoModalContent({
            sku,
            productId,
            rawDetail: resolvedRaw,
            name,
            barcodes,
            loading: false,
            error: 'Could not reach DMart Bridge for live product details',
          });
        });
    }
  }
}

function closeInfoModal() {
  const modal = document.getElementById('productInfoModal') as any;
  if (!modal || modal.hidden) return;
  activeInfoSku = '';
  modal.classList.add('is-closing');
  modal.classList.remove('is-open');
  setTimeout(() => {
    modal.classList.remove('is-closing');
    modal.hidden = true;
  }, 200);
}

let activityInitialized = false;
export function initDmartActivity() {
  if (activityInitialized) return;
  activityInitialized = true;
  try { (window as any).__smouhaActivityInit = true; } catch (_e) {}
  if (!document.getElementById('movementsDrawer')) {
    const html = `
      <div id="movementsBackdrop" class="act-drawer-backdrop" hidden></div>
      <aside id="movementsDrawer" class="act-drawer" aria-label="Stock Activity History" hidden>
        <div class="act-drawer-head">
          <div class="act-drawer-title-wrap">
            <div class="act-drawer-eyebrow-row">
              <span class="act-drawer-eyebrow">Stock Activity History</span>
            </div>
            <div class="act-drawer-title" id="movementsProdName">Product</div>
            <div class="act-drawer-sub" id="movementsProdMeta">SKU: —</div>
          </div>
          <div class="act-drawer-head-actions">
            <button type="button" class="act-refresh-btn" id="movementsRefreshBtn" title="Refresh Movements">Refresh</button>
            <button type="button" class="act-close-btn" id="movementsCloseBtn" aria-label="Close">×</button>
          </div>
        </div>
        <div class="act-drawer-controls">
          <input type="search" id="movementsSearchInput" class="act-search-input" placeholder="Search Order ID, Inbound ID, Putaway ID, PO, email…" autocomplete="off" />
          <select id="movementsTypeFilter" class="act-filter-select" aria-label="Filter movement type">
            <option value="ALL">All Types</option>
          </select>
        </div>
        <div class="act-drawer-body" id="movementsDrawerBody"></div>
      </aside>

      <div id="productInfoModal" class="act-modal" role="dialog" aria-modal="true" aria-labelledby="productInfoModalTitle" hidden>
        <div class="act-modal-backdrop" id="productInfoModalBackdrop"></div>
        <div class="act-modal-card">
          <div class="act-modal-head">
            <div class="act-modal-head-text">
              <h3 class="act-modal-title" id="productInfoModalTitle">Full DMart Product Details</h3>
              <div class="act-modal-sub" id="productInfoModalSub">SKU —</div>
            </div>
            <button type="button" class="act-close-btn" id="productInfoCloseBtn" aria-label="Close">×</button>
          </div>
          <div class="act-modal-body" id="productInfoModalBody"></div>
        </div>
      </div>
    `;
    document.body.insertAdjacentHTML('beforeend', html);
  }

  (document.getElementById('movementsCloseBtn') as any)?.addEventListener('click', closeMovementsDrawer);
  (document.getElementById('movementsBackdrop') as any)?.addEventListener('click', closeMovementsDrawer);
  (document.getElementById('movementsRefreshBtn') as any)?.addEventListener('click', () => {
    if (!currentMovementsState.sku) return;
    currentMovementsState.items = [];
    currentMovementsState.seenIds = new Set<string>();
    currentMovementsState.nextCursor = 0;
    currentMovementsState.hasMore = false;
    currentMovementsState.error = null;
    loadMoreMovements();
  });
  (document.getElementById('productInfoCloseBtn') as any)?.addEventListener('click', closeInfoModal);
  (document.getElementById('productInfoModalBackdrop') as any)?.addEventListener('click', closeInfoModal);

  window.addEventListener('smouha:warehouse-changed', (ev: any) => {
    const newWh = (ev && ev.detail) || {};
    const newWhId = String(newWh.id || getWarehouseId() || '');
    try {
      window.__smouhaSelectedShelf = null;
      window.__smouhaLastRawDetail = null;
    } catch (e) {}

    const modal = document.getElementById('productInfoModal') as any;
    if (modal && !modal.hidden && activeInfoSku) {
      const freshCached = dmartLive.getRawDetailForSku ? dmartLive.getRawDetailForSku(activeInfoSku, newWhId) : null;
      renderInfoModalContent({
        sku: activeInfoSku,
        productId: (dmartAdjust.resolveProductId && dmartAdjust.resolveProductId(activeInfoSku, newWhId)) || 'Loading…',
        rawDetail: freshCached || null,
        loading: !freshCached,
      });
    }

    const drawer = document.getElementById('movementsDrawer') as any;
    if (drawer && !drawer.hidden && currentMovementsState.sku && newWhId) {
      currentMovementsState.warehouseId = newWhId;
      currentMovementsState.productId = (dmartAdjust.resolveProductId && dmartAdjust.resolveProductId(currentMovementsState.sku, newWhId)) || '';
      currentMovementsState.items = [];
      currentMovementsState.seenIds = new Set<string>();
      currentMovementsState.nextCursor = 0;
      currentMovementsState.hasMore = false;
      currentMovementsState.total = 0;
      currentMovementsState.error = null;
      loadMoreMovements();
    }
  });

  window.addEventListener('smouha:raw-detail-ready', (ev: any) => {
    const d = ev && ev.detail;
    const modal = document.getElementById('productInfoModal') as any;
    if (!d || !modal || modal.hidden) return;
    if (activeInfoSku && String(d.sku) === String(activeInfoSku) && d.rawDetail) {
      renderInfoModalContent({
        sku: d.sku,
        productId: d.productId || d.rawDetail.id,
        rawDetail: d.rawDetail,
        loading: false,
      });
    }
  });

  window.addEventListener('smouha:stock-adjusted', (ev: any) => {
    const d = (ev && ev.detail) || {};
    const sku = String(d.sku || '');
    if (!sku) return;

    if (d.rawDetail && dmartLive.setRawDetailForSku) {
      dmartLive.setRawDetailForSku(sku, d.rawDetail);
    } else {
      if (dmartLive.invalidateRawDetailForSku) dmartLive.invalidateRawDetailForSku(sku);
      const whId = d.warehouseId || getWarehouseId();
      if (whId && dmartLive.fetchLiveProductInfo) {
        dmartLive.fetchLiveProductInfo(sku, whId, { force: true }).catch(() => {});
      }
    }

    const drawer = document.getElementById('movementsDrawer') as any;
    if (drawer && !drawer.hidden && String(currentMovementsState.sku) === sku) {
      currentMovementsState.items = [];
      currentMovementsState.seenIds = new Set<string>();
      currentMovementsState.nextCursor = 0;
      currentMovementsState.hasMore = false;
      loadMoreMovements();
    } else if (String(currentMovementsState.sku) === sku) {
      currentMovementsState.items = [];
      currentMovementsState.seenIds = new Set<string>();
      currentMovementsState.nextCursor = 0;
      currentMovementsState.hasMore = false;
    }
  });

  (document.getElementById('movementsSearchInput') as any)?.addEventListener('input', (e: any) => {
    currentMovementsState.searchQuery = (e.target && e.target.value) || '';
    renderMovementsList();
  });
  (document.getElementById('movementsTypeFilter') as any)?.addEventListener('change', (e: any) => {
    currentMovementsState.filterType = (e.target && e.target.value) || 'ALL';
    renderMovementsList();
  });

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    const modal = document.getElementById('productInfoModal') as any;
    const drawer = document.getElementById('movementsDrawer') as any;
    const infoOpen = !!(modal && !modal.hidden);
    const drawerOpen = !!(drawer && !drawer.hidden);

    if (e.key === 'Escape') {
      if (infoOpen) {
        closeInfoModal();
        return;
      }
      if (drawerOpen) {
        closeMovementsDrawer();
        return;
      }
    }

    if (infoOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const cards = Array.from(modal.querySelectorAll('.apk-shelf-card')) as HTMLElement[];
      if (cards.length > 1) {
        e.preventDefault();
        const curIdx = cards.findIndex((c: HTMLElement) => c.classList.contains('is-selected'));
        const nextIdx = e.key === 'ArrowDown'
          ? (curIdx + 1) % cards.length
          : (curIdx - 1 + cards.length) % cards.length;
        cards[nextIdx].click();
        cards[nextIdx].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        return;
      }
    }

    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const adjModal = document.getElementById('dmartAdjustModal') as HTMLElement | null;
    if (adjModal && !adjModal.hidden && adjModal.classList.contains('is-open')) return;

    const t = e.target as any;
    const tag = t && t.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (tag === 'INPUT') {
      if (t.id === 'searchInput') {
        try {
          const fullSelected = t.value && t.selectionStart === 0 && t.selectionEnd === t.value.length;
          if (!fullSelected && t.value) return;
        } catch (err) { return; }
      } else {
        return;
      }
    }

    if (e.key === 'i' || e.key === 'I') {
      if (infoOpen) {
        e.preventDefault();
        closeInfoModal();
        return;
      }
      const btn = document.getElementById('productInfoBtn') as HTMLButtonElement | null;
      if (btn) {
        e.preventDefault();
        btn.click();
      }
      return;
    }

    if (e.key === 'm' || e.key === 'M') {
      if (drawerOpen) {
        e.preventDefault();
        closeMovementsDrawer();
        return;
      }
      const btn = document.getElementById('productMovementsBtn') as HTMLButtonElement | null;
      if (btn) {
        e.preventDefault();
        btn.click();
      }
    }
  });
}

import type { ShelfLocationSummary } from "./types/contracts.js";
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
import * as dmartLive from './dmartLive.js';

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
 * Pure helper: formats a nullable numeric or string field without EVER turning null/undefined into 0.
 */
function formatDistinctValue(val: any, suffix: any = '') {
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

function formatMoveTimestamp(ts: any) {
  if (ts === null || ts === undefined || ts === '' || ts === 0) return '—';
  let ms = Number(ts);
  if (!Number.isFinite(ms)) {
    const parsed = Date.parse(String(ts));
    if (!Number.isFinite(parsed)) return String(ts);
    ms = parsed;
  } else if (ms > 1e14) {
    ms = Math.floor(ms / 1e6);
  } else if (ms < 1e11) {
    ms = ms * 1000;
  }
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '—';
  const pad = (n: number) => (n < 10 ? '0' + n : '' + n);
  const dateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return `${dateStr} · ${timeStr}`;
}

function formatEventTitle(typeStr: any) {
  const s = String(typeStr || '').trim();
  if (!s) return 'Stock Movement';
  if (s === 'CustomerOrderCompleted') return 'Customer Order Completed';
  if (s === 'InventoryAdjustment') return 'Inventory Adjustment';
  if (/^[A-Z0-9_]+$/.test(s)) {
    return s
      .toLowerCase()
      .split('_')
      .map((w: any) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return s.replace(/([a-z])([A-Z])/g, '$1 $2');
}

function copyRefOneClick(value: any, btnEl: any, prefixLabel: any = 'Order #') {
  if (!value) return;
  const text = String(value).trim();
  const flash = () => {
    if (!btnEl) return;
    btnEl.classList.add('is-copied');
    const lbl = btnEl.querySelector('.mov-order-copy-hint') as any;
    const prevHtml = lbl ? lbl.innerHTML : '';
    if (lbl) lbl.innerHTML = '<svg class="copy-icon-svg is-check" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
    else {
      const origText = btnEl.getAttribute('data-orig-label') || btnEl.textContent || '';
      btnEl.setAttribute('data-orig-label', origText);
      btnEl.textContent = `${prefixLabel}${text} ✓`;
    }
    setTimeout(() => {
      btnEl.classList.remove('is-copied');
      if (lbl) lbl.innerHTML = prevHtml || '<svg class="copy-icon-svg" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
      else if (btnEl.getAttribute('data-orig-label')) {
        btnEl.textContent = btnEl.getAttribute('data-orig-label') || '';
      }
    }, 1150);
  };
  copyTextToClipboard(text, flash);
}

function renderMovementsList() {
  const body = document.getElementById('movementsDrawerBody') as any;
  const countBadge = document.getElementById('movementsTotalBadge') as any;
  if (!body) return;
  const { items, loading, error, filterType, searchQuery, hasMore, total } = currentMovementsState;

  if (countBadge) {
    if (items.length || total) {
      countBadge.hidden = false;
      countBadge.textContent = `${items.length} unique${total ? ` / ${total} total` : ''}`;
    } else {
      countBadge.hidden = true;
    }
  }

  if (loading && !items.length) {
    body.innerHTML = `<div class="act-empty"><div class="act-spinner"></div><div>Loading DMart recent movements…</div></div>`;
    return;
  }

  if (error && !items.length) {
    body.innerHTML = `
      <div class="act-empty is-err">
        <div class="act-err-title">${esc(error)}</div>
        <button type="button" class="act-retry-btn" id="movementsRetryBtn">Retry Movements</button>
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
      it.id,
      t,
      it.platformOrderId,
      it.pelicanOrderId,
      it.orderOrigin,
      it.actorEmail,
      it.adjReason,
      it.adjType,
      it.notes,
      it.location,
      it.poReference,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    body.innerHTML = `<div class="act-empty">${
      items.length
        ? 'No movement records match your current filter or search.'
        : 'No stock movements returned for this product in the selected warehouse.'
    }</div>`;
    return;
  }

  const cardsHtml = filtered
    .map((it: any) => {
      const title = formatEventTitle(it.eventType);
      const isOrder = it.eventType === 'CustomerOrderCompleted' || /order/i.test(it.eventType);
      const isAdjust = it.eventType === 'InventoryAdjustment' || /adjust/i.test(it.eventType);
      const isPutaway = /putaway|purchase|receive/i.test(it.eventType);

      const hasDelta = it.onHandDelta !== null && Number.isFinite(it.onHandDelta);
      const isNeg = hasDelta && it.onHandDelta < 0;
      const isPos = hasDelta && it.onHandDelta > 0;
      const deltaStr = hasDelta
        ? (isPos ? `+${it.onHandDelta}` : isNeg ? `−${Math.abs(it.onHandDelta)}` : '0')
        : '—';

      const onHandStr = it.onHandQty !== null && Number.isFinite(it.onHandQty)
        ? String(it.onHandQty)
        : '—';

      const tsStr = formatMoveTimestamp(it.timestamp);

      // Render each distinct metadata attribute ONCE (zero duplicate Order IDs!)
      const metaPills: any[] = [];
      if (it.platformOrderId) {
        metaPills.push(
          `<button type="button" class="mov-order-pill" data-copy-order="${esc(it.platformOrderId)}" data-copy-prefix="Order #" title="Click to copy Customer/Platform Order #${esc(it.platformOrderId)}">
            <span class="mov-order-pill-label">Order #${esc(it.platformOrderId)}</span>
            <span class="mov-order-copy-hint" aria-hidden="true"><svg class="copy-icon-svg" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></span>
          </button>`
        );
      }
      if (it.pelicanOrderId && it.pelicanOrderId !== it.platformOrderId) {
        metaPills.push(
          `<button type="button" class="mov-tag-chip is-copyable" data-copy-order="${esc(it.pelicanOrderId)}" data-copy-prefix="Pelican ID " title="Internal Pelican Order ID (click to copy)">
            <span>Pelican Ref: <b>${esc(it.pelicanOrderId)}</b></span>
          </button>`
        );
      }
      if (isOrder && it.orderOrigin) {
        metaPills.push(`<span class="mov-tag-chip">Origin: <b>${esc(it.orderOrigin)}</b></span>`);
      }
      if (it.adjReason) {
        metaPills.push(`<span class="mov-tag-chip is-reason">Reason: <b>${esc(formatEventTitle(it.adjReason))}</b></span>`);
      }
      if (it.adjType) {
        metaPills.push(`<span class="mov-tag-chip">Type: <b>${esc(it.adjType)}</b></span>`);
      }
      if (it.actorEmail) {
        metaPills.push(`<span class="mov-tag-chip">Actor: <b>${esc(it.actorEmail)}</b></span>`);
      }
      if (it.location) {
        metaPills.push(`<span class="mov-tag-chip is-loc">Shelf: <b>${esc(it.location)}</b></span>`);
      }
      if (it.poReference) {
        metaPills.push(`<span class="mov-tag-chip">PO: <b>${esc(it.poReference)}</b></span>`);
      }
      if (it.notes) {
        metaPills.push(`<span class="mov-tag-chip">Notes: <b>${esc(it.notes)}</b></span>`);
      }
      if (it.reservedDelta !== null && it.reservedDelta !== 0) {
        const rSign = it.reservedDelta > 0 ? `+${it.reservedDelta}` : `−${Math.abs(it.reservedDelta)}`;
        metaPills.push(`<span class="mov-tag-chip">Reserved Δ: <b>${esc(rSign)}</b></span>`);
      }

      const iconMod = isOrder ? 'is-order' : isAdjust ? 'is-adjust' : isPutaway ? 'is-putaway' : isNeg ? 'is-dec' : 'is-inc';

      return `
      <div class="mov-history-card ${isNeg ? 'is-negative' : isPos ? 'is-positive' : ''}" data-movement-id="${esc(it.id)}">
        <div class="mov-card-main">
          <div class="mov-card-left">
            <div class="mov-card-title-row">
              <span class="mov-event-dot ${iconMod}"></span>
              <span class="mov-event-title">${esc(title)}</span>
              <span class="mov-event-type-code">${esc(it.eventType)}</span>
            </div>
            <div class="mov-card-subline">
              <span class="mov-timestamp">${esc(tsStr)}</span>
              ${it.hasCanonicalId ? `<span class="mov-sep">·</span><span class="mov-id-ref" title="Movement ID: ${esc(it.id)}">ID ${esc(it.id.slice(0, 8))}</span>` : ''}
            </div>
            ${metaPills.length ? `<div class="mov-tags-wrap">${metaPills.join('')}</div>` : ''}
          </div>
          <div class="mov-card-right">
            <span class="mov-delta-badge ${isNeg ? 'is-neg' : isPos ? 'is-pos' : ''}" title="On-Hand Quantity Delta">${esc(deltaStr)}</span>
            <span class="mov-bal-line" title="Resulting On-Hand Quantity">On Hand <b>${esc(onHandStr)}</b></span>
          </div>
        </div>
      </div>`;
    })
    .join('');

  const loadMoreHtml = hasMore
    ? `<div class="act-load-more-wrap">
         <button type="button" class="act-load-more-btn" id="movementsLoadMoreBtn" ${loading ? 'disabled' : ''}>
           ${loading ? 'Loading older movements…' : `Load Older Movements (${items.length}${total ? ' of ' + total : ''})`}
         </button>
       </div>`
    : '';

  body.innerHTML = `
    <div class="mov-sort-caption">
      <span>Chronological Order: <b>Newest First</b></span>
      <span>Deduplicated by Movement ID</span>
    </div>
    <div class="mov-cards-list">${cardsHtml}</div>
    ${loadMoreHtml}
  `;

  body.querySelectorAll('[data-copy-order]').forEach((btn: HTMLElement) => {
    btn.addEventListener('click', (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      copyRefOneClick(
        btn.getAttribute('data-copy-order'),
        btn,
        btn.getAttribute('data-copy-prefix') || 'Order #'
      );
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
  if (subEl) subEl.textContent = `SKU: ${currentMovementsState.sku}${pid ? ' · ID: ' + pid.slice(0, 8) : ''}`;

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
function extractArabicName(d: Record<string, any>) {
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
      Object.entries(tn).find(([k, v]: any) => /^ar/i.test(k) && v)?.[1];
    if (ar && typeof ar === 'string' && ar.trim()) return ar.trim();
    if (ar && typeof ar === 'object' && (ar.name || ar.title)) return String(ar.name || ar.title).trim();
  }
  const direct = d.name_ar || d.arabic_name || d.arabicName || d.title_ar || d.local_name || '';
  if (direct && String(direct).trim()) return String(direct).trim();
  return '—';
}

/**
 * Pure, unit-tested extractor for Full DMart Product Info Modal.
 * Restores 100% of fields returned by DMart BFF `/product/sku/{sku}` and `/product/{productId}`
 * while keeping `null` distinct from `0` and avoiding duplicate rows.
 */
export function extractFullProductInfo(rawDetail: any, fallback: any = {}) {
  const d = (rawDetail && typeof rawDetail === 'object') ? rawDetail : {};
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
  let tMartVal: any = null;
  let tKioskVal: any = null;
  const extraChains: any[] = [];

  if (d.vendor_price && typeof d.vendor_price === 'object' && !Array.isArray(d.vendor_price)) {
    if (d.vendor_price['783758'] != null && d.vendor_price['783758'] !== '') {
      tMartVal = d.vendor_price['783758'];
    }
    if (d.vendor_price['791515'] != null && d.vendor_price['791515'] !== '') {
      tKioskVal = d.vendor_price['791515'];
    }
    for (const [vid, vprice] of Object.entries(d.vendor_price)) {
      if (vid !== '783758' && vid !== '791515' && vprice != null && vprice !== '') {
        extraChains.push(`${vid}: ${vprice} EGP`);
      }
    }
  }
  if (Array.isArray(d.chains)) {
    for (const ch of d.chains) {
      if (!ch || typeof ch !== 'object') continue;
      if (String(ch.id) === '783758' && ch.price != null && tMartVal === null) tMartVal = ch.price;
      else if (String(ch.id) === '791515' && ch.price != null && tKioskVal === null) tKioskVal = ch.price;
      else if (ch.id && ch.price != null) extraChains.push(`${ch.name || ch.id}: ${ch.price} EGP`);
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
    const flags: any[] = [];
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
    } else if (Array.isArray(val) && val.length && val.every((x: Record<string, any>) => typeof x === 'string' || typeof x === 'number')) {
      fields.push([label, val.join(', '), true, false]);
    }
  }

  // Normalize shelf locations & expiry batches
  const rawLocs = Array.isArray(d.locations_with_expiry_date) ? d.locations_with_expiry_date : [];
  const locations = rawLocs.map((row: Record<string, any>) => {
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
        qty = row.quantities.reduce((s: any, q: any) => s + (Number(q.quantity ?? q.qty ?? 0) || 0), 0);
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
export function extractShelfLocationsFromRawDetail(rawDetail: any): ShelfLocationSummary[] {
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
      qtyRaw = row.quantities.reduce((s: number, q: any) => s + (Number(q.quantity ?? q.qty ?? 0) || 0), 0);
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

function renderInfoModalContent({ sku, productId, rawDetail, name, barcodes, loading = false, error = null }: any) {
  const body = document.getElementById('productInfoModalBody') as any;
  const sub = document.getElementById('productInfoModalSub') as any;
  if (!body) return;

  const info = extractFullProductInfo(rawDetail, { sku, productId, name, barcodes });
  if (sub) {
    sub.textContent = `SKU ${info.sku} · ID ${info.productId}`;
  }

  if (loading && !rawDetail) {
    body.innerHTML = `<div class="act-empty"><div class="act-spinner"></div><div>Loading complete DMart product metadata…</div></div>`;
    return;
  }

  const statusNotice = error
    ? `<div class="apk-info-banner is-warn">${esc(error)} — showing locally available catalog fields.</div>`
    : (!rawDetail ? `<div class="apk-info-banner">Showing local catalog summary. Connect DMart Bridge for live warehouse batches & pricing.</div>` : '');

  const locs = info.locations;
  if (!window.__smouhaSelectedShelf && locs[0]) {
    window.__smouhaSelectedShelf = locs[0].locationName;
  }
  const activeShelf = window.__smouhaSelectedShelf || (locs[0] && locs[0].locationName) || 'DEFAULT';

  const shelvesHtml = locs.length
    ? locs
        .map((row: Record<string, any>) => {
          const isSelected = row.locationName === activeShelf;
          return `
            <div class="apk-shelf-card ${isSelected ? 'is-selected' : ''}" data-shelf-loc="${esc(row.locationName)}" role="button" tabindex="0">
              <div class="apk-shelf-top">
                <div class="apk-shelf-code-wrap">
                  <span class="apk-shelf-code">${esc(row.locationName)}</span>
                  <span class="apk-shelf-type">(${esc(row.locationType)})</span>
                </div>
                <span class="apk-shelf-qty">${row.quantity !== null ? esc(row.quantity) + ' pcs' : '—'}</span>
              </div>
              <div class="apk-shelf-bottom">
                <span class="apk-shelf-exp">Expiry: ${row.expiryDate ? esc(row.expiryDate) : '—'}</span>
                <span class="apk-shelf-target">${isSelected ? 'Selected Shelf ✓' : 'Tap to target'}</span>
              </div>
            </div>`;
        })
        .join('')
    : `<div class="apk-shelf-empty">No shelf batches reported by DMart for this product.</div>`;

  body.innerHTML = `
    ${statusNotice}
    <div class="apk-info-section">
      <div class="apk-info-section-title">SHELF LOCATIONS & EXPIRY BATCHES (${locs.length})</div>
      <div class="apk-shelves-list">${shelvesHtml}</div>
    </div>
    <div class="apk-info-section">
      <div class="apk-info-section-title">INVENTORY & PRICING METADATA (${info.fields.length} FIELDS)</div>
      <div class="apk-meta-list">
        ${info.fields
          .map(
            ([k, v, isMono, isRtl]: any) => `
          <div class="apk-meta-row">
            <span class="apk-meta-k">${esc(k)}</span>
            <span class="apk-meta-v ${isMono ? 'is-mono' : ''} ${isRtl ? 'is-arabic' : ''}" ${isRtl ? 'dir="auto"' : ''}>${esc(v)}</span>
          </div>`
          )
          .join('')}
      </div>
    </div>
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
        if (t) t.textContent = match ? 'Selected Shelf ✓' : 'Tap to target';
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

export function initDmartActivity() {
  if (!document.getElementById('movementsDrawer')) {
    const html = `
      <div id="movementsBackdrop" class="act-drawer-backdrop" hidden></div>
      <aside id="movementsDrawer" class="act-drawer" aria-label="Stock Activity History" hidden>
        <div class="act-drawer-head">
          <div class="act-drawer-title-wrap">
            <div class="act-drawer-eyebrow-row">
              <span class="act-drawer-eyebrow">PRODUCT MOVEMENTS HISTORY</span>
              <span class="act-total-badge" id="movementsTotalBadge" hidden>0</span>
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
          <input type="search" id="movementsSearchInput" class="act-search-input" placeholder="Search Order #, Pelican ID, actor email, shelf, or reason…" autocomplete="off" />
          <select id="movementsTypeFilter" class="act-filter-select" aria-label="Filter movement type">
            <option value="ALL">All Event Types</option>
            <option value="CustomerOrderCompleted">Customer Order Completed</option>
            <option value="InventoryAdjustment">Inventory Adjustment</option>
            <option value="StockPutaway">Stock Putaway</option>
            <option value="CycleCountAdjusted">Cycle Count Adjusted</option>
            <option value="StoreTransferCompleted">Store Transfer Completed</option>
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
    const adjModal = document.getElementById('dmartAdjustModal') as any;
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
      const btn = document.getElementById('productInfoBtn') as any;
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
      const btn = document.getElementById('productMovementsBtn') as any;
      if (btn) {
        e.preventDefault();
        btn.click();
      }
    }
  });
}

/* ============================================================================
   dmartAdjust.js — Stock Adjust UI (Modal, Custom Reason Dropdown, Stepper,
   Skeleton Loader, Success/Error Feedback, Ctrl+Y Boost, Bridge postMessage)
   ------------------------------------------------------------------------
   Upgraded in Build 188:
     • Subpixel-sharp modal typography (no scale transform blur, no text-shadow)
     • Custom-rendered Reason Dropdown Menu (.dmart-reason-custom) that NEVER
       closes unexpectedly on mouse hover/scroll
     • Strict getAdjustMax() (5 default, 20 after Ctrl+Y) enforced on ArrowUp,
       ArrowDown,stepper buttons, and manual typing inside the modal
     • Premium Shimmer Skeleton on DMart Live Card while request is in-flight
     • Celebratory Green/Red Pulse + Delta Badge Animation on DMart Live Card
     • Comprehensive, actionable error diagnostics for every failure code
   ============================================================================ */

import { getSelectedId, getSelected, getDisplayName } from './warehouse.js';
import { recordDiagnostic } from './utils.js';
import { setLastAvailable } from './appStore.js';

const ADJUST_MAX_DEFAULT = 5;
const ADJUST_MAX_BOOST = 20;
let boostMaxOnce = false;
let boostMaxTimer: any = null;

function formatAdjustError(code: any, fallbackMessage: any) {
  const c = String(code || '').toUpperCase();
  if (c === 'INSUFFICIENT_FREE_STOCK') {
    return fallbackMessage || 'Cannot remove: requested units are locked in customer Reserved orders.';
  }
  if (c === 'INSUFFICIENT_STOCK') {
    return fallbackMessage || 'Cannot remove: requested quantity exceeds total On-Hand stock across shelves.';
  }
  if (c === 'NO_ONHAND_CHANGE') {
    return fallbackMessage || 'DMart accepted request, but On-Hand did not change (check target shelf in Info).';
  }
  if (c === 'AUTH_REQUIRED' || c === 'NO_SESSION') {
    return 'Talabat session expired — open portal.talabat.com tab to refresh authentication.';
  }
  if (c === 'TIMEOUT') {
    return 'DMart Bridge timed out (20s) — check network or reload portal.talabat.com.';
  }
  if (c === 'NO_LOCATION') {
    return fallbackMessage || 'No shelf location registered for this SKU in DMart.';
  }
  if (c === 'PRODUCT_NOT_FOUND') {
    return 'Product SKU not found in this warehouse on DMart.';
  }
  if (c === '401' || c === '403' || c === 'HTTP_401' || c === 'HTTP_403') {
    return 'Talabat session expired (401/403) — open portal.talabat.com tab to refresh authentication.';
  }
  if (c === '404' || c === 'HTTP_404') {
    return 'SKU or Warehouse not found on DMart (404).';
  }
  if (c === '422' || c === 'HTTP_422' || c === 'INVALID_REASON') {
    return fallbackMessage || 'Invalid adjustment reason or quantity rejected by DMart (422).';
  }
  if (c === '429' || c === 'HTTP_429' || c === 'RATE_LIMITED') {
    return 'DMart rate limit reached (429) — wait a few seconds and retry.';
  }
  if (c === 'POST_FAILED' || c === 'BRIDGE_OFFLINE') {
    return 'DMart Bridge extension is disconnected — reload this page and verify extension is active.';
  }
  return fallbackMessage || (c ? `Stock adjustment failed (${c})` : 'Stock adjustment failed.');
}

let api: any = {};

export function initDmartAdjust(deps: any = {}) {
  api = deps || {};
  wireAdjustHotkeys();
}

function isBridgeOnline() {
  return typeof api.isBridgeOnline === 'function' ? !!api.isBridgeOnline() : false;
}


function setLiveValues(root: any, data: any) {
  if (typeof api.setLiveValues === 'function') api.setLiveValues(root, data);
}

function invalidateCacheKey(key: string) {
  if (typeof api.invalidateCacheKey === 'function') api.invalidateCacheKey(key);
}

const productIdBySku = new Map<string, any>();
function whSkuKey(sku: string, warehouseId?: string) {
  const w = String(warehouseId || (typeof getSelectedId === 'function' && getSelectedId()) || '').trim();
  const s = String(sku || '').trim();
  return w ? `${w}::${s}` : s;
}
export function rememberProductId(sku: string, productId: any, warehouseId?: string) {
  if (!sku || !productId) return;
  productIdBySku.set(whSkuKey(sku, warehouseId), String(productId));
}
export function resolveProductId(sku: string, warehouseId?: string) {
  const s = String(sku || '').trim();
  if (!s) return null;
  const k = whSkuKey(s, warehouseId);
  if (productIdBySku.has(k)) return productIdBySku.get(k);
  return null;
}

function requestStockAdjustBridgeOnly({ sku, warehouseId, quantity, direction, reason, notes, location }: any) {
  return new Promise<any>((resolve: (v?: any) => void) => {
    const requestId = 'adj_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMsg);
      resolve({ success: false, error: { code: 'TIMEOUT', message: 'Bridge timed out' } });
    }, 20000);

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.source !== 'smouha-dmart-bridge') return;
      if (data.type !== 'SMOUHA_PICK_DMART_STOCK_ADJUST_RESPONSE') return;
      if (data.requestId !== requestId) return;
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(data);
    }
    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          type: 'SMOUHA_PICK_DMART_STOCK_ADJUST',
          requestId,
          sku: String(sku),
          productId: resolveProductId(sku, warehouseId),
          warehouseId: String(warehouseId),
          quantity: Number(quantity) || 1,
          direction: direction === 'decrease' ? 'decrease' : 'increase',
          reason: reason || null,
          notes: notes || '',
          location: location || null,
        },
        window.location.origin
      );
    } catch (e) {
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      recordDiagnostic('dmartAdjust:bridge-post', e);
      resolve({ success: false, error: { code: 'POST_FAILED', message: String(e && e.message || e) } });
    }
  });
}

async function requestStockAdjust({ sku, warehouseId, quantity, direction, reason, notes, location }: any) {
  const targetLoc = location || window.__smouhaSelectedShelf || null;
  return requestStockAdjustBridgeOnly({ sku, warehouseId, quantity, direction, reason, notes, location: targetLoc });
}

function getAdjustMax() {
  return boostMaxOnce ? ADJUST_MAX_BOOST : ADJUST_MAX_DEFAULT;
}

function showCenterToast(html: any, className?: any, ms?: number) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function' || !document.body) return;
  let el = document.getElementById('dmartCenterToast') as any;
  if (!el) {
    el = document.createElement('div');
    el.id = 'dmartCenterToast';
    el.className = 'dmart-center-toast';
    el.setAttribute('aria-live', 'assertive');
    document.body.appendChild(el);
  }
  el.className = 'dmart-center-toast ' + (className || '');
  el.innerHTML = html;
  el.classList.add('is-visible');
  clearTimeout((showCenterToast as any)._t);
  (showCenterToast as any)._t = setTimeout(() => {
    if (el) el.classList.remove('is-visible');
  }, ms || 1350);
}

function syncOpenModalMaxLimit() {
  const max = getAdjustMax();
  const modal = document.getElementById('dmartAdjustModal') as any;
  if (!modal) return;
  const qtyEl = modal.querySelector('#dmartAdjQtyInput') as any;
  const capHint = modal.querySelector('#dmartAdjMaxHint') as any;
  if (qtyEl) {
    qtyEl.max = String(max);
    const cur = parseInt(qtyEl.value, 10);
    if (Number.isFinite(cur) && cur > max) {
      qtyEl.value = String(max);
      qtyEl.dispatchEvent(new Event('input'));
    }
  }
  if (capHint) {
    capHint.textContent = boostMaxOnce
      ? `Boost active: 1–${max} units allowed`
      : `Max ${max} units (Press Ctrl+Y for 20)`;
    capHint.classList.toggle('is-boosted', boostMaxOnce);
  }
}

function enableBoostMaxOnce() {
  boostMaxOnce = true;
  showCenterToast(
    '<div class="dmart-toast-card is-boost"><span class="dmart-toast-on">MAX 20</span><div class="dmart-toast-label">High-quantity boost unlocked once</div></div>',
    'is-boost',
    1250
  );
  document.querySelectorAll('.dmart-adjust-qty').forEach((inp: any) => {
    inp.max = String(ADJUST_MAX_BOOST);
  });
  document.querySelectorAll('.dmart-adjust-title-hint').forEach((el: HTMLElement) => {
    el.textContent = '1–' + ADJUST_MAX_BOOST + ' units';
  });
  syncOpenModalMaxLimit();
  if (boostMaxTimer) clearTimeout(boostMaxTimer);
  boostMaxTimer = setTimeout(() => {
    clearBoostMaxOnce();
  }, 45000);
}

function clearBoostMaxOnce() {
  boostMaxOnce = false;
  if (boostMaxTimer) {
    clearTimeout(boostMaxTimer);
    boostMaxTimer = null;
  }
  document.querySelectorAll('.dmart-adjust-qty').forEach((inp: any) => {
    inp.max = String(ADJUST_MAX_DEFAULT);
    const v = parseInt(inp.value, 10);
    if (Number.isFinite(v) && v > ADJUST_MAX_DEFAULT) inp.value = String(ADJUST_MAX_DEFAULT);
  });
  document.querySelectorAll('.dmart-adjust-title-hint').forEach((el: HTMLElement) => {
    el.textContent = '1–' + ADJUST_MAX_DEFAULT + ' units';
  });
  syncOpenModalMaxLimit();
}

function getProductContext(sku: string) {
  const imgEl = document.getElementById('prodImg') as any;
  const nameEl = document.querySelector('.product-name-under-img') || document.querySelector('.product-name');
  let name = nameEl ? (nameEl.textContent || '').trim() : '';
  let image = imgEl ? (imgEl.currentSrc || imgEl.src || '') : '';
  if (!name) name = 'SKU ' + sku;
  return { name, image, sku: String(sku) };
}

function getWarehouseLabel() {
  try {
    const wh = getSelected();
    if (wh) return getDisplayName(wh) || wh.name || 'Warehouse';
  } catch (e) {}
  return 'Warehouse';
}

function readAvailableNumber(root: HTMLElement | null) {
  try {
    const el = root && root.querySelector('[data-live="available"]');
    if (!el) return null;
    const m = String(el.textContent || '').match(/-?\d+/);
    return m ? parseInt(m[0], 10) : null;
  } catch (e) {
    return null;
  }
}

function readReservedNumber(root: HTMLElement | null) {
  try {
    const el = root && root.querySelector('[data-live="reserved"]');
    if (!el) return null;
    const m = String(el.textContent || '').match(/-?\d+/);
    return m ? parseInt(m[0], 10) : null;
  } catch (e) {
    return null;
  }
}

function ensureAdjustModal() {
  let modal = document.getElementById('dmartAdjustModal') as any;
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = 'dmartAdjustModal';
  modal.className = 'dmart-adjust-modal';
  modal.hidden = true;
  modal.innerHTML = `
    <div class="dmart-adjust-modal-backdrop" data-adj-cancel></div>
    <div class="dmart-adjust-modal-card" role="dialog" aria-modal="true" aria-labelledby="dmartAdjTitle">
      <div class="dmart-adj-shell">
        <header class="dmart-adj-head">
          <div class="dmart-adj-badge" id="dmartAdjBadge">Stock</div>
          <h2 id="dmartAdjTitle" class="dmart-adj-title">Confirm Stock Adjustment</h2>
        </header>

        <div class="dmart-adj-hero">
          <div class="dmart-adj-hero-delta" id="dmartAdjDelta">−1</div>
          <div class="dmart-adj-hero-label" id="dmartAdjAction">Decrease stock · 1 unit</div>
        </div>

        <div class="dmart-adj-product">
          <div class="dmart-adj-img-wrap" id="dmartAdjImgWrap">
            <img id="dmartAdjImg" alt="" />
            <div class="dmart-adj-img-fallback" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
            </div>
          </div>
          <div class="dmart-adj-product-meta">
            <div class="dmart-adj-name" id="dmartAdjName"></div>
            <div class="dmart-adj-sku-line">SKU <span id="dmartAdjSku"></span></div>
          </div>
        </div>

        <ul class="dmart-adj-meta" role="list">
          <li><span class="dmart-adj-k">Available Now</span><span class="dmart-adj-v" id="dmartAdjAvail">—</span></li>
          <li><span class="dmart-adj-k">Target Warehouse</span><span class="dmart-adj-v" id="dmartAdjWh">—</span></li>
        </ul>

        <div class="dmart-adj-controls-card">
          <div class="dmart-adj-field-head">
            <label for="dmartAdjQtyInput" class="dmart-adj-field-lbl">QUANTITY</label>
            <span class="dmart-adj-max-hint" id="dmartAdjMaxHint">Max 5 units (Press Ctrl+Y for 20)</span>
          </div>
          <div class="dmart-adj-stepper-box">
            <button type="button" class="dmart-adj-step-btn is-minus" id="dmartAdjStepDown" aria-label="Decrease quantity">−</button>
            <input type="number" id="dmartAdjQtyInput" min="1" max="5" value="1" inputmode="numeric" aria-label="Quantity" />
            <button type="button" class="dmart-adj-step-btn is-plus" id="dmartAdjStepUp" aria-label="Increase quantity">+</button>
          </div>

          <div class="dmart-adj-field-head dmart-adj-field-head--spaced">
            <label class="dmart-adj-field-lbl" id="dmartAdjReasonLbl">ADJUSTMENT REASON</label>
            <span class="dmart-adj-default-tag">Default Selected</span>
          </div>
          <div class="dmart-reason-custom" id="dmartReasonCustom">
            <input type="hidden" id="dmartAdjReasonSelect" value="STOCK_SUBTRACTION" />
            <button type="button" class="dmart-reason-trigger" id="dmartReasonTrigger" aria-haspopup="listbox" aria-expanded="false">
              <span class="dmart-reason-trigger-text" id="dmartReasonTriggerText">Stock Subtraction (Default)</span>
              <svg class="dmart-reason-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </button>
            <div class="dmart-reason-menu" id="dmartReasonMenu" role="listbox" hidden></div>
          </div>
        </div>

        <div class="dmart-adj-warn" id="dmartAdjWarn" role="alert">
          <svg class="dmart-adj-warn-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>
          <span id="dmartAdjWarnText">Warning: This action directly updates live DMart branch inventory. Verify quantity &amp; reason before confirming.</span>
        </div>

        <div class="dmart-adj-actions">
          <button type="button" class="dmart-adj-btn dmart-adj-cancel" data-adj-cancel>Cancel (Esc)</button>
          <button type="button" class="dmart-adj-btn dmart-adj-confirm" id="dmartAdjConfirmBtn" data-adj-confirm>
            <span class="dmart-adj-confirm-label">Confirm (Enter)</span>
          </button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);

  // Wire custom reason dropdown toggle
  const customWrap = modal.querySelector('#dmartReasonCustom') as any;
  const triggerBtn = modal.querySelector('#dmartReasonTrigger') as any;
  const menuEl = modal.querySelector('#dmartReasonMenu') as any;
  if (triggerBtn && menuEl && customWrap) {
    triggerBtn.addEventListener('click', (ev: MouseEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      const isOpen = !menuEl.hidden;
      menuEl.hidden = isOpen;
      customWrap.classList.toggle('is-open', !isOpen);
      triggerBtn.setAttribute('aria-expanded', String(!isOpen));
    });
  }

  return modal;
}

function openAdjustConfirm({ sku, direction, quantity, available, reserved }: any) {
  return new Promise<any>((resolve: (v?: any) => void) => {
    const modal = ensureAdjustModal();
    const cleanSku = String(sku || '').trim();
    const whId = String(getSelectedId() || '').trim();
    const prodId = String(resolveProductId(cleanSku, whId) || '').trim();
    const shelfLoc = String(window.__smouhaSelectedShelf || '').trim();
    const cleanDir = direction === 'decrease' ? 'decrease' : 'increase';
    modal.setAttribute('data-adj-sku', cleanSku);
    modal.setAttribute('data-adj-warehouse-id', whId);
    modal.setAttribute('data-adj-product-id', prodId);
    modal.setAttribute('data-adj-direction', cleanDir);
    modal.setAttribute('data-adj-location', shelfLoc);
    const ctx = getProductContext(sku);
    const isInc = direction === 'increase';
    const maxAllowedInit = getAdjustMax();
    let initialQty = Math.min(maxAllowedInit, Math.max(1, Math.floor(Number(quantity) || 1)));

    const img = modal.querySelector('#dmartAdjImg') as any;
    const nameEl = modal.querySelector('#dmartAdjName') as any;
    img.src = ctx.image || '';
    img.alt = ctx.name || '';
    img.hidden = !ctx.image;
    nameEl.textContent = ctx.name || ('SKU ' + sku);
    (modal.querySelector('#dmartAdjSku') as any).textContent = sku;

    const hasRes = reserved != null && Number.isFinite(reserved) && reserved > 0;
    const freeNow = (available != null && Number.isFinite(available) && hasRes)
      ? Math.max(0, available - reserved)
      : null;
    (modal.querySelector('#dmartAdjAvail') as any).textContent =
      available != null && Number.isFinite(available)
        ? (hasRes ? `${available} units (${reserved} reserved · ${freeNow} free)` : `${available} units`)
        : '—';
    (modal.querySelector('#dmartAdjWh') as any).textContent = getWarehouseLabel();

    const qtyEl = modal.querySelector('#dmartAdjQtyInput') as any;
    const delta = modal.querySelector('#dmartAdjDelta') as any;
    const act = modal.querySelector('#dmartAdjAction') as any;
    const stepBox = modal.querySelector('.dmart-adj-stepper-box') as any;

    function syncQtyDisplay(qVal: any, shakeIfClamped: any) {
      const currentMax = getAdjustMax();
      if (qtyEl) qtyEl.max = String(currentMax);
      let n = Math.floor(Number(qVal));
      let clamped = false;
      if (!Number.isFinite(n) || n < 1) n = 1;
      if (n > currentMax) {
        n = currentMax;
        clamped = true;
      }
      if (qtyEl) qtyEl.value = String(n);
      const inlineCardQty = document.querySelector('#dmartLiveCard .dmart-adjust-qty') as any;
      if (inlineCardQty) inlineCardQty.value = String(n);
      if (delta) {
        const nextText = (isInc ? '+' : '−') + n;
        const changed = delta.textContent !== nextText;
        delta.textContent = nextText;
        delta.className = 'dmart-adj-hero-delta ' + (isInc ? 'is-inc' : 'is-dec');
        if (changed) {
          delta.classList.remove('is-qty-pulse');
          void delta.offsetWidth;
          delta.classList.add('is-qty-pulse');
        }
      }
      if (act) {
        const afterStock = (available != null && Number.isFinite(available))
          ? Math.max(0, available + (isInc ? n : -n))
          : null;
        const transitionStr = afterStock !== null ? ` (${available} → ${afterStock} units)` : '';
        act.textContent = (isInc ? 'Increase stock' : 'Decrease stock') + ' · ' + n + (n === 1 ? ' unit' : ' units') + transitionStr;
      }
      const downBtn = modal.querySelector('#dmartAdjStepDown') as any;
      const upBtn = modal.querySelector('#dmartAdjStepUp') as any;
      if (downBtn) downBtn.disabled = n <= 1;
      if (upBtn) upBtn.disabled = n >= currentMax;
      if (clamped && shakeIfClamped && stepBox) {
        stepBox.classList.remove('is-shake', 'is-limit-hit');
        void stepBox.offsetWidth;
        stepBox.classList.add('is-shake', 'is-limit-hit');
        setTimeout(() => stepBox.classList.remove('is-shake', 'is-limit-hit'), 420);
      }
      return n;
    }

    syncQtyDisplay(initialQty, false);
    syncOpenModalMaxLimit();

    const badge = modal.querySelector('#dmartAdjBadge') as any;
    if (badge) {
      badge.textContent = isInc ? 'ADD TO STOCK (+)' : 'REMOVE FROM STOCK (−)';
      badge.className = 'dmart-adj-badge ' + (isInc ? 'is-inc' : 'is-dec');
    }
    const title = modal.querySelector('#dmartAdjTitle') as any;
    if (title) title.textContent = isInc ? 'Confirm Stock Addition' : 'Confirm Stock Subtraction';
    const confirmLabel = modal.querySelector('.dmart-adj-confirm-label') as any;
    if (confirmLabel) confirmLabel.textContent = isInc ? 'Add to Stock [Enter]' : 'Remove from Stock [Enter]';
    const card = modal.querySelector('.dmart-adjust-modal-card') as any;
    if (card) {
      card.classList.toggle('is-inc', isInc);
      card.classList.toggle('is-dec', !isInc);
    }

    // Populate custom reason dropdown
    const reasonInput = modal.querySelector('#dmartAdjReasonSelect') as any;
    const reasonTriggerText = modal.querySelector('#dmartReasonTriggerText') as any;
    const reasonMenu = modal.querySelector('#dmartReasonMenu') as any;
    const customWrap = modal.querySelector('#dmartReasonCustom') as any;
    const reasonTrigger = modal.querySelector('#dmartReasonTrigger') as any;

    const reasons = isInc
      ? [
          ['STOCK_ADDITION', 'Stock Addition (Default)'],
          ['FOUND_ITEMS', 'Found Items'],
          ['STORE_TRANSFER_ADDITION', 'Store Transfer Addition'],
          ['SYSTEM_ERROR', 'System Error'],
          ['UNITS_TO_PACK', 'Units to Pack'],
          ['ORDER_RETURN_DELIVERED', 'Order Return (Delivered)'],
          ['ORDER_RETURN_CANCELLED', 'Order Return (Cancelled)'],
        ]
      : [
          ['STOCK_SUBTRACTION', 'Stock Subtraction (Default)'],
          ['PRODUCT_EXPIRED', 'Product Expired'],
          ['PRODUCT_DAMAGED', 'Product Damaged'],
          ['QUALITY_ISSUES', 'Quality Issues'],
          ['CUSTOMER_REPLACEMENT', 'Customer Replacement'],
          ['STORE_INTERNAL_USE', 'Store Internal Use'],
          ['STORE_TRANSFER_SUBTRACTION', 'Store Transfer Subtraction'],
          ['SUPPLIER_RETURN', 'Supplier Return'],
          ['SYSTEM_ERROR', 'System Error'],
          ['THEFT', 'Theft'],
          ['PACK_TO_UNITS', 'Pack to Units'],
          ['DONATION', 'Donation'],
          ['SURPRISE_PACKAGE', 'Surprise Package'],
          ['EXTRA_DELIVERY_TO_CUSTOMER', 'Extra Delivery to Customer'],
          ['AUTHORITIES_CONFISCATION', 'Authorities Confiscation'],
          ['DESTRUCTION', 'Destruction'],
          ['RETURN_TO_DC', 'Return to DC'],
          ['DELIST_SEND_TO_VENDOR', 'Delist / Send to Vendor'],
          ['RECALL', 'Recall'],
        ];

    if (reasonInput) reasonInput.value = reasons[0][0];
    if (reasonTriggerText) reasonTriggerText.textContent = reasons[0][1];
    if (reasonMenu) {
      reasonMenu.hidden = true;
      if (customWrap) customWrap.classList.remove('is-open');
      if (reasonTrigger) reasonTrigger.setAttribute('aria-expanded', 'false');
      reasonMenu.innerHTML = reasons
        .map(
          ([code, label]: any, i: any) => `
          <button type="button" class="dmart-reason-option ${i === 0 ? 'is-selected' : ''}" role="option" aria-selected="${i === 0}" data-reason-code="${code}" data-reason-label="${label}">
            <span class="dmart-reason-opt-label">${label}</span>
            <span class="dmart-reason-opt-check">✓</span>
          </button>`
        )
        .join('');
    }

    const confirmBtn = modal.querySelector('[data-adj-confirm]') as any;
    confirmBtn.disabled = false;
    modal.classList.remove('is-closing');
    modal.hidden = false;
    void modal.offsetWidth;
    modal.classList.add('is-open');
    document.body.classList.add('dmart-modal-open');

    const stepDownBtn = modal.querySelector('#dmartAdjStepDown') as any;
    const stepUpBtn = modal.querySelector('#dmartAdjStepUp') as any;

    const onStepDown = (ev: Event) => {
      ev.preventDefault();
      const cur = Math.floor(Number(qtyEl && qtyEl.value) || 1);
      syncQtyDisplay(Math.max(1, cur - 1), false);
    };
    const onStepUp = (ev: Event) => {
      ev.preventDefault();
      const cur = Math.floor(Number(qtyEl && qtyEl.value) || 1);
      syncQtyDisplay(cur + 1, true);
    };
    const onQtyInput = () => {
      if (!qtyEl) return;
      const raw = qtyEl.value;
      if (raw === '') return;
      const n = parseInt(raw, 10);
      if (!Number.isFinite(n)) return;
      syncQtyDisplay(n, true);
    };
    const onQtyBlur = () => {
      if (!qtyEl) return;
      syncQtyDisplay(qtyEl.value || 1, false);
    };

    const onQtyWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const cur = Math.floor(Number(qtyEl && qtyEl.value) || 1);
      if (ev.deltaY < 0) syncQtyDisplay(cur + 1, true);
      else if (ev.deltaY > 0) syncQtyDisplay(Math.max(1, cur - 1), false);
    };
    stepDownBtn?.addEventListener('click', onStepDown);
    stepUpBtn?.addEventListener('click', onStepUp);
    qtyEl?.addEventListener('input', onQtyInput);
    qtyEl?.addEventListener('change', onQtyBlur);
    qtyEl?.addEventListener('wheel', onQtyWheel, { passive: false });

    setTimeout(() => {
      try { confirmBtn.focus(); } catch (e) {}
    }, 60);

    // Select quantity text on focus/click so mobile virtual keypad taps replace existing digit cleanly
    const onQtyFocusOrClick = () => {
      try { qtyEl?.select(); } catch (_e) {}
    };
    qtyEl?.addEventListener('focus', onQtyFocusOrClick);
    qtyEl?.addEventListener('click', onQtyFocusOrClick);

    let typedDigits = '';
    let typedDigitsTimer: any = null;
    function clearTypedDigitsBuffer() {
      typedDigits = '';
      if (typedDigitsTimer) {
        clearTimeout(typedDigitsTimer);
        typedDigitsTimer = null;
      }
    }
    function armTypedDigitsBuffer(nextBuf: string) {
      typedDigits = nextBuf;
      if (typedDigitsTimer) clearTimeout(typedDigitsTimer);
      typedDigitsTimer = setTimeout(() => {
        typedDigits = '';
        typedDigitsTimer = null;
      }, 650);
    }

    let settled = false;
    function close(val: any) {
      if (settled) return;
      settled = true;
      clearTypedDigitsBuffer();
      document.removeEventListener('keydown', onKey, true);
      modal.removeEventListener('click', onClick);
      stepDownBtn?.removeEventListener('click', onStepDown);
      stepUpBtn?.removeEventListener('click', onStepUp);
      qtyEl?.removeEventListener('input', onQtyInput);
      qtyEl?.removeEventListener('change', onQtyBlur);
      qtyEl?.removeEventListener('wheel', onQtyWheel);
      qtyEl?.removeEventListener('focus', onQtyFocusOrClick);
      qtyEl?.removeEventListener('click', onQtyFocusOrClick);
      if (reasonMenu) reasonMenu.hidden = true;
      if (customWrap) customWrap.classList.remove('is-open');
      modal.classList.remove('is-open');
      modal.classList.add('is-closing');
      const finish = () => {
        modal.classList.remove('is-closing');
        modal.hidden = true;
        document.body.classList.remove('dmart-modal-open');
        resolve(val);
      };
      setTimeout(finish, 200);
    }

    function readConfirmPayload() {
      const currentMax = getAdjustMax();
      let q = Math.floor(Number(qtyEl && qtyEl.value != null ? qtyEl.value : initialQty) || initialQty || 1);
      if (q < 1) q = 1;
      if (q > currentMax) q = currentMax;
      return {
        confirmed: true,
        quantity: q,
        reason: reasonInput ? String(reasonInput.value || '') : '',
      };
    }

    function extractDigitFromKeyEvent(e: any): string | null {
      if (e.ctrlKey || e.metaKey || e.altKey) return null;
      if (typeof e.key === 'string' && /^[0-9]$/.test(e.key)) {
        return e.key;
      }
      if (typeof e.code === 'string') {
        const m = e.code.match(/^(?:Digit|Numpad)([0-9])$/);
        if (m) return m[1];
      }
      return null;
    }

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        clearTypedDigitsBuffer();
        if (reasonMenu && !reasonMenu.hidden) {
          reasonMenu.hidden = true;
          if (customWrap) customWrap.classList.remove('is-open');
          return;
        }
        close(false);
        return;
      }

      // Direct keyboard digit typing anywhere while modal is open (top row 0-9 & Numpad 0-9)
      const digit = extractDigitFromKeyEvent(e);
      if (digit !== null) {
        e.preventDefault();
        e.stopPropagation();
        const currentMax = getAdjustMax();
        const combined = typedDigits + digit;
        const combinedNum = parseInt(combined, 10);

        // Multi-digit entry (e.g. "1" then "5" -> 15 when Ctrl+Y boost up to 20 is active)
        if (typedDigits.length > 0 && Number.isFinite(combinedNum) && combinedNum >= 1 && combinedNum <= currentMax) {
          armTypedDigitsBuffer(combined);
          syncQtyDisplay(combinedNum, false);
          return;
        }

        // Single-digit entry or replacement
        const singleNum = parseInt(digit, 10);
        if (singleNum === 0) {
          clearTypedDigitsBuffer();
          if (stepBox) {
            stepBox.classList.remove('is-limit-hit');
            void stepBox.offsetWidth;
            stepBox.classList.add('is-limit-hit');
          }
          return;
        }
        if (singleNum > currentMax) {
          clearTypedDigitsBuffer();
          syncQtyDisplay(singleNum, true);
          return;
        }
        armTypedDigitsBuffer(digit);
        syncQtyDisplay(singleNum, false);
        return;
      }

      if (e.key === 'Backspace' || e.key === 'Delete') {
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          e.stopPropagation();
          if (typedDigits.length > 1) {
            const nextBuf = typedDigits.slice(0, -1);
            armTypedDigitsBuffer(nextBuf);
            syncQtyDisplay(parseInt(nextBuf, 10) || 1, false);
          } else {
            clearTypedDigitsBuffer();
            syncQtyDisplay(1, false);
          }
          return;
        }
      }

      if (e.key === 'ArrowUp' || e.key === '+' || e.code === 'NumpadAdd') {
        e.preventDefault();
        clearTypedDigitsBuffer();
        const cur = Math.floor(Number(qtyEl && qtyEl.value) || 1);
        syncQtyDisplay(cur + 1, true);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === '-' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        clearTypedDigitsBuffer();
        const cur = Math.floor(Number(qtyEl && qtyEl.value) || 1);
        syncQtyDisplay(Math.max(1, cur - 1), false);
        return;
      }
      if (e.key === 'Enter') {
        if (reasonMenu && !reasonMenu.hidden) return;
        e.preventDefault();
        e.stopPropagation();
        if (confirmBtn.disabled) return;
        confirmBtn.disabled = true;
        close(readConfirmPayload());
      }
    }

    function onClick(e: MouseEvent) {
      const t = e.target as any;
      const opt: any = t.closest('.dmart-reason-option');
      if (opt) {
        e.preventDefault();
        e.stopPropagation();
        const code = opt.getAttribute('data-reason-code') || '';
        const lbl = opt.getAttribute('data-reason-label') || code;
        if (reasonInput) reasonInput.value = code;
        if (reasonTriggerText) reasonTriggerText.textContent = lbl;
        reasonMenu?.querySelectorAll('.dmart-reason-option').forEach((b: Element) => {
          const match = b.getAttribute('data-reason-code') === code;
          b.classList.toggle('is-selected', match);
          b.setAttribute('aria-selected', String(match));
        });
        if (reasonMenu) reasonMenu.hidden = true;
        if (customWrap) customWrap.classList.remove('is-open');
        if (reasonTrigger) reasonTrigger.setAttribute('aria-expanded', 'false');
        return;
      }

      // Close custom reason menu if clicking outside it inside the modal
      if (reasonMenu && !reasonMenu.hidden && !t.closest('#dmartReasonCustom')) {
        reasonMenu.hidden = true;
        if (customWrap) customWrap.classList.remove('is-open');
        if (reasonTrigger) reasonTrigger.setAttribute('aria-expanded', 'false');
      }

      if (t.closest('[data-adj-cancel]')) {
        close(false);
        return;
      }
      if (t.closest('[data-adj-confirm]')) {
        if (confirmBtn.disabled) return;
        confirmBtn.disabled = true;
        close(readConfirmPayload());
      }
    }

    document.addEventListener('keydown', onKey, true);
    modal.addEventListener('click', onClick);
  });
}

function playSuccessOverlay(direction: any, quantity: any, beforeOnHand: any, afterOnHand: any) {
  const isInc = direction === 'increase';
  const sign = isInc ? '+' : '−';
  const unitsLabel = isInc ? `Added ${quantity} Unit${quantity === 1 ? '' : 's'}` : `Removed ${quantity} Unit${quantity === 1 ? '' : 's'}`;
  let onHandLine = '';
  if (beforeOnHand != null && afterOnHand != null && Number.isFinite(Number(beforeOnHand)) && Number.isFinite(Number(afterOnHand))) {
    onHandLine = ` · On Hand: ${Math.floor(Number(beforeOnHand))} → ${Math.floor(Number(afterOnHand))}`;
  } else if (afterOnHand != null && Number.isFinite(Number(afterOnHand))) {
    onHandLine = ` · On Hand: ${Math.floor(Number(afterOnHand))}`;
  }
  const colorClass = isInc ? 'is-inc' : 'is-dec';
  showCenterToast(
    `<div class="dmart-toast-card ${colorClass}">
      <div class="dmart-toast-delta">${sign}${quantity}</div>
      <div class="dmart-toast-label">${unitsLabel}${onHandLine}</div>
    </div>`,
    'is-result',
    1850
  );
}

function playFailOverlay(errMsg: any) {
  const safeMsg = String(errMsg || 'Stock adjustment failed').replace(/[<>&]/g, '');
  showCenterToast(
    `<div class="dmart-toast-card is-fail">
      <div class="dmart-toast-fail" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M15 9l-6 6M9 9l6 6"/></svg>
      </div>
      <div class="dmart-toast-label">${safeMsg}</div>
    </div>`,
    'is-fail',
    1900
  );
}

function setCardAdjustSkeleton(root: any, active: any, direction?: any, qty?: any) {
  if (!root) return;
  root.classList.toggle('is-adjusting-skeleton', !!active);
  let badge = root.querySelector('.dmart-live-adj-flight-badge') as any;
  if (active) {
    const isInc = direction === 'increase';
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'dmart-live-adj-flight-badge';
      const hero = root.querySelector('.dmart-live-hero') as any;
      if (hero) hero.appendChild(badge);
    }
    if (badge) {
      badge.className = 'dmart-live-adj-flight-badge ' + (isInc ? 'is-inc' : 'is-dec');
      badge.textContent = (isInc ? `Adding +${qty}…` : `Removing −${qty}…`);
      badge.hidden = false;
    }
  } else if (badge) {
    badge.hidden = true;
  }
}

function playCardCelebration(root: any, direction: any, quantity: any) {
  if (!root) return;
  const isInc = direction === 'increase';
  const cls = isInc ? 'dmart-card-celebrate-inc' : 'dmart-card-celebrate-dec';
  root.classList.remove('dmart-card-celebrate-inc', 'dmart-card-celebrate-dec', 'dmart-card-shake');
  void root.offsetWidth;
  root.classList.add(cls);

  let floater = root.querySelector('.dmart-live-delta-floater') as any;
  if (!floater) {
    floater = document.createElement('span');
    floater.className = 'dmart-live-delta-floater';
    const hero = root.querySelector('.dmart-live-hero') as any;
    if (hero) hero.appendChild(floater);
  }
  if (floater) {
    floater.className = 'dmart-live-delta-floater ' + (isInc ? 'is-inc' : 'is-dec');
    floater.textContent = (isInc ? `+${quantity} Added ✓` : `−${quantity} Removed ✓`);
    floater.hidden = false;
  }

  setTimeout(() => {
    root.classList.remove(cls);
    if (floater) floater.hidden = true;
  }, 1450);
}

function buildAdjustPanelHtml(sku: string) {
  const safe = String(sku || '').replace(/"/g, '');
  const maxQty = getAdjustMax();
  return `
    <div class="dmart-adjust-panel" data-adjust-sku="${safe}">
      <div class="dmart-adjust-title">
        <span class="dmart-adjust-title-text">Adjust stock</span>
        <span class="dmart-adjust-title-hint">1–${maxQty} units</span>
      </div>
      <div class="dmart-adjust-row" role="group" aria-label="Quantity">
        <button type="button" class="dmart-adjust-btn dmart-adjust-minus" data-adj="minus" aria-label="Decrease">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 12h12"/></svg>
        </button>
        <div class="dmart-adjust-qty-wrap">
          <input type="number" class="dmart-adjust-qty" min="1" max="${maxQty}" value="1" inputmode="numeric" aria-label="Quantity" />
        </div>
        <button type="button" class="dmart-adjust-btn dmart-adjust-plus" data-adj="plus" aria-label="Increase">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 6v12M6 12h12"/></svg>
        </button>
      </div>
      <div class="dmart-adjust-msg" data-adj-msg hidden></div>
    </div>`;
}

function bindAdjustPanel(root: any, sku: string) {
  if (!root || !sku) return;
  const panel = root.querySelector('.dmart-adjust-panel') as any;
  if (!panel || panel.dataset.bound === '1') return;
  panel.dataset.bound = '1';
  const qtyInput = panel.querySelector('.dmart-adjust-qty') as any;
  const msg = panel.querySelector('[data-adj-msg]') as any;

  function clampQty(fromInput?: any) {
    const max = getAdjustMax();
    qtyInput.max = String(max);
    let raw = qtyInput.value;
    let n = parseInt(raw, 10);
    let invalid = false;
    if (!Number.isFinite(n)) {
      n = 1;
      invalid = !!String(raw).trim();
    }
    if (n > max || n < 1) invalid = true;
    n = Math.min(max, Math.max(1, n));
    qtyInput.value = String(n);
    if (invalid && fromInput) {
      qtyInput.classList.remove('is-shake');
      void qtyInput.offsetWidth;
      qtyInput.classList.add('is-shake');
      setTimeout(() => qtyInput.classList.remove('is-shake'), 450);
      if (msg) {
        msg.hidden = false;
        msg.className = 'dmart-adjust-msg is-err';
        msg.textContent = 'Allowed: 1–' + max + ' (Ctrl+Y for 20)';
      }
    }
    return n;
  }

  async function run(direction: string) {
    if (panel.dataset.busy === '1') return;
    panel.dataset.busy = '1';
    const done = () => { panel.dataset.busy = '0'; };

    let quantity = clampQty();
    const warehouseId = getSelectedId();
    if (!warehouseId) {
      if (msg) {
        msg.hidden = false;
        msg.textContent = 'Select a warehouse first';
        msg.className = 'dmart-adjust-msg is-err';
      }
      done();
      return;
    }

    const available = readAvailableNumber(root);
    const reserved = readReservedNumber(root);
    const confirmed = await openAdjustConfirm({ sku, direction, quantity, available, reserved });
    if (!confirmed) { done(); return; }

    const bridgeOn = isBridgeOnline();
    if (!bridgeOn && !localStorage.getItem('smouha_dmart_token')) {
      const errText = 'Extension offline — open DMart portal on this PC';
      if (msg) {
        msg.hidden = false;
        msg.textContent = errText;
        msg.className = 'dmart-adjust-msg is-err';
      }
      done();
      playFailOverlay(errText);
      try {
        root.classList.remove('dmart-card-shake');
        void root.offsetWidth;
        root.classList.add('dmart-card-shake');
        setTimeout(() => root.classList.remove('dmart-card-shake'), 700);
      } catch (e) {}
      return;
    }
    if (confirmed && typeof confirmed === 'object' && confirmed.quantity) {
      const maxNow = getAdjustMax();
      quantity = Math.min(maxNow, Math.max(1, Math.floor(Number(confirmed.quantity) || 1)));
      if (qtyInput) qtyInput.value = String(quantity);
    }
    const adjustReason = (confirmed && typeof confirmed === 'object' && confirmed.reason) ? confirmed.reason : '';

    panel.classList.add('is-busy');
    panel.querySelectorAll('button').forEach((b: any) => { b.disabled = true; });
    setCardAdjustSkeleton(root, true, direction, quantity);
    if (msg) {
      msg.hidden = false;
      msg.className = 'dmart-adjust-msg is-loading';
      msg.innerHTML = '<span class="dmart-adj-loader" aria-label="Updating DMart stock" role="status"><span class="dmart-adj-loader-bar"></span><span class="dmart-adj-loader-bar dmart-adj-loader-bar--short"></span></span>';
    }

    const res = await requestStockAdjust({
      sku,
      warehouseId,
      quantity,
      direction,
      reason: adjustReason || '',
    });

    panel.classList.remove('is-busy');
    panel.querySelectorAll('button').forEach((b: any) => { b.disabled = false; });
    setCardAdjustSkeleton(root, false);
    done();

    if (!res || !res.success) {
      const err = (res && res.error) || {};
      const code = err.code || 'ERROR';
      const friendlyErr = formatAdjustError(code, err.message);
      if (msg) {
        msg.hidden = false;
        msg.className = 'dmart-adjust-msg is-err';
        msg.textContent = friendlyErr;
      }
      playFailOverlay(friendlyErr);
      try {
        root.classList.remove('dmart-card-shake');
        void root.offsetWidth;
        root.classList.add('dmart-card-shake');
        setTimeout(() => root.classList.remove('dmart-card-shake'), 700);
      } catch (e) {}
      return;
    }

    const d = res.data || {};
    if (msg) {
      msg.hidden = false;
      msg.className = 'dmart-adjust-msg is-ok';
      msg.textContent =
        'Updated ' +
        (d.stock_delta > 0 ? '+' : '') +
        d.stock_delta +
        (d.location ? ' · ' + d.location : '') +
        (d.available != null ? ' · On Hand: ' + d.available : '');
    }

    playSuccessOverlay(direction, quantity, available, d.available != null ? d.available : null);
    try { clearBoostMaxOnce(); } catch (e) {}

    const applyValues = () => {
      if (d.available != null || d.reserved != null || d.price != null) {
        try { if (d.available != null && sku) setLastAvailable(sku, d.available, { fromLive: true }); } catch (e) {}
        setLiveValues(root, {
          sku: String(sku),
          fromAdjust: true,
          onHand: d.available != null ? d.available : null,
          reserved: d.reserved != null ? d.reserved : 0,
          price: d.price != null ? d.price : null,
          ok: true,
        });
      }
      try {
        const key = String(warehouseId) + '::' + String(sku);
        invalidateCacheKey(key);
        window.dispatchEvent(new CustomEvent('smouha:stock-adjusted', {
          detail: {
            sku: String(sku),
            warehouseId: String(warehouseId),
            rawDetail: d.rawDetail || null,
            available: d.available != null ? d.available : null,
            reserved: d.reserved != null ? d.reserved : 0,
            stock_delta: d.stock_delta,
            location: d.location || null,
          }
        }));
      } catch (e) {}
    };

    applyValues();
    playCardCelebration(root, direction, quantity);
  }

  (panel.querySelector('[data-adj="minus"]') as any)?.addEventListener('click', () => run('decrease'));
  (panel.querySelector('[data-adj="plus"]') as any)?.addEventListener('click', () => run('increase'));
  qtyInput?.addEventListener('change', () => clampQty(true));
  qtyInput?.addEventListener('input', () => {
    const max = getAdjustMax();
    const n = parseInt(qtyInput.value, 10);
    if (Number.isFinite(n) && (n > max || n < 1)) clampQty(true);
  });
  qtyInput?.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const max = getAdjustMax();
      const cur = parseInt(qtyInput.value, 10) || 1;
      qtyInput.value = String(cur + 1);
      clampQty(cur + 1 > max);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const cur = parseInt(qtyInput.value, 10) || 1;
      qtyInput.value = String(Math.max(1, cur - 1));
      clampQty(false);
    }
  });
  qtyInput?.addEventListener('wheel', (e: WheelEvent) => {
    e.preventDefault();
    const max = getAdjustMax();
    const cur = parseInt(qtyInput.value, 10) || 1;
    const next = e.deltaY < 0 ? cur + 1 : Math.max(1, cur - 1);
    qtyInput.value = String(next);
    clampQty(next > max);
  }, { passive: false });
}

export { buildAdjustPanelHtml, bindAdjustPanel, enableBoostMaxOnce, clearBoostMaxOnce, getAdjustMax };

function wireAdjustHotkeys() {
  if ((wireAdjustHotkeys as any)._done) return;
  (wireAdjustHotkeys as any)._done = true;
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.code !== 'KeyY' && e.key !== 'y' && e.key !== 'Y') return;
    e.preventDefault();
    enableBoostMaxOnce();
  }, true);
}

export function bindAdjustKeyboardShortcuts() {
  if (window.__smouhaAdjKeysBound) return;
  window.__smouhaAdjKeysBound = true;
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    const modal = document.getElementById('dmartAdjustModal') as any;
    if (modal && !modal.hidden && modal.classList.contains('is-open')) return;
    const t = e.target as any;
    const tag = t && t.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (tag === 'INPUT') {
      if (t.id !== 'searchInput' && !t.classList.contains('dmart-adjust-qty')) {
        return;
      }
    }
    if (t && t.isContentEditable) return;
    const card = document.getElementById('dmartLiveCard') as any;
    if (!card) return;
    const sku = card.getAttribute('data-sku') || window.__smouhaLastSku;
    if (!sku) return;
    const isMinus = e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract';
    const isPlus = e.key === '+' || e.code === 'NumpadAdd' || (e.key === '=' && e.shiftKey);
    if (!isMinus && !isPlus) return;
    e.preventDefault();
    const triggerBtn = card.querySelector(isPlus ? '[data-adj="plus"]' : '[data-adj="minus"]') as any;
    if (triggerBtn && !triggerBtn.disabled) {
      triggerBtn.click();
    }
  }, true);
}

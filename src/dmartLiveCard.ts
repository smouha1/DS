import { buildAdjustPanelHtml } from './dmartAdjust.js';
import { setLastAvailable } from './appStore.js';

/* ============================================================================
   dmartLiveCard.ts — Pure DOM & HTML Renderer for #dmartLiveCard
   ============================================================================ */

function formatUnits(n: number | string | null | undefined) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  return `${n} Units`;
}

function formatPrice(n: number | string | null | undefined) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const truncated = Math.trunc(Number(n) * 100) / 100;
  return truncated.toFixed(2) + ' EGP';
}

export function setLiveLoading(root: HTMLElement, bridgeOnline: boolean = false) {
  if (!root) return;
  const avail = root.querySelector('[data-live="available"]') as HTMLElement | null;
  const res = root.querySelector('[data-live="reserved"]') as HTMLElement | null;
  const price = root.querySelector('[data-live="price"]') as HTMLElement | null;
  const freePill = root.querySelector('[data-live="free-pill"]') as HTMLElement | null;
  if (avail) avail.textContent = '…';
  if (res) res.textContent = '…';
  if (price) price.textContent = '…';
  if (freePill) {
    freePill.hidden = true;
    freePill.textContent = '';
    freePill.className = 'dmart-live-free-pill';
  }
  root.classList.add('is-loading');
  root.classList.remove('is-error', 'is-ready', 'has-reserved', 'is-all-reserved', 'is-zero-stock');
  const resRow = root.querySelector('.dmart-live-reserved-row') as HTMLElement | null;
  if (resRow) resRow.classList.remove('is-active-reserved', 'is-all-locked');
  const status = root.querySelector('[data-live="status"]') as HTMLElement | null;
  if (status) {
    status.textContent = bridgeOnline
      ? 'Syncing live branch inventory…'
      : 'Connecting for live stock…';
    status.hidden = false;
  }
}

export function setLiveValues(root: HTMLElement | null, data: Record<string, unknown> | null | undefined) {
  if (!root) return;
  // SKU race guard: never paint a response for a SKU that no longer matches the active card DOM
  if (data && data.sku && root.dataset && root.dataset.sku && String(data.sku) !== String(root.dataset.sku)) {
    return;
  }
  const avail = root.querySelector('[data-live="available"]') as HTMLElement | null;
  const res = root.querySelector('[data-live="reserved"]') as HTMLElement | null;
  const price = root.querySelector('[data-live="price"]') as HTMLElement | null;
  const freePill = root.querySelector('[data-live="free-pill"]') as HTMLElement | null;
  const resRow = root.querySelector('.dmart-live-reserved-row') as HTMLElement | null;

  // Strict completeness check: both onHand and reserved must be confirmed (or explicit post-adjust update)
  const hasStockPair = data && data.ok && data.onHand != null && data.reserved != null;
  const hasPostAdjust = data && data.ok && data.fromAdjust === true && (data.onHand != null || data.price != null);
  const complete = !!(hasStockPair || hasPostAdjust);

  if (complete) {
    const onHandNum = data.onHand != null && Number.isFinite(Number(data.onHand)) ? Number(data.onHand) : null;
    const reservedNum = data.reserved != null && Number.isFinite(Number(data.reserved)) && Number(data.reserved) >= 0
      ? Number(data.reserved)
      : null;

    if (avail) avail.textContent = onHandNum != null ? formatUnits(onHandNum) : '—';
    // Only display a confirmed Reserved number; if unknown, show '—' rather than inventing a number
    if (res) res.textContent = reservedNum != null ? formatUnits(reservedNum) : '—';
    if (price) price.textContent = data.price != null ? formatPrice(Number(data.price)) : '—';

    const hasPosReserved = reservedNum != null && reservedNum > 0;
    const freeUnits = (onHandNum != null && reservedNum != null)
      ? Math.max(0, Number((onHandNum - reservedNum).toFixed(3)))
      : null;
    const allReserved = hasPosReserved && onHandNum != null && freeUnits !== null && freeUnits <= 0;

    root.classList.toggle('has-reserved', hasPosReserved);
    root.classList.toggle('is-all-reserved', allReserved);
    root.classList.toggle('is-zero-stock', onHandNum !== null && onHandNum <= 0);

    if (resRow) {
      resRow.classList.toggle('is-active-reserved', hasPosReserved);
      resRow.classList.toggle('is-all-locked', allReserved);
    }

    if (freePill) {
      if (hasPosReserved && freeUnits !== null) {
        freePill.hidden = false;
        if (allReserved) {
          freePill.textContent = '0 Free · All Reserved';
          freePill.className = 'dmart-live-free-pill is-locked';
        } else {
          freePill.textContent = `Free: ${freeUnits} Unit${freeUnits === 1 ? '' : 's'}`;
          freePill.className = 'dmart-live-free-pill is-partial';
        }
      } else {
        freePill.hidden = true;
        freePill.textContent = '';
        freePill.className = 'dmart-live-free-pill';
      }
    }

    try {
      const sku =
        (root && root.getAttribute && root.getAttribute('data-sku')) ||
        (data && data.sku) ||
        '';
      if (sku && onHandNum != null) setLastAvailable(sku, onHandNum, { fromLive: true });
    } catch (e) { /* ignore */ }
  } else if (data && data.ok === false && !root.classList.contains('is-loading')) {
    // Terminal failure: clear numbers so a stale Reserved cannot stick
    if (avail) avail.textContent = data.onHand != null ? formatUnits(data.onHand) : '—';
    if (res) res.textContent = '—';
    if (price) price.textContent = data.price != null ? formatPrice(data.price) : '—';
    if (freePill) {
      freePill.hidden = true;
      freePill.textContent = '';
    }
    root.classList.remove('has-reserved', 'is-all-reserved', 'is-zero-stock');
    if (resRow) resRow.classList.remove('is-active-reserved', 'is-all-locked');
  }

  root.classList.remove('is-loading');
  root.classList.toggle('is-error', !data.ok);
  root.classList.toggle('is-ready', !!complete);

  const status = root.querySelector('[data-live="status"]') as HTMLElement | null;
  if (status) {
    if (data.ok) {
      status.textContent = '';
      status.hidden = true;
    } else {
      const map = {
        'no-token': 'Add Dmart token in Settings → Developer (or install DMart Bridge extension)',
        'no-bridge': 'DMart Bridge Extension not detected. Install it and keep portal.talabat.com signed in.',
        'auth-required': 'Talabat session required — open portal.talabat.com and sign in.',
        'unauthorized': 'Token/session expired — sign in again on portal.talabat.com',
        'cors': 'Browser blocked the API (CORS). Install DMart Bridge extension.',
        'fetch-failed': 'Could not reach Dmart API',
        'no-fields': 'API returned no stock/price fields',
        'not-found': 'Product not found in DMart for this warehouse',
        'partial-data': 'Waiting for complete DMart detail…',
        'missing-ids': 'Select a warehouse first',
        'bridge-timeout': 'DMart Bridge timed out — check portal login',
      };
      status.textContent = map[data.reason] || 'Live data unavailable';
      status.hidden = false;
    }
  }
}

export function setLiveFailed(root: HTMLElement) {
  setLiveValues(root, { onHand: null, reserved: null, price: null, ok: false });
}


export function liveCardHtml(sku: string) {
  const safe = String(sku).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `
    <div class="dmart-live-card dmart-live-v2 dmart-live-v3" id="dmartLiveCard" data-sku="${safe}" aria-live="polite">
      <div class="dmart-live-head">
        <div class="dmart-live-brand">
          <span class="dmart-live-head-dot" data-live="dot" aria-hidden="true"></span>
          <span class="dmart-live-title">DMart Live</span>
        </div>
        <span class="dmart-live-free-pill" data-live="free-pill" hidden></span>
      </div>

      <div class="dmart-live-hero dmart-live-available-row">
        <div class="dmart-live-hero-top">
          <span class="dmart-live-label">Available Stock</span>
          <span class="dmart-live-hero-tag">On Hand</span>
        </div>
        <span class="dmart-live-value dmart-live-available" data-live="available">…</span>
      </div>

      <div class="dmart-live-secondary">
        <div class="dmart-live-sec dmart-live-reserved-row">
          <span class="dmart-live-label">
            <svg class="dmart-sec-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            Reserved
          </span>
          <span class="dmart-live-value dmart-live-reserved" data-live="reserved">…</span>
        </div>
        <div class="dmart-live-sec dmart-live-price-row">
          <span class="dmart-live-label">
            <svg class="dmart-sec-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
            Price
          </span>
          <span class="dmart-live-value dmart-live-price" data-live="price">…</span>
        </div>
      </div>

      ${buildAdjustPanelHtml(sku)}

      <a class="dmart-check-btn dmart-check-btn-inline" href="#" data-sku="${safe}" target="_blank" rel="noopener noreferrer">
        <span>Check in Dmart</span>
        <svg class="dmart-check-ext-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10"/></svg>
      </a>
      <div class="dmart-live-status" data-live="status" hidden></div>
    </div>
  `;
}

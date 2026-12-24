/* dmartAdjustHelpers.ts — Pure error formatting, DOM readers & visual feedback helpers */

export function formatAdjustError(code: string | number | null | undefined, fallbackMessage?: string | null) {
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

let _centerToastTimer: ReturnType<typeof setTimeout> | undefined;

export function showCenterToast(html: string, className?: string, ms?: number) {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function' || !document.body) return;
  let el = document.getElementById('dmartCenterToast') as HTMLElement | null;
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
  if (_centerToastTimer !== undefined) clearTimeout(_centerToastTimer);
  _centerToastTimer = setTimeout(() => {
    if (el) el.classList.remove('is-visible');
  }, ms || 1350);
}

export function readAvailableNumber(root: HTMLElement | null) {
  try {
    const el = root && root.querySelector('[data-live="available"]');
    if (!el) return null;
    const m = String(el.textContent || '').match(/-?\d+/);
    return m ? parseInt(m[0], 10) : null;
  } catch (e) {
    return null;
  }
}

export function readReservedNumber(root: HTMLElement | null) {
  try {
    const el = root && root.querySelector('[data-live="reserved"]');
    if (!el) return null;
    const m = String(el.textContent || '').match(/-?\d+/);
    return m ? parseInt(m[0], 10) : null;
  } catch (e) {
    return null;
  }
}

export function playSuccessOverlay(direction: string, quantity: number, beforeOnHand?: number | string | null, afterOnHand?: number | string | null) {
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

export function playFailOverlay(errMsg?: string | null) {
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

export function setCardAdjustSkeleton(root: HTMLElement | null, active: boolean, direction?: string, qty?: number) {
  if (!root) return;
  root.classList.toggle('is-adjusting-skeleton', !!active);
  let badge = root.querySelector('.dmart-live-adj-flight-badge') as HTMLElement | null;
  if (active) {
    const isInc = direction === 'increase';
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'dmart-live-adj-flight-badge';
      const hero = root.querySelector('.dmart-live-hero') as HTMLElement | null;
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

export function playCardCelebration(root: HTMLElement | null, direction: string, quantity: number) {
  if (!root) return;
  const isInc = direction === 'increase';
  const cls = isInc ? 'dmart-card-celebrate-inc' : 'dmart-card-celebrate-dec';
  root.classList.remove('dmart-card-celebrate-inc', 'dmart-card-celebrate-dec', 'dmart-card-shake');
  void root.offsetWidth;
  root.classList.add(cls);

  let floater = root.querySelector('.dmart-live-delta-floater') as HTMLElement | null;
  if (!floater) {
    floater = document.createElement('span');
    floater.className = 'dmart-live-delta-floater';
    const hero = root.querySelector('.dmart-live-hero') as HTMLElement | null;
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

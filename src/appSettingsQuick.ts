import type { AppSettings } from './types/contracts.js';
/* appSettingsQuick.ts — synchronous settings reads for hot paths */
const SETTINGS_KEY = 'smouhaPickSettings';
const SETTINGS_DEFAULTS: AppSettings = {
  autoCopyBarcode: false,
  autoCopySku: false,
  hoverPreview: true,
  performanceMode: false,
  qrCode: true,
  scanSound: true,
  showProductCount: true,
  showShelfLocations: true,
  warehouseDisplay: 'friendly',
  recentBesideBarcode: true,
  intensiveAutoFocus: false,
};

function purgeObsoleteSettings() {
  try {
    localStorage.removeItem('smouha_dmart_popup_mobile_on');
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && 'dmartPopupEnabled' in parsed) {
        delete parsed.dmartPopupEnabled;
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(parsed));
      }
    }
  } catch (e) { /* ignore */ }
}

purgeObsoleteSettings();

export function quickGetSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...SETTINGS_DEFAULTS };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      delete parsed.dmartPopupEnabled;
    }
    return { ...SETTINGS_DEFAULTS, ...parsed };
  } catch (e) {
    return { ...SETTINGS_DEFAULTS };
  }
}

function isMobileViewport() {
  try { return window.matchMedia('(max-width:720px)').matches; } catch (e) { return false; }
}

export function suppressGhostImageTap(ms?: number): void {
  try { window.__smouhaIgnoreTapUntil = Date.now() + (ms || 450); } catch (e) { /* ignore */ }
}

export function selectSearchAfterProduct() {
  const input = document.getElementById('searchInput') as HTMLInputElement | null;
  if (!input) return;
  if (isMobileViewport()) {
    try { input.blur(); } catch (e) { /* ignore */ }
    return;
  }
  try {
    requestAnimationFrame(() => {
      input.focus({ preventScroll: true });
      input.select();
    });
  } catch (e) { /* ignore */ }
}

export function effectiveRecentBeside() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    let explicit: boolean | null = null;
    if (raw) {
      const p = JSON.parse(raw);
      if (p && Object.prototype.hasOwnProperty.call(p, 'recentBesideBarcode')) {
        explicit = !!p.recentBesideBarcode;
      }
    }
    if (isMobileViewport()) {
      try {
        if (localStorage.getItem('smouha_rb_mobile_on') === '1') {
          return explicit !== false;
        }
      } catch (e2) { /* ignore */ }
      return false;
    }
    return explicit === null ? true : explicit;
  } catch (e) {
    return !isMobileViewport();
  }
}

export function effectiveWarehouseDisplay() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    let explicit: string | null = null;
    if (raw) {
      const p = JSON.parse(raw);
      if (p && Object.prototype.hasOwnProperty.call(p, 'warehouseDisplay')) {
        explicit = p.warehouseDisplay;
      }
    }
    return explicit == null ? 'friendly' : explicit;
  } catch (e) {
    return 'friendly';
  }
}

export function quickApplyGlobalModes() {
  const s = quickGetSettings();
  document.documentElement.classList.toggle('performance-mode', !!s.performanceMode);
  document.documentElement.classList.remove('compact-mode', 'large-barcode', 'large-product-image');
  document.documentElement.classList.toggle('recent-beside-barcode', effectiveRecentBeside());
  document.documentElement.classList.toggle('hide-dmart-live', !s.showProductCount);
  document.documentElement.classList.toggle('hide-shelf-locations', s.showShelfLocations === false);
}

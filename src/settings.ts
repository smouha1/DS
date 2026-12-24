import type { AppSettings, VersionMeta } from './types/contracts.js';
import type { DiagnosticEvent } from './utils.js';
import { escapeHtml, getRecentDiagnostics } from './utils.js';
/* ============================================================================
   settings.js — MODULE: settings
   ------------------------------------------------------------------------
   Streamlined production Settings Drawer (v4.0.0 Build 203).
   Removed dead options: LAN Hub, Changelog, Show Version toggle (always visible),
   Large Product Image, Compact Mode, Large Barcode Size, Smoke Test, Deploy
   Checklist, Export/Import Backup, and Run Image Check.
   ============================================================================ */

import * as idb from './indexeddb.js';
import * as search from './search.js';
import * as updater from './updater.js';
import { broadcastSync } from './crossTabSync.js';
import { quickApplyGlobalModes } from './appSettingsQuick.js';

const STORAGE_KEY = 'smouhaPickSettings';

const DEFAULTS: AppSettings = {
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

let state = loadFromStorage();

function loadFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') delete parsed.dmartPopupEnabled;
    try { localStorage.removeItem('smouha_dmart_popup_mobile_on'); } catch (e) {}
    return { ...DEFAULTS, ...parsed };
  } catch (e) {
    return { ...DEFAULTS };
  }
}

function saveToStorage() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) { /* storage full */ }
}

function setSetting(key: string, value: unknown) {
  if (!(key in DEFAULTS)) return;
  state[key] = typeof DEFAULTS[key] === 'boolean' ? Boolean(value) : value;
  if (key === 'qrCode' || key === 'performanceMode') {
    try {
      delete (window as any).__smouhaFormatOverride;
      delete (window as any).__smouhaCycleFmtOverride;
    } catch (_e) { /* ignore */ }
  }
  saveToStorage();
  applyGlobalModes();
  notify(key, state[key]);
}

function resetSettings() {
  state = { ...DEFAULTS };
  try {
    delete (window as any).__smouhaFormatOverride;
    delete (window as any).__smouhaCycleFmtOverride;
  } catch (_e) { /* ignore */ }
  saveToStorage();
  applyGlobalModes();
  Object.keys(DEFAULTS).forEach((k: string) => notify(k, state[k]));
}

function getSettings() {
  return { ...state };
}

function notify(key: string, val: unknown) {
  try { window.dispatchEvent(new CustomEvent('smouha:settings-changed', { detail: { key, value: val } })); } catch (e) {}
  try { broadcastSync('SETTINGS_CHANGED', { key, value: val }); } catch (e) {}
}

function applyGlobalModes() {
  quickApplyGlobalModes();
}

/* ---------- UI binding ---------- */
let backdropEl: HTMLElement | null = null;
let panelEl: HTMLElement | null = null;
let onForceUpdateResult: (res?: unknown) => void = () => {};

const TOGGLE_DEFS = [
  { key: 'performanceMode', label: 'Performance Mode' },
  { key: 'showProductCount', label: 'Show DMart Live Card' },
  { key: 'showShelfLocations', label: 'Show Shelf Locations on Card' },
  { key: 'recentBesideBarcode', label: 'Show Recent Beside Barcode' },
  { key: 'autoCopySku', label: 'Auto Copy SKU' },
  { key: 'autoCopyBarcode', label: 'Auto Copy Barcode' },
  { key: 'scanSound', label: 'Play Scan Sound' },
  { key: 'intensiveAutoFocus', label: 'Intensive Auto Focus' },
  { key: 'hoverPreview', label: 'Hover Preview (Desktop)' },
  { key: 'qrCode', label: 'Enable QR Code' },
];

function init(dom: any, callbacks: any = {}) {
  backdropEl = dom.backdrop;
  panelEl = dom.panel;
  if (callbacks.onForceUpdateResult) onForceUpdateResult = callbacks.onForceUpdateResult;

  applyGlobalModes();
  renderPanel();

  if (dom.openBtn) dom.openBtn.addEventListener('click', open);
  if (dom.closeBtn) dom.closeBtn.addEventListener('click', close);
  if (backdropEl) {
    backdropEl.addEventListener('click', (e: MouseEvent) => {
      if (e.target === backdropEl) close();
    });
  }
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && isOpen()) close();
  });
}

function open() {
  if (!backdropEl) return;
  renderPanel();
  backdropEl.classList.add('open');
}

function close() {
  if (!backdropEl) return;
  const wasOpen = backdropEl.classList.contains('open');
  backdropEl.classList.remove('open');
  if (wasOpen) {
    window.dispatchEvent(new CustomEvent('smouha:settings-closed'));
  }
}

function isOpen() {
  return backdropEl ? backdropEl.classList.contains('open') : false;
}

function toggleRowHtml(def: { key: string; label: string; hint?: string; desc?: string }) {
  const checked = state[def.key];
  return `
    <label class="settings-row">
      <span>${def.label}</span>
      <span class="switch ${checked ? 'on' : ''}" data-key="${def.key}" role="switch" aria-checked="${checked}" tabindex="0"></span>
    </label>`;
}


function withTimeout<T>(promise: Promise<T>, ms: number, fallbackValue: T): Promise<T> {
  return new Promise<T>((resolve: (v: T) => void) => {
    let settled = false;
    const t = setTimeout(() => {
      if (!settled) { settled = true; resolve(fallbackValue); }
    }, ms);
    Promise.resolve(promise).then(
      (val: T) => { if (!settled) { settled = true; clearTimeout(t); resolve(val); } },
      () => { if (!settled) { settled = true; clearTimeout(t); resolve(fallbackValue); } }
    );
  });
}

async function developerInfoHtml() {
  const v: Partial<VersionMeta> = (updater.getLastVersionInfo && updater.getLastVersionInfo()) || {};
  const meta = (await withTimeout(idb.getMeta('versionInfo'), 1200, {})) || {};
  let idbOk = false;
  try {
    idbOk = !!(await withTimeout((idb.countProducts().then((c: number) => c > 0)), 1200, false));
  } catch (e) { idbOk = false; }

  let swStatus = 'Not supported';
  try {
    if ('serviceWorker' in navigator) {
      const reg = await withTimeout(navigator.serviceWorker.getRegistration(), 900, null);
      if (reg && reg.active) swStatus = 'Active';
      else if (reg && reg.installing) swStatus = 'Installing';
      else if (reg) swStatus = 'Registered';
      else swStatus = 'None';
    }
  } catch (e) { swStatus = 'Unavailable'; }

  let cacheName = '—';
  try {
    if ('caches' in window) {
      const keys = await withTimeout(caches.keys(), 900, []);
      cacheName = (keys && keys.length) ? keys.join(', ') : 'Empty';
    }
  } catch (e) { cacheName = 'Unavailable'; }

  const count = (search.count && search.count()) || 0;
  const verText = v.version
    ? `${escapeHtml(v.version)}${v.build != null ? ` (build ${escapeHtml(v.build)})` : ''}`
    : '—';
  const rawUpd = meta.updatedAt || v.updatedAt || v.releaseDate || '';
  const lastUpd = rawUpd ? new Date(rawUpd).toLocaleString() : '—';

  const diagEvents: DiagnosticEvent[] = getRecentDiagnostics();
  const diagCount = diagEvents.length;

  return `
    <div><span>Version</span><b>${verText}</b></div>
    <div><span>Products Loaded</span><b>${count.toLocaleString()}</b></div>
    <div><span>IndexedDB</span><b>${idbOk ? 'OK' : 'Fallback'}</b></div>
    <div><span>Service Worker</span><b>${escapeHtml(swStatus)}</b></div>
    <div><span>Cache</span><b>${escapeHtml(cacheName)}</b></div>
    <div><span>Runtime Diagnostics</span><b>${diagCount === 0 ? '0 Errors (Clean)' : `${diagCount} Logged`}</b></div>
    <div><span>Last Update</span><b>${escapeHtml(lastUpd)}</b></div>
  `;
}

async function renderPanel() {
  if (!panelEl) return;
  const byKey = Object.fromEntries(TOGGLE_DEFS.map((d: Record<string, any>) => [d.key, d]));
  const rows = (keys: string[]) => keys.map((k: string) => byKey[k] ? toggleRowHtml(byKey[k]) : '').join('');
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  panelEl.innerHTML = `
    <div class="settings-section">
      <h4>Appearance</h4>
      <label class="settings-row">
        <span>Dark Mode</span>
        <span class="switch ${isDark ? 'on' : ''}" data-key="__theme" role="switch" aria-checked="${isDark}" tabindex="0"></span>
      </label>
      ${rows(['performanceMode', 'showProductCount', 'showShelfLocations'])}
    </div>
    <div class="settings-section">
      <h4>General</h4>
      ${rows(['recentBesideBarcode', 'autoCopySku', 'autoCopyBarcode', 'scanSound', 'intensiveAutoFocus', 'hoverPreview'])}
    </div>
    <div class="settings-section">
      <h4>Barcode</h4>
      ${rows(['qrCode'])}
    </div>
    <div class="settings-section">
      <h4>Warehouse</h4>
      <div class="settings-wh-display">
        <div class="settings-wh-display-label">Warehouse Display</div>
        <div class="settings-wh-display-options" role="radiogroup" aria-label="Warehouse Display">
          <label class="settings-wh-option">
            <input type="radio" name="warehouseDisplay" value="original" ${getSettings().warehouseDisplay !== 'friendly' ? 'checked' : ''}>
            <span>Original Names</span>
          </label>
          <label class="settings-wh-option">
            <input type="radio" name="warehouseDisplay" value="friendly" ${getSettings().warehouseDisplay === 'friendly' ? 'checked' : ''}>
            <span>Friendly Names</span>
          </label>
        </div>
      </div>
    </div>
    <div class="settings-section">
      <h4>Database</h4>
      <button class="btn settings-action" id="settingsForceUpdate">Force Update Database</button>
      <button class="btn settings-action" id="settingsClearDb">Clear IndexedDB</button>
      <button class="btn settings-action" id="settingsClearDmartCache">Clear DMart Cache</button>
      <button class="btn settings-action" id="settingsReset">Reset Settings</button>
    </div>
    <div class="settings-section">
      <h4>System Status</h4>
      <div id="settingsDevInfo" class="dev-grid">Loading…</div>
    </div>
  `;

  const devInfoEl = panelEl.querySelector('#settingsDevInfo') as HTMLElement | null;
  if (devInfoEl) {
    developerInfoHtml()
      .then((html: string) => {
        if (devInfoEl.isConnected) {
          devInfoEl.innerHTML = html;
          devInfoEl.classList.add('is-ready');
        }
      })
      .catch(() => {
        if (devInfoEl.isConnected) devInfoEl.innerHTML = '<div><span>Error</span><b>Failed to load diagnostics</b></div>';
      });
  }

  panelEl.querySelectorAll('.switch').forEach((sw: Element) => {
    const activate = () => {
      const key = sw.dataset.key;
      if (key === '__theme') {
        window.dispatchEvent(new CustomEvent('smouha:toggle-theme'));
        requestAnimationFrame(() => {
          const dark = document.documentElement.getAttribute('data-theme') === 'dark';
          sw.classList.toggle('on', dark);
          sw.setAttribute('aria-checked', String(dark));
        });
        return;
      }
      const next = !getSettings()[key];
      setSetting(key, next);
      sw.classList.toggle('on', next);
      sw.setAttribute('aria-checked', String(next));
      if (key === 'hoverPreview' && !next) {
        try { window.dispatchEvent(new CustomEvent('smouha:hover-preview-off')); } catch (e) {}
      }
      if (key === 'showProductCount') {
        document.documentElement.classList.toggle('hide-dmart-live', !next);
      }
      if (key === 'showShelfLocations') {
        document.documentElement.classList.toggle('hide-shelf-locations', !next);
      }
      if (key === 'recentBesideBarcode') {
        document.documentElement.classList.toggle('recent-beside-barcode', next);
        try {
          if (window.matchMedia('(max-width:720px)').matches) {
            localStorage.setItem('smouha_rb_mobile_on', next ? '1' : '0');
          }
        } catch (e) { /* ignore */ }
        try {
          window.dispatchEvent(new CustomEvent('smouha:recent-layout'));
        } catch (e) { /* ignore */ }
      }
    };
    sw.addEventListener('click', activate);
    sw.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } });
  });

  panelEl.querySelectorAll('input[name="warehouseDisplay"]').forEach((radio: Element) => {
    radio.addEventListener('change', () => {
      if (radio.checked) setSetting('warehouseDisplay', radio.value);
    });
  });

  (panelEl.querySelector('#settingsForceUpdate') as HTMLElement | null)?.addEventListener('click', async (e: Event) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true; btn.textContent = 'Updating…';
    try {
      const count = await updater.forceUpdate();
      onForceUpdateResult({ ok: true, count });
    } catch (err) {
      onForceUpdateResult({ ok: false, error: err });
    }
    btn.disabled = false; btn.textContent = 'Force Update Database';
    renderPanel();
  });

  (panelEl.querySelector('#settingsClearDmartCache') as HTMLElement | null)?.addEventListener('click', (e: MouseEvent) => {
    e.preventDefault();
    try {
      window.dispatchEvent(new CustomEvent('smouha:clear-dmart-cache'));
    } catch (err) {}
  });

  (panelEl.querySelector('#settingsClearDb') as HTMLElement | null)?.addEventListener('click', async (e: Event) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true; btn.textContent = 'Clearing…';
    try {
      const result = await updater.clearAndRebuild();
      onForceUpdateResult({ ok: true, count: result.count });
    } catch (err) {
      onForceUpdateResult({ ok: false, error: err });
    }
    btn.disabled = false; btn.textContent = 'Clear IndexedDB';
    renderPanel();
  });

  (panelEl.querySelector('#settingsReset') as HTMLElement | null)?.addEventListener('click', () => {
    resetSettings();
    renderPanel();
  });
}

export const initSettingsPanel = init;
export const openPanel = open;


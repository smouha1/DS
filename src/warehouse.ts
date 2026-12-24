import type { WarehouseEntry } from './types/contracts.js';
/* ============================================================================
   warehouse.js — MODULE: warehouse
   ------------------------------------------------------------------------
   Isolated Multi-Warehouse manager for Smouha Pick.

   Responsibilities:
     - Load data/warehouses.json once
     - Persist selected warehouse (localStorage key: selectedWarehouse)
     - Default to EG_Alexandria Smouha_DS_60 on first launch
     - Premium searchable warehouse selector UI
     - Friendly / Original display names (display only; data never changes)
     - Dmart confirmation dialog after successful product searches
     - Live update of existing Dmart links when warehouse changes

   Future warehouses: edit data/warehouses.json only. No JS changes required.
   ============================================================================ */

import { escapeHtml, escapeAttr } from './utils.js';

const STORAGE_KEY = 'selectedWarehouse';
const DEFAULT_NAME = 'EG_Alexandria Smouha_DS_60';
const WAREHOUSES_URL = 'data/warehouses.json';

/** @type {{name:string, id:string}[]} */
let warehouses: WarehouseEntry[] = [];
/** @type {{name:string, id:string}|null} */
let selected: WarehouseEntry | null = null;
/** @type {'original'|'friendly'} */
let displayMode = 'friendly';

const changeListeners = new Set<(wh: WarehouseEntry | null) => void>();

// ---------------------------------------------------------------------------
// Friendly name helper (display only — original data is never mutated)
// ---------------------------------------------------------------------------
function toFriendlyName(name: string): string {
  if (!name) return '';
  if (name === 'EG_Alexandria Smouha_DS_60') return 'Smouha DS 60';
  // General cleanup: strip EG_ prefix, turn underscores into spaces
  let s = name.replace(/^EG_/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  // Normalise "DS XX" spacing if present
  s = s.replace(/\s*DS\s*(\d+)/i, ' DS $1');
  return s;
}

export function getDisplayName(wh: WarehouseEntry | null = selected): string {
  if (!wh) return '';
  return displayMode === 'friendly' ? toFriendlyName(wh.name) : wh.name;
}

export function setDisplayMode(mode: string): void {
  displayMode = mode === 'friendly' ? 'friendly' : 'original';
  refreshSelectorLabel();
  const input = selectorRoot && selectorRoot.querySelector('.wh-search-input') as HTMLInputElement | null;
  renderWarehouseList(input ? input.value : '');
}


// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------
function loadSelectedFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.name && parsed.id) return parsed;
  } catch (e) { /* ignore */ }
  return null;
}

function saveSelected() {
  if (!selected) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ name: selected.name, id: selected.id }));
  } catch (e) { /* storage full / unavailable */ }
}

// ---------------------------------------------------------------------------
// Public getters / setters
// ---------------------------------------------------------------------------
export function getSelected() {
  return selected;
}

export function getSelectedId() {
  return selected ? selected.id : null;
}

export function getWarehouseSkuKey(sku: string, warehouseId?: string): string {
  const w = String(warehouseId || getSelectedId() || '').trim();
  const s = String(sku || '').trim();
  return w ? `${w}::${s}` : s;
}


function setSelectedByName(name: string): boolean {
  const found = warehouses.find((w: WarehouseEntry) => w.name === name);
  if (!found) return false;
  if (selected && selected.name === found.name) return true;
  selected = { name: found.name, id: found.id };
  saveSelected();
  refreshSelectorLabel();
  updateAllDmartLinks();
  changeListeners.forEach((cb: (wh: WarehouseEntry | null) => void) => {
    try { cb(selected); } catch (e) { /* listener error must not break app */ }
  });
  try {
    window.dispatchEvent(new CustomEvent('smouha:warehouse-changed', { detail: { ...selected } }));
  } catch (e) {}
  return true;
}

export function onChange(cb: (wh: WarehouseEntry | null) => void): () => boolean {
  if (typeof cb === 'function') changeListeners.add(cb);
  return () => changeListeners.delete(cb);
}

// ---------------------------------------------------------------------------
// Dmart link live update
// ---------------------------------------------------------------------------
function updateAllDmartLinks() {
  if (!selected) return;
  document.querySelectorAll('a.dmart-check-btn[data-sku]').forEach((a: Element) => {
    const sku = a.getAttribute('data-sku');
    if (sku) {
      (a as HTMLAnchorElement).href = buildInventoryUrl(sku);
    }
  });
}

/** Build the exact same URL pattern that dmart.js historically used,
 *  substituting only the warehouse ID. Kept here so dmart.js can call it
 *  without circular imports if needed; primary path goes through dmart.js. */
export function buildInventoryUrl(sku: string) {
  const id = getSelectedId() || '';
  const enc = encodeURIComponent(String(sku));
  return `https://portal.talabat.com/pv2/eg/p/inventory/w/${id}?search=${enc}&is_active=0&is_available=0&is_sample=0&sort=0&page=1&product=${enc}`;
}


// ---------------------------------------------------------------------------
// Selector UI
// ---------------------------------------------------------------------------
let selectorRoot: HTMLElement | null = null;
let dropdownOpen = false;

function refreshSelectorLabel() {
  if (!selectorRoot || !selected) return;
  const label = selectorRoot ? (selectorRoot.querySelector('.wh-selector-value') as HTMLElement | null) : null;
  if (label) label.textContent = getDisplayName();
}

function closeDropdown() {
  if (!selectorRoot) return;
  dropdownOpen = false;
  selectorRoot.classList.remove('open');
  document.documentElement.classList.remove('wh-dropdown-open');
  const panel = selectorRoot.querySelector('.wh-dropdown') as HTMLElement | null;
  if (panel) {
    panel.setAttribute('hidden', '');
    panel.style.position = '';
    panel.style.top = '';
    panel.style.left = '';
    panel.style.right = '';
    panel.style.width = '';
    panel.style.maxHeight = '';
    panel.style.zIndex = '';
  }
  const btn = selectorRoot.querySelector('.wh-selector-btn') as HTMLButtonElement | null;
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function positionDropdownPanel(panel: HTMLElement | null, btn: HTMLElement | null): void {
  if (!panel || !btn) return;
  try {
    const rect = btn.getBoundingClientRect();
    const gap = 8;
    const maxW = Math.min(360, Math.max(260, window.innerWidth - 16));
    let left = rect.right - maxW;
    if (left < 8) left = 8;
    if (left + maxW > window.innerWidth - 8) left = Math.max(8, window.innerWidth - 8 - maxW);
    let top = rect.bottom + gap;
    const maxH = Math.min(420, window.innerHeight - top - 12);
    // If not enough space below, open upward
    if (maxH < 180 && rect.top > 220) {
      const h = Math.min(420, rect.top - 16);
      top = Math.max(8, rect.top - gap - h);
      panel.style.maxHeight = h + 'px';
    } else {
      panel.style.maxHeight = maxH + 'px';
    }
    panel.style.position = 'fixed';
    panel.style.top = top + 'px';
    panel.style.left = left + 'px';
    panel.style.right = 'auto';
    panel.style.width = maxW + 'px';
    panel.style.zIndex = '10000';
  } catch (e) { /* keep CSS fallback */ }
}

function openDropdown() {
  if (!selectorRoot) return;
  dropdownOpen = true;
  selectorRoot.classList.add('open');
  document.documentElement.classList.add('wh-dropdown-open');
  const panel = selectorRoot.querySelector('.wh-dropdown') as HTMLElement | null;
  const btn = selectorRoot.querySelector('.wh-selector-btn') as HTMLButtonElement | null;
  if (panel) {
    panel.removeAttribute('hidden');
    positionDropdownPanel(panel, btn);
  }
  if (btn) btn.setAttribute('aria-expanded', 'true');
  const input = selectorRoot.querySelector('.wh-search-input') as HTMLInputElement | null;
  if (input) {
    input.value = '';
  }
  renderWarehouseList('');
  requestAnimationFrame(() => {
    positionDropdownPanel(panel, btn);
    // Only auto-focus search on desktop so mobile virtual keyboard doesn't cover the branch list immediately
    if (input && !window.matchMedia('(max-width: 720px)').matches) {
      try { input.focus({ preventScroll: true }); } catch (e) {}
    }
  });
}

function renderWarehouseList(filter: string): void {
  const list = selectorRoot && selectorRoot.querySelector('.wh-list');
  if (!list) return;
  const q = (filter || '').trim().toLowerCase();
  const items = q
    ? warehouses.filter((w: WarehouseEntry) => {
        const original = w.name.toLowerCase();
        const friendly = toFriendlyName(w.name).toLowerCase();
        return original.includes(q) || friendly.includes(q);
      })
    : warehouses;

  if (!items.length) {
    list.innerHTML = `<div class="wh-empty">No warehouses match</div>`;
    return;
  }

  const selectedName = selected ? selected.name : '';
  list.innerHTML = items.map((w: WarehouseEntry) => {
    const active = w.name === selectedName ? ' active' : '';
    const display = displayMode === 'friendly' ? toFriendlyName(w.name) : w.name;
    return `<button type="button" class="wh-item${active}" data-name="${escapeAttr(w.name)}" role="option" aria-selected="${w.name === selectedName}">
      <span class="wh-item-name">${escapeHtml(display)}</span>
    </button>`;
  }).join('');
  // Selection is handled by event delegation on .wh-list (see wireSelector)
}

function buildSelectorHtml() {
  const display = selected ? getDisplayName() : 'Select warehouse';
  return `
    <div class="wh-selector" id="warehouseSelector">
      <span class="wh-selector-label">Warehouse</span>
      <button type="button" class="wh-selector-btn" aria-haspopup="listbox" aria-expanded="false" aria-label="Select warehouse">
        <span class="wh-bridge-dot" id="whBridgeDot" data-bridge-state="offline" title="Offline Catalog Mode"></span>
        <span class="wh-selector-value">${escapeHtml(display)}</span>
        <span class="wh-selector-chevron" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
        </span>
      </button>
      <div class="wh-dropdown" hidden role="listbox" aria-label="Warehouse list">
        <div class="wh-search-wrap">
          <svg class="wh-search-icon" width="16" height="16" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input type="search" class="wh-search-input" placeholder="Search warehouses…" autocomplete="off" spellcheck="false" aria-label="Filter warehouses">
        </div>
        <div class="wh-list"></div>
      </div>
    </div>
  `;
}

function wireSelector() {
  if (!selectorRoot) return;
  if (!window.__whDropRepoWired) {
    window.__whDropRepoWired = true;
    const repo = () => {
      if (!dropdownOpen || !selectorRoot) return;
      const panel = selectorRoot.querySelector('.wh-dropdown') as HTMLElement | null;
      const btn = selectorRoot.querySelector('.wh-selector-btn') as HTMLButtonElement | null;
      positionDropdownPanel(panel, btn);
    };
    window.addEventListener('resize', repo, { passive: true });
    window.addEventListener('scroll', repo, { passive: true, capture: true });
  }

  const btn = selectorRoot.querySelector('.wh-selector-btn') as HTMLButtonElement | null;
  const input = selectorRoot.querySelector('.wh-search-input') as HTMLInputElement | null;
  const list = selectorRoot.querySelector('.wh-list') as HTMLElement | null;
  const dropdown = selectorRoot.querySelector('.wh-dropdown') as HTMLElement | null;

  btn?.addEventListener('click', (e: MouseEvent) => {
    e.stopPropagation();
    if (dropdownOpen) closeDropdown();
    else openDropdown();
  });

  // Select only on a real tap/click (not during scroll).
  // pointerdown was closing the list as soon as the user touched an item to scroll.
  list?.addEventListener('click', (e: MouseEvent) => {
    const item = (e.target as Element | null)?.closest('.wh-item') as HTMLElement | null;
    if (!item) return;
    e.preventDefault();
    e.stopPropagation();
    const name = item.getAttribute('data-name');
    if (name) setSelectedByName(name);
    closeDropdown();
  });

  // Keep all pointer/touch activity inside the dropdown from bubbling
  // so the document "outside" handler never fires while scrolling.
  dropdown?.addEventListener('pointerdown', (e: PointerEvent) => e.stopPropagation());
  dropdown?.addEventListener('touchstart', (e: TouchEvent) => e.stopPropagation(), { passive: true });

  input?.addEventListener('input', () => renderWarehouseList(input.value));
  input?.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeDropdown();
      btn?.focus();
    }
  });
  input?.addEventListener('click', (e: MouseEvent) => e.stopPropagation());

  // Close only when the user taps truly outside the selector
  document.addEventListener('pointerdown', (e: PointerEvent) => {
    if (dropdownOpen && selectorRoot && !selectorRoot.contains(e.target as Node | null)) {
      closeDropdown();
    }
  });

  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Escape' && dropdownOpen) closeDropdown();
  });
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------
export async function init(container: HTMLElement | null): Promise<WarehouseEntry> {
  // Load warehouses once
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;
  try {
    const res = await fetch(WAREHOUSES_URL, {
      cache: 'no-cache',
      signal: ctrl ? ctrl.signal : undefined,
    });
    if (!res.ok) throw new Error('Failed to load warehouses.json');
    const data = await res.json();
    if (!Array.isArray(data) || !data.length) throw new Error('warehouses.json empty or invalid');
    warehouses = data.map((w: WarehouseEntry) => ({ name: String(w.name), id: String(w.id) }));
  } catch (err) {
    console.error('[warehouse] load failed', err);
    // Minimal fallback so the app still runs
    warehouses = [{ name: DEFAULT_NAME, id: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c' }];
  } finally {
    if (timer) clearTimeout(timer);
  }

  // Restore selection
  const stored = loadSelectedFromStorage();
  if (stored) {
    const match = warehouses.find((w: WarehouseEntry) => w.name === stored.name || w.id === stored.id);
    selected = match || warehouses.find((w: WarehouseEntry) => w.name === DEFAULT_NAME) || warehouses[0];
  } else {
    selected = warehouses.find((w: WarehouseEntry) => w.name === DEFAULT_NAME) || warehouses[0];
  }
  saveSelected();

  // Sync display mode from settings if already available
  try {
    const raw = localStorage.getItem('smouhaPickSettings');
    if (raw) {
      const s = JSON.parse(raw);
      if (s.warehouseDisplay === 'original') displayMode = 'original';
      else displayMode = 'friendly';
    }
  } catch (e) { /* ignore */ }

  // Mount selector
  if (container) {
    container.innerHTML = buildSelectorHtml();
    selectorRoot = (container.querySelector('#warehouseSelector') || container.firstElementChild) as HTMLElement | null;
    wireSelector();
    renderWarehouseList('');
  }

  return selected;
}

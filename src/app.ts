if (typeof window !== 'undefined') {
  if (!window.__smouhaLoadStart) {
    window.__smouhaLoadStart = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('error', (ev: Event) => {
      const t = ev.target as HTMLElement | null;
      if (t && t.tagName === 'IMG' && typeof window.__smouhaMarkBrokenImg === 'function') {
        window.__smouhaMarkBrokenImg(t as HTMLImageElement);
      }
    }, true);
  }
}
/* ============================================================================
   app.ts — Main UI & Startup Orchestrator
   ------------------------------------------------------------------------
   Coordinates:
   - Local persistence (`appStore`) & cross-tab sync (`crossTabSync`)
   - Search input, suggestions dropdown & mobile ABC/123 IME switcher
   - Product card renderer & skeleton lifecycle (`productCard` + `barcodeTrack`)
   - Recent & Favorites panels (`searchSuggestions`)
   - Settings drawer & operational controls
   - Pelican Mode camera+OCR scanning (`smartScan`) & Cycle Count (`cycleCount`)
   ============================================================================ */
import * as search from './search.js';
import * as updater from './updater.js';
import * as dmartLive from './dmartLive.js';
import * as dmartAdjust from './dmartAdjust.js';
import * as warehouse from './warehouse.js';
import * as image from './image.js';
import { ensureQrLibraryLoaded } from './barcode.js';
import { store } from './appStore.js';
import { initCrossTabSync, broadcastSync } from './crossTabSync.js';
import { copyTextToClipboard } from './utils.js';
import { initMobileKeyboardToggle, isSwitchingKeyboardMode } from './mobileKbToggle.js';
import {
  quickGetSettings,
  suppressGhostImageTap,
  selectSearchAfterProduct,
  effectiveRecentBeside,
  effectiveWarehouseDisplay,
  quickApplyGlobalModes,
} from './appSettingsQuick.js';
import { wireCatalogAndSessionUi } from './appCatalogUi.js';
import {
  configureProductCard,
  getLastRenderedProduct,
  renderEmptyState,
  showSkeleton,
  renderState,
  renderProduct,
  refreshPrimaryBarcode,
  renderCustomBarcode,
  ensureFloatingFormatSwitch,
  resolveProductThumb,
  resolveProductThumbFallbacks,
  handleHubProductImage,
  enrichProductImageFromDmart,
  renderProductShelfStrip,
} from './productCard.js';
import {
  statsLabel,
  buildSuggestionsHtml,
  buildChoiceModalHtml,
  panelItemHtml,
  initTeamRotator,
} from './searchSuggestions.js';
/* ============================================================================
   MODULE: ui — Search, Panels & Application Shell Orchestrator
   ============================================================================ */
function activateDeferredStylesheet() {
  try {
    const el = document.getElementById('deferredStylesheet') as HTMLLinkElement | null;
    if (el && el.media !== 'all') el.media = 'all';
  } catch (_e) { /* ignore */ }
}
let cycleCountMod: any = null;
let cycleCountPromise: Promise<any> | null = null;
let smartScanMod: any = null;
let smartScanPromise: Promise<any> | null = null;
let settingsModPromise: Promise<any> | null = null;
const ui = (() => {
  const els: any = {};
  let debounceTimer: any = null;
  let activeSuggestionIndex = -1;
  let currentSuggestions: any[] = [];
  function cacheEls() {
    els.searchInput = document.getElementById('searchInput');
    els.clearBtn = document.getElementById('clearBtn');
    els.suggestionsBox = document.getElementById('suggestionsBox');
    els.searchStats = document.getElementById('searchStats');
    els.resultArea = document.getElementById('resultArea');
    els.recentList = document.getElementById('recentList');
    els.favList = document.getElementById('favList');
    els.clearRecent = document.getElementById('clearRecent');
    els.clearFavs = document.getElementById('clearFavs');
    els.toastContainer = document.getElementById('toastContainer');
    els.choiceModal = document.getElementById('choiceModal');
    els.choiceModalBody = document.getElementById('choiceModalBody');
    els.choiceModalClose = document.getElementById('choiceModalClose');
    els.teamModal = document.getElementById('teamModal');
    els.teamModalClose = document.getElementById('teamModalClose');
    els.teamLinkBtn = document.getElementById('teamLinkBtn');
    els.zoomBackdrop = document.getElementById('zoomBackdrop');
    els.zoomImg = document.getElementById('zoomImg');
    els.zoomClose = document.getElementById('zoomClose');
    els.settingsBtn = document.getElementById('settingsBtn');
    els.settingsBackdrop = document.getElementById('settingsBackdrop');
    els.settingsPanel = document.getElementById('settingsPanel');
    els.settingsClose = document.getElementById('settingsClose');
    els.appVersionLine = document.getElementById('appVersionLine');
    els.searchSpinner = document.getElementById('searchSpinner');
    els.searchIcon = document.getElementById('searchIcon');
  }
  function shouldAutoFocus() {
    return window.matchMedia && !window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  }
  function returnFocusToSearch() {
    if (!els.searchInput || els.searchInput.disabled) return;
    const intensive = !!quickGetSettings().intensiveAutoFocus;
    if (!shouldAutoFocus() && !intensive) {
      try { els.searchInput.blur(); } catch (_e) { /* ignore */ }
      return;
    }
    try {
      els.searchInput.focus({ preventScroll: true });
    } catch (_e) {
      try { els.searchInput.focus(); } catch (_e2) { /* ignore */ }
    }
    if (shouldAutoFocus()) {
      try { els.searchInput.select(); } catch (_e) { /* ignore */ }
    }
  }
  /* ---------- Theme ---------- */
  function initTheme() {
    const saved = store.getTheme();
    const theme = saved || 'light';
    applyTheme(theme);
    window.addEventListener('smouha:toggle-theme', () => {
      const root = document.documentElement;
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      let ov = document.getElementById('themeWipeOverlay') as any;
      if (!ov) {
        ov = document.createElement('div');
        ov.id = 'themeWipeOverlay';
        ov.className = 'theme-wipe-overlay';
        document.body.appendChild(ov);
      }
      ov.className = 'theme-wipe-overlay theme-wipe-' + next;
      void ov.offsetWidth;
      ov.classList.add('run');
      applyTheme(next);
      store.setTheme(next);
      try {
        window.dispatchEvent(new CustomEvent('smouha:theme-changed', { detail: { theme: next } }));
      } catch (_e) { /* ignore */ }
      try {
        broadcastSync('THEME_CHANGED', { theme: next });
      } catch (_e) { /* ignore */ }
      setTimeout(() => {
        ov!.classList.remove('run');
        ov!.className = 'theme-wipe-overlay';
      }, 820);
    });
  }
  function applyTheme(theme: any) {
    if (theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }
  /* ---------- Toast ---------- */
  function toast(message: any, type: any = 'success') {
    const icons: Record<string, string> = {
      success: '<path d="M20 6 9 17l-5-5"/>',
      error: '<path d="M18 6 6 18M6 6l12 12"/>',
      info: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
    };
    const div = document.createElement('div');
    const t = type === 'error' ? 'error' : type === 'info' ? 'info' : 'success';
    div.className = 'toast toast-' + t;
    div.innerHTML = `<span class="toast-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icons[t] || icons.success}</svg></span><span class="toast-msg"></span>`;
    const msgEl = div.querySelector('.toast-msg') as any;
    if (msgEl) msgEl.textContent = message;
    if (els.toastContainer) els.toastContainer.appendChild(div);
    setTimeout(() => {
      div.classList.add('toast-leave');
      setTimeout(() => div.remove(), 220);
    }, 2400);
  }
  /* ---------- Automatic SKU copy (centralized single-toast state) ---------- */
  let autoCopyToastEl: any = null;
  let autoCopyTimer: any = null;
  function dismissAutoCopyToast() {
    if (autoCopyTimer) {
      clearTimeout(autoCopyTimer);
      autoCopyTimer = null;
    }
    if (autoCopyToastEl) {
      autoCopyToastEl.remove();
      autoCopyToastEl = null;
    }
  }
  function showAutoCopyToast(label?: any) {
    dismissAutoCopyToast();
    const div = document.createElement('div');
    div.className = 'toast toast-success toast-auto-copy';
    div.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg><span></span>';
    const spanEl = div.querySelector('span');
    if (spanEl) spanEl.textContent = String(label || 'SKU') + ' Copied Successfully';
    if (els.toastContainer) els.toastContainer.appendChild(div);
    autoCopyToastEl = div;
    autoCopyTimer = setTimeout(() => {
      div.remove();
      if (autoCopyToastEl === div) autoCopyToastEl = null;
      autoCopyTimer = null;
    }, 2000);
  }
  function autoCopyAfterSearch(product: any) {
    const s = quickGetSettings();
    let value: any = null;
    if (s.autoCopySku) value = product.sku;
    else if (s.autoCopyBarcode) value = product.barcodes[0];
    if (!value) return;
    copyTextToClipboard(value, () => showAutoCopyToast());
  }
  /* ---------- Search input handling ---------- */
  function initSearch() {
    if (!els.searchInput) return;
    els.searchInput.addEventListener('input', onInput);
    els.searchInput.addEventListener('keydown', onKeydown);
    if (!els.suggestionsBox.dataset.pointerWired) {
      els.suggestionsBox.dataset.pointerWired = '1';
      let tapState: any = null;
      const TAP_SLOP = 14;
      const itemFromEvent = (e: Event): any => {
        const t = e.target as any;
        if (!t) return null;
        const item = (t.closest && t.closest<HTMLElement>('.suggestion-item')) || null;
        if (!item || !els.suggestionsBox.contains(item)) return null;
        return item;
      };
      const pickFromItem = (item: HTMLElement | null) => {
        if (!item) return;
        const idx = Number(item.dataset.idx);
        const list = els.suggestionsBox._suggestionProducts || [];
        if (!list[idx]) return;
        suppressGhostImageTap(550);
        selectProduct(list[idx]);
        closeSuggestions();
      };
      els.suggestionsBox.addEventListener('pointerdown', (e: PointerEvent) => {
          if (e.button != null && e.button !== 0) return;
          const item = itemFromEvent(e);
          if (!item) {
            tapState = null;
            return;
          }
          tapState = { id: e.pointerId, x: e.clientX, y: e.clientY, item, moved: false };
        },
        { passive: true }
      );
      els.suggestionsBox.addEventListener('pointermove', (e: PointerEvent) => {
          if (!tapState || e.pointerId !== tapState.id) return;
          if (
            Math.abs(e.clientX - tapState.x) > TAP_SLOP ||
            Math.abs(e.clientY - tapState.y) > TAP_SLOP
          ) {
            tapState.moved = true;
          }
        },
        { passive: true }
      );
      els.suggestionsBox.addEventListener('pointerup', (e: PointerEvent) => {
          if (!tapState || e.pointerId !== tapState.id) return;
          const state = tapState;
          tapState = null;
          if (state.moved) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.stopImmediatePropagation) e.stopImmediatePropagation();
          pickFromItem(state.item);
        },
        true
      );
      els.suggestionsBox.addEventListener('pointercancel', () => {
        tapState = null;
      });
      els.suggestionsBox.addEventListener('click', (e: MouseEvent) => {
        const item = itemFromEvent(e);
        if (!item) return;
        e.preventDefault();
        e.stopPropagation();
        pickFromItem(item);
      });
      els.suggestionsBox.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const item = itemFromEvent(e);
        if (!item) return;
        e.preventDefault();
        pickFromItem(item);
      });
    }
    const abcBtn = initMobileKeyboardToggle(els.searchInput);
    // Intensive Auto Focus (settings) — default OFF; strictly gated when tab is hidden or modals are open
    let intensiveFocusTimer: any = null;
    const isAnyOverlayBlockingFocus = (): boolean => {
      if ((document.getElementById('scanBackdrop') as any)?.classList.contains('open')) return true;
      if ((document.getElementById('settingsPanel') as any)?.classList.contains('open')) return true;
      if ((document.getElementById('dmartAdjustModal') as any)?.classList.contains('is-open')) return true;
      if ((document.getElementById('choiceModal') as any)?.classList.contains('open')) return true;
      if ((document.getElementById('teamModal') as any)?.classList.contains('open')) return true;
      if ((document.getElementById('zoomBackdrop') as any)?.classList.contains('open')) return true;
      if (cycleCountMod && cycleCountMod.isCycleViewOpen && cycleCountMod.isCycleViewOpen()) return true;
      return false;
    };
    const runIntensiveFocus = () => {
      try {
        if (document.visibilityState === 'hidden') return;
        if (!quickGetSettings().intensiveAutoFocus) {
          if (intensiveFocusTimer) {
            clearInterval(intensiveFocusTimer);
            intensiveFocusTimer = null;
          }
          return;
        }
        if (!els.searchInput || els.searchInput.disabled) return;
        if (document.activeElement === els.searchInput) return;
        const ae = document.activeElement as any;
        if (
          ae &&
          (ae.tagName === 'INPUT' ||
            ae.tagName === 'TEXTAREA' ||
            ae.tagName === 'SELECT' ||
            ae.isContentEditable)
        ) {
          return;
        }
        if (isAnyOverlayBlockingFocus()) return;
        els.searchInput.focus({ preventScroll: true });
      } catch (_e) { /* ignore */ }
    };
    const syncIntensiveFocus = () => {
      if (intensiveFocusTimer) {
        clearInterval(intensiveFocusTimer);
        intensiveFocusTimer = null;
      }
      if (document.visibilityState !== 'hidden' && quickGetSettings().intensiveAutoFocus) {
        intensiveFocusTimer = setInterval(runIntensiveFocus, 1200);
      }
    };
    syncIntensiveFocus();
    window.addEventListener('smouha:settings-changed', syncIntensiveFocus);
    document.addEventListener('visibilitychange', syncIntensiveFocus);
    const customBcBtn = document.getElementById('customBarcodeBtn') as any;
    if (customBcBtn) {
      customBcBtn.addEventListener('click', () => {
        const raw = (els.searchInput.value || '').trim();
        if (!raw) {
          toast('Type a value first');
          return;
        }
        renderCustomBarcode(raw);
      });
    }
    window.addEventListener('smouha:hover-preview-off', () => {
      try {
        image.closeZoom({ silent: true });
      } catch (_e) { /* ignore */ }
    });
    els.searchInput.addEventListener('focus', () => {
      els.searchInput.classList.add('is-focused');
      if (isSwitchingKeyboardMode()) return;
      try {
        requestAnimationFrame(() => {
          if (!isSwitchingKeyboardMode()) els.searchInput.select();
        });
      } catch (_e) { /* ignore */ }
    });
    els.searchInput.addEventListener('pointerdown', (e: PointerEvent) => {
      e.stopPropagation();
      if (document.activeElement === els.searchInput) return;
      try {
        els.searchInput.focus({ preventScroll: true });
      } catch (_err) {
        els.searchInput.focus();
      }
    });
    els.searchInput.addEventListener('blur', () => {
      if (isSwitchingKeyboardMode()) return;
      els.searchInput.classList.remove('is-focused');
    });
    try { initTeamRotator(); } catch (_e) { /* ignore */ }
    window.addEventListener('smouha:settings-changed', () => {
      try {
        quickApplyGlobalModes();
        warehouse.setDisplayMode(
          effectiveWarehouseDisplay() === 'friendly' ? 'friendly' : 'original'
        );
        ensureFloatingFormatSwitch();
        if (cycleCountMod && cycleCountMod.refreshVisibleCycleBarcodes) {
          cycleCountMod.refreshVisibleCycleBarcodes();
        }
      } catch (_e) { /* ignore */ }
      const lastProd = getLastRenderedProduct();
      if (lastProd) {
        try { refreshPrimaryBarcode(lastProd); } catch (_e) { /* ignore */ }
      }
    });
    els.clearBtn.addEventListener('click', () => {
      els.searchInput.value = '';
      els.searchInput.focus();
      onInput();
    });
    document.addEventListener('click', (e: MouseEvent) => {
      if (
        !els.suggestionsBox.contains(e.target) &&
        e.target !== els.searchInput &&
        e.target !== abcBtn
      ) {
        closeSuggestions();
      }
    });
  }
  function onInput() {
    const val = els.searchInput.value.trim();
    els.clearBtn.classList.toggle('visible', val.length > 0);
    if (val.length > 0) els.clearBtn.removeAttribute('hidden');
    else els.clearBtn.setAttribute('hidden', '');
    dismissAutoCopyToast();
    try {
      if (/^ashraf(amin)?$/i.test(val)) {
        clearTimeout(debounceTimer);
        closeSuggestions();
        if (dmartAdjust && typeof dmartAdjust.enableBoostMaxOnce === 'function') {
          dmartAdjust.enableBoostMaxOnce();
        }
        const lastProd = getLastRenderedProduct();
        if (els.searchInput) {
          els.searchInput.value = lastProd ? String(lastProd.sku || '') : '';
        }
        const restored =
          els.searchInput && els.searchInput.value ? els.searchInput.value.length > 0 : false;
        els.clearBtn.classList.toggle('visible', restored);
        if (restored) els.clearBtn.removeAttribute('hidden');
        else els.clearBtn.setAttribute('hidden', '');
        return;
      }
    } catch (_e) { /* ignore */ }
    clearTimeout(debounceTimer);
    if (!val) {
      closeSuggestions();
      renderEmptyState();
      els.searchStats.textContent = '';
      return;
    }
    updateSuggestions(val);
    debounceTimer = setTimeout(() => {
      runSearch(val);
    }, 120);
  }
  function onKeydown(e: KeyboardEvent) {
    if (!currentSuggestions.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeSuggestionIndex = Math.min(activeSuggestionIndex + 1, currentSuggestions.length - 1);
      highlightSuggestion();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeSuggestionIndex = Math.max(activeSuggestionIndex - 1, 0);
      highlightSuggestion();
    } else if (e.key === 'Enter') {
      const pick =
        activeSuggestionIndex >= 0 && currentSuggestions[activeSuggestionIndex]
          ? currentSuggestions[activeSuggestionIndex]
          : currentSuggestions[0] && currentSuggestions[0].matchField === 'sku-exact'
            ? currentSuggestions[0]
            : null;
      if (pick) {
        selectProduct(pick.product);
        closeSuggestions();
      }
    } else if (e.key === 'Escape') {
      closeSuggestions();
    }
  }
  function updateSuggestions(query: any) {
    const matches = search.computeSuggestions(query, 10);
    currentSuggestions = matches;
    activeSuggestionIndex = -1;
    renderSuggestions(matches, query);
  }
  function renderSuggestions(matches: any, query: any) {
    els.suggestionsBox.innerHTML = buildSuggestionsHtml(
      matches,
      query,
      resolveProductThumb,
      resolveProductThumbFallbacks
    );
    els.suggestionsBox.classList.add('open');
    els.suggestionsBox.hidden = false;
    try {
      const row = document.querySelector('.search-main-row') as any;
      if (row) row.classList.add('suggestions-open');
      const sec = document.querySelector('.search-section') as any;
      if (sec) sec.classList.add('suggestions-active');
    } catch (_e) { /* ignore */ }
    els.searchInput.setAttribute('aria-expanded', 'true');
    els.suggestionsBox._suggestionProducts = matches.length
      ? matches.map((m: Record<string, any>) => m.product)
      : [];
    els.suggestionsBox.querySelectorAll('.suggestion-item[data-sku]').forEach((itemEl: HTMLElement) => {
      let sugHoverTimer: any = null;
      itemEl.addEventListener(
        'pointerenter',
        () => {
          const sSku = itemEl.getAttribute('data-sku') || '';
          if (!sSku) return;
          if (sugHoverTimer) clearTimeout(sugHoverTimer);
          sugHoverTimer = setTimeout(() => {
            sugHoverTimer = null;
            if (dmartLive.prefetchLiveProductInfo) {
              void dmartLive.prefetchLiveProductInfo(sSku);
            }
          }, 120);
        },
        { passive: true }
      );
      itemEl.addEventListener('pointerdown', () => {
        const sSku = itemEl.getAttribute('data-sku') || '';
        if (sSku && dmartLive.prefetchLiveProductInfo) void dmartLive.prefetchLiveProductInfo(sSku);
      }, { passive: true });
      itemEl.addEventListener('pointerleave', () => {
        if (sugHoverTimer) { clearTimeout(sugHoverTimer); sugHoverTimer = null; }
      }, { passive: true });
    });
  }
  function highlightSuggestion() {
    els.suggestionsBox.querySelectorAll('.suggestion-item').forEach((el: any, i: number) => {
      el.classList.toggle('active', i === activeSuggestionIndex);
      if (i === activeSuggestionIndex) el.scrollIntoView({ block: 'nearest' });
    });
    const activeMatch =
      activeSuggestionIndex >= 0 && currentSuggestions[activeSuggestionIndex]
        ? currentSuggestions[activeSuggestionIndex]
        : null;
    if (activeMatch && activeMatch.product && activeMatch.product.sku && dmartLive.prefetchLiveProductInfo) {
      void dmartLive.prefetchLiveProductInfo(activeMatch.product.sku);
    }
  }
  function closeSuggestions() {
    els.suggestionsBox.classList.remove('open');
    els.suggestionsBox.hidden = true;
    try {
      const row = document.querySelector('.search-main-row') as any;
      if (row) row.classList.remove('suggestions-open');
      const sec = document.querySelector('.search-section') as any;
      if (sec) sec.classList.remove('suggestions-active');
    } catch (_e) { /* ignore */ }
    els.searchInput.setAttribute('aria-expanded', 'false');
    currentSuggestions = [];
    activeSuggestionIndex = -1;
    try {
      window.dispatchEvent(new CustomEvent('smouha:suggestions-closed'));
    } catch (_e) { /* ignore */ }
  }
  function selectProduct(product: any) {
    try {
      if (product && product.sku && product.productId) {
        dmartAdjust.rememberProductId(product.sku, product.productId);
      }
    } catch (_e) { /* ignore */ }
    els.searchInput.value = product.sku;
    els.clearBtn.classList.add('visible');
    els.clearBtn.removeAttribute('hidden');
    renderProduct(product);
    recordSearch(product);
    autoCopyAfterSearch(product);
    suppressGhostImageTap(500);
    selectSearchAfterProduct();
  }
  /* ---------- Main search execution ---------- */
  let searchGen = 0;
  function runSearch(query: any, searchFn?: any) {
    const fn = searchFn || search.query;
    const isPelicanScan = fn === search.queryPelican;
    dismissAutoCopyToast();
    const myGen = ++searchGen;
    let result: any = fn(query);
    const q = String(query || '').trim();
    const isSkuLike = /^[0-9A-Za-z]+$/.test(q) && q.length >= 6;
    const hasLocalHit =
      result.type === 'sku' ||
      result.type === 'barcode' ||
      result.type === 'suffix' ||
      (result.type === 'dmart' && result.results && result.results.length);
    const needsLookup = isSkuLike && !hasLocalHit && result.type === 'none';
    function applySearchResult(res: SearchQueryResult | Record<string, any>) {
      if (myGen !== searchGen) return;
      els.searchStats.textContent = statsLabel(res as SearchQueryResult);
      if (res.type === 'invalid') {
        renderState('invalid');
      } else if (res.type === 'none') {
        renderState('none', query);
      } else if (res.results && res.results.length === 1) {
        closeSuggestions();
        renderProduct(res.results[0]);
        recordSearch(res.results[0]);
        autoCopyAfterSearch(res.results[0]);
        suppressGhostImageTap(500);
        selectSearchAfterProduct();
        if (isPelicanScan) returnFocusToSearch();
      } else if (res.results && res.results.length > 1) {
        closeSuggestions();
        renderState('duplicate', query, res.results.length);
        openChoiceModal(res.results);
      }
    }
    if (!needsLookup) {
      applySearchResult(result);
      return;
    }
    showSkeleton();
    (async () => {
      try {
        const wid = warehouse.getSelectedId && warehouse.getSelectedId();
        if (!wid) {
          if (els.searchStats) {
            try { els.searchStats.textContent = 'Select a warehouse to look up on DMart'; } catch (_e) { /* ignore */ }
          }
        } else if (dmartLive.lookupProductViaBridge) {
          try { if (els.searchStats) els.searchStats.textContent = 'Looking up on DMart…'; } catch (_e) { /* ignore */ }
          const look = await dmartLive.lookupProductViaBridge(q, wid, 16000);
          if (myGen !== searchGen) return;
          if (look && look.ok && look.product) {
            const bcs = Array.isArray(look.product.barcodes)
              ? look.product.barcodes.filter(Boolean).map(String)
              : [];
            const rec = {
              sku: String(look.product.sku || q),
              name: look.product.name || q,
              barcodes: bcs.length ? bcs : [String(look.product.sku || q)],
              image: look.product.image || '',
              productId: look.product.productId || null,
            };
            const product = search.registerDmartProduct
              ? search.registerDmartProduct(rec)
              : {
                  id: 'dmart:' + rec.sku,
                  sku: rec.sku,
                  name: rec.name,
                  barcodes: rec.barcodes,
                  image: rec.image,
                  fromDmart: true,
                };
            if (product && !(product as any).fromDmart) (product as any).fromDmart = true;
            result = { type: 'dmart', results: [product] };
          }
        }
      } catch (_e) { /* ignore */ }
      applySearchResult(result);
    })();
  }
  /* ---------- Choice modal ---------- */
  function openChoiceModal(products: any) {
    els.choiceModalBody.innerHTML = buildChoiceModalHtml(
      products,
      resolveProductThumb,
      resolveProductThumbFallbacks
    );
    els.choiceModalBody.querySelectorAll('.choice-item').forEach((el: any, i: number) => {
      el.addEventListener('click', () => {
        renderProduct(products[i]);
        recordSearch(products[i]);
        autoCopyAfterSearch(products[i]);
        closeChoiceModal();
      });
    });
    els.choiceModal.classList.add('open');
  }
  function closeChoiceModal() {
    const wasOpen = els.choiceModal.classList.contains('open');
    els.choiceModal.classList.remove('open');
    if (wasOpen) returnFocusToSearch();
  }
  /* ---------- Team Members modal ---------- */
  function openTeamModal(ev?: any) {
    if (!els.teamModal) return;
    els.teamModal.classList.remove('is-closing', 'from-top', 'from-bottom');
    const fromTop =
      ev &&
      ev.currentTarget &&
      (ev.currentTarget.id === 'teamRotator' ||
        (ev.currentTarget.classList && ev.currentTarget.classList.contains('team-rotator')));
    els.teamModal.classList.add(fromTop ? 'from-top' : 'from-bottom');
    els.teamModal.removeAttribute('hidden');
    void els.teamModal.offsetWidth;
    els.teamModal.classList.add('open');
  }
  function closeTeamModal() {
    if (!els.teamModal) return;
    const wasOpen = els.teamModal.classList.contains('open');
    if (!wasOpen) return;
    els.teamModal.classList.add('is-closing');
    els.teamModal.classList.remove('open');
    setTimeout(() => {
      if (els.teamModal) {
        els.teamModal.classList.remove('is-closing', 'from-top', 'from-bottom');
      }
    }, 260);
    returnFocusToSearch();
  }
  /* ---------- Image zoom ---------- */
  function initZoom() {
    image.initZoom(
      { zoomBackdrop: els.zoomBackdrop, zoomImg: els.zoomImg, zoomClose: els.zoomClose },
      () => {
        if (quickGetSettings().intensiveAutoFocus) {
          returnFocusToSearch();
        } else {
          try { els.searchInput && els.searchInput.blur(); } catch (_e) { /* ignore */ }
        }
      }
    );
    document.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        image.closeZoom();
        closeChoiceModal();
        closeTeamModal();
      }
    });
  }
  /* ---------- Recent / Favorites panels ---------- */
  function recordSearch(product: any) {
    store.addRecent(product.sku);
    renderRecent();
    try { fillInlineRecent(); } catch (_e) { /* ignore */ }
  }
  function renderRecent() {
    const skus = store.getRecent();
    const products = search.getBySkuList(skus);
    if (!els.recentList) return;
    if (!products.length) {
      els.recentList.innerHTML = '<div class="panel-empty">No recent searches yet.</div>';
    } else {
      const MAX_RECENT_RENDER = 40;
      const shown = products.slice(0, MAX_RECENT_RENDER);
      let html = shown
        .map((p: any) =>
          panelItemHtml(
            p,
            { showAvailable: true },
            resolveProductThumb,
            resolveProductThumbFallbacks
          )
        )
        .join('');
      if (products.length > MAX_RECENT_RENDER) {
        html +=
          '<div class="panel-empty">Showing latest ' +
          MAX_RECENT_RENDER +
          ' of ' +
          products.length +
          '</div>';
      }
      els.recentList.innerHTML = html;
      wirePanelItems(els.recentList, shown);
    }
    fillInlineRecent();
    try { wirePanelAccordion(); } catch (_e) { /* ignore */ }
  }
  function fillInlineRecent() {
    const col = document.getElementById('productRecentCol') as any;
    const list = document.getElementById('productRecentList') as any;
    if (!col || !list) return;
    const enabled = effectiveRecentBeside();
    document.documentElement.classList.toggle('recent-beside-barcode', enabled);
    if (!enabled) {
      col.hidden = true;
      return;
    }
    col.hidden = false;
    col.removeAttribute('hidden');
    const skus = store.getRecent().slice(0, 15);
    const products = search.getBySkuList(skus);
    if (!products.length) {
      list.innerHTML = '<div class="panel-empty recent-rail-empty">No recent scans yet</div>';
    } else {
      list.innerHTML = products
        .map((p: any) =>
          panelItemHtml(
            p,
            { showAvailable: true },
            resolveProductThumb,
            resolveProductThumbFallbacks
          )
        )
        .join('');
      wirePanelItems(list, products);
    }
    const clearBtn = document.getElementById('inlineClearRecent') as any;
    if (clearBtn && !clearBtn.dataset.wired) {
      clearBtn.dataset.wired = '1';
      clearBtn.addEventListener('click', () => {
        if (!confirm('Clear all Recent items? This cannot be undone.')) return;
        store.clearRecent();
        renderRecent();
        fillInlineRecent();
        toast('Recent searches cleared');
      });
    }
  }
  function restoreLastRecentProduct() {
    try {
      if (getLastRenderedProduct()) return;
      let sku: string | null = null;
      try {
        sku = localStorage.getItem('smouha_last_sku');
      } catch (_e) {
        sku = null;
      }
      if (!sku) {
        const skus = store.getRecent();
        if (skus && skus.length) sku = skus[0];
      }
      if (!sku) return;
      const products = search.getBySkuList([sku]);
      if (products && products[0]) {
        renderProduct(products[0]);
        return;
      }
      const skus = store.getRecent();
      if (skus && skus.length) {
        const list = search.getBySkuList(skus);
        if (list && list[0]) renderProduct(list[0]);
      }
    } catch (_e) { /* ignore */ }
  }
  function syncActiveProductFavBtnState() {
    const prod = getLastRenderedProduct();
    const btn = document.getElementById('favBtn') as HTMLElement | null;
    if (!prod || !btn) return;
    const nowFav = store.isFav(prod.sku);
    btn.classList.toggle('active', nowFav);
    btn.setAttribute('aria-pressed', String(nowFav));
    const svg = btn.querySelector('svg');
    if (svg) svg.setAttribute('fill', nowFav ? 'currentColor' : 'none');
    const lbl = btn.querySelector('.fav-pill-label');
    if (lbl) lbl.textContent = nowFav ? 'Saved in Favorites' : 'Add to Favorites';
  }
  function renderFavorites() {
    const skus = store.getFavs();
    const products = search.getBySkuList(skus);
    if (!els.favList) return;
    const favPanel = els.favList.closest('.panel') as HTMLElement | null;
    if (favPanel) {
      favPanel.classList.add('is-open');
      const h3 = favPanel.querySelector('.panel-header h3') as HTMLElement | null;
      if (h3) {
        let countBadge = h3.querySelector('.panel-count-badge') as HTMLElement | null;
        if (products.length > 0) {
          if (!countBadge) {
            countBadge = document.createElement('span');
            countBadge.className = 'panel-count-badge';
            h3.appendChild(countBadge);
          }
          countBadge.textContent = String(products.length);
          countBadge.hidden = false;
        } else if (countBadge) {
          countBadge.hidden = true;
        }
      }
    }
    if (!products.length) {
      els.favList.innerHTML = '<div class="panel-empty">Star products to save them here.</div>';
      return;
    }
    els.favList.innerHTML = products
      .map((p: any) =>
        panelItemHtml(
          p,
          { showAvailable: true, isFavorite: true },
          resolveProductThumb,
          resolveProductThumbFallbacks
        )
      )
      .join('');
    wirePanelItems(els.favList, products);
  }
  function wirePanelItems(container: any, products: any) {
    container.querySelectorAll('.panel-item').forEach((el: any, i: number) => {
      const removeFavBtn = el.querySelector('[data-remove-fav]') as HTMLElement | null;
      if (removeFavBtn) {
        removeFavBtn.addEventListener('click', (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
          const targetSku = removeFavBtn.getAttribute('data-remove-fav') || (products[i] && products[i].sku);
          if (!targetSku) return;
          if (store.isFav(targetSku)) store.toggleFav(targetSku);
          renderFavorites();
          syncActiveProductFavBtnState();
          toast('Removed from favorites');
        });
      }
      let hoverTimer: any = null;
      el.addEventListener('pointerenter', () => {
        const p = products[i];
        if (!p?.sku) return;
        if (hoverTimer) clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => { hoverTimer = null; dmartLive.prefetchLiveProductInfo?.(p.sku); }, 120);
      }, { passive: true });
      el.addEventListener('pointerdown', () => {
        const p = products[i];
        if (p?.sku && dmartLive.prefetchLiveProductInfo) void dmartLive.prefetchLiveProductInfo(p.sku);
      }, { passive: true });
      el.addEventListener('pointerleave', () => {
        if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
      }, { passive: true });
      el.addEventListener('click', (ev: MouseEvent) => {
        if ((ev.target as HTMLElement | null)?.closest('[data-remove-fav]')) return;
        if (hoverTimer) {
          clearTimeout(hoverTimer);
          hoverTimer = null;
        }
        const p = products[i];
        if (!p) return;
        els.searchInput.value = p.sku;
        els.clearBtn.classList.add('visible');
        els.clearBtn.removeAttribute('hidden');
        renderProduct(p);
        store.addRecent(p.sku);
        renderRecent();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }
  function wirePanelAccordion() {
    const row = document.querySelector('.panels-row') as any;
    if (!row) return;
    const panels = [...row.querySelectorAll('.panel')];
    if (!panels.length) return;
    if (!row.dataset.accordionWired) {
      panels.forEach((p: any) => {
        p.classList.add('is-open');
      });
    }
    if (row.dataset.accordionWired) return;
    row.dataset.accordionWired = '1';
    panels.forEach((p: any) => {
      const head = p.querySelector('.panel-header') as any;
      if (!head) return;
      head.addEventListener('click', (e: MouseEvent) => {
        if ((e.target as any)?.closest('.panel-clear')) return;
        if (!window.matchMedia('(max-width: 720px)').matches) return;
        const open = p.classList.contains('is-open');
        if (open) p.classList.remove('is-open');
        else p.classList.add('is-open');
      });
    });
  }
  function preloadRecentImages() {
    const skus = store.getRecent().slice(0, 20);
    const products = search.getBySkuList(skus);
    image.preloadImages(products, 20);
  }
  function initPanels() {
    wirePanelAccordion();
    renderRecent();
    renderFavorites();

    els.clearRecent.addEventListener('click', () => {
      if (!confirm('Clear all Recent items? This cannot be undone.')) return;
      store.clearRecent();
      renderRecent();
      toast('Recent searches cleared');
    });
    els.clearFavs.addEventListener('click', () => {
      if (!confirm('Clear all Favorites? This cannot be undone.')) return;
      store.clearFavs();
      renderFavorites();
      syncActiveProductFavBtnState();
      toast('Favorites cleared');
    });
  }
  function loadSettingsModule() {
    activateDeferredStylesheet();
    if (!settingsModPromise) settingsModPromise = import('./settings.js').catch((e: any) => { settingsModPromise = null; throw e; });
    return settingsModPromise;
  }
  function initSettingsTrigger() {
    const btn = els.settingsBtn || document.getElementById('settingsBtn');
    if (!btn) return;
    let initialized = false;
    let opening = false;
    btn.addEventListener('click', async (ev: Event) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (opening) return;
      opening = true;
      try {
        const settingsStatic = await loadSettingsModule();
        const panel = els.settingsPanel || document.getElementById('settingsPanel');
        const closeBtn = els.settingsClose || document.getElementById('settingsClose');
        const backdrop = els.settingsBackdrop || document.getElementById('settingsBackdrop');
        if (!initialized) {
          settingsStatic.initSettingsPanel(
            { panel, openBtn: null, closeBtn, backdrop },
            {
              onForceUpdateResult: (r: Record<string, any>) =>
                toast(
                  r.ok
                    ? 'Database Updated Successfully'
                    : 'Update failed — check your connection'
                ),
            }
          );
          initialized = true;
        }
        settingsStatic.openPanel();
      } catch (err) {
        console.error('[settings] open failed', err);
        try { toast('Settings failed to open', 'error'); } catch (_e) { /* ignore */ }
      } finally {
        opening = false;
      }
    });
    const bd = els.settingsBackdrop || document.getElementById('settingsBackdrop');
    if (bd) {
      bd.addEventListener('click', (e: MouseEvent) => {
        if (e.target === bd) returnFocusToSearch();
      });
    }
    window.addEventListener('smouha:recent-layout', () => {
      try { fillInlineRecent(); } catch (_e) { /* ignore */ }
    });
    window.addEventListener('smouha:last-available', () => {
      try { fillInlineRecent(); } catch (_e) { /* ignore */ }
      try { renderRecent(); } catch (_e) { /* ignore */ }
      try { renderFavorites(); } catch (_e) { /* ignore */ }
      try { renderProductShelfStrip(); } catch (_e) { /* ignore */ }
    });
    window.addEventListener('smouha:settings-barcode', () => {
      try {
        if (cycleCountMod && cycleCountMod.refreshVisibleCycleBarcodes) {
          cycleCountMod.refreshVisibleCycleBarcodes();
        }
      } catch (_e) { /* ignore */ }
      const lastProd = getLastRenderedProduct();
      if (!lastProd) return;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => refreshPrimaryBarcode(lastProd));
      });
    });
  }
  let _scanAudioCtx: any = null;
  function playScanBeep() {
    try {
      const AC = (window as any).AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!_scanAudioCtx) _scanAudioCtx = new AC();
      const ctx = _scanAudioCtx;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 980;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.14);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.15);
    } catch (_e) { /* ignore */ }
  }
  function playScanFeedback() {
    try { if (quickGetSettings().scanSound) playScanBeep(); } catch (_e) { /* ignore */ }
    try { if (navigator.vibrate) navigator.vibrate([30, 40, 30]); } catch (_e) { /* ignore */ }
  }
  function searchFromExternalInput(code: string) {
    try {
      if (cycleCountMod && cycleCountMod.isCycleViewOpen && cycleCountMod.isCycleViewOpen()) {
        cycleCountMod.handleExternalScanInCycle(code);
        return;
      }
    } catch (_e) { /* ignore */ }
    playScanFeedback();
    els.searchInput.value = code;
    els.clearBtn.classList.toggle('visible', code.length > 0);
    closeSuggestions();
    runSearch(code, search.queryPelican);
  }
  function init() {
    cacheEls();
    configureProductCard({
      getResultArea: () => els.resultArea,
      getSearchInput: () => els.searchInput,
      toast,
      renderFavorites,
      fillInlineRecent,
      closeSuggestions,
    });
    try {
      ensureFloatingFormatSwitch();
    } catch (e) {
      console.warn('fmt switch', e);
    }
    const unlockAudio = () => {
      try {
        if (!_scanAudioCtx) {
          const AC = (window as any).AudioContext || window.webkitAudioContext;
          if (AC) _scanAudioCtx = new AC();
        }
        if (_scanAudioCtx && _scanAudioCtx.state === 'suspended') _scanAudioCtx.resume();
      } catch (_e) { /* ignore */ }
      document.removeEventListener('pointerdown', unlockAudio, true);
    };
    document.addEventListener('pointerdown', unlockAudio, true);
    quickApplyGlobalModes();
    try { initCrossTabSync(); } catch (_e) { /* ignore */ }
    initTheme();
    initSearch();
    initZoom();
    initPanels();
    initSettingsTrigger();
    els.choiceModalClose.addEventListener('click', closeChoiceModal);
    els.choiceModal.addEventListener('click', (e: MouseEvent) => {
      if (e.target === els.choiceModal) closeChoiceModal();
    });
    els.teamLinkBtn.addEventListener('click', openTeamModal);
    (() => {
      const rot = (document.querySelector('.team-rotator') ||
        document.getElementById('teamRotator')) as any;
      if (!rot) return;
      rot.setAttribute('role', 'button');
      rot.setAttribute('tabindex', '0');
      rot.setAttribute('title', 'Open team list');
      const open = (e?: any) => {
        try {
          if (
            window.__smouhaIgnoreTapUntil &&
            Date.now() < window.__smouhaIgnoreTapUntil
          ) {
            return;
          }
          if (els.suggestionsBox && els.suggestionsBox.classList.contains('open')) return;
          if (document.querySelector('.search-main-row.suggestions-open')) return;
          if (e) {
            e.preventDefault();
            e.stopPropagation();
          }
          openTeamModal({ currentTarget: rot });
        } catch (_err) { /* ignore */ }
      };
      rot.addEventListener('click', open, true);
      rot.addEventListener('pointerup', (e: PointerEvent) => {
          if (els.suggestionsBox && els.suggestionsBox.classList.contains('open')) {
            e.preventDefault();
            e.stopPropagation();
          }
        },
        true
      );
      rot.addEventListener('keydown', (e: KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
    })();
    els.teamModalClose.addEventListener('click', closeTeamModal);
    els.teamModal.addEventListener('click', (e: MouseEvent) => {
      if (e.target === els.teamModal) closeTeamModal();
    });
    const loadCycleCountModule = (openImmediately = false) => {
      activateDeferredStylesheet();
      if (cycleCountMod) return Promise.resolve(cycleCountMod);
      if (!cycleCountPromise) {
        cycleCountPromise = import('./cycleCount.js')
          .then((mod: any) => {
            cycleCountMod = mod;
            mod.initCycleCount({
              toast,
              playScanFeedback,
              openImmediately,
              openInPicker: (sku: string, prodMeta: any) => {
                const s = String(sku || '').trim();
                if (!s) return;
                const bcs = prodMeta && Array.isArray(prodMeta.barcodes) && prodMeta.barcodes.length ? prodMeta.barcodes : [s];
                if (prodMeta && search.registerDmartProduct) {
                  try { search.registerDmartProduct({ sku: s, name: prodMeta.name || s, barcodes: bcs, image: prodMeta.imageUrl || '' }); } catch (_e) {}
                }
                if (prodMeta && prodMeta.imageUrl && search.setDmartImage) { try { search.setDmartImage(s, prodMeta.imageUrl); } catch (_e) {} }
                if (prodMeta && prodMeta.id && dmartAdjust?.rememberProductId) { try { dmartAdjust.rememberProductId(s, prodMeta.id); } catch (_e) {} }
                els.searchInput.value = s;
                els.clearBtn.classList.add('visible');
                els.clearBtn.removeAttribute('hidden');
                const found = search.getBySkuList ? search.getBySkuList([s]) : [];
                if (found && found[0]) { renderProduct(found[0]); recordSearch(found[0]); }
                else if (prodMeta) {
                  const synthetic = { sku: s, name: prodMeta.name || s, barcodes: bcs, image: prodMeta.imageUrl || '', fromDmart: true };
                  renderProduct(synthetic); recordSearch(synthetic);
                } else { runSearch(s); }
                window.scrollTo({ top: 0, behavior: 'smooth' });
              },
            });
            return mod;
          })
          .catch((e: any) => {
            cycleCountPromise = null;
            console.warn('[cycleCount] init failed', e);
            throw e;
          });
      }
      return cycleCountPromise;
    };
    document.getElementById('cycleCountBtn')?.addEventListener('click', (e: MouseEvent) => {
      if (cycleCountMod) return;
      e.preventDefault();
      loadCycleCountModule(true).catch(() => {});
    });
    if (window.location.hash?.startsWith('#/cycle')) loadCycleCountModule(false).catch(() => {});
    window.addEventListener('smouha:prewarm-cycle', () => { loadCycleCountModule(false).catch(() => {}); });
    window.addEventListener('smouha:cycle-refresh-barcodes', () => {
      try { cycleCountMod?.refreshVisibleCycleBarcodes?.(); } catch (_e) { /* ignore */ }
    });
    document.getElementById('smartScanBtn')?.addEventListener('click', () => {
      if (smartScanMod) return;
      if (!smartScanPromise) {
        smartScanPromise = import('./smartScan.js')
          .then((mod: any) => {
            smartScanMod = mod.createSmartScan({ searchFromExternalInput: (code: string) => ui.searchFromExternalInput(code) });
            smartScanMod.init();
            return smartScanMod;
          })
          .catch((e: any) => { smartScanPromise = null; throw e; });
      }
      smartScanPromise.then((inst: any) => inst.open()).catch(() => {});
    });
    renderEmptyState();
    try {
      window.addEventListener('smouha:hub-product-image', (ev: any) => {
        try { handleHubProductImage(ev && ev.detail); } catch (_e) { /* ignore */ }
      });
      window.addEventListener('smouha:dmart-product-id', (ev: any) => {
        try {
          const d = ev && ev.detail;
          if (!d || !d.sku || !d.productId) return;
          if (dmartAdjust && dmartAdjust.rememberProductId) {
            dmartAdjust.rememberProductId(String(d.sku), String(d.productId), d.warehouseId);
          }
        } catch (_e) { /* ignore */ }
      });
    } catch (_e) { /* ignore */ }
  }
  function onDataReady() {
    els.searchInput.classList.remove('loading');
    els.searchInput.disabled = false;
    els.searchInput.placeholder =
      els.searchInput.dataset.originalPlaceholder || 'Search SKU or Last 6 digits...';
    if (els.searchSpinner) {
      els.searchSpinner.hidden = true;
      els.searchSpinner.setAttribute('hidden', '');
    }
    if (els.searchIcon) {
      els.searchIcon.hidden = false;
      els.searchIcon.removeAttribute('hidden');
    }
    renderRecent();
    renderFavorites();
    if (shouldAutoFocus()) {
      els.searchInput.focus();
      els.searchInput.classList.add('ready-flash');
      setTimeout(() => els.searchInput.classList.remove('ready-flash'), 350);
    }
    const runDeferredReadyTasks = () => {
      try {
        if (quickGetSettings().qrCode && !quickGetSettings().performanceMode) ensureQrLibraryLoaded().catch(() => {});
      } catch (_e) { /* ignore */ }
      try { preloadRecentImages(); } catch (_e) { /* ignore */ }
      try { restoreLastRecentProduct(); } catch (_e) { /* ignore */ }
      setTimeout(() => {
        const warm = () => {
          if (!settingsModPromise) settingsModPromise = import('./settings.js').catch(() => null);
          import('./dmartActivity.js').catch(() => {});
          window.dispatchEvent(new CustomEvent('smouha:prewarm-cycle'));
        };
        if (typeof requestIdleCallback === 'function') requestIdleCallback(warm, { timeout: 3000 });
        else warm();
      }, 2500);
    };
    try {
      if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(runDeferredReadyTasks, { timeout: 1500 });
      } else {
        setTimeout(runDeferredReadyTasks, 0);
      }
    } catch (_e) {
      setTimeout(runDeferredReadyTasks, 0);
    }
  }
  function setLoadingState() {
    els.searchInput.dataset.originalPlaceholder = els.searchInput.placeholder;
    els.searchInput.classList.add('loading');
    els.searchInput.disabled = true;
    els.searchInput.placeholder = 'Loading products...';
    if (els.searchSpinner) {
      els.searchSpinner.hidden = false;
      els.searchSpinner.removeAttribute('hidden');
    }
    if (els.searchIcon) {
      els.searchIcon.hidden = true;
      els.searchIcon.setAttribute('hidden', '');
    }
  }
  window.addEventListener('resize', () => {
    try {
      quickApplyGlobalModes();
      fillInlineRecent();
    } catch (_e) { /* ignore */ }
  });
  return {
    init,
    setLoadingState,
    onDataReady,
    toast,
    renderRecent,
    renderFavorites,
    searchFromExternalInput,
  };
})();
/* ============================================================================
   BOOTSTRAP
   ============================================================================ */
function bootSmouhaApp() {
  if (window.__smouhaBooted) return;
  window.__smouhaBooted = true;
  ui.init();
  ui.setLoadingState();
  let __dataReadyOnce = false;
  const __origOnDataReady = ui.onDataReady.bind(ui);
  ui.onDataReady = function () {
    if (__dataReadyOnce) return;
    __dataReadyOnce = true;
    try {
      __origOnDataReady();
    } catch (e) {
      console.error('[boot] onDataReady', e);
    }
  };
  setTimeout(() => {
    if (!__dataReadyOnce) {
      console.warn('[boot] catalog load timeout — forcing UI ready');
      try { ui.onDataReady(); } catch (_e) { /* ignore */ }
      try {
        ui.toast('Catalog slow — search enabled (retry Force Update if empty)', 'error');
      } catch (_e) { /* ignore */ }
    }
  }, 10000);
  const whMount = document.getElementById('warehouseSelectorMount') as any;
  warehouse
    .init(whMount)
    .then(() => {
      warehouse.setDisplayMode(
        effectiveWarehouseDisplay() === 'friendly' ? 'friendly' : 'original'
      );
      warehouse.onChange((wh: any) => {
        try {
          image.clearInFlightBridgeLookups(wh && wh.id);
          dmartLive.invalidateCache(wh && wh.id);
          const card = document.getElementById('dmartLiveCard') as any;
          if (card && card.dataset.sku) {
            dmartLive.requestLiveForProduct(card.dataset.sku);
          }
          const lastProd = getLastRenderedProduct();
          if (lastProd && card && String(lastProd.sku) === String(card.dataset.sku)) {
            enrichProductImageFromDmart(lastProd);
          }
        } catch (_e) { /* ignore */ }
      });
    })
    .catch((err: Record<string, any>) => console.error('[warehouse] init failed', err));
  try { requestAnimationFrame(() => requestAnimationFrame(activateDeferredStylesheet)); } catch (_e) { activateDeferredStylesheet(); }
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    if ((window as any).__smouhaActivityInit || e.ctrlKey || e.metaKey || e.altKey) return;
    const adjModal = document.getElementById('dmartAdjustModal') as any;
    if (adjModal && !adjModal.hidden && adjModal.classList.contains('is-open')) return;
    const t = e.target as any;
    const tag = t && t.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (tag === 'INPUT' && (t.id !== 'searchInput' || (t.value && !(t.selectionStart === 0 && t.selectionEnd === t.value.length)))) return;
    const btnId = (e.key === 'i' || e.key === 'I') ? 'productInfoBtn' : (e.key === 'm' || e.key === 'M') ? 'productMovementsBtn' : '';
    const btn = btnId ? (document.getElementById(btnId) as any) : null;
    if (btn) { e.preventDefault(); btn.click(); }
  });
  try {
    if (dmartAdjust.bindAdjustKeyboardShortcuts) dmartAdjust.bindAdjustKeyboardShortcuts();
  } catch (_e) { /* ignore */ }
  try { if (dmartLive.startBridgeWatchdog) dmartLive.startBridgeWatchdog(); } catch (_e) { /* ignore */ }
  updater
    .loadInitial()
    .then((result: Record<string, any>) => {
      ui.onDataReady();
      if (result && result.updated && result.source === 'network') {
        ui.toast('Database Updated Successfully');
      }
      const versionEl = document.getElementById('appVersionLine') as any;
      if (versionEl) {
        const v: any = updater.getLastVersionInfo() || {};
        const countText = ' · ' + search.count().toLocaleString() + ' Products';
        versionEl.textContent =
          (v.version ? 'v' + v.version : 'v5.3.0') +
          (v.build != null ? ' (build ' + v.build + ')' : ' (build 218)') +
          countText;
      }
    })
    .catch((err: Record<string, any>) => {
      console.error('[updater] loadInitial failed', err);
      try { ui.onDataReady(); } catch (_e) { /* ignore */ }
      try { ui.toast('Could not load catalog — check connection', 'error'); } catch (_e) { /* ignore */ }
    });
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootSmouhaApp, { once: true });
} else {
  bootSmouhaApp();
}
window.addEventListener('smouha:clear-dmart-cache', () => {
  try {
    if (search.clearDmartCache) search.clearDmartCache();
    alert('DMart cache cleared.');
  } catch (_e) {
    alert('Could not clear DMart cache.');
  }
});
window.addEventListener('smouha:db-updated', (ev: any) => {
  try {
    const n = ev && ev.detail && ev.detail.count;
    if (typeof ui !== 'undefined' && ui.toast) {
      ui.toast(
        n ? 'Catalog updated · ' + Number(n).toLocaleString() + ' products' : 'Catalog updated'
      );
    }
  } catch (_e) { /* ignore */ }
});
window.addEventListener('smouha:db-update-failed', (ev: any) => {
  try {
    const msg =
      ev && ev.detail && ev.detail.message
        ? ev.detail.message
        : 'Background catalog update failed';
    if (typeof ui !== 'undefined' && ui.toast) {
      ui.toast(msg + ' — data may be outdated', 'error');
    } else {
      alert(msg + ' — data may be outdated');
    }
  } catch (_e) { /* ignore */ }
});
wireCatalogAndSessionUi();

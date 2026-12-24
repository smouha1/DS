import type { CatalogProduct, SearchQueryResult, SuggestionMatch } from './types/contracts.js';
/* ============================================================================
   searchSuggestions.ts — Search Suggestions, Choice Modal, Panel Row Builders
   & Visibility-Gated Team Rotator
   ----------------------------------------------------------------------------
   Extracted from app.ts in Phase 1 (Build 203 Code Hygiene).
   - Pure HTML builders for suggestions dropdown, choice modal, and panel items.
   - Visibility-gated typewriter loop for `#teamRotator` so backgrounded tabs
     consume zero timer wakeups during 12+ hour warehouse shifts.
   ============================================================================ */

import * as search from './search.js';
import { store } from './appStore.js';
import { escapeHtml, escapeAttr } from './utils.js';

export function statsLabel(result: SearchQueryResult | null | undefined): string {
  if (!result || result.type === 'empty' || result.type === 'invalid') return '';
  const n = Array.isArray(result.results) ? result.results.length : 0;
  if (n === 0) return '';
  if (n === 1) return '1 product found';
  return `${n} products found — please choose one`;
}

export function buildSuggestionsHtml(
  matches: SuggestionMatch[] | null | undefined,
  query: string,
  resolveThumb: (p: CatalogProduct) => string,
  resolveFallbacks: (p: CatalogProduct) => string
): string {
  if (!matches || !matches.length) {
    return `<div class="suggestion-empty">No matches for "${escapeHtml(query)}"</div>`;
  }
  const qStr = String(query || '');
  const suffixNeedle = qStr.length >= 6 ? qStr.slice(-6) : qStr;
  return matches
    .map((m: SuggestionMatch, i: number) => {
      const p = m.product;
      const isSkuTier = m.matchField === 'sku-exact' || m.matchField === 'sku-prefix';
      const isBarcodeTier =
        m.matchField === 'barcode-exact' ||
        m.matchField === 'barcode-prefix' ||
        m.matchField === 'barcode-suffix';
      const nameHtml =
        m.matchField === 'name'
          ? search.highlightMatch(p.name, qStr, escapeHtml)
          : escapeHtml(p.name);
      const skuHtml = isSkuTier
        ? search.highlightMatch(p.sku, qStr, escapeHtml)
        : escapeHtml(p.sku);
      const bcDisplay = (p.barcodes && p.barcodes[0]) || '—';
      const bcNeedle = m.matchField === 'barcode-suffix' ? suffixNeedle : qStr;
      const bcHtml = isBarcodeTier
        ? search.highlightMatch(bcDisplay, bcNeedle, escapeHtml)
        : escapeHtml(bcDisplay);
      return `
      <div class="suggestion-item" data-idx="${i}" data-sku="${escapeAttr(p.sku)}" role="option" tabindex="-1">
        <img class="suggestion-thumb" src="${escapeAttr(resolveThumb(p))}" data-fallbacks="${escapeAttr(resolveFallbacks(p))}" alt="" loading="lazy" decoding="async">
        <div class="suggestion-text">
          <div class="suggestion-name">${nameHtml}</div>
          <div class="suggestion-sub">SKU ${skuHtml} &middot; ${bcHtml}</div>
        </div>
      </div>
    `;
    })
    .join('');
}

export function buildChoiceModalHtml(
  products: CatalogProduct[] | null | undefined,
  resolveThumb: (p: CatalogProduct) => string,
  resolveFallbacks: (p: CatalogProduct) => string,
  matchQuery?: string
): string {
  if (!Array.isArray(products)) return '';
  const q = String(matchQuery || '').trim();
  const showBadges = products.length > 1 && /^[0-9A-Za-z]{4,}$/.test(q);
  const suf = q.length >= 6 ? q.slice(-6) : q;
  return products
    .map((p: CatalogProduct, i: number) => {
      let badgeHtml = '';
      if (showBadges) {
        const isSku = String(p.sku) === q;
        const isBc = Array.isArray(p.barcodes) && p.barcodes.some((bc: string) => String(bc).endsWith(suf));
        if (isSku) badgeHtml += '<span class="match-badge match-badge-sku">SKU</span>';
        if (isBc) badgeHtml += `<span class="match-badge match-badge-barcode">Barcode …${escapeHtml(suf)}</span>`;
      }
      return `
      <div class="choice-item" data-idx="${i}">
        <img class="choice-thumb" src="${escapeAttr(resolveThumb(p))}" data-fallbacks="${escapeAttr(resolveFallbacks(p))}" alt="" loading="lazy" decoding="async">
        <div class="choice-info">
          <div class="choice-name">${escapeHtml(p.name)}</div>
          <div class="choice-sub">${badgeHtml}SKU ${escapeHtml(p.sku)} · ${escapeHtml((p.barcodes || []).join(', '))}</div>
        </div>
      </div>
    `;
    })
    .join('');
}

export function panelItemHtml(
  p: CatalogProduct,
  opts: { showAvailable?: boolean; isFavorite?: boolean } | null | undefined,
  resolveThumb: (prod: CatalogProduct) => string,
  resolveFallbacks: (prod: CatalogProduct) => string
): string {
  const thumb = resolveThumb(p);
  const thumbFallbacks = resolveFallbacks(p);
  const showAvail = !opts || opts.showAvailable !== false;
  const isFavItem = Boolean(opts && opts.isFavorite);
  if (showAvail) {
    let meta: { available?: number | null; fromLive?: boolean } | null = null;
    try {
      meta =
        typeof store.getLastAvailableMeta === 'function'
          ? store.getLastAvailableMeta(p.sku)
          : null;
    } catch (_e) {
      meta = null;
    }
    if (!meta && typeof store.getLastAvailable === 'function') {
      try {
        const q = store.getLastAvailable(p.sku);
        if (q != null) meta = { available: q, fromLive: false };
      } catch (_e) { /* ignore */ }
    }
    const has = meta && Number.isFinite(Number(meta.available));
    const n = has ? Number(meta.available) : null;
    const cls = has ? ((n as number) > 0 ? 'is-positive' : 'is-zero') : 'is-unknown';
    const label = has ? String(n) : '—';
    const liveBadge =
      meta && meta.fromLive
        ? '<span class="recent-rail-live" title="From DMart live">DMart</span>'
        : '';
    let recentUserBadge = '';
    try {
      const m = JSON.parse(localStorage.getItem('smouha_recent_users') || '{}');
      if (m[p.sku]) {
        recentUserBadge = '<span class="recent-rail-live">' + escapeHtml(m[p.sku]) + '</span>';
      }
    } catch (_e) {
      recentUserBadge = '';
    }
    const removeFavBtnHtml = isFavItem
      ? `<button type="button" class="panel-fav-remove" data-remove-fav="${escapeAttr(p.sku)}" title="Remove SKU ${escapeAttr(p.sku)} from Favorites" aria-label="Remove from Favorites">&times;</button>`
      : '';
    return `
      <div class="panel-item recent-rail-item${isFavItem ? ' is-fav-item' : ''}" data-sku="${escapeAttr(p.sku)}">
        <img class="panel-thumb recent-rail-thumb" src="${escapeAttr(thumb)}" data-fallbacks="${escapeAttr(thumbFallbacks)}" alt="" loading="lazy" decoding="async">
        <div class="panel-text recent-rail-body">
          <div class="panel-name recent-rail-name" title="${escapeAttr(p.name)}">${escapeHtml(p.name)}</div>
          <div class="panel-sub recent-rail-meta">
            <span class="recent-rail-sku">${escapeHtml(p.sku)}</span>
            ${liveBadge}
            ${recentUserBadge}
          </div>
        </div>
        <span class="panel-qty recent-rail-qty ${cls}" title="Last Available">${label}</span>
        ${removeFavBtnHtml}
      </div>`;
  }
  return `
      <div class="panel-item" data-sku="${escapeAttr(p.sku)}">
        <img class="panel-thumb" src="${escapeAttr(thumb)}" data-fallbacks="${escapeAttr(thumbFallbacks)}" alt="" loading="lazy" decoding="async">
        <div class="panel-text">
          <div class="panel-name" title="${escapeAttr(p.name)}">${escapeHtml(p.name)}</div>
          <div class="panel-sub">SKU ${escapeHtml(p.sku)}</div>
        </div>
      </div>`;
}

export function initTeamRotator(): void {
  const el = document.getElementById('teamRotatorText') as HTMLElement | null;
  const root = document.getElementById('teamRotator') as HTMLElement | null;
  const cursor = root ? (root.querySelector('.team-rotator-cursor') as HTMLElement | null) : null;
  if (!el || !root) return;

  function toTitleCase(str: string): string {
    return String(str).replace(
      /\w\S*/g,
      (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
    );
  }

  function readTeamPhrases(): string[] {
    const leaders: string[] = [];
    const members: string[] = [];
    const seen = new Set<string>();
    document.querySelectorAll('.team-leader').forEach((node: Element) => {
      const name = ((node.querySelector('.team-leader-name') as HTMLElement | null)?.textContent || '').trim();
      const role = ((node.querySelector('.team-leader-role') as HTMLElement | null)?.textContent || '').trim();
      if (!name) return;
      const phrase = role ? toTitleCase(name) + ' — ' + toTitleCase(role) : toTitleCase(name);
      const key = phrase.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        leaders.push(phrase);
      }
    });
    document.querySelectorAll('.team-members-list li').forEach((li: Element) => {
      const name = (li.textContent || '').trim();
      if (!name) return;
      const phrase = toTitleCase(name);
      const key = phrase.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        members.push(phrase);
      }
    });
    const special1 =
      'Special Thanks to Tarek Ali Abdallah 👌 for his invaluable support and creative contributions.';
    const special2 = 'Thanks Tarek ✋';
    const out: string[] = [];
    out.push(...leaders.slice(0, 3));
    out.push(special1);
    out.push(special2);
    leaders.slice(3).forEach((p: string) => {
      if (!/tarek ali abdallah/i.test(p)) out.push(p);
    });
    members.forEach((p: string) => {
      if (!/tarek ali abdallah/i.test(p)) out.push(p);
    });
    return out.length ? out : ['Talabat Mart Smouha Team'];
  }

  if (document.documentElement.classList.contains('performance-mode')) {
    el.textContent = 'Talabat Mart Smouha Team';
    if (cursor) cursor.hidden = true;
    return;
  }

  let phrases = readTeamPhrases();
  let idx = 0;
  let charIdx = 0;
  let deleting = false;
  let pause = 0;
  let tickTimer: ReturnType<typeof setTimeout> | null = null;
  const TYPE_MS = 55;
  const TYPE_MS_ASHRAF = 95;
  const DELETE_MS = 32;
  const DELETE_MS_ASHRAF = 48;
  const HOLD_MS = 1600;
  const HOLD_MS_ASHRAF = 9000;
  const GAP_MS = 350;

  function isInstantClear(i: number): boolean {
    const p = phrases[i];
    return Boolean(p && p.startsWith('Special Thanks to Tarek'));
  }

  function scheduleNext(ms: number): void {
    if (tickTimer) clearTimeout(tickTimer);
    if (document.visibilityState === 'hidden') {
      tickTimer = null;
      return;
    }
    tickTimer = setTimeout(tick, ms);
  }

  function tick(): void {
    tickTimer = null;
    if (document.visibilityState === 'hidden') return;
    if (document.documentElement.classList.contains('performance-mode')) {
      el!.textContent = 'Talabat Mart Smouha Team';
      if (cursor) cursor.hidden = true;
      return;
    }
    if (!phrases.length) phrases = readTeamPhrases();
    const full = phrases[idx % phrases.length] || '';
    if (pause > 0) {
      pause -= 1;
      scheduleNext(TYPE_MS);
      return;
    }
    if (!deleting) {
      charIdx += 1;
      el!.textContent = full.slice(0, charIdx);
      if (root) root.classList.toggle('is-ashraf', /ashraf\s+amin/i.test(full));
      if (charIdx >= full.length) {
        const ash = /ashraf\s+amin/i.test(full);
        const hold = ash ? HOLD_MS_ASHRAF : HOLD_MS;
        const tBase = ash ? TYPE_MS_ASHRAF : TYPE_MS;
        if (isInstantClear(idx % phrases.length)) {
          pause = Math.round(hold / tBase);
          deleting = true;
          el!.dataset.instant = '1';
        } else {
          deleting = true;
          pause = Math.round(hold / tBase);
          el!.dataset.instant = '0';
        }
      }
      const isAshraf = /ashraf\s+amin/i.test(full);
      scheduleNext(isAshraf ? TYPE_MS_ASHRAF : TYPE_MS);
    } else {
      if (el!.dataset.instant === '1') {
        el!.textContent = '';
        charIdx = 0;
        deleting = false;
        el!.dataset.instant = '0';
        idx = (idx + 1) % Math.max(1, phrases.length);
        pause = Math.round(GAP_MS / TYPE_MS);
        scheduleNext(TYPE_MS);
        return;
      }
      charIdx -= 1;
      el!.textContent = full.slice(0, Math.max(0, charIdx));
      if (charIdx <= 0) {
        deleting = false;
        idx = (idx + 1) % Math.max(1, phrases.length);
        pause = Math.round(GAP_MS / TYPE_MS);
      }
      const isAshrafDel = /ashraf\s+amin/i.test(full);
      scheduleNext(isAshrafDel ? DELETE_MS_ASHRAF : DELETE_MS);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !tickTimer) {
      scheduleNext(TYPE_MS);
    } else if (document.visibilityState === 'hidden' && tickTimer) {
      clearTimeout(tickTimer);
      tickTimer = null;
    }
  });

  tick();
}

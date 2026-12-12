/* ============================================================================
   barcode.js — MODULE: barcodeParser + Code128/QR generation
   ------------------------------------------------------------------------
   Isolated, format-agnostic barcode parsing and rendering. Never duplicate
   barcode-splitting or JsBarcode-calling logic anywhere else in the app —
   always go through this module.
   ============================================================================ */

const DELIMS = /[,;|/+\s]+/;

/** Splits a raw barcode field into a clean array of individual barcodes. */
export function parse(raw: any): string[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    const str = raw.trim();
    if (!str) return [];
    // Fast path for single clean alphanumeric barcode token (~92% of catalog)
    if (str.length >= 4 && str.length <= 32 && /^[0-9A-Za-z]+$/.test(str)) {
      return [str];
    }
    if (str.startsWith('[') && str.endsWith(']')) {
      try {
        const parsed = JSON.parse(str);
        if (Array.isArray(parsed)) return parse(parsed);
      } catch (_e) { /* ignore */ }
    }
    const tokens = str.replace(/[\[\]"']/g, ' ').split(DELIMS);
    const out: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i].trim();
      if (t && isValid(t) && !out.includes(t)) out.push(t);
    }
    return out;
  }
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (let i = 0; i < raw.length; i++) {
      const sub = parse(raw[i]);
      for (let j = 0; j < sub.length; j++) {
        if (!out.includes(sub[j])) out.push(sub[j]);
      }
    }
    return out;
  }
  return parse(String(raw));
}


/**
 * Talabat darkstores image URL from primary barcode (first token).
 * Spec: GTIN-14 starting with "0" → strip only the first zero for the path.
 * Does NOT mutate the stored barcode field.
 */
export function imageUrlFromBarcodes(barcodesOrRaw: any) {
  let primary = '';
  if (Array.isArray(barcodesOrRaw)) {
    for (let i = 0; i < barcodesOrRaw.length; i++) {
      const s = typeof barcodesOrRaw[i] === 'string' ? barcodesOrRaw[i].trim() : String(barcodesOrRaw[i] || '').trim();
      if (s) {
        primary = s;
        break;
      }
    }
  } else {
    const list = parse(barcodesOrRaw);
    if (list.length) primary = list[0];
  }
  if (!primary) return '';
  if (primary.length === 14 && primary.charCodeAt(0) === 48 && /^\d{14}$/.test(primary)) {
    primary = primary.slice(1);
  }
  return 'https://talabat.dhmedia.io/image/darkstores-eg/EGY_' + primary + '.JPG';
}

/** Basic validity check: alphanumeric, reasonable length for retail barcodes. */
function isValid(code: string) {
  if (!/^[0-9A-Za-z]+$/.test(code)) return false;
  if (code.length < 4 || code.length > 32) return false;
  return true;
}

/** Returns true if `code` matches the end (last N digits) of `full`. */
export function matchesSuffix(full: any, code: any, n: any = 6) {
  if (full.length < n) return full === code;
  return full.slice(-n) === code;
}

// Generated-SVG cache, keyed by barcode value — avoids re-running JsBarcode's
// encode+draw for a barcode we've already rendered this session (common when
// re-searching the same SKU repeatedly during a shift).
const barcodeSvgCache = new Map<string, any>();

export function setBoundedCacheEntry(map: Map<any, any>, key: any, value: any, max: any = 500) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= max) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, value);
}

/** Renders a Code128 barcode into `svgEl` for the given value, using the
 *  cache when possible. Returns true on success, false if it could not be
 *  rendered (invalid barcode / library missing) — the caller decides what
 *  fallback UI to show. */
export function renderCode128(svgEl: any, value: any) {
  if (!value || !svgEl) return false;
  const raw = String(value).trim();
  if (!raw) return false;

  // Prefer real JsBarcode when available
  const draw = () => {
    const large = typeof document !== 'undefined'
      && document.documentElement.classList.contains('large-barcode');
    const cacheKey = (large ? 'L:' : 'N:') + raw;
    const barW = large ? 2.5 : 1.8;
    const barH = large ? 110 : 64;
    const margin = large ? 6 : 4;

    // Always reset node so stale QR/noise markup cannot stick
    try {
      while (svgEl.firstChild) svgEl.removeChild(svgEl.firstChild);
      svgEl.removeAttribute('viewBox');
      svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svgEl.setAttribute('role', 'img');
      svgEl.setAttribute('aria-label', 'Barcode ' + raw);
      if (svgEl.classList) svgEl.classList.add('sp-barcode-svg-128');
    } catch (e) {}

    const cached = barcodeSvgCache.get(cacheKey);
    if (cached && cached.innerHTML && cached.viewBox) {
      barcodeSvgCache.delete(cacheKey);
      barcodeSvgCache.set(cacheKey, cached);
      svgEl.setAttribute('viewBox', cached.viewBox);
      if (cached.width) svgEl.setAttribute('width', cached.width);
      if (cached.height) svgEl.setAttribute('height', cached.height);
      svgEl.innerHTML = cached.innerHTML;
      return true;
    }

    if (typeof window !== 'undefined' && window.JsBarcode) {
      try {
        window.JsBarcode(svgEl, raw, {
          format: 'CODE128',
          lineColor: '#000000',
          width: barW,
          height: barH,
          displayValue: false,
          margin: margin,
          background: '#ffffff',
          xmlDocument: document,
        });
        // Guard against empty/noise render
        if (!svgEl.innerHTML || svgEl.innerHTML.length < 20) {
          throw new Error('empty-svg');
        }
        setBoundedCacheEntry(barcodeSvgCache, cacheKey, {
          viewBox: svgEl.getAttribute('viewBox') || '',
          width: svgEl.getAttribute('width') || '',
          height: svgEl.getAttribute('height') || '',
          innerHTML: svgEl.innerHTML,
        });
        return true;
      } catch (e1) {
        // Canvas fallback (some WebViews mishandle SVG targets)
        try {
          const canvas = document.createElement('canvas');
          window.JsBarcode(canvas, raw, {
            format: 'CODE128',
            lineColor: '#000000',
            width: barW,
            height: barH,
            displayValue: false,
            margin: margin,
            background: '#ffffff',
          });
          const dataUrl = canvas.toDataURL('image/png');
          const w = canvas.width || 200;
          const h = canvas.height || barH;
          svgEl.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
          svgEl.setAttribute('width', String(w));
          svgEl.setAttribute('height', String(h));
          svgEl.innerHTML =
            '<image href="' + dataUrl + '" xlink:href="' + dataUrl +
            '" x="0" y="0" width="' + w + '" height="' + h +
            '" preserveAspectRatio="xMidYMid meet"/>';
          setBoundedCacheEntry(barcodeSvgCache, cacheKey, {
            viewBox: svgEl.getAttribute('viewBox'),
            width: String(w),
            height: String(h),
            innerHTML: svgEl.innerHTML,
          });
          return true;
        } catch (e2) {
          return false;
        }
      }
    }
    return false;
  };

  return draw();
}

/** Wait briefly for JsBarcode global (defer race on slow devices). */
export function renderCode128WhenReady(svgEl: any, value: any, timeoutMs?: number) {
  if (typeof window !== 'undefined' && window.JsBarcode) {
    return Promise.resolve(renderCode128(svgEl, value));
  }
  const ms = timeoutMs == null ? 2500 : timeoutMs;
  return new Promise<any>((resolve: (v?: any) => void) => {
    const t0 = Date.now();
    const tick = () => {
      if (window.JsBarcode) {
        resolve(renderCode128(svgEl, value));
        return;
      }
      if (Date.now() - t0 > ms) {
        resolve(false);
        return;
      }
      setTimeout(tick, 50);
    };
    tick();
  });
}

/** Rasterizes an inline barcode/QR SVG to a PNG data URL, for zoom preview
 *  and PNG download. */
export function svgToDataUrl(svgEl: Element | HTMLElement | SVGElement | null) {
  const xml = new XMLSerializer().serializeToString(svgEl);
  const svg64 = btoa(unescape(encodeURIComponent(xml)));
  return 'data:image/svg+xml;base64,' + svg64;
}

// ---------------------------------------------------------------------------
// QR Code (Phase 12)
// Local lib: assets/js/qrcode-generator.js  →  window.qrcode
// Vector SVG via createSvgTag (single path). Injected with a safe DOM write.
// ---------------------------------------------------------------------------

const qrSvgCache = new Map<string, any>(); // value -> { markup, viewBox }

function buildQrMarkup(value: any) {
  const cached = qrSvgCache.get(value);
  if (cached) {
    qrSvgCache.delete(value);
    qrSvgCache.set(value, cached);
    return cached;
  }

  const gen = window.qrcode;
  if (typeof gen !== 'function') return null;

  const qr = gen(0, 'M');
  qr.addData(String(value));
  qr.make();

  // cellSize 5 balances sharpness vs path length
  const raw = qr.createSvgTag(5, 2);
  if (!raw || typeof raw !== 'string') return null;

  // Parse once, normalize attributes for reliable mobile scaling
  const doc = new DOMParser().parseFromString(raw, 'image/svg+xml');
  const src = doc.documentElement;
  if (!src || src.tagName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
    return null;
  }

  const viewBox = src.getAttribute('viewBox') || '0 0 100 100';
  src.setAttribute('id', 'c128-0');
  src.setAttribute('role', 'img');
  src.setAttribute('aria-label', 'QR code');
  src.removeAttribute('width');
  src.removeAttribute('height');
  src.setAttribute('width', '100%');
  src.setAttribute('height', '100%');
  src.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  src.setAttribute('viewBox', viewBox);
  // Ensure modules are solid black on white
  const path = src.querySelector('path') as any;
  if (path) {
    path.setAttribute('fill', '#000000');
    path.setAttribute('fill-rule', 'nonzero');
  }
  const bg = src.querySelector('rect') as any;
  if (bg) bg.setAttribute('fill', '#ffffff');

  const markup = new XMLSerializer().serializeToString(src);
  const entry = { markup, viewBox };
  setBoundedCacheEntry(qrSvgCache, value, entry);
  return entry;
}

/**
 * Renders a QR for `value` into the barcode slot that currently holds `svgEl`.
 * Returns Promise<boolean>.
 */
export function renderSkuQr(svgEl: any, value: any) {
  if (!value || !svgEl) return Promise.resolve(false);
  if (typeof window.qrcode !== 'function') return Promise.resolve(false);

  try {
    const built = buildQrMarkup(value);
    if (!built) return Promise.resolve(false);
    if (!svgEl.isConnected) return Promise.resolve(true);

    const wrap = svgEl.parentElement;
    if (!wrap) return Promise.resolve(false);

    wrap.classList.add('is-qr');
    wrap.innerHTML = built.markup;
    return Promise.resolve(!!wrap.querySelector('#c128-0'));
  } catch (e) {
    return Promise.resolve(false);
  }
}


// ---------------------------------------------------------------------------
// Multi-Slot Barcode / QR Renderer for Cycle Count & Batch Lists
// Avoids duplicate #c128-0 IDs while reusing the exact same JsBarcode +
// qrcode-generator engines and SVG caches.
// ---------------------------------------------------------------------------

let sharedQrLibPromise: any = null;

/** Ensures local assets/js/qrcode-generator.js is loaded (window.qrcode). */
export function ensureQrLibraryLoaded() {
  if (typeof window !== 'undefined' && typeof window.qrcode === 'function') {
    return Promise.resolve(true);
  }
  if (sharedQrLibPromise) return sharedQrLibPromise;

  sharedQrLibPromise = new Promise<any>((resolve: (v?: any) => void) => {
    try {
      const existing = document.querySelector('script[src*="qrcode-generator.js"]') as any;
      if (existing && typeof window.qrcode === 'function') {
        resolve(true);
        return;
      }
      const script = document.createElement('script');
      script.src = 'assets/js/qrcode-generator.js';
      script.async = true;
      script.onload = () => resolve(typeof window.qrcode === 'function');
      script.onerror = () => {
        sharedQrLibPromise = null;
        resolve(false);
      };
      document.head.appendChild(script);
    } catch (e) {
      sharedQrLibPromise = null;
      resolve(false);
    }
  });
  return sharedQrLibPromise;
}

/**
 * Renders either QR or Code128 into `wrapEl` with a unique SVG id (`slotId`),
 * never colliding with `#c128-0` on the main product card.
 * Returns Promise<SVGSVGElement | null>.
 */
export async function renderBarcodeInSlot(wrapEl: any, value: any, opts: any = {}) {
  if (!wrapEl || !value) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  const useQr = opts.useQr !== false;
  const slotId = String(opts.slotId || 'bc-slot-' + Math.random().toString(36).slice(2, 9));

  if (useQr) {
    const okLib = await ensureQrLibraryLoaded();
    if (okLib && typeof window.qrcode === 'function') {
      const built = buildQrMarkup(raw);
      if (built && built.markup) {
        if (!wrapEl.isConnected) return null;
        wrapEl.classList.add('is-qr');
        wrapEl.classList.remove('is-code128');
        // Replace hardcoded id="c128-0" with unique slotId for multi-card safety
        const customMarkup = built.markup.replace('id="c128-0"', 'id="' + slotId + '"');
        wrapEl.innerHTML = customMarkup;
        const svg = wrapEl.querySelector('svg') as SVGElement | HTMLElement | null;
        if (svg) {
          svg.setAttribute('data-barcode-value', raw);
          svg.setAttribute('data-barcode-format', 'qr');
          if (svg.classList) svg.classList.add('sp-barcode-svg-qr');
          return svg;
        }
      }
    }
  }

  // Code128 path (or fallback if QR library unavailable)
  wrapEl.classList.remove('is-qr');
  wrapEl.classList.add('is-code128');
  let svg = wrapEl.querySelector('svg') as SVGElement | HTMLElement | null;
  if (!svg) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    wrapEl.innerHTML = '';
    wrapEl.appendChild(svg);
  }
  svg.setAttribute('id', slotId);
  svg.setAttribute('data-barcode-value', raw);
  svg.setAttribute('data-barcode-format', '128');

  const ok128 = await renderCode128WhenReady(svg, raw, 2500);
  if (ok128 && svg) {
    svg.setAttribute('id', slotId);
    svg.setAttribute('data-barcode-value', raw);
    svg.setAttribute('data-barcode-format', '128');
    return svg;
  }
  return null;
}

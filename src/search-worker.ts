/* ============================================================================
   search-worker.ts — Dedicated Off-Main-Thread Catalog Parser & Normalizer
   ------------------------------------------------------------------------
   Single Responsibility ('parseAndNormalize' | 'parseAndBuild'):
     Parses raw JSON text (42,852+ products), normalizes compact tuple/object
     entries, extracts multi-barcode lists and 6-digit suffixes, and derives
     primary dhmedia barcode image URLs 100% off the UI thread so main-thread
     frame time stays at 60fps.
   ============================================================================ */

const DHMEDIA_BASE = 'https://talabat.dhmedia.io/image/darkstores-eg/EGY_';
function parseBarcodesFast(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    const out: string[] = [];
    for (let i = 0; i < raw.length; i++) {
      const s = String(raw[i] ?? '').trim();
      if (s && !out.includes(s)) out.push(s);
    }
    return out;
  }
  const str = String(raw).trim();
  if (!str) return [];
  const parts = str.split(/[\s,|;/]+/);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const clean = parts[i].replace(/[^0-9A-Za-z]/g, '');
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}
function deriveBarcodeImageFast(barcodes: string[]): string {
  if (!barcodes || !barcodes.length) return '';
  let primary = String(barcodes[0] || '').trim();
  if (!primary) return '';
  if (primary.length === 14 && primary.charAt(0) === '0' && /^\d{14}$/.test(primary)) {
    primary = primary.slice(1);
  }
  return `${DHMEDIA_BASE}${primary}.JPG`;
}
function normalizeEntry(row: Record<string, unknown>, idx: number) {
  if (Array.isArray(row)) {
    const name = String(row[0] || 'Unnamed product');
    const sku = String(row[1] ?? '').trim();
    const barcodes = parseBarcodesFast(row[2]);
    const last6Set: string[] = [];
    for (let j = 0; j < barcodes.length; j++) {
      const bc = barcodes[j];
      if (bc.length >= 6) {
        const s6 = bc.slice(-6);
        if (!last6Set.includes(s6)) last6Set.push(s6);
      }
    }
    return {
      id: idx,
      sku,
      name,
      barcodes,
      image: deriveBarcodeImageFast(barcodes),
      last6: last6Set
    };
  }
  const obj = row || {};
  const sku = String(obj.sku ?? obj.s ?? '').trim();
  const name = String(obj.name ?? obj.n ?? 'Unnamed product');
  const barcodes = parseBarcodesFast(obj.barcodes ?? obj.barcode ?? obj.b);
  const last6Set: string[] = [];
  for (let j = 0; j < barcodes.length; j++) {
    const bc = barcodes[j];
    if (bc.length >= 6) {
      const s6 = bc.slice(-6);
      if (!last6Set.includes(s6)) last6Set.push(s6);
    }
  }
  return {
    id: idx,
    sku,
    name,
    barcodes,
    image: deriveBarcodeImageFast(barcodes) || obj.image || '',
    last6: last6Set
  };
}
function normalizeEntriesOnly(rawEntries: Record<string, unknown>[]) {
  const len = rawEntries.length;
  const products = new Array(len);
  for (let i = 0; i < len; i++) {
    products[i] = normalizeEntry(rawEntries[i], i);
  }
  return products;
}
self.onmessage = function (e: MessageEvent) {
  const data = e.data || {};
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if ((data.type === 'parseAndNormalize' || data.type === 'parseAndBuild') && typeof data.rawText === 'string') {
    let parsed: string[] = [];
    try {
      const json = JSON.parse(data.rawText);
      parsed = Array.isArray(json) ? json : json && Array.isArray(json.products) ? json.products : [];
    } catch (_err) {
      parsed = [];
    }
    const products = normalizeEntriesOnly(parsed);
    const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
    self.postMessage({
      id: data.id,
      type: 'parsed',
      products,
      elapsedMs
    });
  }
};

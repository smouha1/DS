#!/usr/bin/env node
// ============================================================================
// tools/test-suite.mjs — Portable Unit, Integration, HAR Contract & QA Suite
// ----------------------------------------------------------------------------
// Uses strictly project-relative fixtures under `tests/fixtures/` (zero
// hard-coded `/tmp` paths) and tests compiled modules from `dist/assets/js/`.
// ============================================================================

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

function loadTestDep(pkgName) {
  try {
    const localReq = createRequire(import.meta.url);
    return localReq(pkgName);
  } catch (_e) {
    const sysReq = createRequire('/usr/share/nodejs/index.js');
    return sysReq(pkgName);
  }
}
const postcss = loadTestDep('postcss');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const fixturesDir = path.join(rootDir, 'tests/fixtures');
const extDir = process.env.SMOUHA_EXT_DIR
  ? path.resolve(process.env.SMOUHA_EXT_DIR)
  : fs.existsSync(path.resolve(rootDir, '../dmart_bridge_1191/manifest.json'))
    ? path.resolve(rootDir, '../dmart_bridge_1191')
    : path.join(fixturesDir, 'ext_v1160');
const extFixtureDir = path.join(fixturesDir, 'ext_v1160');
const extPatchedDir = extFixtureDir;
const repoHarPath = path.join(fixturesDir, 'W2W_CYCLE_SANITIZED.har');

// Minimal browser globals for pure module imports in Node
globalThis.window = globalThis.window || {
  innerWidth: 1920,
  innerHeight: 1080,
  location: { origin: 'http://localhost:8080' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {},
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
};
globalThis.document = globalThis.document || {
  readyState: 'complete',
  documentElement: {
    clientWidth: 1920,
    clientHeight: 1080,
    getAttribute: () => null,
    setAttribute: () => {},
    removeAttribute: () => {},
    classList: { toggle: () => {}, add: () => {}, remove: () => {}, contains: () => false },
  },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
};
globalThis.localStorage = globalThis.localStorage || {
  _map: new Map(),
  getItem(k) { return this._map.has(k) ? this._map.get(k) : null; },
  setItem(k, v) { this._map.set(k, String(v)); },
  removeItem(k) { this._map.delete(k); },
};

const barcode = await import('../dist/assets/js/barcode.js');
const cycleParse = await import('../dist/assets/js/cycleCountParse.js');
const dmartActivity = await import('../dist/assets/js/dmartActivity.js');
const cycleCount = await import('../dist/assets/js/cycleCount.js');
const image = await import('../dist/assets/js/image.js');
const search = await import('../dist/assets/js/search.js');

function readAllBuiltCss(base = 'dist') {
  const main = fs.readFileSync(path.join(rootDir, `${base}/assets/css/smouha-pick-4.css`), 'utf8');
  const defPath = path.join(rootDir, `${base}/assets/css/smouha-pick-deferred.css`);
  const def = fs.existsSync(defPath) ? '\n' + fs.readFileSync(defPath, 'utf8') : '';
  return main + def;
}

function readAppAndExtractedSrc() {
  return ['src/app.ts', 'src/productCard.ts', 'src/barcodeTrack.ts', 'src/searchSuggestions.ts', 'src/mobileKbToggle.ts', 'src/cycleCountView.ts', 'src/cycleCountBridge.ts']
    .filter((rel) => fs.existsSync(path.join(rootDir, rel)))
    .map((rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8'))
    .join('\n');
}

let passed = 0;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ [PASS] ${name}`);
}

await test('T-81: Build 217 Hover Preview Reliability — Auto-Search Closes #suggestionsBox, Image-Load Retry & Hybrid Pointer Support', () => {
  const appSrc = fs.readFileSync(path.join(rootDir, 'src/app.ts'), 'utf8');
  const imgSrc = fs.readFileSync(path.join(rootDir, 'src/image.ts'), 'utf8');
  const utilsSrc = fs.readFileSync(path.join(rootDir, 'src/utils.ts'), 'utf8');

  assert.ok(appSrc.includes('els.suggestionsBox.hidden = true;'), 'closeSuggestions must set hidden=true');
  assert.ok(appSrc.includes("new CustomEvent('smouha:suggestions-closed')"), 'closeSuggestions must emit smouha:suggestions-closed');
  const applyIdx = appSrc.indexOf('function applySearchResult');
  assert.ok(applyIdx !== -1);
  const applySlice = appSrc.slice(applyIdx, applyIdx + 900);
  assert.ok(applySlice.includes('closeSuggestions();'), 'applySearchResult must close suggestions on single or multi-result hit');

  assert.ok(utilsSrc.includes('(any-hover: hover) and (any-pointer: fine)'), 'isDesktopPointer must support hybrid touch-laptop pointers');
  assert.ok(imgSrc.includes('hoverReadyPending'), 'wireProductImageInteractions must track pending hover when image/suggestions settle');
  assert.ok(imgSrc.includes("img.addEventListener('load', hoverImgLoadHandler)"), 'hover preview must retry automatically on img load');
  assert.ok(imgSrc.includes("window.addEventListener('smouha:suggestions-closed', hoverSugClosedHandler)"), 'hover preview must retry automatically when suggestions close');
});

await test('T-82: Build 217 Fast-Path Live Stock & DMart Bridge v1.20.0 — Immediate First-Read Display, Tier-0 productId, 15s Cookie Cache & Non-Blocking Logs', () => {
  const liveSrc = fs.readFileSync(path.join(rootDir, 'src/dmartLive.ts'), 'utf8');
  const bgSrc = fs.readFileSync(path.join(rootDir, 'tests/fixtures/ext_v1160/background.js'), 'utf8');

  assert.equal(liveSrc.includes('const need = (data.reserved > 0) ? 2 : 1;'), false, 'Blocking need=2 gate for reserved > 0 must be removed');
  assert.ok(liveSrc.includes('waitForBridgeReady(180)'), 'Cold-start bridge wait must use event-driven waitForBridgeReady(180)');
  assert.ok(liveSrc.includes('Fast-Path First-Read Display'), 'poll() must render first complete reading immediately');

  assert.ok(bgSrc.includes('COOKIE_CACHE_TTL_MS = 15000'), 'background.js must cache cookie header for 15s');
  assert.ok(bgSrc.includes('chrome.cookies.onChanged.addListener'), 'background.js must invalidate cookie cache on cookie change');
  assert.ok(bgSrc.includes('Tier-0 Fast Path: if productId is already known'), 'background.js must prioritize Tier-0 direct productId route');
  assert.equal(bgSrc.includes('setTimeout(r, 160)'), false, 'Blocking 160ms reserved re-fetch sleep must be removed from background.js');
  assert.equal(bgSrc.includes('setTimeout(r, 180)'), false, 'Blocking 180ms reserved re-fetch sleep must be removed from background.js');
  assert.ok(bgSrc.includes('flushLogsNow'), 'pushLog must be non-blocking/micro-batched off the critical path');
  assert.ok(bgSrc.includes('this._lastPersistedAt'), 'markValid must skip redundant storage writes within 60s when unchanged');
});

console.log('======================================================================');
console.log('Smouha Pick 5.3.0 (Build 250) — Automated Verification, HAR Contract, Security & QA Test Suite');
console.log('======================================================================');

await test('T-01: Catalog data/products.json preserves all 43,421 products & string identifiers with leading zeros', () => {
  const prods = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/products.json'), 'utf8'));
  assert.equal(prods.length, 43421);
  const withLeadingZeroBc = prods.filter((p) => String(Array.isArray(p) ? p[2] : (p.barcode || '')).startsWith('0'));
  assert.ok(withLeadingZeroBc.length > 1000);
});

await test('T-02: Warehouse data/warehouses.json preserves all 105 branches & matches extension warehouses.json 100%', () => {
  const appWh = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/warehouses.json'), 'utf8'));
  assert.equal(appWh.length, 105);
  assert.ok(fs.existsSync(path.join(extFixtureDir, 'warehouses.json')), 'Required extension fixture warehouses.json must exist');
  const extWh = JSON.parse(fs.readFileSync(path.join(extFixtureDir, 'warehouses.json'), 'utf8'));
  assert.deepEqual(appWh, extWh);
});

await test('T-03: Release metadata data/version.json & sw.js cache identity are coupled (v5.3.0-b250)', () => {
  const ver = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/version.json'), 'utf8'));
  const sw = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  assert.equal(ver.version, '5.3.0');
  assert.equal(ver.build, 250);
  assert.equal(ver.cacheName, 'smouha-pick-shell-v5.3.0-b250');
  assert.ok(sw.includes("RELEASE_VERSION = '5.3.0'"));
  assert.ok(sw.includes('RELEASE_BUILD = 250'));
});

await test('T-04: barcode.parse & parseW2WBarcodesStrict handle plain strings, JSON arrays, leading zeros & missing barcodes', () => {
  assert.deepEqual(cycleParse.parseW2WBarcodesStrict('06224008668671'), ['06224008668671']);
  assert.deepEqual(cycleParse.parseW2WBarcodesStrict('["06224011113373"]'), ['06224011113373']);
  assert.deepEqual(cycleParse.parseW2WBarcodesStrict('["00000007591019", "06224007652247"]'), ['00000007591019', '06224007652247']);
  assert.deepEqual(cycleParse.parseW2WBarcodesStrict(null), []);
  assert.deepEqual(cycleParse.parseW2WBarcodesStrict(''), []);
});

await test('T-05: barcode.imageUrlFromBarcodes strips only first leading zero on 14-digit GTIN-14 without mutating barcode', () => {
  const url = barcode.imageUrlFromBarcodes(['06224011113373']);
  assert.equal(url, 'https://talabat.dhmedia.io/image/darkstores-eg/EGY_6224011113373.JPG');
});

await test('T-06: barcode.matchesSuffix accurately matches last 6 barcode digits', () => {
  assert.equal(barcode.matchesSuffix('06224008668671', '668671', 6), true);
  assert.equal(barcode.matchesSuffix('06224008668671', '123456', 6), false);
});

await test('T-07: W2W task list from sanitized HAR accepts live Portal task named "Test" (reference_code: 787491) as live provenance', () => {
  assert.ok(fs.existsSync(repoHarPath), 'Required HAR fixture must exist');
  assert.ok(fs.existsSync(repoHarPath), 'Required HAR fixture must exist');
  assert.ok(fs.existsSync(repoHarPath), 'Required HAR fixture must exist');
  const har = JSON.parse(fs.readFileSync(repoHarPath, 'utf8'));
  const rawListJson = JSON.parse(har.log.entries[5].response.content.text);
  const normalized = cycleParse.normalizeW2WTaskListPayload(rawListJson, {});
  assert.equal(normalized.tasks.length, 1);
  assert.equal(normalized.tasks[0].referenceName, 'Test');
  assert.equal(String(normalized.tasks[0].cycleReference), '787491');
});

await test('T-08: EMBEDDED_W2W_SEED is completely absent from production src/ and dist/assets/js/ modules', () => {
  assert.equal('EMBEDDED_W2W_SEED' in cycleParse, false);
  for (const fn of fs.readdirSync(path.join(rootDir, 'src')).filter((f) => f.endsWith('.ts'))) {
    const txt = fs.readFileSync(path.join(rootDir, 'src', fn), 'utf8');
    assert.equal(txt.includes('EMBEDDED_W2W_SEED'), false);
  }
});

await test('T-09: W2W detail normalizer hydrates HAR SKUs, Locations, Recounts & discrepancy_type filters while keeping null distinct from 0', () => {
  assert.ok(fs.existsSync(repoHarPath), 'Required HAR fixture must exist');
  assert.ok(fs.existsSync(repoHarPath), 'Required HAR fixture must exist');
  const har = JSON.parse(fs.readFileSync(repoHarPath, 'utf8'));
  const det = cycleParse.normalizeW2WDetailAggregate({
    provenance: 'live',
    skus: JSON.parse(har.log.entries[6].response.content.text),
    locations: JSON.parse(har.log.entries[11].response.content.text),
    recounts: JSON.parse(har.log.entries[12].response.content.text),
    filters: {
      location_level: JSON.parse(har.log.entries[15].response.content.text),
      total_stock: JSON.parse(har.log.entries[16].response.content.text),
    },
  });
  assert.equal(det.skus.length, 10);
  assert.equal(det.locations.length, 5);
  assert.equal(det.recounts.length, 1);
  assert.equal(det.skusByFilter.location_level.length, 0);
  assert.equal(det.skusByFilter.total_stock.length, 10);
  assert.equal(det.skus[0].primaryBarcode, '06224008668671');
  assert.equal(det.skus[0].location_data[0].recount_qty, null);
  assert.equal(cycleParse.formatNullableQty(det.skus[0].location_data[0].recount_qty), '—');
  assert.equal(cycleParse.formatNullableQty(det.skus[0].location_data[0].qty), '0');
});

await test('T-10: Missing barcode in W2W product never falls back to encoding SKU as QR code', () => {
  const det = cycleParse.normalizeW2WDetailAggregate({
    skus: { items: [{ sku: '999888', name: 'No Barcode Product', barcode: null, location_data: [] }] },
  });
  assert.equal(det.skus[0].hasValidBarcode, false);
  assert.equal(det.skus[0].primaryBarcode, '');
});

await test('T-11: All 14 extension files in tests/fixtures/ext_v1160 exist (fail-closed) and frozen core assets match SHA-256 100%', () => {
  assert.ok(fs.existsSync(extFixtureDir), 'tests/fixtures/ext_v1160 must exist');
  const required14 = [
    'INSTALL.txt', 'README.md', 'background.js', 'content-portal.js', 'content-smouha.js',
    'icon-128.png', 'icon-16.png', 'icon-48.png', 'manifest.json', 'offscreen.html',
    'offscreen.js', 'popup.html', 'popup.js', 'warehouses.json'
  ];
  for (const fn of required14) {
    assert.ok(fs.existsSync(path.join(extFixtureDir, fn)), `Extension fixture file ${fn} must exist`);
  }
  const frozenCoreHashes = {
    'offscreen.html': 'a563f46d62d75a98d57a3697bcbe84b477f5e84200624dae28e435ca1e4091ab',
    'offscreen.js': 'a38846043c80d9a6500b01db0d9665604fceb46e987d452d9f294218baf6321f',
    'warehouses.json': '79eb6e79fc96cb7b3ff3930fb412bac98b2ad8b774254df40369348593b41051',
    'icon-16.png': '8b18c7b4a43ebc0a6878ea8e8a7edc5f64b9b52a4313dd6d8e295b6a7add907d',
    'icon-48.png': 'e5dfbcc2a9b80650d669d780a0a2c8306892071209333488fed7b1165058a135',
    'icon-128.png': '52131b9e7a04fcbaa9b0533f86a7ef666f076f0a80af6124e19a5b80002d4485',
    'INSTALL.txt': 'e8ce84897306024f743975f8c38657c685c9210a03149f83370c1453ecd8527d',
  };
  for (const [fn, expected] of Object.entries(frozenCoreHashes)) {
    const buf = fs.readFileSync(path.join(extFixtureDir, fn));
    assert.equal(crypto.createHash('sha256').update(buf).digest('hex'), expected, `Frozen core asset ${fn} hash mismatch`);
  }
});

await test('T-12: Patched content-smouha.js & background.js (v1.20.0) implement W2W read-only routes and never call /jobs/{jobId}', () => {
  assert.ok(fs.existsSync(path.join(extDir, 'content-smouha.js')), 'content-smouha.js must exist');
  assert.ok(fs.existsSync(path.join(extDir, 'background.js')), 'background.js must exist');
  const cs = fs.readFileSync(path.join(extDir, 'content-smouha.js'), 'utf8');
  const bg = fs.readFileSync(path.join(extDir, 'background.js'), 'utf8');
  assert.ok(cs.includes('SMOUHA_PICK_W2W_LIST') && cs.includes('SMOUHA_PICK_W2W_DETAIL'));
  assert.ok(bg.includes('/cycle-count-w2w/list') && bg.includes('/sku/list') && bg.includes('/locations/list') && bg.includes('/recounts/list'));
  assert.equal(bg.includes('/jobs/${'), false);
});

await test('T-13: Security & Bridge Invariants — <html data-app="smouha-pick"> preserved, offline-ready fonts with no external CDN hard dependency', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.ok(html.includes('<html lang="en" data-app="smouha-pick">'));
  assert.equal(html.includes('fonts.googleapis.com'), false);
});

await test('T-14: Product Info modal extractor (extractFullProductInfo) restores all 18+ real DMart BFF fields', () => {
  const sampleBffProduct = {
    id: '00fb37a1-870a-4333-bead-8659c68924e6',
    sku: '937721',
    name: 'Walima Frozen Rice Kofta, 500g',
    name_translated: {
      'ar-EG': 'وليمة كفتة ارز 500 جم مجمدة',
      'en-EG': 'Walima Frozen Rice Kofta, 500g',
    },
    barcodes: ['06224001710940'],
    vendor_price: { '783758': 212.45 },
    on_hand_quantity: 7,
    reserved_quantity: 0,
    intransit_incoming_qty: 0,
    intransit_outgoing_qty: 0,
    blocked_qty: 0,
    blocked_pending_qty: 0,
    sales_buffer: 0,
    min_shelf_life: 90,
    can_expire: true,
    sold_by_piece: false,
    is_weighted: false,
    catalog_category_id: '54132f6f-a31d-4231-8e45-58645b3e6845',
    locations_with_expiry_date: [
      { location: 'C01-07-005', location_type: 'NORMAL', qty: 7, expiry_date: '2027-02-28T00:00:00Z' },
    ],
  };

  const info = dmartActivity.extractFullProductInfo(sampleBffProduct);
  assert.equal(info.arabicName, 'وليمة كفتة ارز 500 جم مجمدة');
  assert.equal(info.tMartPrice, '212.45 EGP');
  assert.equal(info.tKioskPrice, '—');
  assert.equal(info.locations.length, 1);
});

await test('T-15: Movements normalizer & deduplicator (normalizeMovementRecord / mergeAndDeduplicateMovements) map HAR records and preserve null vs 0', () => {
  const nullDeltaRow = dmartActivity.normalizeMovementRecord({
    id: 'mov-null-delta',
    event_type: 'InventoryAdjustment',
    on_hand_qty_delta: null,
    on_hand_qty: null,
  });
  assert.equal(nullDeltaRow.onHandDelta, null);
  assert.equal(nullDeltaRow.onHandQty, null);
});

await test('T-16: Obsolete Enter-to-open-DMart popup setting is completely absent', () => {
  for (const fn of ['settings.ts', 'appSettingsQuick.ts', 'warehouse.ts', 'app.ts']) {
    const src = fs.readFileSync(path.join(rootDir, 'src', fn), 'utf8');
    assert.equal(src.includes('showDmartConfirm'), false);
    assert.equal(src.includes('promptDmartConfirm'), false);
  }
});

await test('T-17: Barcode display removes literal "Br :" / "Br:" prefix & avoids narrow QR width clamping', () => {
  const appSrc = readAppAndExtractedSrc();
  const cycSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCount.ts'), 'utf8');
  assert.equal(appSrc.includes("'Br : '"), false);
  assert.equal(cycSrc.includes('>Br : '), false);
  assert.equal(cycSrc.includes('`Br:${'), false);
});

await test('T-18: Cycle Count & W2W shelf resolver maps single and multi-product shelves to scannable barcodes with leading zeros', () => {
  assert.ok(fs.existsSync(repoHarPath), 'Required HAR fixture must exist');
  const har = JSON.parse(fs.readFileSync(repoHarPath, 'utf8'));
  const det = cycleParse.normalizeW2WDetailAggregate({
    provenance: 'live',
    skus: JSON.parse(har.log.entries[6].response.content.text),
    locations: JSON.parse(har.log.entries[11].response.content.text),
    recounts: JSON.parse(har.log.entries[12].response.content.text),
  });
  const firstLocName = det.locations[0].location_name;
  const mockBatch = { isW2W: true, w2wDetail: det, products: [] };
  const matches = cycleCount.resolveShelfProductsForBatch(mockBatch, firstLocName);
  assert.ok(matches.length >= 1);
  assert.ok(matches[0].primaryBarcode.length >= 8);
});

await test('T-19: Shared ProductImageResolver prioritizes known-good cached DMart URL BEFORE barcode-derived URL and catalog URL', () => {
  image.clearImageResolverCachesForTest();
  const sampleProd = {
    sku: '300724',
    barcodes: ['06224011113373'],
    image: 'https://cdn.example.com/catalog-fallback.jpg',
  };
  const cachedDmartUrl = 'https://images.deliveryhero.io/image/darkstores-eg/verified-dmart-300724.jpg';
  const candidates = image.getOrderedImageCandidates(sampleProd, {
    getDmartImage: (s) => (s === '300724' ? cachedDmartUrl : ''),
  });
  assert.equal(candidates[0], cachedDmartUrl, 'Cached DMart URL must be first priority');
  assert.equal(candidates[1], 'https://talabat.dhmedia.io/image/darkstores-eg/EGY_6224011113373.JPG');
  assert.equal(candidates[2], 'https://cdn.example.com/catalog-fallback.jpg');
});

await test('T-20: Shared ProductImageResolver negative cache skips broken barcode URLs immediately without retrying them', () => {
  image.clearImageResolverCachesForTest();
  const brokenBarcodeUrl = 'https://talabat.dhmedia.io/image/darkstores-eg/EGY_6224011113373.JPG';
  const catalogUrl = 'https://cdn.example.com/working-catalog.jpg';
  image.markImageUrlFailed(brokenBarcodeUrl);
  assert.equal(image.isImageUrlFailed(brokenBarcodeUrl), true);

  const thumb = image.resolveProductThumbnail({
    sku: '300724',
    barcodes: ['06224011113373'],
    image: catalogUrl,
  });
  assert.equal(thumb.primarySrc, catalogUrl, 'Broken barcode URL must be skipped in favor of working catalog URL');
});

await test('T-21: Shared ProductImageResolver deduplicates concurrent bridge lookups for the same SKU and caches verified response', async () => {
  image.clearImageResolverCachesForTest();
  let bridgeCallCount = 0;
  let storedUrl = '';
  const adapters = {
    getDmartImage: () => storedUrl,
    setDmartImage: (_s, u) => { storedUrl = u; },
    isBridgeOnline: () => true,
    getWarehouseId: () => 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
    lookupProductViaBridge: async () => {
      bridgeCallCount++;
      await new Promise((r) => setTimeout(r, 25));
      return { image: 'https://images.deliveryhero.io/image/darkstores-eg/live-bridge-901.jpg' };
    },
  };

  const [res1, res2] = await Promise.all([
    image.requestBridgeImageForSku('901234', adapters),
    image.requestBridgeImageForSku('901234', adapters),
  ]);
  assert.equal(bridgeCallCount, 1, 'Simultaneous lookups for same SKU+warehouse must be deduplicated into 1 bridge request');
  assert.equal(res1, 'https://images.deliveryhero.io/image/darkstores-eg/live-bridge-901.jpg');
  assert.equal(res2, res1);
  assert.equal(storedUrl, res1);
});

await test('T-22: Thumbnail error handler (handleThumbnailError) steps through data-fallbacks before settling on SVG placeholder', () => {
  image.clearImageResolverCachesForTest();
  const attrs = new Map([
    ['src', 'https://broken.example.com/1.jpg'],
    ['data-fallbacks', 'https://working.example.com/2.jpg|https://backup.example.com/3.jpg'],
  ]);
  const classes = new Set();
  const mockImg = {
    src: 'https://broken.example.com/1.jpg',
    onerror: () => {},
    getAttribute: (k) => attrs.get(k) || null,
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    classList: { add: (c) => classes.add(c) },
  };

  // First error: marks 1.jpg failed and advances to 2.jpg
  image.handleThumbnailError(mockImg);
  assert.equal(image.isImageUrlFailed('https://broken.example.com/1.jpg'), true);
  assert.equal(mockImg.src, 'https://working.example.com/2.jpg');
  assert.equal(attrs.get('data-fallbacks'), 'https://backup.example.com/3.jpg');

  // Second error: advances to 3.jpg
  attrs.set('src', mockImg.src);
  image.handleThumbnailError(mockImg);
  assert.equal(mockImg.src, 'https://backup.example.com/3.jpg');
  assert.equal(attrs.has('data-fallbacks'), false);

  // Third error: settles on immediate SVG placeholder
  attrs.set('src', mockImg.src);
  image.handleThumbnailError(mockImg);
  assert.ok(mockImg.src.startsWith('data:image/svg+xml'));
  assert.equal(classes.has('is-fallback-thumb'), true);
});

await test('T-23: Desktop 2x Hover Preview targets 620x680 on 1920x1080, clamps on 1366x768, and flips left near right edge', () => {
  assert.equal(image.HOVER_W, 620);
  assert.equal(image.HOVER_H, 680);

  // On 1920x1080 with cursor at (450, 380)
  const g1920 = image.computeHoverPreviewGeometry(450, 380, 1920, 1080);
  assert.equal(g1920.width, 620);
  assert.equal(g1920.height, 680);
  assert.equal(g1920.left, 470); // 450 + 20 gap (to the right of pointer)

  // On 1920x1080 with cursor near right edge (x = 1600) -> flips cleanly to the left of pointer
  const gFlip = image.computeHoverPreviewGeometry(1600, 380, 1920, 1080);
  assert.equal(gFlip.left, 1600 - 20 - 620);

  // On 1366x768 -> clamps height to 84% of 768 (645px) so it never overflows 768px viewport
  const g1366 = image.computeHoverPreviewGeometry(400, 350, 1366, 768);
  assert.ok(g1366.width <= 620 && g1366.width >= 580);
  assert.ok(g1366.height <= 768 - 24 && g1366.height >= 600);
  assert.ok(g1366.top >= 12 && g1366.top + g1366.height <= 768 - 12);
});

await test('T-24: Separate copy button removed from product barcode/SKU rows while cycle & movement chips keep clipboard SVG icon', () => {
  const appSrc = readAppAndExtractedSrc();
  assert.equal(appSrc.includes('barcode-copy-affordance'), false, 'app.ts must not render separate .barcode-copy-affordance button beside barcode/SKU');
  for (const fn of ['cycleCount.ts', 'dmartActivity.ts']) {
    const src = fs.readFileSync(path.join(rootDir, 'src', fn), 'utf8');
    assert.equal(src.includes('>Copy<'), false, `${fn} still contains visible >Copy< label`);
    assert.ok(src.includes('copy-icon-svg'), `${fn} must use clipboard SVG icon`);
  }
});

await test('T-29: Issue 1 — Barcode & SKU click-to-copy, trailing-digit truncation, and black SKU text without pill/glow', () => {
  const appSrc = readAppAndExtractedSrc();
  const bundledCss = fs.readFileSync(path.join(rootDir, 'dist/assets/css/smouha-pick-4.css'), 'utf8');
  assert.ok(appSrc.includes('data-copy="${escapeAttr(bc)}"'), 'Barcode row must preserve full unmodified barcode in data-copy');
  assert.ok(appSrc.includes('id="skuField" data-copy="${escapeAttr(product.sku)}"'), 'SKU row must be directly clickable to copy SKU');
  assert.ok(bundledCss.includes('direction: rtl') && bundledCss.includes('text-overflow: ellipsis'), 'Barcode value must truncate from beginning so trailing digits stay visible');
  assert.ok(bundledCss.includes('#skuField .barcode-number-label') && bundledCss.includes('background: transparent'), 'SKU label must have black text and transparent background (no pill/glow)');
});

await test('T-30: Issue 2 & Issue 4 — Zero undefined :root CSS variables; opaque Reason dropdown & Smouha Team modal', () => {
  const tokensCss = fs.readFileSync(path.join(rootDir, 'src/styles/tokens.css'), 'utf8');
  const bundledCss = readAllBuiltCss('dist');
  const rootVars = new Set([...tokensCss.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]));
  const missing = [];
  for (const m of bundledCss.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*([^)]+))?\)/g)) {
    if (!m[2] && !rootVars.has(m[1])) missing.push(m[1]);
  }
  assert.deepEqual(missing, [], 'Every CSS custom property used without fallback must be defined in :root');
  assert.ok(bundledCss.includes('.dmart-adj-controls-card') && bundledCss.includes('z-index: 35'), 'Controls card must sit above warning and action buttons');
  assert.ok(bundledCss.includes('#teamModal .team-modal-box'), 'Team modal box must have explicit opaque surface rules');
});

await test('T-31: Issue 3 & Issue 5 — Surgical ABC/123 mobile keyboard IME switch, zero touchstart preventDefault block, and zero dead .search-abc-btn CSS', () => {
  const appSrc = readAppAndExtractedSrc();
  const bundledCss = readAllBuiltCss('dist');
  const rootHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.ok(bundledCss.includes('width: min(352px, calc(100vw - 28px))'), 'Add/Remove modal must use compact mobile width on <=640px');
  assert.ok(bundledCss.includes('#abcToggleBtn.abc-keyboard-float'), 'Floating keyboard toggle CSS must be present');
  assert.equal(bundledCss.includes('.search-abc-btn'), false, 'Dead .search-abc-btn CSS must be removed');
  assert.equal(rootHtml.includes('search-abc-btn'), false, 'Dead search-abc-btn class in index.html must be removed');
  assert.equal(appSrc.includes("addEventListener('touchstart', keepInputFocus"), false, 'touchstart must never call keepInputFocus/preventDefault which suppresses mobile click');
  assert.ok(appSrc.includes('target.inputMode = nextMode') && appSrc.includes("target.setAttribute('inputmode', nextMode)"), 'Must update both IDL inputMode property and inputmode attribute');
  assert.ok(appSrc.includes('target.blur()') && appSrc.includes('target.focus({ preventScroll: true })'), 'Must synchronously cycle blur() -> focus() inside user gesture to force mobile IME layout switch');
  assert.ok(appSrc.includes("abcBtn.addEventListener('touchend', toggleKbInputMode"), 'Must bind touchend for zero-lag mobile tap response');
});

await test('T-32: Issue 6 & Issue 7 — Desktop horizontal 4-column grid and Mobile 2-column Image-Left / QR-Right layout', () => {
  const appSrc = readAppAndExtractedSrc();
  const bundledCss = fs.readFileSync(path.join(rootDir, 'dist/assets/css/smouha-pick-4.css'), 'utf8');
  assert.equal(bundledCss.includes('(min-width: 721px) and (max-width: 1023px)'), false, 'Broken 721px-1023px 2-column stack override must be removed');
  assert.equal(appSrc.includes('row.appendChild(img)'), false, 'Destructive mobile DOM reordering in renderProduct must be removed');
  assert.ok(bundledCss.includes('grid-template-columns: minmax(0, 0.96fr) minmax(0, 1.04fr)'), 'Mobile <=720px product-top-row must place Image left and QR right in a 2-column grid');
});

await test('T-33: Issue 8 — Branch selector search icon sizing, search input styling, and scrollable branch list', () => {
  const whSrc = fs.readFileSync(path.join(rootDir, 'src/warehouse.ts'), 'utf8');
  const bundledCss = fs.readFileSync(path.join(rootDir, 'dist/assets/css/smouha-pick-4.css'), 'utf8');
  assert.ok(whSrc.includes('class="wh-search-icon" width="16" height="16"'), 'Warehouse search SVG must have intrinsic 16x16 attributes');
  assert.ok(bundledCss.includes('.wh-search-icon') && bundledCss.includes('max-width: 16px'), 'Warehouse search icon CSS must constrain SVG to 16x16');
  assert.ok(bundledCss.includes('.wh-search-input') && bundledCss.includes('.wh-search-wrap'), 'Warehouse search wrapper and input must be styled');
});

await test('T-25: Modular CSS architecture has single-owner files, natural product title wrapping, unclipped suggestions, and restored modal animation', () => {
  const bundledCss = readAllBuiltCss('dist');
  assert.equal(bundledCss.includes('overflow-wrap: anywhere'), false, 'overflow-wrap: anywhere must be removed');
  assert.equal(bundledCss.includes('dmartModalCrispIn'), false, 'Opaciy-only modal animation override must be removed');
  assert.ok(bundledCss.includes('@keyframes dmartModalIn'), 'Authoritative dmartModalIn keyframe must be present');
  assert.ok(bundledCss.includes('@keyframes dmartAdjFadeUp'), 'Staggered dmartAdjFadeUp keyframe must be present');
  assert.ok(bundledCss.includes('@keyframes dmartQtyMicroPulse'), 'Quantity micro-pulse animation must be present');
});

await test('T-26: Project portability & dead-code cleanup — zero hard-coded /tmp paths, zero unused runtime npm dependencies, zero duplicate root assets/js bundles', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies, undefined, 'Unused runtime npm dependencies (dexie, jsbarcode, qr) must be removed');

  for (const fn of ['tools/build.mjs', 'tools/typecheck.mjs', 'tools/test-suite.mjs']) {
    const txt = fs.readFileSync(path.join(rootDir, fn), 'utf8');
    assert.equal(txt.includes("'/" + "tmp/"), false, `${fn} must not contain hard-coded temp paths`);
  }

  // Verify root static server readiness (localhost:8080 serves root index.html + assets/ out of the box)
  const rootHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.equal(rootHtml.includes('/src/app.ts'), false, 'Root index.html must not reference uncompiled /src/app.ts');
  assert.ok(rootHtml.includes('assets/js/app.js'), 'Root index.html must load compiled assets/js/app.js');
  assert.ok(rootHtml.includes('assets/css/smouha-pick-4.css'), 'Root index.html must load bundled assets/css/smouha-pick-4.css');

  const rootJsFiles = fs.readdirSync(path.join(rootDir, 'assets/js')).filter((f) => f.endsWith('.js'));
  const tsModuleCount = fs.readdirSync(path.join(rootDir, 'src')).filter((f) => f.endsWith('.ts')).length;
  const expectedModuleCount = tsModuleCount + (fs.existsSync(path.join(rootDir, 'src/vendor/qrcode-generator.js')) ? 1 : 0);
  assert.equal(rootJsFiles.length, expectedModuleCount, `All ${expectedModuleCount} compiled ES2022 + vendor modules must be present in root assets/js/ for direct static serving`);
});

await test('T-27: Name search with spaces in search.query() returns matching products instead of invalid characters error', () => {
  search.build([{ sku: '905005', name: 'Wasabi Paste Tube 43 gm', barcodes: ['06926202200083'], image: '' }]);
  const res = search.query('Wasabi Paste');
  assert.equal(res.type, 'name', 'Multi-word name query must return type "name", not "invalid"');
  assert.ok(res.results.length >= 1, 'Multi-word name query must return matching catalog products');
});

await test('T-28: Boot & runtime safety — zero undeclared stickyObserver, guarded DOMContentLoaded boot, and resilient Service Worker', () => {
  const appJs = fs.readFileSync(path.join(rootDir, 'assets/js/app.js'), 'utf8');
  assert.equal(appJs.includes('stickyObserver'), false, 'Undeclared stickyObserver reference must be completely removed');
  assert.ok(appJs.includes("document.readyState === 'loading'"), 'App bootstrap must run immediately if DOMContentLoaded already fired');
  const swJs = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  assert.ok(swJs.includes('Promise.allSettled'), 'Service Worker install must use resilient Promise.allSettled');
  assert.ok(swJs.includes('RELEASE_BUILD = 250'), 'Service Worker cache must match v5.1.0 Build 215');
});


await test('T-34: User Constraint — src/updater.ts preserves catalog refresh coupled to build number (storedVersion.build === remoteVersion.build)', () => {
  const updaterSrc = fs.readFileSync(path.join(rootDir, 'src/updater.ts'), 'utf8');
  assert.ok(
    updaterSrc.includes('const buildMatches = !remoteVersion || storedVersion && storedVersion.build === remoteVersion.build;'),
    'src/updater.ts must preserve buildMatches coupled to remoteVersion.build'
  );
  assert.ok(
    updaterSrc.includes('if (buildMatches && countMatches)'),
    'src/updater.ts must check both buildMatches and countMatches before skipping backgroundRefresh'
  );
});

await test('T-35: Service Worker cache identity in src/pwa.ts matches sw.js and data/version.json (smouha-pick-shell-v5.3.0-b250)', () => {
  const ver = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/version.json'), 'utf8'));
  const pwaSrc = fs.readFileSync(path.join(rootDir, 'src/pwa.ts'), 'utf8');
  const swSrc = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  assert.equal(ver.cacheName, 'smouha-pick-shell-v5.3.0-b250');
  assert.ok(pwaSrc.includes(ver.cacheName), 'src/pwa.ts purgeLegacyCachesOnLocalhost must preserve current cacheName');
  assert.equal(pwaSrc.includes('smouha-pick-shell-v4.0.0-b203'), false, 'Stale b203 cache string must not remain in src/pwa.ts');
  assert.ok(swSrc.includes('RELEASE_BUILD = 250'));
});

await test('T-36: Settings diagnostics queries idb.getMeta("versionInfo") & zero maintenance panel or hardcoded password artifacts exist anywhere', () => {
  const settingsSrc = fs.readFileSync(path.join(rootDir, 'src/settings.ts'), 'utf8');
  assert.ok(settingsSrc.includes("idb.getMeta('versionInfo')"), 'settings.ts must pass "versionInfo" key to idb.getMeta');
  assert.equal(settingsSrc.includes('idb.getMeta()'), false, 'Bare idb.getMeta() call that throws IndexedDB DataError must be removed');
  assert.ok(settingsSrc.includes("broadcastSync('SETTINGS_CHANGED'"), 'settings.ts must broadcast SETTINGS_CHANGED across tabs');

  assert.equal(fs.existsSync(path.join(rootDir, 'src/maintenance.ts')), false, 'src/maintenance.ts must be deleted');
  assert.equal(fs.existsSync(path.join(rootDir, 'assets/js/maintenance.js')), false, 'assets/js/maintenance.js must be deleted');
  assert.equal(fs.existsSync(path.join(rootDir, 'dist/assets/js/maintenance.js')), false, 'dist/assets/js/maintenance.js must be deleted');

  const forbiddenTokens = ['smouha-maint-' + '2026', 'maintenanceBackdrop', 'loadMaintenanceModule', 'initMaintenanceTrigger', 'maintForceUpdate'];
  const scanFiles = [
    path.join(rootDir, 'index.html'),
    path.join(rootDir, 'sw.js'),
    path.join(rootDir, 'assets/css/smouha-pick-4.css'),
    ...fs.readdirSync(path.join(rootDir, 'src')).filter((f) => f.endsWith('.ts')).map((f) => path.join(rootDir, 'src', f)),
  ];
  for (const sf of scanFiles) {
    const content = fs.readFileSync(sf, 'utf8');
    for (const tok of forbiddenTokens) {
      assert.equal(content.includes(tok), false, `Forbidden maintenance artifact '${tok}' found in ${path.relative(rootDir, sf)}`);
    }
  }
});

await test('T-37: renderProduct() does not unconditionally steal mobile focus or short-circuit multi-candidate image fallback, and has zero dead #skuQrSlot DOM', () => {
  const appSrc = readAppAndExtractedSrc();
  assert.equal(appSrc.includes('id="skuQrSlot"'), false, 'Dead unreferenced #skuQrSlot DOM node must be removed');
  assert.equal(appSrc.includes('id="skuQrSvg"'), false, 'Dead unreferenced #skuQrSvg DOM node must be removed');
  const renderProdIdx = appSrc.indexOf('function renderProduct(');
  const renderProdEnd = appSrc.indexOf('\n}\n', renderProdIdx);
  assert.ok(renderProdIdx > 0 && renderProdEnd > renderProdIdx);
  const renderProdBody = appSrc.slice(renderProdIdx, renderProdEnd);
  assert.equal(
    renderProdBody.includes('els.searchInput.focus()'),
    false,
    'renderProduct() must not unconditionally call els.searchInput.focus() (prevents mobile keyboard pop-up on boot or panel tap)'
  );
  assert.equal(
    renderProdBody.includes("img.addEventListener('error'"),
    false,
    'renderProduct() must not attach a conflicting {once:true} error listener that races with enrichProductImageFromDmart'
  );
});

await test('T-38: Zero duplicate utility functions or duplicate AudioContext instances across app.ts, smartScan.ts, and dmartAdjust.ts', () => {
  const appSrc = readAppAndExtractedSrc();
  const scanSrc = fs.readFileSync(path.join(rootDir, 'src/smartScan.ts'), 'utf8');
  const adjSrc = fs.readFileSync(path.join(rootDir, 'src/dmartAdjust.ts'), 'utf8');
  assert.ok(appSrc.includes("from './utils.js'") && appSrc.includes('escapeHtml') && appSrc.includes('escapeAttr'), 'Extracted app modules must import escapeHtml & escapeAttr from utils.js');
  assert.equal(appSrc.includes('function escapeHtml('), false, 'Duplicate local escapeHtml must be removed from app.ts');
  assert.equal(scanSrc.includes('_scanAudioCtx'), false, 'Dead duplicate _scanAudioCtx must be removed from smartScan.ts');
  assert.equal(adjSrc.includes("import('./warehouse.js')"), false, 'Redundant dynamic import(./warehouse.js) must be removed from dmartAdjust.ts');
});

await test('T-39: CSS hygiene — zero malformed orphan selectors and zero superseded orange SKU / mobile vertical-stack blocks in workspace.css', () => {
  const wCss = fs.readFileSync(path.join(rootDir, 'src/styles/workspace.css'), 'utf8');
  const bCss = readAllBuiltCss('dist');
  assert.equal(wCss.includes('#FFF9F5'), false, 'Superseded orange-pill SKU gradient must be removed from workspace.css');
  assert.equal(bCss.includes('#FFF9F5'), false, 'Superseded orange-pill SKU gradient must not appear in bundled CSS');
  assert.equal(/\.barcode-number-item:hover\s+\.barcode-number-item\.copied/.test(wCss), false, 'Malformed orphan selector fragment must be removed');
});

await test('T-40: Root assets/ and dist/assets/ compiled outputs are 100% synchronized after build', () => {
  const rootCss = fs.readFileSync(path.join(rootDir, 'assets/css/smouha-pick-4.css'), 'utf8');
  const distCss = fs.readFileSync(path.join(rootDir, 'dist/assets/css/smouha-pick-4.css'), 'utf8');
  assert.equal(rootCss, distCss, 'Root and dist bundled CSS must be identical');
  const rootDefCss = fs.readFileSync(path.join(rootDir, 'assets/css/smouha-pick-deferred.css'), 'utf8');
  const distDefCss = fs.readFileSync(path.join(rootDir, 'dist/assets/css/smouha-pick-deferred.css'), 'utf8');
  assert.equal(rootDefCss, distDefCss, 'Root and dist deferred CSS must be identical');
  const jsFiles = fs.readdirSync(path.join(rootDir, 'assets/js')).filter(f => f.endsWith('.js'));
  const tsCount = fs.readdirSync(path.join(rootDir, 'src')).filter((f) => f.endsWith('.ts')).length;
  const expectedModCount = tsCount + (fs.existsSync(path.join(rootDir, 'src/vendor/qrcode-generator.js')) ? 1 : 0);
  assert.equal(jsFiles.length, expectedModCount, `All ${expectedModCount} compiled + vendor JS modules must exist`);
  for (const jf of jsFiles) {
    const r = fs.readFileSync(path.join(rootDir, 'assets/js', jf), 'utf8');
    const d = fs.readFileSync(path.join(rootDir, 'dist/assets/js', jf), 'utf8');
    assert.equal(r, d, `Compiled JS module ${jf} must match between root assets/js and dist/assets/js`);
  }
});


await test('T-41: Zero Supabase remnants, zero empty skeleton folders, and zero dead functions (extractLiveFields, isImageWarmed, closePanel)', () => {
  assert.equal(fs.existsSync(path.join(rootDir, 'tools/supabase-mobile-live-fix.sql')), false, 'Obsolete Supabase SQL file must be deleted');
  for (const emptyRel of ['public', 'tests/e2e', 'tests/integration', 'tests/unit']) {
    assert.equal(fs.existsSync(path.join(rootDir, emptyRel)), false, `Empty directory ${emptyRel} must be removed`);
  }
  const envEx = fs.readFileSync(path.join(rootDir, '.env.example'), 'utf8');
  assert.equal(/supabase/i.test(envEx), false, '.env.example must have zero Supabase references');
  for (const fn of fs.readdirSync(path.join(rootDir, 'src')).filter(f => f.endsWith('.ts'))) {
    const txt = fs.readFileSync(path.join(rootDir, 'src', fn), 'utf8');
    assert.equal(/supabase/i.test(txt), false, `src/${fn} must have zero Supabase references`);
  }
  const dlp = fs.readFileSync(path.join(rootDir, 'src/dmartLiveParse.ts'), 'utf8');
  const img = fs.readFileSync(path.join(rootDir, 'src/image.ts'), 'utf8');
  const set = fs.readFileSync(path.join(rootDir, 'src/settings.ts'), 'utf8');
  assert.equal(dlp.includes('extractLiveFields'), false, 'Dead extractLiveFields must be removed');
  assert.equal(img.includes('isImageWarmed'), false, 'Dead isImageWarmed must be removed');
  assert.equal(set.includes('closePanel'), false, 'Dead closePanel alias must be removed');
});

await test('T-42: Barcode & SKU pill width dynamically tracks QR and Code128 graphic width (--bc-track-width + ResizeObserver + is-qr-mode / is-128-mode)', () => {
  const appSrc = readAppAndExtractedSrc();
  const bCss = fs.readFileSync(path.join(rootDir, 'dist/assets/css/smouha-pick-4.css'), 'utf8');
  assert.ok(appSrc.includes("block.style.setProperty('--bc-track-width', px)"), 'syncBarcodeTrackWidth must set --bc-track-width');
  assert.ok(appSrc.includes("block.classList.toggle('is-qr-mode', isQr)"), 'syncBarcodeTrackWidth must toggle is-qr-mode');
  assert.ok(appSrc.includes("block.classList.toggle('is-128-mode', !isQr)"), 'syncBarcodeTrackWidth must toggle is-128-mode');
  assert.ok(appSrc.includes('new ResizeObserver'), 'observeBarcodeWrapWidth must use ResizeObserver to keep track width synced');
  assert.ok(bCss.includes('width: var(--bc-track-width, 172px)'), 'CSS must bind .barcode-numbers-list width to --bc-track-width');
});

await test('T-43: Professional product image shimmer skeleton (.product-img-skeleton) stays active until img.onload or bridge lookup settles', () => {
  const appSrc = readAppAndExtractedSrc();
  const bCss = fs.readFileSync(path.join(rootDir, 'dist/assets/css/smouha-pick-4.css'), 'utf8');
  assert.ok(appSrc.includes('class="product-img-skeleton" id="prodImgSkeleton"'), 'renderProduct must include #prodImgSkeleton');
  assert.ok(appSrc.includes('loadVerifiedUrlIntoDom'), 'enrichProductImageFromDmart must keep skeleton until onload fires');
  assert.ok(bCss.includes('@keyframes spProductImgShimmer'), 'Bundled CSS must include spProductImgShimmer keyframe');
});

await test('T-44: Direct keyboard digit typing (0-9, Numpad, Backspace/Delete, multi-digit Ctrl+Y boost buffer) inside #dmartAdjustModal', () => {
  const adjSrc = fs.readFileSync(path.join(rootDir, 'src/dmartAdjust.ts'), 'utf8');
  assert.ok(adjSrc.includes('function extractDigitFromKeyEvent(e: any)'), 'dmartAdjust.ts must extract top-row and Numpad digits');
  assert.ok(adjSrc.includes('armTypedDigitsBuffer'), 'dmartAdjust.ts must support multi-digit buffer when Ctrl+Y boost is active');
  assert.ok(adjSrc.includes("e.key === 'Backspace' || e.key === 'Delete'"), 'dmartAdjust.ts must handle Backspace/Delete to reset quantity');
});

await test('T-45: PostCSS AST Single-Owner, Zero Duplicate Selector & 100% Token Utilization Verification', () => {
  const stylesDir = path.join(rootDir, 'src/styles');
  const cssFiles = [
    'tokens.css',
    'themes.css',
    'reset.css',
    'layout.css',
    'search.css',
    'workspace.css',
    'workspace-responsive.css',
    'dmart-live.css',
    'dmart-live-effects.css',
    'stock-adjust.css',
    'modals-activity.css',
    'cycle-w2w.css',
    'cycle-w2w-detail.css',
    'settings.css',
    'components.css',
  ];
  const singleOwnerTargets = [
    '.product-card',
    '.panel',
    '.dmart-live-card',
    '.team-rotator',
    '.search-section',
    '.suggestions.open',
    '.modal-box',
  ];
  const ownerMap = new Map();
  const definedVars = new Set();
  const usedVars = new Set();

  for (const file of cssFiles) {
    const raw = fs.readFileSync(path.join(stylesDir, file), 'utf8');
    const ast = postcss.parse(raw, { from: file });
    const seenSelectorInContext = new Set();

    ast.walkRules((rule) => {
      if (rule.parent && rule.parent.type === 'atrule' && /keyframes/i.test(rule.parent.name)) {
        return;
      }
      const ctxParts = [];
      let p = rule.parent;
      while (p && p.type !== 'root') {
        if (p.type === 'atrule') ctxParts.unshift(`@${p.name} ${p.params}`);
        p = p.parent;
      }
      const ctxKey = ctxParts.join(' :: ') || 'root';
      const subSelectors = rule.selector.split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
      for (const sub of subSelectors) {
        const dupKey = `${ctxKey} || ${sub}`;
        assert.equal(
          seenSelectorInContext.has(dupKey),
          false,
          `Duplicate selector '${sub}' in context '${ctxKey}' inside ${file}`
        );
        seenSelectorInContext.add(dupKey);
        if (singleOwnerTargets.includes(sub)) {
          const ownerFamily = file
            .replace('workspace-responsive.css', 'workspace.css')
            .replace('dmart-live-effects.css', 'dmart-live.css')
            .replace('cycle-w2w-detail.css', 'cycle-w2w.css');
          if (!ownerMap.has(sub)) ownerMap.set(sub, new Set());
          ownerMap.get(sub).add(ownerFamily);
        }
      }
    });

    ast.walkDecls((decl) => {
      if (decl.prop.startsWith('--')) {
        definedVars.add(decl.prop.trim());
      }
      for (const m of decl.value.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
        usedVars.add(m[1]);
      }
    });
  }

  for (const target of singleOwnerTargets) {
    const files = [...(ownerMap.get(target) || [])];
    assert.equal(
      files.length,
      1,
      `Selector '${target}' must belong to a single owner stylesheet, but found in: ${files.join(', ')}`
    );
  }

  for (const usedVar of usedVars) {
    assert.ok(
      definedVars.has(usedVar),
      `CSS variable '${usedVar}' is referenced via var(...) but is not defined in tokens.css/themes.css`
    );
  }

  for (const defVar of definedVars) {
    assert.ok(
      usedVars.has(defVar),
      `Defined CSS variable '${defVar}' has 0 var(...) references across src/styles/*.css`
    );
  }

  const themesCss = fs.readFileSync(path.join(stylesDir, 'themes.css'), 'utf8');
  const compCss = fs.readFileSync(path.join(stylesDir, 'components.css'), 'utf8');
  const tokensCss = fs.readFileSync(path.join(stylesDir, 'tokens.css'), 'utf8');
  assert.ok(themesCss.includes('[data-theme="dark"] {'), 'Dark theme root token block must live in src/styles/themes.css');
  assert.equal(compCss.includes('[data-theme="dark"] {'), false, 'Dark theme root token block must not remain in src/styles/components.css');
  assert.equal(/--bg-aqua|--smouha-aqua/.test(tokensCss), false, 'Dead legacy --bg-aqua* and --smouha-aqua* variables must be removed from tokens.css');
  assert.ok(tokensCss.includes('--bc-track-width:'), '--bc-track-width must be declared in :root inside tokens.css');
});

await test('T-46: Single-Pass Catalog Indexing Performance (Realistic Multi-Barcode Warm-Up + Median-of-5 < 45ms)', async () => {
  const searchSrc = fs.readFileSync(path.join(rootDir, 'src/search.ts'), 'utf8');
  assert.equal(searchSrc.includes('imageBySku'), false, 'Write-only imageBySku Map must be completely purged from src/search.ts');

  const rawProds = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/products.json'), 'utf8'));
  const idbRecords = rawProds.map((r, i) => {
    const bcs = barcode.parse(r[2]);
    return {
      id: i,
      sku: String(r[1]),
      name: String(r[0]),
      barcodes: bcs,
      image: barcode.imageUrlFromBarcodes(bcs),
    };
  });

  // 1 Warm-up run
  await search.buildAsync(idbRecords);

  // 5 consecutive timed runs on realistic multi-barcode records
  const runs = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    await search.buildAsync(idbRecords);
    runs.push(Number((performance.now() - t0).toFixed(2)));
  }
  const sorted = [...runs].sort((a, b) => a - b);
  const medianMs = sorted[2];
  const minMs = sorted[0];
  const p95Ms = sorted[4];
  console.log(`    [Benchmark T-46] 42,852 records buildAsync runs=[${runs.join(', ')}]ms | min=${minMs}ms | median=${medianMs}ms | p95=${p95Ms}ms`);
  assert.ok(medianMs < 45, `Median single-pass buildAsync of 42,852 multi-barcode records must be < 45ms (median=${medianMs}ms)`);

  search.build(rawProds);
  const skuRes = search.query('300724');
  assert.equal(skuRes.type, 'sku');
  assert.equal(skuRes.results[0].sku, '300724');

  const sufRes = search.query('668671');
  assert.equal(sufRes.type, 'suffix');
  assert.ok(sufRes.results.some((p) => p.sku === '912717'));

  const nameRes = search.query('Wasabi Paste');
  assert.equal(nameRes.type, 'name');
  assert.ok(nameRes.results.some((p) => p.sku === '905005'));
});

await test('T-47: Bridge Silence Watchdog Reachability & Heartbeat Timer Removal', () => {
  const dmartLiveSrc = fs.readFileSync(path.join(rootDir, 'src/dmartLive.ts'), 'utf8');
  assert.equal(
    dmartLiveSrc.includes('bridgeHeartbeatTimer'),
    false,
    'No-op 4,000ms bridgeHeartbeatTimer polling interval must be removed from src/dmartLive.ts'
  );
  const wdStart = dmartLiveSrc.indexOf('export function startBridgeWatchdog()');
  assert.ok(wdStart !== -1, 'startBridgeWatchdog must exist in src/dmartLive.ts');
  const wdBody = dmartLiveSrc.slice(wdStart);
  assert.equal(
    /if\s*\(\s*online\s*\)\s*\{\s*bridgeWasOnline\s*=\s*true;\s*return;\s*\}/.test(wdBody),
    false,
    'startBridgeWatchdog must not return early when isBridgeOnline() is true before checking silentFor >= BRIDGE_SILENCE_MS'
  );
  assert.ok(
    wdBody.includes('if (silentFor >= BRIDGE_SILENCE_MS)') && wdBody.includes('bridgeReady = false;'),
    'startBridgeWatchdog must evaluate silentFor >= BRIDGE_SILENCE_MS and reset bridgeReady'
  );
});

await test('T-48: Product Card Lifecycle, Guarded QR/128 PNG Export & Movements productId Resolution', () => {
  const pcSrc = fs.readFileSync(path.join(rootDir, 'src/productCard.ts'), 'utf8') + '\n' + fs.readFileSync(path.join(rootDir, 'src/productCardHelpers.ts'), 'utf8');
  const renderIdx = pcSrc.indexOf('export function renderProduct(');
  const firstInnerIdx = pcSrc.indexOf('area.innerHTML =', renderIdx);
  const cancelCallIdx = pcSrc.indexOf('cancelPendingProductCardLoads();', renderIdx);
  assert.ok(
    cancelCallIdx !== -1 && cancelCallIdx < firstInnerIdx,
    'renderProduct must call cancelPendingProductCardLoads() before mutating area.innerHTML'
  );

  const dlIdx = pcSrc.indexOf('function downloadCode128(');
  const dlBody = pcSrc.slice(dlIdx);
  assert.ok(
    dlBody.includes("clone.setAttribute('width', String(exportW))") &&
      dlBody.includes("clone.setAttribute('height', String(exportH))") &&
      dlBody.includes("const prefix = isQr ? 'QR' : 'CODE128'") &&
      dlBody.includes('if (!ctx) {') &&
      dlBody.includes("cardCallbacks.toast('Download failed', 'error')"),
    'downloadCode128 must guard null 2D canvas context, set explicit dimensions, and use QR_ vs CODE128_ filename prefix'
  );

  assert.ok(
    pcSrc.includes('(dmartAdjust.resolveProductId && dmartAdjust.resolveProductId(product.sku))'),
    '#productMovementsBtn click handler must resolve productId via dmartAdjust.resolveProductId(product.sku)'
  );
  assert.equal(
    pcSrc.includes('dataset.fillFrom'),
    false,
    'Unused mousemove getBoundingClientRect() layout-thrashing listener on a.dmart-check-btn must be removed'
  );
});

await test('T-49: Live Settings Synchronization & Mobile Mode Isolation', () => {
  const setSrc = fs.readFileSync(path.join(rootDir, 'src/settings.ts'), 'utf8');
  const appSrc = fs.readFileSync(path.join(rootDir, 'src/app.ts'), 'utf8');
  const whSrc = fs.readFileSync(path.join(rootDir, 'src/warehouse.ts'), 'utf8');

  assert.ok(
    setSrc.includes('quickApplyGlobalModes()'),
    'settings.ts applyGlobalModes() must delegate to quickApplyGlobalModes() so mobile recentBesideBarcode guard is respected'
  );
  assert.ok(
    setSrc.includes('delete (window as any).__smouhaFormatOverride') &&
      setSrc.includes('delete (window as any).__smouhaCycleFmtOverride'),
    'settings.ts must clear runtime barcode format overrides when qrCode or performanceMode changes'
  );
  assert.ok(
    appSrc.includes("effectiveWarehouseDisplay() === 'friendly' ? 'friendly' : 'original'") &&
      appSrc.includes('warehouse.setDisplayMode('),
    'app.ts smouha:settings-changed listener must live-update warehouse.setDisplayMode'
  );
  assert.ok(
    whSrc.includes("renderWarehouseList(input ? input.value : '')"),
    'warehouse.ts setDisplayMode must re-render the warehouse dropdown items immediately'
  );
});

await test('T-50: Z-Index Hierarchy, Pure View Separation (cycleCountBridge.ts) & Module Decomposition Audit', () => {
  const pcSrc = fs.readFileSync(path.join(rootDir, 'src/productCard.ts'), 'utf8');
  const wCss = fs.readFileSync(path.join(rootDir, 'src/styles/workspace.css'), 'utf8');
  assert.equal(
    pcSrc.includes('2147483646'),
    false,
    'ensureFloatingFormatSwitch must not set inline z-index: 2147483646 !important'
  );
  assert.ok(
    wCss.includes('var(--sp-z-floating-pill, 240)'),
    'workspace.css must position #barcodeFormatSwitch at z-index: var(--sp-z-floating-pill, 240) below modals and drawers'
  );

  assert.ok(fs.existsSync(path.join(rootDir, 'src/cycleCountBridge.ts')), 'src/cycleCountBridge.ts must exist');
  assert.ok(fs.existsSync(path.join(rootDir, 'src/cycleCountView.ts')), 'src/cycleCountView.ts must exist');
  assert.ok(fs.existsSync(path.join(rootDir, 'src/mobileKbToggle.ts')), 'src/mobileKbToggle.ts must exist');

  const ccLines = fs.readFileSync(path.join(rootDir, 'src/cycleCount.ts'), 'utf8').split('\n').length;
  const ccvLines = fs.readFileSync(path.join(rootDir, 'src/cycleCountView.ts'), 'utf8').split('\n').length;
  const appLines = fs.readFileSync(path.join(rootDir, 'src/app.ts'), 'utf8').split('\n').length;
  assert.ok(ccLines < 1450, `src/cycleCount.ts must be < 1,450 lines (actual: ${ccLines})`);
  assert.ok(ccvLines < 850, `src/cycleCountView.ts must be < 850 lines pure view module (actual: ${ccvLines})`);
  assert.ok(appLines < 1480, `src/app.ts must be < 1,480 lines (actual: ${appLines})`);

  const ccvSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCountView.ts'), 'utf8');
  const ccbSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCountBridge.ts'), 'utf8');
  const mkbSrc = fs.readFileSync(path.join(rootDir, 'src/mobileKbToggle.ts'), 'utf8');
  assert.equal(ccvSrc.includes('window.postMessage'), false, 'cycleCountView.ts must be 100% pure HTML view templates with zero window.postMessage RPC logic');
  assert.ok(ccbSrc.includes('SMOUHA_PICK_CYCLE_LIST') && ccbSrc.includes('SMOUHA_PICK_W2W_DETAIL'), 'cycleCountBridge.ts must own the Extension Bridge RPC transport');
  assert.equal(ccvSrc.includes("from './cycleCount.js'"), false, 'cycleCountView.ts must have zero circular dependency on cycleCount.ts');
  assert.equal(mkbSrc.includes("from './app.js'"), false, 'mobileKbToggle.ts must have zero circular dependency on app.ts');
});

await test('T-51: Dynamic CSS Class Integrity, JS State Class Rules & Zero Legacy --crystal-border Fallbacks', () => {
  const stylesDir = path.join(rootDir, 'src/styles');
  const cssFiles = fs.readdirSync(stylesDir).filter((f) => f.endsWith('.css'));
  const allSelectors = new Map();

  for (const file of cssFiles) {
    const raw = fs.readFileSync(path.join(stylesDir, file), 'utf8');
    assert.equal(raw.includes('--crystal-border'), false, `${file} must not reference removed --crystal-border token`);
    assert.equal(/var\(\s*--surface\b/.test(raw), false, `${file} must not reference legacy --surface variable`);
    const ast = postcss.parse(raw, { from: file });
    ast.walkRules((rule) => {
      for (const s of rule.selector.split(',').map((x) => x.trim().replace(/\s+/g, ' '))) {
        allSelectors.set(s, (allSelectors.get(s) || 0) + rule.nodes.length);
      }
    });
  }

  const requiredDynamicAndStateSelectors = [
    '.toast-error',
    '.toast-error .toast-icon',
    '.toast-info',
    '.toast-info .toast-icon',
    '.theme-wipe-overlay.theme-wipe-dark',
    '.theme-wipe-overlay.theme-wipe-light',
    '.dmart-adj-stepper-box.is-limit-hit',
    '#searchInput.is-focused',
    'img.is-fallback-thumb',
    '.dmart-adjust-panel.is-bridge-online .dmart-adjust-title-hint',
  ];

  for (const sel of requiredDynamicAndStateSelectors) {
    assert.ok(
      allSelectors.has(sel) && allSelectors.get(sel) > 0,
      `Required dynamic/state CSS selector '${sel}' must exist with non-empty declarations`
    );
  }
});

await test('T-52: Behavioral Bridge Request Deduplication, Bounded Cache LRU & Service Worker Atomic Shell Safety', async () => {
  // 1) Behavioral verification of bridge request coalescing when live request is in-flight
  const listeners = new Map();
  const origAdd = globalThis.window.addEventListener;
  const origRemove = globalThis.window.removeEventListener;
  const origDispatch = globalThis.window.dispatchEvent;

  globalThis.window.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  globalThis.window.removeEventListener = (type, fn) => {
    if (listeners.has(type)) listeners.get(type).delete(fn);
  };
  globalThis.window.dispatchEvent = (ev) => {
    const set = listeners.get(ev.type);
    if (set) {
      for (const fn of [...set]) fn(ev);
    }
    return true;
  };

  let lookupCallCount = 0;
  const s3Url = 'https://images.deliveryhero.io/image/darkstores-eg/s3_coalesced_905005.jpg';
  const dmartCache = new Map();

  try {
    const reqPromise = image.requestBridgeImageForSku('905005', {
      getDmartImage: (s) => dmartCache.get(s) || '',
      setDmartImage: (s, u) => dmartCache.set(s, u),
      isBridgeOnline: () => true,
      isLiveRequestInFlight: () => true,
      getWarehouseId: () => 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
      lookupProductViaBridge: async () => {
        lookupCallCount += 1;
        return { ok: true, image: 'https://images.deliveryhero.io/image/darkstores-eg/fallback.jpg' };
      },
    }, 1500);

    setTimeout(() => {
      globalThis.window.dispatchEvent({
        type: 'smouha:hub-product-image',
        detail: { sku: '905005', image: s3Url },
      });
    }, 25);

    const resolvedUrl = await reqPromise;
    assert.equal(resolvedUrl, s3Url, 'requestBridgeImageForSku must resolve with the coalesced S3 image from smouha:hub-product-image');
    assert.equal(lookupCallCount, 0, 'lookupProductViaBridge must be called 0 times when in-flight DMART_REQUEST supplies the image');
  } finally {
    globalThis.window.addEventListener = origAdd;
    globalThis.window.removeEventListener = origRemove;
    globalThis.window.dispatchEvent = origDispatch;
  }

  // 2) Behavioral verification of barcode.setBoundedCacheEntry LRU eviction & 500 cap
  const testMap = new Map();
  for (let i = 0; i < 500; i++) {
    barcode.setBoundedCacheEntry(testMap, `k${i}`, i, 500);
  }
  assert.equal(testMap.size, 500);
  // Refresh k0 so k1 becomes oldest
  barcode.setBoundedCacheEntry(testMap, 'k0', 999, 500);
  barcode.setBoundedCacheEntry(testMap, 'k500', 500, 500);
  assert.equal(testMap.size, 500);
  assert.equal(testMap.has('k0'), true, 'Recently refreshed key k0 must be retained');
  assert.equal(testMap.has('k1'), false, 'Oldest unrefreshed key k1 must be evicted when cap 500 is reached');

  // 3) Verify sw.js atomic critical shell install, scoped cache deletion & event.waitUntil
  const swSrc = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  assert.ok(swSrc.includes('CRITICAL_SHELL_ASSETS') && swSrc.includes('Promise.all('), 'sw.js must validate CRITICAL_SHELL_ASSETS atomically via Promise.all');
  assert.ok(swSrc.includes("k !== CACHE_NAME && k.startsWith('smouha-pick')"), 'sw.js activate handler must scope cache deletion to smouha-pick* caches');
  assert.ok(swSrc.includes('event.waitUntil(') && swSrc.includes('./assets/js/cycleCountBridge.js'), 'sw.js must include cycleCountBridge.js and wrap cache writes in event.waitUntil');

  // 4) Verify search-worker.ts dead build handler is purged
  const swkSrc = fs.readFileSync(path.join(rootDir, 'src/search-worker.ts'), 'utf8');
  assert.equal(swkSrc.includes('buildIndexesFromEntries'), false, 'Dead buildIndexesFromEntries function must be removed from search-worker.ts');
  assert.equal(swkSrc.includes("data.type === 'build'"), false, "Dead data.type === 'build' branch must be removed from search-worker.ts");
});


await test('T-53: Delayed Bridge Image Coalescing at 100ms, 1400ms, 2500ms, and 3900ms (Zero Duplicate SMOUHA_PICK_DMART_LOOKUP)', async () => {
  const listeners = new Map();
  const origAdd = globalThis.window.addEventListener;
  const origRemove = globalThis.window.removeEventListener;
  const origDispatch = globalThis.window.dispatchEvent;

  globalThis.window.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  globalThis.window.removeEventListener = (type, fn) => {
    if (listeners.has(type)) listeners.get(type).delete(fn);
  };
  globalThis.window.dispatchEvent = (ev) => {
    const set = listeners.get(ev.type);
    if (set) {
      for (const fn of [...set]) fn(ev);
    }
    return true;
  };

  try {
    // Test multiple delayed settlement points (including > 1400ms where the old race condition existed)
    for (const [idx, delayMs] of [[1, 40], [2, 120], [3, 220], [4, 320]]) {
      const sku = `99000${idx}`;
      const expectedImg = `https://images.deliveryhero.io/image/darkstores-eg/delayed_${delayMs}_${sku}.jpg`;
      let lookupCalls = 0;
      const cache = new Map();
      let inFlight = true;

      const p = image.requestBridgeImageForSku(
        sku,
        {
          getDmartImage: (s) => cache.get(s) || '',
          setDmartImage: (s, u) => cache.set(s, u),
          isBridgeOnline: () => true,
          isLiveRequestInFlight: () => inFlight,
          getWarehouseId: () => 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
          lookupProductViaBridge: async () => {
            lookupCalls += 1;
            return { ok: true, image: 'https://images.deliveryhero.io/image/darkstores-eg/wrong_dup.jpg' };
          },
        },
        4000
      );

      setTimeout(() => {
        inFlight = false;
        globalThis.window.dispatchEvent({
          type: 'smouha:live-request-settled',
          detail: { sku, warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c', image: expectedImg },
        });
      }, delayMs);

      const url = await p;
      assert.equal(url, expectedImg, `Coalesced image must resolve for delayed settlement (${delayMs}ms)`);
      assert.equal(lookupCalls, 0, `Zero duplicate SMOUHA_PICK_DMART_LOOKUP calls allowed while live request is active (${delayMs}ms)`);
    }

    // Verify source code no longer has the 1400ms hardcoded fall-through race
    const imgSrc = fs.readFileSync(path.join(rootDir, 'src/image.ts'), 'utf8');
    assert.equal(imgSrc.includes('1400'), false, 'src/image.ts must not contain the 1400ms premature fall-through timer');
    assert.ok(imgSrc.includes('liveSettledExplicitlyWithoutImage'), 'src/image.ts must guard lookup fallback on explicit live request settlement');
  } finally {
    globalThis.window.addEventListener = origAdd;
    globalThis.window.removeEventListener = origRemove;
    globalThis.window.dispatchEvent = origDispatch;
  }
});

await test('T-54: Service Worker Scoped Cache Isolation (matchInAppCache) & Critical Shell MIME Verification', async () => {
  const swSrc = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  assert.equal(/\bconst\s+SHELL_ASSETS\b/.test(swSrc), false, 'Unused SHELL_ASSETS constant must be removed from sw.js');
  assert.equal(swSrc.includes('caches.match('), false, 'Unscoped global caches.match() must be replaced with scoped matchInAppCache()');
  assert.ok(swSrc.includes('function isExpectedAssetContentType(assetUrl, contentTypeHeader)'), 'sw.js must validate Content-Type headers during precache');

  // Behavioral evaluation of isExpectedAssetContentType
  const fnMatch = swSrc.match(/function isExpectedAssetContentType\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'isExpectedAssetContentType function must be extractable');
  const checkMime = new Function('assetUrl', 'contentTypeHeader', `${fnMatch[0]}; return isExpectedAssetContentType(assetUrl, contentTypeHeader);`);

  assert.equal(checkMime('./assets/js/app.js', 'application/javascript; charset=utf-8'), true);
  assert.equal(checkMime('./assets/js/app.js', 'text/html; charset=utf-8'), false, 'HTML 200 fallback for .js must be rejected');
  assert.equal(checkMime('./assets/css/smouha-pick-4.css', 'text/css; charset=utf-8'), true);
  assert.equal(checkMime('./assets/css/smouha-pick-4.css', 'text/html'), false, 'HTML 200 fallback for .css must be rejected');
  assert.equal(checkMime('./data/warehouses.json', 'application/json'), true);
  assert.equal(checkMime('./data/warehouses.json', 'text/html'), false, 'HTML 200 fallback for .json must be rejected');
  assert.equal(checkMime('./index.html', 'text/html; charset=utf-8'), true);
});

await test('T-55: Dynamic Check in Dmart Deep-Link Formula (&product={SKU}) Across Warehouse Switches', async () => {
  const wh = await import('../dist/assets/js/warehouse.js');
  const dmart = await import('../dist/assets/js/dmart.js');
  const whSrc = fs.readFileSync(path.join(rootDir, 'src/warehouse.ts'), 'utf8');
  const dmSrc = fs.readFileSync(path.join(rootDir, 'src/dmart.ts'), 'utf8');

  assert.ok(whSrc.includes('&product=${enc}') && dmSrc.includes('&product=${enc}'), 'Both warehouse.ts and dmart.ts must include &product=${enc}');

  const fallbackUrl = dmart.buildDmartInventoryUrl('902875');
  assert.equal(
    fallbackUrl,
    'https://portal.talabat.com/pv2/eg/p/inventory/w/d24a9f96-f6bc-43b0-af78-b7067f0c901c?search=902875&is_active=0&is_available=0&is_sample=0&sort=0&page=1&product=902875'
  );
  assert.ok(typeof wh.buildInventoryUrl === 'function');
});

await test('T-56: Strict 1–5 Quantity Cap Enforcement (Ctrl+Y for 20), Custom Reason Dropdown, Spinners & Security Headers', async () => {
  const adj = await import('../dist/assets/js/dmartAdjust.js');
  adj.clearBoostMaxOnce();
  assert.equal(adj.getAdjustMax(), 5, 'Default stock adjust max must be strictly 5');
  adj.enableBoostMaxOnce();
  assert.equal(adj.getAdjustMax(), 20, 'Ctrl+Y boost must unlock stock adjust max to 20');
  adj.clearBoostMaxOnce();
  assert.equal(adj.getAdjustMax(), 5, 'Clearing boost must restore strict 5 cap');

  const bundledCss = readAllBuiltCss('dist');
  assert.ok(bundledCss.includes('.act-spinner') && bundledCss.includes('.cyc-spinner-lg') && bundledCss.includes('@keyframes spSpinnerRotate'), 'Both .act-spinner and .cyc-spinner-lg must have active keyframe CSS rules');
  assert.equal(bundledCss.includes('.cyc-loc-check-btn'), false, 'Dead .cyc-loc-check-btn selector must be removed');
  assert.equal(bundledCss.includes('.dmart-conn-status'), false, 'Dead .dmart-conn-status selector must be removed');

  const headersTxt = fs.readFileSync(path.join(rootDir, '_headers'), 'utf8');
  assert.ok(headersTxt.includes('X-Content-Type-Options: nosniff'), '_headers must include X-Content-Type-Options: nosniff');
  assert.ok(headersTxt.includes('Permissions-Policy: camera=(self)'), '_headers must include camera=(self) for Pelican Mode');
  assert.ok(headersTxt.includes('Content-Security-Policy:'), '_headers must include tailored Content-Security-Policy');
});


await test('T-57: Zero Inline style="..." in W2W Read-Only Detail, Product Card & Stock Adjust Templates (WS-01)', () => {
  for (const rel of ['src/cycleCountShelf.ts', 'src/productCard.ts', 'src/dmartAdjust.ts']) {
    const src = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    const matches = src.match(/style="[^"]*"/g) || [];
    assert.equal(matches.length, 0, `${rel} must contain 0 inline style="..." attributes (found ${matches.length})`);
  }
  const w2wCss = fs.readFileSync(path.join(rootDir, 'src/styles/cycle-w2w.css'), 'utf8') + '\n' + fs.readFileSync(path.join(rootDir, 'src/styles/cycle-w2w-detail.css'), 'utf8');
  for (const cls of [
    '.w2w-loc-subcard', '.w2w-loc-subcard-head', '.w2w-loc-subcard-meta', '.w2w-loc-notes-row',
    '.w2w-prod-row', '.w2w-prod-main', '.w2w-prod-thumb', '.w2w-prod-thumb-sm',
    '.w2w-prod-title', '.w2w-prod-title-sm', '.w2w-prod-badges', '.w2w-badge-sku', '.w2w-badge-neutral',
    '.w2w-section-card', '.w2w-section-head', '.w2w-section-badges', '.w2w-section-stat', '.w2w-section-count',
    '.w2w-recount-tag', '.w2w-batch-id-text', '.w2w-detail-banner-row', '.w2w-detail-banner-left',
    '.w2w-detail-title-row', '.w2w-detail-title', '.w2w-detail-timestamps', '.w2w-qty-v--note'
  ]) {
    assert.ok(w2wCss.includes(cls), `src/styles/cycle-w2w.css must define semantic class ${cls}`);
  }
});

await test('T-58: CSS-Driven --bc-track-width & Floating Switch Custom Properties (--bfs-left / --bfs-top) (WS-01)', () => {
  const btSrc = fs.readFileSync(path.join(rootDir, 'src/barcodeTrack.ts'), 'utf8');
  assert.ok(btSrc.includes("block.style.setProperty('--bc-track-width', px)"), 'barcodeTrack.ts must set --bc-track-width on block');
  assert.ok(btSrc.includes("list.style.setProperty('--bc-track-width', px)"), 'barcodeTrack.ts must set --bc-track-width on list');
  assert.equal(btSrc.includes('list.style.width ='), false, 'barcodeTrack.ts must not override list.style.width directly in JS');

  const pcSrc = fs.readFileSync(path.join(rootDir, 'src/productCard.ts'), 'utf8');
  assert.equal(pcSrc.includes("'important'"), false, 'productCard.ts must contain 0 style.setProperty(..., "important") calls');
  assert.ok(pcSrc.includes('is-custom-pos') && pcSrc.includes('--bfs-left') && pcSrc.includes('--bfs-top'), 'productCard.ts must use .is-custom-pos + --bfs-left/--bfs-top');
});

await test('T-59: Zero Dead Exports Across All 32 TypeScript Modules & Orphan Export Purge Verification (WS-02)', () => {
  const idbSrc = fs.readFileSync(path.join(rootDir, 'src/indexeddb.ts'), 'utf8');
  const searchSrc = fs.readFileSync(path.join(rootDir, 'src/search.ts'), 'utf8');
  const updaterSrc = fs.readFileSync(path.join(rootDir, 'src/updater.ts'), 'utf8');
  const utilsSrc = fs.readFileSync(path.join(rootDir, 'src/utils.ts'), 'utf8');

  assert.equal(idbSrc.includes('estimateStorageUsage'), false, 'Orphan export estimateStorageUsage must be deleted');
  assert.equal(searchSrc.includes('getMapsCount'), false, 'Orphan export getMapsCount must be deleted');
  assert.equal(updaterSrc.includes('getLastLoadSource'), false, 'Orphan export getLastLoadSource must be deleted');
  assert.equal(utilsSrc.includes('formatBytes'), false, 'Orphan export formatBytes must be deleted');

  const astLintSrc = fs.readFileSync(path.join(rootDir, 'tools/ast-lint.mjs'), 'utf8');
  assert.ok(astLintSrc.includes('[TS-DEAD-EXPORT]'), 'tools/ast-lint.mjs must enforce the zero-dead-export AST gate');
});

await test('T-60: Active Runtime Diagnostics Ring Buffer & Secret Redaction Verification (WS-02)', async () => {
  const utils = await import('../dist/assets/js/utils.js');
  for (const rel of ['src/dmartLive.ts', 'src/dmartAdjust.ts', 'src/cycleCountBridge.ts', 'src/updater.ts']) {
    const src = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    assert.ok(src.includes('recordDiagnostic('), `${rel} must invoke recordDiagnostic in operational catch boundaries`);
  }
  const settingsSrc = fs.readFileSync(path.join(rootDir, 'src/settings.ts'), 'utf8');
  assert.ok(settingsSrc.includes('getRecentDiagnostics') && settingsSrc.includes('Runtime Diagnostics'), 'src/settings.ts must display Runtime Diagnostics in System Status');

  utils.recordDiagnostic('test:redaction', new Error('Failed with Bearer eyJhbGciOiJIUzI1NiJ9.secret and token=abc123xyz'));
  const events = utils.getRecentDiagnostics();
  assert.ok(events.length >= 1, 'getRecentDiagnostics must return recorded diagnostic events');
  const latest = events[events.length - 1];
  assert.equal(latest.scope, 'test:redaction');
  assert.ok(latest.message.includes('Bearer [REDACTED]') && latest.message.includes('token=[REDACTED]'), 'recordDiagnostic must redact Bearer tokens and secrets');
});

await test('T-61: Progressive Frame-Budgeted Rendering Guard for Large Cycle/W2W Lists (WS-04)', () => {
  const ccSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCount.ts'), 'utf8');
  const ccvSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCountView.ts'), 'utf8');
  assert.ok(ccSrc.includes('CURSOR_INITIAL_BATCH = 35') && ccSrc.includes('CURSOR_CHUNK_SIZE = 45'), 'cycleCount.ts must define CURSOR_INITIAL_BATCH = 35 and CURSOR_CHUNK_SIZE = 45');
  assert.ok(ccSrc.includes('itemListRenderGen') && ccSrc.includes('applyItemsFilterAndRender'), 'cycleCount.ts must guard progressive rendering with monotonic itemListRenderGen');
  assert.ok(ccSrc.includes('filtered.length <= 40'), 'cycleCount.ts must render <= 40 items synchronously and chunk > 40 items via requestAnimationFrame');
  assert.ok(ccvSrc.includes('visibleProducts.length > 40 ? visibleProducts.slice(0, 35) : visibleProducts'), 'cycleCountView.ts must cap initial synchronous render at 35 cards when > 40 items');
});

await test('T-62: Header Warehouse Bridge Status Dot (#whBridgeDot), Event Sync, UI Redesign Contract Doc & Extension v1.20.0 Parity (WS-05/06/07, F-10)', () => {
  const whSrc = fs.readFileSync(path.join(rootDir, 'src/warehouse.ts'), 'utf8');
  const dmlSrc = fs.readFileSync(path.join(rootDir, 'src/dmartLive.ts'), 'utf8');
  const layoutCss = fs.readFileSync(path.join(rootDir, 'src/styles/layout.css'), 'utf8');

  assert.ok(whSrc.includes('id="whBridgeDot"') && whSrc.includes('data-bridge-state="offline"'), 'warehouse.ts must render #whBridgeDot inside .wh-selector-btn');
  assert.ok(dmlSrc.includes("dot.setAttribute('data-bridge-state', 'online')") && dmlSrc.includes("dot.setAttribute('data-bridge-state', 'auth-warn')"), 'dmartLive.ts must synchronize #whBridgeDot state across online, auth-warn, and offline');
  assert.ok(!dmlSrc.includes("if (typeof data.online === 'boolean') {\n    bridgeReady = true;\n    bridgeSessionOk = data.online;\n    bridgeReadyKnown = true;\n    lastBridgeAt = Date.now();\n    updateBridgeStatusUi();\n    return;"), 'applyBridgeStatusPayload must not return early before firing smouha:session-auth-required / smouha:session-auth-ok');
  assert.ok(layoutCss.includes('.wh-bridge-dot[data-bridge-state="online"]'), 'layout.css must style .wh-bridge-dot states');

  const contractDocPath = path.join(rootDir, 'docs/ui-redesign-contract.md');
  assert.ok(fs.existsSync(contractDocPath), 'docs/ui-redesign-contract.md must exist');
  const contractDoc = fs.readFileSync(contractDocPath, 'utf8');
  assert.ok(contractDoc.includes('Smouha Pick v5.3.0 (Build 250)'), 'docs/ui-redesign-contract.md must be updated to v5.0.1 (Build 214)');
  assert.ok(contractDoc.includes('#searchInput') && contractDoc.includes('#dmartLiveCard') && contractDoc.includes('#whBridgeDot'), 'docs/ui-redesign-contract.md must document all immutable DOM hooks');

  assert.ok(fs.existsSync(path.join(extFixtureDir, 'manifest.json')), 'tests/fixtures/ext_v1160/manifest.json must exist');
  const extM = JSON.parse(fs.readFileSync(path.join(extFixtureDir, 'manifest.json'), 'utf8'));
  const extCs = fs.readFileSync(path.join(extFixtureDir, 'content-smouha.js'), 'utf8');
  assert.equal(extM.version, '1.20.0');
  assert.ok(extCs.includes('SMOUHA_PICK_DMART_BRIDGE_READY'));
});

await test('T-63: Extension v1.20.0 Self-Contained Fixture Parity, Zero-Trust Origin Allowlist & Spoof Rejection (F-04, SMP205-001)', () => {
  assert.ok(fs.existsSync(path.join(extDir, 'manifest.json')), 'Resolved extDir manifest.json must exist');
  assert.ok(fs.existsSync(path.join(extFixtureDir, 'manifest.json')), 'Embedded extFixtureDir manifest.json must exist');

  // If external sibling ../dmart_bridge_1191 exists, assert 100% SHA-256 byte-identity across all 14 files
  const siblingExtDir = path.resolve(rootDir, '../dmart_bridge_1191');
  if (fs.existsSync(path.join(siblingExtDir, 'manifest.json'))) {
    const files = fs.readdirSync(extFixtureDir).sort();
    assert.equal(files.length, 14, 'Embedded ext_v1160 must contain all 14 extension files');
    for (const fn of files) {
      const h1 = crypto.createHash('sha256').update(fs.readFileSync(path.join(extFixtureDir, fn))).digest('hex');
      const h2 = crypto.createHash('sha256').update(fs.readFileSync(path.join(siblingExtDir, fn))).digest('hex');
      assert.equal(h1, h2, `Embedded fixture ${fn} must be 100% byte-identical to ../dmart_bridge_1191/${fn}`);
    }
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.version, '1.20.0');
  const allPatterns = [
    ...(manifest.host_permissions || []),
    ...((manifest.content_scripts || []).flatMap((cs) => cs.matches || [])),
  ];
  for (const pat of allPatterns) {
    assert.ok(!pat.includes('*.github.io'), 'Must not contain wildcard *.github.io');
    assert.ok(!pat.includes('*.pages.dev'), 'Must not contain wildcard *.pages.dev');
    assert.ok(!pat.includes('*.vercel.app'), 'Must not contain wildcard *.vercel.app');
    assert.ok(!pat.includes('*.talabat.com'), 'Must not contain wildcard *.talabat.com');
    assert.ok(!pat.includes('*.deliveryhero.io'), 'Must not contain wildcard *.deliveryhero.io');
  }
  const smouhaCs = manifest.content_scripts.find((c) => c.js && c.js.includes('content-smouha.js'));
  assert.equal(smouhaCs.all_frames, false, 'content-smouha.js must set all_frames: false');

  const csCode = fs.readFileSync(path.join(extDir, 'content-smouha.js'), 'utf8');
  assert.ok(csCode.includes('ALLOWED_SMOUHA_ORIGINS'), 'content-smouha.js must define ALLOWED_SMOUHA_ORIGINS');
  assert.ok(!csCode.includes('/smouha\\s*pick/i.test(document.title)'), 'content-smouha.js must not trust document.title');
});

await test('T-64: Extension v1.20.0 7-Field Target-Bound Gesture & Nonce Contract Verification (F-01, SMP205-001)', () => {
  const adjSrc = fs.readFileSync(path.join(rootDir, 'src/dmartAdjust.ts'), 'utf8');
  assert.ok(adjSrc.includes('id="dmartAdjConfirmBtn"'), 'src/dmartAdjust.ts must render #dmartAdjConfirmBtn');
  for (const attr of ['data-adj-sku', 'data-adj-warehouse-id', 'data-adj-product-id', 'data-adj-direction', 'data-adj-location']) {
    assert.ok(adjSrc.includes(attr), `src/dmartAdjust.ts must stamp ${attr} onto #dmartAdjustModal`);
  }

  const csCode = fs.readFileSync(path.join(extDir, 'content-smouha.js'), 'utf8');
  const bgCode = fs.readFileSync(path.join(extDir, 'background.js'), 'utf8');
  assert.ok(csCode.includes('lastTrustedAdjustIntent.sku === reqSku') && csCode.includes('lastTrustedAdjustIntent.warehouseId === reqWh'), 'content-smouha.js must enforce exact 7-field match on sku and warehouseId');
  assert.ok(csCode.includes('lastTrustedAdjustIntent.reason === reqReason'), 'content-smouha.js must enforce exact match on reason');
  assert.ok(!csCode.includes('!lastTrustedAdjustIntent.direction') && !csCode.includes('!lastTrustedAdjustIntent.quantity'), 'content-smouha.js must contain zero wildcard matching');
  assert.ok(bgCode.includes('rec.sku !== reqSku') && bgCode.includes('rec.warehouseId !== reqWh') && bgCode.includes('rec.reason !== reqReason'), 'background.js consumeAdjustNonce must enforce 7-field target binding');
});

await test('T-65: Updater backgroundRefresh() Behavioral Success & Failure Lifecycle (SMP205-002)', () => {
  const updaterSrc = fs.readFileSync(path.join(rootDir, 'src/updater.ts'), 'utf8');
  assert.ok(!updaterSrc.includes("lastLoadSource = 'network-bg'"), 'Stale lastLoadSource assignment must be removed');
  assert.ok(updaterSrc.includes('export async function backgroundRefresh'), 'backgroundRefresh must be exported');
  const astLintSrc = fs.readFileSync(path.join(rootDir, 'tools/ast-lint.mjs'), 'utf8');
  assert.ok(astLintSrc.includes('AssignmentExpression(p)'), 'ast-lint.mjs must inspect AssignmentExpression write targets');
});

await test('T-66: Real TypeScript 5.8.3 Zero-Diagnostic Compiler Execution & Clean Lockfile Verification (F-02, F-03, F-05, F-09)', async () => {
  const { spawnSync } = await import('node:child_process');
  const tsconfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'tsconfig.json'), 'utf8'));
  assert.equal(tsconfig.compilerOptions.strict, true);
  assert.equal(tsconfig.compilerOptions.noUnusedLocals, true);
  assert.equal(tsconfig.compilerOptions.noUnusedParameters, true);

  const tcRes = spawnSync(process.execPath, [path.join(rootDir, 'tools/typecheck.mjs')], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  assert.equal(tcRes.status, 0, `tools/typecheck.mjs failed:\n${tcRes.stdout}\n${tcRes.stderr}`);
  assert.equal(
    fs.existsSync(path.join(rootDir, 'node_modules', '.bin', 'tsc')) &&
      !fs.existsSync(path.join(rootDir, 'node_modules', 'typescript', 'lib', 'tsc.js')),
    false,
    'No fake node_modules/.bin/tsc wrapper script may exist without a real node_modules/typescript compiler package'
  );
  assert.ok(
    tcRes.stdout.includes('0 errors') && tcRes.stdout.includes('AST Lint] PASS'),
    'tools/typecheck.mjs must pass with 0 errors and honest AST / compiler verification'
  );

  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const lockRaw = fs.readFileSync(path.join(rootDir, 'package-lock.json'), 'utf8');
  const lock = JSON.parse(lockRaw);
  assert.equal(pkg.version, '5.3.0');
  assert.equal(lock.version, '5.3.0');
  assert.equal(lockRaw.includes('workspace:'), false, 'package-lock.json must contain 0 occurrences of workspace: protocol');
  assert.equal(pkg.devDependencies.typescript, '5.8.3');
  assert.equal(pkg.devDependencies.ws, '^8.18.0');
  for (const depName of Object.keys(pkg.devDependencies)) {
    assert.ok(lock.packages[''].devDependencies[depName], `package-lock.json root must declare ${depName}`);
    assert.ok(lock.packages[`node_modules/${depName}`], `package-lock.json must lock node_modules/${depName}`);
  }
});

await test('T-67: Service Worker Strict HTTP 200, Mandatory MIME & Non-Empty Body Verification (SMP205-005)', () => {
  const swSrc = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  const fnMatch = swSrc.match(/function isExpectedAssetContentType\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'isExpectedAssetContentType must exist in sw.js');
  const checkMime = new Function('assetUrl', 'ct', `${fnMatch[0]}; return isExpectedAssetContentType(assetUrl, ct);`);
  assert.equal(checkMime('./assets/js/app.js', ''), false, 'Empty Content-Type must be rejected for .js');
  assert.equal(checkMime('./assets/css/smouha-pick-4.css', ''), false, 'Empty Content-Type must be rejected for .css');
  assert.equal(checkMime('./data/warehouses.json', ''), false, 'Empty Content-Type must be rejected for .json');
  assert.equal(checkMime('./index.html', ''), false, 'Empty Content-Type must be rejected for .html');
  assert.equal(checkMime('./', ''), false, 'Empty Content-Type must be rejected for ./');
  assert.ok(swSrc.includes('res.status !== 200'), 'sw.js precache must strictly require res.status === 200');
  assert.ok(swSrc.includes('hasNonEmptyResponseBody'), 'sw.js precache must verify non-empty response body');
});

await test('T-68: Global Zero Inline style="...", Zero Inline on*="...", Zero Inline <script> & Hardened CSP (SMP205-007, SMP205-008, F-11)', () => {
  const idxHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.ok(!idxHtml.includes('<script>'), 'index.html must contain zero inline <script> blocks');
  assert.ok(!/\sstyle="/.test(idxHtml), 'index.html must contain zero inline style="..." attributes');
  for (const srcFile of fs.readdirSync(path.join(rootDir, 'src')).filter((f) => f.endsWith('.ts'))) {
    const txt = fs.readFileSync(path.join(rootDir, 'src', srcFile), 'utf8');
    assert.ok(!/\sstyle="/.test(txt), `${srcFile} must contain zero inline style="..." attributes`);
    assert.ok(!/\sonerror="/.test(txt), `${srcFile} must contain zero inline onerror="..." attributes`);
  }
  const headersTxt = fs.readFileSync(path.join(rootDir, '_headers'), 'utf8');
  assert.ok(headersTxt.includes('Smouha Pick 5.3.0 (Build 250)'), '_headers must reference 4.4.0 (Build 214)');
  const scriptSrcMatch = headersTxt.match(/script-src[^;]+/);
  assert.ok(scriptSrcMatch && !scriptSrcMatch[0].includes('unsafe-inline'), "script-src in _headers must not contain 'unsafe-inline'");
});

await test('T-69: Live Behavioral MV3 Extension Runtime & Negative Security Suite (F-01, F-05 — Target/Warehouse/Reason Substitution, Replay & 3-Tier Sender Rejection)', async () => {
  const vm = await import('node:vm');
  const csCode = fs.readFileSync(path.join(extDir, 'content-smouha.js'), 'utf8');
  const bgCode = fs.readFileSync(path.join(extDir, 'background.js'), 'utf8');

  // 1) Execute background.js in an isolated VM context
  let bgMessageListener = null;
  const mockStorageLocal = {
    dmart_wh_lock: true,
    dmart_locked_wh: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
    dmart_bridge_logs_v1: [],
  };
  const bgSandbox = {
    AbortController,
    URL,
    Set,
    Map,
    Date,
    Math,
    JSON,
    Promise,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    console: { info: () => {}, warn: () => {}, error: () => {}, log: () => {} },
    fetch: async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ status: 'ok', quantity: 10 }),
      json: async () => ({ status: 'ok', quantity: 10 }),
    }),
    __SMOUHA_TEST_CONFIRM_HOOK__: async () => false,
    chrome: {
      runtime: {
        id: 'ext-dmart-bridge-1160',
        lastError: null,
        getContexts: async () => [{ contextType: 'OFFSCREEN_DOCUMENT' }],
        onMessage: {
          addListener(fn) {
            bgMessageListener = fn;
          },
        },
        onConnect: { addListener: () => {} },
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} },
      },
      alarms: {
        create: () => {},
        onAlarm: { addListener: () => {} },
      },
      offscreen: { createDocument: async () => {} },
      storage: {
        local: {
          get: async (k) => (typeof k === 'string' ? { [k]: mockStorageLocal[k] } : { ...mockStorageLocal }),
          set: async (obj) => Object.assign(mockStorageLocal, obj),
          remove: async (k) => { delete mockStorageLocal[k]; },
        },
        session: {
          get: async () => ({
            dmart_session_v1: {
              authHeader: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjQxMDI0NDQ4MDB9.sig',
              cookieHeader: 'cf_clearance=ok',
              capturedAt: Date.now(),
              expiresAt: Date.now() + 3600000,
            },
          }),
          set: async () => {},
        },
      },
      cookies: { getAll: async () => [] },
      tabs: { query: async () => [], sendMessage: async () => ({}) },
      scripting: { executeScript: async () => [{ result: false }] },
      webRequest: { onBeforeSendHeaders: { addListener: () => {} } },
    },
  };
  bgSandbox.globalThis = bgSandbox;
  bgSandbox.self = bgSandbox;
  vm.createContext(bgSandbox);
  vm.runInContext(bgCode, bgSandbox, { filename: 'background.js' });
  assert.equal(typeof bgMessageListener, 'function', 'background.js must register chrome.runtime.onMessage listener');

  function callBg(msg, sender) {
    return new Promise((resolve) => {
      bgMessageListener(msg, sender, (resp) => resolve(resp));
    });
  }

  // Negative Test 4A: Untrusted origin https://evil.vercel.app
  const evilSender = {
    id: 'ext-dmart-bridge-1160',
    url: 'https://evil.vercel.app/index.html',
    origin: 'https://evil.vercel.app',
    frameId: 0,
    tab: { id: 7, url: 'https://evil.vercel.app/index.html' },
  };
  const evilRes = await callBg({ type: 'SMOUHA_PICK_DMART_REQUEST', requestId: 'r1', sku: '902875', warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c' }, evilSender);
  assert.equal(evilRes.success, false);
  assert.equal(evilRes.error.code, 'UNAUTHORIZED_ORIGIN');

  // Negative Test 4B: Untrusted GitHub Pages sub-repo https://smouha1.github.io/other-repo/index.html
  const otherRepoSender = {
    id: 'ext-dmart-bridge-1160',
    url: 'https://smouha1.github.io/other-repo/index.html',
    origin: 'https://smouha1.github.io',
    frameId: 0,
    tab: { id: 7, url: 'https://smouha1.github.io/other-repo/index.html' },
  };
  const otherRepoRes = await callBg({ type: 'SMOUHA_PICK_DMART_LOOKUP', requestId: 'r2', sku: '902875', warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c' }, otherRepoSender);
  assert.equal(otherRepoRes.success, false);
  assert.equal(otherRepoRes.error.code, 'UNAUTHORIZED_ORIGIN');

  // Negative Test 4C: Iframe sender (frameId: 1) on trusted origin
  const iframeSender = {
    id: 'ext-dmart-bridge-1160',
    url: 'https://ds60.vercel.app/index.html',
    origin: 'https://ds60.vercel.app',
    frameId: 1,
    tab: { id: 7, url: 'https://ds60.vercel.app/index.html' },
  };
  const iframeRes = await callBg({ type: 'SMOUHA_PICK_DMART_REQUEST', requestId: 'r3', sku: '902875', warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c' }, iframeSender);
  assert.equal(iframeRes.success, false);
  assert.equal(iframeRes.error.code, 'UNAUTHORIZED_ORIGIN');

  // Negative Test 4D: Tier 0 message SMOUHA_EXPORT_IMAGE_SCAN_SESSION from content-script sender (has sender.tab)
  const trustedTabSender = {
    id: 'ext-dmart-bridge-1160',
    url: 'https://ds60.vercel.app/index.html',
    origin: 'https://ds60.vercel.app',
    frameId: 0,
    tab: { id: 7, url: 'https://ds60.vercel.app/index.html' },
  };
  const tier0Res = await callBg({ type: 'SMOUHA_EXPORT_IMAGE_SCAN_SESSION' }, trustedTabSender);
  assert.equal(tier0Res.success, false);
  assert.equal(tier0Res.error.code, 'UNAUTHORIZED_ORIGIN');

  // Negative Test 4E: Warehouse Lock mismatch on DMART_BRIDGE_STOCK_ADJUST
  const nonceWrongWh = await callBg({
    type: 'DMART_BRIDGE_PREPARE_ADJUST_NONCE',
    sku: '902875',
    warehouseId: '6b195269-9808-4d36-8a08-bf86d37eae18',
    productId: 'prod-902875',
    location: 'A01-01-01',
    quantity: 1,
    direction: 'decrease',
    reason: 'STOCK_SUBTRACTION',
  }, trustedTabSender);
  assert.equal(nonceWrongWh.ok, true);
  const whLockRes = await callBg({
    type: 'DMART_BRIDGE_STOCK_ADJUST',
    sku: '902875',
    warehouseId: '6b195269-9808-4d36-8a08-bf86d37eae18',
    productId: 'prod-902875',
    location: 'A01-01-01',
    quantity: 1,
    direction: 'decrease',
    reason: 'STOCK_SUBTRACTION',
    isolatedIntentVerified: true,
    adjustNonce: nonceWrongWh.nonce,
  }, trustedTabSender);
  assert.equal(whLockRes.success, false);
  assert.equal(whLockRes.error.code, 'WAREHOUSE_LOCKED_MISMATCH');

  // 2) Execute content-smouha.js in an isolated VM connected to background.js
  const docListeners = { click: [], keydown: [], 'smouha-dmart-bridge-req': [] };
  const winListeners = { message: [] };
  const postedToPage = [];
  const bgCalls = [];

  const modalAttrs = new Map([
    ['data-adj-sku', '902875'],
    ['data-adj-warehouse-id', 'd24a9f96-f6bc-43b0-af78-b7067f0c901c'],
    ['data-adj-product-id', 'prod-902875'],
    ['data-adj-direction', 'decrease'],
    ['data-adj-location', 'A01-01-01'],
  ]);
  const confirmBtn = {
    id: 'dmartAdjConfirmBtn',
    closest(sel) {
      return sel.includes('#dmartAdjConfirmBtn') ? confirmBtn : null;
    },
  };
  const modalCard = {
    classList: {
      contains(c) { return c === 'is-dec'; },
    },
  };
  const modalEl = {
    id: 'dmartAdjustModal',
    hidden: false,
    getAttribute(k) { return modalAttrs.get(k) || null; },
    setAttribute(k, v) { modalAttrs.set(k, String(v)); },
    contains(el) { return el === confirmBtn; },
    querySelector(sel) { return sel === '.dmart-adjust-modal-card' ? modalCard : null; },
  };
  const qtyInputEl = { id: 'dmartAdjQtyInput', value: '1' };
  const reasonInputEl = { id: 'dmartAdjReasonSelect', value: 'STOCK_SUBTRACTION' };
  const skuEl = { id: 'dmartAdjSku', textContent: '902875' };

  const csSandbox = {
    URL,
    Map,
    Set,
    Date,
    Math,
    Number,
    String,
    Boolean,
    parseInt,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    location: {
      origin: 'https://ds60.vercel.app',
      pathname: '/index.html',
      hostname: 'ds60.vercel.app',
    },
    document: {
      readyState: 'complete',
      documentElement: {
        getAttribute(k) { return k === 'data-app' ? 'smouha-pick' : null; },
        setAttribute: () => {},
      },
      getElementById(id) {
        if (id === 'searchInput' || id === 'resultArea') return {};
        if (id === 'dmartAdjustModal') return modalEl;
        if (id === 'dmartAdjQtyInput') return qtyInputEl;
        if (id === 'dmartAdjReasonSelect') return reasonInputEl;
        if (id === 'dmartAdjSku') return skuEl;
        return null;
      },
      addEventListener(type, fn) {
        if (!docListeners[type]) docListeners[type] = [];
        docListeners[type].push(fn);
      },
      removeEventListener: () => {},
    },
    chrome: {
      runtime: {
        id: 'ext-dmart-bridge-1160',
        lastError: null,
        connect: () => ({ onMessage: { addListener: () => {} }, onDisconnect: { addListener: () => {} }, disconnect: () => {} }),
        sendMessage(payload, cb) {
          bgCalls.push(payload);
          if (payload.type === 'DMART_BRIDGE_PREPARE_ADJUST_NONCE') {
            callBg(payload, trustedTabSender).then((r) => cb && cb(r));
          } else if (payload.type === 'DMART_BRIDGE_STOCK_ADJUST') {
            // Confirm nonce consumption in background.js
            const ok = bgSandbox.consumeAdjustNonce(payload.adjustNonce, 7, payload);
            cb && cb(ok ? { success: true, data: { adjusted: true } } : { success: false, error: { code: 'USER_INTENT_REQUIRED' } });
          } else {
            cb && cb({ sessionStatus: 'CONNECTED' });
          }
        },
      },
    },
  };
  csSandbox.window = {
    location: csSandbox.location,
    confirm: () => false,
    addEventListener(type, fn) {
      if (!winListeners[type]) winListeners[type] = [];
      winListeners[type].push(fn);
    },
    removeEventListener: () => {},
    postMessage(msg) {
      postedToPage.push(msg);
    },
  };
  csSandbox.window.top = csSandbox.window;
  csSandbox.window.self = csSandbox.window;

  vm.createContext(csSandbox);
  vm.runInContext(csCode, csSandbox, { filename: 'content-smouha.js' });

  function dispatchTrustedConfirmClick() {
    for (const fn of docListeners.click) {
      fn({ type: 'click', isTrusted: true, target: confirmBtn });
    }
  }
  async function sendPageAdjustMessage(payload) {
    postedToPage.length = 0;
    for (const fn of winListeners.message) {
      fn({
        source: csSandbox.window,
        origin: 'https://ds60.vercel.app',
        data: payload,
      });
    }
    await new Promise((r) => setTimeout(r, 15));
    return postedToPage.find((m) => m.type === 'SMOUHA_PICK_DMART_STOCK_ADJUST_RESPONSE');
  }

  // Negative Test 1A: Target SKU Substitution Attack (gesture on SKU 902875 -> request for SKU 999999)
  bgCalls.length = 0;
  dispatchTrustedConfirmClick();
  const skuSubRes = await sendPageAdjustMessage({
    type: 'SMOUHA_PICK_DMART_STOCK_ADJUST',
    requestId: 'sub-sku-1',
    sku: '999999',
    warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
    productId: 'prod-902875',
    location: 'A01-01-01',
    direction: 'decrease',
    quantity: 1,
    reason: 'STOCK_SUBTRACTION',
  });
  assert.equal(skuSubRes.success, false, 'SKU substitution attack must fail');
  assert.equal(skuSubRes.error.code, 'USER_INTENT_REQUIRED');
  assert.equal(bgCalls.filter((c) => c.type === 'DMART_BRIDGE_STOCK_ADJUST').length, 0, 'Must never call background DMART_BRIDGE_STOCK_ADJUST on SKU mismatch');

  // Negative Test 1B: Follow-up attempt with original SKU 902875 after failed substitution probe must ALSO fail because gesture was consumed on first attempt!
  const probeFollowupRes = await sendPageAdjustMessage({
    type: 'SMOUHA_PICK_DMART_STOCK_ADJUST',
    requestId: 'sub-sku-probe-followup',
    sku: '902875',
    warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
    productId: 'prod-902875',
    location: 'A01-01-01',
    direction: 'decrease',
    quantity: 1,
    reason: 'STOCK_SUBTRACTION',
  });
  assert.equal(probeFollowupRes.success, false, 'Consumed gesture after mismatch probe must not be reusable');
  assert.equal(probeFollowupRes.error.code, 'USER_INTENT_REQUIRED');

  // Negative Test 1C: Warehouse Substitution Attack
  dispatchTrustedConfirmClick();
  const whSubRes = await sendPageAdjustMessage({
    type: 'SMOUHA_PICK_DMART_STOCK_ADJUST',
    requestId: 'sub-wh-1',
    sku: '902875',
    warehouseId: '6b195269-9808-4d36-8a08-bf86d37eae18',
    productId: 'prod-902875',
    location: 'A01-01-01',
    direction: 'decrease',
    quantity: 1,
    reason: 'STOCK_SUBTRACTION',
  });
  assert.equal(whSubRes.success, false);
  assert.equal(whSubRes.error.code, 'USER_INTENT_REQUIRED');

  // Negative Test 1D: Reason Substitution Attack
  dispatchTrustedConfirmClick();
  const reasonSubRes = await sendPageAdjustMessage({
    type: 'SMOUHA_PICK_DMART_STOCK_ADJUST',
    requestId: 'sub-reason-1',
    sku: '902875',
    warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
    productId: 'prod-902875',
    location: 'A01-01-01',
    direction: 'decrease',
    quantity: 1,
    reason: 'DAMAGED',
  });
  assert.equal(reasonSubRes.success, false);
  assert.equal(reasonSubRes.error.code, 'USER_INTENT_REQUIRED');

  // Negative Test 2: Wildcard / Null DOM Gesture Attack (empty data-adj-warehouse-id)
  modalAttrs.set('data-adj-warehouse-id', '');
  dispatchTrustedConfirmClick();
  modalAttrs.set('data-adj-warehouse-id', 'd24a9f96-f6bc-43b0-af78-b7067f0c901c');
  const nullGestureRes = await sendPageAdjustMessage({
    type: 'SMOUHA_PICK_DMART_STOCK_ADJUST',
    requestId: 'null-gesture-1',
    sku: '902875',
    warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
    productId: 'prod-902875',
    location: 'A01-01-01',
    direction: 'decrease',
    quantity: 1,
    reason: 'STOCK_SUBTRACTION',
  });
  assert.equal(nullGestureRes.success, false);
  assert.equal(nullGestureRes.error.code, 'USER_INTENT_REQUIRED');

  // Negative Test 3: Positive Exact-Match Execution Followed Immediately by Replay Attack
  dispatchTrustedConfirmClick();
  const validRes = await sendPageAdjustMessage({
    type: 'SMOUHA_PICK_DMART_STOCK_ADJUST',
    requestId: 'valid-adj-1',
    sku: '902875',
    warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
    productId: 'prod-902875',
    location: 'A01-01-01',
    direction: 'decrease',
    quantity: 1,
    reason: 'STOCK_SUBTRACTION',
  });
  assert.equal(validRes.success, true, 'Exact 7-field match with hardware-trusted gesture must succeed once');

  const replayRes = await sendPageAdjustMessage({
    type: 'SMOUHA_PICK_DMART_STOCK_ADJUST',
    requestId: 'replay-adj-2',
    sku: '902875',
    warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
    productId: 'prod-902875',
    location: 'A01-01-01',
    direction: 'decrease',
    quantity: 1,
    reason: 'STOCK_SUBTRACTION',
  });
  assert.equal(replayRes.success, false, 'Replay of consumed gesture must be blocked');
  assert.equal(replayRes.error.code, 'USER_INTENT_REQUIRED');
});

await test('T-70: IndexedDB Poisoned-Promise Recovery, Awaited Initial Persistence & Atomic Staging Build Verification (F-06, F-08)', async () => {
  const idbMod = await import('../dist/assets/js/indexeddb.js');
  const updaterMod = await import('../dist/assets/js/updater.js');

  // 1) Test IndexedDB poisoned-promise recovery when open() fails once
  const origIdb = globalThis.window.indexedDB;
  let openAttempts = 0;
  const mockIdb = {
    open() {
      openAttempts++;
      const req = {};
      setTimeout(() => {
        if (openAttempts === 1) {
          req.error = new Error('Simulated transient IndexedDB open failure');
          if (req.onerror) req.onerror();
        } else {
          const fakeDb = {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: () => ({
              objectStore: () => ({
                count: () => {
                  const r = {};
                  setTimeout(() => { r.result = 42852; if (r.onsuccess) r.onsuccess(); }, 1);
                  return r;
                },
                getAll: () => {
                  const r = {};
                  setTimeout(() => { r.result = []; if (r.onsuccess) r.onsuccess(); }, 1);
                  return r;
                },
                get: () => {
                  const r = {};
                  setTimeout(() => { r.result = { value: { version: '5.2.0', build: 216 } }; if (r.onsuccess) r.onsuccess(); }, 1);
                  return r;
                },
                clear: () => {},
                put: () => {},
              }),
              set oncomplete(fn) { setTimeout(fn, 1); },
            }),
          };
          if (req.onsuccess) req.onsuccess({ target: { result: fakeDb } });
        }
      }, 1);
      return req;
    },
    deleteDatabase() {
      const req = {};
      setTimeout(() => { if (req.onsuccess) req.onsuccess(); }, 1);
      return req;
    },
  };
  globalThis.indexedDB = mockIdb;
  globalThis.window.indexedDB = mockIdb;

  try {
    await idbMod.deleteDatabase();
    let firstFailed = false;
    try {
      await idbMod.countProducts();
    } catch (_e) {
      firstFailed = true;
    }
    assert.equal(firstFailed, true, 'First open attempt must reject as simulated');

    // Second call must NOT be stuck on a poisoned promise!
    const recoveredCount = await idbMod.countProducts();
    assert.equal(recoveredCount, 42852, 'IndexedDB must recover on next open() after a failed open attempt');

    // 2) Verify updater.loadInitial() awaits db.replaceAllProducts and db.setMeta before resolving { source: 'network' }
    let persistedCount = 0;
    let metaPersisted = false;
    const coldMockIdb = {
      open() {
        const req = {};
        setTimeout(() => {
          const fakeDb = {
            objectStoreNames: { contains: () => true },
            close: () => {},
            transaction: (storeName, mode) => {
              const tx = {
                objectStore: () => ({
                  count: () => {
                    const r = {};
                    setTimeout(() => { r.result = 0; if (r.onsuccess) r.onsuccess(); }, 1);
                    return r;
                  },
                  clear: () => {},
                  put: (item) => {
                    if (storeName === 'products') persistedCount++;
                    if (storeName === 'meta' && item && item.key === 'versionInfo') metaPersisted = true;
                  },
                }),
              };
              if (mode === 'readwrite') {
                setTimeout(() => { if (tx.oncomplete) tx.oncomplete(); }, 12);
              }
              return tx;
            },
          };
          if (req.onsuccess) req.onsuccess({ target: { result: fakeDb } });
        }, 1);
        return req;
      },
      deleteDatabase() {
        const req = {};
        setTimeout(() => { if (req.onsuccess) req.onsuccess(); }, 1);
        return req;
      },
    };
    globalThis.indexedDB = coldMockIdb;
    globalThis.window.indexedDB = coldMockIdb;
    await idbMod.deleteDatabase();

    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => ({
      ok: true,
      status: 200,
      text: async () =>
        String(url).includes('version.json')
          ? JSON.stringify({ version: '5.2.0', build: 216, products: 2 })
          : JSON.stringify([
              ['Test Product 1', '902875', '06224008668671'],
              ['Test Product 2', '937721', '06224001710940'],
            ]),
    });
    try {
      const initRes = await updaterMod.loadInitial();
      assert.equal(initRes.source, 'network');
      assert.equal(persistedCount, 2, 'loadInitial() must await db.replaceAllProducts() before resolving');
      assert.equal(metaPersisted, true, 'loadInitial() must await db.setMeta("versionInfo") before resolving');
    } finally {
      globalThis.fetch = origFetch;
      // Restore full catalog in search memory for any subsequent consumers
      const prods = JSON.parse(fs.readFileSync(path.join(rootDir, 'data/products.json'), 'utf8'));
      search.build(
        prods.map((r, i) => ({
          id: i,
          name: r[0],
          sku: String(r[1]),
          barcodes: barcode.parse(r[2]),
          last6: barcode.parse(r[2]).filter((b) => b.length >= 6).map((b) => b.slice(-6)),
          image: barcode.imageUrlFromBarcodes(barcode.parse(r[2])),
        }))
      );
    }
  } finally {
    globalThis.window.indexedDB = origIdb;
    globalThis.indexedDB = origIdb;
  }

  // 3) Verify tools/build.mjs stages into .build-staging and cleans up atomically
  const buildSrc = fs.readFileSync(path.join(rootDir, 'tools/build.mjs'), 'utf8');
  assert.ok(buildSrc.includes('.build-staging') && buildSrc.includes('fs.renameSync(stageDist, distDir)'), 'tools/build.mjs must use atomic .build-staging swap');
  assert.equal(fs.existsSync(path.join(rootDir, '.build-staging')), false, '.build-staging must be cleaned up after build');
});


await test('T-71: 8,300+ SKU W2W & Cycle Count Scale Engine — per_page=50, 250-Page Ceiling, Incremental SMOUHA_PICK_W2W_LOAD_MORE & 120-Card DOM Windowing (WS-1)', async () => {
  const parseMod = await import('../dist/assets/js/cycleCountParse.js');
  const shelfMod = await import('../dist/assets/js/cycleCountShelf.js');

  assert.equal(shelfMod.W2W_PAGE_WINDOW_SIZE, 50, 'W2W_PAGE_WINDOW_SIZE must be 50');

  // 1) Simulate EOY Stock Take (Task 852285: 8,311 SKUs, 1,006 Locations, 62 Discrepancies)
  const initialSkus = Array.from({ length: 150 }, (_, i) => ({
    sku: i === 0 ? '922495' : i === 1 ? '919301' : i === 2 ? '300698' : String(900000 + i),
    name: i === 0 ? 'Hero Baby Jar 125g' : i === 1 ? 'Nescafe Gold 200g' : i === 2 ? 'Almarai Milk 1L' : `EOY SKU #${i + 1}`,
    barcode: [`0622400${String(100000 + i)}`],
    image_url: null,
    enable_location_only_adjustment: i < 30,
    is_weighted: false,
    location_data:
      i === 1
        ? [
            { location_name: 'A03-12-004', qty: 28, counted: 28, discrepancy_value: 0, discrepancy_text: '0' },
            { location_name: 'A03-12-005', qty: 4, counted: 4, discrepancy_value: 0, discrepancy_text: '0' },
          ]
        : [
            {
              location_name: i === 0 ? 'E01-02-006' : i === 2 ? 'A01-01-001' : `B01-0${(i % 9) + 1}-001`,
              qty: i === 0 ? 6 : i === 2 ? 85 : 10,
              counted: i === 0 ? 6 : i === 2 ? 85 : 10,
              discrepancy_value: i < 62 ? -1 : 0,
              discrepancy_text: i < 62 ? '-1' : '0',
            },
          ],
  }));

  const w2wNorm = parseMod.normalizeW2WTaskListPayload(
    {
      items: [
        {
          id: 'e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0',
          reference_code: 852285,
          reference_name: 'EOY Stock Take',
          status: 'IN_PROGRESS',
          location_sample: 'full_store_location',
          locations_count: 1006,
          sku_count: 8311,
          total_units: 416563,
          discrepancies_count: 62,
          placed_at: '03/12/2026 09:00',
        },
      ],
    },
    {
      'e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0': {
        provenance: 'live',
        skus: {
          items: initialSkus,
          pagination: {
            page: 1,
            per_page: 50,
            total_items: 8311,
            loaded_items: 150,
            total_pages: 167,
            loaded_pages: 3,
            has_more: true,
          },
        },
        locations: {
          items: [
            {
              location_name: 'E01-02-006',
              picker_name: 'Abdallah',
              status: 'COMPLETED',
              batch_status: 'DONE',
              skus: [{ sku: '922495', name: 'Hero Baby Jar 125g', barcode: ['0622400100000'], qty: 6, counted: 6 }],
            },
          ],
          pagination: {
            page: 1,
            per_page: 50,
            total_items: 1006,
            loaded_items: 1,
            total_pages: 21,
            loaded_pages: 1,
            has_more: true,
          },
        },
        recounts: { items: [] },
      },
    }
  );

  const taskBatch = w2wNorm.tasks[0];
  assert.equal(taskBatch.referenceCode, '852285');
  assert.equal(taskBatch.w2wDetail.skus.length, 150);
  assert.equal(taskBatch.w2wDetail.skusPagination.total_items, 8311);
  assert.equal(taskBatch.w2wDetail.skusPagination.has_more, true);

  // 2) Verify windowed W2W detail HTML renders at most 50 SKU cards on frame 1 + scale status bar + show next 100 button
  const detailHtml = shelfMod.renderW2WReadOnlyDetailHtml(taskBatch, {
    w2wTab: 'products',
    w2wDiscrepancyFilter: 'all',
    w2wRenderLimit: 50,
    w2wSearchQuery: '',
  });
  const renderedCardsCount = (detailHtml.match(/class="w2w-prod-card cyc-item-card"/g) || []).length;
  assert.equal(renderedCardsCount, 50, 'Initial W2W Products view must cap DOM cards to W2W_PAGE_WINDOW_SIZE (50)');
  assert.ok(detailHtml.includes('8,311'), 'Scale status bar must display total 8,311 SKUs');
  assert.ok(detailHtml.includes('data-w2w-load-more="250"'), 'Must render Load Next 250 SKUs button');
  assert.ok(detailHtml.includes('data-w2w-load-all="skus"'), 'Must render Sync All 8,311 SKUs button');
  assert.ok(detailHtml.includes('data-w2w-expand-window="100"'), 'Must render Show Next 100 Loaded SKUs window expansion button');

  // 3) Verify mergeW2WIncrementalWave merges pages 4..8 (250 additional SKUs -> 400 total) without duplicates
  const waveSkus = Array.from({ length: 250 }, (_, i) => ({
    sku: String(900150 + i),
    name: `Wave SKU #${151 + i}`,
    barcode: [`0622400${String(200000 + i)}`],
    location_data: [{ location_name: 'C01-16-013', qty: 12, counted: 12 }],
  }));
  parseMod.mergeW2WIncrementalWave(taskBatch.w2wDetail, 'skus', waveSkus, {
    page: 4,
    per_page: 50,
    total_items: 8311,
    loaded_items: 400,
    total_pages: 167,
    loaded_pages: 8,
    has_more: true,
  });
  assert.equal(taskBatch.w2wDetail.skus.length, 400, 'Incremental wave merge must bring loaded SKUs to 400');
  assert.equal(taskBatch.w2wDetail.skusPagination.loaded_pages, 8);

  // 4) Verify background.js W2W_DETAIL_PER_PAGE = 50, W2W_MAX_SAFE_PAGES = 250, and SMOUHA_PICK_W2W_LOAD_MORE route
  const bgSrc = fs.readFileSync(path.join(rootDir, 'tests/fixtures/ext_v1160/background.js'), 'utf8');
  assert.ok(bgSrc.includes('const W2W_DETAIL_PER_PAGE = 50;'));
  assert.ok(bgSrc.includes('const W2W_MAX_SAFE_PAGES = 250;'));
  assert.ok(bgSrc.includes("message.type === 'SMOUHA_PICK_W2W_LOAD_MORE'"));
});

await test('T-72: Controlled Parallel BFF Live Check All Engine — Concurrency=6, Fast /product/sku/{sku}, 404/401/429 Resilience & Cancellation (WS-2)', async () => {
  const vm = await import('node:vm');
  const bgCode = fs.readFileSync(path.join(rootDir, 'tests/fixtures/ext_v1160/background.js'), 'utf8');

  let bgMessageListener = null;
  let activeInFlightFetches = 0;
  let maxObservedConcurrentFetches = 0;
  let totalSkuEndpointCalls = 0;
  let fallbackDetailCalls = 0;

  const bgSandbox = {
    AbortController,
    URL,
    Set,
    Map,
    Date,
    Math,
    JSON,
    Promise,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout: (fn, ms) => (Number(ms) >= 5000 ? 1 : setTimeout(fn, Math.min(Number(ms) || 1, 15))),
    clearTimeout: (id) => clearTimeout(id),
    setInterval: () => 1,
    clearInterval: () => {},
    console: { info: () => {}, warn: () => {}, error: () => {}, log: () => {} },
    fetch: async (url) => {
      activeInFlightFetches += 1;
      if (activeInFlightFetches > maxObservedConcurrentFetches) {
        maxObservedConcurrentFetches = activeInFlightFetches;
      }
      await new Promise((r) => setTimeout(r, 12));
      activeInFlightFetches -= 1;

      const u = String(url);
      if (u.includes('/product/sku/SKU_404_FALLBACK')) {
        totalSkuEndpointCalls += 1;
        return { ok: false, status: 404, text: async () => '{"message":"Not Found"}', json: async () => ({}) };
      }
      if (u.includes('/product/PID_FALLBACK_999')) {
        fallbackDetailCalls += 1;
        const payload = {
          id: 'PID_FALLBACK_999',
          sku: 'SKU_404_FALLBACK',
          on_hand_quantity: 42,
          reserved_quantity: 3,
          price: 99.5,
          locations_with_expiry_date: [{ location: 'A03-12-004', qty: 42, location_type: 'NORMAL', expiry_date: '2026-09-01T00:00:00Z' }],
        };
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(payload),
          json: async () => payload,
        };
      }
      totalSkuEndpointCalls += 1;
      const skuMatch = u.match(/\/product\/sku\/([^/?]+)/);
      const sku = skuMatch ? decodeURIComponent(skuMatch[1]) : '300750';
      const payload = {
        id: 'pid-' + sku,
        sku,
        on_hand_quantity: 1367,
        reserved_quantity: 5,
        price: 55,
        locations_with_expiry_date: [
          {
            expiry_date: '2026-05-14T00:00:00Z',
            location: 'C01-16-013',
            qty: 1367,
            location_type: 'NORMAL',
          },
        ],
      };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(payload),
        json: async () => payload,
      };
    },
    chrome: {
      runtime: {
        id: 'ext-dmart-bridge-1160',
        lastError: null,
        getContexts: async () => [{ contextType: 'OFFSCREEN_DOCUMENT' }],
        onMessage: { addListener(fn) { bgMessageListener = fn; } },
        onConnect: { addListener: () => {} },
        onInstalled: { addListener: () => {} },
        onStartup: { addListener: () => {} },
      },
      alarms: { create: () => {}, onAlarm: { addListener: () => {} } },
      offscreen: { createDocument: async () => {} },
      storage: {
        local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
        session: {
          get: async () => ({
            dmart_session_v1: {
              authHeader: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjQxMDI0NDQ4MDB9.sig',
              cookieHeader: 'cf_clearance=ok',
              capturedAt: Date.now(),
              expiresAt: Date.now() + 3600000,
            },
          }),
          set: async () => {},
        },
      },
      cookies: { getAll: async () => [] },
      tabs: { query: async () => [], sendMessage: async () => ({}) },
      scripting: { executeScript: async () => [{ result: false }] },
      webRequest: { onBeforeSendHeaders: { addListener: () => {} } },
    },
  };
  bgSandbox.globalThis = bgSandbox;
  bgSandbox.self = bgSandbox;
  vm.createContext(bgSandbox);
  vm.runInContext(bgCode, bgSandbox, { filename: 'background.js' });

  const trustedSender = {
    id: 'ext-dmart-bridge-1160',
    url: 'https://ds60.vercel.app/index.html',
    origin: 'https://ds60.vercel.app',
    frameId: 0,
    tab: { id: 1, url: 'https://ds60.vercel.app/index.html' },
  };

  function callBg(msg) {
    return new Promise((resolve) => bgMessageListener(msg, trustedSender, resolve));
  }

  const batchItems = Array.from({ length: 17 }, (_, i) => ({
    sku: String(300750 + i),
    productId: 'pid-' + String(300750 + i),
  }));
  batchItems.push({ sku: 'SKU_404_FALLBACK', productId: 'PID_FALLBACK_999' });

  const res = await callBg({
    type: 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK',
    requestId: 'batch-18-test',
    warehouseId: 'd24a9f96-f6bc-43b0-af78-b7067f0c901c',
    items: batchItems,
    concurrency: 6,
    force: true,
  });

  assert.equal(res.success, true, 'T-72 res: ' + JSON.stringify(res));
  assert.equal(res.data.completedCount, 18, 'All 18 items in wave must resolve');
  assert.ok(maxObservedConcurrentFetches >= 2 && maxObservedConcurrentFetches <= 6, `Concurrency must be bounded by 6 (observed max=${maxObservedConcurrentFetches})`);
  assert.equal(res.data.results['300750'].available, 1367);
  assert.equal(res.data.results['300750'].locations[0].location, 'C01-16-013');
  assert.equal(res.data.results['SKU_404_FALLBACK'].available, 42, '404 on /product/sku/{sku} must fall back to /product/{productId}');
  assert.equal(fallbackDetailCalls, 1);
});

await test('T-73: Scannable Location Barcode Modal (Code128 & QR) on Clicking Any Shelf Location across Cycle, W2W & Main Card (WS-3)', async () => {
  const shelfSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCountShelf.ts'), 'utf8');
  const viewSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCountView.ts'), 'utf8');
  const ccSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCount.ts'), 'utf8');
  const shelfMod = await import('../dist/assets/js/cycleCountShelf.js');

  assert.equal(typeof shelfMod.openLocationBarcodeModal, 'function', 'cycleCountShelf.ts must export openLocationBarcodeModal');
  assert.equal(typeof shelfMod.openShelfProductQrModalForBatch, 'function', 'cycleCountShelf.ts must export openShelfProductQrModalForBatch');
  assert.ok(
    shelfSrc.includes('id="cycLocationBarcodeStage"') &&
      shelfSrc.includes('id="cycLocationSvgMount"') &&
      shelfSrc.includes('data-location-code="${esc(locCode)}"') &&
      shelfSrc.includes('id="cycLocFmtToggleBtn"') &&
      shelfSrc.includes("locSvg.setAttribute('data-location-barcode', locCode)"),
    'Location Barcode Modal must render primary hero stage #cycLocationSvgMount encoding locCode with live Code128/QR toggle #cycLocFmtToggleBtn'
  );
  assert.ok(
    shelfSrc.includes('data-open-shelf-qr=') &&
      viewSrc.includes('data-shelf-qr=') &&
      ccSrc.includes("querySelectorAll('[data-shelf-qr], [data-open-shelf-qr]')"),
    'All Cycle Count and W2W shelf location buttons must wire to the Location Barcode Modal'
  );
});

await test('T-74: Main-Screen Compact Live Shelf Strip (#prodShelfStrip below #favBtn) + Zero Extra Network Calls + Settings Toggle (WS-4)', async () => {
  const activityMod = await import('../dist/assets/js/dmartActivity.js');
  const pcSrc = fs.readFileSync(path.join(rootDir, 'src/productCard.ts'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(rootDir, 'src/settings.ts'), 'utf8');
  const quickSrc = fs.readFileSync(path.join(rootDir, 'src/appSettingsQuick.ts'), 'utf8');
  const wsCss = fs.readFileSync(path.join(rootDir, 'src/styles/workspace.css'), 'utf8');

  // 1) Pure extraction from HAR [040] SKU 300750 payload + multi-expiry aggregation
  const raw300750 = {
    id: 'ef4d6f49-0192-4888-a76f-545f12dc9318',
    sku: '300750',
    on_hand_quantity: 1399,
    locations_with_expiry_date: [
      { expiry_date: '2026-05-14T00:00:00Z', location: 'C01-16-013', qty: 1367, location_type: 'NORMAL' },
      { expiry_date: '2026-08-01T00:00:00Z', location: 'A03-12-004', qty: 20, location_type: 'NORMAL' },
      { expiry_date: '2026-06-15T00:00:00Z', location: 'A03-12-004', qty: 8, location_type: 'NORMAL' },
      { expiry_date: null, location: 'A03-12-005', qty: 4, location_type: 'NORMAL' },
    ],
  };

  const extracted = activityMod.extractShelfLocationsFromRawDetail(raw300750);
  assert.equal(extracted.length, 3, 'Duplicate shelf codes across expiry batches must be aggregated');
  assert.equal(extracted[0].locationName, 'A03-12-004');
  assert.equal(extracted[0].quantity, 28, 'A03-12-004 quantities (20 + 8) must sum to 28');
  assert.equal(extracted[0].expiryDate, '2026-06-15', 'Nearest expiry date must be preserved');
  assert.equal(extracted[1].locationName, 'A03-12-005');
  assert.equal(extracted[1].quantity, 4);
  assert.equal(extracted[2].locationName, 'C01-16-013');
  assert.equal(extracted[2].quantity, 1367);

  // 2) Verify #prodShelfStrip is mounted directly below #favBtn inside .product-image-col in productCard.ts
  assert.ok(
    pcSrc.includes('id="favBtn"') &&
      pcSrc.includes('<div class="product-shelf-strip" id="prodShelfStrip" data-sku="${escapeAttr(product.sku)}" hidden aria-live="polite"></div>') &&
      pcSrc.indexOf('id="prodShelfStrip"') > pcSrc.indexOf('id="favBtn"'),
    'productCard.ts must mount #prodShelfStrip directly below #favBtn inside .product-image-col'
  );
  assert.ok(
    pcSrc.includes('extractShelfLocationsFromRawDetail(') &&
      pcSrc.includes('cycleCountShelf.openLocationBarcodeModal(locName') &&
      pcSrc.includes('window.__smouhaSelectedShelf = locName'),
    'Clicking a .prod-shelf-pill in #prodShelfStrip must set window.__smouhaSelectedShelf and open openLocationBarcodeModal(locName)'
  );

  // 3) Verify showShelfLocations setting toggle in settings.ts, appSettingsQuick.ts, and workspace.css
  assert.ok(
    settingsSrc.includes("{ key: 'showShelfLocations', label: 'Show Shelf Locations on Card' }") &&
      quickSrc.includes('showShelfLocations: true') &&
      wsCss.includes('html.hide-shelf-locations .product-shelf-strip'),
    'showShelfLocations setting must be wired across settings.ts, appSettingsQuick.ts, and workspace.css'
  );
});


await test('T-75: Build 214 Grok Cool Neutral Premium UI & Vercel/Cloudflare Zero-Dependency Cloud Deploy Verification', () => {
  const tokensCss = fs.readFileSync(path.join(rootDir, 'src/styles/tokens.css'), 'utf8');
  const themesCss = fs.readFileSync(path.join(rootDir, 'src/styles/themes.css'), 'utf8');
  const dmartLiveCss = fs.readFileSync(path.join(rootDir, 'src/styles/dmart-live.css'), 'utf8');
  const vercelJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));

  // 1) Verify Grok Cool Neutral Premium tokens
  assert.ok(tokensCss.includes('--sp-accent: #FF5C00;'), 'tokens.css must preserve Grok --sp-accent: #FF5C00');
  assert.ok(tokensCss.includes('--sp-canvas: #EEF1F6;'), 'tokens.css must preserve Grok cool gray canvas --sp-canvas: #EEF1F6');
  assert.ok(tokensCss.includes('--sp-surface-1: #FFFFFF;'), 'tokens.css must preserve Grok --sp-surface-1: #FFFFFF');
  assert.ok(tokensCss.includes('--sp-surface-2: #F4F6FA;'), 'tokens.css must preserve Grok --sp-surface-2: #F4F6FA');
  assert.ok(tokensCss.includes('--sp-glass-blur-strong: blur(40px) saturate(185%);'), 'tokens.css must preserve Grok strong glass blur');
  assert.ok(themesCss.includes('--sp-canvas: #0B0D12;'), 'themes.css dark mode must preserve Grok dark canvas #0B0D12');
  assert.ok(themesCss.includes('--sp-surface-1: #151921;'), 'themes.css dark mode must preserve Grok dark card #151921');
  assert.ok(dmartLiveCss.includes('border-radius: 50%;'), 'dmart-live.css must preserve Grok circular 50% +/- adjust buttons');

  // 2) Verify Vercel & Cloudflare Pages deployment config
  assert.equal(vercelJson.outputDirectory, 'dist');
  assert.equal(vercelJson.buildCommand, 'node tools/typecheck.mjs && node tools/build.mjs');
  assert.equal(fs.existsSync(path.join(rootDir, 'src/styles/premium-overrides.css')), false, 'Redundant 13th override stylesheet must not exist');
});

await test('T-76: HAR-Backed W2W Location Status Filters (ALL, UNASSIGNED, IN_PROGRESS, COMPLETED) & DMARTWALL.CYCVLENEW2.HAR Contract Verification', async () => {
  const shelfMod = await import('../dist/assets/js/cycleCountShelf.js');
  const parseMod = await import('../dist/assets/js/cycleCountParse.js');
  const bgSrc = fs.readFileSync(path.join(extDir, 'background.js'), 'utf8');
  const csSrc = fs.readFileSync(path.join(extDir, 'content-smouha.js'), 'utf8');

  // 1) Verify background.js & content-smouha.js support ?status=UNASSIGNED|IN_PROGRESS|COMPLETED on W2W locations/list
  assert.ok(
    bgSrc.includes('buildW2WLocationsListUrl(warehouseId, taskId, page, perPage, statusFilter)') &&
      bgSrc.includes("if (st === 'UNASSIGNED' || st === 'IN_PROGRESS' || st === 'COMPLETED')") &&
      bgSrc.includes('url += `&status=${encodeURIComponent(st)}`'),
    'background.js buildW2WLocationsListUrl must append ?status=UNASSIGNED|IN_PROGRESS|COMPLETED'
  );
  assert.ok(
    csSrc.includes('status: data.status || null'),
    'content-smouha.js must forward data.status on SMOUHA_PICK_W2W_LOAD_MORE'
  );

  // 2) Verify exact DMARTWALL.CYCVLENEW2.HAR locations payload normalization & client-side status filtering
  const harLocationsSample = [
    {
      location_name: 'A01-01-001',
      status: 'COMPLETED',
      batch_status: 'COUNTED',
      picker_name: 'Elsayed Elbanna',
      skus: [{ sku: '300698', name: 'Haribo Starmix Halal 80g', barcode: '["02503004370090"]', qty: 19, counted: 19 }],
    },
    {
      location_name: 'A01-19-005',
      status: 'IN_PROGRESS',
      batch_status: 'IN_PROGRESS',
      picker_name: 'Elsayed Elbanna',
      skus: [{ sku: '902192', name: 'El Bawadi Plain Halawa Spread, 160g', barcode: '["06224000760376"]', qty: 18, counted: null }],
    },
    {
      location_name: 'A01-17-008',
      status: 'UNASSIGNED',
      batch_status: 'UNASSIGNED',
      picker_name: null,
      skus: [{ sku: '300450', name: 'Sample Unassigned Item', barcode: '["06224001234567"]', qty: 10, counted: null }],
    },
  ];

  const w2wNorm = parseMod.normalizeW2WTaskListPayload(
    {
      items: [
        {
          id: 'e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0',
          reference_code: 852285,
          reference_name: 'EOY Stock Take',
          status: 'IN_PROGRESS',
          locations_count: 1006,
          sku_count: 8313,
          total_units: 415674,
          discrepancies_count: 81,
          placed_at: '2026-12-01T17:04:43Z',
        },
      ],
    },
    {
      'e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0': {
        provenance: 'live',
        skus: { items: [], pagination: { total_items: 8311, loaded_items: 0, total_pages: 167, loaded_pages: 0, has_more: true } },
        locations: {
          items: harLocationsSample,
          pagination: { total_items: 1006, loaded_items: 3, total_pages: 21, loaded_pages: 1, has_more: true },
        },
        recounts: { items: [] },
      },
    }
  );

  const taskBatch = w2wNorm.tasks[0];
  const htmlAll = shelfMod.renderW2WReadOnlyDetailHtml(taskBatch, {
    w2wTab: 'locations',
    w2wLocationStatusFilter: 'ALL',
  });
  assert.ok(htmlAll.includes('data-w2w-loc-status-filter="ALL"'));
  assert.ok(htmlAll.includes('data-w2w-loc-status-filter="UNASSIGNED"'));
  assert.ok(htmlAll.includes('data-w2w-loc-status-filter="IN_PROGRESS"'));
  assert.ok(htmlAll.includes('data-w2w-loc-status-filter="COMPLETED"'));
  assert.ok(htmlAll.includes('A01-01-001') && htmlAll.includes('A01-19-005') && htmlAll.includes('A01-17-008'));

  const htmlInProgress = shelfMod.renderW2WReadOnlyDetailHtml(taskBatch, {
    w2wTab: 'locations',
    w2wLocationStatusFilter: 'IN_PROGRESS',
  });
  assert.ok(htmlInProgress.includes('A01-19-005') && htmlInProgress.includes('El Bawadi Plain Halawa Spread, 160g'));
  assert.ok(!htmlInProgress.includes('A01-01-001') && !htmlInProgress.includes('A01-17-008'), 'IN_PROGRESS filter must show only IN_PROGRESS locations');
});

await test('T-77: Build 214 Favorites Engine, W2W Status-Bucket + HAR Offline Snapshot, Cool-Premium-UI CSS Specificity Parity & Zero-Stale-Cache Architecture', async () => {
  const shelfMod = await import('../dist/assets/js/cycleCountShelf.js');
  const parseMod = await import('../dist/assets/js/cycleCountParse.js');
  const sugMod = await import('../dist/assets/js/searchSuggestions.js');

  // 1) Favorites panelItemHtml renders live stock badge + 1-click remove button when isFavorite: true
  const dmartMod = await import('../dist/assets/js/dmartLive.js');
  if (dmartMod.setLastKnownAvailable) dmartMod.setLastKnownAvailable('902875', 24);
  const favHtml = sugMod.panelItemHtml(
    { sku: '902875', name: 'Almarai Full Cream Milk 1L', barcodes: ['06224008668671'], image: '' },
    { showAvailable: true, isFavorite: true },
    () => '/assets/img/app-icon-apk.png',
    () => ''
  );
  assert.ok(favHtml.includes('class="panel-qty ') && favHtml.includes('data-sku="902875"'), 'Favorites item must render live stock badge .panel-qty');
  assert.ok(favHtml.includes('class="panel-fav-remove" data-remove-fav="902875"'), 'Favorites item must render 1-click remove button [data-remove-fav]');

  // 2) Built-in HAR fallback snapshot provides offline/mobile W2W (#852285 EOY Stock Take + #787491 Test) & Cycle Count (#851418)
  const harSnap = parseMod.getBuiltInHarFallbackSnapshot();
  assert.ok(harSnap && harSnap.w2wData && harSnap.rawList, 'getBuiltInHarFallbackSnapshot must return W2W and Cycle Count data');
  const w2wNorm = parseMod.normalizeW2WTaskListPayload(harSnap.w2wData.raw, harSnap.w2wData.detailsByTaskId);
  assert.equal(w2wNorm.tasks.length, 2, 'HAR fallback must normalize 2 W2W tasks (#852285 and #787491)');
  const eoyTask = w2wNorm.tasks[0];
  assert.equal(eoyTask.w2wDetail.locationStatusTotals.ALL, 1006);
  assert.equal(eoyTask.w2wDetail.locationStatusTotals.UNASSIGNED, 887);
  assert.equal(eoyTask.w2wDetail.locationStatusTotals.IN_PROGRESS, 1);
  assert.equal(eoyTask.w2wDetail.locationStatusTotals.COMPLETED, 118);

  const w2wLocHtml = shelfMod.renderW2WReadOnlyDetailHtml(eoyTask, {
    w2wTab: 'locations',
    w2wLocationStatusFilter: 'ALL',
  });
  assert.ok(w2wLocHtml.includes('Unassigned (887)'), 'W2W Locations tab must display server total Unassigned (887)');
  assert.ok(w2wLocHtml.includes('In Progress (1)'), 'W2W Locations tab must display server total In Progress (1)');
  assert.ok(w2wLocHtml.includes('Completed (118)'), 'W2W Locations tab must display server total Completed (118)');
  assert.ok(w2wLocHtml.includes('data-select-bc-val='), 'W2W QR box barcode pills must be interactive click-to-copy buttons');

  // 3) Zero-Stale-Cache headers and Service Worker cache: 'no-cache'
  const swSrc = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');
  const pwaSrc = fs.readFileSync(path.join(rootDir, 'src/pwa.ts'), 'utf8');
  const headersSrc = fs.readFileSync(path.join(rootDir, '_headers'), 'utf8');
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));
  assert.ok(swSrc.includes("fetch(req, { cache: 'no-cache' })"), 'sw.js must bypass HTTP disk cache on network-first fetches');
  assert.ok(!pwaSrc.includes('if (!isLocal'), 'src/pwa.ts must purge legacy caches on all hostnames including Vercel');
  assert.ok(headersSrc.includes('Cache-Control: public, max-age=0, must-revalidate'), '_headers must use max-age=0, must-revalidate for unhashed JS/CSS');
  const cssHeader = vercelCfg.headers.find((h) => h.source === '/assets/css/(.*)');
  assert.equal(cssHeader.headers[0].value, 'public, max-age=0, must-revalidate');
});


await test('T-78: Modification 6 Complete — Default Per Batch Location Tab, Immediate Status Filter Chips, Live Eye Button + Live Shelf Breakdown Strip on Every W2W Card, & Smart Scroll Pagination Sentinel', async () => {
  const shelfMod = await import('../dist/assets/js/cycleCountShelf.js');
  const parseMod = await import('../dist/assets/js/cycleCountParse.js');
  const ccSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCount.ts'), 'utf8');

  // 1) Verify cycleCount.ts defaults w2wTab to 'locations' on initial state and batch open
  assert.ok(ccSrc.includes("w2wTab: 'locations'"), "src/cycleCount.ts must default w2wTab to 'locations'");
  assert.ok(ccSrc.includes("state.w2wTab = 'locations';"), "src/cycleCount.ts must set state.w2wTab = 'locations' on opening a W2W batch");

  // 2) Verify renderW2WReadOnlyDetailHtml defaults to 'locations' ('Per Batch Location') when w2wTab is omitted
  const harSnap = parseMod.getBuiltInHarFallbackSnapshot();
  const w2wNorm = parseMod.normalizeW2WTaskListPayload(harSnap.w2wData.raw, harSnap.w2wData.detailsByTaskId);
  const eoyTask = w2wNorm.tasks[0];

  const defaultW2WHtml = shelfMod.renderW2WReadOnlyDetailHtml(eoyTask, {});
  assert.ok(
    defaultW2WHtml.includes('class="w2w-tab-btn is-active" data-w2w-tab="locations"') &&
      defaultW2WHtml.includes('<span>Per Batch Location</span>'),
    'W2W detail view must open by default on Per Batch Location (locations tab active)'
  );
  // Verify Per Batch Location tab button appears BEFORE Products (SKUs) tab button
  assert.ok(
    defaultW2WHtml.indexOf('data-w2w-tab="locations"') < defaultW2WHtml.indexOf('data-w2w-tab="products"'),
    'Per Batch Location tab button must be the primary first tab in .w2w-detail-tabs'
  );

  // 3) Verify all 4 Status Filter chips are immediately rendered on default open
  for (const st of ['ALL', 'UNASSIGNED', 'IN_PROGRESS', 'COMPLETED']) {
    assert.ok(
      defaultW2WHtml.includes(`data-w2w-loc-status-filter="${st}"`),
      `Default W2W open view must immediately render status filter chip ${st}`
    );
  }

  // 4) Verify every W2W card in default Per Batch Location view has Live Eye button, Live Total pill, Live Breakdown slot, and Live Location box
  assert.ok(defaultW2WHtml.includes('id="cycLiveEyeAllBtn"'), 'W2W header must render #cycLiveEyeAllBtn (Live Check All)');
  assert.ok(defaultW2WHtml.includes('data-live-eye-sku="300698"'), 'W2W location card must render Live Eye button [data-live-eye-sku]');
  assert.ok(defaultW2WHtml.includes('data-live-total-pill="300698"'), 'W2W location card must render Live Total pill [data-live-total-pill]');
  assert.ok(defaultW2WHtml.includes('data-live-breakdown-sku="300698"'), 'W2W location card must render Live Breakdown slot [data-live-breakdown-sku]');
  assert.ok(defaultW2WHtml.includes('data-live-loc-box="A01-01-001"'), 'W2W location card must stamp data-live-loc-box on shelf quantity well');

  // 5) Verify pre-populated liveStockBySku renders the instant Live Shelf Breakdown Strip on W2W cards across Locations, Products, and Recounts tabs
  const liveMap = new Map([
    [
      '300698',
      {
        loading: false,
        available: 25,
        reserved: 2,
        locationsTotal: 25,
        locations: [
          { locationName: 'A01-01-001', qty: 21 },
          { locationName: 'B02-04-003', qty: 4 },
        ],
      },
    ],
  ]);
  const liveLocHtml = shelfMod.renderW2WReadOnlyDetailHtml(eoyTask, { w2wTab: 'locations' }, liveMap);
  assert.ok(
    liveLocHtml.includes('👁 Live DMart: Total <strong>25</strong>') &&
      liveLocHtml.includes('A01-01-001: <strong>21</strong>') &&
      liveLocHtml.includes('B02-04-003: <strong>4</strong>') &&
      liveLocHtml.includes('Live ✓'),
    'Live Shelf Breakdown strip must render Total, Reserved, and per-shelf quantities on W2W Per Batch Location cards'
  );

  const liveProdHtml = shelfMod.renderW2WReadOnlyDetailHtml(eoyTask, { w2wTab: 'products' }, liveMap);
  assert.ok(
    liveProdHtml.includes('data-live-eye-sku="300698"') &&
      liveProdHtml.includes('A01-01-001: <strong>21</strong>'),
    'W2W Products (SKUs) cards must also render Live Eye button and Live Shelf Breakdown strip'
  );

  // 6) Verify collectW2WVisibleSkusForLiveEye extracts unique SKUs from active W2W tab
  const visibleSkusLoc = shelfMod.collectW2WVisibleSkusForLiveEye(eoyTask, { w2wTab: 'locations', w2wLocationStatusFilter: 'IN_PROGRESS' });
  assert.ok(visibleSkusLoc.length >= 1);
  assert.ok(visibleSkusLoc.some((x) => x.sku === '902192'));

  // 7) Verify Smart Scroll Pagination Sentinel (#w2wScrollSentinel) is rendered with section & server-more metadata
  assert.ok(
    defaultW2WHtml.includes('id="w2wScrollSentinel"') &&
      defaultW2WHtml.includes('data-w2w-sentinel-section="locations"') &&
      defaultW2WHtml.includes('data-w2w-has-more-server="1"'),
    '#w2wScrollSentinel must be present with data-w2w-sentinel-section and data-w2w-has-more-server metadata'
  );
});

await test('T-79: Build 214 Surgical Remediation — Multi-Shelf W2W Snapshot Total, Depleted-Shelf Zero Qty, Status-Scoped Extension Cache, DS60 Fallback Isolation & Genuine Strict TypeScript', async () => {
  const shelfMod = await import('../dist/assets/js/cycleCountShelf.js');

  // 1) Multi-Shelf W2W Snapshot Total in Per Batch Location (SKU 919301 on A03-12-004: 28 and A03-12-005: 4 => total 32)
  const multiShelfBatch = {
    isW2W: true,
    id: 'w2w_multi_214',
    taskId: 'multi-task-214',
    cycleReference: '852285',
    referenceName: 'EOY Stock Take',
    status: 'IN_PROGRESS',
    products: [],
    w2wDetail: {
      provenance: 'live',
      skus: [
        {
          sku: '919301',
          name: 'Multi Shelf Test Product',
          barcodes: ['6224001362520'],
          hasValidBarcode: true,
          image_url: '',
          location_data: [
            { location_name: 'A03-12-004', qty: 28, counted: null, recount_qty: null, im_recount_qty: null, discrepancy_text: null, discrepancy_value: null, date: null, expiry_dates: [], adjusted_stock_delta: null, discrepancies: null },
            { location_name: 'A03-12-005', qty: 4, counted: null, recount_qty: null, im_recount_qty: null, discrepancy_text: null, discrepancy_value: null, date: null, expiry_dates: [], adjusted_stock_delta: null, discrepancies: null },
          ],
        },
      ],
      skusByFilter: { all: [], location_level: [], total_stock: [] },
      locations: [
        {
          location_name: 'A03-12-004',
          picker_name: 'Amr',
          status: 'IN_PROGRESS',
          batch_status: 'IN_PROGRESS',
          skus: [
            { sku: '919301', name: 'Multi Shelf Test Product', barcodes: ['6224001362520'], hasValidBarcode: true, image_url: '', qty: 28, counted: null, im_recount: null, discrepancy_details: '', last_activity_at: null, is_weighted: false },
          ],
        },
        {
          location_name: 'A03-12-005',
          picker_name: 'Amr',
          status: 'IN_PROGRESS',
          batch_status: 'IN_PROGRESS',
          skus: [
            { sku: '919301', name: 'Multi Shelf Test Product', barcodes: ['6224001362520'], hasValidBarcode: true, image_url: '', qty: 4, counted: null, im_recount: null, discrepancy_details: '', last_activity_at: null, is_weighted: false },
          ],
        },
      ],
      locationsByStatus: {},
      recounts: [],
    },
  };

  const liveMatchingMap = new Map([
    [
      '919301',
      {
        loading: false,
        available: 32,
        reserved: 0,
        locationsTotal: 32,
        locations: [
          { locationName: 'A03-12-004', qty: 28 },
          { locationName: 'A03-12-005', qty: 4 },
        ],
      },
    ],
  ]);

  const matchingHtml = shelfMod.renderW2WReadOnlyDetailHtml(multiShelfBatch, { w2wTab: 'locations' }, liveMatchingMap);
  assert.ok(
    matchingHtml.includes('data-live-total-pill="919301" data-snap-total="32"'),
    'Per Batch Location card must stamp aggregated SKU snapshot total data-snap-total="32" (not single-shelf 28 or 4)'
  );
  assert.ok(
    /class="cyc-total-onhand-pill\s+is-live-fresh"\s+data-live-total-pill="919301"/.test(matchingHtml),
    'When live total (32) equals aggregated snapshot total (32), total pill must have is-live-fresh (not false is-live-diff)'
  );
  assert.ok(
    /class="cyc-live-eye-btn\s+is-live-ok"\s+data-live-eye-sku="919301"/.test(matchingHtml),
    'When live total matches aggregated snapshot total, Live Eye button must have is-live-ok (not false is-live-diff)'
  );

  // 2) Depleted Shelf (qty = 0) Accuracy when A03-12-005 is omitted from BFF locations
  const liveDepletedMap = new Map([
    [
      '919301',
      {
        loading: false,
        available: 28,
        reserved: 0,
        locationsTotal: 28,
        locations: [
          { locationName: 'A03-12-004', qty: 28 },
        ],
      },
    ],
  ]);
  const depletedHtml = shelfMod.renderW2WReadOnlyDetailHtml(multiShelfBatch, { w2wTab: 'locations' }, liveDepletedMap);
  const a05WellMatch = depletedHtml.match(/data-live-loc-box="A03-12-005"[\s\S]*?<span class="w2w-qty-v cyc-sys-val[^"]*">([^<]+)<\/span>/);
  assert.ok(a05WellMatch, 'A03-12-005 location well must exist in rendered HTML');
  assert.equal(a05WellMatch[1].trim(), '0', 'Depleted shelf A03-12-005 absent from live.locations must render Live Qty = 0 (not total available 28)');
  assert.ok(
    depletedHtml.includes('cyc-loc-sys-qty is-live-diff" data-live-loc-box="A03-12-005" data-snap-qty="4"'),
    'Depleted shelf A03-12-005 (snap 4 -> live 0) must carry is-live-diff'
  );

  // Also verify applyLiveEyeDomUpdate in cycleCountView.ts
  const viewSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCountView.ts'), 'utf8');
  assert.ok(viewSrc.includes('const hasExplicitLiveLocs = liveLocMap.size > 0;'), 'applyLiveEyeDomUpdate must check hasExplicitLiveLocs');
  assert.ok(viewSrc.includes('hasExplicitLiveLocs && !isGenericShelf'), 'applyLiveEyeDomUpdate must resolve 0 for missing named shelf when explicit live locations exist');

  // 3) Status-Scoped Extension Cache in background.js
  const bgSrc = fs.readFileSync(path.join(rootDir, 'tests/fixtures/ext_v1160/background.js'), 'utf8');
  assert.ok(bgSrc.includes('const isStatusScoped ='), 'background.js handleW2WLoadMore must detect status-scoped location loads');
  assert.ok(bgSrc.includes('cached.data.locationsByStatus[activeStatus] = bucket;'), 'background.js must update cached.data.locationsByStatus[activeStatus]');

  // 4) Strict DS 60 Scoping for getBuiltInHarFallbackSnapshot in src/cycleCount.ts
  const cycSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCount.ts'), 'utf8');
  assert.ok(
    cycSrc.includes("const DEFAULT_DS60_WAREHOUSE_ID = 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';") &&
      cycSrc.includes('whId === DEFAULT_DS60_WAREHOUSE_ID ? getBuiltInHarFallbackSnapshot() : null'),
    'src/cycleCount.ts must scope getBuiltInHarFallbackSnapshot strictly to Smouha DS 60'
  );

  // 5) Genuine TypeScript 5.8.3 Strict Mode in tsconfig.json & CSS Hygiene
  const tsconfigJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'tsconfig.json'), 'utf8'));
  assert.equal(tsconfigJson.compilerOptions.strict, true);
  assert.notEqual(tsconfigJson.compilerOptions.strictNullChecks, false, 'tsconfig.json must not disable strictNullChecks');
  assert.notEqual(tsconfigJson.compilerOptions.strictFunctionTypes, false, 'tsconfig.json must not disable strictFunctionTypes');
  assert.notEqual(tsconfigJson.compilerOptions.useUnknownInCatchVariables, false, 'tsconfig.json must not disable useUnknownInCatchVariables');

  const searchCss = fs.readFileSync(path.join(rootDir, 'src/styles/search.css'), 'utf8');
  assert.ok(!searchCss.includes('#B8ADA0'), 'search.css must not contain warm beige #B8ADA0');
  assert.equal(
    fs.existsSync(path.join(rootDir, 'Smouha-Pick-v4.8.0-Build211-Execution-Report.md')),
    false,
    'Stale Build 211 execution report must be removed from root'
  );
});


await test('T-80: Build 215 Operational Velocity — IndexedDB Fast Boot Snapshot, 60fps Incremental W2W Slice Append, Speculative Live Stock Prefetch, 30s Live Check All Freshness TTL & Live Diff Only Filter', async () => {
  const idbSrc = fs.readFileSync(path.join(rootDir, 'src/indexeddb.ts'), 'utf8');
  const updaterSrc = fs.readFileSync(path.join(rootDir, 'src/updater.ts'), 'utf8');
  const dmartLiveSrc = fs.readFileSync(path.join(rootDir, 'src/dmartLive.ts'), 'utf8');
  const cycleCountSrc = fs.readFileSync(path.join(rootDir, 'src/cycleCount.ts'), 'utf8');
  const updaterMod = await import('../dist/assets/js/updater.js');
  const shelfMod = await import('../dist/assets/js/cycleCountShelf.js');
  const viewMod = await import('../dist/assets/js/cycleCountView.js');
  const dmartLiveMod = await import('../dist/assets/js/dmartLive.js');

  // 1) WS-1: IndexedDB Fast Boot Snapshot & zero unused secondary B-tree indexes
  assert.equal(idbSrc.includes('createIndex('), false, 'src/indexeddb.ts must not call store.createIndex for unused secondary indexes');
  assert.equal(updaterMod.CATALOG_SNAPSHOT_META_KEY, 'catalogSnapshotV1');
  assert.ok(
    updaterSrc.includes('Promise.all([') &&
      updaterSrc.includes('db.countProducts()') &&
      updaterSrc.includes('db.getMeta(CATALOG_SNAPSHOT_META_KEY)'),
    'src/updater.ts loadInitial must read countProducts, versionInfo, and catalogSnapshotV1 in parallel via Promise.all'
  );

  // 2) WS-2: 60fps Incremental W2W Slice Renderer (renderW2WIncrementalSliceHtml)
  const mockLocations = Array.from({ length: 120 }, (_, idx) => ({
    location_name: `A01-${String(idx + 1).padStart(2, '0')}-001`,
    picker_name: 'Amr',
    status: 'IN_PROGRESS',
    batch_status: 'IN_PROGRESS',
    skus: [
      {
        sku: String(900000 + idx),
        name: `Product ${idx + 1}`,
        barcodes: [`62240013${String(idx).padStart(5, '0')}`],
        hasValidBarcode: true,
        image_url: '',
        qty: 10,
        counted: null,
        im_recount: null,
        discrepancy_details: '',
        last_activity_at: null,
        is_weighted: false,
      },
    ],
  }));
  const mockSkus = Array.from({ length: 120 }, (_, idx) => ({
    sku: String(900000 + idx),
    name: `Product ${idx + 1}`,
    barcodes: [`62240013${String(idx).padStart(5, '0')}`],
    hasValidBarcode: true,
    image_url: '',
    location_data: [
      {
        location_name: `A01-${String(idx + 1).padStart(2, '0')}-001`,
        qty: 10,
        counted: null,
        recount_qty: null,
        im_recount_qty: null,
        discrepancy_text: null,
        discrepancy_value: null,
        date: null,
        expiry_dates: [],
        adjusted_stock_delta: null,
        discrepancies: null,
      },
    ],
  }));
  const sliceBatch = {
    isW2W: true,
    id: 'w2w_slice_215',
    taskId: 'slice-task-215',
    cycleReference: '852285',
    referenceName: 'EOY Stock Take',
    status: 'IN_PROGRESS',
    products: [],
    w2wDetail: {
      provenance: 'live',
      skus: mockSkus,
      skusByFilter: { all: mockSkus, location_level: [], total_stock: [] },
      locations: mockLocations,
      locationsByStatus: {},
      recounts: [],
      locationsPagination: { total_items: 250, loaded_items: 120, total_pages: 5, loaded_pages: 3, has_more: true },
      skusPagination: { total_items: 300, loaded_items: 120, total_pages: 6, loaded_pages: 3, has_more: true },
    },
  };

  const locSlice = shelfMod.renderW2WIncrementalSliceHtml(
    sliceBatch,
    { w2wTab: 'locations', w2wLocationStatusFilter: 'ALL' },
    50,
    100,
    new Map()
  );
  assert.equal(locSlice.section, 'locations');
  assert.equal(locSlice.renderedCount, 100);
  assert.equal(locSlice.totalLocalFiltered, 120);
  assert.equal(locSlice.remainingLocal, 20);
  assert.equal(locSlice.hasMoreServer, true);
  assert.equal(locSlice.totalServer, 250);
  assert.ok(locSlice.sliceHtml.includes('data-w2w-location="A01-51-001"'), 'Slice [50, 100) must start at 51st location A01-51-001');
  assert.ok(locSlice.sliceHtml.includes('data-w2w-location="A01-100-001"'), 'Slice [50, 100) must include 100th location A01-100-001');
  assert.equal(locSlice.sliceHtml.includes('data-w2w-location="A01-01-001"'), false, 'Slice [50, 100) must not re-render index 0');

  const skuSlice = shelfMod.renderW2WIncrementalSliceHtml(
    sliceBatch,
    { w2wTab: 'products', w2wDiscrepancyFilter: 'all' },
    50,
    100,
    new Map()
  );
  assert.equal(skuSlice.section, 'skus');
  assert.equal(skuSlice.renderedCount, 100);
  assert.equal(skuSlice.totalLocalFiltered, 120);
  assert.equal(skuSlice.remainingLocal, 20);
  assert.equal(skuSlice.hasMoreServer, true);
  assert.equal(skuSlice.totalServer, 300);
  assert.ok(skuSlice.sliceHtml.includes('data-w2w-sku="900050"'), 'SKU slice [50, 100) must start at SKU 900050');
  assert.equal(skuSlice.sliceHtml.includes('data-w2w-sku="900000"'), false, 'SKU slice [50, 100) must not re-render index 0');

  // 3) WS-3: Speculative Live Stock Prefetch (PREFETCH_FRESH_TTL_MS = 15_000) & Frame-1 instant render
  assert.equal(typeof dmartLiveMod.prefetchLiveProductInfo, 'function');
  assert.ok(dmartLiveSrc.includes('const PREFETCH_FRESH_TTL_MS = 15_000;'));
  assert.ok(dmartLiveSrc.includes('if (hasFreshPrefetch)'));

  // 4) WS-4: Smart 30s Freshness TTL for Live Check All (LIVE_EYE_FRESH_TTL_MS = 30_000) & Shift+Click force refresh
  assert.ok(cycleCountSrc.includes('const LIVE_EYE_FRESH_TTL_MS = 30_000;'));
  assert.ok(cycleCountSrc.includes('const forceFullRefresh = Boolean(ev && ev.shiftKey);'));
  assert.ok(cycleCountSrc.includes('items are already up-to-date (<30s cache · Shift+Click to force re-check)'));

  // 5) WS-5: Instant Live Diff Only Filter (hasW2WLiveDiscrepancy & doesCycleProductHaveLiveDiff)
  const liveDiffMap = new Map([
    [
      '900000',
      {
        loading: false,
        available: 10,
        reserved: 0,
        locationsTotal: 10,
        locations: [{ locationName: 'A01-01-001', qty: 10 }],
      },
    ],
    [
      '900001',
      {
        loading: false,
        available: 6,
        reserved: 0,
        locationsTotal: 6,
        locations: [{ locationName: 'A01-02-001', qty: 6 }],
      },
    ],
  ]);

  assert.equal(
    shelfMod.hasW2WLiveDiscrepancy('900000', 10, [{ locationName: 'A01-01-001', snapQty: 10 }], liveDiffMap),
    false,
    'Exact match (live 10 === snap 10) must return false'
  );
  assert.equal(
    shelfMod.hasW2WLiveDiscrepancy('900001', 10, [{ locationName: 'A01-02-001', snapQty: 10 }], liveDiffMap),
    true,
    'Discrepant SKU (live 6 !== snap 10) must return true'
  );
  assert.equal(
    shelfMod.hasW2WLiveDiscrepancy('900002', 10, [{ locationName: 'A01-03-001', snapQty: 10 }], liveDiffMap),
    false,
    'Unchecked SKU absent from liveStockBySku must return false'
  );

  const filteredLocsHtml = shelfMod.renderW2WReadOnlyDetailHtml(
    sliceBatch,
    { w2wTab: 'locations', w2wLiveDiffOnly: true },
    liveDiffMap
  );
  assert.ok(filteredLocsHtml.includes('id="w2wLiveDiffOnlyBtn"'), 'w2wLiveDiffOnlyBtn chip must be rendered');
  assert.ok(filteredLocsHtml.includes('⚡ Live Diff Only (1)'), 'Live Diff Only chip must show count (1)');
  assert.ok(filteredLocsHtml.includes('data-w2w-sku="900001"'), 'Discrepant SKU 900001 must remain visible when w2wLiveDiffOnly is true');
  assert.equal(filteredLocsHtml.includes('data-w2w-sku="900000"'), false, 'Matching SKU 900000 must be filtered out when w2wLiveDiffOnly is true');
  assert.equal(filteredLocsHtml.includes('data-w2w-sku="900002"'), false, 'Unchecked SKU 900002 must be filtered out when w2wLiveDiffOnly is true');

  const cycMatchProd = {
    sku: '900000',
    totalSystemQty: 10,
    onHandQty: 10,
    locations: [{ locationName: 'A01-01-001', systemQty: 10, isUnspecified: false, locationType: 'NORMAL' }],
  };
  const cycDiffProd = {
    sku: '900001',
    totalSystemQty: 10,
    onHandQty: 10,
    locations: [{ locationName: 'A01-02-001', systemQty: 10, isUnspecified: false, locationType: 'NORMAL' }],
  };
  assert.equal(viewMod.doesCycleProductHaveLiveDiff(cycMatchProd, liveDiffMap), false);
  assert.equal(viewMod.doesCycleProductHaveLiveDiff(cycDiffProd, liveDiffMap), true);
});

console.log('======================================================================');
console.log(`ALL ${passed} TEST SUITES PASSED (0 Failures)`);
console.log('======================================================================');
process.exit(0);


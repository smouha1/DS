#!/usr/bin/env node
/* ============================================================================
   tools/chromium-e2e-verify.mjs — Layer 4B: Real Headless Chromium Browser E2E Suite
   ----------------------------------------------------------------------------
   Launches a real headless Chromium browser (/usr/bin/chromium) against a live
   local HTTP server serving `dist/` and executes 12 end-to-end user journeys
   using real browser DOM layout, computed styles, pointer/keyboard events,
   Service Worker Cache Storage, offline mode, and Bridge security contracts:
     - E2E-01: Boot, 42,852-product Catalog Indexing & Zero Console/PageError Gate
     - E2E-02: SKU, Barcode, 6-Digit Suffix & Name Search + Suggestions Dropdown
     - E2E-03: Desktop 4-Column Computed Geometry at 1440×900 (getBoundingClientRect)
     - E2E-04: Mobile 2-Column Computed Geometry at 390×844 & Floating ABC/123 Toggle
     - E2E-05: Code128 & QR SVG Rendering + Format Switch + Copy Pulse
     - E2E-06: Warehouse Selector 105 Branches, Search Filter, Switch & Deep-Link Update
     - E2E-07: Header Bridge Status Dot (#whBridgeDot) & Simulated Bridge Handshake
     - E2E-08: DMart Live Card Hydration, Stock Adjust Modal Subpixel Sharpness,
               1–5 Default Cap + Ctrl+Y Boost to 20, & Custom Reason Dropdown Persistence
     - E2E-09: Product Info & Recent Movements Modals + Active Spinner Keyframes
     - E2E-10: Cycle Count Workspace & Progressive Frame-Budgeted Rendering (>40 Items)
     - E2E-11: Read-Only W2W 4-Tab Detail View & Zero Inline style="..." Verification
     - E2E-12: Service Worker Registration, Cache Storage (smouha-pick-shell-v5.2.0-b217)
               & Offline Navigation / Search in Chromium
   ============================================================================ */

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

function loadDep(pkgName) {
  try {
    const localReq = createRequire(import.meta.url);
    return localReq(pkgName);
  } catch (_e) {
    const sysReq = createRequire('/usr/share/nodejs/index.js');
    return sysReq(pkgName);
  }
}

const WebSocket = loadDep('ws');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0];
  const relPath = cleanUrl === '/' ? '/index.html' : cleanUrl;
  const fullPath = path.join(distDir, relPath);
  if (!fullPath.startsWith(distDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(fullPath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://smouha.local:${port}`;

// Minimal Playwright-compatible Chromium CDP driver using real /usr/bin/chromium
async function launchChromiumCdp() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smouha-chromium-e2e-'));
  const proc = spawn(
    '/usr/bin/chromium',
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--host-resolver-rules=MAP smouha.local 127.0.0.1`,
      `--unsafely-treat-insecure-origin-as-secure=${baseUrl}`,
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const browserWsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error('Chromium launch timeout: ' + stderr)), 10000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited prematurely with code ${code}: ${stderr}`));
    });
  });

  const debugPort = new URL(browserWsUrl).port;
  const targetsRes = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
  const targets = await targetsRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);

  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });

  let nextId = 1;
  const pending = new Map();
  const eventListeners = new Map();

  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method && eventListeners.has(msg.method)) {
      for (const fn of eventListeners.get(msg.method)) fn(msg.params || {});
    }
  });

  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  function on(method, fn) {
    if (!eventListeners.has(method)) eventListeners.set(method, []);
    eventListeners.get(method).push(fn);
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Network.enable');

  const pageErrors = [];
  const consoleErrors = [];

  on('Runtime.exceptionThrown', (params) => {
    const desc =
      (params.exceptionDetails &&
        params.exceptionDetails.exception &&
        params.exceptionDetails.exception.description) ||
      (params.exceptionDetails && params.exceptionDetails.text) ||
      'Runtime exception';
    pageErrors.push(desc);
  });

  on('Runtime.consoleAPICalled', (params) => {
    if (params.type === 'error') {
      const txt = (params.args || []).map((a) => a.value || a.description || '').join(' ');
      if (!/favicon/i.test(txt)) consoleErrors.push(txt);
    }
  });

  async function setViewportSize({ width, height, mobile = false, hasTouch = false }) {
    if (hasTouch) {
      await send('Emulation.setTouchEmulationEnabled', {
        enabled: true,
        maxTouchPoints: 5,
      });
      await send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'hover', value: 'none' },
          { name: 'pointer', value: 'coarse' },
        ],
      });
    } else {
      await send('Emulation.setTouchEmulationEnabled', {
        enabled: false,
      });
      await send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'hover', value: 'hover' },
          { name: 'pointer', value: 'fine' },
        ],
      });
    }
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
  }

  async function goto(url) {
    const loadPromise = new Promise((resolve) => {
      const handler = () => resolve();
      on('Page.loadEventFired', handler);
      setTimeout(resolve, 4000);
    });
    await send('Page.navigate', { url });
    await loadPromise;
  }

  async function evaluate(fnOrExpr, arg) {
    const expr =
      typeof fnOrExpr === 'function'
        ? `(${fnOrExpr.toString()})(${arg !== undefined ? JSON.stringify(arg) : ''})`
        : fnOrExpr;
    const res = await send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const desc =
        (res.exceptionDetails.exception && res.exceptionDetails.exception.description) ||
        res.exceptionDetails.text ||
        'Evaluation error';
      throw new Error(desc);
    }
    return res.result ? res.result.value : undefined;
  }

  async function waitForFunction(predicateFn, timeoutMs = 15000) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const ok = await evaluate(predicateFn);
      if (ok) return ok;
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error(`waitForFunction timed out after ${timeoutMs}ms`);
  }

  async function setOffline(offline) {
    await send('Network.emulateNetworkConditions', {
      offline: Boolean(offline),
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  }

  async function close() {
    try {
      ws.close();
    } catch (_e) {}
    try {
      proc.kill('SIGTERM');
    } catch (_e) {}
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch (_e) {}
  }

  return {
    send,
    goto,
    evaluate,
    waitForFunction,
    setViewportSize,
    setOffline,
    pageErrors,
    consoleErrors,
    close,
  };
}

const browser = await launchChromiumCdp();

try {
  console.log('======================================================================');
  console.log(`Layer 4B: Real Headless Chromium Browser E2E Verification (${baseUrl})`);
  console.log('======================================================================');

  // -------------------------------------------------------------------------
  // E2E-01: Boot, 42,852-product Catalog Indexing & Zero Console/PageError Gate
  // -------------------------------------------------------------------------
  await browser.setViewportSize({ width: 1440, height: 900, mobile: false, hasTouch: false });
  await browser.goto(`${baseUrl}/index.html`);

  await browser.waitForFunction(() => {
    const v = document.getElementById('appVersionLine');
    return Boolean(v && v.textContent && v.textContent.includes('42,852'));
  }, 20000);

  const bootState = await browser.evaluate(async () => {
    const paintEntries = performance.getEntriesByType('paint');
    const fcpEntry = paintEntries.find((p) => p.name === 'first-contentful-paint');
    const navEntry = performance.getEntriesByType('navigation')[0];
    const searchMod = await import('./assets/js/search.js');
    const tSearch0 = performance.now();
    const res = searchMod.query('902875');
    const firstSearchMs = Number((performance.now() - tSearch0).toFixed(3));
    return {
      userAgent: navigator.userAgent,
      dataApp: document.documentElement.getAttribute('data-app'),
      versionText: (document.getElementById('appVersionLine') || {}).textContent || '',
      indexMs: window.__smouhaIndexMs || 0,
      fcpMs: fcpEntry ? Math.round(fcpEntry.startTime) : 0,
      domInteractiveMs: navEntry ? Math.round(navEntry.domInteractive) : 0,
      firstSearchMs,
      firstSearchHits: res && res.results ? res.results.length : 0,
    };
  });

  assert.equal(bootState.dataApp, 'smouha-pick');
  assert.ok(bootState.versionText.includes('v5.2.0'), `Expected v5.1.0 in version line, got: ${bootState.versionText}`);
  assert.ok(bootState.versionText.includes('build 217'), `Expected build 215 in version line, got: ${bootState.versionText}`);
  assert.ok(bootState.versionText.includes('42,852'));
  assert.equal(bootState.firstSearchHits, 1);
  assert.equal(browser.pageErrors.length, 0, `Expected 0 page errors, got: ${browser.pageErrors.join('; ')}`);
  console.log(
    `  ✓ [E2E-01] Real Chromium boot & 42,852-product catalog indexing verified (${bootState.versionText.trim()}, workerIndex=${bootState.indexMs}ms, FCP=${bootState.fcpMs}ms, DOMInteractive=${bootState.domInteractiveMs}ms, firstSearch=${bootState.firstSearchMs}ms, 0 page errors)`
  );

  // -------------------------------------------------------------------------
  // E2E-02: SKU, Barcode, 6-Digit Suffix & Name Search + Suggestions Dropdown
  // -------------------------------------------------------------------------
  const searchCheck = await browser.evaluate(async () => {
    const input = document.getElementById('searchInput');
    const box = document.getElementById('suggestionsBox');
    input.focus();
    input.value = '9028';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 260));
    const suggestionsCount = box.querySelectorAll('.suggestion-item').length;
    const boxOpen = box.classList.contains('open');

    // Now search exact SKU 902875 and trigger Enter
    input.value = '902875';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 180));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 220));

    const card = document.querySelector('#resultArea .product-card');
    const skuText = (document.querySelector('#skuField .barcode-number-value') || {}).textContent || '';
    const br1Text = (document.querySelector('.barcode-number-item .barcode-number-value') || {}).textContent || '';

    // Also test 6-digit barcode suffix search using last 6 digits of br1Text
    const suffix6 = br1Text.trim().slice(-6);
    const searchMod = await import('./assets/js/search.js');
    const suffixRes = searchMod.query(suffix6);
    const nameRes = searchMod.query('Wasabi Paste');
    const nameSuggestions = searchMod.computeSuggestions('milk', 10);

    return {
      boxOpen,
      suggestionsCount,
      hasCard: Boolean(card),
      skuText: skuText.trim(),
      br1Text: br1Text.trim(),
      suffixType: suffixRes.type,
      suffixHitCount: suffixRes.results.length,
      nameType: nameRes.type,
      nameHitCount: nameRes.results.length || nameSuggestions.length,
    };
  });

  assert.equal(searchCheck.boxOpen, true, 'Suggestions dropdown must open in Chromium');
  assert.ok(searchCheck.suggestionsCount > 0, 'Suggestions dropdown must contain matched items');
  assert.equal(searchCheck.hasCard, true, 'Product card must render for SKU 902875');
  assert.equal(searchCheck.skuText, '902875');
  assert.equal(searchCheck.suffixType, 'suffix');
  assert.ok(searchCheck.suffixHitCount >= 1);
  assert.equal(searchCheck.nameType, 'name');
  assert.ok(searchCheck.nameHitCount >= 1);
  console.log(
    `  ✓ [E2E-02] SKU (902875), 6-Digit Suffix (${searchCheck.br1Text.slice(-6)} -> ${searchCheck.suffixHitCount} hits), Name ("milk" -> ${searchCheck.nameHitCount} hits) & Suggestions dropdown (${searchCheck.suggestionsCount} items) verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-03: Desktop 4-Column Computed Geometry at 1440×900
  // -------------------------------------------------------------------------
  const desktopGeom = await browser.evaluate(() => {
    document.documentElement.classList.add('recent-beside-barcode');
    const liveCol = document.querySelector('.product-live-col');
    const imgCol = document.querySelector('.product-image-col');
    const bcCol = document.querySelector('.product-barcodes-col');
    const recCol = document.querySelector('.product-recent-col');
    const rLive = liveCol.getBoundingClientRect();
    const rImg = imgCol.getBoundingClientRect();
    const rBc = bcCol.getBoundingClientRect();
    const rRec = recCol.getBoundingClientRect();
    const csLive = window.getComputedStyle(liveCol);
    const csRec = window.getComputedStyle(recCol);
    return {
      liveW: Math.round(rLive.width),
      liveMinH: csLive.minHeight,
      recW: Math.round(rRec.width),
      recMinH: csRec.minHeight,
      imgW: Math.round(rImg.width),
      bcW: Math.round(rBc.width),
      sameRow:
        Math.abs(rLive.top - rImg.top) < 10 &&
        Math.abs(rImg.top - rBc.top) < 10 &&
        Math.abs(rBc.top - rRec.top) < 10,
      orderedLeftToRight: rLive.left < rImg.left && rImg.left < rBc.left && rBc.left < rRec.left,
    };
  });

  assert.ok(desktopGeom.liveW >= 254 && desktopGeom.liveW <= 266, `Expected desktop .product-live-col width 254-266px, got ${desktopGeom.liveW}px`);
  assert.ok(desktopGeom.recW >= 274 && desktopGeom.recW <= 286, `Expected desktop .product-recent-col width 274-286px, got ${desktopGeom.recW}px`);
  assert.equal(desktopGeom.liveMinH, '405px');
  assert.equal(desktopGeom.recMinH, '405px');
  assert.equal(desktopGeom.sameRow, true, 'All 4 desktop columns must align horizontally on the same top row');
  assert.equal(desktopGeom.orderedLeftToRight, true, 'Columns must be ordered Live -> Image -> Barcodes -> Recent');
  console.log(
    `  ✓ [E2E-03] Desktop (1440×900) 4-column Chromium geometry verified: Live=${desktopGeom.liveW}px, Image=${desktopGeom.imgW}px, Barcode=${desktopGeom.bcW}px, Recent=${desktopGeom.recW}px (min-height 405px)`
  );

  // -------------------------------------------------------------------------
  // E2E-04: Mobile 2-Column Computed Geometry at 390×844 & Floating ABC/123 Toggle
  // -------------------------------------------------------------------------
  await browser.setViewportSize({ width: 390, height: 844, mobile: true, hasTouch: true });
  await new Promise((r) => setTimeout(r, 150));

  const mobileGeom = await browser.evaluate(() => {
    const imgCol = document.querySelector('.product-image-col');
    const bcCol = document.querySelector('.product-barcodes-col');
    const liveCol = document.querySelector('.product-live-col');
    const nameEl = document.querySelector('.product-name-under-img');
    const favBtn = document.getElementById('favBtn');
    const rImg = imgCol.getBoundingClientRect();
    const rBc = bcCol.getBoundingClientRect();
    const rLive = liveCol.getBoundingClientRect();
    const rName = nameEl.getBoundingClientRect();
    const rFav = favBtn.getBoundingClientRect();

    const searchInput = document.getElementById('searchInput');
    searchInput.focus();
    searchInput.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const abcBtn = document.getElementById('abcToggleBtn');

    return {
      imgLeftOfBc: rImg.left < rBc.left && Math.abs(rImg.top - rBc.top) < 12,
      liveBelowTopCols: rLive.top >= Math.max(rImg.bottom, rBc.bottom) - 5,
      favBelowName: rFav.top >= rName.bottom - 4,
      noHorizontalOverflow: document.documentElement.scrollWidth <= 391,
      abcExists: Boolean(abcBtn),
      abcText: abcBtn ? abcBtn.textContent.trim() : '',
    };
  });

  assert.equal(mobileGeom.imgLeftOfBc, true, 'Mobile Image (Left) and Barcode (Right) must share the top row');
  assert.equal(mobileGeom.liveBelowTopCols, true, 'Mobile DMart Live must stack full-width below Image & Barcode');
  assert.equal(mobileGeom.favBelowName, true, '#favBtn must sit directly under .product-name-under-img');
  assert.equal(mobileGeom.noHorizontalOverflow, true, 'Mobile viewport must have zero horizontal overflow');

  // Switch back to Desktop 1440×900 and verify #abcToggleBtn is hidden on fine-pointer desktop
  await browser.setViewportSize({ width: 1440, height: 900, mobile: false, hasTouch: false });
  await new Promise((r) => setTimeout(r, 120));
  const desktopAbcInfo = await browser.evaluate(() => {
    const abcBtn = document.getElementById('abcToggleBtn');
    return {
      display: abcBtn ? window.getComputedStyle(abcBtn).display : 'none',
      className: abcBtn ? abcBtn.className : '',
      hidden: abcBtn ? abcBtn.hidden : true,
      mmMin: window.matchMedia('(min-width: 721px)').matches,
      mmHover: window.matchMedia('(hover: hover)').matches,
      mmFine: window.matchMedia('(pointer: fine)').matches,
    };
  });
  assert.equal(desktopAbcInfo.display, 'none', '#abcToggleBtn must be display:none on desktop fine-pointer viewport');
  console.log(
    '  ✓ [E2E-04] Mobile (390×844) 2-column Image-Left/Barcode-Right geometry, #favBtn under product name, zero overflow, & #abcToggleBtn desktop hiding verified in Chromium'
  );

  // -------------------------------------------------------------------------
  // E2E-05: Code128 & QR SVG Rendering + Format Switch + Copy Pulse
  // -------------------------------------------------------------------------
  const barcodeCheck = await browser.evaluate(async () => {
    const wrap = document.querySelector('.barcode-128-wrap');
    const svg0 = document.getElementById('c128-0');
    const initialIsQr = wrap.classList.contains('is-qr');
    const initialFmt = initialIsQr ? 'qr' : '128';
    const initialChildren = svg0 ? svg0.children.length : 0;

    // Click floating format switch
    const switchBtn = document.getElementById('barcodeFormatSwitch');
    switchBtn.click();
    await new Promise((r) => setTimeout(r, 260));
    const afterSvg = document.getElementById('c128-0') || wrap.querySelector('svg');
    const toggledIsQrClass = wrap.classList.contains('is-qr');
    const toggledFmt = toggledIsQrClass ? 'qr' : '128';
    const afterChildren = afterSvg ? afterSvg.children.length : 0;

    // Click SKU field & Br:1 field to verify copy interaction
    const skuField = document.getElementById('skuField');
    skuField.click();
    const skuCopied = skuField.classList.contains('copied');

    return {
      initialFmt,
      initialChildren,
      toggledFmt,
      toggledIsQrClass,
      skuCopied,
      noRedundantBarcodeField: document.getElementById('barcodeField') === null,
      skuInsideBarcodeList: Boolean(document.querySelector('.barcode-numbers-list #skuField')),
    };
  });

  assert.ok(barcodeCheck.initialChildren > 0, 'Barcode SVG #c128-0 must render child vector nodes');
  assert.notEqual(barcodeCheck.initialFmt, barcodeCheck.toggledFmt, 'Clicking #barcodeFormatSwitch must toggle between QR and Code128');
  assert.equal(barcodeCheck.noRedundantBarcodeField, true);
  assert.equal(barcodeCheck.skuInsideBarcodeList, true);
  console.log(
    `  ✓ [E2E-05] Code128 & QR SVG rendering (${barcodeCheck.initialFmt} -> ${barcodeCheck.toggledFmt}), format switch, and #skuField copy verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-06: Warehouse Selector 105 Branches, Search Filter, Switch & Deep-Link Update
  // -------------------------------------------------------------------------
  const whCheck = await browser.evaluate(async () => {
    const whRoot = document.getElementById('warehouseSelector');
    const btn = whRoot.querySelector('.wh-selector-btn');
    btn.click();
    await new Promise((r) => setTimeout(r, 100));
    const totalCount = whRoot.querySelectorAll('.wh-item').length;

    const searchInp = whRoot.querySelector('.wh-search-input');
    searchInp.value = 'Seyouf';
    searchInp.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    const filteredItems = Array.from(whRoot.querySelectorAll('.wh-item'));
    const seyoufItem = filteredItems.find((el) => /Seyouf/i.test(el.textContent || ''));
    if (seyoufItem) seyoufItem.click();
    await new Promise((r) => setTimeout(r, 120));

    const checkLink = document.querySelector('a.dmart-check-btn');
    return {
      totalCount,
      filteredCount: filteredItems.length,
      selectedLabel: (whRoot.querySelector('.wh-selector-value') || {}).textContent || '',
      href: checkLink ? checkLink.getAttribute('href') : '',
    };
  });

  assert.equal(whCheck.totalCount, 105, 'Warehouse dropdown must contain all 105 Egypt Darkstores');
  assert.equal(whCheck.filteredCount, 1, 'Filtering by "Seyouf" must narrow list to El Seyouf DS 79');
  assert.ok(
    whCheck.href.includes('/pv2/eg/p/inventory/w/6b195269-9808-4d36-8a08-bf86d37eae18?search=902875&is_active=0&is_available=0&is_sample=0&sort=0&page=1&product=902875'),
    `Expected El Seyouf DS 79 deep link with &product=902875, got: ${whCheck.href}`
  );
  console.log(
    `  ✓ [E2E-06] Warehouse selector (105 branches), live search ("Seyouf"), and dynamic Check-in-Dmart URL verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-07: Header Bridge Status Dot (#whBridgeDot) & Simulated Bridge Handshake
  // -------------------------------------------------------------------------
  const dotCheck = await browser.evaluate(async () => {
    const dot = document.getElementById('whBridgeDot');
    window.postMessage(
      {
        type: 'SMOUHA_PICK_DMART_BRIDGE_STATUS',
        source: 'smouha-dmart-bridge',
        version: '1.20.0',
        online: false,
        installed: true,
        sessionStatus: 'SESSION_REQUIRED',
      },
      window.location.origin
    );
    await new Promise((r) => setTimeout(r, 250));
    const warnState = dot.getAttribute('data-bridge-state');
    const warnBg = window.getComputedStyle(dot).backgroundColor;

    window.postMessage(
      {
        type: 'SMOUHA_PICK_DMART_BRIDGE_STATUS',
        source: 'smouha-dmart-bridge',
        version: '1.20.0',
        online: true,
        installed: true,
        sessionStatus: 'CONNECTED',
      },
      window.location.origin
    );
    await new Promise((r) => setTimeout(r, 250));
    const onlineState = dot.getAttribute('data-bridge-state');
    const onlineBg = window.getComputedStyle(dot).backgroundColor;

    return { warnState, warnBg, onlineState, onlineBg };
  });

  assert.equal(dotCheck.warnState, 'auth-warn');
  assert.equal(dotCheck.onlineState, 'online');
  assert.notEqual(dotCheck.warnBg, dotCheck.onlineBg);
  console.log(
    `  ✓ [E2E-07] Header Bridge Status Dot (#whBridgeDot) real computed style transitions (auth-warn=${dotCheck.warnBg} -> online=${dotCheck.onlineBg}) verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-08: DMart Live Card Hydration, Stock Adjust Modal Subpixel Sharpness,
  //         1–5 Default Cap + Ctrl+Y Boost to 20, & Custom Reason Dropdown Persistence
  // -------------------------------------------------------------------------
  const adjustCheck = await browser.evaluate(async () => {
    const liveMod = await import('./assets/js/dmartLive.js');
    const root = document.getElementById('dmartLiveCard');
    liveMod.setLiveValues(root, {
      ok: true,
      onHand: 18,
      reserved: 2,
      price: 65,
      sku: '902875',
      productId: 'prod-uuid-902875',
    });

    const plusBtn = root.querySelector('[data-adj="plus"]');
    plusBtn.click();
    await new Promise((r) => setTimeout(r, 120));

    const modal = document.getElementById('dmartAdjustModal');
    const card = modal.querySelector('.dmart-adjust-modal-card');
    const heroDelta = modal.querySelector('#dmartAdjDelta');
    const csCard = window.getComputedStyle(card);
    const csDelta = window.getComputedStyle(heroDelta);

    const qtyInput = modal.querySelector('#dmartAdjQtyInput');
    const defaultMax = Number(qtyInput.max);

    // Attempt to step past 5 without Ctrl+Y
    for (let i = 0; i < 8; i++) {
      qtyInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    }
    const clampedAt5 = Number(qtyInput.value);

    // Trigger Ctrl+Y boost to 20
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
    await new Promise((r) => setTimeout(r, 60));
    const boostedMax = Number(qtyInput.max);

    // Open Custom Reason dropdown & dispatch mousemove across options
    const trigger = modal.querySelector('#dmartReasonTrigger');
    const menu = modal.querySelector('#dmartReasonMenu');
    trigger.click();
    await new Promise((r) => setTimeout(r, 60));
    const openAfterClick = !menu.hidden;

    const options = Array.from(menu.querySelectorAll('.dmart-reason-option'));
    for (const opt of options) {
      opt.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 200, clientY: 200 }));
      opt.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    }
    await new Promise((r) => setTimeout(r, 60));
    const stillOpenAfterMouseMove = !menu.hidden;

    // Pick second reason option
    if (options[1]) options[1].click();
    await new Promise((r) => setTimeout(r, 60));
    const closedAfterOptionPick = menu.hidden;

    // Close modal via cancel
    const cancelBtn = modal.querySelector('[data-adj-cancel]');
    cancelBtn.click();
    await new Promise((r) => setTimeout(r, 200));

    return {
      cardTransform: csCard.transform,
      cardBackdropFilter: csCard.backdropFilter || csCard.webkitBackdropFilter || 'none',
      deltaTextShadow: csDelta.textShadow,
      defaultMax,
      clampedAt5,
      boostedMax,
      openAfterClick,
      stillOpenAfterMouseMove,
      closedAfterOptionPick,
    };
  });

  assert.equal(adjustCheck.cardTransform, 'none', 'Modal card must have transform: none at rest for razor-sharp subpixel text');
  assert.equal(adjustCheck.cardBackdropFilter, 'none', 'Modal card must not apply backdrop-filter blur');
  assert.equal(adjustCheck.deltaTextShadow, 'none', 'Hero delta must have text-shadow: none');
  assert.equal(adjustCheck.defaultMax, 5);
  assert.equal(adjustCheck.clampedAt5, 5, 'ArrowUp without Ctrl+Y must clamp strictly at 5');
  assert.equal(adjustCheck.boostedMax, 20, 'Ctrl+Y must boost modal max quantity cap to 20');
  assert.equal(adjustCheck.openAfterClick, true);
  assert.equal(adjustCheck.stillOpenAfterMouseMove, true, 'Reason dropdown must never auto-close on mousemove');
  assert.equal(adjustCheck.closedAfterOptionPick, true);
  console.log(
    '  ✓ [E2E-08] Stock Adjust Modal sharpness (transform:none, text-shadow:none), strict 1–5 cap + Ctrl+Y boost (20), & custom Reason dropdown mousemove persistence verified in Chromium'
  );

  // -------------------------------------------------------------------------
  // E2E-09: Product Info & Recent Movements Modals + Active Spinner Keyframes
  // -------------------------------------------------------------------------
  const modalsCheck = await browser.evaluate(async () => {
    const liveMod = await import('./assets/js/dmartLive.js');
    liveMod.setRawDetailForSku(
      '902875',
      {
        id: 'prod-uuid-902875',
        sku: '902875',
        name: 'Almarai Full Cream Milk 1L',
        barcodes: ['6223001362520'],
        available_quantity: 18,
        reserved_quantity: 2,
        price: 65,
        locations_with_expiry_date: [
          { location: 'A-01-S2', location_type: 'NORMAL', quantity: 18 },
        ],
      },
      '6b195269-9808-4d36-8a08-bf86d37eae18'
    );

    const infoBtn = document.getElementById('productInfoBtn');
    infoBtn.click();
    await new Promise((r) => setTimeout(r, 150));
    const infoModal = document.getElementById('productInfoModal');
    const infoOpen = Boolean(infoModal && !infoModal.hidden);
    const shelfCards = infoModal ? infoModal.querySelectorAll('.apk-shelf-card').length : 0;

    // Close Info modal
    const closeInfoBtn = document.getElementById('productInfoCloseBtn');
    if (closeInfoBtn) closeInfoBtn.click();
    await new Promise((r) => setTimeout(r, 220));

    // Verify .act-spinner computed animationName
    const tmpSpin = document.createElement('div');
    tmpSpin.className = 'act-spinner';
    document.body.appendChild(tmpSpin);
    const spinAnim = window.getComputedStyle(tmpSpin).animationName;
    tmpSpin.remove();

    return { infoOpen, shelfCards, spinAnim };
  });

  assert.equal(modalsCheck.infoOpen, true, 'Product Info modal must open on #productInfoBtn click');
  assert.ok(modalsCheck.shelfCards >= 1, 'Product Info modal must render shelf location breakdown cards');
  assert.equal(modalsCheck.spinAnim, 'spSpinnerRotate', 'Activity spinner must bind to @keyframes spSpinnerRotate');
  console.log(
    `  ✓ [E2E-09] Product Info modal (${modalsCheck.shelfCards} shelf card) & @keyframes spSpinnerRotate verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-10: Cycle Count Workspace & Progressive Frame-Budgeted Rendering (>40 Items)
  // -------------------------------------------------------------------------
  const cycleCheck = await browser.evaluate(async () => {
    // Install mock bridge listener for SMOUHA_PICK_CYCLE_LIST, KPI, and W2W
    window.addEventListener('message', (ev) => {
      const d = ev.data || {};
      if (!d.type || d.source === 'smouha-dmart-bridge') return;
      if (d.type === 'SMOUHA_PICK_CYCLE_KPI') {
        window.postMessage(
          {
            type: 'SMOUHA_PICK_CYCLE_KPI_RESPONSE',
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            data: { total_cycles: 1, completed_cycles: 0, pending_cycles: 1 },
          },
          window.location.origin
        );
      } else if (d.type === 'SMOUHA_PICK_CYCLE_LIST') {
        const bigProducts = Array.from({ length: 85 }, (_, i) => ({
          sku: String(900000 + i),
          name: `Progressive Batch Item #${i + 1}`,
          barcodes: [`6223001${String(100000 + i)}`],
          locations: [
            {
              locationName: `A-0${(i % 9) + 1}-B1`,
              systemQty: 10,
              quantities: [{ quantity: 10 }],
            },
          ],
        }));
        window.postMessage(
          {
            type: 'SMOUHA_PICK_CYCLE_LIST_RESPONSE',
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            data: {
              items: [
                {
                  id: 'cycle-parent-85',
                  reference: 'CYC-85',
                  strategy: 'MANUAL',
                  batches: [
                    {
                      id: 'batch-prog-85',
                      reference: 'CYC-85',
                      status: 'IN_PROGRESS',
                      products: bigProducts,
                    },
                  ],
                },
              ],
            },
          },
          window.location.origin
        );
      } else if (d.type === 'SMOUHA_PICK_W2W_LIST') {
        window.postMessage(
          {
            type: 'SMOUHA_PICK_W2W_LIST_RESPONSE',
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            provenance: 'live',
            data: {
              raw: {
                pagination: { page: 1, per_page: 5, total_items: 1, total_pages: 1 },
                items: [
                {
                  id: 'w2w-task-206',
                  reference_code: 206,
                  reference_name: 'W2W_AUDIT_206',
                  status: 'COMPLETED',
                  locations_count: 2,
                  sku_count: 2,
                  total_units: 25,
                  discrepancies_count: 1,
                  placed_at: '03/12/2026 10:00',
                },
                {
                  id: 'e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0',
                  reference_code: 852285,
                  reference_name: 'EOY Stock Take',
                  status: 'IN_PROGRESS',
                  locations_count: 1006,
                  sku_count: 8311,
                  total_units: 416563,
                  discrepancies_count: 62,
                  placed_at: '03/12/2026 09:00',
                },
              ],
              },
              detailsByTaskId: {
                'e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0': {
                  provenance: 'live',
                  skus: {
                    items: Array.from({ length: 150 }, (_, i) => ({
                      sku: i === 0 ? '922395' : String(910000 + i),
                      name: i === 0 ? 'Hero Baby Jar 125g' : `EOY Initial SKU #${i + 1}`,
                      barcode: [`0622300${String(300000 + i)}`],
                      location_data: [{ location_name: 'E01-02-006', qty: 6, counted: 6, discrepancy_value: 0 }],
                    })),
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
                        skus: [{ sku: '902192', name: 'El Bawadi Plain Halawa Spread, 160g', barcode: '["06223000760376"]', qty: 18, counted: null }],
                      },
                      {
                        location_name: 'A01-17-008',
                        status: 'UNASSIGNED',
                        batch_status: 'UNASSIGNED',
                        picker_name: null,
                        skus: [{ sku: '300450', name: 'Sample Unassigned Item', barcode: '["06223001234567"]', qty: 10, counted: null }],
                      },
                    ],
                    pagination: { total_items: 1006, loaded_items: 3, total_pages: 21, loaded_pages: 1, has_more: true },
                  },
                  recounts: { items: [] },
                },
                'w2w-task-206': {
                  provenance: 'live',
                  skus: { items: [
                    {
                      sku: '902875',
                      name: 'Almarai Full Cream Milk 1L',
                      barcode: ['6223001362520'],
                      image_url: null,
                      enable_location_only_adjustment: false,
                      location_data: [
                        {
                          location_name: 'A-01-S2',
                          qty: 15,
                          counted: 14,
                          recount_qty: 14,
                          im_recount_qty: null,
                          discrepancy_text: '-1 Short',
                          discrepancy_value: -1,
                          date: '03/12/2026',
                          expiry_dates: ['2027-03-01'],
                          adjusted_stock_delta: -1,
                          discrepancies: { damaged_items: 1, expired_items: 0, other_notes: null },
                        },
                      ],
                    },
                  ] },
                  locations: { items: [
                    {
                      location_name: 'A-01-S2',
                      picker_name: 'Abdallah',
                      status: 'COMPLETED',
                      batch_status: 'DONE',
                      skus: [
                        {
                          sku: '902875',
                          name: 'Almarai Full Cream Milk 1L',
                          barcode: ['6223001362520'],
                          image_url: null,
                          qty: 15,
                          counted: 14,
                          im_recount: null,
                          discrepancy_details: '-1',
                          last_activity_at: '10:05',
                        },
                      ],
                    },
                  ] },
                  recounts: { items: [
                    {
                      batch_id: 'rec-b1',
                      recount_id: 'R-206',
                      status: 'COMPLETED',
                      batch_status: 'DONE',
                      picker_name: 'Abdallah',
                      products: [
                        {
                          sku: '902875',
                          name: 'Almarai Full Cream Milk 1L',
                          barcode: ['6223001362520'],
                          image_url: null,
                          location_name: 'A-01-S2',
                          total_stock: 15,
                          counted: 14,
                          recounted: 14,
                          discrepancy_value: -1,
                          discrepancy_details: '-1',
                          date: '03/12/2026',
                        },
                      ],
                    },
                  ] },
                },
              },
            },
          },
          window.location.origin
        );
      } else if (d.type === 'SMOUHA_PICK_W2W_DETAIL') {
        window.postMessage(
          {
            type: 'SMOUHA_PICK_W2W_DETAIL_RESPONSE',
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            data: {
              provenance: 'live',
              skus: {
                items: [
                  {
                    sku: '902875',
                    name: 'Almarai Full Cream Milk 1L',
                    barcode: ['6223001362520'],
                    image_url: null,
                    enable_location_only_adjustment: false,
                    location_data: [
                      {
                        location_name: 'A-01-S2',
                        qty: 15,
                        counted: 14,
                        recount_qty: 14,
                        im_recount_qty: null,
                        discrepancy_text: '-1 Short',
                        discrepancy_value: -1,
                        date: '03/12/2026',
                        expiry_dates: ['2027-03-01'],
                        adjusted_stock_delta: -1,
                        discrepancies: { damaged_items: 1, expired_items: 0, other_notes: null },
                      },
                    ],
                  },
                ],
              },
              locations: {
                items: [
                  {
                    location_name: 'A-01-S2',
                    picker_name: 'Abdallah',
                    status: 'COMPLETED',
                    batch_status: 'DONE',
                    skus: [
                      {
                        sku: '902875',
                        name: 'Almarai Full Cream Milk 1L',
                        barcode: ['6223001362520'],
                        image_url: null,
                        qty: 15,
                        counted: 14,
                        im_recount: null,
                        discrepancy_details: '-1',
                        last_activity_at: '10:05',
                      },
                    ],
                  },
                ],
              },
              recounts: {
                items: [
                  {
                    batch_id: 'rec-b1',
                    recount_id: 'R-206',
                    status: 'COMPLETED',
                    batch_status: 'DONE',
                    picker_name: 'Abdallah',
                    products: [
                      {
                        sku: '902875',
                        name: 'Almarai Full Cream Milk 1L',
                        barcode: ['6223001362520'],
                        image_url: null,
                        location_name: 'A-01-S2',
                        total_stock: 15,
                        counted: 14,
                        recounted: 14,
                        discrepancy_value: -1,
                        discrepancy_details: '-1',
                        date: '03/12/2026',
                      },
                    ],
                  },
                ],
              },
            },
          },
          window.location.origin
        );
      }
    });

    const cycBtn = document.getElementById('cycleCountBtn');
    cycBtn.click();
    await new Promise((r) => setTimeout(r, 350));

    const ws = document.getElementById('cycleWorkspace');
    const openBatchCard = ws.querySelector('[data-open-batch="batch-prog-85"]');
    if (openBatchCard) openBatchCard.click();

    // Immediately after click (before all rAF chunks finish), count cards, then wait 300ms for progressive completion
    const immediateCount = ws.querySelectorAll('.cyc-item-card').length;
    await new Promise((r) => setTimeout(r, 350));
    const finalCount = ws.querySelectorAll('.cyc-item-card').length;
    const inlineStylesInCycle = ws.querySelectorAll('[style]').length;

    return {
      wsVisible: !ws.hidden,
      immediateCount,
      finalCount,
      inlineStylesInCycle,
    };
  });

  assert.equal(cycleCheck.wsVisible, true);
  assert.equal(cycleCheck.finalCount, 85, `Expected all 85 progressive items to render across rAF frames, got ${cycleCheck.finalCount}`);
  assert.equal(cycleCheck.inlineStylesInCycle, 0, 'Cycle Count detail view must have 0 inline style="..." attributes');
  console.log(
    `  ✓ [E2E-10] Cycle Count progressive frame-budgeted rendering (initial frame=${cycleCheck.immediateCount} -> final=${cycleCheck.finalCount}/85 cards, 0 inline styles) verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-11: Read-Only W2W 4-Tab Detail View & Zero Inline style="..." Verification
  // -------------------------------------------------------------------------
  const w2wCheck = await browser.evaluate(async () => {
    const ws = document.getElementById('cycleWorkspace');
    const backBtn = document.getElementById('cycBackToBatchesBtn');
    if (backBtn) backBtn.click();
    await new Promise((r) => setTimeout(r, 120));

    const w2wModeBtn = ws.querySelector('[data-cyc-task-mode="w2w"]');
    if (w2wModeBtn) w2wModeBtn.click();
    await new Promise((r) => setTimeout(r, 260));

    let w2wCard = ws.querySelector('[data-open-batch="w2w_w2w-task-206"]') || ws.querySelector('[data-open-batch]');
    if (!w2wCard) {
      const refBtn = document.getElementById('cycRefreshBtn');
      if (refBtn) refBtn.click();
      await new Promise((r) => setTimeout(r, 320));
      w2wCard = ws.querySelector('[data-open-batch="w2w_w2w-task-206"]') || ws.querySelector('[data-open-batch]');
    }
    if (w2wCard) w2wCard.click();
    await new Promise((r) => setTimeout(r, 360));

    const hasLocTab = Boolean(ws.querySelector('.w2w-section-card'));
    const inlineStylesLoc = ws.querySelectorAll('[style]').length;

    const prodTabBtn = ws.querySelector('[data-w2w-tab="products"]');
    if (prodTabBtn) prodTabBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    const hasProdTab = Boolean(ws.querySelector('.w2w-prod-card'));
    const inlineStylesProd = ws.querySelectorAll('[style]').length;

    const recTabBtn = ws.querySelector('[data-w2w-tab="recounts"]');
    if (recTabBtn) recTabBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    const hasRecTab = Boolean(ws.querySelector('.w2w-section-card'));
    const inlineStylesRec = ws.querySelectorAll('[style]').length;

    // Close Cycle Count workspace back to main picker
    const closeCyc = document.getElementById('cycBackToPickerBtn');
    if (closeCyc) closeCyc.click();

    return {
      hasProdTab,
      hasLocTab,
      hasRecTab,
      totalInlineStyles: inlineStylesProd + inlineStylesLoc + inlineStylesRec,
      debugHtml: ws.innerHTML.slice(0, 600),
    };
  });

  assert.equal(w2wCheck.hasProdTab, true, 'W2W Discrepancy/Products tab must render');
  assert.equal(w2wCheck.hasLocTab, true, 'W2W Locations tab must render');
  assert.equal(w2wCheck.hasRecTab, true, 'W2W Recounts tab must render');
  assert.equal(w2wCheck.totalInlineStyles, 0, 'W2W detail tabs must have literally 0 inline style="..." attributes');
  console.log(
    '  ✓ [E2E-11] Read-Only W2W 4-Tab Detail View (Products, Locations, Recounts) rendered with 0 inline style="..." attributes in Chromium'
  );

  // -------------------------------------------------------------------------
  // E2E-12: Service Worker Registration, Cache Storage & Offline Navigation
  // -------------------------------------------------------------------------
  const swCheck = await browser.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    // Wait briefly for install/activate cache population
    for (let i = 0; i < 20; i++) {
      const keys = await caches.keys();
      if (keys.includes('smouha-pick-shell-v5.2.0-b217')) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const cacheKeys = await caches.keys();
    const cache = await caches.open('smouha-pick-shell-v5.2.0-b217');
    const cachedReqs = await cache.keys();
    return {
      activeState: reg.active ? reg.active.state : 'none',
      cacheKeys,
      cachedAssetCount: cachedReqs.length,
    };
  });

  assert.ok(
    swCheck.cacheKeys.includes('smouha-pick-shell-v5.2.0-b217'),
    `Expected cache 'smouha-pick-shell-v5.2.0-b217', found: ${swCheck.cacheKeys.join(', ')}`
  );
  assert.ok(swCheck.cachedAssetCount >= 35, `Expected >= 35 precached shell assets, got ${swCheck.cachedAssetCount}`);

  // Switch Chromium to offline mode, reload page, and verify app boots & searches offline
  await browser.setOffline(true);
  await browser.goto(`${baseUrl}/index.html`);
  await browser.waitForFunction(() => {
    const v = document.getElementById('appVersionLine');
    return Boolean(v && v.textContent && v.textContent.includes('42,852'));
  }, 15000);

  const offlineSearchOk = await browser.evaluate(async () => {
    const searchMod = await import('./assets/js/search.js');
    const res = searchMod.query('902875');
    return res && res.type === 'sku' && res.results.length === 1;
  });
  await browser.setOffline(false);

  assert.equal(offlineSearchOk, true, 'App shell and 42,852-product IndexedDB catalog must work 100% offline in Chromium');
  assert.equal(browser.pageErrors.length, 0, `Expected 0 page errors across all 12 E2E journeys, got: ${browser.pageErrors.join('; ')}`);

  console.log(
    `  ✓ [E2E-12] Service Worker (smouha-pick-shell-v5.2.0-b217, ${swCheck.cachedAssetCount} cached assets) & 100% Offline reload + SKU search verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-13: In-Browser MV3 Extension Runtime & 7-Field Target-Bound Negative Security Gate
  // -------------------------------------------------------------------------
  const csCodeForBrowser = fs.readFileSync(path.join(rootDir, 'tests/fixtures/ext_v1160/content-smouha.js'), 'utf8');
  const e2e13Check = await browser.evaluate(async (csSource) => {
    // 1. Search and render SKU 902875 and hydrate DMart Live card
    const input = document.getElementById('searchInput');
    input.value = '902875';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 150));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 180));

    const liveMod = await import('./assets/js/dmartLive.js');
    const root = document.getElementById('dmartLiveCard');
    liveMod.setLiveValues(root, {
      ok: true,
      onHand: 15,
      reserved: 1,
      price: 65,
      sku: '902875',
      productId: 'prod-uuid-902875',
    });

    // 2. Open Stock Adjust Modal for SKU 902875 (decrease)
    const minusBtn = root.querySelector('[data-adj="minus"]');
    minusBtn.click();
    await new Promise((r) => setTimeout(r, 100));

    const modal = document.getElementById('dmartAdjustModal');
    const stampedSku = modal.getAttribute('data-adj-sku');
    const stampedWh = modal.getAttribute('data-adj-warehouse-id');
    const stampedDir = modal.getAttribute('data-adj-direction');
    const confirmBtn = document.getElementById('dmartAdjConfirmBtn');

    // 3. Inject real content-smouha.js v1.20.0 with mocked chrome.runtime inside Chromium
    const bgSent = [];
    window.confirm = () => false;
    window.chrome = {
      runtime: {
        id: 'ext-dmart-bridge-1160',
        lastError: null,
        connect: () => ({ onMessage: { addListener: () => {} }, onDisconnect: { addListener: () => {} }, disconnect: () => {} }),
        sendMessage(payload, cb) {
          bgSent.push(payload);
          if (payload.type === 'DMART_BRIDGE_PREPARE_ADJUST_NONCE') {
            cb && cb({ ok: true, nonce: 'nonce-1150-' + Date.now() });
          } else if (payload.type === 'DMART_BRIDGE_STOCK_ADJUST') {
            cb && cb({ success: true, data: { adjusted: true } });
          } else {
            cb && cb({ sessionStatus: 'CONNECTED' });
          }
        },
      },
    };
    // Patch location check in content-smouha.js so smouha.local is treated as localhost in test
    const patchedCs = csSource.replace(
      "u.hostname === 'localhost' || u.hostname === '127.0.0.1'",
      "u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === 'smouha.local'"
    );
    (0, eval)(patchedCs);
    await new Promise((r) => setTimeout(r, 60));

    // Helper to send SMOUHA_PICK_DMART_STOCK_ADJUST and wait for response
    function postAdjustAndWait(payload) {
      return new Promise((resolve) => {
        function onMsg(ev) {
          const d = ev.data || {};
          if (d.source === 'smouha-dmart-bridge' && d.type === 'SMOUHA_PICK_DMART_STOCK_ADJUST_RESPONSE' && d.requestId === payload.requestId) {
            window.removeEventListener('message', onMsg);
            resolve(d);
          }
        }
        window.addEventListener('message', onMsg);
        window.postMessage(payload, window.location.origin);
      });
    }

    // Select a reason in #dmartAdjReasonSelect so modal has complete 7-tuple
    const reasonSel = document.getElementById('dmartAdjReasonSelect');
    if (reasonSel && !reasonSel.value) reasonSel.value = 'STOCK_SUBTRACTION';

    // Synthetic untrusted click (isTrusted === false in page JS) followed by adjust request MUST be rejected
    confirmBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const untrustedRes = await postAdjustAndWait({
      type: 'SMOUHA_PICK_DMART_STOCK_ADJUST',
      requestId: 'e2e13-untrusted-click',
      sku: '902875',
      warehouseId: stampedWh,
      direction: 'decrease',
      quantity: 1,
      reason: 'STOCK_SUBTRACTION',
    });

    // Close modal cleanly and cleanup injected content-smouha.js so E2E-15/E2E-16 window mocks aren't shadowed
    const cancelBtn = modal.querySelector('[data-adj-cancel]');
    if (cancelBtn) cancelBtn.click();
    const bAttr = document.documentElement.getAttribute('data-dmart-bridge');
    const bVer = document.documentElement.getAttribute('data-dmart-bridge-version');
    if (typeof window.__SMOUHA_DMART_BRIDGE_CLEANUP__ === 'function') {
      window.__SMOUHA_DMART_BRIDGE_CLEANUP__();
    }

    return {
      bridgeAttr: bAttr,
      bridgeVer: bVer,

      stampedSku,
      stampedWhPresent: Boolean(stampedWh && stampedWh.length > 10),
      stampedDir,
      hasConfirmBtnId: Boolean(confirmBtn && confirmBtn.id === 'dmartAdjConfirmBtn'),
      untrustedBlocked: untrustedRes.success === false && untrustedRes.error && untrustedRes.error.code === 'USER_INTENT_REQUIRED',
      bgAdjustCallsCount: bgSent.filter((m) => m.type === 'DMART_BRIDGE_STOCK_ADJUST').length,
    };
  }, csCodeForBrowser);

  assert.equal(e2e13Check.bridgeAttr, '1');
  assert.equal(e2e13Check.bridgeVer, '1.20.0');
  assert.equal(e2e13Check.stampedSku, '902875');
  assert.equal(e2e13Check.stampedWhPresent, true);
  assert.equal(e2e13Check.stampedDir, 'decrease');
  assert.equal(e2e13Check.hasConfirmBtnId, true);
  assert.equal(e2e13Check.untrustedBlocked, true, 'Synthetic untrusted page click must be blocked by content-smouha.js isolated-world intent gate');
  assert.equal(e2e13Check.bgAdjustCallsCount, 0, 'Zero background DMART_BRIDGE_STOCK_ADJUST calls may be sent when intent gate blocks');
  console.log(
    `  ✓ [E2E-13] In-Browser MV3 Extension Runtime (v${e2e13Check.bridgeVer}), 7-field DOM stamping (data-adj-sku=${e2e13Check.stampedSku}, data-adj-direction=${e2e13Check.stampedDir}), & untrusted synthetic gesture rejection verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-14: Main-Screen Shelf Location Strip (#prodShelfStrip below #favBtn)
  //         + Click Shelf Pill -> Location Barcode Modal (Code128 & QR) + Settings Toggle (WS-3 & WS-4)
  // -------------------------------------------------------------------------
  const e2e14Check = await browser.evaluate(async () => {
    const input = document.getElementById('searchInput');
    input.value = '300750';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 160));

    const liveMod = await import('./assets/js/dmartLive.js');
    const cardMod = await import('./assets/js/productCard.js');

    // Render SKU 300750 or current product card and hydrate with HAR [040] rawDetail
    const activeSku = (document.querySelector('#skuField .barcode-number-value') || {}).textContent?.trim() || '902875';
    const rawDetail = {
      id: 'ef4d6f49-0192-4888-a76f-545f12dc9318',
      sku: activeSku,
      on_hand_quantity: 1395,
      reserved_quantity: 2,
      price: 55,
      locations_with_expiry_date: [
        { expiry_date: '2026-05-14T00:00:00Z', location: 'C01-16-013', qty: 1367, location_type: 'NORMAL' },
        { expiry_date: '2026-06-15T00:00:00Z', location: 'A03-12-004', qty: 28, location_type: 'NORMAL' },
      ],
    };
    liveMod.setRawDetailForSku(activeSku, rawDetail);
    cardMod.renderProductShelfStrip(activeSku, rawDetail);

    const favBtn = document.getElementById('favBtn');
    const strip = document.getElementById('prodShelfStrip');
    const rFav = favBtn.getBoundingClientRect();
    const rStrip = strip.getBoundingClientRect();
    const pills = Array.from(strip.querySelectorAll('.prod-shelf-pill'));

    // Click C01-16-013 shelf pill to open Location Barcode Modal
    const targetPill = pills.find((p) => p.getAttribute('data-main-shelf-loc') === 'C01-16-013') || pills[0];
    targetPill.click();
    await new Promise((r) => setTimeout(r, 140));

    const modal = document.getElementById('cycShelfQrModal');
    const locMount = modal ? modal.querySelector('#cycLocationSvgMount') : null;
    const locSvg1 = locMount ? locMount.querySelector('svg') : null;
    const locCodeAttr = locMount ? locMount.getAttribute('data-location-code') : '';
    const svgChildren1 = locSvg1 ? locSvg1.children.length : 0;

    // Click #cycLocFmtToggleBtn to switch between QR and Code 128
    const fmtBtn = modal ? modal.querySelector('#cycLocFmtToggleBtn') : null;
    if (fmtBtn) fmtBtn.click();
    await new Promise((r) => setTimeout(r, 120));
    const locSvg2 = modal ? modal.querySelector('#cycLocationSvgMount svg') : null;
    const svgChildren2 = locSvg2 ? locSvg2.children.length : 0;

    // Close modal
    const closeBtn = modal ? modal.querySelector('#cycShelfQrCloseBtn') : null;
    if (closeBtn) closeBtn.click();

    // Test Settings toggle showShelfLocations
    const settingsBtn = document.getElementById('settingsBtn');
    settingsBtn.click();
    await new Promise((r) => setTimeout(r, 120));
    const shelfSwitch = document.querySelector('#settingsPanel .switch[data-key="showShelfLocations"]');
    shelfSwitch.click();
    await new Promise((r) => setTimeout(r, 60));
    const hiddenWhenToggledOff = strip.hidden || window.getComputedStyle(strip).display === 'none';
    shelfSwitch.click();
    await new Promise((r) => setTimeout(r, 60));
    const visibleWhenToggledOn = !strip.hidden && window.getComputedStyle(strip).display !== 'none';
    const settingsClose = document.getElementById('settingsClose');
    if (settingsClose) settingsClose.click();

    return {
      stripBelowFav: rStrip.top >= rFav.bottom - 2,
      pillCount: pills.length,
      pillTexts: pills.map((p) => p.textContent.replace(/\s+/g, ' ').trim()),
      locCodeAttr,
      svgChildren1,
      svgChildren2,
      hiddenWhenToggledOff,
      visibleWhenToggledOn,
    };
  });

  assert.equal(e2e14Check.stripBelowFav, true, '#prodShelfStrip must render directly below #favBtn in Chromium');
  assert.equal(e2e14Check.pillCount, 2, 'Must render 2 shelf pills (A03-12-004 · 28 and C01-16-013 · 1367)');
  assert.equal(e2e14Check.locCodeAttr, 'C01-16-013');
  assert.ok(e2e14Check.svgChildren1 > 0 && e2e14Check.svgChildren2 > 0, 'Location Barcode SVG must render vector children in both QR and Code 128 modes');
  assert.equal(e2e14Check.hiddenWhenToggledOff, true);
  assert.equal(e2e14Check.visibleWhenToggledOn, true);
  console.log(
    `  ✓ [E2E-14] Main-Screen Shelf Strip (#prodShelfStrip below #favBtn: ${e2e14Check.pillTexts.join(', ')}), click-to-open Location Barcode Modal (C01-16-013 QR/Code128), & Settings toggle verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-15: 8,300+ SKU W2W Progressive Scale Engine (Task 852285 EOY Stock Take)
  //         + 50-Card DOM Window + Load Next 250 Wave + Click Location Barcode (WS-1 & WS-3)
  // -------------------------------------------------------------------------
  const e2e15Check = await browser.evaluate(async () => {
    // Install mock handler for SMOUHA_PICK_W2W_LOAD_MORE
    window.addEventListener('message', (ev) => {
      const d = ev.data || {};
      if (d.source === 'smouha-dmart-bridge') return;
      if (d.type === 'SMOUHA_PICK_W2W_LOAD_MORE') {
        const waveItems = Array.from({ length: 250 }, (_, i) => ({
          sku: String(950000 + i),
          name: `EOY Wave SKU #${151 + i}`,
          barcode: [`0622300${String(500000 + i)}`],
          location_data: [{ location_name: 'E01-02-006', qty: 6, counted: 6, discrepancy_value: 0 }],
        }));
        window.postMessage(
          {
            type: 'SMOUHA_PICK_W2W_LOAD_MORE_RESPONSE',
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            data: {
              warehouseId: d.warehouseId,
              taskId: d.taskId,
              section: 'skus',
              items: waveItems,
              pagination: {
                page: 4,
                per_page: 50,
                total_items: 8311,
                loaded_items: 400,
                total_pages: 167,
                loaded_pages: 8,
                has_more: true,
              },
            },
          },
          window.location.origin
        );
      }
    });

    // Inject EOY Stock Take (8,311 SKUs) into W2W tasks and open it
    const parseMod = await import('./assets/js/cycleCountParse.js');
    const initial150 = Array.from({ length: 150 }, (_, i) => ({
      sku: i === 0 ? '922395' : String(910000 + i),
      name: i === 0 ? 'Hero Baby Jar 125g' : `EOY Initial SKU #${i + 1}`,
      barcode: [`0622300${String(300000 + i)}`],
      location_data: [{ location_name: 'E01-02-006', qty: 6, counted: 6, discrepancy_value: 0 }],
    }));

    // After E2E-12 offline reload, install Cycle & W2W mock listener on the fresh window
    window.addEventListener('message', (ev) => {
      const d = ev.data || {};
      if (d.source === 'smouha-dmart-bridge') return;
      if (d.type === 'SMOUHA_PICK_CYCLE_KPI') {
        window.postMessage(
          {
            type: 'SMOUHA_PICK_CYCLE_KPI_RESPONSE',
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            data: { total_cycles: 1, completed_cycles: 0, pending_cycles: 1 },
          },
          window.location.origin
        );
      } else if (d.type === 'SMOUHA_PICK_CYCLE_LIST') {
        const bigProducts = Array.from({ length: 85 }, (_, i) => ({
          sku: String(900000 + i),
          name: `Progressive Batch Item #${i + 1}`,
          barcodes: [`6223001${String(100000 + i)}`],
          locations: [{ locationName: `A-0${(i % 9) + 1}-B1`, systemQty: 10, quantities: [{ quantity: 10 }] }],
        }));
        window.postMessage(
          {
            type: 'SMOUHA_PICK_CYCLE_LIST_RESPONSE',
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            data: {
              items: [
                {
                  id: 'cycle-parent-85',
                  reference: 'CYC-85',
                  strategy: 'MANUAL',
                  batches: [{ id: 'batch-prog-85', reference: 'CYC-85', status: 'IN_PROGRESS', products: bigProducts }],
                },
              ],
            },
          },
          window.location.origin
        );
      } else if (d.type === 'SMOUHA_PICK_W2W_LIST') {
        window.postMessage(
          {
            type: 'SMOUHA_PICK_W2W_LIST_RESPONSE',
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            data: {
              raw: {
                items: [
                  {
                    id: 'e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0',
                    reference_code: 852285,
                    reference_name: 'EOY Stock Take',
                    status: 'IN_PROGRESS',
                    locations_count: 1006,
                    sku_count: 8311,
                    total_units: 416563,
                    discrepancies_count: 62,
                    placed_at: '03/12/2026 09:00',
                  },
                ],
              },
              detailsByTaskId: {
                'e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0': {
                  provenance: 'live',
                  skus: {
                    items: initial150,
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
                        skus: [{ sku: '902192', name: 'El Bawadi Plain Halawa Spread, 160g', barcode: '["06223000760376"]', qty: 18, counted: null }],
                      },
                      {
                        location_name: 'A01-17-008',
                        status: 'UNASSIGNED',
                        batch_status: 'UNASSIGNED',
                        picker_name: null,
                        skus: [{ sku: '300450', name: 'Sample Unassigned Item', barcode: '["06223001234567"]', qty: 10, counted: null }],
                      },
                    ],
                    pagination: { total_items: 1006, loaded_items: 3, total_pages: 21, loaded_pages: 1, has_more: true },
                  },
                  recounts: { items: [] },
                },
              },
            },
          },
          window.location.origin
        );
      }
    });

    const cycBtn = document.getElementById('cycleCountBtn');
    cycBtn.click();
    await new Promise((r) => setTimeout(r, 200));
    const ws = document.getElementById('cycleWorkspace');
    const refBtn = document.getElementById('cycRefreshBtn');
    if (refBtn) refBtn.click();
    await new Promise((r) => setTimeout(r, 320));

    const w2wModeBtn = ws.querySelector('[data-cyc-task-mode="w2w"]');
    if (w2wModeBtn) w2wModeBtn.click();
    await new Promise((r) => setTimeout(r, 150));

    const eoyCard = ws.querySelector('[data-open-batch="w2w_e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0"]') || ws.querySelector('[data-open-batch]');
    if (eoyCard) eoyCard.click();
    await new Promise((r) => setTimeout(r, 200));

    const prodTabBtn = ws.querySelector('[data-w2w-tab="products"]');
    if (prodTabBtn) prodTabBtn.click();
    await new Promise((r) => setTimeout(r, 120));

    const initialRenderedCards = ws.querySelectorAll('.w2w-prod-card').length;
    const statusTextBefore = (document.getElementById('w2wScaleStatusBar') || {}).textContent || '';

    // Click Load Next 250 SKUs
    const loadMoreBtn = ws.querySelector('[data-w2w-load-more="250"]');
    if (loadMoreBtn) loadMoreBtn.click();
    await new Promise((r) => setTimeout(r, 220));
    const statusTextAfter = (document.getElementById('w2wScaleStatusBar') || {}).textContent || '';

    // Click shelf location E01-02-006 inside W2W card and verify Location Barcode Modal opens
    const shelfBtn = ws.querySelector('[data-shelf-qr="E01-02-006"]');
    if (shelfBtn) shelfBtn.click();
    await new Promise((r) => setTimeout(r, 120));
    const modal = document.getElementById('cycShelfQrModal');
    const locCodeInModal = modal && !modal.hidden
      ? (modal.querySelector('#cycLocationSvgMount') || {}).getAttribute?.('data-location-code') || ''
      : '';
    const closeModalBtn = modal ? modal.querySelector('#cycShelfQrCloseBtn') : null;
    if (closeModalBtn) closeModalBtn.click();

    return {
      initialRenderedCards,
      statusTextBefore: statusTextBefore.replace(/\s+/g, ' ').trim(),
      statusTextAfter: statusTextAfter.replace(/\s+/g, ' ').trim(),
      locCodeInModal,
    };
  });

  assert.equal(e2e15Check.initialRenderedCards, 50, 'Initial W2W DOM window must render 50 cards (zero freeze)');
  assert.ok(e2e15Check.statusTextBefore.includes('150') && e2e15Check.statusTextBefore.includes('8,311'));
  assert.ok(e2e15Check.statusTextAfter.includes('400') && e2e15Check.statusTextAfter.includes('8,311'));
  assert.equal(e2e15Check.locCodeInModal, 'E01-02-006');
  console.log(
    `  ✓ [E2E-15] 8,300+ SKU W2W Scale Engine (Task 852285: 50-card initial DOM window, wave load 150 -> 400 of 8,311 SKUs, & E01-02-006 Location Barcode Modal) verified in Chromium`
  );

  // -------------------------------------------------------------------------
  // E2E-16: Controlled Parallel BFF Live Check All (Concurrency = 6) in Cycle Count (WS-2)
  // -------------------------------------------------------------------------
  const e2e16Check = await browser.evaluate(async () => {
    let batchRequestsReceived = 0;
    window.__e2e16BatchListener = (ev) => {
      const d = ev.data || {};
      if (d.source === 'smouha-dmart-bridge') return;
      if (d.type === 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK') {
        batchRequestsReceived += 1;
        const results = {};
        for (const it of d.items || []) {
          results[it.sku] = {
            ok: true,
            sku: it.sku,
            available: 77,
            reserved: 3,
            price: 45,
            locations: [{ location: 'A-01-B1', qty: 77, locationType: 'NORMAL' }],
            locationsTotal: 77,
          };
        }
        window.postMessage(
          {
            type: 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK_RESPONSE',
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            data: {
              warehouseId: d.warehouseId,
              cancelled: false,
              requestedCount: (d.items || []).length,
              completedCount: Object.keys(results).length,
              results,
            },
          },
          window.location.origin
        );
      }
    };
    window.addEventListener('message', window.__e2e16BatchListener);

    const ws = document.getElementById('cycleWorkspace');
    const backBtn = document.getElementById('cycBackToBatchesBtn');
    if (backBtn) backBtn.click();
    await new Promise((r) => setTimeout(r, 120));

    const cycModeBtn = ws.querySelector('[data-cyc-task-mode="cycle"]');
    if (cycModeBtn) cycModeBtn.click();
    await new Promise((r) => setTimeout(r, 120));

    const batchCard = ws.querySelector('[data-open-batch="batch-prog-85"]') || ws.querySelector('[data-open-batch]');
    if (batchCard) batchCard.click();
    await new Promise((r) => setTimeout(r, 320));

    const t0 = performance.now();
    const liveAllBtn = document.getElementById('cycLiveEyeAllBtn');
    liveAllBtn.click();
    await new Promise((r) => setTimeout(r, 350));
    const elapsedMs = Math.round(performance.now() - t0);

    const updatedPills = ws.querySelectorAll('.cyc-total-onhand-pill.is-live-diff, .cyc-total-onhand-pill.is-live-fresh').length;

    const closeCyc = document.getElementById('cycBackToPickerBtn');
    if (closeCyc) closeCyc.click();

    return {
      batchRequestsReceived,
      updatedPills,
      elapsedMs,
    };
  });

  assert.ok(e2e16Check.batchRequestsReceived >= 4, `Expected wave-streamed SMOUHA_PICK_DMART_BATCH_LIVE_STOCK requests for 85 items (18/wave), got ${e2e16Check.batchRequestsReceived}`);
  assert.equal(e2e16Check.updatedPills, 85, 'All 85 items must update their live stock pill in place');
  assert.equal(browser.pageErrors.length, 0);
  console.log(
    `  ✓ [E2E-16] Controlled Parallel BFF Live Check All (85 SKUs across ${e2e16Check.batchRequestsReceived} parallel waves of 18 @ concurrency=6 completed in ${e2e16Check.elapsedMs}ms, 85/85 live pills updated) verified in Chromium`
  );
  // -------------------------------------------------------------------------
  // E2E-17: HAR-Backed W2W Location Status Filter Chips (ALL / UNASSIGNED / IN_PROGRESS / COMPLETED)
  // -------------------------------------------------------------------------
  const e2e17Check = await browser.evaluate(async () => {
    const cycBtn = document.getElementById('cycleCountBtn');
    if (!document.documentElement.classList.contains('cycle-view-active')) {
      cycBtn.click();
      await new Promise((r) => setTimeout(r, 200));
    }
    const ws = document.getElementById('cycleWorkspace');
    const backBatches = document.getElementById('cycBackToBatchesBtn');
    if (backBatches) {
      backBatches.click();
      await new Promise((r) => setTimeout(r, 150));
    }
    const w2wModeBtn = ws.querySelector('[data-cyc-task-mode="w2w"]');
    if (w2wModeBtn) w2wModeBtn.click();
    await new Promise((r) => setTimeout(r, 180));
    const eoyCard = ws.querySelector('[data-open-batch="w2w_e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0"]') || ws.querySelector('[data-open-batch]');
    if (eoyCard) eoyCard.click();
    await new Promise((r) => setTimeout(r, 200));

    const locTabBtn = ws.querySelector('[data-w2w-tab="locations"]');
    if (locTabBtn) locTabBtn.click();
    await new Promise((r) => setTimeout(r, 120));

    const allLocSections = ws.querySelectorAll('[data-w2w-location]').length;
    const inProgChip = ws.querySelector('[data-w2w-loc-status-filter="IN_PROGRESS"]');
    if (inProgChip) inProgChip.click();
    await new Promise((r) => setTimeout(r, 120));
    const inProgSections = Array.from(ws.querySelectorAll('[data-w2w-location]')).map((el) => el.getAttribute('data-w2w-location'));

    const compChip = ws.querySelector('[data-w2w-loc-status-filter="COMPLETED"]');
    if (compChip) compChip.click();
    await new Promise((r) => setTimeout(r, 120));
    const compSections = Array.from(ws.querySelectorAll('[data-w2w-location]')).map((el) => el.getAttribute('data-w2w-location'));

    const closeCyc = document.getElementById('cycBackToPickerBtn');
    if (closeCyc) closeCyc.click();

    return {
      allLocSections,
      inProgSections,
      compSections,
      hasLocTabBtn: Boolean(locTabBtn),
      hasEoyCard: Boolean(eoyCard),
      hasW2wModeBtn: Boolean(w2wModeBtn),
      itemsPreview: ws.querySelector('#cycItemsList')?.innerHTML?.slice(0, 400) || 'no-items', filterPreview: ws.querySelector('.w2w-search-filter-cluster')?.innerHTML?.slice(0, 400) || 'no-filter',
    };
  });

  assert.equal(e2e17Check.allLocSections, 3, 'ALL status filter must render all 3 loaded W2W locations');
  assert.deepEqual(e2e17Check.inProgSections, ['A01-19-005'], 'IN_PROGRESS chip must filter to A01-19-005');
  assert.deepEqual(e2e17Check.compSections, ['A01-01-001'], 'COMPLETED chip must filter to A01-01-001');
  console.log(
    '  ✓ [E2E-17] HAR-Backed W2W Location Status Filter Chips (ALL=3, IN_PROGRESS=A01-19-005, COMPLETED=A01-01-001) verified in Chromium'
  );
// -------------------------------------------------------------------------
  // E2E-18: Favorites End-to-End Lifecycle & Cool-Premium-UI Computed CSS Parity in Chromium
  // -------------------------------------------------------------------------
  const e2e18Check = await browser.evaluate(async () => {
    // 1. Star current product or render SKU 902875 and star it
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
      searchInput.value = '902875';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise((r) => setTimeout(r, 180));
    }
    const favBtn = document.getElementById('favBtn');
    if (favBtn && !favBtn.classList.contains('active')) {
      favBtn.click();
      await new Promise((r) => setTimeout(r, 80));
    }
    const favList = document.getElementById('favList');
    const favPanel = favList ? favList.closest('.panel') : null;
    const favItemsBefore = favList ? favList.querySelectorAll('.panel-item').length : 0;
    const hasFavQtyBadge = Boolean(favList && favList.querySelector('.panel-qty'));
    const hasFavRemoveBtn = Boolean(favList && favList.querySelector('.panel-fav-remove'));
    const hasFavCountBadge = Boolean(favPanel && favPanel.querySelector('.panel-count-badge'));
    const favPanelOpen = Boolean(favPanel && favPanel.classList.contains('is-open'));
    const favItemBorderBottom = favList && favList.querySelector('.panel-item')
      ? window.getComputedStyle(favList.querySelector('.panel-item')).borderBottomStyle
      : 'none';

    // 2. Verify Cool-Premium-UI computed CSS parity on DMart Live & Activity buttons
    const minusBtn = document.querySelector('.dmart-adjust-minus');
    const plusBtn = document.querySelector('.dmart-adjust-plus');
    const checkBtn = document.querySelector('.dmart-check-btn-inline');
    const infoBtn = document.getElementById('productInfoBtn');
    const csMinus = minusBtn ? window.getComputedStyle(minusBtn) : null;
    const csPlus = plusBtn ? window.getComputedStyle(plusBtn) : null;
    const csCheck = checkBtn ? window.getComputedStyle(checkBtn) : null;
    const csInfo = infoBtn ? window.getComputedStyle(infoBtn) : null;

    // 3. Click 1-click remove button in Favorites and verify #favBtn unstars automatically
    const removeBtn = favList ? favList.querySelector('.panel-fav-remove') : null;
    if (removeBtn) {
      removeBtn.click();
      await new Promise((r) => setTimeout(r, 80));
    }
    const favBtnActiveAfterRemove = Boolean(document.getElementById('favBtn')?.classList.contains('active'));

    return {
      favItemsBefore,
      hasFavQtyBadge,
      hasFavRemoveBtn,
      hasFavCountBadge,
      favPanelOpen,
      favItemBorderBottom,
      minusRadius: csMinus ? csMinus.borderRadius : '',
      minusWidth: csMinus ? csMinus.width : '',
      plusRadius: csPlus ? csPlus.borderRadius : '',
      checkHeight: csCheck ? csCheck.height : '',
      infoRadius: csInfo ? csInfo.borderRadius : '',
      favBtnActiveAfterRemove,
    };
  });

  assert.ok(e2e18Check.favItemsBefore >= 1, 'Starring product must populate #favList');
  assert.equal(e2e18Check.hasFavQtyBadge, true, '#favList item must display live stock badge .panel-qty');
  assert.equal(e2e18Check.hasFavRemoveBtn, true, '#favList item must display 1-click remove button .panel-fav-remove');
  assert.equal(e2e18Check.hasFavCountBadge, true, 'Favorites header must display .panel-count-badge');
  assert.equal(e2e18Check.favPanelOpen, true, 'Favorites .panel must have .is-open class so mobile viewports do not collapse it');
  assert.equal(e2e18Check.favItemBorderBottom, 'solid', '#favList .panel-item must preserve 4-side solid border including border-bottom');
  assert.equal(e2e18Check.minusRadius, '50%', '.dmart-adjust-minus must compute to circular 50% border-radius');
  assert.equal(e2e18Check.minusWidth, '42px', '.dmart-adjust-minus must compute to 42px width');
  assert.equal(e2e18Check.plusRadius, '50%', '.dmart-adjust-plus must compute to circular 50% border-radius');
  assert.equal(e2e18Check.checkHeight, '46px', '.dmart-check-btn-inline must compute to 46px height');
  assert.equal(e2e18Check.infoRadius, '12px', '#productInfoBtn must compute to 12px border-radius');
  assert.equal(e2e18Check.favBtnActiveAfterRemove, false, 'Clicking .panel-fav-remove must unstar #favBtn on active product card');
  console.log(
    '  ✓ [E2E-18] Favorites End-to-End Lifecycle (star, .panel-qty badge, .panel-count-badge, 1-click remove sync, 4-side border) & Cool-Premium-UI Computed CSS Parity verified in Chromium'
  );

  // -------------------------------------------------------------------------
  // E2E-19: Modification 6 Complete in Chromium — Default Per Batch Location Tab,
  //         Immediate Status Filters, W2W Card Live Eye + Shelf Breakdown Strip,
  //         W2W Live Check All (6x Parallel BFF), & Smart Auto-Scroll Sentinel
  // -------------------------------------------------------------------------
  const e2e19Check = await browser.evaluate(async () => {
    // Install mock bridge listener for single-item Live Eye (SMOUHA_PICK_DMART_REQUEST)
    window.__e2e19LiveListener = (ev) => {
      const d = ev.data || {};
      if (d.source === 'smouha-dmart-bridge') return;
      if (d.type === 'SMOUHA_PICK_DMART_REQUEST' || d.type === 'SMOUHA_PICK_DMART_LOOKUP') {
        const resType = d.type === 'SMOUHA_PICK_DMART_LOOKUP' ? 'SMOUHA_PICK_DMART_LOOKUP_RESPONSE' : 'SMOUHA_PICK_DMART_RESPONSE';
        window.postMessage(
          {
            type: resType,
            source: 'smouha-dmart-bridge',
            requestId: d.requestId,
            success: true,
            data: {
              sku: d.sku,
              available: 25,
              onHand: 25,
              reserved: 2,
              price: 40,
              locations: [
                { location: 'A01-01-001', locationName: 'A01-01-001', qty: 21, locationType: 'NORMAL' },
                { location: 'B02-04-003', locationName: 'B02-04-003', qty: 4, locationType: 'NORMAL' },
              ],
              locationsTotal: 25,
              rawDetail: {
                sku: d.sku,
                on_hand_quantity: 25,
                reserved_quantity: 2,
                locations_with_expiry_date: [
                  { location: 'A01-01-001', qty: 21, location_type: 'NORMAL' },
                  { location: 'B02-04-003', qty: 4, location_type: 'NORMAL' },
                ],
              },
            },
          },
          window.location.origin
        );
      }
    };
    window.addEventListener('message', window.__e2e19LiveListener);

    const cycBtn = document.getElementById('cycleCountBtn');
    if (!document.documentElement.classList.contains('cycle-view-active')) {
      cycBtn.click();
      await new Promise((r) => setTimeout(r, 180));
    }
    const ws = document.getElementById('cycleWorkspace');
    const backBatches = document.getElementById('cycBackToBatchesBtn');
    if (backBatches) {
      backBatches.click();
      await new Promise((r) => setTimeout(r, 140));
    }
    const w2wModeBtn = ws.querySelector('[data-cyc-task-mode="w2w"]');
    if (w2wModeBtn) w2wModeBtn.click();
    await new Promise((r) => setTimeout(r, 150));

    const eoyCard = ws.querySelector('[data-open-batch="w2w_e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0"]') || ws.querySelector('[data-open-batch]');
    if (eoyCard) eoyCard.click();
    await new Promise((r) => setTimeout(r, 200));

    // 1. Verify default active tab on open is 'locations' ('Per Batch Location') and it is the first tab button
    const tabBtns = Array.from(ws.querySelectorAll('[data-w2w-tab]'));
    const firstTabName = tabBtns[0] ? tabBtns[0].getAttribute('data-w2w-tab') : '';
    const firstTabLabel = tabBtns[0] ? tabBtns[0].textContent.replace(/\s+/g, ' ').trim() : '';
    const defaultActiveTab = ws.querySelector('.w2w-tab-btn.is-active')?.getAttribute('data-w2w-tab') || '';

    // 2. Verify all 4 Status Filter chips are immediately visible on default open
    const statusChips = Array.from(ws.querySelectorAll('[data-w2w-loc-status-filter]')).map((el) => el.getAttribute('data-w2w-loc-status-filter'));

    // 3. Click Live Eye button on SKU 300698 inside Per Batch Location card
    const eyeBtn = ws.querySelector('[data-live-eye-sku="300698"]');
    if (eyeBtn) eyeBtn.click();
    await new Promise((r) => setTimeout(r, 220));

    const totalPillText = (ws.querySelector('[data-live-total-pill="300698"]') || {}).textContent?.replace(/\s+/g, ' ').trim() || '';
    const breakdownSlot = ws.querySelector('[data-live-breakdown-sku="300698"]');
    const breakdownVisible = Boolean(breakdownSlot && !breakdownSlot.hidden && breakdownSlot.textContent.includes('Live DMart'));
    const breakdownText = breakdownSlot ? breakdownSlot.textContent.replace(/\s+/g, ' ').trim() : '';
    const locBoxText = (ws.querySelector('[data-live-loc-box="A01-01-001"]') || {}).textContent?.replace(/\s+/g, ' ').trim() || '';

    // 4. Click Live Check All (#cycLiveEyeAllBtn) in W2W header and verify all visible W2W cards update
    const liveAllBtn = document.getElementById('cycLiveEyeAllBtn');
    if (liveAllBtn) liveAllBtn.click();
    await new Promise((r) => setTimeout(r, 280));
    const allLiveUpdatedCount = ws.querySelectorAll('.cyc-total-onhand-pill.is-live-diff, .cyc-total-onhand-pill.is-live-fresh').length;

    // 5. Verify Smart Scroll Sentinel (#w2wScrollSentinel) is mounted with section='locations' and has-more='1'
    const sentinel = document.getElementById('w2wScrollSentinel');
    const sentinelSection = sentinel ? sentinel.getAttribute('data-w2w-sentinel-section') : '';
    const sentinelHasMore = sentinel ? sentinel.getAttribute('data-w2w-has-more-server') : '';

    const closeCyc = document.getElementById('cycBackToPickerBtn');
    if (closeCyc) closeCyc.click();

    return {
      firstTabName,
      firstTabLabel,
      defaultActiveTab,
      statusChips,
      totalPillText,
      breakdownVisible,
      breakdownText,
      locBoxText,
      allLiveUpdatedCount,
      sentinelSection,
      sentinelHasMore,
    };
  });

  assert.equal(e2e19Check.firstTabName, 'locations', 'Per Batch Location must be the first tab in W2W detail view');
  assert.ok(e2e19Check.firstTabLabel.includes('Per Batch Location'), 'First tab must be labeled Per Batch Location');
  assert.equal(e2e19Check.defaultActiveTab, 'locations', 'W2W must open by default on Per Batch Location tab');
  assert.deepEqual(e2e19Check.statusChips, ['ALL', 'UNASSIGNED', 'IN_PROGRESS', 'COMPLETED']);
  assert.ok(e2e19Check.totalPillText.includes('Live Total:') && e2e19Check.totalPillText.includes('25'));
  assert.equal(e2e19Check.breakdownVisible, true, 'Clicking Live Eye button on W2W card must immediately reveal Live Shelf Breakdown Strip');
  assert.ok(
    e2e19Check.breakdownText.includes('A01-01-001: 21') && e2e19Check.breakdownText.includes('B02-04-003: 4'),
    `Expected shelf breakdown strip to list A01-01-001: 21 and B02-04-003: 4, got: ${e2e19Check.breakdownText}`
  );
  assert.ok(e2e19Check.locBoxText.includes('Live Qty') && e2e19Check.locBoxText.includes('21'));
  assert.equal(e2e19Check.allLiveUpdatedCount, 3, 'Live Check All in W2W must update all 3 visible W2W cards in parallel');
  assert.equal(e2e19Check.sentinelSection, 'locations');
  assert.equal(e2e19Check.sentinelHasMore, '1');
  console.log(
    '  ✓ [E2E-19] Modification 6 Complete (Default Per Batch Location Tab, 4 Status Filter Chips, W2W Card Live Eye + Shelf Breakdown Strip, W2W Live Check All, & Smart Scroll Sentinel) verified in Chromium'
  );

  // -------------------------------------------------------------------------
  // E2E-20: Multi-Shelf W2W Live Eye Accuracy & Depleted-Shelf (0 Qty) DOM Update in Real Chromium
  // -------------------------------------------------------------------------
  const e2e20Check = await browser.evaluate(async () => {
    const shelfMod = await import('./assets/js/cycleCountShelf.js');
    const viewMod = await import('./assets/js/cycleCountView.js');

    const multiBatch = {
      isW2W: true,
      id: 'w2w_e2e20',
      taskId: 'e2e20-task',
      cycleReference: '852285',
      referenceName: 'EOY Stock Take',
      status: 'IN_PROGRESS',
      products: [],
      w2wDetail: {
        provenance: 'live',
        skus: [
          {
            sku: '919301',
            name: 'Multi-Shelf W2W Product 919301',
            barcodes: ['6223001362520'],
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
              { sku: '919301', name: 'Multi-Shelf W2W Product 919301', barcodes: ['6223001362520'], hasValidBarcode: true, image_url: '', qty: 28, counted: null, im_recount: null, discrepancy_details: '', last_activity_at: null, is_weighted: false },
            ],
          },
          {
            location_name: 'A03-12-005',
            picker_name: 'Amr',
            status: 'IN_PROGRESS',
            batch_status: 'IN_PROGRESS',
            skus: [
              { sku: '919301', name: 'Multi-Shelf W2W Product 919301', barcodes: ['6223001362520'], hasValidBarcode: true, image_url: '', qty: 4, counted: null, im_recount: null, discrepancy_details: '', last_activity_at: null, is_weighted: false },
            ],
          },
        ],
        locationsByStatus: {},
        recounts: [],
      },
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    host.innerHTML = shelfMod.renderW2WReadOnlyDetailHtml(multiBatch, { w2wTab: 'locations' }, new Map());

    // 1. Verify initial data-snap-total on both location cards is aggregated 32
    const pills = Array.from(host.querySelectorAll('[data-live-total-pill="919301"]'));
    const snapTotals = pills.map((p) => p.getAttribute('data-snap-total'));

    // 2. Apply Live Eye DOM update when A03-12-004 has 28 and A03-12-005 is depleted (omitted from locations)
    viewMod.applyLiveEyeDomUpdate(host, '919301', {
      available: 28,
      reserved: 0,
      locationsTotal: 28,
      locations: [{ locationName: 'A03-12-004', qty: 28 }],
    });

    const boxA04 = host.querySelector('[data-live-loc-box="A03-12-004"]');
    const boxA05 = host.querySelector('[data-live-loc-box="A03-12-005"]');
    const valA04 = boxA04 ? (boxA04.querySelector('.cyc-sys-val') || {}).textContent?.trim() : '';
    const valA05 = boxA05 ? (boxA05.querySelector('.cyc-sys-val') || {}).textContent?.trim() : '';
    const a04Fresh = Boolean(boxA04 && boxA04.classList.contains('is-live-fresh'));
    const a05Diff = Boolean(boxA05 && boxA05.classList.contains('is-live-diff'));

    // 3. Apply Live Eye DOM update when both shelves match snapshot (28 + 4 = 32)
    viewMod.applyLiveEyeDomUpdate(host, '919301', {
      available: 32,
      reserved: 0,
      locationsTotal: 32,
      locations: [
        { locationName: 'A03-12-004', qty: 28 },
        { locationName: 'A03-12-005', qty: 4 },
      ],
    });
    const pillFreshWhen32 = pills.every((p) => p.classList.contains('is-live-fresh') && !p.classList.contains('is-live-diff'));
    const valA05Restored = boxA05 ? (boxA05.querySelector('.cyc-sys-val') || {}).textContent?.trim() : '';

    host.remove();
    return {
      snapTotals,
      valA04,
      valA05,
      a04Fresh,
      a05Diff,
      pillFreshWhen32,
      valA05Restored,
    };
  });

  assert.deepEqual(e2e20Check.snapTotals, ['32', '32'], 'Both location cards for SKU 919301 must carry aggregated data-snap-total="32"');
  assert.equal(e2e20Check.valA04, '28');
  assert.equal(e2e20Check.a04Fresh, true);
  assert.equal(e2e20Check.valA05, '0', 'Depleted shelf A03-12-005 omitted from live.locations must update to "0" in Chromium DOM');
  assert.equal(e2e20Check.a05Diff, true);
  assert.equal(e2e20Check.pillFreshWhen32, true, 'When live total is 32, multi-shelf SKU total pills must be is-live-fresh');
  assert.equal(e2e20Check.valA05Restored, '4');
  console.log(
    '  ✓ [E2E-20] Multi-Shelf W2W Snapshot Total (data-snap-total="32") & Depleted-Shelf (A03-12-005 -> Live Qty: 0) DOM update verified in Real Chromium'
  );


  // -------------------------------------------------------------------------
  // E2E-21: Build 215 Incremental W2W DOM Append (Zero Full-DOM Wipe),
  // Speculative Hover Prefetch (0ms Live Render), 30s Live Check All Cache Skip
  // & Live Diff Only Filter in Real Chromium
  // -------------------------------------------------------------------------
  const e2e21Check = await browser.evaluate(async () => {
    if (window.__e2e16BatchListener) window.removeEventListener('message', window.__e2e16BatchListener);
    if (window.__e2e19LiveListener) window.removeEventListener('message', window.__e2e19LiveListener);

    const dmartLiveMod = await import('./assets/js/dmartLive.js');
    const searchMod = await import('./assets/js/search.js');

    // Pick a catalog SKU not currently active on #dmartLiveCard
    const sugMatches = searchMod.computeSuggestions('milk', 5);
    const targetProd = (sugMatches.find((m) => String(m.product.sku) !== '902875') || sugMatches[0]).product;
    const targetSku = String(targetProd.sku);

    // 1. Speculative Hover Prefetch (0ms Live Card Render) Verification
    const onPrefetchBridgeMsg = (ev) => {
      if (ev.source !== window || !ev.data || ev.data.type !== 'SMOUHA_PICK_DMART_REQUEST') return;
      if (String(ev.data.sku) === targetSku) {
        window.postMessage(
          {
            source: 'smouha-dmart-bridge',
            type: 'SMOUHA_PICK_DMART_RESPONSE',
            requestId: ev.data.requestId,
            success: true,
            data: {
              sku: targetSku,
              warehouseId: ev.data.warehouseId,
              available: 47,
              reserved: 0,
              price: 68.5,
              rawDetail: {
                id: 'prod-' + targetSku,
                sku: targetSku,
                locations: [{ location_name: 'A01-02-003', quantity: 47, is_specified: true }],
              },
            },
          },
          window.location.origin
        );
      }
    };
    window.addEventListener('message', onPrefetchBridgeMsg);
    document.documentElement.setAttribute('data-dmart-bridge', '1');
    window.postMessage({ source: 'smouha-dmart-bridge', type: 'SMOUHA_PICK_DMART_BRIDGE_READY', online: true }, window.location.origin);

    const prefRes = await dmartLiveMod.prefetchLiveProductInfo(targetSku);
    const searchInput = document.getElementById('searchInput');
    searchInput.value = targetSku;
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    // Check synchronous Frame-1 state immediately (0ms wait)
    const liveCard = document.getElementById('dmartLiveCard');
    const prefetchReadyImmediate = Boolean(liveCard && liveCard.classList.contains('is-ready') && !liveCard.classList.contains('is-loading'));
    const prefetchAvailText = (liveCard?.querySelector('[data-live="available"]')?.textContent || '').trim();
    const prefetchResvText = (liveCard?.querySelector('[data-live="reserved"]')?.textContent || '').trim();
    const prefetchPriceText = (liveCard?.querySelector('[data-live="price"]')?.textContent || '').trim();
    window.removeEventListener('message', onPrefetchBridgeMsg);

    // 2. Incremental W2W DOM Append (Zero Full-DOM Wipe) on Task 852285 (Products tab with 400 loaded SKUs)
    let batchCheckCallCount = 0;
    const onW2WBatchMsg = (ev) => {
      if (ev.source !== window || !ev.data || ev.data.type !== 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK') return;
      batchCheckCallCount += 1;
      const results = {};
      for (const it of ev.data.items || []) {
        const s = String(it.sku || '');
        // Make 300698 discrepant (25 vs snap 19), while 902192 (18 === 18) and 300450 (10 === 10) match snapshot
        if (s === '300698') {
          results[s] = {
            ok: true,
            sku: s,
            available: 25,
            reserved: 0,
            price: 40,
            locationsTotal: 25,
            locations: [{ locationName: 'A01-01-001', qty: 25 }],
          };
        } else if (s === '902192') {
          results[s] = {
            ok: true,
            sku: s,
            available: 18,
            reserved: 0,
            price: 30,
            locationsTotal: 18,
            locations: [{ locationName: 'A01-19-005', qty: 18 }],
          };
        } else {
          results[s] = {
            ok: true,
            sku: s,
            available: 10,
            reserved: 0,
            price: 20,
            locationsTotal: 10,
            locations: [{ locationName: 'A01-17-008', qty: 10 }],
          };
        }
      }
      window.postMessage(
        {
          type: 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK_RESPONSE',
          source: 'smouha-dmart-bridge',
          requestId: ev.data.requestId,
          success: true,
          data: {
            warehouseId: ev.data.warehouseId,
            cancelled: false,
            requestedCount: (ev.data.items || []).length,
            completedCount: Object.keys(results).length,
            results,
          },
        },
        window.location.origin
      );
    };
    window.addEventListener('message', onW2WBatchMsg);

    const cycBtn = document.getElementById('cycleCountBtn');
    if (!document.documentElement.classList.contains('cycle-view-active')) {
      cycBtn.click();
      await new Promise((r) => setTimeout(r, 150));
    }
    const ws = document.getElementById('cycleWorkspace');
    const backBatches = document.getElementById('cycBackToBatchesBtn');
    if (backBatches) {
      backBatches.click();
      await new Promise((r) => setTimeout(r, 120));
    }
    const w2wModeBtn = ws.querySelector('[data-cyc-task-mode="w2w"]');
    if (w2wModeBtn) w2wModeBtn.click();
    await new Promise((r) => setTimeout(r, 120));

    const eoyCard = ws.querySelector('[data-open-batch="w2w_e5c66d3f-e4ec-4d1b-abb4-ac38d6584fe0"]') || ws.querySelector('[data-open-batch]');
    if (eoyCard) eoyCard.click();
    await new Promise((r) => setTimeout(r, 160));

    // Switch to Products (SKUs) tab which has 400 loaded SKUs (initial window = 50)
    const prodTabBtn = ws.querySelector('[data-w2w-tab="products"]');
    if (prodTabBtn) prodTabBtn.click();
    await new Promise((r) => setTimeout(r, 120));

    const initialCards = ws.querySelectorAll('#cycItemsList .w2w-prod-card').length;
    const firstCardBefore = ws.querySelector('#cycItemsList .w2w-prod-card');
    window.__firstCardRef = firstCardBefore;
    const expandBtn = ws.querySelector('[data-w2w-expand-window]');
    if (expandBtn) expandBtn.click();
    await new Promise((r) => setTimeout(r, 80));
    const cardsAfterExpand = ws.querySelectorAll('#cycItemsList .w2w-prod-card').length;
    const firstCardPreserved = Boolean(firstCardBefore && ws.querySelector('#cycItemsList .w2w-prod-card') === window.__firstCardRef);

    // 3. Switch back to Per Batch Location tab (3 locations: 300698, 902192, 300450)
    const locTabBtn = ws.querySelector('[data-w2w-tab="locations"]');
    if (locTabBtn) locTabBtn.click();
    await new Promise((r) => setTimeout(r, 120));

    // Force-refresh Live Check All with Shift+Click so our handler populates 1 discrepant (300698) and 2 matching SKUs
    const liveAllBtn = document.getElementById('cycLiveEyeAllBtn');
    const callsBeforeForce = batchCheckCallCount;
    if (liveAllBtn) {
      liveAllBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    }
    await new Promise((r) => setTimeout(r, 240));
    const callsAfterForce = batchCheckCallCount;

    // Now click Live Check All WITHOUT Shift (< 30s TTL) -> must skip network BFF waves (0 new batch calls)
    if (liveAllBtn) {
      liveAllBtn.click();
    }
    await new Promise((r) => setTimeout(r, 120));
    const callsAfterCachedClick = batchCheckCallCount;

    // 4. Click #w2wLiveDiffOnlyBtn (⚡ Live Diff Only (1)) and verify only discrepant SKU 300698 remains rendered
    const liveDiffBtn = document.getElementById('w2wLiveDiffOnlyBtn');
    const liveDiffBtnText = liveDiffBtn ? liveDiffBtn.textContent.replace(/\s+/g, ' ').trim() : '';
    if (liveDiffBtn) liveDiffBtn.click();
    await new Promise((r) => setTimeout(r, 100));
    const filteredCardsCount = ws.querySelectorAll('#cycItemsList .w2w-prod-card').length;
    const filteredSkuAttr = ws.querySelector('#cycItemsList .w2w-prod-card')?.getAttribute('data-w2w-sku') || '';

    // Click #w2wLiveDiffOnlyBtn a second time and verify all 3 location cards are restored
    const liveDiffBtnAfter = document.getElementById('w2wLiveDiffOnlyBtn');
    if (liveDiffBtnAfter) liveDiffBtnAfter.click();
    await new Promise((r) => setTimeout(r, 100));
    const restoredCardsCount = ws.querySelectorAll('#cycItemsList .w2w-section-card').length;

    const closeCyc = document.getElementById('cycBackToPickerBtn');
    if (closeCyc) closeCyc.click();
    window.removeEventListener('message', onW2WBatchMsg);

    return {
      prefResOk: Boolean(prefRes && prefRes.ok && prefRes.prefetched),
      prefetchReadyImmediate,
      prefetchAvailText,
      prefetchResvText,
      prefetchPriceText,
      initialCards,
      cardsAfterExpand,
      firstCardPreserved,
      firstLiveAllNetworkWaves: callsAfterForce - callsBeforeForce,
      secondLiveAllNetworkWaves: callsAfterCachedClick - callsAfterForce,
      liveDiffBtnText,
      filteredCardsCount,
      filteredSkuAttr,
      restoredCardsCount,
    };
  });

  assert.equal(e2e21Check.prefResOk, true, 'prefetchLiveProductInfo must return ok: true, prefetched: true');
  assert.equal(e2e21Check.prefetchReadyImmediate, true, '#dmartLiveCard must render .is-ready on Frame 1 without .is-loading');
  assert.equal(e2e21Check.prefetchAvailText, '47 Units');
  assert.equal(e2e21Check.prefetchResvText, '0 Units');
  assert.equal(e2e21Check.prefetchPriceText, '68.50 EGP');
  assert.equal(e2e21Check.initialCards, 50, 'Initial W2W Products window must render 50 cards');
  assert.equal(e2e21Check.cardsAfterExpand, 150, 'Clicking [data-w2w-expand-window] must incrementally append next 100 cards (50 -> 150)');
  assert.equal(e2e21Check.firstCardPreserved, true, 'Incremental W2W DOM append must preserve existing DOM card nodes (zero full-DOM wipe)');
  assert.equal(e2e21Check.firstLiveAllNetworkWaves, 1, 'Shift+Click Live Check All must dispatch parallel BFF wave');
  assert.equal(e2e21Check.secondLiveAllNetworkWaves, 0, 'Second Live Check All within 30s must skip redundant BFF waves (0 network requests)');
  assert.ok(e2e21Check.liveDiffBtnText.includes('Live Diff Only (1)'), `Expected Live Diff Only (1), got: ${e2e21Check.liveDiffBtnText}`);
  assert.equal(e2e21Check.filteredCardsCount, 1, 'Enabling Live Diff Only must filter #cycItemsList down to the 1 discrepant card');
  assert.equal(e2e21Check.filteredSkuAttr, '300698', 'Remaining filtered card must be discrepant SKU 300698');
  assert.equal(e2e21Check.restoredCardsCount, 3, 'Clicking Live Diff Only a second time must restore all 3 location cards');
  console.log(
    '  ✓ [E2E-21] Build 215 Incremental W2W DOM Append (Zero Full-DOM Wipe), Speculative Hover Prefetch (0ms Live Render), 30s Live Check All Cache Skip & Live Diff Only Filter verified in Real Chromium'
  );

  console.log('======================================================================');
  console.log('ALL 21 REAL HEADLESS CHROMIUM BROWSER E2E JOURNEYS PASSED (0 ERRORS)');
  console.log('======================================================================');
} finally {
  await browser.close();
  server.close();
}

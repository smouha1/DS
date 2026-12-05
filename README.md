# Smouha Pick 4.9.0 (`v4.9.0` / Build `211`)

Greenfield TypeScript operational inventory, barcode/QR, DMart Live, and HAR-verified Read-Only Wall-to-Wall (W2W) platform for Talabat Mart darkstores (105 branches, 42,852 catalog products), paired with **DMart Bridge `v1.18.0`**.

## Architecture Overview (32 TypeScript Modules + 13 Single-Owner CSS Files)

- **Core & State:** `app.ts`, `appStore.ts`, `appSettingsQuick.ts`, `appCatalogUi.ts`, `settings.ts`, `warehouse.ts`, `utils.ts`, `types/contracts.ts`, `types/qrcode-generator.d.ts`
- **Search, Catalog & Offline Storage:** `search.ts`, `search-worker.ts`, `searchSuggestions.ts`, `indexeddb.ts`, `crossTabSync.ts`, `updater.ts`, `pwa.ts`
- **Product Card, Barcodes & Scanner:** `productCard.ts`, `barcode.ts`, `barcodeTrack.ts`, `qrcode-generator.js`, `smartScan.ts`, `mobileKbToggle.ts`, `image.ts`
- **DMart Live & Stock Adjustment:** `dmart.ts`, `dmartLive.ts`, `dmartLiveParse.ts`, `dmartAdjust.ts`, `dmartActivity.ts`
- **Cycle Count & Read-Only W2W:** `cycleCount.ts`, `cycleCountBridge.ts`, `cycleCountView.ts`, `cycleCountShelf.ts`, `cycleCountParse.ts`

## Quick Start & Reproducible Build

```bash
# 1. Run TypeScript 5.8.3 semantic compiler (noUnusedLocals + noUnusedParameters) & strict AST verification
node tools/typecheck.mjs

# 2. Atomically stage & compile TypeScript sources (src/*.ts -> dist/ & assets/js/) and bundle CSS (src/styles/*.css)
node tools/build.mjs

# 3. Run the 70-suite Unit, Contract, Security & Behavioral QA suite + 13 Real Headless Chromium E2E Journeys
node tools/test-suite.mjs
node tools/http-dom-css-contract-verify.mjs
node tools/chromium-e2e-verify.mjs
```

## Deployment & Rollback (`https://ds60.vercel.app/`)

- **Production Origin & Path:** Keep `https://ds60.vercel.app/` at root `/` to preserve `IndexedDB` (`SmouhaPickDB`), `localStorage` preferences, Service Worker scope (`smouha-pick-shell-v4.9.0-b212`), and DMart Bridge `v1.18.0` content-script detection (`<html lang="en" data-app="smouha-pick">`).
- **Rollback Procedure:** Redeploy the previous release artifact; `sw.js` automatically purges non-matching `smouha-pick*` caches on activation while preserving `SmouhaPickDB` and all user `localStorage` keys.

## Header APK Control (`#apkDownloadBtn`)

- In `index.html`, `#apkDownloadBtn` is kept `hidden` by default (`aria-hidden="true"`) without a dead `href="downloads/Smouha-Pick.apk"` attribute so clicking or crawling the header never triggers an HTTP 404 when no APK binary is deployed.

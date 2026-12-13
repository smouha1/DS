# Smouha Pick 4.0 — Greenfield Rebuild: Phase 1 Forensic Audit & Phase 2 Architecture & Design Specification

**Document Status:** Phase 1 (Read-Only Forensic Audit) & Phase 2 (Architecture & Design Specification) — Complete  
**Target Release:** Smouha Pick `4.0.0` (Greenfield TypeScript + Vite Rebuild)  
**Audited Baseline Archives:**  
- **Website Archive:** `Smouha-Pick-build195.zip` (Version `3.0.0`, Build `195`, 79 entries, `6,086,962` bytes uncompressed)  
- **Chrome Extension Archive:** `d-mart-bridge-v1.13.1 (4).zip` (Manifest V3, Version `1.13.1`, 14 entries, `187,431` bytes uncompressed)  
**Locked Desktop Layout Reference:** Uploaded production screenshot (`https://ds60.vercel.app/`, 1920×1080 viewport)  
**Active Skill Authorities:**  
- **Sole Visual-Design Authority:** `user:ui-ux-pro-max` (Loaded & active; no competing visual-design skills loaded)  
- **Systems & Security Architecture Authority:** `user:aeo-principal-architect-v2` (Loaded & active)  
- **Mobile Ergonomics Disclosure:** The external GitHub skill `wshobson/agents/responsive-design` is not installed in the local sandbox skill catalog and cannot be fetched due to sandbox outbound network isolation; its mobile-first ergonomic checklist (`>= 44×44px` / `48×48px` touch targets, `16px+` input font size, `100dvh`, `viewport-fit=cover`, safe-area insets, zero horizontal overflow, content-driven breakpoints) is applied directly under `ui-ux-pro-max` token governance.

---

## 1. Executive Summary & Root-Cause Diagnosis

Build 195 (`v3.0.0`) contains a rich, battle-tested warehouse feature set across **42,852 catalog products** and **105 Talabat Mart darkstores**, but its codebase suffers from severe evolutionary layering ("patch-over-patch" accumulation):

1. **Uncontrolled CSS Cascade Wars (`1,319` `!important` declarations across `12,133` lines of CSS):** `cards.css` alone is **4,324 lines** with **554 `!important`** rules, followed by `design-system.css` (**1,397 lines**, **525 `!important`** rules) loaded last as a global override sheet. Multiple historical build blocks (`build 64`, `v1.6`, `Phase 2.1`, `Build 186–195`) fight over the same selectors (`.product-live-col`, `.product-recent-col`, `.dmart-live-card`, `.dmart-adjust-modal-card`).
2. **Split JavaScript / TypeScript Dual-Source Drift:** `index.html` loads `assets/js/app.js` (which imports 23 raw `.js` files in `assets/js/`), while `src/ts/` contains 6 `.ts` files (`cross-tab-sync.ts`, `design-tokens.ts`, `search-worker.ts`, `search.ts`, `types.ts`, `updater.ts`) with `tsconfig.json` configured to emit into `"outDir": "./assets/js"`. Running `tsc` without `--noEmit` risks overwriting hand-edited runtime `.js` files, while edits to `assets/js/*.js` drift out of sync with `src/ts/*.ts`.
3. **Confirmed Wall-to-Wall (W2W) Bridge Contract Gap & Production Sample-Data Leak:**
   - Build 195 `assets/js/cycleCount.js` dispatches `SMOUHA_PICK_W2W_LIST` and `SMOUHA_PICK_W2W_DETAIL` via `window.postMessage` and awaits `SMOUHA_PICK_W2W_LIST_RESPONSE` and `SMOUHA_PICK_W2W_DETAIL_RESPONSE`.
   - In `d-mart-bridge-v1.13.1 (4).zip`, neither `content-smouha.js` nor `background.js` contains any handler or pass-through allowlist entry for `SMOUHA_PICK_W2W_*`. Every W2W request silently times out after `18,000 ms`.
   - Worse, when W2W fails or initializes, `cycleCount.js` falls back to `buildSeededW2WTasks()` from `EMBEDDED_W2W_SEED` in `cycleCountParse.js` (a hardcoded fake task `reference_code: 787491`, `reference_name: "Test"`, task ID `3071b54a-7271-4bcd-a647-b62ab450c330`, dated `2026-10-19T08:57:34Z`), presenting sample test data as if it were live warehouse work.
4. **Stale Service Worker & Release Metadata Drift:**
   - `sw.js` hardcodes `CACHE_NAME = 'smouha-pick-shell-v203-b187'`.
   - `data/version.json` reports `"version": "3.0.0"`, `"build": 195`, while its `"notes"` field still describes `"Build 187"`, and `assets/js/settings.js` header comments say `"Build 180"`.
5. **Broken APK Download Link & Packaged Dev Artifacts:**
   - `index.html` renders `<a class="apk-header-btn" id="apkDownloadBtn" href="downloads/Smouha-Pick.apk" download="Smouha-Pick.apk">`, but no `downloads/` folder exists in the archive (resulting in an HTTP 404).
   - Python bytecode (`tools/image-scan/__pycache__/*.pyc`), `.bat` scripts, and SQL migration scripts (`tools/supabase-mobile-live-fix.sql`) are packaged inside the web archive, while `package-lock.json` is missing.

---

## 2. Phase 1 Forensic Audit of Build 195 & Extension v1.13.1

### 2.1 Complete File Inventory & Classification (`Smouha-Pick-build195.zip`)

| Path / Group | Count | Uncompressed Size | Classification | Disposition in Smouha Pick 4.0 |
|---|---:|---:|---|---|
| `index.html`, `manifest.json`, `_headers` | 3 | 19,040 B | Runtime Entry & PWA/Headers | Rebuild cleanly in root/public; preserve `<html data-app="smouha-pick">` & CSP/security headers |
| `package.json`, `tsconfig.json`, `vite.config.ts` | 3 | 1,195 B | Build Configuration | Replace with strict single-source TypeScript + Vite + Vitest + Playwright config & committed `package-lock.json` |
| `sw.js` | 1 | 7,373 B | Service Worker | Replace with version-coupled Service Worker (`smouha-pick-shell-v4.0.0-b200`) with atomic app-shell precache |
| `assets/css/*.css` (9 files) | 9 | 324,453 B | Legacy Cascade Stylesheets | **Retire completely.** Replace with modular, zero-override `src/styles/` token & component architecture |
| `assets/js/*.js` (24 runtime modules) | 24 | 540,910 B | Legacy Runtime JS | **Read-only behavioral reference.** Port all verified business logic into typed `src/` TypeScript modules |
| `assets/js/vendor/JsBarcode.all.min.js` & `assets/js/qrcode-generator.js` | 2 | 123,348 B | Vendored Barcode/QR Libs | Bundle locally via Vite as typed modules (zero runtime CDN dependencies, full offline generation) |
| `src/ts/*.ts` (6 partial TS files) | 6 | 44,982 B | Partial Parallel TS Copy | Eliminate dual-tree split; unify into a single authoritative `src/` TypeScript tree |
| `data/products.json` | 1 | 4,081,677 B | Authoritative Catalog Data | **Preserve 100% verbatim** (42,852 records, string SKUs/barcodes with leading zeros intact) |
| `data/warehouses.json` | 1 | 9,909 B | Authoritative Warehouse List | **Preserve 100% verbatim** (105 records; identical to extension `warehouses.json`) |
| `data/version.json` | 1 | 473 B | Release Metadata | Auto-generate/sync from single release source of truth at build time |
| `assets/img/*` (15 image/icon assets) | 15 | 855,486 B | Brand Icons & Legacy BGs | Keep required PWA/favicon/brand icons (`103,125 B`); exclude unused legacy `bg-hero*`/`bg-landscape*` (`594,510 B`) from production bundle after verification |
| `docs/*` (2 files) | 2 | 22,527 B | Legacy Docs | Archive as historical context; replace with 10 verified engineering & parity docs in `docs/` |
| `tools/*` (8 scripts + 3 `.pyc` files) | 11 | 63,306 B | Offline Developer Tooling | Move `tools/` scripts to repository dev-tools directory outside `dist/`; purge `__pycache__/*.pyc` via `.gitignore` |

### 2.2 CSS Cascade & `!important` Audit (`Build 195`)

| Stylesheet | Lines | Size (Bytes) | `!important` Count | Architectural Defect Identified |
|---|---:|---:|---:|---|
| `assets/css/cards.css` | 4,324 | 123,348 B | **554** | 15+ chronological patch blocks overriding `.product-top-row`, `.dmart-live-card`, `.product-recent-col`, and modals |
| `assets/css/design-system.css` | 1,397 | 43,608 B | **525** | Loaded last in `index.html`; uses `!important` on almost every rule to beat `cards.css` |
| `assets/css/settings.css` | 461 | 11,661 B | **91** | High specificity clashes between drawer and main button rules |
| `assets/css/search.css` | 862 | 23,550 B | **67** | Z-index and mobile positioning overrides for suggestions vs. Team Rotator |
| `assets/css/main.css` | 1,402 | 43,571 B | **42** | Legacy Crystal Aqua tokens (`--bg:#B9DFF0`, `--bg-aqua:#A8D8EC`) overridden repeatedly |
| `assets/css/cycle.css` | 2,129 | 44,387 B | **22** | Monolithic cycle count + W2W styles with inline table overrides |
| `assets/css/warehouse.css` | 609 | 12,667 B | **10** | Header badge and dropdown overrides |
| `assets/css/activity.css` | 863 | 18,363 B | **8** | Info modal and Movements drawer styles |
| `assets/css/buttons.css` | 86 | 3,298 B | **0** | Base button primitives largely overridden by later files |
| **Total** | **12,133** | **324,453 B** | **1,319** | **Replaced in 4.0 by scoped component CSS + 1 token source (`< 10` utility/state `!important` rules such as `[hidden]`)** |

### 2.3 DMart Bridge Extension (`v1.13.1`) Baseline SHA-256 Verification

Every file in `d-mart-bridge-v1.13.1 (4).zip` was hashed in read-only storage (`/tmp/audit_bridge_1131_readonly`) and matches Section 14.1 of the Master Prompt **100% byte-for-byte**:

| Extension File | Size (Bytes) | Verified SHA-256 Checksum | Governance Rule |
|---|---:|---|---|
| `background.js` | 112,469 | `ea69e4e84c863eb5e36b41ff3d95a742cb0b967665e95e12801b180aea304458` | **Conditionally Editable:** Additive W2W handlers only, strictly after W2W API endpoint verification |
| `content-smouha.js` | 11,485 | `db4a74c13d63005c8239ed1f7a54682876ec19875a5e940d9e04bb144005ede1` | **Conditionally Editable:** Additive W2W forwarding & pass-through only, after W2W API verification |
| `content-portal.js` | 2,172 | `e8a6f5f63c4791b8c6b40ef43853bacdf10c8dee2163ffccba8541e3fdbee329` | **FROZEN (Byte-for-byte identical)** |
| `offscreen.html` | 416 | `a563f46d62d75a98d57a3697bcbe84b477f5e84200624dae28e435ca1e4091ab` | **FROZEN (Byte-for-byte identical)** |
| `offscreen.js` | 2,377 | `a38846043c80d9a6500b01db0d9665604fceb46e987d452d9f294218baf6321f` | **FROZEN (Byte-for-byte identical)** |
| `popup.js` | 14,140 | `dd32cf7b922459eded50b5bd62c66cfb758128ba2032228a69f62546a9ba2d52` | **FROZEN Operational Logic** (All 24 DOM IDs, `.wh-item` hooks, storage keys & messages preserved) |
| `manifest.json` | 1,636 | `5bddea29b8aa3725909edb813cfc9b5634df2c14b143d2b00200296c11dd7f1a` | **FROZEN** for local unpacked `1.13.1` reload |
| `warehouses.json` | 9,909 | `79eb6e79fc96cb7b3ff3930fb412bac98b2ad8b774254df40369348593b41051` | **FROZEN (Byte-for-byte identical; 105 warehouses)** |
| `icon-16.png` | 798 | `8b18c7b4a43ebc0a6878ea8e8a7edc5f64b9b52a4313dd6d8e295b6a7add907d` | **FROZEN (Byte-for-byte identical)** |
| `icon-48.png` | 3,828 | `e5dfbcc2a9b80650d669d780a0a2c8306892081209333488fed7b1165058a135` | **FROZEN (Byte-for-byte identical)** |
| `icon-128.png` | 15,606 | `52131b9e7a04fcbaa9b0533f86a7ef666f076f0a80af6124e19a5b80002d4485` | **FROZEN (Byte-for-byte identical)** |
| `README.md` | 703 | `bc16d337089aa10f8b7c5fad401530f9888ea738a7371c92b6410cec3dd1fa1e` | **FROZEN (Byte-for-byte identical)** |
| `INSTALL.txt` | 304 | `e8ce84897306024f743975f8c38657c685c9210a03149f83370c1453ecd8527d` | **FROZEN (Byte-for-byte identical)** |
| `popup.html` | 11,588 | `34a609120dfa9d4017c3abc433018e41903998d9679ea985defa9293efdbad69` | **Approved Presentation Redesign** (Remove remote Google Fonts CDN; align with 4.0 design tokens; preserve all DOM hooks) |

### 2.4 Audited Persistence, Storage Keys & Settings Contract

To guarantee **zero data loss on upgrade** at `https://ds60.vercel.app/`, Smouha Pick 4.0 preserves and migrates every active storage key from Build 195:

1. **IndexedDB (`SmouhaPickDB`, Version `2`):**
   - Object Store `products` (`keyPath: 'sku'`, indexes: `barcode` multiEntry, `name`, `last6` multiEntry).
   - Object Store `meta` (`keyPath: 'key'`, stores catalog version/build metadata).
   - *4.0 Enhancement:* Add staged atomic catalog swap (`products_staging` or atomic chunked transaction + integrity row count check `=== 42,852`) so an interrupted download never wipes the existing offline catalog.
2. **`localStorage` Keys Preserved Backward-Compatibly:**
   - `smouhaPickSettings`: JSON object containing all 11 settings flags (`autoCopyBarcode: false`, `autoCopySku: false`, `hoverPreview: true`, `performanceMode: false`, `qrCode: true`, `scanSound: true`, `showProductCount: true`, `warehouseDisplay: 'friendly'`, `recentBesideBarcode: true`, `dmartPopupEnabled: true`, `intensiveAutoFocus: false`).
   - `tm_theme`: `'light' | 'dark'` (synchronized with `<html data-theme="...">` and across tabs via `BroadcastChannel('smouha_pick_sync_v3')`).
   - `tm_recent_searches`: Array of up to 15 recent SKU strings.
   - `tm_favorites`: Array of favorite SKU strings.
   - `tm_recent_last_available`: Map of `sku -> { v: number, live: boolean, t: number }` (capped at 80 entries, preserving favorite/recent SKUs).
   - `selectedWarehouse`: JSON `{ name, id }` (defaults to Smouha DS 60 `d24a9f96-f6bc-43b0-af78-b7067f0c901c`).
   - `smouha_last_sku`: Last viewed SKU string.
   - `smouha_fmt_switch_pos`: Floating QR/128 toggle coordinates `{ x, y }`.
   - `smouha_rb_mobile_on` & `smouha_dmart_popup_mobile_on`: Explicit mobile overrides (`'1' | '0'`).
   - `smouha_dmart_product_cache_v1` & `smouha_dmart_image_cache_v1`: Discovered DMart product metadata & image URL cache.
   - `smouha_cycle_drafts_v1` & `smouha_cycle_snapshot_v1_${warehouseId}`: Cycle Count drafts and per-branch cached snapshots.

---

## 3. Comprehensive Feature Parity Matrix (Build 195 → Smouha Pick 4.0)

Every active capability in Build 195 has been traced from DOM entry point to domain logic and storage/bridge transport:

| Feature ID | Legacy Behavior & Rules (Build 195) | Legacy Source Module(s) | New 4.0 Module (`src/`) | Verification Target | Current Status |
|---|---|---|---|---|---|
| **F-01** | Catalog Bootstrap & Atomic Offline IndexedDB Storage (42,852 products, string SKUs/barcodes with leading zeros) | `indexeddb.js`, `updater.js`, `appCatalogUi.js` | `services/storage/catalog-db.ts`, `domain/catalog/updater.ts` | Unit + Integration + Offline E2E | Audited |
| **F-02** | Multi-Index Search (Exact SKU → 6-digit barcode suffix → SKU prefix → Name substring) with Web Worker + 120-entry LRU cache | `search.js`, `search-worker.js` | `workers/search.worker.ts`, `domain/catalog/search-service.ts` | Unit + Worker Integration + E2E | Audited |
| **F-03** | Hardware Scanner Wedge & Zero-Click Auto-Focus Workflow + `ABC / 123` Mobile `inputmode` Switcher | `app.js`, `appSettingsQuick.js` | `components/search/search-bar.ts`, `domain/scanner/focus-guard.ts` | Unit + E2E | Audited |
| **F-04** | Custom Barcode Generator Modal (Render arbitrary Code128 / QR on the fly) | `app.js`, `barcode.js` | `components/modals/custom-barcode-modal.ts` | Unit + E2E | Audited |
| **F-05** | Pelican Mode Camera Scanner (Native `BarcodeDetector` + local lazy fallback + OCR canvas assist) | `smartScan.js` | `components/modals/pelican-scanner-modal.ts`, `domain/barcode/camera-decoder.ts` | Integration + Mobile E2E | Audited |
| **F-06** | Product Workspace: Image URL Derivation (`EGY_${trimmed14DigitBarcode}.JPG`), Live Image Fallback, Desktop Hover Preview (`310×340px`), & Zoom Modal | `image.js`, `app.js` | `domain/catalog/image-resolver.ts`, `components/product/product-media.ts` | Unit + E2E + Visual Regression | Audited |
| **F-07** | Barcode & QR Rendering (`JsBarcode` Code 128 + `qrcode-generator`), Multi-Barcode (`Br : 1`, `Br : 2`), Format Switch Pill, & PNG Download | `barcode.js`, `qrcode-generator.js`, `app.js` | `domain/barcode/renderer.ts`, `components/product/barcode-stage.ts` | Unit + Offline E2E | Audited |
| **F-08** | Lower Information Strip (`SKU`, `BARCODE` + Download Icon, `FAVORITE` Star Card) matching the locked screenshot layout | `app.js`, `cards.css` | `components/product/product-info-strip.ts` | E2E + Visual Regression | Audited |
| **F-09** | DMart Live Card: Real-Time Available (`on_hand_quantity`), Free Badge, Reserved (`reserved_quantity`), Price (`EGP`), Warehouse-Scoped Cache (`30s` TTL), & Stale-Response Race Guard | `dmartLive.js`, `dmartLiveParse.js` | `services/bridge/dmart-bridge-adapter.ts`, `domain/inventory/live-stock-service.ts`, `components/dmart-live/dmart-live-card.ts` | Unit + Contract Integration + E2E | Audited |
| **F-10** | Dynamic Branch-Aware `Check in Dmart` Deep Link (`.../inventory/w/{WAREHOUSE_ID}?search={SKU}&is_active=0&is_available=0&is_sample=0&sort=0&page=1&product={SKU}`) | `warehouse.js`, `dmart.js` | `domain/warehouse/deep-links.ts` | Unit + E2E | Audited |
| **F-11** | Safety-Critical Stock Adjustment (`Add` / `Remove`): Inline Stepper (`1–5` cap, `Ctrl+Y` boost to `20`), Modal-First Confirmation, Reason Selector, Location/Expiry Resolution, Keyboard Shortcuts (`+`, `-`, `ArrowUp/Down`, `Esc`), In-Flight Shimmer, & Authoritative Post-Success Refresh | `dmartAdjust.js`, `dmartLive.js` | `domain/inventory/stock-adjust-usecase.ts`, `components/modals/stock-adjust-modal.ts` | Unit + Safety E2E (Zero Optimistic Fake Success) | Audited |
| **F-12** | Product `Info` Modal & `Movements` Drawer (Cursor pagination `beforeTimestamp`, auto-reload on warehouse switch) | `dmartActivity.js` | `components/modals/product-info-modal.ts`, `components/modals/movements-drawer.ts` | Integration + E2E | Audited |
| **F-13** | 105-Branch Warehouse Selector (Searchable dropdown, Original vs. Friendly names, branch switch state invalidation & shelf reset) | `warehouse.js`, `data/warehouses.json` | `domain/warehouse/warehouse-store.ts`, `components/header/warehouse-selector.ts` | Unit + E2E | Audited |
| **F-14** | Recent List (Right rail beside barcode on desktop with live quantity badge + Clear) & Favorites Panel (Bottom panel + Clear) | `appStore.js`, `app.js` | `components/recent/recent-rail.ts`, `components/favorites/favorites-panel.ts` | Unit + E2E | Audited |
| **F-15** | Smouha Team Rotator (Pause/pointer-guard when suggestions open) & Full Team Credits Modal (4 Leadership + Special Thanks Tarek Ali Abdallah + 41 Team Members) | `app.js`, `index.html` | `components/search/team-rotator.ts`, `components/modals/team-modal.ts` | E2E + Content Integrity Test | Audited |
| **F-16** | Cycle Count Workspace: Live Batches (`SMOUHA_PICK_CYCLE_LIST`), KPIs (`SMOUHA_PICK_CYCLE_KPI`), Batch Search/Filter, Item Scanning, Draft Persistence, Export Summary, & Reset | `cycleCount.js`, `cycleCountParse.js` | `domain/cycle-count/cycle-service.ts`, `components/cycle-count/cycle-workspace.ts` | Unit + Integration + E2E | Audited |
| **F-17** | Wall-to-Wall (W2W) Location Audit (`SMOUHA_PICK_W2W_LIST`, `SMOUHA_PICK_W2W_DETAIL`, isolated state, zero production seed fallback) | `cycleCount.js`, `cycleCountParse.js`, Extension `content-smouha.js` & `background.js` | `domain/cycle-count/w2w-service.ts` + Narrow Extension Patch | **BLOCKED on verified Portal HAR / API endpoint** (UI & parser ready; zero fake data) | Audited (Endpoint Blocked) |
| **F-20** | Cross-Tab Synchronization (`BroadcastChannel('smouha_pick_sync_v3')` for theme, settings, and stock adjustment cache invalidation) | `crossTabSync.js` | `services/storage/cross-tab-sync.ts` | Integration Test | Audited |
| **F-21** | PWA App Shell, Offline Banner, Multi-Dimensional Network/Session Readiness Model, & Safe Service Worker Update Toast | `pwa.js`, `sw.js`, `manifest.json` | `services/pwa/pwa-manager.ts`, `sw.ts` | Offline E2E + Cache Lifecycle Test | Audited |

---

## 4. Confirmed W2W Integration Gap & Scoped Repair Specification

### 4.1 Forensic Proof of the W2W Gap
1. **Website Side (`Build 195`):**
   - `assets/js/cycleCount.js` calls `requestW2WListBridgeOnly(warehouseId, page, perPage, force)` sending `{ type: 'SMOUHA_PICK_W2W_LIST', requestId, warehouseId, page, perPage, force, includeDetails: true }`.
   - `assets/js/cycleCount.js` calls `requestW2WDetailBridgeOnly(warehouseId, taskId, force)` sending `{ type: 'SMOUHA_PICK_W2W_DETAIL', requestId, warehouseId, taskId, force }`.
   - `assets/js/cycleCountParse.js` expects responses adaptable to `normalizeW2WTaskListPayload(raw)` and `hydrateW2WTaskDetail(task, rawDetail)`.
2. **Extension Side (`d-mart-bridge-v1.13.1`):**
   - `content-smouha.js` lines 169–266 (`handlePageRequest`) only handle `SMOUHA_PICK_DMART_BRIDGE_PING`, `SMOUHA_PICK_DMART_LOOKUP`, `SMOUHA_PICK_DMART_REQUEST`, `SMOUHA_PICK_DMART_STOCK_ADJUST`, `SMOUHA_PICK_DMART_MOVEMENTS`, `SMOUHA_PICK_CYCLE_LIST`, and `SMOUHA_PICK_CYCLE_KPI`. Both W2W message types are silently dropped.
   - `background.js` defines `buildCycleKpiUrl` (`/v1/entity/HF_EG/warehouse/{id}/cycle-count/kpi`) and `buildCycleListUrl` (`/v3/entity/HF_EG/warehouse/{id}/cycle-count/list?page={p}&per_page={pp}`), plus `bffFetchCycle`, `cycleCache`, and `cycleInFlight`, but has **zero** W2W URL builders or message listeners.
3. **Production Data-Integrity Hazard Fixed in 4.0:**
   - In Build 195, `cycleCount.js` initializes and falls back to `EMBEDDED_W2W_SEED` (`reference_code: 787491`, `"Test"`, `2026-10-19`).
   - **In Smouha Pick 4.0:** `EMBEDDED_W2W_SEED` is moved exclusively to `tests/fixtures/w2w-seed.fixture.ts`. Production W2W strictly tracks provenance (`'live' | 'cached' | 'unavailable'`) and **never** displays sample data as live warehouse tasks.

### 4.2 Protocol for the Narrowly Approved Extension Patch
- **No Guessing Rule:** Neither archive contains the real Talabat Portal BFF path for W2W list or W2W task detail. Per Section 1.3.1, we will **not** guess `/w2w` URLs.
- **How We Proceed:**
  1. In Smouha Pick 4.0, the W2W UI, provenance state machine (`live` / `cached` with timestamp / `unavailable`), error isolation from ordinary Cycle Count, and `normalizeW2WTaskListPayload` / `hydrateW2WTaskDetail` parsers are built and unit-tested.
  2. Until you provide a **sanitized HAR** (or sanitized Network request/response pair for W2W List and W2W Task Detail from an authorized Portal session with all `Authorization`, `Cookie`, and tokens stripped), live W2W network calls remain marked **`BLOCKED — Verified Portal W2W endpoint/HAR required`** and display a clean, honest "Wall-to-Wall Live Endpoint Pending Verification" state in the W2W tab without affecting ordinary Cycle Count batches or KPIs.
  3. The moment the sanitized W2W endpoint & payload are provided, we apply the narrow ~45-line additive patch to `content-smouha.js` and `background.js` (reusing `ensureAuthenticatedSession`, `bffFetchCycle`, `cycleCache`, and `cycleInFlight`) and verify that all other 11 frozen extension files match their exact baseline SHA-256 hashes.

---

## 5. Phase 2 Architecture Specification (Smouha Pick 4.0)

### 5.1 Clean Single-Source Technology Stack
- **Build & Bundler:** Vite (ES2022 target, deterministic local bundling, zero runtime CDN dependencies).
- **Language:** Strict TypeScript (`strict: true`, `noImplicitAny: true`, `strictNullChecks: true`, `noUncheckedIndexedAccess: true`) as the **single source of truth** under `src/`. No editable runtime `.js` files in `assets/js/`.
- **Styling:** Native modular CSS (`src/styles/`) powered by a single CSS Custom Property token source (`tokens.css` + `themes.css`) and BEM/scoped component stylesheets with **zero cascade override wars**.
- **Search & Indexing:** Dedicated Web Worker (`src/workers/search.worker.ts`) building in-memory `Map` indexes (`bySku`, `byBarcode`, `byLast6`, plus normalized name tokens) and a 120-entry LRU query cache off the main thread.
- **Offline Storage:** Versioned IndexedDB adapter (`SmouhaPickDB` v2 compatible) with staged atomic catalog updates, bounded chunked writes, and `navigator.storage.estimate()` / `persist()` diagnostics.
- **Barcode & QR Engine:** Locally bundled `JsBarcode@3.12.3` (Code 128) + locally bundled `qrcode-generator` (QR SVG/Canvas/DataURL), plus native `BarcodeDetector` with lazy-loaded local fallback for Pelican Mode.
- **Testing Suite:** Vitest (unit + bridge/storage integration tests) + Playwright (E2E + desktop/mobile visual regression).

### 5.2 Directory Structure (`smouha-pick-4.0/`)

```text
smouha-pick-4.0/
  index.html                  # Root HTML preserving <html lang="en" data-app="smouha-pick">
  package.json                # Locked dependencies & CI scripts
  package-lock.json           # Deterministic lockfile
  tsconfig.json               # Strict TypeScript config (noEmit for typecheck; Vite bundles dist/)
  vite.config.ts              # Build, worker, asset & version injection config
  vitest.config.ts            # Unit & integration test runner config
  playwright.config.ts        # Desktop & mobile E2E test config
  .nvmrc                      # Node 20+ LTS pin
  .gitignore                  # Excludes node_modules, dist, __pycache__, *.pyc, .env
  .env.example                # Safe placeholder template only (zero secrets)
  public/
    manifest.json             # PWA manifest
    _headers                  # Security & cache control headers
    data/
      products.json           # 42,852 validated products (strings & leading zeros preserved)
      warehouses.json         # 105 validated warehouses
      version.json            # Generated/synced from single version source (4.0.0 / Build 200)
    assets/img/               # Essential brand & PWA icons only
  src/
    main.ts                   # Application bootstrap & lifecycle orchestration
    app/
      state.ts                # Reactive, typed application state & store selectors
      events.ts               # Typed internal event bus
      shortcuts.ts            # Global warehouse keyboard & hardware scanner wedge controller
    domain/
      catalog/
        types.ts              # Product, Barcode, CatalogMeta types
        normalizer.ts         # String-preserving SKU/barcode/last6 normalizer
        image-resolver.ts     # EGY_{trimmed14}.JPG builder + live DMart image cache
        search-engine.ts      # Pure deterministic search priority & ranking engine
        updater.ts            # Atomic staged catalog refresh & integrity verifier
      warehouse/
        warehouse-store.ts    # 105-branch store, friendly/original formatter, switch invalidation
        deep-links.ts         # Dynamic Check in Dmart & browse URL builders
      inventory/
        live-stock-service.ts # Warehouse::SKU cache (30s TTL), monotonic token race guard
        stock-adjust.ts       # Safety-critical 1-5 cap, Ctrl+Y 20 boost, location/expiry resolver
        movements-service.ts  # Cursor pagination & branch-switch reload
      barcode/
        code128.ts            # JsBarcode Code 128 SVG/PNG exporter
        qr.ts                 # QR code SVG/DataURL generator
        pelican-scanner.ts    # Camera lifecycle, BarcodeDetector + lazy fallback
      cycle-count/
        cycle-parser.ts       # Cycle List, KPI, and W2W payload parsers (zero production seed)
        cycle-service.ts      # Batches, drafts, sorting, scanning, export, & isolated W2W state
      settings/
        settings-store.ts     # All 11 settings + legacy mobile flags + non-destructive migration
    services/
      bridge/
        dmart-bridge.ts       # Strict window.postMessage adapter for DMart Bridge v1.13.1
        bridge-types.ts       # Exact payload & response envelope contracts
      storage/
        indexeddb.ts          # SmouhaPickDB v2 adapter + atomic staging & quota diagnostics
        local-store.ts        # Backward-compatible localStorage wrapper (tm_*, smouhaPickSettings)
        cross-tab-sync.ts     # BroadcastChannel('smouha_pick_sync_v3') adapter
      pwa/
        network-state.ts      # 6-dimensional readiness tracker (Network, Catalog, SW, Bridge, Session, Freshness)
        sw-register.ts        # Service worker registration & safe update activation
    workers/
      search.worker.ts        # Off-main-thread catalog indexer & 120-entry LRU search worker
    components/
      header/                 # Top bar, brand mark, warehouse selector, Cycle Count badge, settings trigger
      search/                 # Search bar, suggestions dropdown, ABC/123 float, Team Rotator
      product/                # Central image stage, hover preview, zoom, barcode/QR stage, lower info strip
      dmart-live/             # Premium DMart Live operational control panel
      recent/                 # Right-hand Recent rail with live stock badges
      favorites/              # Lower Favorites section
      cycle-count/            # Cycle Count & W2W workspace view
      settings/               # Grouped Settings drawer & System Status diagnostics
      shared/                 # Toast manager, offline/session banners, SVG icon registry
    styles/
      tokens.css              # Single source of truth for all --sp-* design tokens
      themes.css              # Harmonized Light & Dark theme token mappings
      reset.css               # Minimal modern CSS reset
      layout.css              # Locked desktop layout grid & mobile-first responsive rules
      components/             # 1-to-1 modular component stylesheets (zero !important wars)
  tests/
    unit/                     # Vitest unit tests for all domain rules & parsers
    integration/              # Bridge contract, IndexedDB migration, & worker integration tests
    e2e/                      # Playwright desktop & mobile E2E + visual regression tests
  docs/                       # All 10 required architecture, parity, contract, and operations docs
```

---

## 6. Phase 2 Visual Design System & Locked Layout Map (`ui-ux-pro-max`)

### 6.1 Visual Personality & Color Strategy (Replacing the Old Pale-Blue Aqua Wash)
Per Section 3 of the Master Prompt and the locked screenshot reference:
- **What stays locked:** The exact spatial layout of the desktop screen (`Header` → `Search + Team RotatorCard` → `4-Zone Product Workspace: DMart Live Left | Product Image Center-Left | Barcode/QR Center-Right | Recent Rail Right` + `Bottom SKU / Barcode / Favorite Info Strip` → `Favorites Panel Below` → `Footer`) and **Talabat Orange (`#FF5A00`)** as the primary brand and interactive focus accent.
- **What is redesigned:** The legacy pale-blue/aqua background wash (`#B9DFF0` / `#C8EAF6`) is replaced with a **Warm Stone & Precision Slate** operational canvas inspired by Linear, Stripe Dashboard, and Vercel—engineered for 12-hour warehouse shifts with zero eye strain and `>= 4.5:1` / `7:1` WCAG AA/AAA contrast.

### 6.2 Single Token Source (`src/styles/tokens.css` & `themes.css`)

| Token Category | Token Name | Light Mode Value | Dark Mode Value | Role & Contrast Verification |
|---|---|---|---|---|
| **Brand Accent** | `--sp-accent` | `#FF5A00` | `#FF6B1A` | Talabat Orange primary CTA, active focus ring, brand bar |
| **Brand Hover / Deep** | `--sp-accent-hover` | `#E04F00` | `#FF853D` | Hover/active state for primary orange controls |
| **Brand Subtle Surface** | `--sp-accent-soft` | `#FFF4ED` | `rgba(255, 107, 26, 0.14)` | Tinted pill fill & subtle active highlight |
| **Page Canvas** | `--sp-bg-canvas` | `#F3F4F6` | `#0B0F17` | Quiet warm-neutral stone canvas (eliminates pale-blue wash) |
| **Workspace Well** | `--sp-bg-workspace` | `#EAECEF` | `#111827` | Main product workspace container surface |
| **Elevated Card** | `--sp-surface-card` | `#FFFFFF` | `#161F30` | Primary cards (Search shell, DMart Live, Recent rail, Favorites) |
| **Inset Data Pocket** | `--sp-surface-inset` | `#F8FAFC` | `#1E293B` | Recessed data wells (SKU/Barcode pills, Reserved/Price boxes, inputs) |
| **Text Primary** | `--sp-text-primary` | `#0F172A` | `#F8FAFC` | Primary ink (`15.4:1` contrast on white) |
| **Text Secondary** | `--sp-text-secondary` | `#475569` | `#94A3B8` | Secondary labels & metadata (`7.5:1` contrast) |
| **Text Muted** | `--sp-text-muted` | `#64748B` | `#64748B` | Micro-kickers & timestamps (`4.7:1` contrast) |
| **Border Hairline** | `--sp-border-subtle` | `#E2E8F0` | `#263248` | Default card & section 1px hairline border |
| **Border Strong** | `--sp-border-strong` | `#CBD5E1` | `#334155` | Interactive control & input border |
| **Semantic Live/Success** | `--sp-success` / `--sp-success-bg` | `#059669` / `#ECFDF5` | `#34D399` / `rgba(16, 185, 129, 0.14)` | Available stock hero well, `ON HAND` badge, live pulse dot |
| **Semantic Warning/Reserved**| `--sp-warning` / `--sp-warning-bg` | `#D97706` / `#FFFBEB` | `#FBBF24` / `rgba(245, 158, 11, 0.14)` | Reserved units card, stale cache warning |
| **Semantic Danger/Remove** | `--sp-danger` / `--sp-danger-bg` | `#DC2626` / `#FEF2F2` | `#F87171` / `rgba(239, 68, 68, 0.14)` | Stock removal confirm, zero-stock alert, destructive actions |

### 6.3 Typography, Spacing & Geometry System
- **UI Sans Stack (`--sp-font-sans`):** `'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Cairo', 'IBM Plex Sans Arabic', sans-serif` (locally bundled variable/subset WOFF2 in `public/assets/fonts/` + instant system fallback so offline mode and the extension Popup never call Google Fonts CDN).
- **Technical Monospace Stack (`--sp-font-mono`):** `'JetBrains Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace` with mandatory `font-variant-numeric: tabular-nums` on all SKUs, barcodes, stock quantities, prices, and timers (`CLS = 0`).
- **Spacing Rhythm:** Strict `4px` base grid (`4px`, `8px`, `12px`, `16px`, `20px`, `24px`, `32px`).
- **Radius Family:** 4 intentional tiers only: `--sp-radius-xs: 6px` (badges), `--sp-radius-sm: 10px` (buttons/inputs/inset pills), `--sp-radius-md: 14px` (inner cards/sub-panels), `--sp-radius-lg: 18px` (primary workspace containers & modals).

### 6.4 Locked Desktop Layout Map (Verified Against Uploaded Screenshot `IMG_20261130_094450_479.png`)

```text
+------------------------------------------------------------------------------------------------------------------+
| TOP HEADER (60px height, 3px top Talabat Orange accent bar, 1px bottom hairline)                                  |
| [talabat / Smouha Pick Brand]                         [Warehouse: Smouha DS 60 v] [Cycle Count (12)] [APK] [Gear] |
+------------------------------------------------------------------------------------------------------------------+
| SEARCH WORKSPACE CARD (--sp-surface-card, 16px padding)                                                          |
| [ (Q) 300724                                    [|||] [Cam] [X] ]   [ Smouha Team / Yaseen Sa (Rotator Card) ]   |
| 1 product found                                                                                                  |
+------------------------------------------------------------------------------------------------------------------+
| MAIN PRODUCT RESULT WORKSPACE (--sp-bg-workspace container, 16px padding)                                        |
| +--------------------+  +-----------------------------+  +-----------------------------+  +--------------------+ |
| | DMART LIVE CARD    |  | CENTRAL PRODUCT IMAGE STAGE |  | CENTRAL BARCODE / QR STAGE  |  | RECENT RAIL        | |
| | (Left: 236-248px)  |  | (Center-Left: ~260px)       |  | (Center-Right: flex 1)      |  | (Right: 256-272px) | |
| | [*] DMART LIVE     |  |                             |  |          +-------+          |  | RECENT       Clear | |
| |     [Free: 1 Unit] |  |     +-----------------+     |  |          |  QR / | (QR)     |  | [Img] Everyday.. 2 | |
| | +----------------+ |  |     |                 |     |  |          |  128  |          |  | [Img] K-secret.. 1 | |
| | |Available ONHAND| |  |     |  Product Image  |     |  |          +-------+          |  | [Img] Everyday 1496| |
| | | 2 Units        | |  |     |   (180x180px)   |     |  |   [ Br : 1  02503004370116] |  | [Img] Halo Org..57 | |
| | +----------------+ |  |     +-----------------+     |  |                             |  | [Img] Atyab Be..12 | |
| | [Reserved] [Price] |  |  Everyday Roastery Grilled  |  |                             |  | [Img] Fruit Re.. 2 | |
| | [1 Units ] [160  ] |  |  Halloumi Cheese & Tomato   |  |                             |  |                    | |
| | ADJUST   [1-5 unit]|  +-----------------------------+  +-----------------------------+  +--------------------+ |
| | [-] [   1   ] [+]  |                                                                                           |
| | [ Check in Dmart ] |  +--------------------------------------------------------------------------------------+ |
| | [Info] [Movements] |  | LOWER INFO STRIP:  [ SKU: 300724 ]   [ BARCODE: 02503004370116 | (DL) ]   [FAVORITE] | |
| +--------------------+  +--------------------------------------------------------------------------------------+ |
+------------------------------------------------------------------------------------------------------------------+
| FAVORITES PANEL (--sp-surface-card, below product workspace)                                                     |
| [*] Favorites                                                                                              Clear |
| [Img] Naturesta Sweet Chili Hot Sauce - Gluten Free -180 Gm (SKU 919671)                                         |
+------------------------------------------------------------------------------------------------------------------+
```

Look closely at the uploaded screenshot (`IMG_20261130_094450_479.png`):
- In the lower-left of the product workspace (directly below the DMart Live card / image row), the screenshot shows the **3 distinct lower info cards**:
  1. **`SKU`** (`300724`)
  2. **`BARCODE`** (`02503004370116` + Download button)
  3. **`FAVORITE`** (Star card)
- Under the barcode/QR itself sits the compact **`Br : 1  02503004370116`** pill (with the floating **`QR`** toggle badge at the top-right corner of the QR/barcode frame).
- In Smouha Pick 4.0, we will **faithfully preserve this exact spatial layout from your screenshot** while giving every card, badge, and control the clean `ui-ux-pro-max` surface hierarchy, typography, and zero-`!important` component CSS.

---

## 7. Suggestions, Architectural Enhancements & Open Questions for Your Review

Before we proceed from Phase 1/2 (Audit & Architecture Plan) into Phase 3–9 (Building the Greenfield Smouha Pick 4.0 codebase & Extension Popup redesign), please review the following 4 items and let us know your preference:

### 7.1 Wall-to-Wall (W2W) Live API Endpoint Verification (Sanitized HAR)
- **Current Fact:** As proven in our audit, the W2W backend BFF URL is not present in either `Smouha-Pick-build195.zip` or `d-mart-bridge-v1.13.1 (4).zip`.
- **Our Plan:** We will build the complete W2W UI, parser (`normalizeW2WTaskListPayload` / `hydrateW2WTaskDetail`), warehouse-scoped cache, and removes the fake `EMBEDDED_W2W_SEED` from production.
- **Question 1:** Do you currently have the exact Talabat Portal BFF URL path (or a sanitized DevTools Network HAR / JSON sample with `Authorization` and `Cookie` removed) for **W2W List** and **W2W Task Detail** so we can wire and activate the narrow additive patch in `content-smouha.js` and `background.js` right away, or should we keep live W2W in the honest **`BLOCKED — Awaiting Verified Endpoint`** state until you capture a sanitized request from the Portal?

### 7.2 Header APK Download Button (`downloads/Smouha-Pick.apk`)
- **Current Fact:** `index.html` links `#apkDownloadBtn` to `downloads/Smouha-Pick.apk`, which is absent from the archive (causing a 404).
- **Question 2:** Do you have an external URL where `Smouha-Pick.apk` is hosted on `ds60.vercel.app`, or should we hide/disable the header APK button automatically whenever the asset is not deployed (per Section 10 of the Master Prompt) so users never hit a broken link?

### 7.3 Locked Screenshot Layout vs. Earlier Conversation Tweaks
- **Current Fact:** Your Master Prompt locks the uploaded screenshot (`IMG_20261130_094450_479.png`) as the authoritative desktop layout reference—where `Br : 1` is under the QR/Barcode, and the 3 lower info cards (`SKU`, `BARCODE` + download icon, `FAVORITE`) sit in the lower information strip.
- **Question 3:** Confirming that you want us to follow **the Master Prompt and the uploaded screenshot layout 100%** (discarding the earlier ad-hoc tweaks from Build 188), with the `Info` and `Movements` entry points cleanly accessible on the DMart Live card?

### 7.4 Extension Popup v1.13.1 Visual Redesign (Offline-First Font & Theme Match)
- **Current Fact:** `popup.html` in `d-mart-bridge-v1.13.1 (4).zip` loads `Inter` from `https://fonts.googleapis.com` and uses a dark `#0c1015` inline style sheet.
- **Our Plan:** We will redesign `popup.html` (and an optional local `popup.css`) to match Smouha Pick 4.0's new `ui-ux-pro-max` design system and Talabat Orange accent, remove the remote Google Fonts dependency so it works 100% offline, and preserve every single DOM ID (`extVerPill`, `dotBridge`, `whList`, `lockBtn`, `logBox`, etc.) while keeping `popup.js` and all frozen Core files byte-for-byte identical to their baseline SHA-256 hashes.


---

## Implementation Addendum (2026-11-30) — Phases 3–9 Executed

1. **W2W Status Updated from Blocked to Implemented & Verified:** Using the user-supplied sanitized Portal HAR (`W2W_CYCLE_SANITIZED.har`), all four read-only GET route families (`/cycle-count-w2w/list`, `/cycle-count-w2w/{taskId}/sku/list`, `/cycle-count-w2w/{taskId}/locations/list`, `/cycle-count-w2w/{taskId}/recounts/list`) and both discrepancy filters (`location_level`, `total_stock`) are now wired end-to-end through the authenticated extension BFF fast path (`content-smouha.js` -> `background.js`).
2. **Invalid `/jobs/{jobId}` Endpoint Excluded:** Confirmed HTTP 404 (`{"message":"not found"}`) across all 4 captured attempts in the HAR; excluded from both extension and website runtime.
3. **`Test` Task Provenance & Production Seed Removal:** Confirmed `reference_name: "Test"` (`reference_code: 787491`) is a valid live Portal task and displays with `live` provenance. `EMBEDDED_W2W_SEED` has been completely removed from production runtime modules (`src/cycleCountParse.ts`, `src/cycleCount.ts`) and moved exclusively to `tests/fixtures/w2w-seed.fixture.ts`.
4. **CSS Cascade Elimination:** Replaced 9 legacy stylesheets (`12,133` lines, `1,319` `!important` declarations) with 5 modular stylesheets in `src/styles/` containing only `5` state/accessibility `!important` declarations (`[hidden]` and `prefers-reduced-motion`).

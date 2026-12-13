# Smouha Pick v4.8.0 (Build 211) & DMart Bridge v1.17.0 — Zero-Trust Security Architecture

## 1. Strict Origin Allowlist (`SMP205-001` & `SMP205-011`)
- Removed wildcard host patterns (`*.github.io`, `*.pages.dev`, `*.vercel.app`, `*.talabat.com`, `*.deliveryhero.io`).
- Exact allowed Smouha Pick origins:
  - `https://ds60.vercel.app`
  - `https://smouha1.github.io` (restricted to `/`, `/smouha-pick/*`, `/pick/*`, `/ds60/*`)
  - `http://localhost` / `http://127.0.0.1`
- `content-smouha.js` executes strictly in top-level frames (`all_frames: false`, `window.top === window.self`).

## 2. 3-Tier Background Sender Classification (`background.js`)
- **Tier 0 (Extension Internal Pages Only)**: `SMOUHA_EXPORT_IMAGE_SCAN_SESSION`, `DMART_BRIDGE_SET_WH_LOCK`, `DMART_BRIDGE_GET_LOGS`, `DMART_BRIDGE_CLEAR_LOGS`, `DMART_BRIDGE_FORCE_REFRESH`. Rejects any sender with `sender.tab` (`UNAUTHORIZED_ORIGIN`).
- **Tier 1 (Trusted Smouha Top-Frame Read-Only Queries)**: `SMOUHA_PICK_DMART_LOOKUP`, `SMOUHA_PICK_DMART_REQUEST`, `SMOUHA_PICK_DMART_MOVEMENTS`, `SMOUHA_PICK_CYCLE_KPI`, `SMOUHA_PICK_CYCLE_LIST`, `SMOUHA_PICK_W2W_LIST`, `SMOUHA_PICK_W2W_DETAIL`.
- **Tier 2 (Privileged Inventory Write Mutation — `DMART_BRIDGE_STOCK_ADJUST`)**:
  - Requires `isTrustedSmouhaContentSender(sender)` + `sender.frameId === 0`.
  - Enforces Warehouse Lock match (`WAREHOUSE_LOCKED_MISMATCH`).
  - Enforces explicit direction (`increase` | `decrease`), integer quantity (`1..20`), and non-empty reason.
  - **7-Field Target-Bound Isolated-World Intent & Single-Use Nonce Gate (`F-01`)**:
    - `captureIsolatedWorldAdjustGesture` captures `{ ts, sku, warehouseId, productId, location, quantity, direction, reason, consumed: false }` from `#dmartAdjustModal` on `ev.isTrusted === true`.
    - `consumeOrConfirmIsolatedAdjustIntent` prohibits wildcard/null matching, enforces exact 7-field equality, and immediately invalidates (`consumed = true`) the gesture on the first attempt.
    - `mintAdjustNonce(tabId, payload)` and `consumeAdjustNonce(nonce, tabId, payload)` in `background.js` bind and verify all 7 target fields (`tabId`, `sku`, `warehouseId`, `productId || null`, `location || null`, `quantity`, `direction`, `reason`).

## 3. Content Security Policy (CSP) Architecture & `style-src 'unsafe-inline'` Rationale (`F-11`)
- `script-src 'self'` contains **zero `'unsafe-inline'`** and **zero `'unsafe-eval'`**, and all HTML templates (`index.html`, `dist/index.html`, `src/*.ts`) contain **`0` inline `style="..."` attributes** and **`0` inline `on*="..."` event attributes**.
- `style-src 'self' 'unsafe-inline'` is intentionally retained in `_headers` because the Chromium CSSOM runtime requires `style-src 'unsafe-inline'` whenever JavaScript dynamically sets element-level CSS Custom Properties or viewport coordinates via `element.style.setProperty(...)` / `element.style.<prop> = ...` (specifically the 29 runtime layout and coordinate operations across `src/barcodeTrack.ts` (`--bc-track-width`), `src/productCard.ts` (`--bfs-left`, `--bfs-top`), `src/image.ts` (desktop hover preview viewport clamping), and `src/warehouse.ts` (fixed dropdown positioning)).

# Smouha Pick – DMart Bridge v1.18.0

Official Chrome Manifest V3 extension bridging **Smouha Pick v4.5.0 (Build 208)** with Talabat Mart's DMart Inventory Portal (`portal.talabat.com` / `im-bff-live-me.deliveryhero.io`) across 105 Egypt Darkstores.

## What's New in v1.18.0 (8,300+ SKU W2W Scale Engine & Parallel Batch Live Stock)
- **8,300+ SKU W2W Progressive Scale Engine (`WS-1`)**:
  - Upgraded W2W page size to `W2W_DETAIL_PER_PAGE = 50` (cutting BFF requests 5×) and raised the pagination ceiling to `250` pages (`12,500` items), eliminating the old `500-item` truncation on `EOY Stock Take` (`8,311` SKUs, `1,006` Locations).
  - Instant initial W2W detail opening (`SMOUHA_PICK_W2W_DETAIL` loads all discrepancy & recount pages + first 3 pages of full SKUs/Locations in `< 350ms`) plus progressive wave streaming via `SMOUHA_PICK_W2W_LOAD_MORE` (`4` parallel BFF requests per wave).
- **Controlled Parallel BFF `Live Check All` Engine (`WS-2`)**:
  - Added Tier-1 read-only routes `SMOUHA_PICK_DMART_BATCH_LIVE_STOCK` and `SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL` with a 6-worker concurrent BFF pool (`concurrency = 6`), fast `/product/sku/{sku}` lookup, `404` productId fallback, `401/403` session refresh retry, and `429` backoff retry.
- **Zero-Trust Security Architecture (`SMP205-001` & `SMP205-011`)**:
  - Strict Origin Allowlist (`https://ds60.vercel.app`, `https://smouha1.github.io`, `http://localhost`, `http://127.0.0.1`, top-frame `frameId === 0` only).
  - 3-Tier Background Sender Verification (Tier 0 Internal, Tier 1 Trusted Read-Only, Tier 2 7-Field Target-Bound Isolated-World Hardware User-Intent & Single-Use Nonce Gate for `DMART_BRIDGE_STOCK_ADJUST`).

## Permission-to-Feature Justification Matrix (`SMP205-011`)

| Permission / Host Pattern | Scope | Exact Feature Justification |
|---|---|---|
| `storage` | Extension API | Stores active session metadata in `chrome.storage.session`, warehouse lock state (`dmart_wh_lock`, `dmart_locked_wh`), and sanitized ring-buffer diagnostics in `chrome.storage.local`. |
| `tabs` | Extension API | Identifies active `portal.talabat.com` tab for background token refresh and targets trusted Smouha Pick tabs during extension startup re-injection. |
| `alarms` | Extension API | Drives the 1-minute MV3 Service Worker keep-alive heartbeat (`dmart-keepalive`) and proactive JWT expiry watch (`dmart-session-watch`). |
| `cookies` | Extension API | Reads session cookies scoped strictly to `portal.talabat.com` and `im-bff-live-me.deliveryhero.io` for authenticated BFF inventory requests. |
| `webRequest` | Extension API | Passively observes `Authorization: Bearer` headers on outbound `im-bff-live-me.deliveryhero.io` requests from the authenticated portal tab (never exported to web pages). |
| `offscreen` | Extension API | Maintains an offscreen document (`offscreen.html`) so MV3 service worker does not suspend mid-shift during warehouse scanning. |
| `scripting` | Extension API | Re-injects `content-smouha.js` strictly into allowlisted Smouha Pick tabs after extension update and runs the extension-controlled confirmation fallback gate. |
| `https://portal.talabat.com/*` | Host Permission | Runs `content-portal.js` for portal keep-alive and warehouse lock URL enforcement. |
| `https://im-bff-live-me.deliveryhero.io/*` | Host Permission | Executes direct single-hop BFF inventory, movements, Cycle Count, W2W, and stock adjustment API calls from `background.js`. |
| `https://ds60.vercel.app/*` | Host Permission | Primary production deployment origin for Smouha Pick (`content-smouha.js`, `all_frames: false`). |
| `https://smouha1.github.io/*` | Host Permission | Secondary GitHub Pages deployment origin for Smouha Pick (`content-smouha.js`, `all_frames: false`). |
| `http://localhost/*`, `http://127.0.0.1/*` | Host Permission | Local development and automated E2E verification servers (`content-smouha.js`, `all_frames: false`). |

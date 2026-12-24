# Smouha Pick v4.8.0 (Build 211) — DMart Bridge Integration Contract (`v1.17.0`)

## 1. Root Detection & DOM Markers
- Website root element always declares `<html lang="en" data-app="smouha-pick">`.
- `content-smouha.js` sets `data-dmart-bridge="1"`, `data-dmart-bridge-version="1.17.0"`, and `data-dmart-session="1|0"` on `document.documentElement`.
- All page-to-extension messages use `window.postMessage(payload, window.location.origin)` and receive responses with `source: "smouha-dmart-bridge"` and matching `requestId`.

## 2. Complete Page ↔ Content Script ↔ Background Message Matrix

| Page Request `type` | Background Operation `type` | Page Response `type` | Security Tier & Purpose |
|---|---|---|---|
| `SMOUHA_PICK_DMART_BRIDGE_PING` | `DMART_BRIDGE_STATUS` | `SMOUHA_PICK_DMART_BRIDGE_READY` + `SMOUHA_PICK_DMART_BRIDGE_STATUS` | Readiness & session health handshake |
| `SMOUHA_PICK_DMART_LOOKUP` | `SMOUHA_PICK_DMART_LOOKUP` | `SMOUHA_PICK_DMART_LOOKUP_RESPONSE` | Tier 1 — Product metadata & image lookup |
| `SMOUHA_PICK_DMART_REQUEST` | `SMOUHA_PICK_DMART_REQUEST` | `SMOUHA_PICK_DMART_RESPONSE` | Tier 1 — Live stock, reserved qty, price & shelf locations |
| `SMOUHA_PICK_DMART_STOCK_ADJUST` | `DMART_BRIDGE_PREPARE_ADJUST_NONCE` $\rightarrow$ `DMART_BRIDGE_STOCK_ADJUST` | `SMOUHA_PICK_DMART_STOCK_ADJUST_RESPONSE` | Tier 2 — 7-Field Target-Bound Isolated-World Intent Gate + Single-Use Nonce (`1–5` default cap, `Ctrl+Y` up to `20`) |
| `SMOUHA_PICK_DMART_MOVEMENTS` | `SMOUHA_PICK_DMART_MOVEMENTS` | `SMOUHA_PICK_DMART_MOVEMENTS_RESPONSE` | Tier 1 — Product stock movement history |
| `SMOUHA_PICK_CYCLE_LIST` | `SMOUHA_PICK_CYCLE_LIST` | `SMOUHA_PICK_CYCLE_LIST_RESPONSE` | Tier 1 — Cycle Count batches list (`/v3/.../cycle-count/list`) |
| `SMOUHA_PICK_CYCLE_KPI` | `SMOUHA_PICK_CYCLE_KPI` | `SMOUHA_PICK_CYCLE_KPI_RESPONSE` | Tier 1 — Cycle Count KPIs (`/v1/.../cycle-count/kpi`) |
| `SMOUHA_PICK_W2W_LIST` | `SMOUHA_PICK_W2W_LIST` | `SMOUHA_PICK_W2W_LIST_RESPONSE` | Tier 1 — Read-only Wall-to-Wall task list across all pages (`/v3/.../cycle-count-w2w/list`) |
| `SMOUHA_PICK_W2W_DETAIL` | `SMOUHA_PICK_W2W_DETAIL` | `SMOUHA_PICK_W2W_DETAIL_RESPONSE` | Tier 1 — Direct BFF fast-path read-only task detail (`/sku/list`, `/locations/list`, `/recounts/list`) |

## 3. 7-Tuple Target-Bound Isolated-World Intent Gate (`F-01`)
1. When `#dmartAdjustModal` opens in `src/dmartAdjust.ts` (`openAdjustConfirm`), it stamps `data-adj-sku`, `data-adj-warehouse-id`, `data-adj-product-id`, `data-adj-direction`, and `data-adj-location` onto `#dmartAdjustModal`, and renders `#dmartAdjConfirmBtn`.
2. `content-smouha.js` (`captureIsolatedWorldAdjustGesture`) listens in the extension's isolated world for a hardware-trusted click (`ev.isTrusted === true`) on `#dmartAdjConfirmBtn` (or `Enter` key inside `#dmartAdjustModal` when `#dmartReasonMenu` is hidden) and captures the complete 7-tuple:
   `{ ts, sku, warehouseId, productId, location, quantity, direction, reason, consumed: false }`.
3. `consumeOrConfirmIsolatedAdjustIntent(data)` requires **100% exact equality** across all 7 target fields (`sku`, `warehouseId`, `direction`, `quantity`, `reason`, `productId || null`, `location || null`) with **zero wildcard matching** and marks `lastTrustedAdjustIntent.consumed = true` on the first attempt so a failed mismatch cannot be probed repeatedly.
4. `background.js` (`mintAdjustNonce` & `consumeAdjustNonce`) cryptographically binds the single-use `adjustNonce` (`15s` TTL) to `tabId` and all 7 target fields (`sku`, `warehouseId`, `productId`, `location`, `quantity`, `direction`, `reason`).

## 4. Security Guardrails
- `SMOUHA_EXPORT_IMAGE_SCAN_SESSION` is strictly Tier 0 (internal extension pages only) and is never called or exposed by the website (`T-13`, `T-64`, `T-69`).
- No bearer tokens, cookies, or CSRF values are ever stored in website state, `localStorage`, `IndexedDB`, or logs.

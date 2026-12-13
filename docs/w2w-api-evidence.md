# Smouha Pick 4.0 — Wall-to-Wall (W2W) HAR-Verified API Evidence & Read-Only Contract

**Capture Date:** 2026-11-30  
**Sanitized Evidence Source:** `tests/fixtures/W2W_CYCLE_SANITIZED.har` (18 entries; all CSRF, Authorization, Cookie headers and personal emails redacted)  
**Operational Mode:** Strictly Read-Only Display (`GET` only; zero write/recount/approve/adjust mutations)

## 1. Verified Read-Only BFF Endpoints (`https://im-bff-live-me.deliveryhero.io`)

| # | Route Template | Method | Status | Observed Pagination | Purpose |
|---|---|---|---|---|---|
| 1 | `/v3/entity/HF_EG/warehouse/{warehouseId}/cycle-count-w2w/list?page={page}&per_page={perPage}` | `GET` | `200 OK` | `page=1, per_page=5, total_items=1, total_pages=1` | Full W2W task list across all pages (`fetchAllW2WPages`) |
| 2 | `/v3/entity/HF_EG/warehouse/{warehouseId}/cycle-count-w2w/{taskId}/sku/list?page={page}&per_page={perPage}[&discrepancy_type={filter}]` | `GET` | `200 OK` | `page=1, per_page=10, total_items=19, total_pages=2` | Paginated task SKU list + verified `location_level` & `total_stock` filters |
| 3 | `/v3/entity/HF_EG/warehouse/{warehouseId}/cycle-count-w2w/{taskId}/locations/list?page={page}&per_page={perPage}` | `GET` | `200 OK` | `page=1, per_page=10, total_items=5, total_pages=1` | Paginated shelf location breakdown & nested SKUs |
| 4 | `/v3/entity/HF_EG/warehouse/{warehouseId}/cycle-count-w2w/{taskId}/recounts/list?page={page}&per_page={perPage}` | `GET` | `200 OK` | `page=1, per_page=10, total_items=1, total_pages=1` | Paginated recount history & nested product counts |
| 5 | `/v3/entity/HF_EG/warehouse/{warehouseId}/cycle-count-w2w/{taskId}/jobs/{jobId}` | `GET` | `404 Not Found` | `{"message":"not found"}` (4 attempts in HAR) | **EXCLUDED — Never called by extension or website** |

## 2. Direct Extension BFF Fast Path on Eye (`👁 View Details`) Click

1. User clicks **`👁 View Details`** (`[data-w2w-eye]`) on any W2W task row/card.
2. Website increments monotonic sequence guard `w2wDetailRequestSeq` (preventing stale responses across task or branch switches) and posts `SMOUHA_PICK_W2W_DETAIL` via `window.postMessage(payload, window.location.origin)`.
3. `content-smouha.js` validates `event.source === window` and duplicate `requestId` guard, then relays `SMOUHA_PICK_W2W_DETAIL` to `background.js`.
4. `background.js` (`handleW2WDetail`) reuses `ensureAuthenticatedSession` and `bffFetchCycle` with bounded concurrency (`2`) via `fetchAllW2WPages` to fetch all pages of `/sku/list`, `/locations/list`, `/recounts/list`, plus both verified discrepancy filters (`discrepancy_type=location_level` and `discrepancy_type=total_stock`), caching under `${warehouseId}::w2w_detail::${taskId}`.
5. Website normalizes the response via `normalizeW2WDetailAggregate`:
   - Preserves leading zeros on all barcodes (e.g., `"06224008668671"` and JSON-serialized `'["06224011113373"]'`).
   - Renders a local scannable QR code for every product barcode (or `"No barcode available"` when missing—never encoding SKU as a fallback QR).
   - Preserves all API quantity fields (`qty`, `counted`, `recount_qty`, `im_recount_qty`, `im_recount`, `total_stock`, `recounted`, `discrepancy_value`, `discrepancy_text`, `damaged_items`, `expired_items`, `other_notes`) with `null` formatted as `—` (never collapsed into `0`).

# Smouha Pick 4.0 — Data Contracts & Storage Migration Specification

## 1. Authoritative Datasets
- **`data/products.json` (`42,852` records):** Tuple format `[name: string, sku: string, barcodeRaw: string]`. All SKU and barcode strings preserve leading zeros verbatim (`T-01`).
- **`data/warehouses.json` (`105` records):** Array of `{ name: string, id: string }`. Byte-for-byte identical to extension `warehouses.json` (`T-02`).
- **`data/version.json`:** Single release source of truth (`"version": "4.0.0"`, `"build": 200`, `"cacheName": "smouha-pick-shell-v4.0.0-b200"`).

## 2. Backward-Compatible Storage Keys Preserved
- `IndexedDB`: `SmouhaPickDB` (v2) with `products` (`keyPath: 'sku'`, indexes: `barcode`, `name`, `last6`) and `meta`.
- `localStorage`: `smouhaPickSettings`, `tm_theme`, `tm_recent_searches`, `tm_favorites`, `tm_recent_last_available`, `selectedWarehouse`, `smouha_last_sku`, `smouha_fmt_switch_pos`, `smouha_rb_mobile_on`, `smouha_dmart_popup_mobile_on`, `smouha_dmart_product_cache_v1`, `smouha_dmart_image_cache_v1`, `smouha_cycle_drafts_v1`, `smouha_cycle_snapshot_v1_${warehouseId}`.

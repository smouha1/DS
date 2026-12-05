# Smouha Pick v4.9.0 (Build 212) — UI/DOM Hook Contract Registry & Zero-Obstacle Redesign Guide

## 1. Architectural Purpose

This document codifies the **immutable DOM ID, `data-*` attribute, design token, and single-owner stylesheet contracts** across the 32 TypeScript modules in `src/`. Because all inline `style="..."` template attributes and JavaScript `.style.setProperty(..., 'important')` overrides have been eliminated in Build 212 (`WS-01`), any future full-site UI/UX redesign or layout transformation can be executed **100% inside `src/styles/*.css`** without touching TypeScript business logic or breaking automated unit/E2E tests.

---

## 2. Immutable DOM ID & Data-Attribute Hook Table

Every controller in `src/*.ts` binds strictly to the following DOM IDs and `data-*` attributes. Preserve these hooks verbatim during any visual or structural redesign:

| Hook Selector / Attribute | Owner Module(s) | Functional Role & Lifecycle Contract |
| :--- | :--- | :--- |
| `#searchInput` | `src/app.ts`, `src/appSettingsQuick.ts`, `src/mobileKbToggle.ts` | Primary SKU / 6-digit barcode / product name combobox input (`inputmode="numeric"` default, toggled by `#abcToggleBtn`). |
| `#suggestionsBox` | `src/app.ts`, `src/searchSuggestions.ts` | 6-tier live search suggestions container (`role="listbox"`), populated with `.suggestion-item[data-idx]`. |
| `#resultArea` | `src/app.ts`, `src/productCard.ts` | Primary mount container for `.product-card` or `.empty-state`. |
| `#prodImgWrap` | `src/productCard.ts`, `src/image.ts` | Product image frame container supporting hover preview (`620x680px` desktop) and click-to-zoom lightbox. |
| `#prodImg` | `src/productCard.ts`, `src/image.ts` | Primary product `<img>` element (`data-fallbacks` pipe-delimited fallback queue, hydrated by `smouha:dmart-image`). |
| `#prodImgSkeleton` | `src/productCard.ts` | Shimmer skeleton placeholder shown while `#prodImg` is loading. |
| `#c128-0` | `src/productCard.ts`, `src/barcode.ts` | Primary SVG mount target for Product Card `Code128` or `QR` rendering inside `.barcode-128-wrap`. |
| `#skuField` | `src/productCard.ts`, `src/app.ts` | Click-to-copy SKU pill (`SKU : <value>`) mounted inside `.barcode-numbers-list` directly below `Br : 1`. |
| `#favBtn` | `src/productCard.ts`, `src/app.ts` | Favorite toggle pill button (`Add to Favorites` / `Saved in Favorites`) mounted under `.product-name-under-img`. |
| `#dmartLiveCard` | `src/productCard.ts`, `src/dmartLive.ts`, `src/dmartAdjust.ts` | Live stock card root (`[data-sku]`, `[data-live="available"]`, `[data-live="reserved"]`, `[data-live="price"]`, `[data-live="status"]`). |
| `#dmartAdjustModal` | `src/dmartAdjust.ts` | Razor-sharp Stock Adjust confirmation modal (`#dmartReasonCustom`, `#dmartReasonTrigger`, `#dmartReasonMenu`, `#dmartAdjQtyInput`). |
| `#warehouseSelectorMount` | `src/app.ts`, `src/warehouse.ts` | Header mount slot for `#warehouseSelector`, `.wh-selector-btn`, `#whBridgeDot[data-bridge-state]`, and `.wh-dropdown`. |
| `#whBridgeDot` | `src/warehouse.ts`, `src/dmartLive.ts` | Live Bridge & Talabat session indicator dot (`data-bridge-state="online" \| "auth-warn" \| "offline"`). |
| `#cycleWorkspace` | `src/cycleCount.ts`, `src/cycleCountView.ts`, `src/cycleCountShelf.ts` | Cycle Count & Read-Only Wall-to-Wall (W2W) workspace root (`#cycItemsList`, `#cycItemScanInput`, `[data-item-filter]`, `[data-w2w-tab]`). |
| `#settingsBackdrop` / `#settingsPanel` | `src/settings.ts` | Settings drawer backdrop and content panel (`[data-key]` switches, `#settingsDevInfo`, `#settingsForceUpdate`). |
| `#choiceModal` | `src/app.ts`, `src/searchSuggestions.ts` | Disambiguation modal when a 6-digit barcode suffix matches multiple SKUs (`.choice-item[data-idx]`). |
| `#teamModal` | `src/app.ts`, `src/searchSuggestions.ts` | Team credits modal and source DOM for `#teamRotator` phrases. |
| `#zoomBackdrop` | `src/image.ts` | Full-screen high-contrast image and barcode zoom overlay (`#zoomImg`, `#zoomClose`). |
| `#scanBackdrop` | `src/smartScan.ts` | Pelican Mode camera barcode/OCR scanner modal (`#scanVideo`, `#scanFileInput`, `#scanClose`). |
| `#toastContainer` | `src/utils.ts`, `src/app.ts` | Non-blocking toast notification stack (`role="status"`, `aria-live="polite"`). |

---

## 3. Design Token & Theme Override Architecture (`src/styles/tokens.css` & `src/styles/themes.css`)

All visual surfaces, recessed pockets, typography, borders, radii, shadows, and elevation layers are governed by CSS Custom Properties declared on `:root` in `src/styles/tokens.css` and overridden for dark mode on `[data-theme="dark"]` in `src/styles/themes.css`:

- **3-Layer Surface Hierarchy**:
  - `--sp-canvas` (`#E2E8F0` light / `#0B0F17` dark): Page background (`body`).
  - `--sp-surface-1` (`#FFFFFF` light / `#111827` dark): Elevated primary cards (`.product-card`, `.dmart-live-card`, `.product-recent-col`, `.w2w-section-card`, `.dmart-adjust-modal-card`).
  - `--sp-surface-2` (`#EEF2F7` light / `#1E293B` dark): Recessed inner pockets (`.search-input-shell`, `.product-image-wrap`, `.barcode-number-item`, `.dmart-live-sec`, `.w2w-loc-subcard`).
- **Brand & Semantic Status Tokens**:
  - `--sp-brand` / `--sp-accent` (`#FF5A00`), `--sp-accent-soft` (`#FFF3EC`), `--sp-accent-ink` (`#C2410C`).
  - `--sp-emerald` (`#10B981`), `--sp-amber` (`#F59E0B`), `--sp-crimson` (`#EF4444`).
- **Typography Tokens**:
  - `--sp-font-sans`: `'Plus Jakarta Sans', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Noto Sans Arabic', 'Cairo', sans-serif`.
  - `--sp-font-mono`: `'JetBrains Mono', 'Fira Code', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace` (with `font-variant-numeric: tabular-nums`).
- **Dynamic Layout Custom Properties**:
  - `--bc-track-width`: Set on `.barcode-block-128` and `.barcode-numbers-list` by `src/barcodeTrack.ts` (`syncBarcodeTrackWidth()`) so CSS controls barcode pill widths without inline `.style.width`.
  - `--bfs-left`, `--bfs-top`: Set on `#barcodeFormatSwitch.is-floating.is-custom-pos` by `src/productCard.ts` when dragged to a custom viewport position.

---

## 4. Single-Owner Stylesheet Map (`src/styles/main.css`)

`src/styles/main.css` imports 12 single-responsibility stylesheets in deterministic cascade order:

1. `tokens.css`: `:root` CSS Custom Properties (surfaces, brand palette, typography, radii, shadows, z-index scale).
2. `reset.css`: Box-sizing reset, font smoothing (`-webkit-font-smoothing: antialiased`), `[hidden] { display: none !important; }`, and base element defaults.
3. `layout.css`: Sticky top `.app-header` (`3px` Talabat orange top border), `#warehouseSelector`, `#whBridgeDot`, `<main>` container grid, and `.app-footer`.
4. `search.css`: `.search-section`, `.search-input-shell`, `#searchInput`, `#suggestionsBox`, `.team-rotator`, and `.quick-access-grid`.
5. `workspace.css`: `.product-card` 4-column desktop layout (`.product-live-col` `254px–266px`, `.product-image-col`, `.product-barcodes-col`, `.product-recent-col` `274px–286px`), `#skuField` under `Br : 1`, `#favBtn` under product name, and `#barcodeFormatSwitch`.
6. `dmart-live.css`: `#dmartLiveCard.dmart-live-v3`, `#FFF7ED` Available Stock hero pocket, `#10B981` live dot, in-flight shimmer skeleton (`.is-adjusting-skeleton`), and celebration pulse animations.
7. `stock-adjust.css`: Razor-sharp `#dmartAdjustModal` (no transform blur), `.dmart-adj-controls-card`, `.dmart-adj-stepper-box`, and `.dmart-reason-custom` dropdown menu.
8. `activity-modal.css`: Product Info & Stock Movements History modal tabs, timeline cards, and audit tables.
9. `cycle-w2w.css`: Cycle Count & Read-Only Wall-to-Wall (W2W) cards, KPI banners, shelf QR modal, and semantic `.w2w-*` detail classes.
10. `modals-settings.css`: Settings drawer (`#settingsBackdrop`, `#settingsPanel`), Pelican Mode camera scanner (`#scanBackdrop`), choice modal, team modal, and zoom lightbox.
11. `components.css`: Reusable buttons, pills, badges, toasts, and skeleton width utilities (`.skel-line--w60`, `.skel-line--w35`, `.skel-line--w80`, `.skel-line--w50`).
12. `themes.css`: Complete `[data-theme="dark"]` token overrides and high-contrast warehouse floor dark mode adjustments.

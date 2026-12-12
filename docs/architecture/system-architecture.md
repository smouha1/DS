# Smouha Pick 4.0 — System Architecture

- **Single Authoritative Source (`src/*.ts`):** All 25 application modules and domain contracts live in `src/` and compile deterministically via `node tools/build.mjs` into `dist/` and `assets/js/`.
- **Offline-First Atomic Catalog:** `IndexedDB` (`SmouhaPickDB`) stores all 42,852 products while `sw.js` precaches the app shell under version-coupled cache `smouha-pick-shell-v4.0.0-b200`.
- **DMart Bridge Boundary:** All live stock, movements, Cycle Count, and read-only Wall-to-Wall BFF operations route strictly through `window.postMessage` -> `content-smouha.js` -> `background.js`.

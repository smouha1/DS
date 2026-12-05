# Smouha Pick 4.0 — Cleanup & Architectural Disposition Decisions

1. **Retired 9 Legacy Cascade Stylesheets (`324 KB`, `1,319` `!important` rules):** Replaced with 5 modular stylesheets in `src/styles/` (`tokens.css`, `themes.css`, `reset.css`, `layout.css`, `components.css`) bundled into `assets/css/smouha-pick-4.css` with only `5` state/accessibility `!important` rules (`[hidden]` and `prefers-reduced-motion`).
2. **Eliminated Dual JS/TS Source Drift:** Unified all 25 modules into a single authoritative `src/*.ts` TypeScript tree compiled by `tools/build.mjs` into `assets/js/*.js` and `dist/`.
3. **Removed `EMBEDDED_W2W_SEED` from Production Runtime:** Moved exclusively to `tests/fixtures/w2w-seed.fixture.ts`. Production W2W uses live BFF responses or timestamped cached snapshots only.
4. **Excluded Unused Legacy Background Images (`594 KB`):** Excluded unreferenced `bg-hero.jpg`, `bg-hero.webp`, `bg-landscape.png`, `bg-landscape.webp`, and `talabat-logo-header.png` from production `dist/`, keeping all 10 active PWA/favicon/brand icons (`103 KB`).
5. **Purged Python Bytecode (`__pycache__/*.pyc`):** Retained developer utilities in `tools/` outside `dist/` and excluded `.pyc` via `.gitignore`.

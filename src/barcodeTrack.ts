/* ============================================================================
   barcodeTrack.ts — Barcode Track Width Synchronization & ResizeObserver Hygiene
   ----------------------------------------------------------------------------
   Extracted from app.ts in Phase 1 (Build 203 Code Hygiene).
   - Synchronizes `--bc-track-width` on `.barcode-block-128` and `.barcode-numbers-list`
     with the rendered `.barcode-128-wrap` width.
   - Toggles `.is-qr-mode` and `.is-128-mode` on `.barcode-block-128`.
   - Enforces disconnect-before-reobserve on the shared ResizeObserver and
     coalesces resize callbacks via requestAnimationFrame.
   - Exposes `disconnectBarcodeTrackObserver()` so clearing or replacing the
     product card immediately releases the observed DOM node.
   ============================================================================ */

let barcodeTrackObserver: ResizeObserver | null = null;
let barcodeTrackRafId = 0;

export function syncBarcodeTrackWidth(): void {
  try {
    const block = document.querySelector('.barcode-block-128') as HTMLElement | null;
    if (!block) return;
    const wrap = block.querySelector('.barcode-128-wrap') as HTMLElement | null;
    const list = block.querySelector('.barcode-numbers-list') as HTMLElement | null;
    if (!wrap || !list) return;
    const isQr = wrap.classList.contains('is-qr');
    block.classList.toggle('is-qr-mode', isQr);
    block.classList.toggle('is-128-mode', !isQr);
    const rectW = Math.round(wrap.getBoundingClientRect().width);
    if (rectW > 0) {
      const px = rectW + 'px';
      block.style.setProperty('--bc-track-width', px);
      list.style.setProperty('--bc-track-width', px);
    }
  } catch (_e) { /* ignore */ }
}

export function disconnectBarcodeTrackObserver(): void {
  if (barcodeTrackRafId) {
    cancelAnimationFrame(barcodeTrackRafId);
    barcodeTrackRafId = 0;
  }
  if (barcodeTrackObserver) {
    try { barcodeTrackObserver.disconnect(); } catch (_e) { /* ignore */ }
    barcodeTrackObserver = null;
  }
}

export function observeBarcodeWrapWidth(wrap: Element | null): void {
  try {
    if (barcodeTrackObserver) {
      barcodeTrackObserver.disconnect();
      barcodeTrackObserver = null;
    }
    if (barcodeTrackRafId) {
      cancelAnimationFrame(barcodeTrackRafId);
      barcodeTrackRafId = 0;
    }
    if (!wrap || typeof ResizeObserver !== 'function') return;
    barcodeTrackObserver = new ResizeObserver(() => {
      if (barcodeTrackRafId) cancelAnimationFrame(barcodeTrackRafId);
      barcodeTrackRafId = requestAnimationFrame(() => {
        barcodeTrackRafId = 0;
        syncBarcodeTrackWidth();
      });
    });
    barcodeTrackObserver.observe(wrap);
  } catch (_e) { /* ignore */ }
}

/**
 * productCardHelpers.ts — Pure SVG barcode, placeholder image & PNG export helpers.
 * Extracted from src/productCard.ts (Build 236 Modular Split).
 */
import * as image from './image.js';

export function ensureBarcodeSvg(wrap: HTMLElement): SVGElement | null {
  if (!wrap) return null;
  let el = (wrap.querySelector('#c128-0') || document.getElementById('c128-0')) as Element | null;
  if (el && wrap.contains(el)) return el;
  el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('id', 'c128-0');
  el.setAttribute('data-barcode-value', '');
  Array.from(wrap.querySelectorAll('svg')).forEach((s: Element) => s.remove());
  Array.from(wrap.querySelectorAll('span')).forEach((s: Element) => {
    if (/could not|invalid/i.test(s.textContent || '')) s.remove();
  });
  wrap.insertBefore(el, wrap.firstChild);
  return el;
}

export function placeholderImg(): string {
  return image.getPlaceholderImageUri();
}

export function applyProdImgAttrs(img: HTMLImageElement | null, { highPriority = true }: { highPriority?: boolean } = {}): void {
  if (!img) return;
  try { img.decoding = 'async'; } catch (_e) { /* ignore */ }
  try {
    if (highPriority) img.setAttribute('fetchpriority', 'high');
    else img.setAttribute('fetchpriority', 'low');
  } catch (_e) { /* ignore */ }
  try { img.referrerPolicy = 'no-referrer'; } catch (_e) { /* ignore */ }
}

export function downloadCode128(idx: number | string, barcode: string, sku: string, cardCallbacks: { toast?: (msg: string, type?: string) => void }, effectiveUseQrFn: () => boolean): void {
  const svgEl = document.getElementById(`c128-${idx}`) as SVGElement | null;
  if (!svgEl) {
    cardCallbacks.toast('Barcode not ready yet', 'error');
    return;
  }
  const isQr =
    Boolean(svgEl.closest('.is-qr')) ||
    svgEl.getAttribute('data-barcode-format') === 'qr' ||
    effectiveUseQrFn();
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const vb = (clone.getAttribute('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const vbW = vb.length === 4 && Number.isFinite(vb[2]) && vb[2] > 0 ? vb[2] : isQr ? 180 : 260;
  const vbH = vb.length === 4 && Number.isFinite(vb[3]) && vb[3] > 0 ? vb[3] : isQr ? 180 : 84;
  const exportW = isQr ? 300 : Math.max(260, Math.round(vbW));
  const exportH = isQr ? 300 : Math.max(84, Math.round(vbH));
  clone.setAttribute('width', String(exportW));
  clone.setAttribute('height', String(exportH));

  const xml = new XMLSerializer().serializeToString(clone);
  const img = new Image();
  const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  img.onload = () => {
    const canvas = document.createElement('canvas');
    const scale = 3;
    canvas.width = (img.naturalWidth || exportW) * scale;
    canvas.height = (img.naturalHeight || exportH) * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      URL.revokeObjectURL(url);
      cardCallbacks.toast('Download failed', 'error');
      return;
    }
    try {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const pngDataUrl = canvas.toDataURL('image/png');
      URL.revokeObjectURL(url);
      const link = document.createElement('a');
      const prefix = isQr ? 'QR' : 'CODE128';
      link.download = `${prefix}_${sku}_${barcode}.png`;
      link.href = pngDataUrl;
      link.click();
      cardCallbacks.toast('Barcode Downloaded');
    } catch (_err) {
      URL.revokeObjectURL(url);
      cardCallbacks.toast('Download failed', 'error');
    }
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    cardCallbacks.toast('Download failed', 'error');
  };
  img.src = url;
}

/* ============================================================================
   Ambient Type Declarations for Vendored QR Code Generator & Browser Globals
   (src/types/qrcode-generator.d.ts)
   ============================================================================ */

import type { QrCodeFactory } from './contracts.js';

declare global {
  interface Window {
    qrcode?: QrCodeFactory;
    JsBarcode?: (element: Element | string, data: string, options?: Record<string, any>) => void;
    ZXing?: any;
    ZXingBrowser?: any;
    Tesseract?: any;
    BarcodeDetector?: any;
    webkitAudioContext?: typeof AudioContext;
    __smouhaBooted?: boolean;
    __smouhaLoadStart?: number;
    __smouhaLastSku?: string;
    __smouhaLastProduct?: any;
    __smouhaSelectedShelf?: string | null;
    __smouhaLastRawDetail?: any;
    __smouhaLastLiveMs?: number;
    __smouhaIndexMs?: number;
    __smouhaAdjKeysBound?: boolean;
    __smouhaIgnoreTapUntil?: number;
    __smouhaFormatOverride?: 'qr' | '128' | null;
    __smouhaCycleFmtOverride?: 'qr' | '128' | null;
    __smouhaEnsureFmtSwitch?: () => HTMLElement;
    __smouhaMarkBrokenImg?: (imgEl: HTMLImageElement) => void;
    __whDropRepoWired?: boolean;
  }

  var BarcodeDetector: any;
  var Tesseract: any;
  var ZXing: any;
  var ZXingBrowser: any;
  var JsBarcode: any;
  var qrcode: QrCodeFactory | undefined;
}

export {};

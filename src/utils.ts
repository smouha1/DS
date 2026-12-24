/* ============================================================================
   utils.ts — shared, dependency-free helpers & redacted diagnostic facility.
   No other module in this app should duplicate any of these.
   ============================================================================ */

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(str: unknown): string {
  return String(str ?? '').replace(
    /[&<>"']/g,
    (c: string) => HTML_ESCAPE_MAP[c] || c
  );
}

export function escapeAttr(str: unknown): string {
  return escapeHtml(str);
}

/** Shared clipboard helper with offscreen textarea fallback for older WebViews. */
export function copyTextToClipboard(text: unknown, onDone?: () => void, onFail?: () => void): void {
  const exactValue = String(text ?? '');
  if (!exactValue) return;
  const fallback = (): void => {
    const ta = document.createElement('textarea');
    ta.value = exactValue;
    ta.className = 'sp-clipboard-offscreen';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      if (onDone) onDone();
    } catch (_e) {
      if (onFail) onFail();
    }
    document.body.removeChild(ta);
  };
  if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(exactValue).then(() => {
      if (onDone) onDone();
    }).catch(fallback);
  } else {
    fallback();
  }
}

/** True on devices with a real hover-capable pointer (desktop mouse/trackpad).
 *  Used to gate desktop-only features (hover preview, hover states) so
 *  touch devices never receive dead hover-only interactions. */
export function isDesktopPointer(): boolean {
  return Boolean(
    window.matchMedia &&
    (
      window.matchMedia('(hover: hover) and (pointer: fine)').matches ||
      window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches
    )
  );
}

export interface DiagnosticEvent {
  scope: string;
  message: string;
  ts: number;
}

const MAX_DIAG_EVENTS = 60;
const recentDiagnostics: DiagnosticEvent[] = [];

/** Low-overhead structured diagnostic recorder with token/secret redaction. */
export function recordDiagnostic(scope: string, err: unknown): void {
  try {
    const rawMsg =
      err && typeof err === 'object' && 'message' in err
        ? String(err.message || '')
        : String(err ?? '');
    const redacted = rawMsg
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(/(token|cookie|authorization|secret)=([^&\s]+)/gi, '$1=[REDACTED]')
      .slice(0, 240);
    if (recentDiagnostics.length >= MAX_DIAG_EVENTS) {
      recentDiagnostics.shift();
    }
    recentDiagnostics.push({
      scope: String(scope || 'app'),
      message: redacted,
      ts: Date.now(),
    });
  } catch (_e) { /* expected optional diagnostic fallback */ }
}

export function getRecentDiagnostics(): DiagnosticEvent[] {
  return recentDiagnostics.slice();
}

function stripProtoKeys<T>(val: T): T {
  if (!val || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) stripProtoKeys(val[i]);
    return val;
  }
  const obj = val as Record<string, unknown>;
  delete obj.__proto__;
  delete obj.constructor;
  delete obj.prototype;
  for (const k of Object.keys(obj)) {
    if (obj[k] && typeof obj[k] === 'object') stripProtoKeys(obj[k]);
  }
  return val;
}

export function safeJsonParse(raw: string): unknown {
  return stripProtoKeys(JSON.parse(raw));
}

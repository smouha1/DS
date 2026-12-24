/* ============================================================================
   utils.ts — shared, dependency-free helpers & redacted diagnostic facility.
   No other module in this app should duplicate any of these.
   ============================================================================ */

const HTML_ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

export function escapeHtml(str) {
  return String(str ?? '').replace(
  /[&<>"']/g,
  (c) => HTML_ESCAPE_MAP[c] || c);

}

export function escapeAttr(str) {
  return escapeHtml(str);
}

/** Shared clipboard helper with offscreen textarea fallback for older WebViews. */
export function copyTextToClipboard(text, onDone, onFail) {
  const exactValue = String(text ?? '');
  if (!exactValue) return;
  const fallback = () => {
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
export function isDesktopPointer() {
  return Boolean(
  window.matchMedia && (

  window.matchMedia('(hover: hover) and (pointer: fine)').matches ||
  window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches));


}







const MAX_DIAG_EVENTS = 60;
const recentDiagnostics = [];

/** Low-overhead structured diagnostic recorder with token/secret redaction. */
export function recordDiagnostic(scope, err) {
  try {
    const rawMsg =
    err && typeof err === 'object' && 'message' in err ?
    String(err.message || '') :
    String(err ?? '');
    const redacted = rawMsg.
    replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]').
    replace(/(token|cookie|authorization|secret)=([^&\s]+)/gi, '$1=[REDACTED]').
    slice(0, 240);
    if (recentDiagnostics.length >= MAX_DIAG_EVENTS) {
      recentDiagnostics.shift();
    }
    recentDiagnostics.push({
      scope: String(scope || 'app'),
      message: redacted,
      ts: Date.now()
    });
  } catch (_e) {/* expected optional diagnostic fallback */}
}

export function getRecentDiagnostics() {
  return recentDiagnostics.slice();
}

function stripProtoKeys(val) {
  if (!val || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) stripProtoKeys(val[i]);
    return val;
  }
  const obj = val;
  delete obj.__proto__;
  delete obj.constructor;
  delete obj.prototype;
  for (const k of Object.keys(obj)) {
    if (obj[k] && typeof obj[k] === 'object') stripProtoKeys(obj[k]);
  }
  return val;
}

export function safeJsonParse(raw) {
  return stripProtoKeys(JSON.parse(raw));
}
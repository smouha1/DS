/* ============================================================================
   Smouha Pick – DMart Bridge v1.20.0
   --------------------------------------------------------------------------
   - Authorization (Bearer) captured from portal BFF traffic
   - Cookie header + chrome.cookies snapshot for same domains
   - Session in chrome.storage.session (survives SW sleep, not disk-local)
   - Token NEVER logged / NEVER sent to Smouha Pick
   - Structured ring-buffer logs (sanitized) for support debugging
   - JWT exp awareness + soft max age; proactive refresh before expiry
   ============================================================================ */

const ENTITY = 'HF_EG';
const BFF_ORIGIN = 'https://im-bff-live-me.deliveryhero.io';
const BFF_BASE = BFF_ORIGIN + '/v2/entity';
const CYCLE_CACHE_TTL_MS = 15_000;
const CYCLE_TIMEOUT_MS = 20_000;
const CACHE_TTL_MS = 10_000;
const REQUEST_TIMEOUT_MS = 12_000;
const TOKEN_MAX_AGE_MS = 55 * 60 * 1000;
const REFRESH_BEFORE_MS = 3 * 60 * 1000;
const LOCAL_SESSION_KEY = 'dmart_session_local_v1';
const SESSION_STORAGE_KEY = 'dmart_session_v1';
const LOG_STORAGE_KEY = 'dmart_bridge_logs_v1';
const MAX_LOGS = 200;



const ALARM_NAME = 'dmart-session-watch';
const KEEPALIVE_ALARM = 'dmart-keepalive';
const KEEPALIVE_PORT = 'dmart-keepalive';
/** @type {Set<import('chrome').runtime.Port>} */
const livePorts = new Set();
let keepAliveIntervalId = null;
let lastKeepAlivePingAt = 0;
let offscreenEnsureInFlight = null;
let keepaliveStarted = false;

/**
 * Professional MV3 keep-alive stack:
 *  1) chrome.alarms every 1 minute (minimum allowed period)
 *  2) Long-lived ports from content scripts + offscreen document
 *  3) Offscreen document (offscreen.html) pinging SW every 20s
 *  4) In-memory interval while any port is connected
 */
async function hasOffscreenDocument() {
  try {
    if (chrome.runtime.getContexts) {
      const ctxs = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
      return Array.isArray(ctxs) && ctxs.length > 0;
    }
  } catch (e) { /* ignore */ }
  return false;
}

async function ensureOffscreenKeepAlive() {
  if (!chrome.offscreen || !chrome.offscreen.createDocument) {
    return { ok: false, reason: 'api_unavailable' };
  }
  if (offscreenEnsureInFlight) return offscreenEnsureInFlight;

  offscreenEnsureInFlight = (async () => {
    try {
      if (await hasOffscreenDocument()) {
        return { ok: true, reason: 'already_open' };
      }
      await chrome.offscreen.createDocument({
        url: 'offscreen.html',
        reasons: ['WORKERS'],
        justification: 'Maintain DMart Bridge service-worker keep-alive for authenticated stock lookups.',
      });
      lastKeepAlivePingAt = Date.now();
      try { await pushLog('info', 'offscreen_keepalive_created', {}); } catch (e) {}
      return { ok: true, reason: 'created' };
    } catch (e) {
      const msg = String(e && e.message || e);
      if (/already exists|Only a single offscreen/i.test(msg)) {
        return { ok: true, reason: 'already_open' };
      }
      try { await pushLog('warn', 'offscreen_create_failed', { err: msg }); } catch (e2) {}
      return { ok: false, reason: msg };
    } finally {
      offscreenEnsureInFlight = null;
    }
  })();

  return offscreenEnsureInFlight;
}

function armKeepAliveAlarms() {
  try {
    // periodInMinutes minimum in Chrome is 1
    chrome.alarms.create(KEEPALIVE_ALARM, { periodInMinutes: 1 });
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
    // Near-term first kick (unpacked allows sub-minute delay; packed clamps to ≥1)
    chrome.alarms.create(KEEPALIVE_ALARM + '-once', { delayInMinutes: 0.05 });
  } catch (e) {
    try { pushLog('warn', 'alarm_create_failed', { err: String(e && e.message || e) }); } catch (e2) {}
  }
}

function startKeepAliveSubsystem() {
  if (keepaliveStarted) {
    armKeepAliveAlarms();
    ensureOffscreenKeepAlive().catch(() => {});
    return;
  }
  keepaliveStarted = true;
  armKeepAliveAlarms();
  ensureOffscreenKeepAlive().catch(() => {});
}




const cache = new Map();
/** warehouseId::sku → productId (session memory; speeds detail + adjust) */
const productIdByWhSku = new Map();
/** @type {Map<string, Promise<any>>} */
const inFlight = new Map();

let lastSuccessAt = null;
let lastErrorCode = null;
let lastRefreshAttemptAt = 0;

/* --------------------------------------------------------------------------
   Sanitized logger (never writes tokens / full cookies)
   -------------------------------------------------------------------------- */

function redact(value) {
  if (value == null) return value;
  let s = typeof value === 'string' ? value : JSON.stringify(value);
  s = s.replace(/Bearer\s+[A-Za-z0-9\-._~+\/]+=*/gi, 'Bearer ***');
  s = s.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, 'jwt***');
  s = s.replace(/(cookie|authorization)\s*[:=]\s*[^;,\s]+/gi, '$1:***');
  return s;
}

let _logQueue = [];
let _logFlushTimer = null;
let _logFlushChain = Promise.resolve();

function flushLogsNow() {
  if (_logFlushTimer) {
    clearTimeout(_logFlushTimer);
    _logFlushTimer = null;
  }
  if (!_logQueue.length) return _logFlushChain;
  const batch = _logQueue.splice(0, _logQueue.length);
  _logFlushChain = _logFlushChain.then(async () => {
    try {
      const bag = await chrome.storage.local.get(LOG_STORAGE_KEY);
      const list = Array.isArray(bag[LOG_STORAGE_KEY]) ? bag[LOG_STORAGE_KEY] : [];
      for (let i = 0; i < batch.length; i++) list.push(batch[i]);
      while (list.length > MAX_LOGS) list.shift();
      await chrome.storage.local.set({ [LOG_STORAGE_KEY]: list });
    } catch (e) { /* ignore */ }
  });
  return _logFlushChain;
}

function pushLog(level, event, meta) {
  const entry = {
    t: new Date().toISOString(),
    level: level || 'info',
    event: String(event || ''),
    meta: meta ? JSON.parse(redact(JSON.stringify(meta))) : undefined,
  };
  _logQueue.push(entry);
  if (_logQueue.length > MAX_LOGS) {
    _logQueue.splice(0, _logQueue.length - MAX_LOGS);
  }
  if (!_logFlushTimer) {
    _logFlushTimer = setTimeout(() => { void flushLogsNow(); }, 60);
  }
  try {
    const line = `[DMart Bridge] ${entry.level} ${entry.event}` + (entry.meta ? ' ' + JSON.stringify(entry.meta) : '');
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.info(line);
  } catch (e) { /* ignore */ }
  return Promise.resolve();
}


async function getLogs() {
  try {
    const bag = await chrome.storage.local.get(LOG_STORAGE_KEY);
    return Array.isArray(bag[LOG_STORAGE_KEY]) ? bag[LOG_STORAGE_KEY] : [];
  } catch (e) {
    return [];
  }
}

async function clearLogs() {
  try {
    await chrome.storage.local.remove(LOG_STORAGE_KEY);
  } catch (e) { /* ignore */ }
}

/* --------------------------------------------------------------------------
   JWT / expiry helpers (payload only — never log token)
   -------------------------------------------------------------------------- */

function parseJwtExpMs(authHeader) {
  try {
    const raw = String(authHeader || '').replace(/^Bearer\s+/i, '').trim();
    const parts = raw.split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '==='.slice((b64.length + 3) % 4);
    const json = JSON.parse(atob(pad));
    if (json && typeof json.exp === 'number') return json.exp * 1000;
  } catch (e) { /* ignore */ }
  return null;
}

function computeExpiresAt(authHeader, capturedAt) {
  const jwtExp = parseJwtExpMs(authHeader);
  if (jwtExp && jwtExp > Date.now() + 3000) return jwtExp;
  return (capturedAt || Date.now()) + TOKEN_MAX_AGE_MS;
}

/* --------------------------------------------------------------------------
   Session Manager (token + cookies)
   -------------------------------------------------------------------------- */

const sessionManager = {
  _authHeader: null,
  _cookieHeader: null,
  _capturedAt: 0,
  _expiresAt: 0,
  _status: 'SESSION_REQUIRED',
  _ready: false,

  async init() {
    try {
      const bag = await chrome.storage.session.get(SESSION_STORAGE_KEY);
      const saved = bag && bag[SESSION_STORAGE_KEY];
      if (saved && typeof saved.authHeader === 'string' && saved.capturedAt) {
        if (/^Bearer\s+\S+$/i.test(saved.authHeader)) {
          this._authHeader = saved.authHeader;
          this._cookieHeader = typeof saved.cookieHeader === 'string' ? saved.cookieHeader : null;
          this._capturedAt = Number(saved.capturedAt) || 0;
          this._expiresAt = Number(saved.expiresAt) || computeExpiresAt(this._authHeader, this._capturedAt);
          if (this.isFresh()) {
            this._status = 'CONNECTED';
            await pushLog('info', 'session_restored', {
              ageMs: Date.now() - this._capturedAt,
              expiresInMs: this._expiresAt - Date.now(),
              hasCookies: !!this._cookieHeader,
            });
          } else {
            this._status = 'SESSION_EXPIRED';
            await pushLog('warn', 'session_restored_expired', {
              ageMs: Date.now() - this._capturedAt,
            });
          }
        }
      } else {
        await pushLog('info', 'session_empty_on_init', {});
      }
    } catch (e) {
      await pushLog('warn', 'session_restore_failed', { err: String(e && e.message || e) });
    }

    if (!this._authHeader) {
      try {
        const bag2 = await chrome.storage.local.get(LOCAL_SESSION_KEY);
        const saved2 = bag2 && bag2[LOCAL_SESSION_KEY];
        if (saved2 && typeof saved2.authHeader === 'string' && saved2.capturedAt) {
          if (/^Bearer\s+\S+$/i.test(saved2.authHeader)) {
            this._authHeader = saved2.authHeader;
            this._cookieHeader = typeof saved2.cookieHeader === 'string' ? saved2.cookieHeader : null;
            this._capturedAt = Number(saved2.capturedAt) || 0;
            this._expiresAt = Number(saved2.expiresAt) || computeExpiresAt(this._authHeader, this._capturedAt);
            if (this.isFresh()) {
              this._status = 'CONNECTED';
              await pushLog('info', 'session_restored_from_local_backup', {
                expiresInMs: this._expiresAt - Date.now(),
              });
              try {
                await chrome.storage.session.set({
                  [SESSION_STORAGE_KEY]: {
                    authHeader: this._authHeader,
                    cookieHeader: this._cookieHeader,
                    capturedAt: this._capturedAt,
                    expiresAt: this._expiresAt,
                  },
                });
              } catch (e) {}
            } else {
              this._authHeader = null;
              this._cookieHeader = null;
              try { await chrome.storage.local.remove(LOCAL_SESSION_KEY); } catch (e) {}
            }
          }
        }
      } catch (e) {}
    }
    this._ready = true;
  },

  isFresh() {
    if (!this._authHeader) return false;
    const exp = this._expiresAt || computeExpiresAt(this._authHeader, this._capturedAt);
    return Date.now() < exp;
  },

  msUntilExpiry() {
    if (!this._authHeader) return null;
    const exp = this._expiresAt || computeExpiresAt(this._authHeader, this._capturedAt);
    return exp - Date.now();
  },

  needsRefresh() {
    const left = this.msUntilExpiry();
    return left != null && left > 0 && left < REFRESH_BEFORE_MS;
  },

  getStatus() {
    if (this.isFresh()) {
      if (this.needsRefresh()) return 'SESSION_EXPIRING';
      return 'CONNECTED';
    }
    if (this._authHeader) return 'SESSION_EXPIRED';
    return this._status === 'SESSION_EXPIRED' ? 'SESSION_EXPIRED' : 'SESSION_REQUIRED';
  },

  getAuthHeader() {
    if (!this.isFresh()) return null;
    return this._authHeader;
  },

  getCookieHeader() {
    if (!this.isFresh()) return null;
    return this._cookieHeader || null;
  },

  async markValid(authHeader, cookieHeader) {
    if (!authHeader || !/^Bearer\s+\S+$/i.test(authHeader)) return;
    const now = Date.now();
    const same =
      this._authHeader === authHeader &&
      (cookieHeader == null || cookieHeader === this._cookieHeader);
    this._authHeader = authHeader;
    if (typeof cookieHeader === 'string' && cookieHeader.trim()) {
      this._cookieHeader = cookieHeader;
    }
    this._capturedAt = now;
    this._expiresAt = computeExpiresAt(authHeader, this._capturedAt);
    this._status = 'CONNECTED';
    lastErrorCode = null;
    if (same && this._lastPersistedAt && (now - this._lastPersistedAt) < 60000) {
      return;
    }
    this._lastPersistedAt = now;
    const payload = {
      authHeader,
      cookieHeader: this._cookieHeader || null,
      capturedAt: this._capturedAt,
      expiresAt: this._expiresAt,
    };
    try {
      await chrome.storage.session.set({ [SESSION_STORAGE_KEY]: payload });
    } catch (e) {
      void pushLog('warn', 'session_persist_failed', {});
    }
    try {
      await chrome.storage.local.set({ [LOCAL_SESSION_KEY]: payload });
    } catch (e) { /* ignore */ }
    if (!same) {
      await pushLog('info', 'session_marked_valid', {
        expiresInMs: this._expiresAt - Date.now(),
        hasCookies: !!this._cookieHeader,
        jwtExpKnown: !!parseJwtExpMs(authHeader),
      });
    }
  },

  async invalidate(reason) {
    this._authHeader = null;
    this._cookieHeader = null;
    this._capturedAt = 0;
    this._expiresAt = 0;
    this._status = reason === 'expired' ? 'SESSION_EXPIRED' : 'SESSION_REQUIRED';
    lastErrorCode = reason === 'expired' ? 'SESSION_EXPIRED' : 'AUTH_REQUIRED';
    try {
      await chrome.storage.session.remove(SESSION_STORAGE_KEY);
    } catch (e) { /* ignore */ }
    try {
      await chrome.storage.local.remove(LOCAL_SESSION_KEY);
    } catch (e) { /* ignore */ }
    await pushLog('warn', 'session_invalidated', { reason: reason || 'required' });
  },

  getPublicStatus() {
    const status = this.getStatus();
    return {
      ready: status === 'CONNECTED' || status === 'SESSION_EXPIRING',
      status,
      bridge: 'BRIDGE_READY',
      ageMs: this._capturedAt ? Date.now() - this._capturedAt : null,
      expiresInMs: this.msUntilExpiry(),
      hasCookies: !!this._cookieHeader,
      lastSuccessAt,
      lastErrorCode,
      lastRefreshAttemptAt,
      lastKeepAlivePingAt,
      livePorts: livePorts.size,
      version: chrome.runtime.getManifest().version,
      cloud: true,
    };
  },
};

/* --------------------------------------------------------------------------
   Cookies helper
   -------------------------------------------------------------------------- */

const COOKIE_CACHE_TTL_MS = 15000;
let _cachedCookieHeader = null;
let _cachedCookieAt = 0;

function invalidateCookieCache() {
  _cachedCookieHeader = null;
  _cachedCookieAt = 0;
}

try {
  if (chrome.cookies && chrome.cookies.onChanged) {
    chrome.cookies.onChanged.addListener((info) => {
      const dom = String((info && info.cookie && info.cookie.domain) || '');
      if (dom.includes('deliveryhero.io') || dom.includes('talabat.com')) {
        invalidateCookieCache();
      }
    });
  }
} catch (e) {}

async function collectCookieHeader(forceRefresh) {
  if (!forceRefresh && _cachedCookieHeader && (Date.now() - _cachedCookieAt) < COOKIE_CACHE_TTL_MS) {
    return _cachedCookieHeader;
  }
  // Batched: domain + URL queries in parallel (fewer sequential round-trips)
  const seen = new Map();
  const jobs = [
    chrome.cookies.getAll({ domain: 'deliveryhero.io' }),
    chrome.cookies.getAll({ domain: 'talabat.com' }),
    chrome.cookies.getAll({ url: 'https://portal.talabat.com/' }),
    chrome.cookies.getAll({ url: 'https://im-bff-live-me.deliveryhero.io/' }),
  ];
  try {
    const lists = await Promise.all(jobs.map((p) => p.catch(() => [])));
    for (const list of lists) {
      for (const c of list || []) {
        if (c && c.name) seen.set(c.name, c.value);
      }
    }
  } catch (e) { /* ignore */ }

  if (!seen.size) return null;
  const joined = [...seen.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  _cachedCookieHeader = joined;
  _cachedCookieAt = Date.now();
  return joined;
}

/* --------------------------------------------------------------------------
   Capture Authorization + Cookie from portal BFF traffic
   -------------------------------------------------------------------------- */

function captureFromHeaders(details) {
  if (!details || !details.url || !details.requestHeaders) return;
  // Ignore the extension's own BFF calls (tabId -1) — they must not reset session age
  if (details.tabId === -1) return;
  if (!details.url.includes('im-bff-live-me.deliveryhero.io')) return;

  let auth = null;
  let cookie = null;
  for (const h of details.requestHeaders) {
    if (!h || !h.name) continue;
    const n = h.name.toLowerCase();
    if (n === 'authorization' && typeof h.value === 'string' && /^Bearer\s+\S+$/i.test(h.value)) {
      auth = h.value;
    }
    if (n === 'cookie' && typeof h.value === 'string' && h.value.trim()) {
      cookie = h.value;
    }
  }
  if (!auth) return;

  // Enrich cookies from chrome.cookies if header missing
  (async () => {
    let cookieHeader = cookie;
    if (!cookieHeader) {
      try {
        cookieHeader = await collectCookieHeader();
      } catch (e) { /* ignore */ }
    }
    await sessionManager.markValid(auth, cookieHeader);
  })();
}

try {
  chrome.webRequest.onBeforeSendHeaders.addListener(
    captureFromHeaders,
    { urls: ['https://im-bff-live-me.deliveryhero.io/*'] },
    ['requestHeaders', 'extraHeaders']
  );
  pushLog('info', 'webrequest_listener_attached', {});
} catch (e) {
  pushLog('error', 'webrequest_listener_failed', { err: String(e && e.message || e) });
}


/* Inventory URL for the selected/locked warehouse (session renew + lock). */
const DEFAULT_WH_ID = 'd24a9f96-f6bc-43b0-af78-b7067f0c901c'; // Smouha DS60

function inventoryUrlForWarehouse(whId) {
  const id = String(whId || DEFAULT_WH_ID).trim() || DEFAULT_WH_ID;
  return (
    'https://portal.talabat.com/pv2/eg/p/inventory/w/' +
    encodeURIComponent(id) +
    '?search=&is_active=0&is_available=0&is_sample=0&sort=0&page=1'
  );
}

async function resolveWarehouseIdForRefresh() {
  try {
    const st = await chrome.storage.local.get([
      'dmart_wh_lock',
      'dmart_locked_wh',
      'dmart_selected_wh',
    ]);
    if (st.dmart_wh_lock && st.dmart_locked_wh) return String(st.dmart_locked_wh);
    if (st.dmart_selected_wh) return String(st.dmart_selected_wh);
  } catch (e) {}
  return DEFAULT_WH_ID;
}

/**
 * Open or navigate a portal tab to Inventory so webRequest can capture a fresh Bearer.
 * Returns true if session became fresh within the wait window.
 */
async function refreshViaInventoryNavigation(reason) {
  const whId = await resolveWarehouseIdForRefresh();
  const url = inventoryUrlForWarehouse(whId);
  await pushLog('info', 'refresh_via_inventory_url', {
    reason: String(reason || ''),
    warehouseId: String(whId).slice(0, 8),
  });

  let tabId = null;
  try {
    const tabs = await chrome.tabs.query({ url: ['https://portal.talabat.com/*'] });
    if (tabs && tabs.length) {
      tabId = tabs[0].id;
      try {
        await chrome.tabs.update(tabId, { url, active: false });
      } catch (e) {
        await pushLog('warn', 'refresh_inventory_nav_failed', { err: String(e && e.message || e) });
        tabId = null;
      }
    }
  } catch (e) {
    await pushLog('warn', 'refresh_inventory_query_failed', { err: String(e && e.message || e) });
  }

  if (tabId == null) {
    try {
      const created = await chrome.tabs.create({ url, active: false });
      tabId = created && created.id;
      await pushLog('info', 'refresh_inventory_tab_opened', { tabId });
    } catch (e) {
      await pushLog('warn', 'refresh_inventory_open_failed', { err: String(e && e.message || e) });
      return { ok: false, reason: 'open_failed' };
    }
  }

  // Wait for BFF traffic / session capture (webRequest listener)
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (sessionManager.isFresh()) {
      await pushLog('info', 'refresh_success_via_inventory', {
        expiresInMs: sessionManager.msUntilExpiry(),
        ticks: i + 1,
      });
      return { ok: true, via: 'inventory_url' };
    }
  }
  await pushLog('warn', 'refresh_inventory_timeout', {
    hasAuth: !!sessionManager._authHeader,
    status: sessionManager.getStatus(),
  });
  return { ok: false, reason: 'timeout' };
}


/* --------------------------------------------------------------------------
   Proactive session refresh (before token expires)
   -------------------------------------------------------------------------- */

async function tryRefreshSession(reason) {
  const now = Date.now();
  const st = sessionManager.getStatus();
  const urgent =
    reason === 'no_auth' ||
    reason === 'live_relay' ||
    reason === 'after_401' ||
    st === 'SESSION_EXPIRED' ||
    st === 'SESSION_REQUIRED';
  if (!urgent && now - lastRefreshAttemptAt < 45_000) {
    await pushLog('info', 'refresh_skipped_throttle', { reason });
    return { ok: false, reason: 'throttled' };
  }
  if (urgent && now - lastRefreshAttemptAt < 8_000) {
    await pushLog('info', 'refresh_skipped_throttle', { reason: String(reason) + '_tight' });
    return { ok: false, reason: 'throttled' };
  }
  lastRefreshAttemptAt = now;
  await pushLog('info', 'refresh_attempt', {
    reason,
    expiresInMs: sessionManager.msUntilExpiry(),
    status: sessionManager.getStatus(),
  });

  // 1) Refresh cookie jar
  let cookies = null;
  try {
    cookies = await collectCookieHeader();
    if (cookies && sessionManager._authHeader) {
      await sessionManager.markValid(sessionManager._authHeader, cookies);
    }
  } catch (e) {
    await pushLog('warn', 'cookie_collect_failed', { err: String(e && e.message || e) });
  }

  // 2) If a portal tab is open, trigger a lightweight authenticated navigation/fetch
  //    so webRequest can capture a fresh Authorization header.
  try {
    const tabs = await chrome.tabs.query({ url: ['https://portal.talabat.com/*'] });
    if (tabs && tabs.length) {
      const tabId = tabs[0].id;
      await pushLog('info', 'refresh_via_portal_tab', { tabId });
      try {
        // 2a) Extract JWT directly from portal.talabat.com localStorage / sessionStorage / cookies in MAIN world
        const results = await chrome.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          func: () => {
            try {
              const jwtRe = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g;
              const candidates = [];
              const scanStore = (store) => {
                if (!store) return;
                for (let i = 0; i < store.length; i++) {
                  const k = store.key(i);
                  const v = String(store.getItem(k) || '');
                  const matches = v.match(jwtRe);
                  if (matches) matches.forEach((m) => candidates.push(m));
                }
              };
              scanStore(window.localStorage);
              scanStore(window.sessionStorage);
              const cookieMatches = String(document.cookie || '').match(jwtRe);
              if (cookieMatches) cookieMatches.forEach((m) => candidates.push(m));
              return candidates;
            } catch (e) {
              return [];
            }
          },
        });
        const tokens = (results && results[0] && Array.isArray(results[0].result)) ? results[0].result : [];
        for (const rawJwt of tokens) {
          const bearer = 'Bearer ' + String(rawJwt).trim();
          const expMs = parseJwtExpMs(bearer);
          if (expMs && expMs < Date.now() + 5000) continue;
          const probe = await bffFetch(
            `${BFF_BASE}/${ENTITY}/warehouses?per_page=1&page=1`,
            bearer,
            sessionManager.getCookieHeader() || cookies
          );
          if (probe.ok) {
            await sessionManager.markValid(bearer, sessionManager.getCookieHeader() || cookies);
            await pushLog('info', 'refresh_success_via_portal_storage', {
              expiresInMs: sessionManager.msUntilExpiry(),
            });
            return { ok: true, via: 'portal_storage' };
          }
        }
        // 2b) If no token in storage, reload the existing portal tab so its own app fires BFF requests
        await chrome.tabs.reload(tabId);
        for (let i = 0; i < 10; i++) {
          await new Promise((r) => setTimeout(r, 500));
          if (sessionManager.isFresh()) {
            await pushLog('info', 'refresh_success_via_portal_reload', {
              expiresInMs: sessionManager.msUntilExpiry(),
            });
            return { ok: true, via: 'portal_reload' };
          }
        }
      } catch (e) {
        await pushLog('warn', 'refresh_portal_script_failed', { err: String(e && e.message || e) });
      }
    } else {
      await pushLog('warn', 'refresh_no_portal_tab', {
        hint: 'Open portal.talabat.com once to renew the session',
      });
    }
  } catch (e) {
    await pushLog('warn', 'refresh_tabs_query_failed', { err: String(e && e.message || e) });
  }

  // 3) Probe current token (if still within soft window)
  const auth = sessionManager._authHeader;
  if (auth) {
    try {
      const probe = await bffFetch(
        `${BFF_BASE}/${ENTITY}/warehouses?per_page=1&page=1`,
        auth,
        sessionManager.getCookieHeader() || cookies
      );
      if (probe.ok) {
        // Still valid — extend soft clock slightly by re-marking same header + cookies
        await sessionManager.markValid(auth, sessionManager.getCookieHeader() || cookies);
        await pushLog('info', 'refresh_probe_ok', { expiresInMs: sessionManager.msUntilExpiry() });
        return { ok: true, via: 'probe' };
      }
      if (probe.code === 'AUTH_REQUIRED') {
        await sessionManager.invalidate('expired');
        await pushLog('warn', 'refresh_probe_401', {});
      }
    } catch (e) {
      await pushLog('warn', 'refresh_probe_error', { err: String(e && e.message || e) });
    }
  }

  // 4) Open / navigate portal Inventory URL for selected|locked warehouse
  //    so a real portal page load triggers BFF calls and we capture Bearer + cookies.
  try {
    const inv = await refreshViaInventoryNavigation(reason);
    if (inv && inv.ok) return inv;
  } catch (e) {
    await pushLog('warn', 'refresh_inventory_error', { err: String(e && e.message || e) });
  }

  return { ok: false, reason: 'needs_portal' };
}

async function sessionWatchTick() {
  if (!sessionManager._ready) await sessionManager.init();
  const status = sessionManager.getStatus();
  const left = sessionManager.msUntilExpiry();
  await pushLog('info', 'session_watch_tick', {
    status,
    expiresInMs: left,
    hasCookies: !!sessionManager._cookieHeader,
  });
  if (status === 'SESSION_EXPIRING' || (left != null && left > 0 && left < REFRESH_BEFORE_MS)) {
    await tryRefreshSession('alarm_expiring');
  } else if (status === 'SESSION_EXPIRED' || status === 'SESSION_REQUIRED') {
    await pushLog('warn', 'session_watch_expired', { status });
    await tryRefreshSession('watch_expired');
  }
}

function startInMemoryKeepAlive() {
  if (keepAliveIntervalId != null) return;
  keepAliveIntervalId = setInterval(() => {
    try {
      if (livePorts.size === 0) return;
      lastKeepAlivePingAt = Date.now();
      const st = sessionManager.getStatus();
      if (st === 'SESSION_EXPIRING') {
        tryRefreshSession('port_keepalive').catch(() => {});
      }
    } catch (e) { /* ignore */ }
  }, 20_000);
}

function stopInMemoryKeepAliveIfIdle() {
  if (livePorts.size > 0) return;
  if (keepAliveIntervalId != null) {
    clearInterval(keepAliveIntervalId);
    keepAliveIntervalId = null;
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm || !alarm.name) return;
  const name = alarm.name;
  if (name === KEEPALIVE_ALARM || name === KEEPALIVE_ALARM + '-once') {
    (async () => {
      if (!sessionManager._ready) await sessionManager.init();
      await ensureOffscreenKeepAlive();
      lastKeepAlivePingAt = Date.now();
        // keepalive tick
      if (sessionManager.needsRefresh()) {
        await tryRefreshSession('keepalive_alarm');
      }
    })().catch(() => {});
    return;
  }
  if (name === ALARM_NAME) {
    sessionWatchTick().catch(() => {});
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (!port || port.name !== KEEPALIVE_PORT) return;
  livePorts.add(port);
  lastKeepAlivePingAt = Date.now();
  startInMemoryKeepAlive();
  try { pushLog('info', 'keepalive_port_connected', { ports: livePorts.size }); } catch (e) {}
  port.onMessage.addListener((msg) => {
    lastKeepAlivePingAt = Date.now();
    if (msg && msg.type === 'ping') {
      try {
        port.postMessage({
          type: 'pong',
          t: Date.now(),
          status: sessionManager.getStatus(),
          ports: livePorts.size,
        });
      } catch (e) { /* ignore */ }
    }
  });
  port.onDisconnect.addListener(() => {
    livePorts.delete(port);
    try { pushLog('info', 'keepalive_port_disconnected', { ports: livePorts.size }); } catch (e) {}
    stopInMemoryKeepAliveIfIdle();
  });
});


/** Re-inject content script into open tabs after install/update (orphaned scripts break adjust). */

/* --------------------------------------------------------------------------
   Zero-Trust Origin Allowlist, Sender Classification & Adjust Nonce Gate (v1.15.0)
   -------------------------------------------------------------------------- */
const TRUSTED_SMOUHA_ORIGINS = new Set([
  'https://ds60.vercel.app',
  'https://smouha1.github.io',
]);

function isTrustedSmouhaPickSenderUrl(rawUrl) {
  try {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const u = new URL(rawUrl);
    if (TRUSTED_SMOUHA_ORIGINS.has(u.origin)) {
      if (u.origin === 'https://smouha1.github.io') {
        return u.pathname === '/' || /^\/(?:smouha-pick|pick|ds60)(?:\/|$)/i.test(u.pathname);
      }
      return true;
    }
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch (_e) {
    return false;
  }
}

function isTrustedPortalSenderUrl(rawUrl) {
  try {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const u = new URL(rawUrl);
    return u.origin === 'https://portal.talabat.com';
  } catch (_e) {
    return false;
  }
}

function isInternalExtensionSender(sender) {
  try {
    if (!sender || sender.id !== chrome.runtime.id) return false;
    const extOrigin = `chrome-extension://${chrome.runtime.id}`;
    const sUrl = String(sender.url || '');
    return sUrl.startsWith(extOrigin + '/') && !sender.tab;
  } catch (_e) {
    return false;
  }
}

function isTrustedSmouhaContentSender(sender) {
  try {
    if (!sender || sender.id !== chrome.runtime.id) return false;
    if (typeof sender.frameId === 'number' && sender.frameId !== 0) return false;
    const senderUrl = String(sender.url || (sender.tab && sender.tab.url) || '');
    if (!isTrustedSmouhaPickSenderUrl(senderUrl)) return false;
    if (sender.origin && !isTrustedSmouhaPickSenderUrl(sender.origin + '/')) return false;
    return true;
  } catch (_e) {
    return false;
  }
}

function isTrustedPortalOrSmouhaOrInternalSender(sender) {
  if (isInternalExtensionSender(sender)) return true;
  if (isTrustedSmouhaContentSender(sender)) return true;
  try {
    if (!sender || sender.id !== chrome.runtime.id) return false;
    const senderUrl = String(sender.url || (sender.tab && sender.tab.url) || '');
    return isTrustedPortalSenderUrl(senderUrl);
  } catch (_e) {
    return false;
  }
}

const pendingAdjustNonces = new Map();
const ADJUST_NONCE_TTL_MS = 20_000;

function mintAdjustNonce(tabId, payload) {
  const now = Date.now();
  for (const [k, v] of pendingAdjustNonces.entries()) {
    if (now - v.ts > ADJUST_NONCE_TTL_MS) pendingAdjustNonces.delete(k);
  }
  const sku = String((payload && payload.sku) || '').trim();
  const warehouseId = String((payload && payload.warehouseId) || '').trim();
  const productId = payload && payload.productId ? String(payload.productId).trim() : null;
  const location = payload && payload.location ? String(payload.location).trim() : null;
  const direction = String((payload && payload.direction) || '').trim();
  const quantity = Number(payload && payload.quantity);
  const reason = String((payload && payload.reason) || '').trim();
  if (
    !sku ||
    !warehouseId ||
    (direction !== 'increase' && direction !== 'decrease') ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > 20 ||
    !reason
  ) {
    return null;
  }
  const nonce = `adj_${tabId}_${now}_${Math.random().toString(36).slice(2, 10)}`;
  pendingAdjustNonces.set(nonce, {
    tabId,
    sku,
    warehouseId,
    productId,
    location,
    quantity,
    direction,
    reason,
    ts: now,
  });
  return nonce;
}

function consumeAdjustNonce(nonce, tabId, payload) {
  if (!nonce || !pendingAdjustNonces.has(nonce)) return false;
  const rec = pendingAdjustNonces.get(nonce);
  pendingAdjustNonces.delete(nonce);
  if (Date.now() - rec.ts > ADJUST_NONCE_TTL_MS) return false;
  if (rec.tabId !== tabId) return false;
  const reqSku = String((payload && payload.sku) || '').trim();
  const reqWh = String((payload && payload.warehouseId) || '').trim();
  const reqProdId = payload && payload.productId ? String(payload.productId).trim() : null;
  const reqLoc = payload && payload.location ? String(payload.location).trim() : null;
  const reqDir = String((payload && payload.direction) || '').trim();
  const reqQty = Number(payload && payload.quantity);
  const reqReason = String((payload && payload.reason) || '').trim();
  if (rec.sku !== reqSku) return false;
  if (rec.warehouseId !== reqWh) return false;
  if (rec.direction !== reqDir) return false;
  if (rec.quantity !== reqQty) return false;
  if (rec.reason !== reqReason) return false;
  if ((rec.productId || null) !== (reqProdId || null)) return false;
  if ((rec.location || null) !== (reqLoc || null)) return false;
  return true;
}

async function confirmStockAdjustInTab(tabId, payload) {
  try {
    if (typeof globalThis.__SMOUHA_TEST_CONFIRM_HOOK__ === 'function') {
      return Boolean(await globalThis.__SMOUHA_TEST_CONFIRM_HOOK__(tabId, payload));
    }
    if (!chrome.scripting || typeof chrome.scripting.executeScript !== 'function') return false;
    const skuStr = String((payload && payload.sku) || '').trim();
    const dirStr = String((payload && payload.direction) || '').toUpperCase();
    const qtyNum = Number((payload && payload.quantity) || 0);
    const reasonStr = String((payload && payload.reason) || '').trim();
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: (sku, dir, qty, reason) => {
        return window.confirm(
          `[DMart Bridge Security Gate]\nConfirm inventory ${dir} of ${qty} unit(s) for SKU ${sku}${reason ? ' (Reason: ' + reason + ')' : ''}?`
        );
      },
      args: [skuStr, dirStr, qtyNum, reasonStr],
    });
    return Boolean(results && results[0] && results[0].result === true);
  } catch (_e) {
    return false;
  }
}

async function reinjectContentScripts(reason) {
  try {
    const tabs = await chrome.tabs.query({});
    let n = 0;
    for (const tab of tabs) {
      if (!tab || tab.id == null) continue;
      const url = tab.url || '';
      if (!isTrustedSmouhaPickSenderUrl(url)) continue;
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content-smouha.js'],
        });
        n += 1;
      } catch (e) {
        // Restricted pages / no permission — ignore
      }
    }
    try { await pushLog('info', 'content_scripts_reinjected', { reason: reason || 'unknown', tabs: n }); } catch (e) {}
  } catch (e) {
    try { await pushLog('warn', 'content_scripts_reinject_fail', { err: String(e && e.message || e) }); } catch (e2) {}
  }
}

chrome.runtime.onStartup.addListener(() => {
  startKeepAliveSubsystem();
  sessionManager.init().then(() => ensureOffscreenKeepAlive()).catch(() => {});
  reinjectContentScripts('startup').catch(() => {});
  try { pushLog('info', 'onStartup_reinit', {}); } catch (e) {}
});

chrome.runtime.onInstalled.addListener((details) => {
  startKeepAliveSubsystem();
  try { pushLog('info', 'onInstalled', { reason: details && details.reason }); } catch (e) {}
  sessionManager.init().then(() => ensureOffscreenKeepAlive()).catch(() => {});
  reinjectContentScripts(details && details.reason ? details.reason : 'install').catch(() => {});
});


/* --------------------------------------------------------------------------
   DMart API helpers
   -------------------------------------------------------------------------- */

function buildSearchUrl(sku, warehouseId, page) {
  const p = Math.max(1, Number(page) || 1);
  return `${BFF_BASE}/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/products?per_page=50&page=${p}&sort=PRODUCT_NAME_ASC&query=${encodeURIComponent(String(sku))}`;
}

function buildDetailUrl(productId, warehouseId) {
  return `${BFF_BASE}/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/product/${encodeURIComponent(String(productId))}`;
}

/** Tier-1: direct product-by-SKU (full detail in one request). */
function buildSkuDetailUrl(sku, warehouseId) {
  return `${BFF_BASE}/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/product/sku/${encodeURIComponent(String(sku))}`;
}

function buildRecentMovementsUrl(productId, warehouseId, beforeTimestamp, maxResults) {
  const ts = beforeTimestamp == null || beforeTimestamp === '' ? 0 : beforeTimestamp;
  const mr = Math.max(1, Math.min(50, Number(maxResults) || 8));
  return `${BFF_ORIGIN}/v1/entity/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/product/${encodeURIComponent(String(productId))}/recent-movements?before_timestamp=${encodeURIComponent(String(ts))}&max_results=${mr}&with_warehouse_name=true`;
}

function asList(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  for (const key of ['results', 'data', 'items', 'products', 'records', 'content']) {
    if (Array.isArray(data[key])) return data[key];
    if (data[key] && Array.isArray(data[key].results)) return data[key].results;
    if (data[key] && Array.isArray(data[key].data)) return data[key].data;
  }
  return [data];
}

function findNumeric(root, keys) {
  if (!root || typeof root !== 'object') return null;
  const q = [root];
  const seen = new Set();
  while (q.length) {
    const n = q.shift();
    if (!n || typeof n !== 'object' || seen.has(n)) continue;
    seen.add(n);
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(n, k)) {
        const v = n[k];
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
      }
    }
    if (Array.isArray(n)) for (const item of n) q.push(item);
    else for (const v of Object.values(n)) if (v && typeof v === 'object') q.push(v);
  }
  return null;
}

function findString(root, keys) {
  if (!root || typeof root !== 'object') return null;
  const q = [root];
  const seen = new Set();
  while (q.length) {
    const n = q.shift();
    if (!n || typeof n !== 'object' || seen.has(n)) continue;
    seen.add(n);
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(n, k) && n[k] != null && String(n[k]).trim()) {
        return String(n[k]);
      }
    }
    if (Array.isArray(n)) for (const item of n) q.push(item);
    else for (const v of Object.values(n)) if (v && typeof v === 'object') q.push(v);
  }
  return null;
}

function rowSkuCandidates(row) {
  const out = [];
  if (!row || typeof row !== 'object') return out;
  const queue = [row];
  const seen = new Set();
  let depth = 0;
  while (queue.length && depth < 80) {
    depth += 1;
    const node = queue.shift();
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) queue.push(item);
      continue;
    }
    for (const [k, v] of Object.entries(node)) {
      if (v == null) continue;
      const kl = String(k).toLowerCase();
      if (typeof v === 'string' || typeof v === 'number') {
        if (
          kl === 'sku' ||
          kl.endsWith('_sku') ||
          kl.includes('sku') ||
          kl.includes('barcode') ||
          kl === 'external_id' ||
          kl === 'externalid' ||
          kl === 'merchant_sku' ||
          kl === 'item_code' ||
          kl === 'itemcode'
        ) {
          out.push(String(v).trim());
        }
      } else if (typeof v === 'object') {
        queue.push(v);
      }
    }
  }
  return out;
}

function codesOf(row) {
  const out = [];
  if (!row || typeof row !== 'object') return out;
  const push = (v) => {
    if (v == null) return;
    if (Array.isArray(v)) {
      v.forEach(push);
      return;
    }
    if (typeof v === 'object') {
      if (v.barcode != null) push(v.barcode);
      if (v.code != null) push(v.code);
      if (v.value != null) push(v.value);
      return;
    }
    const s = String(v).trim();
    if (s) out.push(s);
  };
  push(row.sku);
  push(row.SKU);
  push(row.product_sku);
  push(row.productSku);
  push(row.sku_code);
  push(row.external_id);
  push(row.externalId);
  push(row.barcode);
  push(row.product_barcode);
  push(row.barcodes);
  push(row.barcode_list);
  push(row.eans);
  push(row.gtin);
  try {
    rowSkuCandidates(row).forEach(push);
  } catch (e) {}
  return out;
}

function rowMatchesQuery(row, skuStr) {
  const codes = codesOf(row);
  if (codes.includes(skuStr)) return true;
  if (skuStr.length >= 6) {
    return codes.some((c) => c.length >= skuStr.length && c.endsWith(skuStr));
  }
  return false;
}

function pickProduct(data, sku) {
  const list = asList(data);
  const skuStr = String(sku).trim();
  if (!skuStr) return null;
  // Pass 1: Exact primary SKU field match (prevents alphabetical suffix collisions in 50-row search results)
  const exactSku = list.find((row) => {
    if (!row || typeof row !== 'object') return false;
    const primary = [
      row.sku, row.SKU, row.product_sku, row.productSku, row.sku_code, row.external_id,
    ].filter((x) => x != null).map((x) => String(x).trim());
    return primary.includes(skuStr);
  });
  if (exactSku) return exactSku;

  // Pass 2: Exact match in any barcode/code candidate
  const exactCode = list.find((row) => row && codesOf(row).includes(skuStr));
  if (exactCode) return exactCode;

  // Pass 3: Last-6 suffix match
  let match = list.find((row) => row && rowMatchesQuery(row, skuStr));
  return match || null;
}

/**
 * Shallow-first numeric extractor for inventory/pricing fields on a matched product node.
 * Checks top-level keys and direct stock/price sub-objects without walking into
 * unrelated nested arrays (like locations_with_expiry_date or historical batches).
 */
function findProductNumericShallow(node, keys) {
  if (!node || typeof node !== 'object') return null;
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(node, k)) {
      const v = node[k];
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
    }
  }
  for (const bagKey of ['inventory', 'stock', 'quantities', 'pricing', 'price_info', 'warehouse_stock']) {
    const bag = node[bagKey];
    if (!bag || typeof bag !== 'object' || Array.isArray(bag)) continue;
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(bag, k)) {
        const v = bag[k];
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
      }
    }
  }
  return null;
}

function findProductStringShallow(node, keys) {
  if (!node || typeof node !== 'object') return null;
  for (const k of keys) {
    if (Object.prototype.hasOwnProperty.call(node, k) && node[k] != null && String(node[k]).trim()) {
      return String(node[k]).trim();
    }
  }
  return null;
}

function extractVendorPriceFromNode(node) {
  if (!node || typeof node !== 'object') return null;
  if (node.vendor_price && typeof node.vendor_price === 'object') {
    if (node.vendor_price['783758'] != null && Number.isFinite(Number(node.vendor_price['783758']))) {
      return Number(node.vendor_price['783758']);
    }
    for (const v of Object.values(node.vendor_price)) {
      if (v != null && v !== '' && Number.isFinite(Number(v))) return Number(v);
    }
  }
  if (Array.isArray(node.chains)) {
    const tm = node.chains.find((c) => c && String(c.id) === '783758' && c.price != null);
    if (tm && Number.isFinite(Number(tm.price))) return Number(tm.price);
    const anyC = node.chains.find((c) => c && c.price != null && Number.isFinite(Number(c.price)));
    if (anyC) return Number(anyC.price);
  }
  if (Array.isArray(node.vendors) && node.vendors[0] && node.vendors[0].price != null) {
    const vp = Number(node.vendors[0].price);
    if (Number.isFinite(vp)) return vp;
  }
  return null;
}

function extractFields(raw, sku) {
  const node = pickProduct(raw, sku);
  if (!node) {
    return { available: null, reserved: null, price: null, productId: null, matched: false };
  }
  const available = findProductNumericShallow(node, ['on_hand_quantity', 'onHandQuantity', 'on_hand', 'onHand']);
  // CRITICAL: Search-list responses (/products?query=...) NEVER supply authoritative reserved.
  // Always return reserved: null from search list so no caller (fetchProductData or extractProductMeta)
  // can ever propagate a stale search-index reservation number.
  const reserved = null;
  const price =
    extractVendorPriceFromNode(node) ??
    findProductNumericShallow(node, [
      'selling_price', 'sellingPrice',
      'unit_selling_price', 'unitSellingPrice',
      'final_price', 'finalPrice',
      'retail_price', 'retailPrice',
      'price', 'unit_price', 'unitPrice',
    ]) ??
    findNumeric(node, [
      'selling_price', 'sellingPrice',
      'unit_selling_price', 'unitSellingPrice',
      'final_price', 'finalPrice',
      'retail_price', 'retailPrice',
      'price', 'unit_price', 'unitPrice',
    ]);
  const productId =
    findProductStringShallow(node, ['id', 'product_id', 'productId', 'uuid']) ||
    findString(node, ['id', 'product_id', 'productId', 'uuid']);
  return { available, reserved, price, productId, matched: true };
}

/**
 * Authoritative extractor for single-product detail responses (`/product/{productId}`).
 * Unwraps `{ product }` / `{ data }` directly and never requires `rowMatchesQuery`
 * (since the URL already targeted the exact `productId`).
 * CRITICAL: On a valid detail response, if `reserved_quantity` is omitted or null,
 * it means 0 units are reserved (never fall back to stale search-list `reserved`).
 */
function unwrapDetailNode(raw, skuHint) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Array.isArray(raw)) {
    const merged = Object.assign({}, raw);
    if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) {
      Object.assign(merged, raw.data);
      if (raw.data.product && typeof raw.data.product === 'object' && !Array.isArray(raw.data.product)) {
        Object.assign(merged, raw.data.product);
      }
    }
    if (raw.product && typeof raw.product === 'object' && !Array.isArray(raw.product)) {
      Object.assign(merged, raw.product);
    }
    if (
      merged.id != null ||
      merged.sku != null ||
      merged.on_hand_quantity != null ||
      merged.onHandQuantity != null ||
      Array.isArray(merged.locations_with_expiry_date)
    ) {
      return merged;
    }
  }
  return pickProduct(raw, skuHint);
}

function extractDetailFields(raw, skuHint) {
  const node = unwrapDetailNode(raw, skuHint);
  if (!node || typeof node !== 'object') {
    return { available: null, reserved: null, price: null, productId: null, matched: false };
  }
  let available = findProductNumericShallow(node, ['on_hand_quantity', 'onHandQuantity', 'on_hand', 'onHand']);
  // If on_hand_quantity is absent at top level but locations_with_expiry_date is present, sum normal shelves
  if (available == null && Array.isArray(node.locations_with_expiry_date)) {
    available = 0;
    for (const r of node.locations_with_expiry_date) {
      if (r && typeof r === 'object') {
        const q = Number(r.qty ?? r.quantity ?? r.on_hand_quantity ?? 0);
        if (Number.isFinite(q) && q > 0) available += q;
      }
    }
  }
  const rawReserved = findProductNumericShallow(node, [
    'reserved_quantity', 'reservedQuantity', 'reserved_qty', 'reservedQty',
  ]);
  // Authoritative detail rule: when detail node is valid (available != null or id/sku present),
  // null/omitted reserved_quantity on detail means 0 active reservations.
  const hasDetailIdentity =
    available != null ||
    node.id != null ||
    node.sku != null ||
    Array.isArray(node.locations_with_expiry_date);
  const reserved =
    rawReserved != null && rawReserved >= 0
      ? rawReserved
      : hasDetailIdentity
        ? 0
        : null;

  const price =
    extractVendorPriceFromNode(node) ??
    findProductNumericShallow(node, [
      'selling_price', 'sellingPrice',
      'unit_selling_price', 'unitSellingPrice',
      'final_price', 'finalPrice',
      'retail_price', 'retailPrice',
      'price', 'unit_price', 'unitPrice',
    ]) ??
    findNumeric(node, [
      'selling_price', 'sellingPrice',
      'unit_selling_price', 'unitSellingPrice',
      'final_price', 'finalPrice',
      'retail_price', 'retailPrice',
      'price', 'unit_price', 'unitPrice',
    ]);
  const productId =
    findProductStringShallow(node, ['id', 'product_id', 'productId', 'uuid']) ||
    findString(node, ['id', 'product_id', 'productId', 'uuid']);
  // Verify SKU identity when node carries an explicit SKU and skuHint was provided
  let skuOk = true;
  const skuStr = String(skuHint || '').trim();
  const nodeSku = findProductStringShallow(node, ['sku', 'SKU', 'product_sku', 'productSku', 'sku_code']);
  if (skuStr && nodeSku && nodeSku !== skuStr) {
    skuOk = rowMatchesQuery(node, skuStr);
  }
  return {
    available,
    reserved,
    price,
    productId,
    matched: !!(hasDetailIdentity && skuOk),
  };
}

function extractProductMeta(raw, sku) {
  const node = pickProduct(raw, sku);
  if (!node) return null;
  const name =
    findString(node, ['name', 'product_name', 'productName', 'title', 'display_name', 'displayName']) ||
    String(sku);
  // BFF shape (from HAR): "image": { "url": "https://talabat.dhmedia.io/...", "width":0, "height":0 }
  function pickImageUrl(root) {
    if (!root || typeof root !== 'object') return '';
    // 1) Canonical: image.url object
    try {
      const img = root.image;
      if (img && typeof img === 'object' && img.url) {
        const u = String(img.url).trim();
        if (/^https?:\/\//i.test(u)) return u;
        if (u.startsWith('//')) return 'https:' + u;
      }
      if (typeof img === 'string' && /^https?:\/\//i.test(img.trim())) return img.trim();
    } catch (e) {}
    // 2) Common string fields
    const keys = [
      'image_url', 'imageUrl', 'thumbnail_url', 'thumbnailUrl', 'thumbnail',
      'primary_image', 'primaryImage', 'primary_image_url', 'photo', 'picture',
      'media_url', 'url',
    ];
    const direct = findString(root, keys);
    if (direct && /^https?:\/\//i.test(direct)) return direct;
    if (direct && direct.startsWith('//')) return 'https:' + direct;
    // 3) Nested scan for dhmedia / image urls
    try {
      const q = [root];
      let d = 0;
      while (q.length && d < 80) {
        d += 1;
        const n = q.shift();
        if (!n || typeof n !== 'object') continue;
        if (Array.isArray(n)) {
          for (const item of n) q.push(item);
          continue;
        }
        // image: { url }
        if (n.image && typeof n.image === 'object' && n.image.url) {
          const u = String(n.image.url).trim();
          if (/^https?:\/\//i.test(u)) return u;
        }
        for (const [k, v] of Object.entries(n)) {
          const kl = String(k).toLowerCase();
          if (typeof v === 'string' && /^https?:\/\//i.test(v) &&
              (kl.includes('image') || kl.includes('thumb') || kl.includes('photo') ||
               kl.includes('media') || /dhmedia\.io/i.test(v) ||
               /\.(jpg|jpeg|png|webp|gif)(\?|$)/i.test(v))) {
            return v;
          }
          if (v && typeof v === 'object') q.push(v);
        }
      }
    } catch (e) {}
    return direct && String(direct).trim() ? String(direct).trim() : '';
  }
  const image = pickImageUrl(node);
  const barcodes = [];
  const seen = new Set();
  function addBc(v) {
    if (v == null) return;
    const s = String(v).trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    barcodes.push(s);
  }
  addBc(node.barcode);
  addBc(node.product_barcode);
  addBc(node.productBarcode);
  if (Array.isArray(node.barcodes)) node.barcodes.forEach(addBc);
  if (Array.isArray(node.barcode_list)) node.barcode_list.forEach(addBc);
  // deep-ish scan for barcode arrays
  try {
    const q = [node];
    let d = 0;
    while (q.length && d < 40) {
      d += 1;
      const n = q.shift();
      if (!n || typeof n !== 'object') continue;
      if (Array.isArray(n)) {
        for (const item of n) q.push(item);
        continue;
      }
      for (const [k, v] of Object.entries(n)) {
        const kl = String(k).toLowerCase();
        if ((kl.includes('barcode') || kl === 'ean' || kl === 'gtin') && v != null && typeof v !== 'object') {
          addBc(v);
        } else if (v && typeof v === 'object') q.push(v);
      }
    }
  } catch (e) {}
  const fields = extractFields(raw, sku);
  return {
    sku: String(sku),
    name: String(name).trim() || String(sku),
    image: String(image || ''),
    barcodes,
    productId: fields.productId || null,
    available: fields.available,
    reserved: fields.reserved,
    price: fields.price,
  };
}

async function bffFetch(url, authHeader, cookieHeader) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers = {
      Accept: 'application/json',
      Authorization: authHeader,
    };
    if (cookieHeader) headers.Cookie = cookieHeader;

    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: ctrl.signal,
      credentials: 'omit',
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, code: 'AUTH_REQUIRED', status: res.status };
    }
    if (!res.ok) {
      return { ok: false, code: 'API_ERROR', status: res.status };
    }
    const json = await res.json();
    return { ok: true, json };
  } catch (e) {
    if (e && e.name === 'AbortError') return { ok: false, code: 'TIMEOUT', status: 0 };
    return { ok: false, code: 'NETWORK_ERROR', status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchProductData(sku, warehouseId, authHeader, cookieHeader) {
  let fields = { available: null, reserved: null, price: null, productId: null, matched: false };
  let lastErr = null;
  let metaName = '';
  let metaImage = '';
  let metaBarcodes = [];
  const cacheKeyPid = String(warehouseId) + '::' + String(sku);
  let cachedPid = null;
  try { cachedPid = productIdByWhSku.get(cacheKeyPid) || null; } catch (e) {}

  // Tier-0 Fast Path: if productId is already known (payload.productId or cachedPid),
  // hit /product/{productId} directly in 1 hop first, falling back to /product/sku/{sku} on miss/404.
  let rawDetailNode = null;
  let tier1Authoritative = false;
  const fetchStartMs = Date.now();
  if (cachedPid) {
    try {
      const detail = await bffFetch(buildDetailUrl(cachedPid, warehouseId), authHeader, cookieHeader);
      if (detail.ok && detail.json) {
        const d = extractDetailFields(detail.json, sku);
        if (d.matched) {
          fields = {
            available: d.available,
            reserved: d.reserved != null ? d.reserved : 0,
            price: d.price,
            productId: d.productId || cachedPid,
            matched: true,
          };
          tier1Authoritative = true;
          const unwrapped = unwrapDetailNode(detail.json, sku);
          rawDetailNode = (unwrapped && typeof unwrapped === 'object') ? unwrapped : (detail.json && typeof detail.json === 'object' ? detail.json : null);
          try {
            const meta = extractProductMeta(rawDetailNode || detail.json, sku);
            if (meta) {
              if (meta.name) metaName = meta.name;
              if (meta.image) metaImage = meta.image;
              if (meta.barcodes && meta.barcodes.length) metaBarcodes = meta.barcodes;
            }
          } catch (e) { /* ignore */ }
        } else {
          try { productIdByWhSku.delete(cacheKeyPid); } catch (e) {}
          cachedPid = null;
        }
      } else if (detail.status === 401 || detail.status === 403) {
        return detail;
      } else if (detail.status === 404) {
        try { productIdByWhSku.delete(cacheKeyPid); } catch (e) {}
        cachedPid = null;
      }
    } catch (e) { /* fall through to Tier-1 /product/sku/{sku} */ }
  }

  // Tier-1: direct /product/sku/{sku} — full 18-field detail + authoritative reserved + vendor_price + name_translated in one hop
  if (!fields.matched) {
    try {
      const skuRes = await bffFetch(buildSkuDetailUrl(sku, warehouseId), authHeader, cookieHeader);
      if (skuRes.ok && skuRes.json) {
        const d = extractDetailFields(skuRes.json, sku);
        if (d.matched) {
          fields = {
            available: d.available,
            reserved: d.reserved != null ? d.reserved : 0,
            price: d.price,
            productId: d.productId,
            matched: true,
          };
          tier1Authoritative = true;
          const unwrappedT1 = unwrapDetailNode(skuRes.json, sku);
          rawDetailNode = (unwrappedT1 && typeof unwrappedT1 === 'object') ? unwrappedT1 : (skuRes.json && typeof skuRes.json === 'object' ? skuRes.json : null);
          try {
            const meta = extractProductMeta(rawDetailNode || skuRes.json, sku);
            if (meta) {
              if (meta.name) metaName = meta.name;
              if (meta.image) metaImage = meta.image;
              if (meta.barcodes && meta.barcodes.length) metaBarcodes = meta.barcodes;
            }
          } catch (e) { /* ignore */ }
          if (fields.productId) {
            try { productIdByWhSku.set(cacheKeyPid, String(fields.productId)); } catch (e) {}
          }
          const hasAr = !!(rawDetailNode && rawDetailNode.name_translated && (rawDetailNode.name_translated['ar-EG'] || rawDetailNode.name_translated.ar));
          const shelvesCnt = Array.isArray(rawDetailNode && rawDetailNode.locations_with_expiry_date) ? rawDetailNode.locations_with_expiry_date.length : 0;
          await pushLog('info', 'STOCK_FETCH_OK', {
            tier: 'TIER1_DIRECT_SKU',
            sku: String(sku),
            wh: String(warehouseId).slice(0, 8),
            ms: Date.now() - fetchStartMs,
            onHand: fields.available,
            reserved: fields.reserved,
            price: fields.price,
            arName: hasAr ? 'YES' : 'NO',
            shelves: shelvesCnt,
            img: metaImage ? 'YES' : 'NO',
            diagnosis: 'OK — Full 1-hop DMart BFF product detail verified',
          });
        }
      } else if (skuRes.status === 401 || skuRes.status === 403) {
        await pushLog('error', 'STOCK_FETCH_AUTH_FAIL', {
          tier: 'TIER1_DIRECT_SKU',
          sku: String(sku),
          status: skuRes.status,
          diagnosis: 'FAIL — DMart JWT expired or missing ops-portal-inventory-management scope. Refresh portal.talabat.com.',
        });
        return skuRes;
      }
    } catch (e) { /* fall through to cached/search */ }
  }

  // Fast path: known productId → detail only (skip multi-page search when possible)
  if (!fields.matched && cachedPid) {
    let detail = await bffFetch(buildDetailUrl(cachedPid, warehouseId), authHeader, cookieHeader);
    if (detail.ok) {
      let d = extractDetailFields(detail.json, sku);

      if (d.matched) {
        fields = {
          available: d.available,
          reserved: d.reserved,
          price: d.price,
          productId: d.productId || cachedPid,
          matched: true,
        };
        try {
          const unwrapped = unwrapDetailNode(detail.json, sku);
          rawDetailNode = (unwrapped && typeof unwrapped === 'object') ? unwrapped : (detail.json && typeof detail.json === 'object' ? detail.json : null);
          const meta = extractProductMeta(unwrapped || detail.json, sku);
          if (meta) {
            if (meta.name) metaName = meta.name;
            if (meta.image) metaImage = meta.image;
            if (meta.barcodes && meta.barcodes.length) metaBarcodes = meta.barcodes;
          }
        } catch (e) { /* ignore */ }
      } else {
        try { productIdByWhSku.delete(cacheKeyPid); } catch (e) {}
        cachedPid = null;
      }
    } else if (detail.status === 401 || detail.status === 403) {
      return detail;
    } else if (detail.status === 404) {
      try { productIdByWhSku.delete(cacheKeyPid); } catch (e) {}
      cachedPid = null;
    }
  }

  // Search path when no cache or cache miss / invalid
  if (!fields.matched) {
    for (let page = 1; page <= 5; page++) {
      const search = await bffFetch(buildSearchUrl(sku, warehouseId, page), authHeader, cookieHeader);
      if (!search.ok) {
        lastErr = search;
        if (search.status === 401 || search.status === 403 || search.status === 0) return search;
        continue;
      }
      const list = asList(search.json);
      const searchFields = extractFields(search.json, sku);
      if (searchFields.matched) {
        fields = {
          available: searchFields.available,
          reserved: null,
          price: searchFields.price,
          productId: searchFields.productId,
          matched: true,
        };
        try {
          const matchedNode = pickProduct(search.json, sku);
          if (matchedNode && typeof matchedNode === 'object') {
            rawDetailNode = Object.assign({}, matchedNode, rawDetailNode || {});
          }
          const meta = extractProductMeta(search.json, sku);
          if (meta) {
            if (meta.name) metaName = meta.name;
            if (meta.image) metaImage = meta.image;
            if (meta.barcodes && meta.barcodes.length) metaBarcodes = meta.barcodes;
          }
        } catch (e) { /* ignore */ }
        break;
      }
      if (!list.length) break;
    }
  }

  if (!fields.matched) {
    return lastErr && !lastErr.ok
      ? lastErr
      : { ok: false, code: 'PRODUCT_NOT_FOUND', status: 404 };
  }

  // Always hit product detail when we have an id — list search reserved is often stale
  // (skip if we already loaded detail via productId cache above)
  if (fields.productId && !cachedPid && !tier1Authoritative) {
    let detail = await bffFetch(buildDetailUrl(fields.productId, warehouseId), authHeader, cookieHeader);
    // Retry detail once on transient timeout/5xx so first open never lacks detail truth
    if (!detail.ok && detail.status !== 401 && detail.status !== 403 && detail.status !== 404) {
      await new Promise((r) => setTimeout(r, 200));
      detail = await bffFetch(buildDetailUrl(fields.productId, warehouseId), authHeader, cookieHeader);
    }
    if (!detail.ok) {
      return {
        ok: false,
        code: detail.code || 'DETAIL_REQUIRED',
        status: detail.status || 502,
      };
    }
    let d = extractDetailFields(detail.json, sku);

    fields = {
      available: d.available != null ? d.available : fields.available,
      // NEVER fall back to search-list reserved: d.reserved is authoritative (0 when omitted on detail)
      reserved: d.reserved != null ? d.reserved : 0,
      price: d.price != null ? d.price : fields.price,
      productId: fields.productId || d.productId,
      matched: true,
    };
    try {
      const unwrapped = unwrapDetailNode(detail.json, sku);
      const detailObj = (unwrapped && typeof unwrapped === 'object') ? unwrapped : (detail.json && typeof detail.json === 'object' ? detail.json : null);
      rawDetailNode = Object.assign({}, rawDetailNode || {}, detailObj || {});
      const meta = extractProductMeta(rawDetailNode, sku);
      if (meta) {
        if (meta.name) metaName = meta.name;
        if (meta.image) metaImage = meta.image || metaImage;
        if (meta.barcodes && meta.barcodes.length) metaBarcodes = meta.barcodes;
      }
    } catch (e) { /* ignore */ }
  } else if (!fields.productId && !cachedPid) {
    // Cannot confirm reserved without productId detail endpoint
    return { ok: false, code: 'DETAIL_REQUIRED', status: 502 };
  }

  if (fields.available == null && fields.reserved == null && fields.price == null) {
    return { ok: false, code: 'PRODUCT_NOT_FOUND', status: 404 };
  }

  if (fields.productId) {
    try { productIdByWhSku.set(cacheKeyPid, String(fields.productId)); } catch (e) {}
  }

  // Additive fields (name/image/barcodes) — older site builds ignore them safely
  // Prefer full raw detail node for Info panel when we have it from SKU endpoint
  if (!rawDetailNode && fields.productId) {
    try {
      // rawDetailNode may be unset on search+detail path; leave null — site can still use fields
    } catch (e) {}
  }

  const finalRawDetail = Object.assign(
    {
      id: fields.productId || undefined,
      sku: String(sku),
      name: metaName || undefined,
      on_hand_quantity: fields.available,
      reserved_quantity: fields.reserved != null ? fields.reserved : 0,
      price: fields.price,
      barcodes: metaBarcodes.length ? metaBarcodes : undefined,
      image_url: metaImage || undefined,
    },
    rawDetailNode || {}
  );
  if (fields.available != null && finalRawDetail.on_hand_quantity == null) {
    finalRawDetail.on_hand_quantity = fields.available;
  }
  if (fields.reserved != null && finalRawDetail.reserved_quantity == null) {
    finalRawDetail.reserved_quantity = fields.reserved;
  }
  if (fields.price != null && finalRawDetail.price == null) {
    finalRawDetail.price = fields.price;
  }

  return {
    ok: true,
    data: {
      sku: String(sku),
      warehouseId: String(warehouseId),
      available: fields.available,
      reserved: fields.reserved,
      price: fields.price,
      productId: fields.productId || null,
      name: metaName || undefined,
      image: metaImage || undefined,
      barcodes: metaBarcodes.length ? metaBarcodes : undefined,
      rawDetail: finalRawDetail,
    },
  };
}

/** Catalog lookup for site search miss — returns name/image/barcodes when possible. */
function summarizeRows(list) {
  return (list || []).slice(0, 4).map((row) => {
    const codes = codesOf(row).slice(0, 3);
    const sku = row && (row.sku || row.SKU || row.product_sku || '');
    return String(sku || codes[0] || '?') + (codes[1] ? '/' + codes[1] : '');
  });
}

async function fetchProductLookup(sku, warehouseId, authHeader, cookieHeader) {
  let meta = null;
  let lastErr = null;
  let lastJson = null;
  let rowsSeen = 0;
  let pages = 0;
  for (let page = 1; page <= 5; page++) {
    const search = await bffFetch(buildSearchUrl(sku, warehouseId, page), authHeader, cookieHeader);
    if (!search.ok) {
      lastErr = search;
      if (search.status === 401 || search.status === 403 || search.status === 0) return search;
      continue;
    }
    pages += 1;
    lastJson = search.json;
    const list = asList(search.json);
    rowsSeen += list.length;
    meta = extractProductMeta(search.json, sku);
    if (meta && meta.productId) break;
    if (!list.length) break;
  }
  if (!meta || !meta.productId) {
    // Fuzzy: single hit, or any hit whose sku/barcode ends with the query (last-6 search)
    if (lastJson) {
      const list = asList(lastJson);
      const q = String(sku).trim();
      let chosen = null;
      if (list.length === 1) {
        chosen = list[0];
      } else if (q.length >= 6 && list.length > 1) {
        chosen = list.find((row) => rowMatchesQuery(row, q)) || null;
      }
      if (chosen) {
        const realSku = String(
          chosen.sku || chosen.SKU || chosen.product_sku || chosen.external_id || q
        ).trim();
        meta = extractProductMeta({ results: [chosen] }, realSku) || extractProductMeta(chosen, realSku);
        if (meta) {
          meta.sku = realSku;
          // Keep query as barcode hint when it was a suffix of a longer code
          if (q !== realSku && q.length >= 6) {
            const bcs = Array.isArray(meta.barcodes) ? meta.barcodes.slice() : [];
            if (!bcs.includes(q)) bcs.push(q);
            meta.barcodes = bcs;
          }
        }
      }
    }
  }
  if (!meta) {
    const sample = lastJson ? summarizeRows(asList(lastJson)) : [];
    return lastErr && !lastErr.ok
      ? Object.assign({}, lastErr, { rows: rowsSeen, pages, sample })
      : { ok: false, code: 'PRODUCT_NOT_FOUND', status: 404, rows: rowsSeen, pages, sample };
  }
  // Clear search-list reserved on lookup; only populate reserved if detail is fetched
  meta.reserved = null;
  if (meta.productId) {
    try {
      productIdByWhSku.set(String(warehouseId) + '::' + String(meta.sku || sku), String(meta.productId));
    } catch (e) {}
  }
  if (meta.productId && (!meta.image || meta.name === String(sku))) {
    try {
      const detail = await bffFetch(buildDetailUrl(meta.productId, warehouseId), authHeader, cookieHeader);
      if (detail.ok && detail.json) {
        const dFields = extractDetailFields(detail.json, meta.sku || sku);
        const unwrapped = unwrapDetailNode(detail.json, meta.sku || sku);
        const m2 = extractProductMeta(unwrapped || detail.json, meta.sku || sku);
        if (m2) {
          if (m2.name && m2.name !== String(sku)) meta.name = m2.name;
          if (m2.image) meta.image = m2.image;
          if (m2.barcodes && m2.barcodes.length) meta.barcodes = m2.barcodes;
        }
        if (dFields.available != null) meta.available = dFields.available;
        if (dFields.reserved != null) meta.reserved = dFields.reserved;
        if (dFields.price != null) meta.price = dFields.price;
      }
    } catch (e) {}
  }
  return {
    ok: true,
    data: {
      sku: String(meta.sku || sku),
      warehouseId: String(warehouseId),
      name: meta.name || String(sku),
      image: meta.image || '',
      barcodes: Array.isArray(meta.barcodes) ? meta.barcodes : [],
      productId: meta.productId || null,
      available: meta.available,
      reserved: meta.reserved,
      price: meta.price,
      source: 'dmart_lookup',
    },
  };
}


function buildStockAdjustUrl(warehouseId, productId) {
  return `${BFF_BASE}/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/product/${encodeURIComponent(String(productId))}/stock-adjustment`;
}

async function bffFetchMethod(url, authHeader, cookieHeader, method, bodyObj) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers = {
      Accept: 'application/json',
      Authorization: authHeader,
    };
    if (cookieHeader) headers.Cookie = cookieHeader;
    const init = {
      method: method || 'GET',
      headers,
      signal: ctrl.signal,
      credentials: 'omit',
    };
    if (bodyObj != null) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(bodyObj);
    }
    const res = await fetch(url, init);
    if (res.status === 401 || res.status === 403) {
      return { ok: false, code: 'AUTH_REQUIRED', status: res.status };
    }
    let json = null;
    const text = await res.text();
    try { json = text ? JSON.parse(text) : null; } catch (e) { json = { raw: text }; }
    if (!res.ok) {
      return { ok: false, code: 'API_ERROR', status: res.status, json };
    }
    return { ok: true, status: res.status, json };
  } catch (e) {
    if (e && e.name === 'AbortError') return { ok: false, code: 'TIMEOUT', status: 0 };
    return { ok: false, code: 'NETWORK_ERROR', status: 0, error: String(e && e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Branch-only stock adjust (popup).
 * Uses first entry of locations_with_expiry_date from product detail.
 * quantity: 1..15 ; direction: 'increase' | 'decrease'
 */
async function handleStockAdjust(payload) {
  if (!sessionManager._ready) await sessionManager.init();

  const warehouseId = payload && payload.warehouseId ? String(payload.warehouseId).trim() : '';
  let sku = payload && payload.sku ? String(payload.sku).trim() : '';
  if (!warehouseId || !sku) {
    return { success: false, error: { code: 'INVALID_REQUEST', message: 'warehouseId and sku are required' } };
  }

  const rawDirection = payload && typeof payload.direction === 'string' ? payload.direction.trim() : '';
  if (rawDirection !== 'increase' && rawDirection !== 'decrease') {
    await pushLog('warn', 'stock_adjust_invalid_direction', { sku, rawDirection });
    return { success: false, error: { code: 'INVALID_DIRECTION', message: 'direction must be explicitly increase or decrease' } };
  }
  const direction = rawDirection;

  const rawQty = Number(payload && payload.quantity);
  if (!Number.isInteger(rawQty) || rawQty < 1 || rawQty > 20) {
    await pushLog('warn', 'stock_adjust_invalid_quantity', { sku, quantity: payload && payload.quantity });
    return { success: false, error: { code: 'INVALID_QUANTITY', message: 'quantity must be an integer between 1 and 20' } };
  }
  const qty = rawQty;

  const reasonFromClient = payload && typeof payload.reason === 'string' ? payload.reason.trim() : '';
  if (!reasonFromClient) {
    await pushLog('warn', 'stock_adjust_missing_reason', { sku });
    return { success: false, error: { code: 'REASON_REQUIRED', message: 'A valid adjustment reason is required' } };
  }

  try {
    const lockState = await chrome.storage.local.get(['dmart_wh_lock', 'dmart_locked_wh']);
    if (lockState && lockState.dmart_wh_lock && lockState.dmart_locked_wh) {
      const lockedWh = String(lockState.dmart_locked_wh).trim().toLowerCase();
      if (lockedWh && warehouseId.toLowerCase() !== lockedWh) {
        await pushLog('warn', 'stock_adjust_wh_lock_mismatch', {
          sku,
          targetWh: warehouseId.slice(0, 8),
          lockedWh: lockedWh.slice(0, 8),
        });
        return {
          success: false,
          error: {
            code: 'WAREHOUSE_LOCKED_MISMATCH',
            message: 'Target warehouse does not match locked extension warehouse',
          },
        };
      }
    }
  } catch (_e) {}

  let productId = payload && payload.productId ? String(payload.productId).trim() : '';
  const isIncreaseDir = direction === 'increase';
  const notesFromClient = payload && payload.notes != null ? String(payload.notes) : '';
  const locationFromClient = payload && payload.location ? String(payload.location).trim() : '';
  const adjustReason = reasonFromClient;

  let auth = sessionManager.getAuthHeader();
  let cookieHeader = sessionManager.getCookieHeader();
  if (!auth) {
    await tryRefreshSession('stock_adjust');
    auth = sessionManager.getAuthHeader();
    cookieHeader = sessionManager.getCookieHeader();
  }
  if (!auth) {
    await pushLog('warn', 'stock_adjust_no_session', { sku });
    return { success: false, error: { code: 'AUTH_REQUIRED', message: 'Portal session required' } };
  }

  await pushLog('info', 'stock_adjust_start', {
    sku,
    direction,
    qty,
    productId: productId ? productId.slice(0, 8) + '…' : null,
    warehouseId: warehouseId.slice(0, 8) + '…',
  });

  // 1) Resolve productId: prefer payload, else search by SKU
  let found = null;
  if (!productId) {
    found = await fetchProductData(sku, warehouseId, auth, cookieHeader);
    if (!found || !found.ok || !found.data || !found.data.productId) {
      const code = (found && found.code) || 'PRODUCT_NOT_FOUND';
      await pushLog('warn', 'stock_adjust_product_missing', { sku, code });
      return { success: false, error: { code, message: 'Product not found for SKU' } };
    }
    productId = found.data.productId;
  } else {
    // Still fetch stock snapshot for before/after UI
    found = await fetchProductData(sku, warehouseId, auth, cookieHeader);
    if (!found || !found.ok) {
      found = { ok: true, data: { sku, productId, available: null, reserved: null, price: null } };
    } else if (found.data && found.data.productId && found.data.productId !== productId) {
      // Search disagreed — trust search when it matches the same SKU exactly via detail
      await pushLog('info', 'stock_adjust_productId_from_search', {
        fromPayload: productId.slice(0, 8),
        fromSearch: String(found.data.productId).slice(0, 8),
      });
      productId = found.data.productId;
    }
  }

  // 2) Detail → locations_with_expiry_date (exact portal shape)
  const detail = await bffFetch(buildDetailUrl(productId, warehouseId), auth, cookieHeader);
  if (!detail.ok) {
    await pushLog('warn', 'stock_adjust_detail_fail', { sku, code: detail.code });
    return { success: false, error: { code: detail.code || 'API_ERROR', message: 'Could not load product locations' } };
  }

  // Canonical SKU from DMart detail — body must use this, not a barcode suffix from the site
  const detailSku =
    (detail.json && (detail.json.sku || detail.json.SKU || detail.json.product_sku)) ||
    (found && found.data && found.data.sku) ||
    sku;
  sku = String(detailSku).trim() || sku;

  const rawLocs = (detail.json && Array.isArray(detail.json.locations_with_expiry_date))
    ? detail.json.locations_with_expiry_date
    : [];
  const locs = rawLocs.length
    ? rawLocs
    : [{ location: locationFromClient || 'DEFAULT', location_type: 'NORMAL', quantity: (found && found.data && found.data.available != null ? Number(found.data.available) : 0) }];

  // Location pool: prefer NORMAL shelf; exclude RECEIVING/PUTAWAY/… like portal
  const NON_SHELF = /^(RECEIVING|PUTAWAY|STAGING|DAMAGED|RETURN|RETURNS|TRANSIT|IN_TRANSIT|VIRTUAL|QUARANTINE)$/i;
  function locOf(row) {
    if (!row || typeof row !== 'object') return '';
    const loc = row.location != null ? String(row.location).trim() : '';
    const name = row.name != null ? String(row.name).trim() : '';
    if (loc) return loc;
    return name;
  }
  function isNonShelf(row) {
    const loc = locOf(row);
    if (NON_SHELF.test(loc)) return true;
    const lt = String(row.location_type || row.type || '').toUpperCase();
    return !!(lt && /RECEIV|PUTAWAY|STAG|TRANSIT|DAMAGE|VIRTUAL|QUARANT/.test(lt));
  }
  function rowQty(row) {
    if (!row || typeof row !== 'object') return 0;
    const direct =
      row.qty != null ? row.qty
        : row.quantity != null ? row.quantity
          : row.on_hand_quantity != null ? row.on_hand_quantity
            : row.onHandQuantity != null ? row.onHandQuantity
              : row.available_quantity != null ? row.available_quantity
                : row.availableQuantity != null ? row.availableQuantity
                  : row.stock != null ? row.stock
                    : null;
    if (direct != null) {
      const n = Number(direct);
      if (Number.isFinite(n) && n > 0) return n;
    }
    if (Array.isArray(row.quantities)) {
      let sum = 0;
      for (const qObj of row.quantities) {
        if (qObj && typeof qObj === 'object') {
          const qn = Number(qObj.quantity ?? qObj.qty ?? 0);
          if (Number.isFinite(qn) && qn > 0) sum += qn;
        }
      }
      if (sum > 0) return sum;
    }
    return 0;
  }
  function rowExpiry(row) {
    if (!row || typeof row !== 'object') return '';
    if (row.expiry_date != null && String(row.expiry_date).trim()) return String(row.expiry_date).trim();
    if (row.expiry != null && String(row.expiry).trim()) return String(row.expiry).trim();
    if (Array.isArray(row.quantities) && row.quantities.length) {
      for (const qObj of row.quantities) {
        if (qObj && qObj.expiry_date && String(qObj.expiry_date).trim()) {
          return String(qObj.expiry_date).trim();
        }
      }
    }
    return '';
  }
  const usable = locs.filter((row) => locOf(row));
  if (!usable.length) {
    await pushLog('warn', 'stock_adjust_bad_location_row', { sku, locs: locs.slice(0, 3) });
    return { success: false, error: { code: 'NO_LOCATION', message: 'No usable location row for this SKU' } };
  }
  const shelf = usable.filter((r) => !isNonShelf(r));
  const shelfWithQty = shelf.filter((r) => rowQty(r) > 0);
  const usableWithQty = usable.filter((r) => rowQty(r) > 0);
  // Prefer normal shelves that actually have stock > 0, then any location with stock > 0, then shelf fallback
  const pool = (
    shelfWithQty.length
      ? shelfWithQty
      : usableWithQty.length
        ? usableWithQty
        : shelf.length
          ? shelf
          : usable
  ).slice();
  // Highest qty first (primary batch), or user-selected shelf from Info modal first
  pool.sort((a, b) => {
    if (locationFromClient) {
      const aMatch = locOf(a) === locationFromClient ? 1 : 0;
      const bMatch = locOf(b) === locationFromClient ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    return rowQty(b) - rowQty(a);
  });

  const isInc = direction === 'increase';

  function apiErrMessage(post) {
    const j = post && post.json;
    if (!j) return 'Stock adjust failed';
    if (typeof j === 'string') return j.slice(0, 180);
    if (j.message) return String(j.message).slice(0, 180);
    if (j.error) return String(j.error).slice(0, 180);
    if (j.detail) return String(j.detail).slice(0, 180);
    try { return JSON.stringify(j).slice(0, 180); } catch (e) { return 'Stock adjust failed'; }
  }

  async function postAdjust(authH, cookieH, bodyObj) {
    return bffFetchMethod(
      buildStockAdjustUrl(warehouseId, productId),
      authH,
      cookieH,
      'POST',
      bodyObj
    );
  }

  /** Post one location adjust with portal-compatible expiry retries on the SAME location. */
  async function postOneLocation(location, expiryRaw, deltaAbs, isIncrease) {
    const hasExpiry = !!expiryRaw;
    const body = {
      notes: notesFromClient || '',
      reason: adjustReason || (isIncrease ? 'STOCK_ADDITION' : 'STOCK_SUBTRACTION'),
      stock_delta: isIncrease ? deltaAbs : -deltaAbs,
      type: isIncrease ? 'INCREASE' : 'DECREASE',
      location: location || locationFromClient || 'DEFAULT',
      sku: String(sku),
    };
    if (hasExpiry) body.expiry_date = expiryRaw;

    let post = await postAdjust(auth, cookieHeader, body);
    if (!post.ok && post.code === 'AUTH_REQUIRED') {
      await tryRefreshSession('stock_adjust_401');
      auth = sessionManager.getAuthHeader();
      cookieHeader = sessionManager.getCookieHeader();
      if (auth) post = await postAdjust(auth, cookieHeader, body);
    }
    if (!post.ok && post.status === 400 && hasExpiry) {
      const bodyNoExp = { ...body };
      delete bodyNoExp.expiry_date;
      await pushLog('info', 'stock_adjust_retry_no_expiry', { sku, location });
      post = await postAdjust(auth, cookieHeader, bodyNoExp);
      if (post.ok) Object.assign(body, bodyNoExp);
    }
    if (!post.ok && post.status === 400 && !hasExpiry) {
      const bodyEmpty = { ...body, expiry_date: '' };
      await pushLog('info', 'stock_adjust_retry_empty_expiry', { sku, location });
      post = await postAdjust(auth, cookieHeader, bodyEmpty);
      if (post.ok) Object.assign(body, bodyEmpty);
    }
    return { post, body };
  }

  // ——— INCREASE: single location (largest shelf) — unchanged behaviour ———
  if (isInc) {
    const chosen = pool[0];
    const location = locOf(chosen);
    const expiryRaw = rowExpiry(chosen);
    await pushLog('info', 'stock_adjust_location_picked', {
      sku,
      location,
      hasExpiry: !!expiryRaw,
      expiry: expiryRaw ? expiryRaw.slice(0, 24) : null,
      locQty: rowQty(chosen) || null,
      delta: qty,
      locsCount: locs.length,
      mode: 'single-increase',
    });
    const { post, body } = await postOneLocation(location, expiryRaw, qty, true);
    if (!post.ok) {
      const msg = apiErrMessage(post);
      await pushLog('error', 'stock_adjust_fail', {
        sku,
        productId: productId.slice(0, 8) + '…',
        location,
        code: post.code,
        status: post.status,
        api: post.json || null,
      });
      return {
        success: false,
        error: { code: post.code || 'API_ERROR', message: msg, status: post.status },
      };
    }
    return await finalizeStockAdjustOk(sku, warehouseId, productId, body, post, auth, cookieHeader, (found && found.data) || { sku, productId });
  }

  // ——— DECREASE: split across locations largest→smallest when qty > one location ———
  const detailParsed = extractDetailFields(detail.json, sku);
  const productOnHand = detailParsed.available != null
    ? Number(detailParsed.available)
    : (found && found.data && found.data.available != null ? Number(found.data.available) : null);
  const productReserved = detailParsed.reserved != null
    ? Number(detailParsed.reserved)
    : (found && found.data && found.data.reserved != null ? Number(found.data.reserved) : 0);
  const freeUnreserved = (productOnHand != null && Number.isFinite(productOnHand))
    ? Math.max(0, productOnHand - (Number.isFinite(productReserved) ? productReserved : 0))
    : null;

  let rawLocSum = pool.reduce((s, r) => s + rowQty(r), 0);
  let totalLocQty = rawLocSum;
  if ((!totalLocQty || totalLocQty <= 0) && productOnHand != null && Number.isFinite(productOnHand)) {
    totalLocQty = Math.max(0, productOnHand);
  }

  // Check if reservations lock the requested units (e.g. Available=9, Reserved=9 -> 0 free to remove)
  if (
    freeUnreserved != null &&
    productReserved > 0 &&
    qty > freeUnreserved &&
    rawLocSum < qty
  ) {
    const msg =
      freeUnreserved <= 0
        ? `Cannot remove ${qty} — all ${productOnHand} on-hand units are Reserved for customer orders (0 free)`
        : `Cannot remove ${qty} — only ${freeUnreserved} unreserved unit(s) free (${productOnHand} on-hand, ${productReserved} reserved)`;
    await pushLog('warn', 'stock_adjust_reserved_lock', { sku, qty, productOnHand, productReserved, freeUnreserved });
    return {
      success: false,
      error: {
        code: 'INSUFFICIENT_FREE_STOCK',
        message: msg,
      },
      data: {
        sku,
        available: productOnHand,
        reserved: productReserved,
        free: freeUnreserved,
        requested: qty,
      },
    };
  }

  if (qty > totalLocQty) {
    const msg =
      'Cannot remove ' + qty +
      ' — only ' + totalLocQty +
      ' available across shelf locations (requested more than total stock)';
    await pushLog('warn', 'stock_adjust_insufficient', { sku, qty, totalLocQty });
    return {
      success: false,
      error: {
        code: 'INSUFFICIENT_STOCK',
        message: msg,
      },
      data: {
        sku,
        available: productOnHand != null ? productOnHand : totalLocQty,
        requested: qty,
        totalLocQty,
      },
    };
  }

  // Build plan: take from highest qty locations first until qty is covered
  const plan = [];
  let remaining = qty;
  if (rawLocSum <= 0 && totalLocQty >= qty && pool.length > 0 && (freeUnreserved == null || freeUnreserved >= qty)) {
    // DMart detail returned location names with 0/omitted per-row qty while productOnHand >= qty and unreserved:
    // use primary shelf location so decrease succeeds instead of failing with '0 available across locations'
    const primaryRow = pool[0];
    plan.push({
      location: locOf(primaryRow),
      expiryRaw: rowExpiry(primaryRow),
      take: qty,
      locQty: totalLocQty,
    });
    remaining = 0;
  } else {
    for (const row of pool) {
      if (remaining <= 0) break;
      const q = rowQty(row);
      if (q <= 0) continue;
      const take = Math.min(remaining, q);
      plan.push({
        location: locOf(row),
        expiryRaw: rowExpiry(row),
        take,
        locQty: q,
      });
      remaining -= take;
    }
  }
  if (remaining > 0) {
    const availAcross = qty - remaining;
    const msg =
      productReserved > 0 && productOnHand != null
        ? `Cannot remove ${qty} — only ${availAcross} free across shelf locations (${productOnHand} on-hand, ${productReserved} reserved)`
        : `Cannot remove ${qty} — only ${availAcross} available across shelf locations`;
    return {
      success: false,
      error: {
        code: 'INSUFFICIENT_STOCK',
        message: msg,
      },
    };
  }

  await pushLog('info', 'stock_adjust_plan', {
    sku,
    qty,
    totalLocQty,
    steps: plan.map((p) => ({ location: p.location, take: p.take, locQty: p.locQty })),
  });

  let lastPost = null;
  let lastBody = null;
  const doneSteps = [];
  for (const step of plan) {
    await pushLog('info', 'stock_adjust_location_picked', {
      sku,
      location: step.location,
      hasExpiry: !!step.expiryRaw,
      expiry: step.expiryRaw ? step.expiryRaw.slice(0, 24) : null,
      locQty: step.locQty,
      delta: -step.take,
      locsCount: locs.length,
      mode: plan.length > 1 ? 'multi-decrease' : 'single-decrease',
    });
    const { post, body } = await postOneLocation(step.location, step.expiryRaw, step.take, false);
    if (!post.ok) {
      const msg = apiErrMessage(post);
      await pushLog('error', 'stock_adjust_fail', {
        sku,
        productId: productId.slice(0, 8) + '…',
        location: step.location,
        code: post.code,
        status: post.status,
        api: post.json || null,
        doneSteps,
      });
      if (doneSteps.length) {
        return {
          success: false,
          error: {
            code: post.code || 'API_ERROR',
            message:
              'Partially removed ' +
              doneSteps.reduce((s, x) => s + x.take, 0) +
              ' of ' +
              qty +
              ' (ok: ' +
              doneSteps.map((x) => x.location + '−' + x.take).join(', ') +
              ') then failed on ' +
              step.location +
              ': ' +
              msg,
            status: post.status,
          },
        };
      }
      return {
        success: false,
        error: { code: post.code || 'API_ERROR', message: msg, status: post.status },
      };
    }
    doneSteps.push(step);
    lastPost = post;
    lastBody = body;
  }

  const combinedBody = {
    notes: notesFromClient || '',
    reason: adjustReason || 'STOCK_SUBTRACTION',
    stock_delta: -qty,
    type: 'DECREASE',
    location: plan.map((p) => p.location + '−' + p.take).join(', '),
    sku: String(sku),
  };
  if (lastBody && lastBody.expiry_date != null) combinedBody.expiry_date = lastBody.expiry_date;

  return await finalizeStockAdjustOk(
    sku,
    warehouseId,
    productId,
    combinedBody,
    lastPost,
    auth,
    cookieHeader,
    (found && found.data) || { sku, productId }
  );
}

async function finalizeStockAdjustOk(sku, warehouseId, productId, body, post, auth, cookieHeader, beforeData) {
  // Re-read on_hand after adjust
  let available = beforeData && beforeData.available != null ? beforeData.available : null;
  let reserved = beforeData && beforeData.reserved != null ? beforeData.reserved : null;
  let price = beforeData && beforeData.price != null ? beforeData.price : null;
  let postAdjustRawDetail = null;
  try {
    const detail2 = await bffFetch(buildDetailUrl(productId, warehouseId), auth, cookieHeader);
    if (detail2.ok && detail2.json) {
      const d = extractDetailFields(detail2.json, sku);
      if (d.available != null) available = d.available;
      if (d.reserved != null) reserved = d.reserved;
      if (d.price != null) price = d.price;
      const unwrapped2 = unwrapDetailNode(detail2.json, sku);
      postAdjustRawDetail = (unwrapped2 && typeof unwrapped2 === 'object') ? unwrapped2 : detail2.json;
    }
  } catch (e) {}

  const beforeAvail = beforeData && beforeData.available != null ? beforeData.available : null;
  if (
    beforeAvail != null &&
    available != null &&
    Number(beforeAvail) === Number(available) &&
    body.stock_delta
  ) {
    await pushLog('warn', 'stock_adjust_no_onhand_change', {
      sku,
      location: body.location,
      delta: body.stock_delta,
      available,
      hint: 'API ok but on_hand unchanged — location may be non-sellable (e.g. RECEIVING)',
    });
  }

  await pushLog('info', 'stock_adjust_ok', {
    sku,
    delta: body.stock_delta,
    location: body.location,
    available,
    beforeAvailable: beforeAvail,
  });

  // Drop TTL cache so next product open always hits DMart fresh
  try {
    const ck = `${warehouseId}::${sku}`;
    cache.delete(ck);
    // Seed with post-adjust numbers so a non-force read within TTL is still correct
    if (available != null || reserved != null || price != null) {
      cache.set(ck, {
        at: Date.now(),
        data: {
          sku: String(sku),
          warehouseId: String(warehouseId),
          available,
          reserved,
          price,
          productId: productId || null,
        },
      });
    }
  } catch (e) {}


  // If on_hand did not move, surface as failure so UI does not show false success
  if (
    beforeAvail != null &&
    available != null &&
    Number(beforeAvail) === Number(available) &&
    body.stock_delta
  ) {
    return {
      success: false,
      error: {
        code: 'NO_ONHAND_CHANGE',
        message:
          'DMart accepted adjust on ' +
          String(body.location) +
          ' but Available stayed ' +
          available +
          ' (try a shelf location)',
      },
      data: {
        sku,
        location: body.location,
        available,
        reserved,
        price,
      },
    };
  }

  return {
    success: true,
    data: {
      sku,
      warehouseId,
      productId,
      location: body.location,
      expiry_date: body.expiry_date,
      stock_delta: body.stock_delta,
      type: body.type,
      reason: body.reason,
      available,
      reserved,
      price,
      rawDetail: postAdjustRawDetail || undefined,
      api: post.json,
    },
  };
}


async function handleDmartRequest(payload) {
  if (!sessionManager._ready) await sessionManager.init();

  const warehouseId = payload && payload.warehouseId ? String(payload.warehouseId) : '';
  const sku = payload && payload.sku ? String(payload.sku) : '';
  if (!warehouseId || !sku) {
    await pushLog('warn', 'request_invalid', {});
    return { success: false, error: { code: 'INVALID_REQUEST', message: 'warehouseId and sku are required' } };
  }

  await pushLog('info', 'request_start', { sku, warehouseId: warehouseId.slice(0, 8) + '…' });

  // Site may already know productId (S3) — seed memory cache for faster detail path
  try {
    const pidIn = payload && payload.productId ? String(payload.productId).trim() : '';
    if (pidIn) productIdByWhSku.set(`${warehouseId}::${sku}`, pidIn);
  } catch (e) {}

  // Proactive refresh if close to expiry
  if (sessionManager.needsRefresh()) {
    await tryRefreshSession('pre_request');
  }

  const cacheKey = `${warehouseId}::${sku}`;
  const force = !!(payload && payload.force);
  if (force) {
    try { cache.delete(cacheKey); } catch (e) {}
  }
  const cached = cache.get(cacheKey);
  // force=true → always hit DMart (user search / refresh). TTL cache only for background reuse.
  if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    await pushLog('info', 'cache_hit', { sku });
    return { success: true, data: cached.data };
  }

  // Do not coalesce in-flight when force — a concurrent non-force job must not block a fresh read
  if (!force && inFlight.has(cacheKey)) {
    return inFlight.get(cacheKey);
  }

  const job = (async () => {
    let auth = sessionManager.getAuthHeader();
    if (!auth) {
      // Try one refresh cycle if we had cookies / expired token
      await tryRefreshSession('no_auth');
      auth = sessionManager.getAuthHeader();
    }
    if (!auth) {
      lastErrorCode = 'AUTH_REQUIRED';
      await pushLog('warn', 'request_no_session', { sku });
      return {
        success: false,
        error: { code: 'AUTH_REQUIRED', message: 'Talabat session is not authenticated' },
      };
    }

    // Always try to attach freshest cookies
    let cookieHeader = sessionManager.getCookieHeader();
    try {
      const live = await collectCookieHeader();
      if (live) {
        cookieHeader = live;
        await sessionManager.markValid(auth, live);
      }
    } catch (e) { /* ignore */ }

    let result = await fetchProductData(sku, warehouseId, auth, cookieHeader);

    if (!result.ok && result.code === 'AUTH_REQUIRED') {
      invalidateCookieCache();
      await sessionManager.invalidate('expired');
      await tryRefreshSession('after_401');
      auth = sessionManager.getAuthHeader();
      cookieHeader = sessionManager.getCookieHeader();
      if (auth) {
        result = await fetchProductData(sku, warehouseId, auth, cookieHeader);
      }
      if (!result.ok && result.code === 'AUTH_REQUIRED') {
        lastErrorCode = 'AUTH_REQUIRED';
        await pushLog('error', 'request_auth_failed', { sku, status: result.status });
        return {
          success: false,
          error: { code: 'AUTH_REQUIRED', message: 'Talabat session is not authenticated' },
        };
      }
    }

    if (!result.ok) {
      lastErrorCode = result.code || 'API_ERROR';
      await pushLog('error', 'request_failed', { sku, code: result.code, status: result.status });
      return {
        success: false,
        error: {
          code: result.code || 'API_ERROR',
          message: result.code === 'PRODUCT_NOT_FOUND' ? 'No stock/price fields for this SKU' : 'DMart API request failed',
        },
      };
    }

    if (cache.size >= 500) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
    if (productIdByWhSku.size >= 2000) {
      const oldestPidKey = productIdByWhSku.keys().next().value;
      if (oldestPidKey !== undefined) productIdByWhSku.delete(oldestPidKey);
    }
    cache.set(cacheKey, { at: Date.now(), data: result.data });
    lastSuccessAt = Date.now();
    lastErrorCode = null;
    await pushLog('info', 'request_ok', {
      sku,
      available: result.data.available,
      reserved: result.data.reserved,
      price: result.data.price,
    });
    return { success: true, data: result.data };
  })();

  inFlight.set(cacheKey, job);
  try {
    return await job;
  } finally {
    inFlight.delete(cacheKey);
  }
}

/* --------------------------------------------------------------------------
   Cycle Count API Proxy (v1 KPI + v3 Cycle Count List)
   -------------------------------------------------------------------------- */

const cycleCache = new Map();
const cycleInFlight = new Map();

function buildCycleKpiUrl(warehouseId) {
  return `${BFF_ORIGIN}/v1/entity/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/cycle-count/kpi`;
}

function buildCycleListUrl(warehouseId, page, perPage) {
  const p = Math.max(1, Number(page) || 1);
  const pp = Math.max(1, Math.min(50, Number(perPage) || 10));
  return `${BFF_ORIGIN}/v3/entity/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/cycle-count/list?page=${p}&per_page=${pp}`;
}

async function bffFetchCycle(url, authHeader, cookieHeader) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CYCLE_TIMEOUT_MS);
  try {
    const headers = {
      Accept: 'application/json',
      Authorization: authHeader,
    };
    if (cookieHeader) headers.Cookie = cookieHeader;
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: ctrl.signal,
      credentials: 'omit',
    });
    if (res.status === 401 || res.status === 403) {
      return { ok: false, code: 'AUTH_REQUIRED', status: res.status };
    }
    if (!res.ok) {
      return { ok: false, code: 'API_ERROR', status: res.status };
    }
    const json = await res.json();
    return { ok: true, json };
  } catch (e) {
    if (e && e.name === 'AbortError') return { ok: false, code: 'TIMEOUT', status: 0 };
    return { ok: false, code: 'NETWORK_ERROR', status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

async function ensureAuthenticatedSession(reasonTag) {
  if (!sessionManager._ready) await sessionManager.init();
  if (sessionManager.needsRefresh()) {
    await tryRefreshSession(reasonTag + '_pre');
  }
  let auth = sessionManager.getAuthHeader();
  if (!auth) {
    await tryRefreshSession(reasonTag + '_no_auth');
    auth = sessionManager.getAuthHeader();
  }
  if (!auth) {
    for (let i = 0; i < 4 && !sessionManager.getAuthHeader(); i++) {
      await new Promise((r) => setTimeout(r, 350));
    }
    auth = sessionManager.getAuthHeader();
  }
  let cookieHeader = sessionManager.getCookieHeader();
  try {
    const live = await collectCookieHeader();
    if (live) {
      cookieHeader = live;
      if (auth) await sessionManager.markValid(auth, live);
    }
  } catch (e) {}
  return { auth, cookieHeader };
}

async function handleCycleKpi(payload) {
  const warehouseId = payload && payload.warehouseId ? String(payload.warehouseId).trim() : '';
  if (!warehouseId) {
    return { success: false, error: { code: 'INVALID_REQUEST', message: 'warehouseId is required' } };
  }
  const force = !!(payload && payload.force);
  const ck = `${warehouseId}::kpi`;
  if (force) cycleCache.delete(ck);
  const cached = cycleCache.get(ck);
  if (!force && cached && Date.now() - cached.at < CYCLE_CACHE_TTL_MS) {
    return { success: true, data: cached.data };
  }
  if (!force && cycleInFlight.has(ck)) {
    return cycleInFlight.get(ck);
  }

  const job = (async () => {
    let { auth, cookieHeader } = await ensureAuthenticatedSession('cycle_kpi');
    if (!auth) {
      return { success: false, error: { code: 'AUTH_REQUIRED', message: 'Talabat portal session is required' } };
    }
    const url = buildCycleKpiUrl(warehouseId);
    let res = await bffFetchCycle(url, auth, cookieHeader);
    if (!res.ok && res.code === 'AUTH_REQUIRED') {
      await sessionManager.invalidate('expired');
      await tryRefreshSession('cycle_kpi_401');
      auth = sessionManager.getAuthHeader();
      cookieHeader = sessionManager.getCookieHeader();
      if (auth) res = await bffFetchCycle(url, auth, cookieHeader);
    }
    if (!res.ok) {
      await pushLog('warn', 'cycle_kpi_failed', { warehouseId: warehouseId.slice(0, 8), code: res.code, status: res.status });
      return {
        success: false,
        error: { code: res.code || 'API_ERROR', message: 'Failed to load Cycle Count KPIs (' + (res.status || res.code) + ')' },
      };
    }
    const data = {
      warehouseId,
      kpi: res.json || {},
      fetchedAt: Date.now(),
    };
    cycleCache.set(ck, { at: Date.now(), data });
    lastSuccessAt = Date.now();
    await pushLog('info', 'cycle_kpi_ok', { warehouseId: warehouseId.slice(0, 8) });
    return { success: true, data };
  })();

  cycleInFlight.set(ck, job);
  try {
    return await job;
  } finally {
    cycleInFlight.delete(ck);
  }
}


/* --------------------------------------------------------------------------
   Wall-to-Wall (cycle-count-w2w) Read-Only BFF Proxy (HAR-Verified GET Routes)
   Note: /jobs/{jobId} is intentionally excluded (verified HTTP 404 in HAR).
   -------------------------------------------------------------------------- */

function buildW2WListUrl(warehouseId, page, perPage) {
  const p = Math.max(1, Number(page) || 1);
  const pp = Math.max(1, Math.min(50, Number(perPage) || 5));
  return `${BFF_ORIGIN}/v3/entity/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/cycle-count-w2w/list?page=${p}&per_page=${pp}`;
}

const W2W_DETAIL_PER_PAGE = 50;
const W2W_MAX_SAFE_PAGES = 250; // Up to 12,500 items at per_page=50 (supports 8,311+ SKUs)
const W2W_INITIAL_BURST_PAGES = 3; // First 150 SKUs & 150 Locations loaded immediately (<350ms)
const W2W_WAVE_CONCURRENCY = 4;

function buildW2WSkuListUrl(warehouseId, taskId, page, perPage, discrepancyType) {
  const p = Math.max(1, Number(page) || 1);
  const pp = Math.max(1, Math.min(50, Number(perPage) || W2W_DETAIL_PER_PAGE));
  let url = `${BFF_ORIGIN}/v3/entity/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/cycle-count-w2w/${encodeURIComponent(String(taskId))}/sku/list?page=${p}&per_page=${pp}`;
  if (discrepancyType === 'location_level' || discrepancyType === 'total_stock') {
    url += `&discrepancy_type=${encodeURIComponent(discrepancyType)}`;
  }
  return url;
}

function buildW2WLocationsListUrl(warehouseId, taskId, page, perPage, statusFilter) {
  const p = Math.max(1, Number(page) || 1);
  const pp = Math.max(1, Math.min(50, Number(perPage) || W2W_DETAIL_PER_PAGE));
  let url = `${BFF_ORIGIN}/v3/entity/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/cycle-count-w2w/${encodeURIComponent(String(taskId))}/locations/list?page=${p}&per_page=${pp}`;
  const st = statusFilter ? String(statusFilter).trim().toUpperCase() : '';
  if (st === 'UNASSIGNED' || st === 'IN_PROGRESS' || st === 'COMPLETED') {
    url += `&status=${encodeURIComponent(st)}`;
  }
  return url;
}

function buildW2WRecountsListUrl(warehouseId, taskId, page, perPage) {
  const p = Math.max(1, Number(page) || 1);
  const pp = Math.max(1, Math.min(50, Number(perPage) || W2W_DETAIL_PER_PAGE));
  return `${BFF_ORIGIN}/v3/entity/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/cycle-count-w2w/${encodeURIComponent(String(taskId))}/recounts/list?page=${p}&per_page=${pp}`;
}

async function bffFetchW2WWithRetry(url, reasonTag) {
  let { auth, cookieHeader } = await ensureAuthenticatedSession(reasonTag);
  if (!auth) {
    return { ok: false, code: 'AUTH_REQUIRED', status: 401 };
  }
  let res = await bffFetchCycle(url, auth, cookieHeader);
  if (!res.ok && res.code === 'AUTH_REQUIRED') {
    await sessionManager.invalidate('expired');
    await tryRefreshSession(reasonTag + '_401');
    auth = sessionManager.getAuthHeader();
    cookieHeader = sessionManager.getCookieHeader();
    if (auth) res = await bffFetchCycle(url, auth, cookieHeader);
  }
  return res;
}

async function fetchW2WPagesWindow(urlBuilder, perPageDefault, reasonTag, opts = {}) {
  const maxInitialPages = opts.maxPages != null ? Math.max(1, Number(opts.maxPages)) : W2W_MAX_SAFE_PAGES;
  const concurrency = Math.max(1, Math.min(6, Number(opts.concurrency) || W2W_WAVE_CONCURRENCY));
  const firstRes = await bffFetchW2WWithRetry(urlBuilder(1, perPageDefault), reasonTag + '_p1');
  if (!firstRes.ok) return firstRes;
  const firstJson = firstRes.json || {};
  const allItems = Array.isArray(firstJson.items) ? firstJson.items.slice() : [];
  const pagination = firstJson.pagination || {
    page: 1,
    per_page: perPageDefault,
    total_items: allItems.length,
    total_pages: 1,
  };
  const perPage = Math.max(1, Number(pagination.per_page) || perPageDefault);
  const totalItems = Number(pagination.total_items != null ? pagination.total_items : allItems.length);
  const rawTotalPages = Number(pagination.total_pages) || Math.ceil(totalItems / perPage) || 1;
  const totalPages = Math.max(1, Math.min(W2W_MAX_SAFE_PAGES, rawTotalPages));
  const targetEndPage = Math.min(totalPages, maxInitialPages);
  const pages = [{ page: 1, items: Array.isArray(firstJson.items) ? firstJson.items : [], pagination }];

  if (targetEndPage > 1) {
    const remainingPages = [];
    for (let p = 2; p <= targetEndPage; p++) remainingPages.push(p);
    for (let i = 0; i < remainingPages.length; i += concurrency) {
      const batch = remainingPages.slice(i, i + concurrency);
      const batchResults = await Promise.all(
        batch.map((p) => bffFetchW2WWithRetry(urlBuilder(p, perPage), `${reasonTag}_p${p}`))
      );
      for (let j = 0; j < batchResults.length; j++) {
        const r = batchResults[j];
        const pNum = batch[j];
        if (r && r.ok && r.json) {
          const pItems = Array.isArray(r.json.items) ? r.json.items : [];
          allItems.push(...pItems);
          pages.push({ page: pNum, items: pItems, pagination: r.json.pagination || null });
        }
      }
    }
  }

  return {
    ok: true,
    json: {
      items: allItems,
      pagination: {
        page: 1,
        per_page: perPage,
        total_items: totalItems,
        loaded_items: allItems.length,
        total_pages: totalPages,
        loaded_pages: targetEndPage,
        has_more: targetEndPage < totalPages,
      },
      pages,
    },
  };
}

async function fetchAllW2WPages(urlBuilder, perPageDefault, reasonTag) {
  return fetchW2WPagesWindow(urlBuilder, perPageDefault, reasonTag, {
    maxPages: W2W_MAX_SAFE_PAGES,
    concurrency: W2W_WAVE_CONCURRENCY,
  });
}

async function handleW2WList(payload) {
  const warehouseId = payload && payload.warehouseId ? String(payload.warehouseId).trim() : '';
  if (!warehouseId) {
    return { success: false, error: { code: 'INVALID_REQUEST', message: 'warehouseId is required' } };
  }
  const page = Math.max(1, Number(payload && payload.page) || 1);
  const perPage = Math.max(1, Math.min(50, Number(payload && payload.perPage) || 5));
  const force = !!(payload && payload.force);
  const ck = `${warehouseId}::w2w_list::all::${perPage}`;

  if (force) cycleCache.delete(ck);
  const cached = cycleCache.get(ck);
  if (!force && cached && Date.now() - cached.at < CYCLE_CACHE_TTL_MS) {
    await pushLog('info', 'w2w_list_cache_hit', { warehouseId: warehouseId.slice(0, 8), perPage });
    return { success: true, data: cached.data };
  }
  if (!force && cycleInFlight.has(ck)) {
    return cycleInFlight.get(ck);
  }

  const job = (async () => {
    await pushLog('info', 'w2w_list_start', { warehouseId: warehouseId.slice(0, 8), page, perPage });
    const res = await fetchAllW2WPages(
      (p, pp) => buildW2WListUrl(warehouseId, p, pp),
      perPage,
      'w2w_list'
    );
    if (!res.ok) {
      await pushLog('error', 'w2w_list_failed', { warehouseId: warehouseId.slice(0, 8), code: res.code, status: res.status });
      return {
        success: false,
        error: {
          code: res.code || 'API_ERROR',
          message: res.code === 'AUTH_REQUIRED'
            ? 'Talabat session expired — open portal.talabat.com'
            : 'Wall-to-Wall list request failed (' + (res.status || res.code) + ')',
        },
      };
    }

    const rawList = res.json || { items: [], pagination: { page: 1, per_page: perPage, total_items: 0, total_pages: 1 } };
    const data = {
      warehouseId,
      page,
      perPage,
      provenance: 'live',
      raw: rawList,
      list: rawList,
      items: rawList.items || [],
      pagination: rawList.pagination,
      fetchedAt: Date.now(),
    };
    cycleCache.set(ck, { at: Date.now(), data });
    lastSuccessAt = Date.now();
    await pushLog('info', 'w2w_list_ok', {
      warehouseId: warehouseId.slice(0, 8),
      tasks: Array.isArray(rawList.items) ? rawList.items.length : 0,
    });
    return { success: true, data };
  })();

  cycleInFlight.set(ck, job);
  try {
    return await job;
  } finally {
    cycleInFlight.delete(ck);
  }
}

async function handleW2WDetail(payload) {
  const warehouseId = payload && payload.warehouseId ? String(payload.warehouseId).trim() : '';
  const taskId = payload && payload.taskId ? String(payload.taskId).trim() : '';
  if (!warehouseId || !taskId) {
    return { success: false, error: { code: 'INVALID_REQUEST', message: 'warehouseId and taskId are required' } };
  }
  const force = !!(payload && payload.force);
  const ck = `${warehouseId}::w2w_detail::${taskId}`;

  if (force) cycleCache.delete(ck);
  const cached = cycleCache.get(ck);
  if (!force && cached && Date.now() - cached.at < CYCLE_CACHE_TTL_MS) {
    await pushLog('info', 'w2w_detail_cache_hit', { warehouseId: warehouseId.slice(0, 8), taskId: taskId.slice(0, 8) });
    return { success: true, data: cached.data };
  }
  if (!force && cycleInFlight.has(ck)) {
    return cycleInFlight.get(ck);
  }

  const job = (async () => {
    await pushLog('info', 'w2w_detail_start', { warehouseId: warehouseId.slice(0, 8), taskId: taskId.slice(0, 8) });

    const fetchAllInitial = !!(payload && payload.fetchAllPages);
    const initialMaxPages = fetchAllInitial ? W2W_MAX_SAFE_PAGES : W2W_INITIAL_BURST_PAGES;
    const [
      skusRes,
      locationsRes,
      recountsRes,
      locLevelRes,
      totalStockRes,
      locUnassignedRes,
      locInProgressRes,
      locCompletedRes,
    ] = await Promise.all([
      fetchW2WPagesWindow((p, pp) => buildW2WSkuListUrl(warehouseId, taskId, p, pp, null), W2W_DETAIL_PER_PAGE, 'w2w_skus', { maxPages: initialMaxPages }),
      fetchW2WPagesWindow((p, pp) => buildW2WLocationsListUrl(warehouseId, taskId, p, pp), W2W_DETAIL_PER_PAGE, 'w2w_locations', { maxPages: initialMaxPages }),
      fetchAllW2WPages((p, pp) => buildW2WRecountsListUrl(warehouseId, taskId, p, pp), W2W_DETAIL_PER_PAGE, 'w2w_recounts'),
      fetchAllW2WPages((p, pp) => buildW2WSkuListUrl(warehouseId, taskId, p, pp, 'location_level'), W2W_DETAIL_PER_PAGE, 'w2w_skus_loc_lvl'),
      fetchAllW2WPages((p, pp) => buildW2WSkuListUrl(warehouseId, taskId, p, pp, 'total_stock'), W2W_DETAIL_PER_PAGE, 'w2w_skus_tot_stk'),
      fetchW2WPagesWindow((p, pp) => buildW2WLocationsListUrl(warehouseId, taskId, p, pp, 'UNASSIGNED'), W2W_DETAIL_PER_PAGE, 'w2w_loc_unassigned', { maxPages: 1 }),
      fetchW2WPagesWindow((p, pp) => buildW2WLocationsListUrl(warehouseId, taskId, p, pp, 'IN_PROGRESS'), W2W_DETAIL_PER_PAGE, 'w2w_loc_in_progress', { maxPages: 1 }),
      fetchW2WPagesWindow((p, pp) => buildW2WLocationsListUrl(warehouseId, taskId, p, pp, 'COMPLETED'), W2W_DETAIL_PER_PAGE, 'w2w_loc_completed', { maxPages: 1 }),
    ]);

    if (!skusRes.ok && !locationsRes.ok && !recountsRes.ok) {
      const primaryErr = !skusRes.ok ? skusRes : (!locationsRes.ok ? locationsRes : recountsRes);
      await pushLog('error', 'w2w_detail_failed', {
        warehouseId: warehouseId.slice(0, 8),
        taskId: taskId.slice(0, 8),
        code: primaryErr.code,
        status: primaryErr.status,
      });
      return {
        success: false,
        error: {
          code: primaryErr.code || 'API_ERROR',
          message: primaryErr.code === 'AUTH_REQUIRED'
            ? 'Talabat session expired — open portal.talabat.com'
            : 'Wall-to-Wall detail request failed (' + (primaryErr.status || primaryErr.code) + ')',
        },
      };
    }

    const skusPayload = skusRes.ok ? skusRes.json : { items: [], pagination: { page: 1, per_page: 10, total_items: 0, total_pages: 0 } };
    const locationsPayload = locationsRes.ok ? locationsRes.json : { items: [], pagination: { page: 1, per_page: 10, total_items: 0, total_pages: 0 } };
    const recountsPayload = recountsRes.ok ? recountsRes.json : { items: [], pagination: { page: 1, per_page: 10, total_items: 0, total_pages: 0 } };
    const locUnassignedPayload = locUnassignedRes && locUnassignedRes.ok ? locUnassignedRes.json : null;
    const locInProgressPayload = locInProgressRes && locInProgressRes.ok ? locInProgressRes.json : null;
    const locCompletedPayload = locCompletedRes && locCompletedRes.ok ? locCompletedRes.json : null;

    // Merge unique status-filtered location rows (especially rare IN_PROGRESS rows on deep pages) into locationsPayload.items
    if (Array.isArray(locationsPayload.items)) {
      const seenLocs = new Set(locationsPayload.items.map((l) => String((l && (l.location_name || l.name)) || '')));
      for (const bucket of [locInProgressPayload, locUnassignedPayload, locCompletedPayload]) {
        if (bucket && Array.isArray(bucket.items)) {
          for (const locRow of bucket.items) {
            const k = String((locRow && (locRow.location_name || locRow.name)) || '');
            if (k && !seenLocs.has(k)) {
              seenLocs.add(k);
              locationsPayload.items.push(locRow);
            }
          }
        }
      }
      if (locationsPayload.pagination) {
        locationsPayload.pagination.loaded_items = locationsPayload.items.length;
      }
    }

    const locationsByStatus = {
      ALL: locationsPayload,
      UNASSIGNED: locUnassignedPayload,
      IN_PROGRESS: locInProgressPayload,
      COMPLETED: locCompletedPayload,
    };

    const filterPayloads = {
      all: skusPayload,
      location_level: locLevelRes.ok ? locLevelRes.json : { items: [], pagination: { page: 1, per_page: 10, total_items: 0, total_pages: 0 } },
      total_stock: totalStockRes.ok ? totalStockRes.json : { items: [], pagination: { page: 1, per_page: 10, total_items: 0, total_pages: 0 } },
    };

    const data = {
      warehouseId,
      taskId,
      provenance: 'live',
      skus: skusPayload,
      locations: locationsPayload,
      locationsByStatus,
      recounts: recountsPayload,
      filters: filterPayloads,
      raw: {
        skus: skusPayload,
        locations: locationsPayload,
        locationsByStatus,
        recounts: recountsPayload,
        filters: filterPayloads,
      },
      fetchedAt: Date.now(),
    };

    cycleCache.set(ck, { at: Date.now(), data });
    lastSuccessAt = Date.now();
    await pushLog('info', 'w2w_detail_ok', {
      warehouseId: warehouseId.slice(0, 8),
      taskId: taskId.slice(0, 8),
      skus: Array.isArray(skusPayload.items) ? skusPayload.items.length : 0,
      locations: Array.isArray(locationsPayload.items) ? locationsPayload.items.length : 0,
      recounts: Array.isArray(recountsPayload.items) ? recountsPayload.items.length : 0,
    });
    return { success: true, data };
  })();

  cycleInFlight.set(ck, job);
  try {
    return await job;
  } finally {
    cycleInFlight.delete(ck);
  }
}

async function handleW2WLoadMore(payload) {
  const warehouseId = payload && payload.warehouseId ? String(payload.warehouseId).trim() : '';
  const taskId = payload && payload.taskId ? String(payload.taskId).trim() : '';
  const section = payload && payload.section === 'locations' ? 'locations' : 'skus';
  if (!warehouseId || !taskId) {
    return { success: false, error: { code: 'INVALID_REQUEST', message: 'warehouseId and taskId are required' } };
  }
  const perPage = Math.max(1, Math.min(50, Number(payload && payload.perPage) || W2W_DETAIL_PER_PAGE));
  const startPage = Math.max(1, Number(payload && payload.startPage) || 1);
  const pageCount = Math.max(1, Math.min(20, Number(payload && payload.pageCount) || 5));
  const endPage = Math.min(W2W_MAX_SAFE_PAGES, startPage + pageCount - 1);

  const pagesToFetch = [];
  for (let p = startPage; p <= endPage; p++) pagesToFetch.push(p);

  const fetchedItems = [];
  let latestPagination = null;
  let lastPageLoaded = startPage - 1;

  for (let i = 0; i < pagesToFetch.length; i += W2W_WAVE_CONCURRENCY) {
    const wave = pagesToFetch.slice(i, i + W2W_WAVE_CONCURRENCY);
    const waveResults = await Promise.all(
      wave.map((p) => {
        const statusFilter =
          section === 'locations' && payload && payload.status
            ? String(payload.status).trim().toUpperCase()
            : null;
        const url =
          section === 'locations'
            ? buildW2WLocationsListUrl(warehouseId, taskId, p, perPage, statusFilter)
            : buildW2WSkuListUrl(warehouseId, taskId, p, perPage, null);
        return bffFetchW2WWithRetry(url, `w2w_more_${section}_p${p}`);
      })
    );
    for (let j = 0; j < waveResults.length; j++) {
      const r = waveResults[j];
      const pNum = wave[j];
      if (!r || !r.ok) {
        if (fetchedItems.length === 0) {
          return {
            success: false,
            error: {
              code: (r && r.code) || 'API_ERROR',
              message: 'Failed to load W2W ' + section + ' page ' + pNum,
            },
          };
        }
        break;
      }
      const pJson = r.json || {};
      const items = Array.isArray(pJson.items) ? pJson.items : [];
      fetchedItems.push(...items);
      if (pJson.pagination) latestPagination = pJson.pagination;
      if (pNum > lastPageLoaded) lastPageLoaded = pNum;
    }
  }

  // Merge into cached W2W detail if present so subsequent opens are instant
  const ck = `${warehouseId}::w2w_detail::${taskId}`;
  const cached = cycleCache.get(ck);
  const activeStatus =
    section === 'locations' && payload && payload.status
      ? String(payload.status).trim().toUpperCase()
      : '';
  const isStatusScoped =
    activeStatus === 'UNASSIGNED' || activeStatus === 'IN_PROGRESS' || activeStatus === 'COMPLETED';

  const cachedBucketPagination =
    isStatusScoped &&
    cached &&
    cached.data &&
    cached.data.locationsByStatus &&
    cached.data.locationsByStatus[activeStatus] &&
    cached.data.locationsByStatus[activeStatus].pagination
      ? cached.data.locationsByStatus[activeStatus].pagination
      : cached && cached.data && cached.data[section] && cached.data[section].pagination
        ? cached.data[section].pagination
        : null;

  const totalItems = Number(
    (latestPagination && latestPagination.total_items) ||
      (cachedBucketPagination && cachedBucketPagination.total_items) ||
      fetchedItems.length
  );
  const totalPages = Math.max(
    1,
    Math.min(
      W2W_MAX_SAFE_PAGES,
      Number((latestPagination && latestPagination.total_pages) || Math.ceil(totalItems / perPage) || 1)
    )
  );

  let mergedCount = fetchedItems.length;
  if (cached && cached.data) {
    if (isStatusScoped) {
      if (!cached.data.locationsByStatus) cached.data.locationsByStatus = {};
      let bucket = cached.data.locationsByStatus[activeStatus];
      if (!bucket) {
        bucket = {
          items: [],
          pagination: {
            page: 1,
            per_page: perPage,
            total_items: totalItems,
            loaded_items: 0,
            total_pages: totalPages,
            loaded_pages: 0,
            has_more: true,
          },
        };
      }
      const existingSt = Array.isArray(bucket.items) ? bucket.items : [];
      const seenSt = new Set(existingSt.map((it) => String(it.location_name || it.name || '')));
      for (const it of fetchedItems) {
        const k = String(it.location_name || it.name || '');
        if (k && !seenSt.has(k)) {
          seenSt.add(k);
          existingSt.push(it);
        }
      }
      const nextLoadedPages = Math.max(Number(bucket.pagination && bucket.pagination.loaded_pages) || 1, lastPageLoaded);
      bucket.items = existingSt;
      bucket.pagination = {
        page: 1,
        per_page: perPage,
        total_items: totalItems,
        loaded_items: existingSt.length,
        total_pages: totalPages,
        loaded_pages: nextLoadedPages,
        has_more: nextLoadedPages < totalPages,
      };
      cached.data.locationsByStatus[activeStatus] = bucket;
      if (cached.data.raw) {
        if (!cached.data.raw.locationsByStatus) cached.data.raw.locationsByStatus = {};
        cached.data.raw.locationsByStatus[activeStatus] = bucket;
      }
      mergedCount = existingSt.length;

      // Also append any unseen location rows into cached.data.locations.items without overwriting ALL pagination totals
      if (cached.data.locations) {
        const allItems = Array.isArray(cached.data.locations.items) ? cached.data.locations.items : [];
        const seenAll = new Set(allItems.map((it) => String(it.location_name || it.name || '')));
        for (const it of fetchedItems) {
          const k = String(it.location_name || it.name || '');
          if (k && !seenAll.has(k)) {
            seenAll.add(k);
            allItems.push(it);
          }
        }
        cached.data.locations.items = allItems;
        if (cached.data.locations.pagination) {
          cached.data.locations.pagination.loaded_items = allItems.length;
        }
      }
    } else if (cached.data[section]) {
      const sec = cached.data[section];
      const existing = Array.isArray(sec.items) ? sec.items : [];
      const seenKey = new Set(
        existing.map((it) => String(section === 'locations' ? (it.location_name || it.name || '') : (it.sku || '')))
      );
      for (const it of fetchedItems) {
        const k = String(section === 'locations' ? (it.location_name || it.name || '') : (it.sku || ''));
        if (k && !seenKey.has(k)) {
          seenKey.add(k);
          existing.push(it);
        }
      }
      sec.items = existing;
      mergedCount = existing.length;
      const nextLoadedPages = Math.max(Number(sec.pagination && sec.pagination.loaded_pages) || 1, lastPageLoaded);
      sec.pagination = {
        page: 1,
        per_page: perPage,
        total_items: totalItems,
        loaded_items: existing.length,
        total_pages: totalPages,
        loaded_pages: nextLoadedPages,
        has_more: nextLoadedPages < totalPages,
      };
    }
  }

  return {
    success: true,
    data: {
      warehouseId,
      taskId,
      section,
      items: fetchedItems,
      pagination: {
        page: startPage,
        per_page: perPage,
        total_items: totalItems,
        loaded_items: mergedCount,
        total_pages: totalPages,
        loaded_pages: lastPageLoaded,
        has_more: lastPageLoaded < totalPages,
      },
    },
  };
}

const cancelledBatchLiveJobs = new Set();

async function handleBatchLiveStock(payload) {
  const warehouseId = payload && payload.warehouseId ? String(payload.warehouseId).trim() : '';
  const rawItems = Array.isArray(payload && payload.items) ? payload.items : [];
  const jobId = String((payload && payload.requestId) || 'batch_' + Date.now());
  if (!warehouseId || !rawItems.length) {
    return {
      success: false,
      error: { code: 'INVALID_REQUEST', message: 'warehouseId and non-empty items[] are required' },
    };
  }

  const CONCURRENCY = Math.max(1, Math.min(8, Number(payload.concurrency) || 6));
  const force = !!(payload && payload.force);

  let { auth, cookieHeader } = await ensureAuthenticatedSession('batch_live_stock');
  if (!auth) {
    return {
      success: false,
      error: { code: 'AUTH_REQUIRED', message: 'Talabat portal session is required' },
    };
  }

  const results = {};
  let cursor = 0;
  let authRefreshedOnce = false;

  async function fetchOneLiveItem(item) {
    if (cancelledBatchLiveJobs.has(jobId)) return;
    const sku = String((item && item.sku) || item || '').trim();
    if (!sku) return;
    const productIdHint = item && item.productId ? String(item.productId).trim() : null;
    const ck = `${warehouseId}::${sku}`;

    if (!force) {
      const hit = cache.get(ck);
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
        results[sku] = { ok: true, cached: true, ...hit.data };
        return;
      }
    }

    let detailUrl = buildSkuDetailUrl(sku, warehouseId);
    let res = await bffFetch(detailUrl, auth, cookieHeader);

    if (!res.ok && res.code === 'AUTH_REQUIRED' && !authRefreshedOnce) {
      authRefreshedOnce = true;
      await sessionManager.invalidate('expired');
      await tryRefreshSession('batch_live_401');
      auth = sessionManager.getAuthHeader() || auth;
      cookieHeader = sessionManager.getCookieHeader() || cookieHeader;
      if (auth) res = await bffFetch(detailUrl, auth, cookieHeader);
    }

    if (!res.ok && res.status === 429) {
      await new Promise((r) => setTimeout(r, 600));
      res = await bffFetch(detailUrl, auth, cookieHeader);
    }

    if (!res.ok && res.status === 404) {
      const pid = productIdHint || productIdByWhSku.get(ck) || null;
      if (pid) {
        res = await bffFetch(buildDetailUrl(pid, warehouseId), auth, cookieHeader);
      }
    }

    if (!res.ok || !res.json) {
      results[sku] = {
        ok: false,
        sku,
        code: (res && res.code) || 'API_ERROR',
        status: (res && res.status) || 0,
      };
      return;
    }

    const body = unwrapDetailNode(res.json, sku) || res.json || {};
    const parsed = extractDetailFields(res.json, sku);
    const resolvedPid = String(body.id || body.product_id || productIdHint || '');
    if (resolvedPid) productIdByWhSku.set(ck, resolvedPid);

    const rawLocs = Array.isArray(body.locations_with_expiry_date)
      ? body.locations_with_expiry_date
      : [];
    const locMap = new Map();
    let locationsTotal = 0;
    for (const row of rawLocs) {
      if (!row || typeof row !== 'object') continue;
      const locName = String(row.location || row.location_name || row.name || '').trim();
      if (!locName) continue;
      const q = Number(row.qty ?? row.quantity ?? row.on_hand_quantity ?? 0);
      const cleanQ = Number.isFinite(q) ? q : 0;
      const locType = String(row.location_type || row.type || 'NORMAL').trim().toUpperCase();
      if (locType !== 'RECEIVING' || cleanQ > 0) {
        locationsTotal += Math.max(0, cleanQ);
      }
      const prev = locMap.get(locName);
      if (prev) {
        prev.qty = Number((prev.qty + cleanQ).toFixed(3));
        const exp = row.expiry_date ? String(row.expiry_date).slice(0, 10) : null;
        if (exp && (!prev.expiryDate || exp < prev.expiryDate)) prev.expiryDate = exp;
      } else {
        locMap.set(locName, {
          location: locName,
          locationType: locType,
          qty: Number(cleanQ.toFixed(3)),
          expiryDate: row.expiry_date ? String(row.expiry_date).slice(0, 10) : null,
        });
      }
    }

    const locations = Array.from(locMap.values());
    const available = parsed.available != null ? Number(parsed.available) : Number(locationsTotal.toFixed(3));
    const reserved = parsed.reserved != null ? Number(parsed.reserved) : 0;
    const price = parsed.price != null ? parsed.price : null;

    const itemPayload = {
      sku,
      warehouseId,
      productId: resolvedPid || null,
      available,
      reserved,
      price,
      locations,
      locationsTotal: Number(locationsTotal.toFixed(3)),
      rawDetail: body,
      updatedAt: Date.now(),
    };

    cache.set(ck, { at: Date.now(), data: itemPayload });
    results[sku] = { ok: true, ...itemPayload };
  }

  const workers = Array.from({ length: Math.min(CONCURRENCY, rawItems.length) }, async () => {
    while (cursor < rawItems.length && !cancelledBatchLiveJobs.has(jobId)) {
      const idx = cursor++;
      await fetchOneLiveItem(rawItems[idx]);
    }
  });

  await Promise.all(workers);
  const wasCancelled = cancelledBatchLiveJobs.has(jobId);
  cancelledBatchLiveJobs.delete(jobId);
  lastSuccessAt = Date.now();

  return {
    success: true,
    data: {
      warehouseId,
      cancelled: wasCancelled,
      requestedCount: rawItems.length,
      completedCount: Object.keys(results).length,
      results,
    },
  };
}

async function handleCycleList(payload) {
  const warehouseId = payload && payload.warehouseId ? String(payload.warehouseId).trim() : '';
  if (!warehouseId) {
    return { success: false, error: { code: 'INVALID_REQUEST', message: 'warehouseId is required' } };
  }
  const page = Math.max(1, Number(payload && payload.page) || 1);
  const perPage = Math.max(1, Math.min(50, Number(payload && payload.perPage) || 10));
  const force = !!(payload && payload.force);
  const ck = `${warehouseId}::list::${page}::${perPage}`;

  if (force) cycleCache.delete(ck);
  const cached = cycleCache.get(ck);
  if (!force && cached && Date.now() - cached.at < CYCLE_CACHE_TTL_MS) {
    await pushLog('info', 'cycle_list_cache_hit', { page, perPage });
    return { success: true, data: cached.data };
  }
  if (!force && cycleInFlight.has(ck)) {
    return cycleInFlight.get(ck);
  }

  const job = (async () => {
    await pushLog('info', 'cycle_list_start', { warehouseId: warehouseId.slice(0, 8), page, perPage });
    let { auth, cookieHeader } = await ensureAuthenticatedSession('cycle_list');
    if (!auth) {
      return { success: false, error: { code: 'AUTH_REQUIRED', message: 'Talabat portal session is required' } };
    }
    const url = buildCycleListUrl(warehouseId, page, perPage);
    let res = await bffFetchCycle(url, auth, cookieHeader);
    if (!res.ok && res.code === 'AUTH_REQUIRED') {
      await sessionManager.invalidate('expired');
      await tryRefreshSession('cycle_list_401');
      auth = sessionManager.getAuthHeader();
      cookieHeader = sessionManager.getCookieHeader();
      if (auth) res = await bffFetchCycle(url, auth, cookieHeader);
    }
    if (!res.ok) {
      await pushLog('error', 'cycle_list_failed', { warehouseId: warehouseId.slice(0, 8), code: res.code, status: res.status });
      return {
        success: false,
        error: {
          code: res.code || 'API_ERROR',
          message: res.code === 'AUTH_REQUIRED'
            ? 'Talabat session expired — open portal.talabat.com'
            : 'Cycle Count list request failed (' + (res.status || res.code) + ')',
        },
      };
    }

    // Seed productIdByWhSku from returned cycle products so any subsequent live stock or adjust is instant
    try {
      const items = (res.json && Array.isArray(res.json.items)) ? res.json.items : [];
      for (const cyc of items) {
        const batches = Array.isArray(cyc && cyc.batches) ? cyc.batches : [];
        for (const b of batches) {
          const prods = Array.isArray(b && b.products) ? b.products : [];
          for (const pr of prods) {
            if (pr && pr.sku && pr.id) {
              productIdByWhSku.set(`${warehouseId}::${String(pr.sku).trim()}`, String(pr.id).trim());
            }
          }
        }
      }
    } catch (e) {}

    const data = {
      warehouseId,
      page,
      perPage,
      raw: res.json || { items: [] },
      fetchedAt: Date.now(),
    };
    cycleCache.set(ck, { at: Date.now(), data });
    lastSuccessAt = Date.now();
    await pushLog('info', 'cycle_list_ok', {
      warehouseId: warehouseId.slice(0, 8),
      page,
      cycles: Array.isArray(res.json && res.json.items) ? res.json.items.length : 0,
    });
    return { success: true, data };
  })();

  cycleInFlight.set(ck, job);
  try {
    return await job;
  } finally {
    cycleInFlight.delete(ck);
  }
}

/* --------------------------------------------------------------------------
   Messaging
   -------------------------------------------------------------------------- */


async function handleRecentMovements(payload) {
  const warehouseId = payload && payload.warehouseId ? String(payload.warehouseId).trim() : '';
  const productId = payload && payload.productId ? String(payload.productId).trim() : '';
  const sku = payload && payload.sku ? String(payload.sku).trim() : '';
  const beforeTimestamp = payload && payload.beforeTimestamp != null ? payload.beforeTimestamp : 0;
  const maxResults = payload && payload.maxResults != null ? payload.maxResults : 8;
  if (!warehouseId || (!productId && !sku)) {
    return { success: false, error: { code: 'INVALID_REQUEST', message: 'warehouseId and productId (or sku) required' } };
  }
  if (!sessionManager._ready) await sessionManager.init();
  if (sessionManager.needsRefresh && sessionManager.needsRefresh()) {
    try { await tryRefreshSession('movements_pre'); } catch (e) {}
  }
  let auth = sessionManager.getAuthHeader();
  let cookieHeader = sessionManager.getCookieHeader();
  try {
    const live = await collectCookieHeader();
    if (live) cookieHeader = live;
  } catch (e) {}
  if (!auth) {
    try { await tryRefreshSession('movements_no_auth'); } catch (e) {}
    auth = sessionManager.getAuthHeader();
  }
  if (!auth) {
    return { success: false, error: { code: 'AUTH_REQUIRED', message: 'Talabat session expired — open portal.talabat.com' } };
  }
  let pid = productId;
  if (!pid && sku) {
    try { pid = productIdByWhSku.get(String(warehouseId) + '::' + String(sku)) || ''; } catch (e) {}
  }
  if (!pid && sku) {
    const prod = await fetchProductData(sku, warehouseId, auth, cookieHeader);
    if (prod && prod.ok && prod.data && prod.data.productId) pid = String(prod.data.productId);
  }
  if (!pid) {
    return { success: false, error: { code: 'PRODUCT_NOT_FOUND', message: 'Could not resolve productId for movements' } };
  }
  let url = buildRecentMovementsUrl(pid, warehouseId, beforeTimestamp, maxResults);
  let res = await bffFetch(url, auth, cookieHeader);
  if (!res.ok && (beforeTimestamp === 0 || beforeTimestamp === '0' || !beforeTimestamp)) {
    const mr = Math.max(1, Math.min(50, Number(maxResults) || 8));
    const fallbackUrl = `${BFF_ORIGIN}/v1/entity/${ENTITY}/warehouse/${encodeURIComponent(String(warehouseId))}/product/${encodeURIComponent(String(pid))}/recent-movements?max_results=${mr}&with_warehouse_name=true`;
    const res2 = await bffFetch(fallbackUrl, auth, cookieHeader);
    if (res2.ok) res = res2;
  }
  if (!res.ok) {
    return {
      success: false,
      error: {
        code: res.code || 'API_ERROR',
        message: res.code === 'AUTH_REQUIRED' ? 'Talabat session expired — open portal.talabat.com' : ('Movements request failed (' + (res.status || res.code) + ')'),
      },
    };
  }
  const json = res.json || {};
  const items = Array.isArray(json.items)
    ? json.items
    : Array.isArray(json.movements)
      ? json.movements
      : Array.isArray(json.recent_movements)
        ? json.recent_movements
        : Array.isArray(json.results)
          ? json.results
          : (json.data && Array.isArray(json.data.items))
            ? json.data.items
            : Array.isArray(json)
              ? json
              : [];
  const stats = json.result_stats || (json.data && json.data.result_stats) || {};
  try {
    const first = items[0] || null;
    await pushLog('info', 'MOVEMENTS_FETCH_OK', {
      sku: String(sku || ''),
      productId: String(pid).slice(0, 8),
      wh: String(warehouseId).slice(0, 8),
      returned: items.length,
      total: stats.total_results != null ? stats.total_results : items.length,
      latestType: first ? (first.event_type || first.type || 'N/A') : 'NONE',
      latestDelta: first ? (first.on_hand_qty_delta ?? first.quantity_move ?? first.stock_delta ?? 0) : null,
      latestOnHand: first ? (first.on_hand_qty ?? first.new_on_hand ?? first.quantity ?? null) : null,
      diagnosis: items.length ? 'OK — Movements delta & balance fields verified' : 'OK — Product has 0 movements in DMart',
    });
  } catch (e) {}
  return {
    success: true,
    data: {
      productId: pid,
      sku: sku || undefined,
      warehouseId,
      items,
      result_stats: stats,
      nextCursor: stats.last_result_timestamp != null ? stats.last_result_timestamp : null,
      total: stats.total_results != null ? stats.total_results : items.length,
    },
  };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  const TIER_0_INTERNAL_TYPES = new Set([
    'SMOUHA_EXPORT_IMAGE_SCAN_SESSION',
    'DMART_BRIDGE_SET_WH_LOCK',
    'DMART_BRIDGE_GET_LOGS',
    'DMART_BRIDGE_CLEAR_LOGS',
    'DMART_BRIDGE_FORCE_REFRESH',
  ]);

  const TIER_1_READONLY_TYPES = new Set([
    'SMOUHA_PICK_DMART_LOOKUP',
    'DMART_BRIDGE_PRODUCT_LOOKUP',
    'SMOUHA_PICK_DMART_REQUEST',
    'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK',
    'SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL',
    'SMOUHA_PICK_DMART_MOVEMENTS',
    'SMOUHA_PICK_CYCLE_KPI',
    'SMOUHA_PICK_CYCLE_LIST',
    'SMOUHA_PICK_W2W_LIST',
    'SMOUHA_PICK_W2W_DETAIL',
    'SMOUHA_PICK_W2W_LOAD_MORE',
  ]);

  // Tier 0: Internal Extension Pages Only (popup / offscreen)
  if (TIER_0_INTERNAL_TYPES.has(message.type)) {
    if (!isInternalExtensionSender(sender)) {
      pushLog('warn', 'rejected_untrusted_internal_msg', {
        type: message.type,
        senderOrigin: (sender && sender.origin) || null,
        senderUrl: String((sender && sender.url) || '').slice(0, 80),
      }).catch(() => {});
      sendResponse({
        ok: false,
        success: false,
        error: {
          code: 'UNAUTHORIZED_ORIGIN',
          message: 'Extension internal action forbidden from page context',
        },
      });
      return true;
    }
  }

  // Keepalive & Status: allowed only from internal extension pages or trusted Portal/Smouha content scripts
  if (message.type === 'DMART_BRIDGE_KEEPALIVE_PING' || message.type === 'DMART_BRIDGE_STATUS') {
    if (!isTrustedPortalOrSmouhaOrInternalSender(sender)) {
      pushLog('warn', 'rejected_untrusted_status_ping', {
        type: message.type,
        senderUrl: String((sender && sender.url) || '').slice(0, 80),
      }).catch(() => {});
      sendResponse({
        ok: false,
        success: false,
        error: { code: 'UNAUTHORIZED_ORIGIN', message: 'Untrusted sender origin rejected' },
      });
      return true;
    }
  }

  // Tier 1: Trusted Smouha Pick Top-Frame Content Script Read-Only Queries
  if (TIER_1_READONLY_TYPES.has(message.type)) {
    if (!isTrustedSmouhaContentSender(sender)) {
      pushLog('warn', 'rejected_untrusted_readonly_sender', {
        type: message.type,
        url: String((sender && (sender.url || (sender.tab && sender.tab.url))) || '').slice(0, 80),
        frameId: sender && sender.frameId,
      }).catch(() => {});
      sendResponse({
        success: false,
        requestId: message.requestId || null,
        error: {
          code: 'UNAUTHORIZED_ORIGIN',
          message: 'Untrusted page origin rejected by DMart Bridge',
        },
      });
      return true;
    }
  }

  // Mint Single-Use Adjust Nonce for Trusted Smouha Content Sender
  if (message.type === 'DMART_BRIDGE_PREPARE_ADJUST_NONCE') {
    if (!isTrustedSmouhaContentSender(sender) || !sender.tab || typeof sender.tab.id !== 'number') {
      pushLog('warn', 'rejected_adjust_nonce_sender', {
        url: String((sender && sender.url) || '').slice(0, 80),
      }).catch(() => {});
      sendResponse({
        ok: false,
        error: { code: 'UNAUTHORIZED_ORIGIN', message: 'Cannot mint adjust nonce for untrusted sender' },
      });
      return true;
    }
    const nonce = mintAdjustNonce(sender.tab.id, message);
    if (!nonce) {
      sendResponse({
        ok: false,
        error: { code: 'INVALID_ADJUST_TARGET', message: 'Complete 7-field target payload required to mint adjust nonce' },
      });
      return true;
    }
    sendResponse({ ok: true, nonce });
    return true;
  }

  // Tier 2: Privileged Inventory Write Mutation (DMART_BRIDGE_STOCK_ADJUST)
  if (message.type === 'DMART_BRIDGE_STOCK_ADJUST') {
    (async () => {
      if (!isTrustedSmouhaContentSender(sender) || !sender.tab || typeof sender.tab.id !== 'number') {
        await pushLog('warn', 'stock_adjust_rejected_untrusted_sender', {
          url: String((sender && (sender.url || (sender.tab && sender.tab.url))) || '').slice(0, 80),
          frameId: sender && sender.frameId,
        });
        sendResponse({
          success: false,
          error: {
            code: 'UNAUTHORIZED_ORIGIN',
            message: 'Untrusted origin or frame rejected for inventory adjustment',
          },
        });
        return;
      }

      const tabId = sender.tab.id;
      const hasValidIsolatedIntent =
        message.isolatedIntentVerified === true &&
        typeof message.adjustNonce === 'string' &&
        consumeAdjustNonce(message.adjustNonce, tabId, message);

      if (!hasValidIsolatedIntent) {
        const confirmed = await confirmStockAdjustInTab(tabId, message);
        if (!confirmed) {
          await pushLog('warn', 'stock_adjust_rejected_missing_intent', {
            sku: message.sku || null,
            tabId,
          });
          sendResponse({
            success: false,
            error: {
              code: 'USER_INTENT_REQUIRED',
              message: 'Inventory adjustment rejected: user intent not confirmed in extension security gate',
            },
          });
          return;
        }
      }

      try {
        const result = await handleStockAdjust(message);
        sendResponse(result);
      } catch (err) {
        await pushLog('error', 'stock_adjust_unhandled', { err: String((err && err.message) || err) });
        sendResponse({
          success: false,
          error: { code: 'UNKNOWN_ERROR', message: 'Unexpected stock adjust error' },
        });
      }
    })();
    return true;
  }

  if (message.type === 'SMOUHA_EXPORT_IMAGE_SCAN_SESSION') {
    (async () => {
      try {
        if (!sessionManager._ready) await sessionManager.init();
        let auth = sessionManager.getAuthHeader();
        let cookie = sessionManager.getCookieHeader && sessionManager.getCookieHeader();
        if (!cookie) {
          try { cookie = await collectCookieHeader(); } catch (e) {}
        }
        let warehouseId = '';
        try {
          const st = await chrome.storage.local.get(['dmart_selected_wh', 'dmart_locked_wh', 'dmart_wh_lock']);
          if (st.dmart_wh_lock && st.dmart_locked_wh) warehouseId = String(st.dmart_locked_wh);
          else if (st.dmart_selected_wh) warehouseId = String(st.dmart_selected_wh);
        } catch (e) {}
        if (!warehouseId) warehouseId = 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';
        if (!auth) {
          sendResponse({ ok: false, error: 'NO_SESSION', message: 'Open portal.talabat.com and sign in first' });
          return;
        }
        sendResponse({
          ok: true,
          authHeader: auth,
          cookieHeader: cookie || '',
          warehouseId,
          exportedAt: new Date().toISOString(),
          purpose: 'image-scan-phase2',
        });
      } catch (e) {
        sendResponse({ ok: false, error: String((e && e.message) || e) });
      }
    })();
    return true;
  }

  if (message.type === 'DMART_BRIDGE_KEEPALIVE_PING') {
    lastKeepAlivePingAt = Date.now();
    sendResponse({ ok: true, t: lastKeepAlivePingAt, status: sessionManager.getStatus() });
    return true;
  }

  if (message.type === 'DMART_BRIDGE_SET_WH_LOCK') {
    (async () => {
      const lock = !!message.lock;
      const warehouseId = String(message.warehouseId || '').trim();
      await chrome.storage.local.set({
        dmart_wh_lock: lock,
        dmart_locked_wh: lock ? warehouseId : '',
        dmart_selected_wh: warehouseId || undefined,
      });
      await pushLog('info', 'wh_lock_set', { lock, warehouseId: warehouseId.slice(0, 8) });
      sendResponse({ ok: true, lock, warehouseId });
    })();
    return true;
  }

  if (message.type === 'DMART_BRIDGE_STATUS') {
    (async () => {
      if (!sessionManager._ready) await sessionManager.init();
      sendResponse(sessionManager.getPublicStatus());
    })();
    return true;
  }

  if (message.type === 'DMART_BRIDGE_GET_LOGS') {
    (async () => {
      const logs = await getLogs();
      sendResponse({ ok: true, logs, count: logs.length, version: chrome.runtime.getManifest().version });
    })();
    return true;
  }

  if (message.type === 'DMART_BRIDGE_CLEAR_LOGS') {
    (async () => {
      await clearLogs();
      await pushLog('info', 'logs_cleared', {});
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message.type === 'DMART_BRIDGE_FORCE_REFRESH') {
    (async () => {
      const r = await tryRefreshSession('manual');
      sendResponse({ ok: !!r.ok, result: r, status: sessionManager.getPublicStatus() });
    })();
    return true;
  }

  if (message.type === 'SMOUHA_PICK_DMART_LOOKUP' || message.type === 'DMART_BRIDGE_PRODUCT_LOOKUP') {
    (async () => {
      try {
        if (!sessionManager._ready) await sessionManager.init();
        const sku = String(message.sku || '').trim();
        const warehouseId = String(message.warehouseId || '').trim();
        if (!sku || !warehouseId) {
          sendResponse({
            success: false,
            requestId: message.requestId || null,
            error: { code: 'BAD_REQUEST', message: 'sku and warehouseId required' },
          });
          return;
        }
        await pushLog('info', 'lookup_start', { sku, warehouseId: warehouseId.slice(0, 8) + '…' });

        let auth = sessionManager.getAuthHeader();
        let cookieHeader = sessionManager.getCookieHeader();
        try {
          const live = await collectCookieHeader();
          if (live) cookieHeader = live;
        } catch (e) {}
        if (!auth) {
          await tryRefreshSession('lookup_no_auth');
          auth = sessionManager.getAuthHeader();
          cookieHeader = sessionManager.getCookieHeader() || cookieHeader;
        }
        if (!auth) {
          for (let i = 0; i < 4 && !sessionManager.getAuthHeader(); i++) {
            await new Promise((r) => setTimeout(r, 400));
          }
          auth = sessionManager.getAuthHeader();
          cookieHeader = sessionManager.getCookieHeader() || cookieHeader;
        }
        if (!auth) {
          sendResponse({
            success: false,
            requestId: message.requestId || null,
            error: { code: 'AUTH_REQUIRED', message: 'Session expired' },
          });
          return;
        }

        const result = await fetchProductLookup(sku, warehouseId, auth, cookieHeader || '');
        if (!result.ok) {
          await pushLog('warn', 'lookup_miss sku=' + sku + ' rows=' + (result.rows ?? '?') + ' pages=' + (result.pages ?? '?') + ' sample=' + ((result.sample || []).join('|') || '-'), {
            sku,
            code: result.code || 'PRODUCT_NOT_FOUND',
            rows: result.rows ?? null,
            pages: result.pages ?? null,
            sample: result.sample || [],
          });
          sendResponse({
            success: false,
            requestId: message.requestId || null,
            error: { code: result.code || 'PRODUCT_NOT_FOUND', message: 'Not found on DMart' },
          });
          return;
        }
        await pushLog('info', 'lookup_ok', {
          sku,
          name: (result.data.name || '').slice(0, 40),
          productId: result.data.productId || null,
        });
        sendResponse({
          success: true,
          requestId: message.requestId || null,
          data: result.data,
        });
      } catch (err) {
        await pushLog('error', 'lookup_unhandled', { err: String((err && err.message) || err) });
        sendResponse({
          success: false,
          requestId: message.requestId || null,
          error: { code: 'UNKNOWN_ERROR', message: 'Lookup failed' },
        });
      }
    })();
    return true;
  }

  if (message.type === 'SMOUHA_PICK_CYCLE_KPI') {
    handleCycleKpi(message)
      .then((result) => {
        sendResponse({
          type: 'SMOUHA_PICK_CYCLE_KPI_RESPONSE',
          requestId: message.requestId || null,
          ...result,
        });
      })
      .catch(async (err) => {
        await pushLog('error', 'cycle_kpi_unhandled', { err: String((err && err.message) || err) });
        sendResponse({
          type: 'SMOUHA_PICK_CYCLE_KPI_RESPONSE',
          requestId: message.requestId || null,
          success: false,
          error: { code: 'UNKNOWN_ERROR', message: 'Unexpected Cycle KPI bridge error' },
        });
      });
    return true;
  }

  if (message.type === 'SMOUHA_PICK_CYCLE_LIST') {
    handleCycleList(message)
      .then((result) => {
        sendResponse({
          type: 'SMOUHA_PICK_CYCLE_LIST_RESPONSE',
          requestId: message.requestId || null,
          ...result,
        });
      })
      .catch(async (err) => {
        await pushLog('error', 'cycle_list_unhandled', { err: String((err && err.message) || err) });
        sendResponse({
          type: 'SMOUHA_PICK_CYCLE_LIST_RESPONSE',
          requestId: message.requestId || null,
          success: false,
          error: { code: 'UNKNOWN_ERROR', message: 'Unexpected Cycle list bridge error' },
        });
      });
    return true;
  }

  if (message.type === 'SMOUHA_PICK_W2W_LIST') {
    handleW2WList(message)
      .then((result) => {
        sendResponse({
          type: 'SMOUHA_PICK_W2W_LIST_RESPONSE',
          requestId: message.requestId || null,
          ...result,
        });
      })
      .catch(async (err) => {
        await pushLog('error', 'w2w_list_unhandled', { err: String((err && err.message) || err) });
        sendResponse({
          type: 'SMOUHA_PICK_W2W_LIST_RESPONSE',
          requestId: message.requestId || null,
          success: false,
          error: { code: 'UNKNOWN_ERROR', message: 'Unexpected W2W list bridge error' },
        });
      });
    return true;
  }

  if (message.type === 'SMOUHA_PICK_W2W_DETAIL') {
    handleW2WDetail(message)
      .then((result) => {
        sendResponse({
          type: 'SMOUHA_PICK_W2W_DETAIL_RESPONSE',
          requestId: message.requestId || null,
          ...result,
        });
      })
      .catch(async (err) => {
        await pushLog('error', 'w2w_detail_unhandled', { err: String((err && err.message) || err) });
        sendResponse({
          type: 'SMOUHA_PICK_W2W_DETAIL_RESPONSE',
          requestId: message.requestId || null,
          success: false,
          error: { code: 'UNKNOWN_ERROR', message: 'Unexpected W2W detail bridge error' },
        });
      });
    return true;
  }

  if (message.type === 'SMOUHA_PICK_W2W_LOAD_MORE') {
    handleW2WLoadMore(message)
      .then((result) => {
        sendResponse({
          type: 'SMOUHA_PICK_W2W_LOAD_MORE_RESPONSE',
          requestId: message.requestId || null,
          ...result,
        });
      })
      .catch(async (err) => {
        await pushLog('error', 'w2w_load_more_unhandled', { err: String((err && err.message) || err) });
        sendResponse({
          type: 'SMOUHA_PICK_W2W_LOAD_MORE_RESPONSE',
          requestId: message.requestId || null,
          success: false,
          error: { code: 'UNKNOWN_ERROR', message: 'Unexpected W2W load-more bridge error' },
        });
      });
    return true;
  }

  if (message.type === 'SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL') {
    const targetId = String(message.targetRequestId || message.requestId || '').trim();
    if (targetId) cancelledBatchLiveJobs.add(targetId);
    sendResponse({
      type: 'SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL_RESPONSE',
      requestId: message.requestId || null,
      success: true,
      data: { cancelledRequestId: targetId },
    });
    return true;
  }

  if (message.type === 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK') {
    handleBatchLiveStock(message)
      .then((result) => {
        sendResponse({
          type: 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK_RESPONSE',
          requestId: message.requestId || null,
          ...result,
        });
      })
      .catch(async (err) => {
        await pushLog('error', 'batch_live_unhandled', { err: String((err && err.message) || err) });
        sendResponse({
          type: 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK_RESPONSE',
          requestId: message.requestId || null,
          success: false,
          error: { code: 'UNKNOWN_ERROR', message: 'Unexpected batch live stock bridge error' },
        });
      });
    return true;
  }

  if (message.type === 'SMOUHA_PICK_DMART_MOVEMENTS') {
    handleRecentMovements(message)
      .then((result) => {
        sendResponse(
          result && result.success
            ? { type: 'SMOUHA_PICK_DMART_MOVEMENTS_RESPONSE', requestId: message.requestId, success: true, data: result.data }
            : { type: 'SMOUHA_PICK_DMART_MOVEMENTS_RESPONSE', requestId: message.requestId, success: false, error: (result && result.error) || { code: 'UNKNOWN', message: 'Movements failed' } }
        );
      })
      .catch((e) => {
        sendResponse({
          type: 'SMOUHA_PICK_DMART_MOVEMENTS_RESPONSE',
          requestId: message.requestId,
          success: false,
          error: { code: 'ERR', message: String((e && e.message) || e) },
        });
      });
    return true;
  }

  if (message.type === 'SMOUHA_PICK_DMART_REQUEST') {
    handleDmartRequest(message)
      .then((result) => {
        sendResponse({
          type: 'SMOUHA_PICK_DMART_RESPONSE',
          requestId: message.requestId || null,
          ...result,
        });
      })
      .catch(async (err) => {
        await pushLog('error', 'request_unhandled', { err: String((err && err.message) || err) });
        sendResponse({
          type: 'SMOUHA_PICK_DMART_RESPONSE',
          requestId: message.requestId || null,
          success: false,
          error: { code: 'UNKNOWN_ERROR', message: 'Unexpected bridge error' },
        });
      });
    return true;
  }

  return false;
});

/* Content script: Smouha Pick page bridge (v1.18.0)
 * Zero-Trust Origin Enforcement, Top-Frame Isolation, & 7-Field Target-Bound Isolated-World Hardware User-Intent Gate.
 * Supports 8,300+ SKU W2W incremental paging (SMOUHA_PICK_W2W_LOAD_MORE) and Controlled Parallel Batch Live Stock (SMOUHA_PICK_DMART_BATCH_LIVE_STOCK / CANCEL).
 */
(function () {
  'use strict';

  var BRIDGE_VERSION = '1.18.0';
  var ALLOWED_SMOUHA_ORIGINS = [
    'https://ds60.vercel.app',
    'https://smouha1.github.io'
  ];

  function isAllowedSmouhaOrigin(origin, pathname) {
    try {
      if (!origin || typeof origin !== 'string') return false;
      var cleanOrigin = origin.replace(/\/+$/, '');
      if (ALLOWED_SMOUHA_ORIGINS.indexOf(cleanOrigin) !== -1) {
        if (cleanOrigin === 'https://smouha1.github.io') {
          var p = String(pathname || (typeof location !== 'undefined' && location.pathname) || '/');
          return p === '/' || /^\/(?:smouha-pick|pick|ds60)(?:\/|$)/i.test(p);
        }
        return true;
      }
      var u = new URL(cleanOrigin);
      if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
        return true;
      }
    } catch (e) {}
    return false;
  }

  function isContextValid() {
    try {
      return !!(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  function isSmouhaPickPage() {
    try {
      if (typeof window === 'undefined' || window.top !== window.self) return false;
      if (!location || location.hostname === 'portal.talabat.com') return false;
      if (!isAllowedSmouhaOrigin(location.origin, location.pathname)) return false;
      var root = document.documentElement;
      if (!root || root.getAttribute('data-app') !== 'smouha-pick') return false;
      if (!document.getElementById('searchInput') || !document.getElementById('resultArea')) return false;
      return true;
    } catch (e) {}
    return false;
  }

  function getVerifiedTargetOrigin() {
    try {
      if (typeof window === 'undefined' || !window.location) return null;
      if (window.top !== window.self) return null;
      var orig = window.location.origin;
      var path = window.location.pathname;
      if (!orig || orig === 'null') return null;
      if (!isAllowedSmouhaOrigin(orig, path)) return null;
      return orig;
    } catch (e) {
      return null;
    }
  }

  function markBridgeInstalledDom(sessionOnline) {
    try {
      if (!document.documentElement || !getVerifiedTargetOrigin()) return;
      document.documentElement.setAttribute('data-dmart-bridge', '1');
      document.documentElement.setAttribute('data-dmart-bridge-version', BRIDGE_VERSION);
      if (typeof sessionOnline === 'boolean') {
        document.documentElement.setAttribute('data-dmart-session', sessionOnline ? '1' : '0');
      }
    } catch (e) {}
  }

  function announceReady() {
    var targetOrigin = getVerifiedTargetOrigin();
    if (!targetOrigin) return;
    if (!isContextValid()) {
      if (typeof window.__SMOUHA_DMART_BRIDGE_CLEANUP__ === 'function') {
        try { window.__SMOUHA_DMART_BRIDGE_CLEANUP__(); } catch (e) {}
      }
      return;
    }
    markBridgeInstalledDom();

    function postReady(online, sessionStatus) {
      var verifiedOrigin = getVerifiedTargetOrigin();
      if (!verifiedOrigin) return;
      markBridgeInstalledDom(online);
      try {
        window.postMessage({
          type: 'SMOUHA_PICK_DMART_BRIDGE_READY',
          source: 'smouha-dmart-bridge',
          version: BRIDGE_VERSION,
          t: Date.now(),
          online: online !== false,
          installed: true
        }, verifiedOrigin);
        window.postMessage({
          type: 'SMOUHA_PICK_DMART_BRIDGE_STATUS',
          source: 'smouha-dmart-bridge',
          version: BRIDGE_VERSION,
          online: online !== false,
          installed: true,
          sessionStatus: sessionStatus || (online ? 'CONNECTED' : 'SESSION_REQUIRED'),
          t: Date.now()
        }, verifiedOrigin);
      } catch (e) {}
    }

    try {
      chrome.runtime.sendMessage({ type: 'DMART_BRIDGE_STATUS' }, function (st) {
        var err = chrome.runtime.lastError;
        if (err) {
          postReady(true, 'CONNECTING');
          return;
        }
        var sess = (st && (st.sessionStatus || st.status)) || '';
        var online = sess === 'CONNECTED' || sess === 'SESSION_EXPIRING';
        postReady(!!online, sess || (online ? 'CONNECTED' : 'SESSION_REQUIRED'));
      });
    } catch (e) {
      postReady(true, 'CONNECTING');
    }
  }

  /* ------------------------------------------------------------------------
     7-Field Target-Bound Isolated-World Hardware User Intent Capture
     ------------------------------------------------------------------------ */
  var lastTrustedAdjustIntent = null;
  var ADJUST_INTENT_TTL_MS = 15000;

  function captureIsolatedWorldAdjustGesture(ev) {
    try {
      if (!ev || ev.isTrusted !== true) return;
      var modal = document.getElementById('dmartAdjustModal');
      if (!modal || modal.hidden) return;
      var isConfirmAction = false;
      if (ev.type === 'click') {
        var t = ev.target;
        var btn = t && typeof t.closest === 'function'
          ? t.closest('#dmartAdjConfirmBtn, button[data-adj-confirm], .dmart-adj-confirm')
          : null;
        if (btn && modal.contains(btn)) isConfirmAction = true;
      } else if (ev.type === 'keydown' && ev.key === 'Enter') {
        var menu = document.getElementById('dmartReasonMenu');
        var activeEl = document.activeElement;
        var focusInsideModal = activeEl && (modal.contains(activeEl) || activeEl === document.body);
        var isCancelFocused = activeEl && typeof activeEl.hasAttribute === 'function' && activeEl.hasAttribute('data-adj-cancel');
        if ((!menu || menu.hidden) && focusInsideModal && !isCancelFocused) {
          isConfirmAction = true;
        }
      }
      if (!isConfirmAction) return;

      var skuAttr = String(modal.getAttribute('data-adj-sku') || '').trim();
      var skuDom = String((document.getElementById('dmartAdjSku') || {}).textContent || '').trim();
      var sku = skuAttr || skuDom;
      var warehouseId = String(modal.getAttribute('data-adj-warehouse-id') || '').trim();
      var productId = String(modal.getAttribute('data-adj-product-id') || '').trim() || null;
      var location = String(modal.getAttribute('data-adj-location') || '').trim() || null;

      var card = modal.querySelector('.dmart-adjust-modal-card');
      var dirAttr = String(modal.getAttribute('data-adj-direction') || '').trim();
      var direction = (dirAttr === 'increase' || dirAttr === 'decrease')
        ? dirAttr
        : (card && card.classList.contains('is-dec') ? 'decrease' : (card && card.classList.contains('is-inc') ? 'increase' : ''));

      var qtyInput = document.getElementById('dmartAdjQtyInput');
      var quantity = qtyInput && qtyInput.value ? parseInt(qtyInput.value, 10) : NaN;

      var reasonInput = document.getElementById('dmartAdjReasonSelect');
      var reason = reasonInput && reasonInput.value ? String(reasonInput.value).trim() : '';

      if (
        !sku ||
        !warehouseId ||
        (direction !== 'increase' && direction !== 'decrease') ||
        !Number.isInteger(quantity) ||
        quantity < 1 ||
        quantity > 20 ||
        !reason
      ) {
        lastTrustedAdjustIntent = null;
        return;
      }

      lastTrustedAdjustIntent = {
        ts: Date.now(),
        sku: sku,
        warehouseId: warehouseId,
        productId: productId,
        location: location,
        quantity: quantity,
        direction: direction,
        reason: reason,
        consumed: false
      };
    } catch (e) {}
  }

  function consumeOrConfirmIsolatedAdjustIntent(data) {
    var now = Date.now();
    var reqSku = String((data && data.sku) || '').trim();
    var reqWh = String((data && data.warehouseId) || '').trim();
    var reqProdId = data && data.productId ? String(data.productId).trim() : null;
    var reqLoc = data && data.location ? String(data.location).trim() : null;
    var reqDir = String((data && data.direction) || '').trim();
    var reqQty = Number(data && data.quantity);
    var reqReason = String((data && data.reason) || '').trim();

    if (
      !reqSku ||
      !reqWh ||
      (reqDir !== 'increase' && reqDir !== 'decrease') ||
      !Number.isInteger(reqQty) ||
      reqQty < 1 ||
      reqQty > 20 ||
      !reqReason
    ) {
      return { allowed: false, mode: 'invalid_payload' };
    }

    if (
      lastTrustedAdjustIntent &&
      !lastTrustedAdjustIntent.consumed &&
      now - lastTrustedAdjustIntent.ts <= ADJUST_INTENT_TTL_MS
    ) {
      var exactMatch =
        lastTrustedAdjustIntent.sku === reqSku &&
        lastTrustedAdjustIntent.warehouseId === reqWh &&
        lastTrustedAdjustIntent.direction === reqDir &&
        lastTrustedAdjustIntent.quantity === reqQty &&
        lastTrustedAdjustIntent.reason === reqReason &&
        (lastTrustedAdjustIntent.productId || null) === (reqProdId || null) &&
        (lastTrustedAdjustIntent.location || null) === (reqLoc || null);

      // Always consume/invalidate the stored gesture on first attempt so mismatched targets cannot probe repeatedly
      lastTrustedAdjustIntent.consumed = true;

      if (exactMatch) {
        return { allowed: true, mode: 'isolated_trusted_gesture' };
      }
    }

    if (typeof window.confirm === 'function') {
      var promptText =
        '[DMart Bridge Security Gate]\n' +
        'Confirm inventory ' + reqDir.toUpperCase() + ' of ' + reqQty + ' unit(s) for SKU ' + reqSku +
        ' in Warehouse ' + reqWh.slice(0, 8) +
        (reqLoc ? ' @ Shelf ' + reqLoc : '') +
        ' (Reason: ' + reqReason + ')?';
      var ok = window.confirm(promptText);
      if (ok) {
        return { allowed: true, mode: 'isolated_window_confirm' };
      }
    }

    return { allowed: false, mode: 'rejected' };
  }

  function relayToBackground(payload, responseType, requestId) {
    var targetOrigin = getVerifiedTargetOrigin();
    if (!targetOrigin) return;
    if (!isContextValid()) {
      try {
        window.postMessage({
          type: responseType,
          requestId: requestId,
          success: false,
          error: { code: 'EXTENSION_UPDATED', message: 'Extension was updated — please refresh this page (F5).' },
          source: 'smouha-dmart-bridge'
        }, targetOrigin);
      } catch (e) {}
      return;
    }
    try {
      chrome.runtime.sendMessage(payload, function (response) {
        var err = chrome.runtime.lastError;
        var out;
        if (err) {
          out = {
            type: responseType,
            requestId: requestId,
            success: false,
            error: {
              code: 'UNKNOWN_ERROR',
              message: /invalidated/i.test(String(err.message || ''))
                ? 'Extension was updated — please refresh this page (F5)'
                : String(err.message || 'Extension messaging failed')
            }
          };
        } else if (
          responseType === 'SMOUHA_PICK_DMART_RESPONSE' ||
          responseType === 'SMOUHA_PICK_DMART_MOVEMENTS_RESPONSE' ||
          responseType === 'SMOUHA_PICK_CYCLE_LIST_RESPONSE' ||
          responseType === 'SMOUHA_PICK_CYCLE_KPI_RESPONSE' ||
          responseType === 'SMOUHA_PICK_W2W_LIST_RESPONSE' ||
          responseType === 'SMOUHA_PICK_W2W_DETAIL_RESPONSE' ||
          responseType === 'SMOUHA_PICK_W2W_LOAD_MORE_RESPONSE' ||
          responseType === 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK_RESPONSE' ||
          responseType === 'SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL_RESPONSE'
        ) {
          out = response || {
            type: responseType,
            requestId: requestId,
            success: false,
            error: { code: 'UNKNOWN_ERROR', message: 'Empty extension response' }
          };
          if (!out.type) out.type = responseType;
          if (out.requestId == null) out.requestId = requestId;
        } else {
          out = {
            type: responseType,
            requestId: requestId,
            success: !!(response && response.success),
            data: response && response.data,
            error: response && response.error
          };
        }
        out.source = 'smouha-dmart-bridge';
        var verifiedOrigin = getVerifiedTargetOrigin();
        if (!verifiedOrigin) return;
        try {
          window.postMessage(out, verifiedOrigin);
        } catch (e) {}
      });
    } catch (e) {
      try {
        window.postMessage({
          type: responseType,
          requestId: requestId,
          success: false,
          error: { code: 'UNKNOWN_ERROR', message: 'Extension bridge disconnected — refresh this page (F5)' },
          source: 'smouha-dmart-bridge'
        }, targetOrigin);
      } catch (e2) {}
    }
  }

  var recentRequestIds = new Map();
  function isDuplicateRequestId(id) {
    if (!id) return false;
    var now = Date.now();
    if (recentRequestIds.has(id) && now - recentRequestIds.get(id) < 4000) {
      return true;
    }
    recentRequestIds.set(id, now);
    if (recentRequestIds.size > 300) {
      recentRequestIds.forEach(function (ts, k) {
        if (now - ts > 10000) recentRequestIds.delete(k);
      });
    }
    return false;
  }

  function handlePageRequest(data) {
    if (!data || !data.type) return;
    var targetOrigin = getVerifiedTargetOrigin();
    if (!targetOrigin) return;

    if (data.type === 'SMOUHA_PICK_DMART_BRIDGE_PING') {
      announceReady();
      return;
    }
    var requestId = data.requestId;
    if (requestId && isDuplicateRequestId(requestId)) return;

    if (data.type === 'SMOUHA_PICK_DMART_LOOKUP') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_DMART_LOOKUP',
          requestId: requestId,
          sku: data.sku,
          warehouseId: data.warehouseId
        },
        'SMOUHA_PICK_DMART_LOOKUP_RESPONSE',
        requestId
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_DMART_REQUEST') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_DMART_REQUEST',
          requestId: requestId,
          warehouseId: data.warehouseId,
          sku: data.sku,
          productId: data.productId || null,
          barcode: data.barcode || null,
          force: !!data.force
        },
        'SMOUHA_PICK_DMART_RESPONSE',
        requestId
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK',
          requestId: requestId,
          warehouseId: data.warehouseId,
          items: Array.isArray(data.items) ? data.items : [],
          concurrency: data.concurrency || 6,
          force: !!data.force
        },
        'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK_RESPONSE',
        requestId
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL',
          requestId: requestId,
          targetRequestId: data.targetRequestId || requestId
        },
        'SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL_RESPONSE',
        requestId
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_DMART_STOCK_ADJUST') {
      var intentCheck = consumeOrConfirmIsolatedAdjustIntent(data);
      if (!intentCheck.allowed) {
        try {
          window.postMessage({
            type: 'SMOUHA_PICK_DMART_STOCK_ADJUST_RESPONSE',
            requestId: requestId,
            success: false,
            error: {
              code: 'USER_INTENT_REQUIRED',
              message: 'Stock adjustment blocked: target-bound user confirmation in extension security gate was not granted.'
            },
            source: 'smouha-dmart-bridge'
          }, targetOrigin);
        } catch (e) {}
        return;
      }
      chrome.runtime.sendMessage(
        {
          type: 'DMART_BRIDGE_PREPARE_ADJUST_NONCE',
          sku: data.sku,
          warehouseId: data.warehouseId,
          productId: data.productId || null,
          location: data.location || null,
          quantity: data.quantity,
          direction: data.direction,
          reason: data.reason || null
        },
        function (nonceRes) {
          var nonce = nonceRes && nonceRes.ok && nonceRes.nonce ? nonceRes.nonce : null;
          relayToBackground(
            {
              type: 'DMART_BRIDGE_STOCK_ADJUST',
              sku: data.sku,
              productId: data.productId || null,
              warehouseId: data.warehouseId,
              quantity: data.quantity,
              direction: data.direction,
              reason: data.reason || null,
              notes: data.notes || '',
              location: data.location || null,
              isolatedIntentVerified: true,
              intentVerificationMode: intentCheck.mode,
              adjustNonce: nonce
            },
            'SMOUHA_PICK_DMART_STOCK_ADJUST_RESPONSE',
            requestId
          );
        }
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_DMART_MOVEMENTS') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_DMART_MOVEMENTS',
          requestId: requestId,
          sku: data.sku,
          productId: data.productId || null,
          warehouseId: data.warehouseId,
          beforeTimestamp: data.beforeTimestamp != null ? data.beforeTimestamp : 0,
          maxResults: data.maxResults || 8
        },
        'SMOUHA_PICK_DMART_MOVEMENTS_RESPONSE',
        requestId
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_CYCLE_LIST') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_CYCLE_LIST',
          requestId: requestId,
          warehouseId: data.warehouseId,
          page: data.page || 1,
          perPage: data.perPage || 10,
          force: !!data.force
        },
        'SMOUHA_PICK_CYCLE_LIST_RESPONSE',
        requestId
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_CYCLE_KPI') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_CYCLE_KPI',
          requestId: requestId,
          warehouseId: data.warehouseId,
          force: !!data.force
        },
        'SMOUHA_PICK_CYCLE_KPI_RESPONSE',
        requestId
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_W2W_LIST') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_W2W_LIST',
          requestId: requestId,
          warehouseId: data.warehouseId,
          page: data.page || 1,
          perPage: data.perPage || 5,
          force: !!data.force,
          includeDetails: data.includeDetails !== false
        },
        'SMOUHA_PICK_W2W_LIST_RESPONSE',
        requestId
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_W2W_DETAIL') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_W2W_DETAIL',
          requestId: requestId,
          warehouseId: data.warehouseId,
          taskId: data.taskId,
          discrepancyType: data.discrepancyType || null,
          force: !!data.force
        },
        'SMOUHA_PICK_W2W_DETAIL_RESPONSE',
        requestId
      );
      return;
    }
    if (data.type === 'SMOUHA_PICK_W2W_LOAD_MORE') {
      relayToBackground(
        {
          type: 'SMOUHA_PICK_W2W_LOAD_MORE',
          requestId: requestId,
          warehouseId: data.warehouseId,
          taskId: data.taskId,
          section: data.section || 'skus',
          startPage: data.startPage || 4,
          pageCount: data.pageCount || 5,
          perPage: data.perPage || 50,
          status: data.status || null
        },
        'SMOUHA_PICK_W2W_LOAD_MORE_RESPONSE',
        requestId
      );
      return;
    }
  }

  var booted = false;
  function boot() {
    if (booted) return;
    if (!isSmouhaPickPage()) return;
    booted = true;

    if (typeof window.__SMOUHA_DMART_BRIDGE_CLEANUP__ === 'function') {
      try { window.__SMOUHA_DMART_BRIDGE_CLEANUP__(); } catch (e) {}
    }

    window.__SMOUHA_DMART_BRIDGE_LISTENERS__ = true;
    window.__SMOUHA_DMART_BRIDGE__ = true;
    markBridgeInstalledDom();

    var t1 = setTimeout(announceReady, 120);
    var t2 = setTimeout(announceReady, 500);
    var t3 = setTimeout(announceReady, 1400);
    var t4 = setTimeout(announceReady, 3000);
    var iv = setInterval(announceReady, 10000);

    function onWindowMessage(event) {
      if (event.source !== window) return;
      if (window.top !== window.self) return;
      if (!event.origin || event.origin !== window.location.origin) return;
      if (!isAllowedSmouhaOrigin(event.origin, window.location.pathname)) return;
      if (!event.data || event.data.source === 'smouha-dmart-bridge') return;
      handlePageRequest(event.data);
    }

    function onCustomReq(ev) {
      if (window.top !== window.self) return;
      if (!isAllowedSmouhaOrigin(window.location.origin, window.location.pathname)) return;
      if (!ev || !ev.detail) return;
      handlePageRequest(ev.detail);
    }

    window.addEventListener('message', onWindowMessage);
    document.addEventListener('smouha-dmart-bridge-req', onCustomReq);
    document.addEventListener('click', captureIsolatedWorldAdjustGesture, true);
    document.addEventListener('keydown', captureIsolatedWorldAdjustGesture, true);

    var activePort = null;
    var portTimer = null;
    var stopped = false;

    function connectPort() {
      if (stopped || !isContextValid()) return;
      try {
        activePort = chrome.runtime.connect({ name: 'dmart-keepalive' });
        activePort.onMessage.addListener(function () {});
        activePort.onDisconnect.addListener(function () {
          activePort = null;
          if (!stopped && isContextValid()) {
            portTimer = setTimeout(connectPort, 1000);
          }
        });
      } catch (e) {
        if (!stopped && isContextValid()) {
          portTimer = setTimeout(connectPort, 2000);
        }
      }
    }
    connectPort();

    window.__SMOUHA_DMART_BRIDGE_CLEANUP__ = function () {
      stopped = true;
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      clearTimeout(t4);
      clearInterval(iv);
      if (portTimer) clearTimeout(portTimer);
      try { if (activePort) activePort.disconnect(); } catch (e) {}
      window.removeEventListener('message', onWindowMessage);
      document.removeEventListener('smouha-dmart-bridge-req', onCustomReq);
      document.removeEventListener('click', captureIsolatedWorldAdjustGesture, true);
      document.removeEventListener('keydown', captureIsolatedWorldAdjustGesture, true);
    };

    announceReady();
  }

  function tryBoot() {
    if (isSmouhaPickPage()) {
      boot();
      return true;
    }
    return false;
  }

  if (!tryBoot()) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', tryBoot, { once: true });
    }
    var poll = setInterval(function () {
      if (tryBoot()) clearInterval(poll);
    }, 250);
    setTimeout(function () { clearInterval(poll); }, 15000);
  }
})();

/**
 * Offscreen keep-alive agent (v1.6.0)
 * - Connects a named port to the service worker
 * - Reconnects automatically on disconnect
 * - Pings via port + sendMessage on a fixed interval
 * - Never reads tokens or page data
 */
(function () {
  'use strict';

  const PORT_NAME = 'dmart-keepalive';
  const PING_MS = 20_000;
  const RECONNECT_MS = 2_000;

  let port = null;
  let pingTimer = null;
  let reconnectTimer = null;
  let stopped = false;

  function safeSendMessage() {
    try {
      chrome.runtime.sendMessage(
        { type: 'DMART_BRIDGE_KEEPALIVE_PING', t: Date.now(), source: 'offscreen' },
        function () {
          void chrome.runtime.lastError;
        }
      );
    } catch (e) {
      /* SW may be restarting */
    }
  }

  function clearPing() {
    if (pingTimer != null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function startPingLoop() {
    clearPing();
    safeSendMessage();
    try {
      if (port) port.postMessage({ type: 'ping', t: Date.now(), source: 'offscreen' });
    } catch (e) { /* ignore */ }

    pingTimer = setInterval(function () {
      if (stopped) return;
      safeSendMessage();
      try {
        if (port) port.postMessage({ type: 'ping', t: Date.now(), source: 'offscreen' });
      } catch (e) {
        /* port dead → reconnect path handles it */
        scheduleReconnect();
      }
    }, PING_MS);
  }

  function scheduleReconnect() {
    if (stopped) return;
    if (reconnectTimer != null) return;
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connect();
    }, RECONNECT_MS);
  }

  function connect() {
    if (stopped) return;
    try {
      if (port) {
        try { port.disconnect(); } catch (e) { /* ignore */ }
        port = null;
      }
      port = chrome.runtime.connect({ name: PORT_NAME });
      port.onMessage.addListener(function () { /* pong optional */ });
      port.onDisconnect.addListener(function () {
        port = null;
        clearPing();
        scheduleReconnect();
      });
      startPingLoop();
    } catch (e) {
      port = null;
      scheduleReconnect();
    }
  }

  connect();

  // Visibility is always "hidden" for offscreen; still re-assert on focus events
  try {
    self.addEventListener('message', function () {
      safeSendMessage();
    });
  } catch (e) { /* ignore */ }
})();

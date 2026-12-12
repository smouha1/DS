/* Content script on portal.talabat.com — keepalive + warehouse lock */
(function () {
  'use strict';
  console.info('[DMart Bridge] Portal page observed (v1.20.0)');

  function startKeepAlivePort() {
    let port = null;
    let timer = null;
    function connect() {
      try {
        port = chrome.runtime.connect({ name: 'dmart-keepalive' });
        port.onDisconnect.addListener(() => {
          port = null;
          if (timer) { clearInterval(timer); timer = null; }
          setTimeout(connect, 2000);
        });
        timer = setInterval(() => {
          try { if (port) port.postMessage({ type: 'ping', t: Date.now() }); } catch (e) {}
        }, 15000);
        try { port.postMessage({ type: 'ping', t: Date.now() }); } catch (e) {}
      } catch (e) {
        setTimeout(connect, 3000);
      }
    }
    connect();
  }
  try { startKeepAlivePort(); } catch (e) {}

  var enforcing = false;
  function inventoryUrl(whId) {
    return 'https://portal.talabat.com/pv2/eg/p/inventory/w/' + encodeURIComponent(whId) +
      '?search=&is_active=0&is_available=0&is_sample=0&sort=0&page=1';
  }
  function extractWhId(href) {
    try {
      var m = String(href || location.href).match(/\/inventory\/(?:cycle\/)?w\/([0-9a-f-]{30,})/i);
      return m ? m[1].toLowerCase() : '';
    } catch (e) { return ''; }
  }
  function enforceLock() {
    if (enforcing) return;
    chrome.storage.local.get(['dmart_wh_lock', 'dmart_locked_wh', 'dmart_selected_wh'], function (st) {
      if (!st || !st.dmart_wh_lock) return;
      var locked = String(st.dmart_locked_wh || st.dmart_selected_wh || '').toLowerCase();
      if (!locked) return;
      var cur = extractWhId(location.href);
      if (!cur) return;
      if (cur === locked) return;
      enforcing = true;
      console.info('[DMart Bridge] Warehouse lock redirect', cur, '→', locked);
      location.replace(inventoryUrl(locked));
    });
  }
  enforceLock();
  // SPA navigations
  var last = location.href;
  setInterval(function () {
    if (location.href !== last) {
      last = location.href;
      enforceLock();
    }
  }, 800);
  window.addEventListener('popstate', enforceLock);
})();

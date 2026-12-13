(function () {
  'use strict';

  let warehouses = [];
  let selectedId = '';
  let lockOn = false;
  let searchFilter = '';

  function setDot(id, state) {
    const el = document.getElementById(id);
    if (!el) return;
    el.className = 'dot ' + (state || 'muted');
  }

  function formatFriendlyName(name) {
    const s = String(name || '');
    if (s === 'EG_Alexandria Smouha_DS_60') return 'Smouha DS 60 (EG_Alexandria Smouha_DS_60)';
    return s.replace(/^EG_/, '').replace(/_/g, ' ');
  }

  function renderWhList() {
    const box = document.getElementById('whList');
    if (!box) return;
    if (!warehouses.length) {
      box.textContent = 'No warehouses loaded';
      return;
    }
    const q = searchFilter.trim().toLowerCase();
    const filtered = q
      ? warehouses.filter((w) => String(w.name || '').toLowerCase().includes(q) || String(w.id || '').toLowerCase().includes(q))
      : warehouses;

    if (!filtered.length) {
      box.innerHTML = '<div style="padding:10px;text-align:center;color:#64748B;font-size:11.5px">No matching warehouse</div>';
      return;
    }

    box.innerHTML = filtered
      .map((w) => {
        const active = w.id === selectedId ? ' active' : '';
        return (
          '<div class="wh-item' +
          active +
          '" data-id="' +
          w.id +
          '">' +
          '<span class="check">✓</span>' +
          '<span class="name">' +
          formatFriendlyName(w.name) +
          '</span>' +
          '</div>'
        );
      })
      .join('');

    box.querySelectorAll('.wh-item').forEach((el) => {
      el.addEventListener('click', () => {
        selectedId = el.getAttribute('data-id');
        chrome.storage.local.set({ dmart_selected_wh: selectedId });
        if (lockOn) {
          chrome.runtime.sendMessage({
            type: 'DMART_BRIDGE_SET_WH_LOCK',
            lock: true,
            warehouseId: selectedId,
          });
        }
        renderWhList();
        updateLockUi();
      });
    });
  }

  function updateLockUi() {
    const btn = document.getElementById('lockBtn');
    const meta = document.getElementById('lockMeta');
    if (!btn || !meta) return;
    if (lockOn && selectedId) {
      btn.classList.add('on');
      btn.textContent = '🔒 Locked';
      const w = warehouses.find((x) => x.id === selectedId);
      meta.textContent = w ? formatFriendlyName(w.name) : selectedId.slice(0, 8);
    } else {
      btn.classList.remove('on');
      btn.textContent = '🔓 Unlocked';
      meta.textContent = 'No lock active';
    }
  }

  function loadWh() {
    fetch(chrome.runtime.getURL('warehouses.json'))
      .then((r) => r.json())
      .then((data) => {
        warehouses = Array.isArray(data) ? data : [];
        chrome.storage.local.get(['dmart_selected_wh', 'dmart_wh_lock'], (st) => {
          selectedId = st.dmart_selected_wh || '';
          lockOn = !!st.dmart_wh_lock;
          if (!selectedId) {
            const sm = warehouses.find((w) => /Smouha_DS_60/i.test(w.name)) || warehouses[0];
            if (sm) selectedId = sm.id;
          }
          renderWhList();
          updateLockUi();
        });
      })
      .catch(() => {
        const box = document.getElementById('whList');
        if (box) box.textContent = 'Failed to load warehouses';
      });
  }

  document.getElementById('whSearchInput')?.addEventListener('input', (e) => {
    searchFilter = e.target.value || '';
    renderWhList();
  });

  document.getElementById('lockBtn')?.addEventListener('click', () => {
    if (!selectedId) return;
    lockOn = !lockOn;
    chrome.storage.local.set({
      dmart_wh_lock: lockOn,
      dmart_selected_wh: selectedId,
      dmart_locked_wh: lockOn ? selectedId : '',
    });
    updateLockUi();
    chrome.runtime.sendMessage({
      type: 'DMART_BRIDGE_SET_WH_LOCK',
      lock: lockOn,
      warehouseId: selectedId,
    });
  });

  function check() {
    try {
      const m = chrome.runtime.getManifest();
      const pill = document.getElementById('extVerPill');
      if (pill && m && m.version) pill.textContent = 'v' + m.version;
    } catch (e) {}

    chrome.runtime.sendMessage({ type: 'DMART_BRIDGE_STATUS' }, (st) => {
      if (chrome.runtime.lastError || !st) {
        setDot('dotBridge', 'bad');
        document.getElementById('lblBridge').textContent = 'Offline';
        return;
      }
      setDot('dotBridge', 'ok');
      document.getElementById('lblBridge').textContent = 'Active';

      const sess = st.sessionStatus || st.status || 'UNKNOWN';
      document.getElementById('lblSession').textContent = sess === 'CONNECTED' ? 'Connected' : sess;
      setDot('dotSession', sess === 'CONNECTED' ? 'ok' : sess === 'SESSION_EXPIRING' ? 'warn' : 'bad');

      const apiOk = !!st.hasAuth || sess === 'CONNECTED' || sess === 'SESSION_EXPIRING';
      document.getElementById('lblApi').textContent = apiOk ? 'Ready' : 'Sign In';
      setDot('dotApi', apiOk ? 'ok' : 'bad');

      document.getElementById('lblCookies').textContent = st.hasCookies ? 'Captured' : 'Missing';
      setDot('dotCookies', st.hasCookies ? 'ok' : 'warn');

      const detail = document.getElementById('detail');
      const parts = [];
      if (st.expiresInMs != null) parts.push('JWT Token: ~' + Math.max(0, Math.round(st.expiresInMs / 60000)) + ' min remaining');
      if (st.lastError) parts.push('Alert: ' + st.lastError);
      if (detail) detail.textContent = parts.join(' · ');

      const exp = document.getElementById('expiryMeta');
      if (exp) exp.textContent = st.capturedAt ? 'Last sync: ' + new Date(st.capturedAt).toLocaleTimeString() : '';
    });

    loadLogs();
  }

  function loadLogs() {
    const box = document.getElementById('logBox');
    const count = document.getElementById('logCount');
    chrome.runtime.sendMessage({ type: 'DMART_BRIDGE_GET_LOGS' }, (res) => {
      if (chrome.runtime.lastError || !res || !res.ok) {
        if (box) box.textContent = 'Could not load logs';
        return;
      }
      const logs = res.logs || [];
      if (count) count.textContent = '(' + logs.length + ')';
      if (!logs.length) {
        if (box) box.textContent = 'No recent events';
        return;
      }
      if (box) {
        box.textContent = logs
          .slice(-40)
          .map((l) => {
            const t = (l.ts || l.t || '').replace(/^.*T/, '').replace(/\..*$/, '');
            const lv = (l.level || 'info').toUpperCase();
            const ev = l.event || l.msg || '';
            return '[' + t + '] ' + lv + ': ' + ev;
          })
          .join('\n');
        box.scrollTop = box.scrollHeight;
      }
    });
  }

  document.getElementById('refresh')?.addEventListener('click', check);
  document.getElementById('forceRefresh')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'DMART_BRIDGE_FORCE_REFRESH' }, () => setTimeout(check, 600));
  });
  document.getElementById('copyLogs')?.addEventListener('click', () => {
    const t = document.getElementById('logBox')?.textContent || '';
    navigator.clipboard.writeText(t).catch(() => {});
  });
  document.getElementById('clearLogs')?.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'DMART_BRIDGE_CLEAR_LOGS' }, () => loadLogs());
  });

  loadWh();
  check();
  setInterval(check, 6000);
})();

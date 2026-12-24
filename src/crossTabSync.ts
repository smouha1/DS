/* ============================================================================
   crossTabSync.js — MODULE: Zero-Latency Multi-Tab State Synchronization
   ----------------------------------------------------------------------------
   Uses BroadcastChannel ('smouha_pick_sync_v3') to synchronize:
     • Warehouse branch switches
     • Theme toggles (Light / Dark)
     • Stock adjustments (invalidates stale live cache across tabs)
     • Settings changes
   ============================================================================ */

const CHANNEL_NAME = 'smouha_pick_sync_v3';
const TAB_ID = 'tab_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);

let channel: BroadcastChannel | null = null;

export function initCrossTabSync() {
  if (channel || typeof BroadcastChannel === 'undefined') return;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || msg.sender === TAB_ID) return;

      if (msg.type === 'THEME_CHANGED' && typeof msg.theme === 'string') {
        document.documentElement.setAttribute('data-theme', msg.theme);
      } else if (msg.type === 'STOCK_ADJUSTED' && msg.detail) {
        window.dispatchEvent(new CustomEvent('smouha:cross-tab-stock-adjusted', { detail: msg.detail }));
      } else if (msg.type === 'SETTINGS_CHANGED') {
        window.dispatchEvent(new CustomEvent('smouha:settings-changed', { detail: { fromCrossTab: true } }));
      }
    };

    window.addEventListener('smouha:stock-adjusted', (e: Event) => {
      broadcastSync('STOCK_ADJUSTED', { detail: e.detail || null });
    });
  } catch (e) {
    /* BroadcastChannel optional in older WebViews */
  }
}

export function broadcastSync(type: string, payload: Record<string, unknown> = {}) {
  if (!channel) return;
  try {
    channel.postMessage({
      type,
      sender: TAB_ID,
      at: Date.now(),
      ...payload,
    });
  } catch (e) {}
}

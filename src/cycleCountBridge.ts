import { recordDiagnostic } from './utils.js';
/* ============================================================================
   cycleCountBridge.ts — Dedicated Extension Bridge RPC Transport for Cycle & W2W
   ----------------------------------------------------------------------------
   Extracted from cycleCountView.ts (Gate 6 / SMP-R11) so HTML view templates
   remain 100% pure and separated from window.postMessage network transport.
   Handles:
     • SMOUHA_PICK_CYCLE_LIST / SMOUHA_PICK_CYCLE_LIST_RESPONSE
     • SMOUHA_PICK_CYCLE_KPI / SMOUHA_PICK_CYCLE_KPI_RESPONSE
     • SMOUHA_PICK_W2W_LIST / SMOUHA_PICK_W2W_LIST_RESPONSE
     • SMOUHA_PICK_W2W_DETAIL / SMOUHA_PICK_W2W_DETAIL_RESPONSE
     • SMOUHA_PICK_DMART_REQUEST (on-demand eye stock inspection)
   ============================================================================ */

import * as warehouse from './warehouse.js';
import * as dmartLive from './dmartLive.js';

function nextReqId(prefix: string = 'cyc') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function sendBridgeRequest(
  reqType: string,
  resType: string,
  payload: Record<string, any> = {},
  timeoutMs: number = 20000
): Promise<any> {
  return new Promise<any>((resolve: (v?: any) => void) => {
    const requestId = payload.requestId || nextReqId('req');
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      resolve({
        ok: false,
        success: false,
        requestId,
        error: { code: 'TIMEOUT', message: `${reqType} timed out` },
      });
    }, timeoutMs);

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const d = event.data;
      if (!d || d.source !== 'smouha-dmart-bridge') return;
      if (d.type !== resType || d.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve({
        ok: !!d.success,
        success: !!d.success,
        requestId,
        data: d.data || null,
        error: d.error || null,
      });
    }

    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          ...payload,
          type: reqType,
          requestId,
        },
        window.location.origin
      );
    } catch (e: any) {
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      recordDiagnostic('cycleCountBridge:post', e);
      resolve({
        ok: false,
        success: false,
        requestId,
        error: { code: 'POST_FAILED', message: String((e && e.message) || e) },
      });
    }
  });
}

function requestCycleListBridgeOnly(warehouseId: string, page: number = 1, perPage: number = 10, force: boolean = false, timeoutMs: number = 20000): Promise<any> {
  return new Promise<any>((resolve: (v?: any) => void) => {
    const requestId = nextReqId('cyclist');
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      resolve({
        success: false,
        error: { code: 'TIMEOUT', message: 'Extension bridge timed out — make sure DMart Bridge v1.12.0+ is loaded and portal is open' },
      });
    }, timeoutMs);

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const d = event.data;
      if (!d || d.source !== 'smouha-dmart-bridge') return;
      if (d.type !== 'SMOUHA_PICK_CYCLE_LIST_RESPONSE' || d.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(d);
    }

    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          type: 'SMOUHA_PICK_CYCLE_LIST',
          requestId,
          warehouseId: String(warehouseId || ''),
          page: Number(page) || 1,
          perPage: Number(perPage) || 10,
          force: !!force,
        },
        window.location.origin
      );
    } catch (e: any) {
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      recordDiagnostic('cycleCountBridge:post', e);
      resolve({ success: false, error: { code: 'POST_FAILED', message: String((e && e.message) || e) } });
    }
  });
}

function requestW2WListBridgeOnly(warehouseId: string, page: number = 1, perPage: number = 10, force: boolean = false, timeoutMs: number = 18000): Promise<any> {
  return new Promise<any>((resolve: (v?: any) => void) => {
    const requestId = nextReqId('w2wlist');
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      resolve({
        success: false,
        error: { code: 'TIMEOUT', message: 'Wall-to-Wall list request timed out' },
      });
    }, timeoutMs);

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const d = event.data;
      if (!d || d.source !== 'smouha-dmart-bridge') return;
      if (d.type !== 'SMOUHA_PICK_W2W_LIST_RESPONSE' || d.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(d);
    }

    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          type: 'SMOUHA_PICK_W2W_LIST',
          requestId,
          warehouseId: String(warehouseId || ''),
          page: Number(page) || 1,
          perPage: Number(perPage) || 10,
          force: !!force,
          includeDetails: true,
        },
        window.location.origin
      );
    } catch (e: any) {
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      recordDiagnostic('cycleCountBridge:post', e);
      resolve({ success: false, error: { code: 'POST_FAILED', message: String((e && e.message) || e) } });
    }
  });
}

export function requestW2WDetailBridgeOnly(warehouseId: string, taskId: string, force: boolean = false, timeoutMs: number = 18000): Promise<any> {
  return new Promise<any>((resolve: (v?: any) => void) => {
    const requestId = nextReqId('w2wdet');
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      resolve({
        success: false,
        error: { code: 'TIMEOUT', message: 'Wall-to-Wall detail request timed out' },
      });
    }, timeoutMs);

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const d = event.data;
      if (!d || d.source !== 'smouha-dmart-bridge') return;
      if (d.type !== 'SMOUHA_PICK_W2W_DETAIL_RESPONSE' || d.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(d);
    }

    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          type: 'SMOUHA_PICK_W2W_DETAIL',
          requestId,
          warehouseId: String(warehouseId || ''),
          taskId: String(taskId || ''),
          force: !!force,
        },
        window.location.origin
      );
    } catch (e: any) {
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      recordDiagnostic('cycleCountBridge:post', e);
      resolve({ success: false, error: { code: 'POST_FAILED', message: String((e && e.message) || e) } });
    }
  });
}

export function requestLiveProductStockForEye(sku: string, productId?: any): Promise<any> {
  const whId = (warehouse.getSelectedId && warehouse.getSelectedId()) || 'd24a9f96-f6bc-43b0-af78-b7067f0c901c';
  const skuStr = String(sku || '').trim();
  if (!whId || !skuStr) {
    return Promise.resolve({
      success: false,
      error: { code: 'INVALID_REQUEST', message: 'SKU & Warehouse required' },
    });
  }
  const requestId = nextReqId('cyceye');
  return new Promise<any>((resolve: (v?: any) => void) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      resolve({
        success: false,
        error: { code: 'TIMEOUT', message: 'DMart Live request timed out' },
      });
    }, 11000);

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const d = event.data;
      if (!d || d.source !== 'smouha-dmart-bridge') return;
      if (d.type !== 'SMOUHA_PICK_DMART_RESPONSE' || d.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve({
        success: !!d.success,
        data: d.data || null,
        error: d.error || null,
      });
    }

    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          type: 'SMOUHA_PICK_DMART_REQUEST',
          requestId,
          warehouseId: whId,
          sku: skuStr,
          productId: productId || null,
          force: true,
        },
        window.location.origin
      );
    } catch (_e) { /* ignore */ }
  });
}

function requestCycleKpiBridgeOnly(warehouseId: string, force: boolean = false, timeoutMs: number = 15000): Promise<any> {
  return new Promise<any>((resolve: (v?: any) => void) => {
    const requestId = nextReqId('cyckpi');
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      resolve({
        success: false,
        error: { code: 'TIMEOUT', message: 'KPI request timed out' },
      });
    }, timeoutMs);

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      const d = event.data;
      if (!d || d.source !== 'smouha-dmart-bridge') return;
      if (d.type !== 'SMOUHA_PICK_CYCLE_KPI_RESPONSE' || d.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(d);
    }

    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          type: 'SMOUHA_PICK_CYCLE_KPI',
          requestId,
          warehouseId: String(warehouseId || ''),
          force: !!force,
        },
        window.location.origin
      );
    } catch (e: any) {
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      recordDiagnostic('cycleCountBridge:post', e);
      resolve({ success: false, error: { code: 'POST_FAILED', message: String((e && e.message) || e) } });
    }
  });
}

export async function fetchCycleDataSmart(warehouseId: string, { page = 1, perPage = 10, force = false }: any = {}) {
  const bridgeOnline = !!(dmartLive.isBridgeOnline && dmartLive.isBridgeOnline());
  const [listRes, kpiRes, w2wRes] = await Promise.all([
    requestCycleListBridgeOnly(warehouseId, page, perPage, force, bridgeOnline ? 18000 : 5000),
    requestCycleKpiBridgeOnly(warehouseId, force, bridgeOnline ? 14000 : 4500),
    requestW2WListBridgeOnly(warehouseId, page, perPage, force, bridgeOnline ? 18000 : 5000),
  ]);
  if ((listRes && listRes.success && listRes.data) || (w2wRes && w2wRes.success && w2wRes.data)) {
    return {
      ok: true,
      via: 'bridge',
      listData: listRes && listRes.success && listRes.data ? listRes.data : null,
      kpiData: kpiRes && kpiRes.success && kpiRes.data ? kpiRes.data.kpi : null,
      w2wData: w2wRes && w2wRes.success && w2wRes.data ? w2wRes.data : null,
    };
  }
  return {
    ok: false,
    error: (listRes && listRes.error) || { code: 'BRIDGE_OFFLINE', message: 'DMart Bridge extension is offline or portal session expired.' },
  };
}

/**
 * Requests an incremental wave of W2W detail pages (`skus` or `locations`) via `SMOUHA_PICK_W2W_LOAD_MORE`.
 */
export function requestW2WMorePages({
  warehouseId,
  taskId,
  section = 'skus',
  startPage = 4,
  pageCount = 5,
  perPage = 50,
  status = null,
}: any = {}) {
  const wh = String(warehouseId || (warehouse.getSelectedId && warehouse.getSelectedId()) || '').trim();
  const tid = String(taskId || '').trim();
  if (!wh || !tid) {
    return Promise.resolve({
      ok: false,
      reason: 'no-warehouse',
      message: 'Warehouse ID and W2W Task ID are required.',
    });
  }
  const cleanStatus = status && String(status).trim().toUpperCase() !== 'ALL' ? String(status).trim().toUpperCase() : null;
  return sendBridgeRequest(
    'SMOUHA_PICK_W2W_LOAD_MORE',
    'SMOUHA_PICK_W2W_LOAD_MORE_RESPONSE',
    {
      warehouseId: wh,
      taskId: tid,
      section: section === 'locations' ? 'locations' : 'skus',
      startPage: Math.max(1, Number(startPage) || 4),
      pageCount: Math.max(1, Math.min(20, Number(pageCount) || 5)),
      perPage: Math.max(1, Math.min(50, Number(perPage) || 50)),
      status: cleanStatus,
    },
    30000
  );
}

/**
 * Controlled Parallel BFF Live Stock Batch check (`SMOUHA_PICK_DMART_BATCH_LIVE_STOCK`).
 * Executes up to `concurrency` (default 6) simultaneous BFF SKU detail lookups per wave.
 */
export function requestBatchLiveProductStockForEye(items: any[] = [], opts: any = {}) {
  const wh = String(opts.warehouseId || (warehouse.getSelectedId && warehouse.getSelectedId()) || '').trim();
  if (!wh || !Array.isArray(items) || !items.length) {
    return Promise.resolve({
      ok: false,
      reason: 'invalid-request',
      message: 'Warehouse ID and non-empty items array are required.',
      results: {},
    });
  }
  const cleanItems = items
    .map((it: any) => ({
      sku: String((it && it.sku) || it || '').trim(),
      productId: it && it.productId ? String(it.productId).trim() : null,
    }))
    .filter((it: any) => Boolean(it.sku));

  const concurrency = Math.max(1, Math.min(8, Number(opts.concurrency) || 6));
  const requestId =
    opts.requestId || 'batch_eye_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);

  return new Promise<any>((resolve: (v?: any) => void) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      resolve({
        ok: false,
        requestId,
        reason: 'timeout',
        message: 'Batch live stock check timed out.',
        results: {},
      });
    }, opts.timeoutMs || 28000);

    function onMsg(ev: MessageEvent) {
      if (ev.source !== window) return;
      const d = ev.data;
      if (!d || d.source !== 'smouha-dmart-bridge') return;
      if (d.type !== 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK_RESPONSE') return;
      if (d.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      if (d.success && d.data) {
        const resMap = d.data.results || {};
        // Populate dmartLive raw detail cache for every succeeded item
        for (const [skuKey, row] of Object.entries(resMap) as [string, any][]) {
          if (row && row.ok && row.rawDetail && dmartLive.setRawDetailForSku) {
            try { dmartLive.setRawDetailForSku(skuKey, row.rawDetail, wh); } catch (_e) {}
          }
        }
        resolve({
          ok: true,
          requestId,
          warehouseId: wh,
          cancelled: Boolean(d.data.cancelled),
          requestedCount: Number(d.data.requestedCount || cleanItems.length),
          completedCount: Number(d.data.completedCount || Object.keys(resMap).length),
          results: resMap,
        });
      } else {
        const err = d.error || {};
        resolve({
          ok: false,
          requestId,
          reason: err.code || 'API_ERROR',
          message: err.message || 'Batch live stock check failed.',
          results: {},
        });
      }
    }

    window.addEventListener('message', onMsg);
    try {
      window.postMessage(
        {
          type: 'SMOUHA_PICK_DMART_BATCH_LIVE_STOCK',
          requestId,
          warehouseId: wh,
          items: cleanItems,
          concurrency,
          force: opts.force !== false,
        },
        window.location.origin
      );
    } catch (e: any) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve({
          ok: false,
          requestId,
          reason: 'post_failed',
          message: String((e && e.message) || e),
          results: {},
        });
      }
    }
  });
}

/**
 * Cancels an in-flight `SMOUHA_PICK_DMART_BATCH_LIVE_STOCK` job in the extension background worker.
 */
export function cancelBatchLiveProductStockForEye(targetRequestId: string) {
  const tid = String(targetRequestId || '').trim();
  if (!tid) return Promise.resolve({ ok: false });
  return sendBridgeRequest(
    'SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL',
    'SMOUHA_PICK_DMART_BATCH_LIVE_CANCEL_RESPONSE',
    { targetRequestId: tid },
    3000
  );
}


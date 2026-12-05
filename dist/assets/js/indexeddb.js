/* ============================================================================
   indexeddb.ts — MODULE: db
   ------------------------------------------------------------------------
   IndexedDB 2.0. Persistent local storage for the product catalog.
   Includes poisoned-promise recovery (dbPromise reset on error/blocked/close)
   and safe try/catch connection closing inside deleteDatabase().
   ============================================================================ */

const DB_NAME = 'SmouhaPickDB';
const DB_VERSION = 2;
const STORE_PRODUCTS = 'products';
const STORE_META = 'meta';

let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      dbPromise = null;
      reject(new Error('IndexedDB not supported in this browser'));
      return;
    }
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      dbPromise = null;
      reject(err);
      return;
    }
    req.onupgradeneeded = (e) => {
      const idb = e.target.result;
      if (!idb.objectStoreNames.contains(STORE_PRODUCTS)) {
        const store = idb.createObjectStore(STORE_PRODUCTS, { keyPath: 'sku' });
        store.createIndex('barcode', 'barcodes', { multiEntry: true });
        store.createIndex('name', 'name', { unique: false });
        store.createIndex('last6', 'last6', { multiEntry: true });
      }
      if (!idb.objectStoreNames.contains(STORE_META)) {
        idb.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = (e) => {
      const idb = e.target.result;
      idb.onversionchange = () => {
        try {idb.close();} catch (_e) {}
        dbPromise = null;
      };
      idb.onclose = () => {
        dbPromise = null;
      };
      resolve(idb);
    };
    req.onerror = () => {
      const err = req.error || new Error('IndexedDB open failed');
      dbPromise = null;
      reject(err);
    };
    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB upgrade blocked by another open tab'));
    };
  });
  return dbPromise;
}

export async function countProducts() {
  const idb = await open();
  return new Promise((resolve, reject) => {
    const req = idb.transaction(STORE_PRODUCTS, 'readonly').objectStore(STORE_PRODUCTS).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllProducts() {
  const idb = await open();
  return new Promise((resolve, reject) => {
    const req = idb.transaction(STORE_PRODUCTS, 'readonly').objectStore(STORE_PRODUCTS).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Clears the store and bulk-inserts fresh records in one transaction. */
export async function replaceAllProducts(records) {
  const idb = await open();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(STORE_PRODUCTS, 'readwrite');
    const store = tx.objectStore(STORE_PRODUCTS);
    store.clear();
    for (const rec of records) store.put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function getMeta(key) {
  const idb = await open();
  return new Promise((resolve, reject) => {
    const req = idb.transaction(STORE_META, 'readonly').objectStore(STORE_META).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error);
  });
}

export async function setMeta(key, value) {
  const idb = await open();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** Deletes the entire database (Settings -> "Clear IndexedDB"). */
export async function deleteDatabase() {
  if (dbPromise) {
    try {
      const idb = await dbPromise;
      if (idb && typeof idb.close === 'function') idb.close();
    } catch (_e) {

      // Ignore rejected open promise so deleteDatabase can still proceed
    }dbPromise = null;
  }
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve();
      return;
    }
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}
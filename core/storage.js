// IndexedDB storage layer for Hoerlabor Pocket.
// Stores: kv, records, blobs (WAV 48k + 16k), ai_queue, cost_log.

const DB_NAME = 'hoerlabor-pocket-db';
const DB_VERSION = 1;

let dbPromise = null;
let persistenceState = { requested: false, persisted: null, supported: false };

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('records')) {
        const store = db.createObjectStore('records', { keyPath: 'id' });
        store.createIndex('person', 'person', { unique: false });
        store.createIndex('type', 'type', { unique: false });
        store.createIndex('person_type', ['person', 'type'], { unique: false });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
      if (!db.objectStoreNames.contains('blobs')) {
        const bStore = db.createObjectStore('blobs', { keyPath: 'id' });
        bStore.createIndex('person', 'person', { unique: false });
      }
      if (!db.objectStoreNames.contains('ai_queue')) {
        db.createObjectStore('ai_queue', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('cost_log')) {
        const cStore = db.createObjectStore('cost_log', { keyPath: 'id' });
        cStore.createIndex('date', 'date', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function reqPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function kvGet(key, fallback = null) {
  const db = await openDB();
  const tx = db.transaction('kv', 'readonly');
  const row = await reqPromise(tx.objectStore('kv').get(key));
  return row ? row.value : fallback;
}

export async function kvSet(key, value) {
  const db = await openDB();
  const tx = db.transaction('kv', 'readwrite');
  tx.objectStore('kv').put({ key, value, updatedAt: new Date().toISOString() });
  await txDone(tx);
}

export async function putRecord(record) {
  const db = await openDB();
  const item = {
    id: record.id || cryptoId(),
    timestamp: record.timestamp || new Date().toISOString(),
    files: record.files || [],
    ...record,
  };
  const tx = db.transaction('records', 'readwrite');
  tx.objectStore('records').put(item);
  await txDone(tx);
  return item;
}

export async function getRecord(id) {
  const db = await openDB();
  const tx = db.transaction('records', 'readonly');
  return reqPromise(tx.objectStore('records').get(id));
}

export async function deleteRecord(id) {
  const db = await openDB();
  const tx = db.transaction('records', 'readwrite');
  tx.objectStore('records').delete(id);
  await txDone(tx);
}

export async function listRecords({ person = null, type = null } = {}) {
  const db = await openDB();
  const tx = db.transaction('records', 'readonly');
  const store = tx.objectStore('records');
  let rows;
  if (person && type) {
    rows = await reqPromise(store.index('person_type').getAll([person, type]));
  } else if (person) {
    rows = await reqPromise(store.index('person').getAll(person));
  } else if (type) {
    rows = await reqPromise(store.index('type').getAll(type));
  } else {
    rows = await reqPromise(store.getAll());
  }
  return rows.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
}

export async function putBlob({ id, person, blob, blob16 = null, sampleRate = 48000, durationSec = 0 }) {
  const db = await openDB();
  const entry = {
    id: id || `wav_${cryptoId()}`,
    person,
    blob,
    blob16,
    sampleRate,
    durationSec,
    createdAt: new Date().toISOString(),
  };
  const tx = db.transaction('blobs', 'readwrite');
  tx.objectStore('blobs').put(entry);
  await txDone(tx);
  return entry;
}

export async function getBlob(id) {
  const db = await openDB();
  const tx = db.transaction('blobs', 'readonly');
  return reqPromise(tx.objectStore('blobs').get(id));
}

export async function deleteBlob(id) {
  const db = await openDB();
  const tx = db.transaction('blobs', 'readwrite');
  tx.objectStore('blobs').delete(id);
  await txDone(tx);
}

export async function listBlobsByPerson(person) {
  const db = await openDB();
  const tx = db.transaction('blobs', 'readonly');
  return reqPromise(tx.objectStore('blobs').index('person').getAll(person));
}

export async function enqueueAiRequest(item) {
  const db = await openDB();
  const row = {
    id: item.id || `aiq_${cryptoId()}`,
    createdAt: new Date().toISOString(),
    ...item,
  };
  const tx = db.transaction('ai_queue', 'readwrite');
  tx.objectStore('ai_queue').put(row);
  await txDone(tx);
  return row;
}

export async function listAiQueue() {
  const db = await openDB();
  const tx = db.transaction('ai_queue', 'readonly');
  return reqPromise(tx.objectStore('ai_queue').getAll());
}

export async function removeAiQueueItem(id) {
  const db = await openDB();
  const tx = db.transaction('ai_queue', 'readwrite');
  tx.objectStore('ai_queue').delete(id);
  await txDone(tx);
}

export async function addCostEntry(entry) {
  const db = await openDB();
  const today = new Date().toISOString().slice(0, 10);
  const row = {
    id: entry.id || `cost_${cryptoId()}`,
    date: entry.date || today,
    timestamp: entry.timestamp || new Date().toISOString(),
    ...entry,
  };
  const tx = db.transaction('cost_log', 'readwrite');
  tx.objectStore('cost_log').put(row);
  await txDone(tx);
  return row;
}

export async function listCostEntries(date = null) {
  const db = await openDB();
  const tx = db.transaction('cost_log', 'readonly');
  const store = tx.objectStore('cost_log');
  if (date) {
    return reqPromise(store.index('date').getAll(date));
  }
  const all = await reqPromise(store.getAll());
  return all.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
}

export async function requestPersistentStorage() {
  if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.persist) {
    persistenceState = { requested: true, persisted: false, supported: false };
    return persistenceState;
  }
  try {
    const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    const persisted = already || (await navigator.storage.persist());
    persistenceState = { requested: true, persisted: Boolean(persisted), supported: true };
  } catch {
    persistenceState = { requested: true, persisted: false, supported: true };
  }
  return persistenceState;
}

export async function getStorageInfo() {
  let usage = 0;
  let quota = 0;
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      usage = est.usage || 0;
      quota = est.quota || 0;
    } catch {}
  }
  let persisted = persistenceState.persisted;
  if (persisted === null && typeof navigator !== 'undefined' && navigator.storage?.persisted) {
    try { persisted = await navigator.storage.persisted(); } catch {}
  }
  return {
    usageBytes: usage,
    quotaBytes: quota,
    persisted: Boolean(persisted),
    supported: Boolean(typeof navigator !== 'undefined' && navigator.storage?.persist),
  };
}

export function cryptoId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID().slice(0, 12);
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

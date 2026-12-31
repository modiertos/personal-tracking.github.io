// Tiny promise wrapper around IndexedDB: the on-device copy of all data.

const DB_NAME = 'weekboard';
const DB_VERSION = 10;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of ['tasks', 'categories', 'culture', 'checks', 'checklist', 'snapshots', 'ratings', 'plants', 'workouts', 'measurements', 'nutrition', 'training']) {
          if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
        }
        if (db.objectStoreNames.contains('meals')) db.deleteObjectStore('meals');   // Cooking, removed
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(stores, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const out = fn(tx);
    tx.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const getAll = (store) => run(store, 'readonly', (tx) => tx.objectStore(store).getAll());

export const putMany = (store, items) =>
  run(store, 'readwrite', (tx) => { const s = tx.objectStore(store); items.forEach((i) => s.put(i)); });

export const deleteMany = (store, ids) =>
  run(store, 'readwrite', (tx) => { const s = tx.objectStore(store); ids.forEach((id) => s.delete(id)); });

export const getMeta = async (key) => (await run('meta', 'readonly', (tx) => tx.objectStore('meta').get(key)))?.value;

export const setMeta = (key, value) =>
  run('meta', 'readwrite', (tx) => { tx.objectStore('meta').put({ key, value }); });

const ALL = ['tasks', 'categories', 'culture', 'checks', 'checklist', 'snapshots', 'ratings', 'plants', 'workouts', 'measurements', 'nutrition', 'training', 'meta'];
export const clearAll = () =>
  run(ALL, 'readwrite', (tx) => { ALL.forEach((s) => tx.objectStore(s).clear()); });

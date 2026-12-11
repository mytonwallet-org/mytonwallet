import {
  ACTIVE_TAB_STORAGE_KEY,
  IDB_ENGINE_CHECKED_ATTRIBUTE,
  IDB_ENGINE_STORAGE_KEY,
  INDEXED_DB_NAME,
  INDEXED_DB_STORE_NAME,
} from '../config';

export type LocalStorageEntry = readonly [key: string, value: string];

// The engine mark tells which engine opened the IndexedDB of its own origin, so it means nothing in another one
const ORIGIN_BOUND_KEYS = new Set([ACTIVE_TAB_STORAGE_KEY, IDB_ENGINE_STORAGE_KEY]);

export function getRestorableLocalStorageEntries(localStorage: Record<string, any>): LocalStorageEntry[] {
  return Object.entries(localStorage)
    .filter(([key]) => !ORIGIN_BOUND_KEYS.has(key))
    .map(([key, value]) => [key, String(value)] as const);
}

// Rejects when the storage cannot be read in full: the shell then stays on the origin that still holds the wallets.
// It does not open IndexedDB itself before the page's engine check has run.
export function buildCaptureIdbScript(): string {
  return `
    new Promise((resolve, reject) => {
      if (!document.documentElement.hasAttribute('${IDB_ENGINE_CHECKED_ATTRIBUTE}')) {
        reject(new Error('The storage engine check has not run'));
        return;
      }

      const request = window.indexedDB.open('${INDEXED_DB_NAME}');

      request.onupgradeneeded = (event) => {
        event.target.transaction.abort();
        resolve();
      }

      request.onsuccess = (event) => {
        const result = [];

        const db = event.target.result;
        const transaction = db.transaction(['${INDEXED_DB_STORE_NAME}'], 'readonly');
        const store = transaction.objectStore('${INDEXED_DB_STORE_NAME}');

        store.openCursor().onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor) {
            result.push({ key: cursor.key, value: cursor.value });
            cursor.continue();
          } else {
            resolve(result);
          }
        };

        transaction.oncomplete = () => {
          db.close();
        };

        transaction.onerror = () => {
          reject(transaction.error);
        };
      }

      request.onerror = () => {
        reject(request.error);
      };
    });
  `;
}

export function buildRestoreLocalStorageScript(entries: LocalStorageEntry[]): string {
  return `
    ${JSON.stringify(entries)}.forEach(([key, value]) => {
      localStorage.setItem(key, value);
    });
  `;
}

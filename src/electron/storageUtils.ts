import type { WebContents } from 'electron';

import type { StorageKey } from '../api/storages/types';

import { INDEXED_DB_NAME, INDEXED_DB_STORE_NAME } from '../config';
import { pause } from '../util/schedulers';
import {
  buildCaptureIdbScript,
  buildRestoreLocalStorageScript,
  getRestorableLocalStorageEntries,
} from './storageScripts';
import { checkIsWebContentsUrlAllowed, mainWindow } from './utils';

// The delay is several times longer than the flushed write needed to reach the disk when the app was killed right
// after the call
const STORAGE_FLUSH_SETTLE_MS = 200;

let capturedLocalStorage: Record<string, any> | undefined;
let capturedIdb: { key: StorageKey; value: any }[] | undefined;
// The page the snapshot came from keeps its storage, so only a page on another origin may take the snapshot
let capturedOrigin: string | undefined;

// Puts the mark of the engine that is about to open IndexedDB on the disk: a crash before that write lands would
// let an older shell erase the storage. `flushStorageData()` only schedules it and tells nobody when it is done.
export async function flushStorageToDisk(contents: WebContents) {
  contents.session.flushStorageData();
  await pause(STORAGE_FLUSH_SETTLE_MS);
}

/**
 * Resolves to `false` when the page could not hand its storage over. Switching the origin then would show the
 * wallet list restored from the local storage while the keys stay behind in the IndexedDB of the old origin.
 */
export async function captureStorage(): Promise<boolean> {
  const origin = getOrigin(mainWindow.webContents.getURL());

  capturedLocalStorage = undefined;
  capturedIdb = undefined;
  capturedOrigin = undefined;

  try {
    // Both parts are saved only after both arrive, so the snapshot is either complete or missing
    const [localStorageSnapshot, idbSnapshot] = await Promise.all([captureLocalStorage(), captureIdb()]);

    capturedLocalStorage = localStorageSnapshot;
    capturedIdb = idbSnapshot;
    capturedOrigin = origin;

    return true;
  } catch {
    return false;
  }
}

// `true` once this page holds the whole snapshot: before that, only the origin it came from has the wallets
export async function restoreStorage(): Promise<boolean> {
  await Promise.all([restoreLocalStorage(), restoreIdb()]);

  const contentsUrl = mainWindow.webContents.getURL();

  return checkIsSnapshotDestination(contentsUrl) && !capturedLocalStorage && !capturedIdb;
}

async function captureLocalStorage(): Promise<Record<string, any> | undefined> {
  const contents = mainWindow.webContents;
  const contentsUrl = contents.getURL();

  if (!checkIsWebContentsUrlAllowed(contentsUrl)) {
    return undefined;
  }

  return contents.executeJavaScript('({ ...localStorage });');
}

async function captureIdb(): Promise<{ key: StorageKey; value: any }[] | undefined> {
  const contents = mainWindow.webContents;
  const contentsUrl = contents.getURL();

  if (!checkIsWebContentsUrlAllowed(contentsUrl)) {
    return undefined;
  }

  await flushStorageToDisk(contents);

  return contents.executeJavaScript(buildCaptureIdbScript());
}

async function restoreLocalStorage(): Promise<void> {
  if (!capturedLocalStorage) {
    return;
  }

  const contents = mainWindow.webContents;
  const contentsUrl = contents.getURL();

  if (!checkIsWebContentsUrlAllowed(contentsUrl) || !checkIsSnapshotDestination(contentsUrl)) {
    return;
  }

  const entries = getRestorableLocalStorageEntries(capturedLocalStorage);

  if (entries.length) {
    await contents.executeJavaScript(buildRestoreLocalStorageScript(entries));
  }

  capturedLocalStorage = undefined;
}

async function restoreIdb(): Promise<void> {
  if (!capturedIdb) {
    return;
  }

  const contents = mainWindow.webContents;
  const contentsUrl = contents.getURL();

  if (!checkIsWebContentsUrlAllowed(contentsUrl) || !checkIsSnapshotDestination(contentsUrl)) {
    return;
  }

  await contents.executeJavaScript(`
    new Promise((resolve) => {
      const request = window.indexedDB.open('${INDEXED_DB_NAME}');

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains('${INDEXED_DB_STORE_NAME}')) {
          db.createObjectStore('${INDEXED_DB_STORE_NAME}');
        }
      }

      request.onsuccess = (event) => {
        const result = {};

        const db = event.target.result;
        const transaction = db.transaction(['${INDEXED_DB_STORE_NAME}'], 'readwrite');
        const store = transaction.objectStore('${INDEXED_DB_STORE_NAME}');

        ${JSON.stringify(capturedIdb)}.forEach(item => {
          store.put(item.value, item.key);
        });

        transaction.oncomplete = () => {
          db.close();
          resolve();
        };

        transaction.onerror = () => {
          resolve();
        };
      }

      request.onerror = () => {
        resolve();
      };
    });
  `);

  capturedIdb = undefined;
}

function checkIsSnapshotDestination(contentsUrl: string) {
  return capturedOrigin !== undefined && getOrigin(contentsUrl) !== capturedOrigin;
}

function getOrigin(url: string) {
  try {
    const { protocol, origin } = new URL(url);

    // Every `file:` URL has the opaque origin `"null"`, and the packaged bundle is the only page served from one
    return protocol === 'file:' ? protocol : origin;
  } catch {
    return url;
  }
}

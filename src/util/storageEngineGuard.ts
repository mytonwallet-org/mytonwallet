import { IDB_ENGINE_BLOCKED_ATTRIBUTE, IDB_ENGINE_CHECKED_ATTRIBUTE, IDB_ENGINE_MARKED_ATTRIBUTE } from '../config';
import { requestMutation } from '../lib/fasterdom/fasterdom';
import { logDebugError } from './logs';

const GUARD_SCRIPT_URL = './storageEngineGuard.js';
const LOAD_ATTEMPTS = 2;

export type StorageEngineCheck = 'passed' | 'newerEngine' | 'notLoaded';

// `public/storageEngineGuard.js` runs from `<head>`, but its request can fail while the bundle still loads.
// Loading it again from here is early enough only while no module opens IndexedDB before the app starts.
export async function checkStorageEngine(): Promise<StorageEngineCheck> {
  const root = document.documentElement;

  for (let attempt = 0; attempt < LOAD_ATTEMPTS && !root.hasAttribute(IDB_ENGINE_CHECKED_ATTRIBUTE); attempt++) {
    await loadScript(GUARD_SCRIPT_URL);
  }

  // Without the check, an older engine would open IndexedDB and erase what a newer engine wrote there
  if (!root.hasAttribute(IDB_ENGINE_CHECKED_ATTRIBUTE)) {
    logDebugError('Storage engine guard could not be loaded, the app stays closed');
    return 'notLoaded';
  }

  return root.hasAttribute(IDB_ENGINE_BLOCKED_ATTRIBUTE) ? 'newerEngine' : 'passed';
}

// When the guard has just marked a new engine, the shell puts that write on the disk before this engine opens
// IndexedDB. Older shells have no such method, and a flush that fails leaves the mark to Chromium's delayed write.
export async function flushStorageEngineMark() {
  if (!document.documentElement.hasAttribute(IDB_ENGINE_MARKED_ATTRIBUTE)) return;
  if (!window.electron?.flushStorage) return;

  try {
    await window.electron.flushStorage();
  } catch (err) {
    logDebugError('Storage engine mark could not be flushed to the disk', err);
  }
}

function loadScript(url: string) {
  return new Promise<void>((resolve) => {
    const script = document.createElement('script');
    script.src = url;
    script.onload = () => resolve();
    script.onerror = () => resolve();

    requestMutation(() => {
      document.head.appendChild(script);
    });
  });
}

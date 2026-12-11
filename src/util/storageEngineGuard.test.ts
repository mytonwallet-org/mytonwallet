import fs from 'fs';
import path from 'path';

import {
  IDB_ENGINE_BLOCKED_ATTRIBUTE as BLOCKED_ATTRIBUTE,
  IDB_ENGINE_CHECKED_ATTRIBUTE as CHECKED_ATTRIBUTE,
  IDB_ENGINE_MARKED_ATTRIBUTE as MARKED_ATTRIBUTE,
  IDB_ENGINE_STORAGE_KEY as ENGINE_STORAGE_KEY,
} from '../config';
import { checkStorageEngine, flushStorageEngineMark } from './storageEngineGuard';

const GUARD_SCRIPT = fs.readFileSync(path.resolve(__dirname, '../../public/storageEngineGuard.js'), 'utf8');

const INDEX_HTML = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');

const mockOpen = jest.fn();

// `noBridge` is a shell whose preload failed: its engine is Electron's, but `window.electron` is missing
type Host = 'shell' | 'noBridge' | 'browser';

function mockEngine(chromeVersion?: string, host: Host = 'shell') {
  const shellProduct = host === 'browser' ? '' : ' Electron/39.2.7';
  const product = chromeVersion ? ` Chrome/${chromeVersion}${shellProduct}` : '';
  Object.defineProperty(navigator, 'userAgent', {
    value: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36${product} Safari/537.36`,
    configurable: true,
  });
  Object.defineProperty(window, 'electron', { value: host === 'shell' ? {} : undefined, configurable: true });
  Object.defineProperty(window, 'indexedDB', { value: { open: mockOpen }, configurable: true });
}

// The page loads the guard as a classic script, once per boot, so every boot here runs the file again
function boot(chromeVersion?: number | string, host: Host = 'shell') {
  mockEngine(typeof chromeVersion === 'number' ? `${chromeVersion}.0.7444.235` : chromeVersion, host);
  document.documentElement.removeAttribute(BLOCKED_ATTRIBUTE);
  document.documentElement.removeAttribute(MARKED_ATTRIBUTE);
  (0, eval)(GUARD_SCRIPT);

  return document.documentElement.hasAttribute(BLOCKED_ATTRIBUTE);
}

const INDEXED_DB_READS = [
  () => window.indexedDB.open('db'),
  () => indexedDB.open('db'),
  () => globalThis.indexedDB.open('db'),
  () => self.indexedDB.open('db'),
];

function expectIndexedDbReachable() {
  for (const read of INDEXED_DB_READS) {
    expect(read).not.toThrow();
  }
}

function mockScriptLoading(outcomes: ('load' | 'error')[]) {
  const appended: string[] = [];

  jest.spyOn(document.head, 'appendChild').mockImplementation((node) => {
    const script = node as HTMLScriptElement;
    const outcome = outcomes[appended.length];
    appended.push(script.getAttribute('src')!);

    if (outcome === 'load') (0, eval)(GUARD_SCRIPT);
    script.dispatchEvent(new Event(outcome));

    return node;
  });

  return appended;
}

describe('checkStorageEngine', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute(CHECKED_ATTRIBUTE);
    document.documentElement.removeAttribute(BLOCKED_ATTRIBUTE);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('asks for nothing when the script has run from the page head', async () => {
    boot(156);
    const appended = mockScriptLoading([]);

    expect(document.documentElement.hasAttribute(CHECKED_ATTRIBUTE)).toBe(true);
    expect(await checkStorageEngine()).toBe('passed');
    expect(appended).toEqual([]);
  });

  it('loads the script again when its request failed, and the page is closed as it would have been', async () => {
    localStorage.setItem(ENGINE_STORAGE_KEY, '156');
    mockEngine('142.0.7444.235');
    const appended = mockScriptLoading(['error', 'load']);

    expect(await checkStorageEngine()).toBe('newerEngine');
    expect(appended).toEqual(['./storageEngineGuard.js', './storageEngineGuard.js']);
    expect(() => window.indexedDB.open('db')).toThrow();
  });

  it('keeps the app closed when the script cannot be loaded at all', async () => {
    mockEngine('142.0.7444.235');
    const appended = mockScriptLoading(['error', 'error']);

    expect(await checkStorageEngine()).toBe('notLoaded');
    expect(appended).toHaveLength(2);
  });
});

describe('flushStorageEngineMark', () => {
  function mockShell(electron?: Partial<Window['electron']>) {
    Object.defineProperty(window, 'electron', { value: electron, configurable: true });
  }

  beforeEach(() => {
    document.documentElement.setAttribute(MARKED_ATTRIBUTE, '');
  });

  it('asks the shell for nothing on a boot that left the mark as it was', async () => {
    const flushStorage = jest.fn(() => Promise.resolve());
    mockShell({ flushStorage });
    document.documentElement.removeAttribute(MARKED_ATTRIBUTE);

    await flushStorageEngineMark();

    expect(flushStorage).not.toHaveBeenCalled();
  });

  it('waits for the shell to put a new mark on the disk', async () => {
    let isFlushed = false;
    mockShell({
      flushStorage: () => new Promise<void>((resolve) => {
        setTimeout(() => {
          isFlushed = true;
          resolve();
        });
      }),
    });

    await flushStorageEngineMark();

    expect(isFlushed).toBe(true);
  });

  it('lets the app start in a shell that has no such method', async () => {
    mockShell({});
    await expect(flushStorageEngineMark()).resolves.toBeUndefined();

    mockShell();
    await expect(flushStorageEngineMark()).resolves.toBeUndefined();
  });

  it('lets the app start when the shell could not flush', async () => {
    mockShell({ flushStorage: () => Promise.reject(new Error('No handler registered')) });

    await expect(flushStorageEngineMark()).resolves.toBeUndefined();
  });
});

describe('storageEngineGuard', () => {
  it('is loaded by the page as a classic script ahead of the bundle', () => {
    const guardTag = INDEX_HTML.indexOf('<script src="./storageEngineGuard.js"></script>');
    const firstModuleTag = INDEX_HTML.indexOf('<script type="module"');

    expect(guardTag).toBeGreaterThan(-1);
    expect(guardTag).toBeLessThan(firstModuleTag);
  });

  beforeEach(() => {
    localStorage.clear();
    mockOpen.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('remembers the engine of the first boot and lets it in', () => {
    expect(boot(142)).toBe(false);
    expect(localStorage.getItem(ENGINE_STORAGE_KEY)).toBe('142');
    expectIndexedDbReachable();
  });

  it('tells the bundle when it wrote a new mark, and only then', () => {
    boot(142);
    expect(document.documentElement.hasAttribute(MARKED_ATTRIBUTE)).toBe(true);

    boot(142);
    expect(document.documentElement.hasAttribute(MARKED_ATTRIBUTE)).toBe(false);

    boot(156);
    expect(document.documentElement.hasAttribute(MARKED_ATTRIBUTE)).toBe(true);

    boot(142);
    expect(document.documentElement.hasAttribute(MARKED_ATTRIBUTE)).toBe(false);
  });

  it('lets a newer engine in and remembers it', () => {
    boot(142);

    expect(boot(156)).toBe(false);
    expect(localStorage.getItem(ENGINE_STORAGE_KEY)).toBe('156');
  });

  it('keeps an engine that would delete the storage away from IndexedDB, whichever way it is reached', () => {
    boot(156);

    expect(boot(142)).toBe(true);
    for (const read of INDEXED_DB_READS) {
      expect(read).toThrow();
    }
    expect(mockOpen).not.toHaveBeenCalled();
    expect(localStorage.getItem(ENGINE_STORAGE_KEY)).toBe('156');
  });

  it('lets an older engine of the same storage format in, and still remembers the newest one', () => {
    boot(156);

    expect(boot(150)).toBe(false);
    expectIndexedDbReachable();
    expect(localStorage.getItem(ENGINE_STORAGE_KEY)).toBe('156');
    expect(boot(149)).toBe(true);
  });

  it('takes an engine it was never compared with for a format of its own', () => {
    boot(158);

    expect(boot(157)).toBe(true);
    expect(boot(156)).toBe(true);
  });

  it('reads the engine from a user agent that hides the minor versions', () => {
    boot('156.0.0.0');

    expect(localStorage.getItem(ENGINE_STORAGE_KEY)).toBe('156');
    expect(boot('142.0.0.0')).toBe(true);
  });

  it('stays out of the way outside the Electron shell', () => {
    boot(156, 'browser');

    expect(localStorage.getItem(ENGINE_STORAGE_KEY)).toBeNull();
    expect(boot(142, 'browser')).toBe(false);
    expectIndexedDbReachable();
  });

  it('keeps an older engine away from IndexedDB in a shell whose preload failed', () => {
    boot(156, 'noBridge');

    expect(localStorage.getItem(ENGINE_STORAGE_KEY)).toBe('156');
    expect(boot(142, 'noBridge')).toBe(true);
    expect(() => window.indexedDB.open('db')).toThrow();
  });

  it('lets the app in when the engine cannot be read', () => {
    boot(156);

    expect(boot(undefined)).toBe(false);
    expect(localStorage.getItem(ENGINE_STORAGE_KEY)).toBe('156');
  });

  it('lets the app in when the local storage cannot be read', () => {
    boot(156);
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });

    expect(boot(142)).toBe(false);
  });

  it('lets the app in when the local storage cannot be written', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });

    expect(boot(156)).toBe(false);
    expectIndexedDbReachable();
  });

  it.each(['garbage', 'Infinity', '1e9', '-5', '156.5', '99999', ''])(
    'replaces the mark %p, which is not a version number, so the guard keeps working',
    (mark) => {
      localStorage.setItem(ENGINE_STORAGE_KEY, mark);

      expect(boot(156)).toBe(false);
      expect(localStorage.getItem(ENGINE_STORAGE_KEY)).toBe('156');
      expect(boot(142)).toBe(true);
    },
  );
});

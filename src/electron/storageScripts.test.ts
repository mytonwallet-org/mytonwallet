import { Script } from 'vm';

import { ACTIVE_TAB_STORAGE_KEY, IDB_ENGINE_CHECKED_ATTRIBUTE, IDB_ENGINE_STORAGE_KEY } from '../config';
import {
  buildCaptureIdbScript,
  buildRestoreLocalStorageScript,
  getRestorableLocalStorageEntries,
} from './storageScripts';

function runRestoreLocalStorageScript(script: string) {
  const values = new Map<string, string>();
  const localStorage = {
    setItem: jest.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  };
  const sandbox = { localStorage } as { localStorage: typeof localStorage; __pwned?: boolean };

  new Script(script).runInNewContext(sandbox);

  return { localStorage, sandbox, values };
}

function runCaptureIdbScript(window: object, isEngineUnchecked = false): Promise<unknown> {
  const document = {
    documentElement: { hasAttribute: (name: string) => !isEngineUnchecked && name === IDB_ENGINE_CHECKED_ATTRIBUTE },
  };

  return new Script(buildCaptureIdbScript()).runInNewContext({ window, document });
}

describe('storageScripts', () => {
  it('restores poisoned keys as data', () => {
    const key = 'poc\'); globalThis.__pwned = true; (\'';
    const script = buildRestoreLocalStorageScript([[key, '1']]);
    const { sandbox, values } = runRestoreLocalStorageScript(script);

    expect(sandbox.__pwned).toBeUndefined();
    expect(values.get(key)).toBe('1');
  });

  it('restores poisoned values as data', () => {
    const value = '1)); globalThis.__pwned = true; JSON.stringify((2';
    const script = buildRestoreLocalStorageScript([['key', value]]);
    const { sandbox, values } = runRestoreLocalStorageScript(script);

    expect(sandbox.__pwned).toBeUndefined();
    expect(values.get('key')).toBe(value);
  });

  it('round-trips localStorage strings exactly', () => {
    const entries = [
      ['plain', 'value'],
      ['json', '{"theme":"dark","count":1}'],
      ['quoted', '"value"'],
      ['slashes', String.raw`C:\Wallet\profile`],
      ['unicode', 'Привет'],
    ] as const;

    const { values } = runRestoreLocalStorageScript(buildRestoreLocalStorageScript([...entries]));

    entries.forEach(([key, value]) => {
      expect(values.get(key)).toBe(value);
    });
  });

  it('excludes the active tab marker from restorable entries', () => {
    const entries = getRestorableLocalStorageEntries({
      [ACTIVE_TAB_STORAGE_KEY]: 'active-tab',
      settings: '{"theme":"dark"}',
    });

    expect(entries).toEqual([['settings', '{"theme":"dark"}']]);
  });

  it('fails on a page that keeps IndexedDB closed instead of capturing nothing', async () => {
    const window = Object.defineProperty({}, 'indexedDB', {
      get() {
        throw new Error('IndexedDB was written by a newer app version');
      },
    });

    await expect(runCaptureIdbScript(window)).rejects.toThrow('newer app version');
  });

  it('does not open IndexedDB on a page whose engine check has not run', async () => {
    const open = jest.fn();

    await expect(runCaptureIdbScript({ indexedDB: { open } }, true)).rejects.toThrow('has not run');
    expect(open).not.toHaveBeenCalled();
  });

  it('fails when the database cannot be opened instead of capturing nothing', async () => {
    const request: AnyLiteral = { error: new Error('The database is broken') };
    const captured = runCaptureIdbScript({ indexedDB: { open: () => request } });
    request.onerror();

    await expect(captured).rejects.toThrow('The database is broken');
  });

  it('captures nothing from an origin that has no database yet', async () => {
    const request: AnyLiteral = {};
    const captured = runCaptureIdbScript({ indexedDB: { open: () => request } });
    // Like the browser, the mock fails the request after an aborted upgrade, once the handler has returned
    const abort = () => void Promise.resolve().then(() => request.onerror());
    request.onupgradeneeded({ target: { transaction: { abort } } });

    await expect(captured).resolves.toBeUndefined();
  });

  it('leaves the storage engine mark in the origin it was written in', () => {
    const entries = getRestorableLocalStorageEntries({
      [IDB_ENGINE_STORAGE_KEY]: '142',
      settings: '{"theme":"dark"}',
    });

    expect(entries).toEqual([['settings', '{"theme":"dark"}']]);
  });
});

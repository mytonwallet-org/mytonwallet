import { captureStorage, restoreStorage } from './storageUtils';

const LOCAL_STORAGE = { settings: '{"theme":"dark"}' };
const IDB_ENTRIES = [{ key: 'accounts', value: { '0-ton-mainnet': {} } }];
const PACKAGED_URL = 'file:///index.html';
const REMOTE_URL = 'https://app.example/';
const PENDING_CAPTURE_MS = 20;
const mockExecuteJavaScript = jest.fn();
const mockFlushStorageData = jest.fn();
let mockPageUrl = PACKAGED_URL;

jest.mock('./utils', () => ({
  checkIsWebContentsUrlAllowed: () => true,
  mainWindow: {
    webContents: {
      getURL: () => mockPageUrl,
      executeJavaScript: (code: string) => mockExecuteJavaScript(code),
      session: { flushStorageData: () => mockFlushStorageData() },
    },
  },
}));
jest.mock('../util/schedulers', () => ({
  ...jest.requireActual('../util/schedulers'),
  pause: () => Promise.resolve(),
}));

function mockPage(captureIdb: () => Promise<unknown>) {
  mockExecuteJavaScript.mockImplementation((code: string) => {
    if (code.includes('...localStorage')) return Promise.resolve(LOCAL_STORAGE);
    if (code.includes('\'readonly\'')) return captureIdb();

    return Promise.resolve();
  });
}

function waitForPendingCapture() {
  return new Promise((resolve) => {
    setTimeout(resolve, PENDING_CAPTURE_MS);
  });
}

describe('storageUtils', () => {
  beforeEach(() => {
    mockExecuteJavaScript.mockReset();
    mockFlushStorageData.mockReset();
    mockPageUrl = PACKAGED_URL;
  });

  it('has the engine mark put on the disk before it opens IndexedDB', async () => {
    const isFlushedAtOpen: boolean[] = [];
    mockPage(() => {
      isFlushedAtOpen.push(mockFlushStorageData.mock.calls.length > 0);

      return Promise.resolve(IDB_ENTRIES);
    });

    await captureStorage();

    expect(isFlushedAtOpen).toEqual([true]);
  });

  it('carries both storages over when the page hands them over', async () => {
    mockPage(() => Promise.resolve(IDB_ENTRIES));

    expect(await captureStorage()).toBe(true);

    mockExecuteJavaScript.mockClear();
    mockPageUrl = REMOTE_URL;
    expect(await restoreStorage()).toBe(true);

    const restored = mockExecuteJavaScript.mock.calls.map(([code]) => code as string);
    expect(restored).toHaveLength(2);
    expect(restored.some((code) => code.includes('localStorage.setItem'))).toBe(true);
    expect(restored.some((code) => code.includes('"accounts"'))).toBe(true);
  });

  it('gives the page the storage came from nothing back, and keeps the whole of it for the next page', async () => {
    let handIdbOver!: (value: typeof IDB_ENTRIES) => void;
    mockPage(() => new Promise((resolve) => {
      handIdbOver = resolve;
    }));

    const captured = captureStorage();
    await waitForPendingCapture();

    mockExecuteJavaScript.mockClear();
    expect(await restoreStorage()).toBe(false);
    expect(mockExecuteJavaScript).not.toHaveBeenCalled();

    handIdbOver(IDB_ENTRIES);
    expect(await captured).toBe(true);

    expect(await restoreStorage()).toBe(false);
    expect(mockExecuteJavaScript).not.toHaveBeenCalled();

    mockPageUrl = REMOTE_URL;
    expect(await restoreStorage()).toBe(true);

    const restored = mockExecuteJavaScript.mock.calls.map(([code]) => code as string);
    expect(restored.some((code) => code.includes('localStorage.setItem'))).toBe(true);
    expect(restored.some((code) => code.includes('"accounts"'))).toBe(true);
  });

  it('carries nothing over when the local storage arrives after IndexedDB has failed', async () => {
    let handLocalStorageOver!: (value: typeof LOCAL_STORAGE) => void;
    mockExecuteJavaScript.mockImplementation((code: string) => {
      if (code.includes('...localStorage')) {
        return new Promise((resolve) => {
          handLocalStorageOver = resolve;
        });
      }

      return code.includes('\'readonly\'') ? Promise.reject(new Error('The database is broken')) : Promise.resolve();
    });

    const captured = captureStorage();
    await waitForPendingCapture();
    handLocalStorageOver(LOCAL_STORAGE);

    expect(await captured).toBe(false);

    mockExecuteJavaScript.mockClear();
    mockPageUrl = REMOTE_URL;
    await restoreStorage();

    expect(mockExecuteJavaScript).not.toHaveBeenCalled();
  });

  it('carries nothing over when the page keeps IndexedDB closed', async () => {
    mockPage(() => Promise.reject(new Error('IndexedDB was written by a newer app version')));

    expect(await captureStorage()).toBe(false);

    mockExecuteJavaScript.mockClear();
    mockPageUrl = REMOTE_URL;

    expect(await restoreStorage()).toBe(false);
    expect(mockExecuteJavaScript).not.toHaveBeenCalled();
  });
});

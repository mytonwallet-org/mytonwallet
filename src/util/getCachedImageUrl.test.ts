import { getCachedImageUrl } from './getCachedImageUrl';

const IMAGE_URL = 'https://static.mywallet.io/cards/v2/cards/178.svg';
const HTTP_CACHE_BYPASS_MODES: (RequestCache | undefined)[] = ['reload', 'no-store'];

describe('getCachedImageUrl', () => {
  const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  const originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const networkRequests: string[] = [];

  beforeEach(() => {
    const image = new Blob(['<svg/>'], { type: 'image/svg+xml' });
    const imageResponse = { ok: true, clone: () => imageResponse, blob: () => Promise.resolve(image) };
    const storedResponses = new Map<string, unknown>();
    networkRequests.length = 0;

    define(globalThis, 'caches', {
      open: () => Promise.resolve({
        match: (url: string) => Promise.resolve(storedResponses.get(url)),
        put: (url: string, response: unknown) => Promise.resolve(storedResponses.set(url, response)),
      }),
    });
    // The HTTP cache holds a response whose CORS header names another origin
    define(globalThis, 'fetch', (url: string, init?: RequestInit) => {
      if (!HTTP_CACHE_BYPASS_MODES.includes(init?.cache)) return Promise.reject(new TypeError('Failed to fetch'));

      networkRequests.push(url);
      return Promise.resolve(imageResponse);
    });
    define(URL, 'createObjectURL', (blob: Blob) => (blob === image ? 'blob:card' : 'blob:unknown'));
  });

  afterEach(() => {
    restore(globalThis, 'caches', originalCaches);
    restore(globalThis, 'fetch', originalFetch);
    restore(URL, 'createObjectURL', originalCreateObjectURL);
  });

  it('loads an image whose HTTP cache entry allows another origin', async () => {
    await expect(getCachedImageUrl(IMAGE_URL)).resolves.toBe('blob:card');
  });

  it('downloads an image once', async () => {
    await getCachedImageUrl(IMAGE_URL);

    await expect(getCachedImageUrl(IMAGE_URL)).resolves.toBe('blob:card');
    expect(networkRequests).toEqual([IMAGE_URL]);
  });
});

function define(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
}

function restore(target: object, key: string, descriptor?: PropertyDescriptor) {
  if (descriptor) Object.defineProperty(target, key, descriptor);
  else Reflect.deleteProperty(target, key);
}

import { webcrypto } from 'node:crypto';

describe('the crypto of a test file', () => {
  it('works as the Web Crypto of the page', async () => {
    expect(crypto.randomUUID()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(crypto.getRandomValues(new Uint8Array(8))).toHaveLength(8);
    expect((await crypto.subtle.digest('SHA-256', new Uint8Array(1))).byteLength).toBe(32);
  });

  it('keeps a stub away from the test files that run later in the same worker', () => {
    const original = Object.getOwnPropertyDescriptor(crypto, 'randomUUID')!;
    Object.defineProperty(crypto, 'randomUUID', { value: () => 'stub', configurable: true });
    try {
      expect(crypto.randomUUID()).toBe('stub');
      expect(webcrypto.randomUUID()).not.toBe('stub');
    } finally {
      Object.defineProperty(crypto, 'randomUUID', original);
    }
  });
});

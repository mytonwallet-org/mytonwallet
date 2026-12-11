import { HYPERLIQUID_INFO_URL } from '../../config';
import { postHyperliquidInfo } from './hyperliquidInfo';

jest.mock('../../config', () => ({
  ...jest.requireActual('../../config'), APP_ENV: 'production', IS_STAGING: false,
}));
jest.mock('../environment', () => ({ getEnvironment: jest.fn(() => ({ apiHeaders: {} })) }));

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

test('a production build reads the newest fills from the public API directly', async () => {
  const fills = [{ coin: 'BTC', px: '97000.5', time: 1765000000000, tid: 2, oid: 1 }];
  const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve(fills) } as Response);
  global.fetch = fetchMock;

  await expect(postHyperliquidInfo({ type: 'userFills', user: '0xabc' })).resolves.toEqual(fills);
  const urls = fetchMock.mock.calls.map(([url]) => (url instanceof URL ? url.href : url));
  expect(urls).toEqual([HYPERLIQUID_INFO_URL]);
});

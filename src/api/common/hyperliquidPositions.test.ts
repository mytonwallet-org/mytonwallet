import type { ApiPerpsGetAssetsResult } from '../types';

import { BRILLIANT_API_BASE_URL, HYPERLIQUID_INFO_URL } from '../../config';
import * as environment from '../environment';
import { postHyperliquidInfo } from './hyperliquidInfo';
import {
  buildHyperliquidPositions,
  fetchHyperliquidPositions,
  loadHyperliquidDexBooks,
  resetHyperliquidPositionsCacheForTests,
} from './hyperliquidPositions';
import { getPerpsAssets } from './perpsAssets';

jest.mock('../environment', () => ({ getEnvironment: jest.fn(() => ({ apiHeaders: {} })) }));
jest.mock('./perpsAssets', () => ({ getPerpsAssets: jest.fn() }));

const originalFetch = global.fetch;
const fetchMock = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
const backendInfoUrl = `${BRILLIANT_API_BASE_URL}/hyperliquid/info`;

function requestUrl(input: RequestInfo | URL) {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status === 200, status, json: () => Promise.resolve(body) } as Response;
}

function answerInfo(read: (body: Record<string, unknown>) => unknown) {
  fetchMock.mockImplementation(async (_url, init) => {
    const body = JSON.parse(init!.body as string) as Record<string, unknown>;
    return jsonResponse(await read(body));
  });
}

const ADDRESS = '0xabc';
const CATALOGUE = {
  assetsByChain: {
    hyperliquid: [
      { id: 'hyperliquid:hl:BTC', dex: '' },
      { id: 'hyperliquid:xyz:TSLA', dex: 'xyz' },
      { id: 'hyperliquid:flx:AAPL', dex: 'flx' },
    ],
  },
  sections: [],
  limitsByChain: { hyperliquid: {} },
} as unknown as ApiPerpsGetAssetsResult;

const BTC_POSITION = {
  type: 'oneWay',
  position: {
    coin: 'BTC',
    szi: '0.01',
    entryPx: '100',
    liquidationPx: null, // eslint-disable-line no-null/no-null
    leverage: { type: 'isolated', value: 5 },
    marginUsed: '10',
    positionValue: '50',
    returnOnEquity: '0.1',
    unrealizedPnl: '1',
    cumFunding: { allTime: '0.2', sinceChange: '0.1', sinceOpen: '0.2' },
  },
};

function clearinghouse(withdrawable: string, positions: unknown[] = []) {
  const summary = { accountValue: withdrawable, totalNtlPos: '0', totalRawUsd: withdrawable, totalMarginUsed: '0' };
  return {
    marginSummary: summary,
    crossMarginSummary: summary,
    crossMaintenanceMarginUsed: '0',
    withdrawable,
    assetPositions: positions,
    time: 10,
  };
}

function mockInfo(params: {
  mode: string;
  spot?: string;
  withdrawable: Record<string, string>;
  fee?: string;
  positions?: unknown[];
}) {
  const calls: Array<Record<string, unknown>> = [];
  answerInfo(async (body) => {
    calls.push(body);
    if (body.type === 'spotClearinghouseState') {
      return await Promise.resolve({ balances: [{ coin: 'USDC', total: params.spot ?? '0', hold: '0' }] });
    }
    if (body.type === 'userAbstraction') return await Promise.resolve({ abstraction: params.mode });
    if (body.type === 'meta') return await Promise.resolve({ collateralToken: body.dex === 'flx' ? 360 : 0 });
    if (body.type === 'clearinghouseState') {
      const dex = typeof body.dex === 'string' ? body.dex : '';
      return await Promise.resolve(
        clearinghouse(params.withdrawable[dex] ?? '0', dex === '' ? params.positions ?? [] : []),
      );
    }
    if (body.type === 'preTransferCheck') return await Promise.resolve({ fee: params.fee ?? '0' });
    throw new Error(String(body.type));
  });
  return calls;
}

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock;
  resetHyperliquidPositionsCacheForTests();
  jest.mocked(getPerpsAssets).mockResolvedValue(CATALOGUE);
});

afterEach(() => {
  global.fetch = originalFetch;
});

async function readPositions(address: string) {
  return fetchHyperliquidPositions(address, await loadHyperliquidDexBooks(address));
}

test.each([
  ['unifiedAccount', { '': '80', xyz: '80', flx: '0' }],
  ['portfolioMargin', { '': '80', xyz: '80', flx: '0' }],
  ['disabled', { '': '12.5', xyz: '7', flx: '0' }],
  ['default', { '': '12.5', xyz: '7', flx: '0' }],
  ['dexAbstraction', { '': '0', xyz: '0', flx: '0' }],
] as const)('%s accounts spend only USDC an order in that book can post', async (mode, expected) => {
  mockInfo({ mode, spot: '80', withdrawable: { '': '12.5', xyz: '7', flx: '9' } });

  const state = await readPositions(ADDRESS);

  expect(state.spendableUsdcByDex).toEqual(expected);
  expect(state.abstractionMode).toBe(mode);
  expect(state.spotUsdcTotal).toBe('80');
  expect(state.spotUsdcAvailable).toBe('80');
});

test('positions from every book are kept and a missing max trade size is filled in', async () => {
  mockInfo({
    mode: 'default', spot: '0', withdrawable: { '': '1', xyz: '0', flx: '0' },
    positions: [BTC_POSITION], fee: '1',
  });

  const state = await readPositions(ADDRESS);

  expect(state.assetPositions).toEqual([{
    type: 'oneWay',
    position: {
      coin: 'BTC', szi: '0.01', entryPx: '100', liquidationPx: null, // eslint-disable-line no-null/no-null
      leverage: { type: 'isolated', value: 5 }, marginUsed: '10', maxTradeSzs: ['0', '0'],
      positionValue: '50', returnOnEquity: '0.1', unrealizedPnl: '1',
      cumFunding: { allTime: '0.2', sinceChange: '0.1', sinceOpen: '0.2' },
    },
  }]);
  expect(state.firstTransferFeeUsdc).toBe('1');
  expect(state.marginSummary.accountValue).toBe('1');
});

test('an empty account skips the first-transfer check, and a paid fee is remembered', async () => {
  let calls = mockInfo({ mode: 'default', withdrawable: { '': '0', xyz: '0', flx: '0' } });
  expect((await readPositions(ADDRESS)).firstTransferFeeUsdc).toBe('0');
  expect(calls.some((call) => call.type === 'preTransferCheck')).toBe(false);

  calls = mockInfo({ mode: 'default', withdrawable: { '': '3', xyz: '0', flx: '0' }, fee: '0.0' });
  expect((await readPositions(ADDRESS)).firstTransferFeeUsdc).toBe('0');
  expect(calls.filter((call) => call.type === 'preTransferCheck')).toEqual([{
    type: 'preTransferCheck',
    user: '0x2000000000000000000000000000000000000000',
    source: ADDRESS,
  }]);

  expect(fetchMock.mock.calls.filter(([url]) => requestUrl(url) === HYPERLIQUID_INFO_URL)).toHaveLength(1);

  calls = mockInfo({ mode: 'default', withdrawable: { '': '3', xyz: '0', flx: '0' }, fee: '1' });
  expect((await readPositions(ADDRESS)).firstTransferFeeUsdc).toBe('0');
  expect(calls.some((call) => call.type === 'preTransferCheck')).toBe(false);
});

test('an unpaid first-transfer fee is read once and reused', async () => {
  const calls = mockInfo({ mode: 'default', withdrawable: { '': '3', xyz: '0', flx: '0' }, fee: '1' });

  expect((await readPositions(ADDRESS)).firstTransferFeeUsdc).toBe('1');
  expect((await readPositions(ADDRESS)).firstTransferFeeUsdc).toBe('1');
  expect(calls.filter((call) => call.type === 'preTransferCheck')).toHaveLength(1);
});

test('the native book is requested without a dex, and HIP-3 books name theirs', async () => {
  const calls = mockInfo({ mode: 'default', withdrawable: { '': '0', xyz: '0', flx: '0' } });
  const books = await loadHyperliquidDexBooks(ADDRESS);
  await fetchHyperliquidPositions(ADDRESS, books);

  const clearinghouse = calls.filter((call) => call.type === 'clearinghouseState');
  expect(clearinghouse).toEqual([
    { type: 'clearinghouseState', user: ADDRESS },
    { type: 'clearinghouseState', user: ADDRESS, dex: 'flx' },
    { type: 'clearinghouseState', user: ADDRESS, dex: 'xyz' },
  ]);
  expect(fetchMock.mock.calls.map(([url]) => requestUrl(url))).toEqual(calls.map(() => backendInfoUrl));
});

test('signing reads all public books even when the wallet catalogue omits one', async () => {
  mockInfo({ mode: 'default', withdrawable: {} });
  await loadHyperliquidDexBooks(ADDRESS);
  fetchMock.mockClear();
  jest.mocked(getPerpsAssets).mockClear();

  answerInfo((body) => {
    if (body.type === 'perpDexs') return [null, { name: 'flx' }, { name: 'new' }]; // eslint-disable-line no-null/no-null
    if (body.type === 'clearinghouseState') return clearinghouse('0', body.dex === 'new' ? [BTC_POSITION] : []);
    if (body.type === 'meta') return { collateralToken: 0 };
    if (body.type === 'spotClearinghouseState') return { balances: [] };
    if (body.type === 'userAbstraction') return 'default';
    if (body.type === 'preTransferCheck') return { fee: '0' };
    throw new Error(String(body.type));
  });
  const books = await loadHyperliquidDexBooks(ADDRESS, 'public');
  expect(books.usdcBooks.has('flx')).toBe(true);
  const state = await fetchHyperliquidPositions(ADDRESS, books, 'public');
  expect(state.assetPositions).toMatchObject([BTC_POSITION]);
  expect(getPerpsAssets).not.toHaveBeenCalled();
  expect(new Set(fetchMock.mock.calls.map(([url]) => requestUrl(url)))).toEqual(new Set([HYPERLIQUID_INFO_URL]));
});

test.each([
  '503', new TypeError('Failed to fetch'), new DOMException('Offline', 'NetworkError'),
  new DOMException('Request timed out', 'TimeoutError'),
])('repeats the same account read directly after %s', async (failure) => {
  const request = { type: 'clearinghouseState', user: ADDRESS, dex: 'xyz' };
  const state = clearinghouse('7', [BTC_POSITION]);
  const cancel = jest.fn();
  if (failure === '503') {
    fetchMock.mockResolvedValueOnce({
      ...jsonResponse({ error: 'Node unavailable' }, 503), body: new ReadableStream({ cancel }),
    } as Response);
  } else {
    fetchMock.mockRejectedValueOnce(failure);
  }
  fetchMock.mockResolvedValueOnce(jsonResponse(state));

  await expect(postHyperliquidInfo(request)).resolves.toEqual(state);
  expect(fetchMock.mock.calls.map(([url, init]) => [requestUrl(url), init?.method, init?.body])).toEqual([
    [backendInfoUrl, 'POST', JSON.stringify(request)],
    [HYPERLIQUID_INFO_URL, 'POST', JSON.stringify(request)],
  ]);
  expect(fetchMock.mock.calls[1][1]?.headers).toEqual({ 'Content-Type': 'application/json' });
  if (failure === '503') expect(cancel).toHaveBeenCalledTimes(1);
});

test('falls back when the backend sends headers but stalls reading the positions', async () => {
  jest.useFakeTimers();
  try {
    fetchMock.mockImplementationOnce((_url, init) => Promise.resolve({
      ...jsonResponse({}),
      json: () => new Promise((_resolve, reject) => {
        const signal = init!.signal!;
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
    } as Response));
    const state = clearinghouse('7', [BTC_POSITION]);
    fetchMock.mockResolvedValueOnce(jsonResponse(state));

    const result = postHyperliquidInfo({ type: 'clearinghouseState', user: ADDRESS });
    await jest.advanceTimersByTimeAsync(10_000);
    expect(fetchMock.mock.calls.map(([url]) => requestUrl(url))).toEqual([backendInfoUrl, HYPERLIQUID_INFO_URL]);
    await expect(result).resolves.toEqual(state);
  } finally {
    jest.useRealTimers();
  }
});

test.each([true, false])('reads ordinary and trigger orders with exact IDs (fallback: %s)', async (fallback) => {
  const request = { type: 'frontendOpenOrders', user: ADDRESS, dex: 'xyz' };
  const raw = '[{"oid":42,"coin":"xyz:GRAM","isTrigger":false},{"oid":9007199254740993,"isTrigger":true}]';
  if (fallback) fetchMock.mockResolvedValueOnce(jsonResponse({}, 503));
  fetchMock.mockResolvedValueOnce({ ...jsonResponse(JSON.parse(raw)), text: () => Promise.resolve(raw) } as Response);

  await expect(postHyperliquidInfo(request)).resolves.toEqual([
    { oid: 42n, coin: 'xyz:GRAM', isTrigger: false }, { oid: 9007199254740993n, isTrigger: true },
  ]);
  expect(fetchMock.mock.calls.map(([url, init]) => [requestUrl(url), init?.body])).toEqual(
    (fallback ? [backendInfoUrl, HYPERLIQUID_INFO_URL] : [backendInfoUrl]).map((url) => [url, JSON.stringify(request)]),
  );
});

test('an error preparing the backend request stays local', async () => {
  const error = new TypeError('Client environment unavailable');
  jest.mocked(environment.getEnvironment).mockImplementationOnce(() => {
    throw error;
  });

  await expect(postHyperliquidInfo({ type: 'userAbstraction', user: ADDRESS })).rejects.toBe(error);
  expect(fetchMock).not.toHaveBeenCalled();
});

test('a failed public fallback ends the read after one request to each source', async () => {
  fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Node unavailable' }, 503));
  fetchMock.mockRejectedValue(new TypeError('Load failed'));

  await expect(postHyperliquidInfo({ type: 'spotClearinghouseState', user: ADDRESS })).rejects.toThrow('Load failed');
  expect(fetchMock.mock.calls.map(([url]) => requestUrl(url))).toEqual([backendInfoUrl, HYPERLIQUID_INFO_URL]);
});

test.each([422, 500])('a backend %i is returned without a public request', async (status) => {
  fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Request refused' }, status));

  await expect(postHyperliquidInfo({ type: 'spotClearinghouseState', user: ADDRESS })).rejects.toMatchObject({
    statusCode: status,
  });
  expect(fetchMock.mock.calls.map(([url]) => requestUrl(url))).toEqual([backendInfoUrl]);
});

test('a clearinghouse without margin is refused', async () => {
  answerInfo(async (body) => {
    if (body.type === 'clearinghouseState') return await Promise.resolve({ assetPositions: [] });
    if (body.type === 'spotClearinghouseState') return await Promise.resolve({ balances: [] });
    if (body.type === 'userAbstraction') return await Promise.resolve({ abstraction: 'default' });
    if (body.type === 'meta') return await Promise.resolve({ collateralToken: 0 });
    return await Promise.resolve({});
  });

  await expect(readPositions(ADDRESS)).rejects.toThrow('PerpsIncompleteData');
});

test('overlapping position reads share one clearinghouse request per dex', async () => {
  let releaseXyz: (value: unknown) => void = () => undefined;
  const xyzGate = new Promise((resolve) => {
    releaseXyz = resolve;
  });
  const calls: Array<Record<string, unknown>> = [];
  answerInfo(async (body) => {
    calls.push(body);
    if (body.type === 'clearinghouseState' && body.dex === 'xyz') {
      await xyzGate;
      return clearinghouse('0');
    }
    if (body.type === 'clearinghouseState') return clearinghouse('0');
    if (body.type === 'meta') return { collateralToken: 0 };
    if (body.type === 'spotClearinghouseState') return { balances: [] };
    if (body.type === 'userAbstraction') return { abstraction: 'default' };
    return {};
  });

  const first = loadHyperliquidDexBooks(ADDRESS);
  const second = loadHyperliquidDexBooks(ADDRESS);
  await Promise.resolve();
  releaseXyz(undefined);
  const books = await first;

  expect(second).toBe(first);
  expect(await second).toBe(books);
  await fetchHyperliquidPositions(ADDRESS, books);
  await fetchHyperliquidPositions(ADDRESS, books);

  expect(calls.filter((call) => call.type === 'clearinghouseState')).toEqual([
    { type: 'clearinghouseState', user: ADDRESS },
    { type: 'clearinghouseState', user: ADDRESS, dex: 'flx' },
    { type: 'clearinghouseState', user: ADDRESS, dex: 'xyz' },
  ]);
});

test('merged books keep the native margin and every open position', () => {
  const native = clearinghouse('4', [BTC_POSITION]);
  const hip3 = clearinghouse('2', [{
    type: 'oneWay',
    position: {
      ...BTC_POSITION.position, coin: 'xyz:TSLA',
    },
  }]);
  const parsed = (state: ReturnType<typeof clearinghouse>) => ({
    assetPositions: state.assetPositions as never,
    crossMaintenanceMarginUsed: state.crossMaintenanceMarginUsed,
    crossMarginSummary: state.crossMarginSummary,
    marginSummary: state.marginSummary,
    time: state.time,
    withdrawable: state.withdrawable,
  });

  const state = buildHyperliquidPositions({
    address: ADDRESS,
    books: [
      { dex: '', isUsdcBook: true, state: parsed(native) },
      { dex: 'xyz', isUsdcBook: true, state: parsed(hip3) },
    ],
    spot: { balances: [{ coin: 'USDC', total: '1.5', hold: '0.5' }] },
    abstraction: { abstraction: 'unifiedAccount' },
    firstTransferFeeUsdc: '0',
  });

  expect(state.withdrawable).toBe('4');
  expect(state.assetPositions.map(({ position }) => position.coin)).toEqual(['BTC', 'xyz:TSLA']);
  expect(state.abstractionMode).toBe('unifiedAccount');
  expect(state.spotUsdcAvailable).toBe('1');
  expect(state.spendableUsdcByDex).toEqual({ '': '1', xyz: '1' });
});

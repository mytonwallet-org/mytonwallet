import '../../global/actions/apiUpdates/activities';

import { FetchRequest } from 'ethers';
import { getGlobal, getPromiseActions, setGlobal } from '../../global';

import type { ApiActivity, ApiSwapActivity } from '../types';

import { INITIAL_STATE } from '../../global/initialState';
import fixture from '../../../tests/fixtures/tonSwapPending/redo.json';
import { setupActivePolling } from '../chains/evm/polling';
import { setAccountValue } from '../common/accounts';
import { tryUpdateKnownAddresses } from '../common/addresses';
import { setBackendConfigCache } from '../common/cache';
import { initClientId } from '../common/other';
import { loadTokensCache } from '../common/tokens';
import { setEnvironment } from '../environment';
import { configureStorage } from '../storages';
import { fetchActivityDetails, fetchPastActivities, reconcileActivityUpdate } from './activities';

// Use the app's real direct connector instead of a Worker unavailable in Jest. No SDK method is stubbed.
jest.mock('../../api', () => jest.requireActual('../providers/direct/connector'));
// IndexedDB is the external persistence boundary; the real storage facade and accounts repository remain in use.
jest.mock('../storages/idb', () => {
  const values = new Map();
  return { __esModule: true, default: {
    getItem: (key: string) => Promise.resolve(values.get(key)),
    setItem: (key: string, value: unknown) => Promise.resolve(values.set(key, value)),
    removeItem: (key: string) => Promise.resolve(values.delete(key)),
    clear: () => Promise.resolve(values.clear()),
  } };
});

// Audio output is a browser/device I/O boundary, irrelevant to activity state.
jest.mock('../../util/notificationSound', () => ({ playIncomingTransactionSound: () => {} }));

jest.mock('../db/dexie', () => ({
  tokenRepository: { all: () => Promise.resolve([]), bulkPut: () => Promise.resolve() },
}));

const accountId = '0-mainnet';
const id = '2668::backend-swap';
const owner = fixture.backend[0].fromAddress;
const originalFetch = global.fetch;

beforeAll(async () => {
  configureStorage();
  setEnvironment({});
  setBackendConfigCache({
    swapVersion: 3, enabledFeatures: [], isLimited: false, now: Date.now(), country: 'US', isUpdateRequired: false,
  });
  await setAccountValue(accountId, 'accounts', { type: 'view', byChain: { ton: { address: owner } } });
  await initClientId();
  await loadTokensCache();
  global.fetch = jest.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    let body: unknown;
    if (url.pathname.endsWith('/known-addresses')) {
      body = {
        knownAddresses: {}, scamMarkers: [], trustedSites: [], trustedCollections: [], tonNftSuperCollections: [],
      };
    } else if (url.pathname.includes('/swap/history/')) {
      body = url.pathname.endsWith('/by-addresses') ? [] : fixture.backend;
    } else if (url.pathname.endsWith('/perps/enrichActivities')) body = { contexts: [] };
    else if (url.pathname.endsWith('/actions')) body = fixture.actions;
    else if (url.pathname.endsWith('/traces')) body = fixture.trace;
    else if (url.pathname.endsWith('/getNFTsForOwner')) body = { ownedNfts: [], totalCount: 0 };
    else if (url.pathname.endsWith('/v2')) {
      const rpc = JSON.parse(init?.body as string);
      body = { jsonrpc: '2.0', id: rpc.id, result: { name: 'Tether USD', symbol: 'USDT', decimals: 6 } };
    } else if (url.pathname.includes('/transactions/')) body = { ...fixture.evm, links: { next: undefined } };
    else if (url.pathname.endsWith('/positions/')) body = { data: [], links: {} };
    else if (url.pathname.includes('/nft-positions/')) body = { data: [], links: {} };
    else throw new Error(`Unexpected external request: ${url.pathname}`);
    return Promise.resolve({ ok: true, status: 200, headers: { get: () => undefined },
      json: () => Promise.resolve(JSON.parse(JSON.stringify(body))),
      text: () => Promise.resolve(JSON.stringify(body)),
    } as unknown as Response);
  });
  await tryUpdateKnownAddresses();
});

afterAll(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

it('keeps the loaded output and both fees when the same confirmed chain actions are loaded again', async () => {
  const first = await fetchPastActivities(accountId, 50);
  const summary = first!.activities.find((row) => row.id === id)!;
  const completed = await fetchActivityDetails(accountId, summary) as ApiSwapActivity;
  expect(completed).toMatchObject({
    id, status: 'completed', toAmount: '63.429286565', networkFee: '0.038439232', ourFee: '14.789832908',
  });
  const repeated = await fetchPastActivities(accountId, 50);
  const update = await reconcileActivityUpdate(accountId, [], repeated!.activities, undefined, {
    contextActivities: [completed],
  });
  expect(update.patch.upsert.find((row) => row.id === id)).toEqual(completed);
});

it('Classic keeps the whole completed activity across pending updates and repeated history', async () => {
  const first = await fetchPastActivities(accountId, 50);
  const summary = first!.activities.find((row) => row.id === id)!;
  const completed = await fetchActivityDetails(accountId, summary) as ApiSwapActivity;
  setGlobal({
    ...INITIAL_STATE, currentAccountId: accountId,
    accounts: { byId: { [accountId]: { type: 'view', byChain: { ton: { address: owner } } } } },
    byAccountId: { [accountId]: { activities: { byId: {}, idsMain: [], idsByTokenId: {} } } },
  });
  const pending = { ...summary, status: 'pendingTrusted' as const, toAmount: '63.876377843',
    networkFee: '0.03', ourFee: undefined, shouldLoadDetails: true,
    extra: { reconciliation: { operationId: 'swap:2668', sourceActionIds: [id], hiddenSourceActionIds: [],
      reason: 'ton-aggregated-swap' as const } },
  } as ApiSwapActivity;
  await getPromiseActions().apiUpdate({ type: 'newActivities', accountId, chain: 'ton', activities: [pending] });
  expect(getGlobal().byAccountId[accountId].activities!.byId[id].status).toBe('pendingTrusted');
  for (const row of [completed, pending, summary, pending]) {
    await getPromiseActions().apiUpdate({ type: 'newActivities', accountId, chain: 'ton', activities: [row] });
    const state = getGlobal().byAccountId[accountId].activities!;
    expect(state.idsMain?.filter((rowId) => rowId === id)).toHaveLength(1);
    expect(state.byId[id]).toEqual(completed);
  }
  expect(getGlobal().byAccountId[accountId].activities!.byId[id]).toEqual(completed);
});

it('emits only the hash-matched activity when a live EVM poll overlaps creation of a TON swap', async () => {
  const originalSocket = global.WebSocket;
  class OfflineSocket extends EventTarget {
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 0;
    close() { this.readyState = 3; }
    send() {}
  }
  global.WebSocket = OfflineSocket as unknown as typeof WebSocket;
  const originalGetUrl = new FetchRequest('https://rpc.invalid').getUrlFunc;
  FetchRequest.registerGetUrl((request) => {
    const requests = JSON.parse(new TextDecoder().decode(request.body!));
    const reply = (rpc: { id: number; method: string }) => ({
      jsonrpc: '2.0', id: rpc.id, result: rpc.method === 'eth_blockNumber' ? '0x100' : '0x1',
    });
    const result = Array.isArray(requests) ? requests.map(reply) : reply(requests);
    return Promise.resolve({ statusCode: 200, statusMessage: 'OK', headers: {},
      body: new TextEncoder().encode(JSON.stringify(result)) });
  });
  const account = { type: 'view' as const, byChain: {
    ton: { address: owner, index: 0 }, ethereum: { address: fixture.evm.data[0].attributes.address, index: 0 },
  } };
  await setAccountValue(accountId, 'accounts', account);
  let stop = () => {};
  try {
    const activities = await new Promise<ApiActivity[]>((resolve) => {
      stop = setupActivePolling('ethereum', accountId, account, (update) => {
        if (update.type === 'newActivities') resolve(update.activities);
      }, () => {}, { 'ethereum:native': 1796156854000 });
    });
    expect(activities.map((row) => row.id)).toEqual([fixture.evm.data[0].attributes.hash]);
    expect(activities[0].kind).toBe('transaction');
  } finally {
    stop();
    global.WebSocket = originalSocket;
    FetchRequest.registerGetUrl(originalGetUrl);
    await setAccountValue(accountId, 'accounts', { type: 'view', byChain: { ton: { address: owner } } });
  }
});

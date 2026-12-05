import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ApiActivity, ApiTokenWithPrice } from '../../api/types';
import type { ProfilePaths } from '../runtime/paths';
import type { HeadlessRuntime, WalletProfile } from '../runtime/runtime';

import { fetchPastActivities } from '../../api/methods/activities';
import { UpdateCache } from '../runtime/updateCache';
import { getActivityCommand, resolveAddressCommand } from './reads';

jest.mock('../../api/common/accounts', () => ({
  ...jest.requireActual('../../api/common/accounts'),
  fetchStoredAccount: jest.fn(),
}));
jest.mock('../../api/common/swap', () => ({
  ...jest.requireActual('../../api/common/swap'),
  swapReplaceActivities: jest.fn((_accountId: string, activities: unknown[]) => activities),
}));
jest.mock('../../api/chains', () => {
  const stubsByChain = new Map<string, unknown>();
  return {
    __esModule: true,
    default: new Proxy({}, {
      get: (_target, chain: string) => {
        if (!stubsByChain.has(chain)) {
          stubsByChain.set(chain, { fetchActivitySlice: jest.fn().mockResolvedValue([]) });
        }
        return stubsByChain.get(chain);
      },
    }),
  };
});

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fetchStoredAccount } = require('../../api/common/accounts') as { fetchStoredAccount: jest.Mock };
// eslint-disable-next-line @typescript-eslint/no-require-imports
const chains = require('../../api/chains').default as Record<string, { fetchActivitySlice: jest.Mock }>;

const WALLET = { accountId: '0-mainnet', network: 'mainnet' } as WalletProfile;
const PEER = {
  ton: 'UQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqEBI',
  solana: 'So11111111111111111111111111111111111111112',
};

let dir: string;
let runtime: HeadlessRuntime;
let sdkHandlers: Record<string, (...args: any[]) => unknown>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'headless-reads-'));
  const cache = new UpdateCache();
  cache.handleUpdate({
    type: 'updateTokens',
    kind: 'full',
    tokens: {
      'ton:native': nativeToken('ton', 'GRAM'),
      'solana:native': nativeToken('solana', 'SOL'),
    },
  });
  fetchStoredAccount.mockResolvedValue({ type: 'mnemonic', byChain: { ton: {}, solana: {} } });
  sdkHandlers = {
    fetchPastActivities,
    waitDataPreload: () => Promise.resolve(),
    normalizeAddress: (_chain: string, _network: string, address: string) => Promise.resolve(address),
  };

  runtime = {
    paths: {
      dir, contactsFile: join(dir, 'contacts.json'), settingsFile: join(dir, 'settings.json'),
    } as ProfilePaths,
    cache,
    requireWallet: () => Promise.resolve(WALLET),
    prepareWallet: () => Promise.resolve(),
    getSdk: () => ({ call: (name: string, ...args: unknown[]) => sdkHandlers[name](...args) }),
  } as unknown as HeadlessRuntime;
});

afterEach(() => rm(dir, { recursive: true, force: true }));

describe('get_activity', () => {
  it('should page through a TON and Solana history without skipping any transfer', async () => {
    const ton = ['12:30', '12:20', '12:10', '11:50', '11:20'].map((time, i) => transfer('ton', `t${i}`, time));
    const solana = ['10:30', '10:20', '10:00', '09:00'].map((time, i) => transfer('solana', `s${i}`, time));
    serveHistory({ ton, solana });

    expect(await readEveryPage(3)).toEqual([...ton, ...solana].map(({ id }) => id));
  });

  it('should keep paging after a first page that the SDK aligned across chains', async () => {
    const solana = ['06:00', '05:30', '04:00'].map((time, i) => transfer('solana', `s${i}`, time));
    const ton = ['05:00', '04:00', '03:00', '02:00', '01:00'].map((time, i) => transfer('ton', `t${i}`, time));
    serveHistory({ ton, solana });

    expect((await readEveryPage(20)).sort()).toEqual([...ton, ...solana].map(({ id }) => id).sort());
  });

  it('should not skip a trace that the end of a chain\'s slice cut through', async () => {
    const trace = [0, 1, 2, 3, 4].map((leg) => transfer('ton', 'b', '12:00', leg));
    const ton = [transfer('ton', 'a', '12:10'), ...trace, transfer('ton', 'c', '11:30')];
    const solana = [transfer('solana', 's', '11:00')];
    serveHistory({ ton, solana });

    const ids = await readEveryPage(3, '2026-01-01T12:30:00Z');

    expect(ids.sort()).toEqual([...ton, ...solana].map(({ id }) => id).sort());
  });

  it('should not skip activities of a chain that dropped entries it cannot show', async () => {
    const solana = ['10:30', '10:29', '10:28', '10:27', '10:10', '10:05']
      .map((time, i) => transfer('solana', `s${i}`, time));
    const ton = [transfer('ton', 't', '10:00')];
    serveHistory({ ton, solana }, new Set(['s1:0', 's2:0', 's3:0']));

    // Without a cursor, the first page is aligned across chains; a later page is not
    expect(await readEveryPage(3, '2026-01-01T11:00:00Z')).toEqual(['s0:0', 's4:0', 's5:0', 't:0']);
  });

  it('should refuse a page while a chain\'s activity fails to load', async () => {
    serveHistory({ ton: [transfer('ton', 't', '10:00')] });
    chains.solana.fetchActivitySlice.mockRejectedValue(new Error('HTTP Error 502'));

    await expect(getActivityCommand.run({ runtime, surface: 'mcp' }, {})).rejects.toMatchObject({
      code: 'network_error', isRetryable: true,
    });
  });

  it('should keep activities that share a time', async () => {
    const ton = [transfer('ton', 'a', '12:00'), transfer('ton', 'b', '11:00')];
    const solana = [transfer('solana', 'c', '12:00'), transfer('solana', 'd', '10:00')];
    serveHistory({ ton, solana });

    expect((await readEveryPage(1)).sort()).toEqual(['a:0', 'b:0', 'c:0', 'd:0']);
  });

  async function readEveryPage(limit: number, startBefore?: string) {
    const ids: string[] = [];
    let before = startBefore;

    do {
      const page = await getActivityCommand.run({ runtime, surface: 'mcp' }, { limit, before });
      ids.push(...page.items.map(({ id }) => id));
      before = page.nextBefore;
    } while (before);

    return ids;
  }
});

describe('resolve_address', () => {
  const resolve = () => resolveAddressCommand.run({ runtime, surface: 'mcp' }, { chain: 'ton', address: PEER.ton });

  it('should report the scam and memo flags as unchecked while the known-address list is not loaded', async () => {
    sdkHandlers.getAddressInfo = () => Promise.resolve({ resolvedAddress: PEER.ton, isKnownAddressListMissing: true });

    await expect(resolve()).resolves.toMatchObject({ isScam: false, isKnownAddressListLoaded: false });

    sdkHandlers.getAddressInfo = () => Promise.resolve({ resolvedAddress: PEER.ton });

    await expect(resolve()).resolves.toMatchObject({ isScam: false, isKnownAddressListLoaded: true });
  });
});

function nativeToken(chain: string, symbol: string) {
  return {
    tokenId: `${chain}:native`, symbol, name: symbol, decimals: 9, chain, priceUsd: 1, isFromBackend: true,
  } as ApiTokenWithPrice;
}

function transfer(chain: 'ton' | 'solana', hash: string, time: string, leg = 0) {
  return {
    kind: 'transaction',
    id: `${hash}:${leg}`,
    tokenId: `${chain}:native`,
    timestamp: Date.parse(`2026-01-01T${time}:00Z`),
    fromAddress: PEER[chain],
    toAddress: PEER[chain],
    isIncoming: true,
    amount: 1_000_000_000n,
    normalizedAddress: PEER[chain],
  } as ApiActivity;
}

/**
 * Each chain answers like a real one: its newest entries strictly before `toTimestamp`, at most `limit`, less the
 * `hidden` ones it cannot show
 */
function serveHistory(historyByChain: Record<string, ApiActivity[]>, hidden = new Set<string>()) {
  for (const [chain, history] of Object.entries(historyByChain)) {
    chains[chain].fetchActivitySlice.mockImplementation(({ toTimestamp, limit }) => Promise.resolve(
      history
        .filter(({ timestamp }) => toTimestamp === undefined || timestamp < toTimestamp)
        .slice(0, limit)
        .filter(({ id }) => !hidden.has(id)),
    ));
  }
}

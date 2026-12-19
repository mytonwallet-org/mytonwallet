import { Address } from '@ton/core';

import { CircuitOpenError } from '../../util/circuitBreaker';
import { fetchJson } from '../../util/fetch';
import { fetchStoredChainAccount } from '../common/accounts';
import { ApiServerError } from '../errors';
import { hasReserveKeyRecord } from './reserveKeys';

jest.mock('../../util/fetch', () => ({ ...jest.requireActual('../../util/fetch'), fetchJson: jest.fn() }));
jest.mock('../common/accounts', () => ({ fetchStoredChainAccount: jest.fn() }));
jest.mock('../environment', () => ({ getEnvironment: () => ({ byNetwork: { mainnet: {} } }) }));
jest.mock('../chains', () => ({ __esModule: true, default: { ton: {} } }));

const W5 = Address.parse('0QCeiKegzS-ppKDYP0Hap3M2SyldKFU5RBkxTfLqkf7o_npp');
const address = W5.toString({ bounceable: false });
const raw = W5.toRawString();

beforeEach(() => {
  jest.mocked(fetchJson).mockReset();
  jest.mocked(fetchStoredChainAccount).mockResolvedValue({
    type: 'ton',
    byChain: { ton: { version: 'W5', index: 0, address, publicKey: '07'.repeat(32) } },
  } as Awaited<ReturnType<typeof fetchStoredChainAccount>>);
});

test.each([
  new CircuitOpenError('toncenter'),
  new ApiServerError('Network error'),
  new ApiServerError('Unauthorized', 401),
  new ApiServerError('Forbidden', 403),
  new ApiServerError('Request timeout', 408),
  new ApiServerError('Too many requests', 429),
  new ApiServerError('Unavailable', 503),
])('does not multiply requests after a provider failure: %s', async (error) => {
  const fetch = jest.mocked(fetchJson).mockRejectedValueOnce(error).mockResolvedValue({ messages: [] });
  await expect(hasReserveKeyRecord('0-mainnet')).rejects.toBe(error);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toMatch(/walletStates$/);
});

test.each([true, false])('skips unused wallet versions when the current address is listed: %s', async (listed) => {
  const fetch = jest.mocked(fetchJson);
  fetch.mockResolvedValueOnce({
    wallets: listed ? [{ address: raw, balance: '1', status: 'active', pq_keys_published: false }] : [],
    address_book: listed ? { [raw]: { user_friendly: address } } : {},
  }).mockResolvedValue({ messages: [] });

  expect(await hasReserveKeyRecord('0-mainnet')).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
  const [[url, params], fallback] = fetch.mock.calls;
  expect(url).toMatch(/walletStates$/);
  expect(String(params?.address).split(',')).toHaveLength(6);
  expect(fallback[0]).toMatch(/messages$/);
  expect(fallback[1]).toMatchObject({ source: raw, destination: raw });
});

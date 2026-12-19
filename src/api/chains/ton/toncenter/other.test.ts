import { Address } from '@ton/core';

import { fetchJson } from '../../../../util/fetch';
import { getWalletInfos } from './other';

jest.mock('../../../../util/fetch', () => ({ fetchJson: jest.fn() }));
jest.mock('../../../environment', () => ({
  getEnvironment: () => ({ byNetwork: { testnet: {} } }),
}));

test('keeps publication flags distinct from missing states and malformed flags', async () => {
  const addresses = ['11', '22', '33', '44'].map((byte) => Address.parse(`0:${byte.repeat(32)}`));
  const friendly = addresses.map((address) => address.toString());
  jest.mocked(fetchJson).mockResolvedValueOnce({
    wallets: [true, false, 'false'].map((flag, i) => ({
      address: addresses[i].toRawString(), balance: '0', status: 'uninit', pq_keys_published: flag,
    })).reverse(),
    address_book: Object.fromEntries(addresses.map((address, i) => [
      address.toRawString(), { user_friendly: friendly[i] },
    ])),
  });
  const infos = await getWalletInfos('testnet', friendly);
  expect(friendly.map((address) => infos[address].hasPublishedReserveKeys))
    .toEqual([true, false, undefined, undefined]);
  expect(infos[friendly[3]]).toEqual({ address: friendly[3], balance: 0n, isInitialized: false, seqno: 0 });
});

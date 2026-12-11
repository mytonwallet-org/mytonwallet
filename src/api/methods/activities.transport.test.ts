import type { TransportToken } from '../transport/types';
import type { ApiUpdate } from '../types';

import { getTokensCache } from '../common/tokens';
import { setIsBackendTransportEnabled } from '../transport/config';
import { fetchPastActivities, initActivities } from './activities';

const mockFetchActivitySlice = jest.fn();

jest.mock('../transport/BackendTransportSdk', () => ({
  getBackendTransportSdk: () => ({ fetchActivitySlice: mockFetchActivitySlice }),
}));

jest.mock('../db', () => ({
  tokenRepository: { bulkPut: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock('../common/accounts', () => ({
  ...jest.requireActual('../common/accounts'),
  fetchStoredAccount: jest.fn().mockResolvedValue({
    type: 'mnemonic',
    byChain: { ton: { address: 'EQ-test', publicKey: '00' } },
  }),
}));

const ACCOUNT_ID = '0-mainnet';

const OFF_CATALOG: TransportToken = {
  tokenId: 'ton:EQ-history-token',
  name: 'History Token',
  symbol: 'HIST',
  decimals: 6,
  chain: 'ton',
  tokenAddress: 'EQ-history-token',
};

describe('fetchPastActivities under the backend transport', () => {
  let onUpdate: jest.Mock<void, [ApiUpdate]>;

  beforeEach(() => {
    jest.clearAllMocks();
    delete getTokensCache().byTokenId[OFF_CATALOG.tokenId];
    onUpdate = jest.fn();
    initActivities(onUpdate);
    setIsBackendTransportEnabled(true);
    mockFetchActivitySlice.mockResolvedValue({
      activities: [],
      hasMore: false,
      tokens: { [OFF_CATALOG.tokenId]: OFF_CATALOG },
    });
  });

  it.each([
    ['the main history', undefined],
    ['a token history', OFF_CATALOG.tokenId],
  ])('tells the app of an off-catalog token a page of %s names', async (_, tokenId) => {
    await fetchPastActivities(ACCOUNT_ID, 50, tokenId);

    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
      type: 'updateTokens',
      tokens: expect.objectContaining({
        [OFF_CATALOG.tokenId]: expect.objectContaining({ symbol: OFF_CATALOG.symbol }),
      }),
    }));
  });
});

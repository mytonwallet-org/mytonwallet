import { getWalletInfos } from './toncenter';
import { isAddressInitialized } from './wallet';

jest.mock('./toncenter', () => ({
  getWalletInfos: jest.fn(),
  fetchTransactions: jest.fn(),
  fetchActions: jest.fn(),
  parseActionActivityId: jest.fn(),
}));

const mockedGetWalletInfos = jest.mocked(getWalletInfos);

// A truthy verdict is held for the whole process and `withCacheAsync`'s store cannot be cleared,
// so each case works on an address of its own.
const UNINITIALIZED = 'UQABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAZAm';
const DEPLOYED_LATER = 'UQACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICApfn';

function buildWalletInfo(address: string, isInitialized: boolean) {
  return { [address]: { isInitialized } } as never;
}

describe('isAddressInitialized cache policy', () => {
  beforeEach(() => jest.clearAllMocks());

  // The transfer path reads this to decide how to build a transaction. An address becomes
  // initialized by its first outgoing one, so a remembered "no" would outlive the very deploy it
  // is asked about - which is why the negative half is not cached at all, not even under a TTL.
  it('re-asks for an address that is not initialized yet', async () => {
    mockedGetWalletInfos.mockResolvedValue(buildWalletInfo(UNINITIALIZED, false));

    await expect(isAddressInitialized('mainnet', UNINITIALIZED)).resolves.toBe(false);
    await expect(isAddressInitialized('mainnet', UNINITIALIZED)).resolves.toBe(false);

    expect(mockedGetWalletInfos).toHaveBeenCalledTimes(2);
  });

  it('sees a deploy that happens between two questions', async () => {
    mockedGetWalletInfos.mockResolvedValue(buildWalletInfo(DEPLOYED_LATER, false));
    await expect(isAddressInitialized('mainnet', DEPLOYED_LATER)).resolves.toBe(false);

    mockedGetWalletInfos.mockResolvedValue(buildWalletInfo(DEPLOYED_LATER, true));
    await expect(isAddressInitialized('mainnet', DEPLOYED_LATER)).resolves.toBe(true);
  });
});

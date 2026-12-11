import { checkHasTransaction } from './activities';
import { fetchTransactions } from './toncenter';

jest.mock('./toncenter', () => ({
  getWalletInfos: jest.fn(),
  fetchTransactions: jest.fn(),
  fetchActions: jest.fn(),
  parseActionActivityId: jest.fn(),
}));

const mockedFetchTransactions = jest.mocked(fetchTransactions);

// A truthy verdict is held for the whole process and `withCacheAsync`'s store cannot be cleared,
// so each case works on an address of its own.
const NEVER_USED = 'UQAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBJhl';
const USED_LATER = 'UQAFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBZra';
const USED = 'UQAGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBp0b';

describe('checkHasTransaction cache policy', () => {
  beforeEach(() => jest.clearAllMocks());

  // This backs the "you are sending to an address that has never been used" warning, so a
  // remembered "no" would keep warning about an address that has since been used.
  it('re-asks for an address with no transactions', async () => {
    mockedFetchTransactions.mockResolvedValue([]);

    await expect(checkHasTransaction('mainnet', NEVER_USED)).resolves.toBe(false);
    await expect(checkHasTransaction('mainnet', NEVER_USED)).resolves.toBe(false);

    expect(mockedFetchTransactions).toHaveBeenCalledTimes(2);
  });

  it('sees the first transaction of an address it previously found empty', async () => {
    mockedFetchTransactions.mockResolvedValue([]);
    await expect(checkHasTransaction('mainnet', USED_LATER)).resolves.toBe(false);

    mockedFetchTransactions.mockResolvedValue([{ hash: '0x1' }] as never);
    await expect(checkHasTransaction('mainnet', USED_LATER)).resolves.toBe(true);
  });

  it('keeps a positive verdict, which cannot be revoked', async () => {
    mockedFetchTransactions.mockResolvedValue([{ hash: '0x1' }] as never);

    await expect(checkHasTransaction('mainnet', USED)).resolves.toBe(true);
    await expect(checkHasTransaction('mainnet', USED)).resolves.toBe(true);

    expect(mockedFetchTransactions).toHaveBeenCalledTimes(1);
  });
});

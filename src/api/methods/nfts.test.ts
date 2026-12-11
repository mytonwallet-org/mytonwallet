const mockCallBackendPost = jest.fn();
const mockFetchNftByAddress = jest.fn();
const mockGetAccountNfts = jest.fn();

jest.mock('../common/accounts', () => ({ fetchStoredWallet: jest.fn(() => Promise.resolve({ address: 'sender' })) }));
jest.mock('./transfer', () => ({ createLocalTransactions: jest.fn() }));
jest.mock('./optional', () => ({
  requireMfaMethods: () => ({ refreshMfaState: jest.fn(() => Promise.resolve(undefined)) }),
}));

jest.mock('../common/backend', () => ({
  callBackendPost: (...args: unknown[]) => mockCallBackendPost(...args),
}));

jest.mock('../chains/ton/toncenter/nfts', () => ({
  fetchNftByAddress: (...args: unknown[]) => mockFetchNftByAddress(...args),
}));

jest.mock('../transport/BackendTransportSdk', () => ({
  getBackendTransportSdk: () => ({ getAccountNfts: mockGetAccountNfts }),
}));

import type { ApiNft } from '../types';
import { ApiTransactionError } from '../types';

import chains from '../chains';
import { setIsBackendTransportEnabled } from '../transport/config';
import { fetchNftByAddress, fetchNftsFromCollection, initNfts, reportNft, submitNftTransfers } from './nfts';
import { createLocalTransactions } from './transfer';

const NFT_ADDRESS = 'EQBtqQlC09xW_oOHJOrMofDmFndOrY7zCjd7bYELIoabO9JC';

describe('NFT methods', () => {
  afterEach(() => {
    mockCallBackendPost.mockReset();
    mockFetchNftByAddress.mockReset();
  });

  it('sends a chain-qualified NFT report to the backend', async () => {
    mockCallBackendPost.mockResolvedValue({ ok: true });
    const options = {
      chain: 'ton' as const,
      network: 'mainnet' as const,
      nftAddress: 'EQ-reported-nft',
    };

    await reportNft(options);

    expect(mockCallBackendPost).toHaveBeenCalledWith('/nfts/report', options);
  });

  describe('fetchNftByAddress', () => {
    it('serves the NFT loaded by the chain', async () => {
      const parsedNft = { address: NFT_ADDRESS, name: 'Parsed NFT' };
      mockFetchNftByAddress.mockResolvedValue(parsedNft);

      const result = await fetchNftByAddress('ton', 'mainnet', NFT_ADDRESS);

      expect(mockFetchNftByAddress).toHaveBeenCalledWith('mainnet', NFT_ADDRESS);
      expect(result).toBe(parsedNft);
    });
  });

  describe('submitNftTransfers', () => {
    const nfts = Array.from({ length: 5 }, (_, index) => ({ address: `nft-${index}` } as ApiNft));
    let submit: jest.SpyInstance;

    beforeEach(() => {
      submit = jest.spyOn(chains.ton, 'submitNftTransfers');
      jest.mocked(createLocalTransactions).mockImplementation((_accountId, _chain, transactions) => transactions.map(
        (transaction) => ({ ...transaction, id: `${transaction.id}/${transaction.normalizedAddress}` }),
      ) as ReturnType<typeof createLocalTransactions>);
    });

    afterEach(() => {
      submit.mockRestore();
      jest.mocked(createLocalTransactions).mockClear();
    });

    it('associates every NFT with its own batch hash', async () => {
      submit.mockResolvedValue({
        transfers: nfts.map((nft, index) => ({
          toAddress: nft.address,
          msgHashNormalized: index < 4 ? 'first' : 'second',
        })),
      });

      const result = await submitNftTransfers('ton', '0-mainnet', 'token', nfts, 'recipient', 'comment', 50n);

      expect(result).toEqual({
        activityIds: ['first/nft-0', 'first/nft-1', 'first/nft-2', 'first/nft-3', 'second/nft-4'],
      });
      const transactions = jest.mocked(createLocalTransactions).mock.calls[0][2];
      expect(transactions.map((transaction) => transaction.externalMsgHashNorm)).toEqual([
        'first', 'first', 'first', 'first', 'second',
      ]);
      expect(transactions.map((transaction) => transaction.nft)).toEqual(nfts);
      expect(transactions.every((transaction) => transaction.fee === 10n)).toBe(true);
    });

    it('records accepted batches and a partial failure with fees only for submitted NFTs', async () => {
      submit.mockResolvedValue({
        error: ApiTransactionError.InsufficientBalance,
        transfers: nfts.slice(0, 4).map((nft) => ({ toAddress: nft.address, msgHashNormalized: 'first' })),
      });

      const result = await submitNftTransfers('ton', '0-mainnet', 'token', nfts, 'recipient', undefined, 50n);

      expect(result).toEqual({
        error: ApiTransactionError.PartialTransactionFailure,
        activityIds: ['first/nft-0', 'first/nft-1', 'first/nft-2', 'first/nft-3'],
      });
      const transactions = jest.mocked(createLocalTransactions).mock.calls[0][2];
      expect(transactions.map((transaction) => transaction.nft)).toEqual(nfts.slice(0, 4));
      expect(transactions.every((transaction) => transaction.fee === 10n)).toBe(true);
    });
  });

  describe('fetchNftsFromCollection under the backend transport', () => {
    const ACCOUNT_ID = '0-mainnet';
    const COLLECTION = { chain: 'ton' as const, address: 'EQCollection' };
    const onUpdate = jest.fn();

    const makeNft = (address: string) => ({ address, chain: 'ton' }) as ApiNft;

    beforeEach(() => {
      mockGetAccountNfts.mockReset();
      onUpdate.mockClear();
      initNfts(onUpdate);
      setIsBackendTransportEnabled(true);
    });

    afterEach(() => {
      setIsBackendTransportEnabled(false);
    });

    it('shows every NFT of the collection the wallet holds, page after page', async () => {
      mockGetAccountNfts
        .mockResolvedValueOnce({ nfts: [makeNft('a')], hasMore: true })
        .mockResolvedValueOnce({ nfts: [makeNft('b')], hasMore: false });

      await fetchNftsFromCollection(ACCOUNT_ID, COLLECTION);

      expect(mockGetAccountNfts.mock.calls).toEqual([
        [{ accountId: ACCOUNT_ID, chain: 'ton', collectionAddress: COLLECTION.address, offset: 0, limit: 500 }],
        [{ accountId: ACCOUNT_ID, chain: 'ton', collectionAddress: COLLECTION.address, offset: 500, limit: 500 }],
      ]);
      expect(onUpdate.mock.calls).toEqual([[{
        type: 'updateNfts',
        accountId: ACCOUNT_ID,
        nfts: [makeNft('a'), makeNft('b')],
        collectionAddress: COLLECTION.address,
        chain: 'ton',
      }]]);
    });

    it('reads an EVM collection of the testnet from the chain, which the backend does not serve', async () => {
      const nfts = [makeNft('a')];
      const getAccountNfts = jest.spyOn(chains.ethereum, 'getAccountNfts').mockResolvedValue(nfts);

      await fetchNftsFromCollection('0-testnet', { chain: 'ethereum', address: '0xCollection' });
      const chainCalls = getAccountNfts.mock.calls;
      getAccountNfts.mockRestore();

      expect(mockGetAccountNfts).not.toHaveBeenCalled();
      expect(chainCalls).toEqual([['0-testnet', { collectionAddress: '0xCollection' }]]);
      expect(onUpdate.mock.calls[0][0]).toMatchObject({ accountId: '0-testnet', chain: 'ethereum', nfts });
    });

    it('pages the collection on from the cursor of the page before, where the backend keeps it', async () => {
      mockGetAccountNfts
        .mockResolvedValueOnce({ nfts: [makeNft('a')], hasMore: true, cursor: 'second-page' })
        .mockResolvedValueOnce({ nfts: [makeNft('b')], hasMore: false });

      await fetchNftsFromCollection(ACCOUNT_ID, COLLECTION);

      expect(mockGetAccountNfts.mock.calls[1]).toEqual([
        { accountId: ACCOUNT_ID, chain: 'ton', collectionAddress: COLLECTION.address, cursor: 'second-page' },
      ]);
      expect(onUpdate.mock.calls[0][0]).toMatchObject({ nfts: [makeNft('a'), makeNft('b')] });
    });
  });
});

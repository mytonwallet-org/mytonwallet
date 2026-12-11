import type { ApiFuturesActivity, ApiNft, ApiTransactionActivity } from '../../api/types';

import { ARBITRUM_USDC_MAINNET } from '../../config';
import { makeMockSwapActivity, makeMockTransactionActivity } from '../../../tests/mocks';
import {
  getActivityChains,
  getActivityTokenIds,
  getHasFuturesWalletLeg,
  getIsActivityHiddenFromList,
  getIsActivityPending,
  getIsActivityPendingForUser,
  getIsActivitySuitableForFetchingTimestamp,
  getIsHiddenNftActivity,
  getIsPerpsDepositSwap,
  getTransactionAmountDisplayMode,
  isScamTransaction,
} from '.';

const WHITELISTED_ADDRESS = 'EQNft_Whitelisted_0000000000000000000000000000000000000';
const BLACKLISTED_ADDRESS = 'EQNft_Blacklisted_0000000000000000000000000000000000000';
const PLAIN_ADDRESS = 'EQNft_Plain_00000000000000000000000000000000000000000000';

function makeNft(partial: Partial<ApiNft> = {}): ApiNft {
  return {
    chain: 'ton',
    index: 0,
    address: PLAIN_ADDRESS,
    thumbnail: '',
    image: '',
    isOnSale: false,
    metadata: {},
    interface: 'default',
    ...partial,
  };
}

const PERPS_DEPOSIT_SWAP = makeMockSwapActivity({
  from: 'ethereum:native',
  to: 'hypercore:0x6d1e7cde53ba9467b783cb7c530ce054',
  perpsDeposit: { activityId: '6d0a4a0e-6e0f-4b8f-9f2f-0d6c1b1f3a02' },
});

describe('getActivityTokenIds', () => {
  it('lists a swap token once when both sides are the same token', () => {
    expect(getActivityTokenIds(makeMockSwapActivity({ from: 'base:native', to: 'base:native' })))
      .toEqual(['base:native']);
  });

  it('lists only the paid token of a Futures deposit, whose credit is no token of the wallet', () => {
    expect(getActivityTokenIds(PERPS_DEPOSIT_SWAP)).toEqual(['ethereum:native']);
  });
});

describe('getActivityChains', () => {
  it('lists both chains of a cross-chain swap', () => {
    expect(getActivityChains(makeMockSwapActivity({ from: 'ethereum:native', to: 'base:native' })))
      .toEqual(['ethereum', 'base']);
  });

  it('lists only the chain a Futures deposit is paid on', () => {
    expect(getActivityChains(PERPS_DEPOSIT_SWAP)).toEqual(['ethereum']);
  });
});

describe('getIsPerpsDepositSwap', () => {
  it('tells the swap of a Futures deposit by the activity it names, not by its tokens', () => {
    expect(getIsPerpsDepositSwap(PERPS_DEPOSIT_SWAP)).toBe(true);
    expect(getIsPerpsDepositSwap(makeMockSwapActivity({ to: PERPS_DEPOSIT_SWAP.to }))).toBe(false);
    expect(getIsPerpsDepositSwap(makeMockTransactionActivity({ type: 'perps_deposit' }))).toBe(false);
  });
});

describe('a confirmed transfer of a Futures deposit the exchange has not credited yet', () => {
  const perpsDeposit = {
    backendSwapId: '4242', swapId: 'a16d2003', depositAddress: '0xDepositAddress', status: 'pending' as const,
  };
  const transfer = makeMockTransactionActivity({
    type: 'perps_deposit', isIncoming: false, status: 'completed', extra: { perpsDeposit },
  });

  it('is pending for the user', () => {
    expect(getIsActivityPendingForUser(transfer)).toBe(true);
  });

  it('is not pending for the chain, which has confirmed it', () => {
    expect(getIsActivityPending(transfer)).toBe(false);
  });

  it.each(['completed', 'failed', 'refunded'] as const)('is over once the exchange ends as %s', (status) => {
    const ended = { ...transfer, extra: { perpsDeposit: { ...perpsDeposit, status } } };

    expect(getIsActivityPendingForUser(ended)).toBe(false);
  });

  it('leaves a transfer the chain has not confirmed pending for both', () => {
    const sent = { ...transfer, status: 'pendingTrusted' as const };

    expect(getIsActivityPendingForUser(sent)).toBe(true);
    expect(getIsActivityPending(sent)).toBe(true);
  });
});

describe('isScamTransaction', () => {
  it('marks a transaction carrying a scam NFT as scam', () => {
    const activity = makeMockTransactionActivity({ isIncoming: false, nft: makeNft({ isScam: true }) });
    expect(isScamTransaction(activity)).toBe(true);
  });

  it('does not mark a transaction with a regular NFT as scam', () => {
    const activity = makeMockTransactionActivity({ isIncoming: false, nft: makeNft() });
    expect(isScamTransaction(activity)).toBe(false);
  });
});

describe('getIsHiddenNftActivity', () => {
  it('hides a blacklisted NFT', () => {
    const activity = makeMockTransactionActivity({ nft: makeNft({ address: BLACKLISTED_ADDRESS }) });
    expect(getIsHiddenNftActivity(activity, [BLACKLISTED_ADDRESS])).toBe(true);
  });

  it('hides a backend-hidden NFT that is not whitelisted', () => {
    const activity = makeMockTransactionActivity({ nft: makeNft({ isHidden: true }) });
    expect(getIsHiddenNftActivity(activity, [], [])).toBe(true);
  });

  it('keeps a backend-hidden NFT that the user whitelisted', () => {
    const activity = makeMockTransactionActivity({ nft: makeNft({ address: WHITELISTED_ADDRESS, isHidden: true }) });
    expect(getIsHiddenNftActivity(activity, undefined, [WHITELISTED_ADDRESS])).toBe(false);
  });

  it('keeps a regular NFT', () => {
    const activity = makeMockTransactionActivity({ nft: makeNft() });
    expect(getIsHiddenNftActivity(activity, [], [])).toBe(false);
  });

  it('keeps a transaction without an NFT', () => {
    const activity = makeMockTransactionActivity({ nft: undefined });
    expect(getIsHiddenNftActivity(activity, [BLACKLISTED_ADDRESS], [])).toBe(false);
  });

  it('hides an incoming unverified NFT when the setting is on', () => {
    const activity = makeMockTransactionActivity({ isIncoming: true, nft: makeNft({ isUnverified: true }) });
    expect(getIsHiddenNftActivity(activity, [], [], true)).toBe(true);
  });

  it('keeps an outgoing unverified NFT, because the user authored the transfer', () => {
    const activity = makeMockTransactionActivity({ isIncoming: false, nft: makeNft({ isUnverified: true }) });
    expect(getIsHiddenNftActivity(activity, [], [], true)).toBe(false);
  });

  // For `nftTrade` the `isIncoming` flag shows the TONCOIN direction, so a sale looks like an incoming transfer
  it('keeps an unverified NFT sold on a marketplace', () => {
    const activity = makeMockTransactionActivity({
      isIncoming: true,
      type: 'nftTrade',
      nft: makeNft({ isUnverified: true }),
    });
    expect(getIsHiddenNftActivity(activity, [], [], true)).toBe(false);
  });

  it('keeps an unverified NFT bought on a marketplace', () => {
    const activity = makeMockTransactionActivity({
      isIncoming: false,
      type: 'nftTrade',
      nft: makeNft({ isUnverified: true }),
    });
    expect(getIsHiddenNftActivity(activity, [], [], true)).toBe(false);
  });

  it('keeps an unverified NFT when the setting is off', () => {
    const activity = makeMockTransactionActivity({ isIncoming: true, nft: makeNft({ isUnverified: true }) });
    expect(getIsHiddenNftActivity(activity, [], [], false)).toBe(false);
  });

  it('keeps an unverified NFT that the user whitelisted', () => {
    const activity = makeMockTransactionActivity({
      isIncoming: true,
      nft: makeNft({ address: WHITELISTED_ADDRESS, isUnverified: true }),
    });
    expect(getIsHiddenNftActivity(activity, [], [WHITELISTED_ADDRESS], true)).toBe(false);
  });
});

describe('getTransactionAmountDisplayMode', () => {
  it('keeps zero-value approvals visible as approval limits', () => {
    const activity = makeMockTransactionActivity({
      type: 'approval',
      amount: 0n,
    });

    expect(getTransactionAmountDisplayMode(activity)).toBe('approval');
  });
});

function makeFuturesActivity(patch: Partial<ApiFuturesActivity>) {
  return {
    kind: 'perps',
    id: 'journal-1::backend-perps',
    timestamp: 1_000,
    status: 'pendingTrusted',
    direction: 'deposit',
    stage: 'pending',
    source: 'bridge',
    tokenId: ARBITRUM_USDC_MAINNET.tokenId,
    amount: '99.8',
    hashes: [],
    ...patch,
  } as ApiFuturesActivity;
}

describe('perps activities', () => {
  it('is in progress for the user, yet never a pending activity of the chain', () => {
    const backend = makeFuturesActivity({});
    const local = makeFuturesActivity({ id: 'journal-1::local', status: 'pending' });

    expect(getIsActivityPendingForUser(backend)).toBe(true);
    // The pending list of a chain is replaced as a whole, and a backend row would be lost with it
    expect(getIsActivityPending(backend)).toBe(false);
    expect(getIsActivityPending(local)).toBe(true);
    const executed = makeFuturesActivity({ status: 'completed', stage: 'executed' });
    expect(getIsActivitySuitableForFetchingTimestamp(executed)).toBe(false);
  });

  it('belongs to the history of the token the wallet sends or receives', () => {
    expect(getActivityTokenIds(makeFuturesActivity({}))).toEqual([ARBITRUM_USDC_MAINNET.tokenId]);
    expect(getActivityChains(makeFuturesActivity({}))).toEqual(['arbitrum']);
    expect(getActivityTokenIds(makeFuturesActivity({
      direction: 'withdraw', status: 'completed', stage: 'withdrawn',
    } as Partial<ApiFuturesActivity>))).toEqual([ARBITRUM_USDC_MAINNET.tokenId]);
  });

  it('leaves the history of the token when the order brought the wallet nothing', () => {
    const orderOnly = makeFuturesActivity({
      direction: 'withdraw', status: 'completed', stage: 'executed',
    } as Partial<ApiFuturesActivity>);

    expect(getHasFuturesWalletLeg(orderOnly)).toBe(false);
    expect(getActivityTokenIds(orderOnly)).toEqual([]);
  });

  it('has no wallet leg of its own once a deposit failed: the transfer stands for it', () => {
    const failed = makeFuturesActivity({ status: 'failed', shouldHide: true });

    expect(getHasFuturesWalletLeg(failed)).toBe(false);
    // The hidden row still replaces the visible one in the list of its token
    expect(getActivityTokenIds(failed)).toEqual([ARBITRUM_USDC_MAINNET.tokenId]);
  });

  describe('in the lists of a wallet', () => {
    function makeTransfer(patch: Partial<ApiTransactionActivity>): ApiTransactionActivity {
      return {
        kind: 'transaction',
        id: 'burn-1:1',
        timestamp: 1_000,
        status: 'completed',
        tokenId: ARBITRUM_USDC_MAINNET.tokenId,
        amount: -100_000_000n,
        fromAddress: '0xWallet',
        toAddress: '0xBridge',
        normalizedAddress: '0xBridge',
        isIncoming: false,
        fee: 0n,
        type: 'perps_deposit',
        ...patch,
      };
    }
    const leg = makeTransfer({
      shouldHide: true,
      extra: {
        reconciliation: {
          operationId: 'perps:journal-1',
          sourceActionIds: ['journal-1::backend-perps', 'burn-1:1'],
          hiddenSourceActionIds: ['burn-1:1'],
          reason: 'perps-transfer',
        },
      },
    });
    const swapLeg = makeTransfer({
      shouldHide: true,
      extra: {
        reconciliation: { sourceActionIds: [], hiddenSourceActionIds: ['burn-1:1'], reason: 'cex-swap' },
      },
    });

    it('is the operation, with its transfer hidden under it, while Futures is on or not known yet', () => {
      expect(getIsActivityHiddenFromList(makeFuturesActivity({}))).toBe(false);
      expect(getIsActivityHiddenFromList(leg)).toBe(true);
      expect(getIsActivityHiddenFromList(makeFuturesActivity({ status: 'failed', shouldHide: true }))).toBe(true);
    });

    it('gives way to the transfer it hides in a wallet without Futures', () => {
      expect(getIsActivityHiddenFromList(makeFuturesActivity({}), true)).toBe(true);
      expect(getIsActivityHiddenFromList(leg, true)).toBe(false);
      expect(getIsActivityHiddenFromList(makeTransfer({}), true)).toBe(false);
    });

    it('keeps hidden what another operation hides', () => {
      expect(getIsActivityHiddenFromList(swapLeg, true)).toBe(true);
      expect(getIsActivityHiddenFromList(makeTransfer({ shouldHide: true }), true)).toBe(true);
    });
  });
});

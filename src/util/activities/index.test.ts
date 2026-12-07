import type { ApiNft } from '../../api/types';

import { makeMockSwapActivity, makeMockTransactionActivity } from '../../../tests/mocks';
import {
  getActivityChains,
  getActivityTokenIds,
  getIsActivityPending,
  getIsActivityPendingForUser,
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

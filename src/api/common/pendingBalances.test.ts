import type { ApiBalanceByTokenId, ApiChain, OnApiUpdate } from '../types';

import { ARBITRUM, ETH, ETH_USDT_MAINNET, SOLANA, TONCOIN } from '../../config';
import { MINUTE } from '../constants';
import {
  applyPendingBalances, capturePendingTransferBalances, clearPendingBalances, registerPendingTransfer,
} from './pendingBalances';

const ACCOUNT_ID = 'pending-mainnet';
const OTHER_ACCOUNT_ID = 'other-mainnet';

describe('pending balances', () => {
  const onUpdate = jest.fn<void, Parameters<OnApiUpdate>>();

  beforeEach(() => {
    jest.useFakeTimers();
    onUpdate.mockClear();
  });

  afterEach(() => {
    clearPendingBalances(ACCOUNT_ID);
    clearPendingBalances(OTHER_ACCOUNT_ID);
    jest.useRealTimers();
  });

  function observe(balances: ApiBalanceByTokenId, chain: ApiChain = 'ethereum', accountId = ACCOUNT_ID) {
    return applyPendingBalances({ type: 'updateBalances', accountId, chain, balances }).balances;
  }

  function send(
    amount: bigint,
    fee: bigint,
    tokenId: string = ETH.tokenId,
    chain: ApiChain = 'ethereum',
    accountId = ACCOUNT_ID,
  ) {
    const balancesBeforeTransfer = capturePendingTransferBalances(accountId, chain, tokenId);
    registerPendingTransfer(accountId, chain, { tokenId, amount, fee }, balancesBeforeTransfer, onUpdate);
  }

  it('adds native transfers to the latest observed baseline and clamps the result at zero', () => {
    observe({ [ETH.tokenId]: 1000n, [ETH_USDT_MAINNET.tokenId]: 500n });
    observe({ [ETH.tokenId]: 1100n, [ETH_USDT_MAINNET.tokenId]: 600n });

    send(100n, 10n);
    expect(onUpdate).toHaveBeenLastCalledWith({
      type: 'updateBalances', accountId: ACCOUNT_ID, chain: 'ethereum',
      balances: { [ETH.tokenId]: 990n, [ETH_USDT_MAINNET.tokenId]: 600n },
    });

    send(200n, 20n);
    expect(observe({ [ETH.tokenId]: 1100n, [ETH_USDT_MAINNET.tokenId]: 600n })).toEqual({
      [ETH.tokenId]: 770n, [ETH_USDT_MAINNET.tokenId]: 600n,
    });

    send(1000n, 10n);
    expect(observe({ [ETH.tokenId]: 1100n, [ETH_USDT_MAINNET.tokenId]: 600n })).toEqual({
      [ETH.tokenId]: 0n, [ETH_USDT_MAINNET.tokenId]: 600n,
    });
  });

  it('keeps stale ERC-20 balances reduced and clears changed tokenIds independently', () => {
    observe({ [ETH.tokenId]: 1000n, [ETH_USDT_MAINNET.tokenId]: 500n });

    send(100n, 10n, ETH_USDT_MAINNET.tokenId);
    expect(onUpdate).toHaveBeenLastCalledWith({
      type: 'updateBalances', accountId: ACCOUNT_ID, chain: 'ethereum',
      balances: { [ETH.tokenId]: 990n, [ETH_USDT_MAINNET.tokenId]: 400n },
    });
    expect(observe({ [ETH.tokenId]: 1000n, [ETH_USDT_MAINNET.tokenId]: 500n })).toEqual({
      [ETH.tokenId]: 990n, [ETH_USDT_MAINNET.tokenId]: 400n,
    });
    expect(jest.getTimerCount()).toBe(2);

    expect(observe({ [ETH.tokenId]: 980n, [ETH_USDT_MAINNET.tokenId]: 500n })).toEqual({
      [ETH.tokenId]: 980n, [ETH_USDT_MAINNET.tokenId]: 400n,
    });
    expect(jest.getTimerCount()).toBe(1);
    expect(observe({ [ETH.tokenId]: 980n, [ETH_USDT_MAINNET.tokenId]: 500n })).toEqual({
      [ETH.tokenId]: 980n, [ETH_USDT_MAINNET.tokenId]: 400n,
    });
    expect(observe({ [ETH.tokenId]: 980n, [ETH_USDT_MAINNET.tokenId]: 450n })).toEqual({
      [ETH.tokenId]: 980n, [ETH_USDT_MAINNET.tokenId]: 450n,
    });
    expect(jest.getTimerCount()).toBe(0);
    expect(observe({ [ETH.tokenId]: 980n, [ETH_USDT_MAINNET.tokenId]: 450n })).toEqual({
      [ETH.tokenId]: 980n, [ETH_USDT_MAINNET.tokenId]: 450n,
    });

    send(450n, 10n, ETH_USDT_MAINNET.tokenId);
    expect(observe({ [ETH.tokenId]: 980n })).toEqual({ [ETH.tokenId]: 970n });
    expect(jest.getTimerCount()).toBe(1);
    onUpdate.mockClear();
    jest.advanceTimersByTime(15 * MINUTE);
    expect(onUpdate.mock.calls).toEqual([[{
      type: 'updateBalances', accountId: ACCOUNT_ID, chain: 'ethereum', balances: { [ETH.tokenId]: 980n },
    }]]);
    send(100n, 10n);
    expect(onUpdate).toHaveBeenLastCalledWith({
      type: 'updateBalances', accountId: ACCOUNT_ID, chain: 'ethereum', balances: { [ETH.tokenId]: 870n },
    });
  });

  it('registers only tokenIds with an observed balance', () => {
    send(100n, 10n, ETH_USDT_MAINNET.tokenId);
    jest.advanceTimersByTime(15 * MINUTE);
    expect(onUpdate).not.toHaveBeenCalled();

    observe({ [ETH_USDT_MAINNET.tokenId]: 500n });
    send(100n, 10n, ETH_USDT_MAINNET.tokenId);
    expect(onUpdate).toHaveBeenLastCalledWith({
      type: 'updateBalances', accountId: ACCOUNT_ID, chain: 'ethereum',
      balances: { [ETH_USDT_MAINNET.tokenId]: 400n },
    });
    expect(observe({ [ETH.tokenId]: 1000n })).toEqual({ [ETH.tokenId]: 1000n });
  });

  it('does not deduct a balance updated after the transfer snapshot', () => {
    observe({ [ETH.tokenId]: 1000n });
    const balancesBeforeTransfer = capturePendingTransferBalances(ACCOUNT_ID, 'ethereum', ETH.tokenId);
    expect(observe({ [ETH.tokenId]: 875n })).toEqual({ [ETH.tokenId]: 875n });

    registerPendingTransfer(
      ACCOUNT_ID, 'ethereum', { tokenId: ETH.tokenId, amount: 100n, fee: 25n }, balancesBeforeTransfer, onUpdate,
    );
    jest.advanceTimersByTime(15 * MINUTE);

    expect(onUpdate).not.toHaveBeenCalled();
    expect(observe({ [ETH.tokenId]: 875n })).toEqual({ [ETH.tokenId]: 875n });
  });

  it('keeps accounts and chains independent', () => {
    observe({ [ETH.tokenId]: 1000n });
    observe({ [ETH.tokenId]: 2000n }, 'ethereum', OTHER_ACCOUNT_ID);
    observe({ [ARBITRUM.tokenId]: 3000n }, 'arbitrum');

    send(100n, 10n);
    send(200n, 20n, ETH.tokenId, 'ethereum', OTHER_ACCOUNT_ID);
    send(300n, 30n, ARBITRUM.tokenId, 'arbitrum');

    expect(observe({ [ETH.tokenId]: 1000n })).toEqual({ [ETH.tokenId]: 890n });
    expect(observe({ [ETH.tokenId]: 2000n }, 'ethereum', OTHER_ACCOUNT_ID)).toEqual({ [ETH.tokenId]: 1780n });
    expect(observe({ [ARBITRUM.tokenId]: 3000n }, 'arbitrum')).toEqual({ [ARBITRUM.tokenId]: 2670n });
  });

  it('expires each transfer after fifteen minutes and keeps later transfers pending', () => {
    observe({ [ETH.tokenId]: 1000n, [ETH_USDT_MAINNET.tokenId]: 500n });
    send(100n, 10n);
    jest.advanceTimersByTime(MINUTE);
    send(200n, 20n);
    onUpdate.mockClear();

    jest.advanceTimersByTime(14 * MINUTE - 1);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(observe({ [ETH.tokenId]: 1000n, [ETH_USDT_MAINNET.tokenId]: 500n })).toEqual({
      [ETH.tokenId]: 670n, [ETH_USDT_MAINNET.tokenId]: 500n,
    });

    jest.advanceTimersByTime(1);
    expect(onUpdate).toHaveBeenLastCalledWith({
      type: 'updateBalances', accountId: ACCOUNT_ID, chain: 'ethereum',
      balances: { [ETH.tokenId]: 780n, [ETH_USDT_MAINNET.tokenId]: 500n },
    });
    onUpdate.mockClear();
    jest.advanceTimersByTime(MINUTE - 1);
    expect(onUpdate).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(onUpdate).toHaveBeenLastCalledWith({
      type: 'updateBalances', accountId: ACCOUNT_ID, chain: 'ethereum',
      balances: { [ETH.tokenId]: 1000n, [ETH_USDT_MAINNET.tokenId]: 500n },
    });
  });

  it('clears an account baseline and timers while preserving other accounts', () => {
    observe({ [ETH.tokenId]: 1000n });
    observe({ [ARBITRUM.tokenId]: 3000n }, 'arbitrum');
    observe({ [ETH.tokenId]: 2000n }, 'ethereum', OTHER_ACCOUNT_ID);
    send(100n, 10n);
    send(300n, 30n, ARBITRUM.tokenId, 'arbitrum');
    send(200n, 20n, ETH.tokenId, 'ethereum', OTHER_ACCOUNT_ID);

    clearPendingBalances(ACCOUNT_ID);
    onUpdate.mockClear();
    send(100n, 10n);
    jest.advanceTimersByTime(15 * MINUTE);

    expect(onUpdate.mock.calls).toEqual([[{
      type: 'updateBalances', accountId: OTHER_ACCOUNT_ID, chain: 'ethereum', balances: { [ETH.tokenId]: 2000n },
    }]]);
    expect(jest.getTimerCount()).toBe(0);
    expect(observe({ [ETH.tokenId]: 1000n })).toEqual({ [ETH.tokenId]: 1000n });
    expect(observe({ [ARBITRUM.tokenId]: 3000n }, 'arbitrum')).toEqual({ [ARBITRUM.tokenId]: 3000n });
  });

  it.each([
    ['ton', TONCOIN.tokenId],
    ['solana', SOLANA.tokenId],
  ] as const)('passes %s balances through without pending debits', (chain, tokenId) => {
    const update = { type: 'updateBalances', accountId: ACCOUNT_ID, chain, balances: { [tokenId]: 1000n } } as const;
    expect(applyPendingBalances(update)).toBe(update);

    send(100n, 10n, tokenId, chain);
    jest.advanceTimersByTime(15 * MINUTE);

    expect(applyPendingBalances(update)).toBe(update);
    expect(onUpdate).not.toHaveBeenCalled();
  });
});

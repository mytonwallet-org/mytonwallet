import type { ApiSwapBuildTransactionRequest } from '../../../api/types';
import type { GlobalState } from '../../types';
import type { SwapEstimateResult } from './swap';
import { ApiTransactionDraftError, ApiTransactionError } from '../../../api/types';
import { URANUS_PRICE_DRIFT_ERROR } from '../../../api/types/swap';
import { MintCardState, SwapErrorType, SwapInputSource, SwapState } from '../../types';

import {
  ARBITRUM_USDC_MAINNET,
  BASE,
  BASE_USDC_MAINNET,
  BITCOIN,
  BITCOINCASH,
  DOGECOIN,
  ETH_USDC_MAINNET,
  LITECOIN,
  MYCOIN_MAINNET,
  SOLANA,
  SOLANA_USDC_MAINNET,
  SOLANA_USDT_MAINNET,
  TON_USDT_MAINNET,
  TONCOIN,
  TRX,
} from '../../../config';
import { bigintMax } from '../../../util/bigint';
import * as schedulers from '../../../util/schedulers';
import { callApi } from '../../../api';
import {
  addActionHandler, getActions, getGlobal, getPromiseActions, setGlobal,
} from '../../index';
import { clearCurrentSwap, updateCurrentSwap, updateLastSwapPair } from '../../reducers';
import {
  buildSwapBuildRequest,
  estimateSwap,
  estimateSwapConcurrently,
  shouldBlockUnsupportedNearIntentsMemo,
} from './swap';

function withGaslessPreferred(global: GlobalState, isGaslessPreferred: true | undefined): GlobalState {
  return {
    ...global,
    settings: {
      ...global.settings,
      developerSettingsOverrides: { ...global.settings.developerSettingsOverrides, isGaslessPreferred },
    },
  };
}

jest.mock('../../../api', () => ({
  callApi: jest.fn(),
}));

describe('estimateSwapConcurrently', () => {
  beforeEach(() => {
    setGlobal(updateCurrentSwap(clearCurrentSwap(getGlobal()), {
      state: SwapState.Initial,
      isEstimating: false,
    }));
  });

  const estimationResultMock: SwapEstimateResult = {
    networkFee: '0.1',
    realNetworkFee: '0.05',
  };

  it.each([
    ['initial', SwapState.Initial],
    ['password', SwapState.Password],
    ['address input', SwapState.Blockchain],
  ])(
    'estimates visibly on the %p screen',
    async () => {
      const initialGlobal = updateCurrentSwap(getGlobal(), { isEstimating: true });
      setGlobal(initialGlobal);
      let estimateCallCount = 0;

      await estimateSwapConcurrently((argGlobal, shouldStop) => {
        expect(argGlobal).toEqual(getGlobal()); // The provided global should be up-to-date
        expect(getGlobal()).toEqual(initialGlobal); // The spinner should be kept
        expect(shouldStop()).toBe(false); // The `estimate` function shouldn't be asked to stop
        estimateCallCount++;
        return estimationResultMock;
      });

      expect(estimateCallCount).toBe(1);
      expect(getGlobal()).toEqual(updateCurrentSwap(initialGlobal, {
        ...estimationResultMock,
        isEstimating: false, // The spinner should disappear
      }));
    },
  );

  it('keeps the spinner, ignores the result and tells the `estimate` function to stop,'
    + ' if the form input changes during estimation', async () => {
    const input1 = {
      tokenInId: TONCOIN.tokenId,
      tokenOutId: TRX.tokenId,
      amountIn: '1',
      inputSource: SwapInputSource.In,
    } satisfies Partial<GlobalState['currentSwap']>;
    const input2 = {
      ...input1,
      tokenInId: TRX.tokenId,
      tokenOutId: TONCOIN.tokenId,
    } satisfies Partial<GlobalState['currentSwap']>;

    const initialGlobal = getGlobal();
    setGlobal(updateCurrentSwap(initialGlobal, input1));

    await estimateSwapConcurrently((_, shouldStop) => {
      setGlobal(updateCurrentSwap(getGlobal(), input2));
      expect(shouldStop()).toBe(true);
      return estimationResultMock;
    });

    expect(getGlobal()).toEqual(updateCurrentSwap(initialGlobal, {
      ...input2,
      isEstimating: true,
    }));
  });

  it('doesn\'t estimate and keeps the spinner if there is another estimation in progress', async () => {
    const initialGlobal = updateCurrentSwap(getGlobal(), { isEstimating: true });
    setGlobal(initialGlobal);

    await estimateSwapConcurrently(async () => {
      const estimateFn = jest.fn();

      await estimateSwapConcurrently(estimateFn);

      expect(estimateFn).not.toHaveBeenCalled();
      expect(getGlobal()).toEqual(initialGlobal);

      return estimationResultMock;
    });

    // The first estimation should reset the spinner (because the input hasn't changed)
    expect(getGlobal()).toEqual(updateCurrentSwap(initialGlobal, {
      ...estimationResultMock,
      isEstimating: false,
    }));
  });

  it('keeps the spinner if estimation has been rate-limited', async () => {
    const initialGlobal = updateCurrentSwap(getGlobal(), { isEstimating: true });
    setGlobal(initialGlobal);

    await estimateSwapConcurrently(() => 'rateLimited');

    expect(getGlobal()).toEqual(initialGlobal);
  });

  it('doesn\'t enable the spinner', async () => {
    const initialGlobal = getGlobal();

    await estimateSwapConcurrently((_global, shouldStop) => {
      expect(getGlobal()).toEqual(initialGlobal);
      expect(shouldStop()).toBe(false);
      return estimationResultMock;
    });

    expect(getGlobal()).toEqual(updateCurrentSwap(initialGlobal, estimationResultMock));
  });

  describe.each([
    ['password', SwapState.Password],
    ['address input', SwapState.Blockchain],
  ])('hidden estimation on the %p screen', (_stateName, state) => {
    it('doesn\'t start estimation', async () => {
      const initialGlobal = updateCurrentSwap(getGlobal(), { state });
      setGlobal(initialGlobal);
      const estimateFn = jest.fn();

      await estimateSwapConcurrently(estimateFn);

      expect(estimateFn).not.toHaveBeenCalled();
      expect(getGlobal()).toEqual(initialGlobal);
    });

    it('ignores the result and tells the `estimate` function to stop,'
      + ' if the estimation started before that screen', async () => {
      const initialGlobal = getGlobal();

      await estimateSwapConcurrently((_global, shouldStop) => {
        setGlobal(updateCurrentSwap(getGlobal(), { state }));
        expect(shouldStop()).toBe(true);
        return estimationResultMock;
      });

      expect(getGlobal()).toEqual(updateCurrentSwap(initialGlobal, { state }));
    });
  });
});

describe('shouldBlockUnsupportedNearIntentsMemo', () => {
  it('blocks Near Intents memo deposits for EVM-like source chains', () => {
    expect(shouldBlockUnsupportedNearIntentsMemo('near-intents', 'base', 'memo')).toBe(true);
    expect(shouldBlockUnsupportedNearIntentsMemo('near-intents', 'ethereum', 'memo')).toBe(true);
  });

  it('allows Near Intents memo deposits only for memo-capable wallet transfer chains', () => {
    expect(shouldBlockUnsupportedNearIntentsMemo('near-intents', 'ton', 'memo')).toBe(false);
    expect(shouldBlockUnsupportedNearIntentsMemo('near-intents', 'solana', 'memo')).toBe(false);
  });

  it('does not block memo-less Near Intents or non-Near CEX results', () => {
    expect(shouldBlockUnsupportedNearIntentsMemo('near-intents', 'base')).toBe(false);
    expect(shouldBlockUnsupportedNearIntentsMemo('changelly', 'base', 'memo')).toBe(false);
  });
});

describe('startSwap', () => {
  const ACCOUNT_ID = '0-mainnet';

  beforeEach(() => {
    const base = clearCurrentSwap(getGlobal());
    const { byTokenId } = base.tokenInfo;

    setGlobal({
      ...base,
      currentAccountId: ACCOUNT_ID,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic',
            title: 'Test',
            byChain: { ton: { address: 'UQ1' }, solana: { address: 'So1' } },
          },
        },
      },
      byAccountId: {
        [ACCOUNT_ID]: {
          balances: { byTokenId: { [TONCOIN.tokenId]: 1_000_000_000n, [TON_USDT_MAINNET.tokenId]: 50_000_000n } },
        },
      },
      tokenInfo: {
        byTokenId: {
          ...byTokenId,
          [TONCOIN.tokenId]: { ...byTokenId[TONCOIN.tokenId], priceUsd: 3 },
          [TON_USDT_MAINNET.tokenId]: { ...byTokenId[TON_USDT_MAINNET.tokenId], priceUsd: 1 },
        },
      },
    } as unknown as GlobalState);
  });

  it('sells a funded token when only the token to buy is given', async () => {
    await getPromiseActions().startSwap({ tokenOutId: TRX.tokenId });

    expect(getGlobal().currentSwap).toMatchObject({
      tokenInId: TON_USDT_MAINNET.tokenId,
      tokenOutId: TRX.tokenId,
      state: SwapState.Initial,
    });
    expect(getGlobal().currentSwap.amountIn).toBeUndefined();
    expect(getGlobal().currentSwap.amountOut).toBeUndefined();
  });

  it('pays with the default token when the account has nothing to pair with the token to buy', async () => {
    const global = getGlobal();
    setGlobal({
      ...global,
      accounts: {
        ...global.accounts!,
        byId: { [ACCOUNT_ID]: { ...global.accounts!.byId[ACCOUNT_ID], byChain: { bitcoin: { address: 'bc1' } } } },
      },
    });

    await getPromiseActions().startSwap({ tokenOutId: BITCOIN.tokenId });

    expect(getGlobal().currentSwap).toMatchObject({ tokenInId: TONCOIN.tokenId, tokenOutId: BITCOIN.tokenId });
  });

  it('keeps both tokens when both are given', async () => {
    await getPromiseActions().startSwap({ tokenInId: TONCOIN.tokenId, tokenOutId: SOLANA.tokenId });

    expect(getGlobal().currentSwap).toMatchObject({ tokenInId: TONCOIN.tokenId, tokenOutId: SOLANA.tokenId });
  });

  describe('startTokenSwap', () => {
    function rememberSwap(tokenInId: string, tokenOutId: string) {
      setGlobal(updateLastSwapPair(updateCurrentSwap(getGlobal(), { tokenInId, tokenOutId })));
    }

    it('sells a token with balance', async () => {
      await getPromiseActions().startTokenSwap({ tokenId: TONCOIN.tokenId });

      expect(getGlobal().currentSwap).toMatchObject(
        { tokenInId: TONCOIN.tokenId, tokenOutId: TON_USDT_MAINNET.tokenId },
      );
    });

    it('buys a token without balance with a funded token', async () => {
      await getPromiseActions().startTokenSwap({ tokenId: SOLANA_USDC_MAINNET.tokenId });

      expect(getGlobal().currentSwap)
        .toMatchObject({ tokenInId: TON_USDT_MAINNET.tokenId, tokenOutId: SOLANA_USDC_MAINNET.tokenId });
    });

    it('repeats the last swap made with the token', async () => {
      rememberSwap(SOLANA.tokenId, TONCOIN.tokenId);

      await getPromiseActions().startTokenSwap({ tokenId: TONCOIN.tokenId });

      expect(getGlobal().currentSwap).toMatchObject({ tokenInId: SOLANA.tokenId, tokenOutId: TONCOIN.tokenId });
    });

    it('repeats an MFA swap once it is confirmed', async () => {
      setGlobal(updateCurrentSwap(getGlobal(), {
        tokenInId: SOLANA.tokenId,
        tokenOutId: TONCOIN.tokenId,
        mfaRequestHash: 'hash',
        swapId: 'swap',
      }));
      (callApi as jest.Mock).mockImplementation((method: string) => Promise.resolve(
        method === 'fetchMfaRequest' ? { isConfirmed: true, txHash: 'tx' } : undefined,
      ));

      await (getActions().updateSwapMfaRequestStatus() as unknown as Promise<void>);
      await getPromiseActions().startTokenSwap({ tokenId: TONCOIN.tokenId });

      expect(getGlobal().currentSwap).toMatchObject({ tokenInId: SOLANA.tokenId, tokenOutId: TONCOIN.tokenId });
    });

    it('buys a token that was sold last time but has no balance now', async () => {
      rememberSwap(SOLANA_USDC_MAINNET.tokenId, SOLANA.tokenId);

      await getPromiseActions().startTokenSwap({ tokenId: SOLANA_USDC_MAINNET.tokenId });

      expect(getGlobal().currentSwap)
        .toMatchObject({ tokenInId: TON_USDT_MAINNET.tokenId, tokenOutId: SOLANA_USDC_MAINNET.tokenId });
    });
  });
});

describe('buildSwapBuildRequest', () => {
  const ACCOUNT_ADDRESS = 'UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ';

  function makeGlobal(currentSwap: Partial<GlobalState['currentSwap']>): GlobalState {
    return {
      currentAccountId: 'acc',
      accounts: { byId: { acc: { byChain: { ton: { address: ACCOUNT_ADDRESS } } } } },
      byAccountId: { acc: {} },
      swapTokenInfo: {
        byTokenId: {
          [TONCOIN.tokenId]: { tokenId: TONCOIN.tokenId, chain: 'ton', decimals: TONCOIN.decimals },
          [MYCOIN_MAINNET.tokenId]: {
            tokenId: MYCOIN_MAINNET.tokenId,
            chain: 'ton',
            decimals: MYCOIN_MAINNET.decimals,
            tokenAddress: MYCOIN_MAINNET.minterAddress,
          },
        },
      },
      currentSwap: {
        tokenInId: TONCOIN.tokenId,
        tokenOutId: MYCOIN_MAINNET.tokenId,
        amountIn: '10',
        amountOutMin: '900',
        slippage: 5,
        ...currentSwap,
      },
    } as unknown as GlobalState;
  }

  it('reports the input side when the user fixed what they pay', () => {
    const request = buildSwapBuildRequest(makeGlobal({
      inputSource: SwapInputSource.In,
      amountOut: '1000',
      quotedAmountOut: '1000',
    }));

    expect(request.swapMode).toBe('exact_in');
    expect(request.toAmount).toBe('1000');
  });

  it('keeps the selected token address separate from the backend quote fields', () => {
    const request = buildSwapBuildRequest(makeGlobal({
      amountOut: '1000',
      quotedAmountOut: '999.87',
      amountOutMin: '989.87',
      slippage: 1,
    }));

    expect(request.to).toBe(MYCOIN_MAINNET.tokenId);
    expect(request.toAmount).toBe('999.87');
    expect(request.toMinAmount).toBe('989.87');
    expect(request.slippage).toBe(1);
  });

  it('reports the output side and sends what was quoted rather than what was typed', () => {
    // The form keeps the figure the user entered while the estimate answers with what the venue
    // could reach against it. The routes in the same request were priced for the latter.
    const request = buildSwapBuildRequest(makeGlobal({
      inputSource: SwapInputSource.Out,
      amountOut: '1000',
      quotedAmountOut: '999.87',
    }));

    expect(request.swapMode).toBe('exact_out');
    expect(request.toAmount).toBe('999.87');
  });

  it('falls back to the form figure when no estimate has answered yet', () => {
    const request = buildSwapBuildRequest(makeGlobal({
      inputSource: SwapInputSource.Out,
      amountOut: '1000',
    }));

    expect(request.toAmount).toBe('1000');
  });
});

describe('estimateSwap', () => {
  const ACCOUNT_ID = '0-mainnet';
  const cexEstimate = {
    route: 'cex',
    cexLabel: 'near-intents',
    from: BASE_USDC_MAINNET.tokenId,
    fromAmount: '10',
    to: SOLANA.tokenId,
    toAmount: '0.05',
    swapFee: '0',
    fromMin: '1',
    fromMax: '1000',
  };

  /** The relayer has no price for the deposit: the wallet pays its fee in the native token */
  function mockApi(draft: unknown) {
    (callApi as jest.Mock).mockImplementation((method: string) => Promise.resolve(
      method === 'swapEstimate' ? cexEstimate : method === 'swapCexEstimateGaslessDeposit' ? undefined : draft,
    ));
  }

  const dexEstimate = {
    route: 'dex' as const,
    from: BASE.tokenId,
    to: BASE_USDC_MAINNET.tokenAddress,
    fromAmount: '300',
    toAmount: '900',
    toMinAmount: '850',
    impact: 0,
    dieselStatus: 'not-available' as const,
    networkFee: '0.001',
    realNetworkFee: '0.001',
    swapFee: '0',
    swapFeePercent: 0,
    ourFee: '0',
    ourFeePercent: 0,
  };

  function mockDexApi() {
    (callApi as jest.Mock).mockImplementation((method: string) => Promise.resolve(
      method === 'swapEstimate' ? dexEstimate : undefined,
    ));
  }

  beforeEach(() => {
    (callApi as jest.Mock).mockReset();
    const base = clearCurrentSwap(getGlobal());

    setGlobal(updateCurrentSwap({
      ...base,
      currentAccountId: ACCOUNT_ID,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic',
            title: 'Test',
            byChain: { base: { address: '0x1' }, solana: { address: 'So1' } },
          },
        },
      },
      byAccountId: {
        [ACCOUNT_ID]: { balances: { byTokenId: { [BASE_USDC_MAINNET.tokenId]: 20_000_000n, [BASE.tokenId]: 0n } } },
      },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [BASE_USDC_MAINNET.tokenId]: BASE_USDC_MAINNET, [SOLANA.tokenId]: SOLANA },
      },
    } as unknown as GlobalState, {
      state: SwapState.Initial,
      tokenInId: BASE_USDC_MAINNET.tokenId,
      tokenOutId: SOLANA.tokenId,
      amountIn: '10',
      inputSource: SwapInputSource.In,
    }));
  });

  it.each([
    ['No swap quote available', SwapErrorType.QuoteUnavailable],
    ['Swap routers are unavailable', SwapErrorType.ServiceUnavailable],
    ['Insufficient liquidity', SwapErrorType.NotEnoughLiquidity],
    ['fromAmount is required for ethereum swaps (only ExactIn is supported)', SwapErrorType.QuoteUnavailable],
    ['Near Intents quote failed', SwapErrorType.QuoteUnavailable],
    ['Invalid value', SwapErrorType.QuoteUnavailable],
  ])('preserves the meaning of a failed quote: %s', async (error, errorType) => {
    (callApi as jest.Mock).mockResolvedValue({ error });

    const result = await estimateSwap(getGlobal(), () => false);

    expect(result).toMatchObject({ errorType });
  });

  it('remembers the slippage a cross-chain quote inside the wallet was priced with', async () => {
    setGlobal(updateCurrentSwap(getGlobal(), { slippage: 3.5 }));
    mockApi(undefined);

    const result = await estimateSwap(getGlobal(), () => false);

    expect(callApi).toHaveBeenCalledWith('swapEstimate', ACCOUNT_ID, expect.objectContaining({ slippage: 3.5 }));
    expect(result).toMatchObject({ route: 'cex', currentCexQuoteSlippage: 3.5 });
  });

  it('remembers that a quote to an external address was priced without slippage', async () => {
    const global = getGlobal();
    setGlobal(updateCurrentSwap({
      ...global,
      accounts: {
        ...global.accounts,
        byId: { [ACCOUNT_ID]: { ...global.accounts!.byId[ACCOUNT_ID], byChain: { base: { address: '0x1' } } } },
      },
    }, { slippage: 3.5, toAddress: 'So1external' }));
    mockApi(undefined);

    const result = await estimateSwap(getGlobal(), () => false);

    expect((callApi as jest.Mock).mock.calls.find(([method]) => method === 'swapEstimate')![2])
      .not.toHaveProperty('slippage');
    expect(result).toMatchObject({ route: 'cex' });
    expect(result).toHaveProperty('currentCexQuoteSlippage', undefined);
  });

  it('calls a quote unexpected only when no answer came back', async () => {
    (callApi as jest.Mock).mockResolvedValue(undefined);

    const result = await estimateSwap(getGlobal(), () => false);

    expect(result).toMatchObject({ errorType: SwapErrorType.UnexpectedError });
  });

  it.each([DOGECOIN, BITCOIN, LITECOIN, BITCOINCASH, TONCOIN, SOLANA, TRX])(
    'prices native $tokenId Max against the full balance and ordinary swaps against their amount',
    async (token) => {
      const balance = 300n * 10n ** BigInt(token.decimals);
      const base = getGlobal();
      setGlobal(updateCurrentSwap({
        ...base,
        accounts: {
          ...base.accounts,
          byId: {
            [ACCOUNT_ID]: {
              type: 'mnemonic', title: 'Test',
              byChain: { [token.chain]: { address: 'source' }, base: { address: '0x1' } },
            },
          },
        },
        byAccountId: { [ACCOUNT_ID]: { balances: { byTokenId: { [token.tokenId]: balance } } } },
        swapTokenInfo: {
          ...base.swapTokenInfo,
          byTokenId: { [token.tokenId]: token, [BASE_USDC_MAINNET.tokenId]: BASE_USDC_MAINNET },
        },
      } as unknown as GlobalState, {
        tokenInId: token.tokenId, tokenOutId: BASE_USDC_MAINNET.tokenId, amountIn: '299', isMaxAmount: true,
      }));
      mockApi({ explainedFee: { fullFee: { nativeSum: 488_000n }, realFee: { nativeSum: 488_000n } } });
      await estimateSwap(getGlobal(), () => false);
      expect(callApi).toHaveBeenCalledWith('checkTransactionDraft', token.chain, expect.objectContaining({
        amount: balance,
      }));
      (callApi as jest.Mock).mockClear();
      setGlobal(updateCurrentSwap(getGlobal(), { isMaxAmount: false, amountIn: '10' }));
      await estimateSwap(getGlobal(), () => false);
      expect(callApi).toHaveBeenCalledWith('checkTransactionDraft', token.chain, expect.objectContaining({
        amount: 10n * 10n ** BigInt(token.decimals),
      }));
    },
  );

  function setSolanaUsdcSwap(solBalance: bigint) {
    const base = getGlobal();
    setGlobal(updateCurrentSwap({
      ...base,
      byAccountId: {
        [ACCOUNT_ID]: {
          balances: { byTokenId: { [SOLANA_USDC_MAINNET.tokenId]: 356_218_776n, [SOLANA.tokenId]: solBalance } },
        },
      },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: {
          [SOLANA_USDC_MAINNET.tokenId]: SOLANA_USDC_MAINNET,
          [SOLANA_USDT_MAINNET.tokenId]: SOLANA_USDT_MAINNET,
        },
      },
    } as unknown as GlobalState, {
      tokenInId: SOLANA_USDC_MAINNET.tokenId,
      tokenOutId: SOLANA_USDT_MAINNET.tokenId,
      amountIn: '356.218776',
      isMaxAmount: true,
    }));
    (callApi as jest.Mock).mockImplementation((
      method: string, _: string, options?: { amount?: bigint },
    ) => {
      if (method === 'swapEstimate') {
        return Promise.resolve({
          ...cexEstimate,
          cexLabel: 'changelly',
          from: SOLANA_USDC_MAINNET.tokenId,
          to: SOLANA_USDT_MAINNET.tokenId,
          fromAmount: '356.218776',
          toAmount: '356.218776',
        });
      }
      // The transfer costs 0.005 SOL; the relayer charges 1% of the moved amount and no less than 0.35 USDC
      const relayerFee = bigintMax((options?.amount ?? 0n) / 100n, 350_000n);
      return Promise.resolve(method === 'swapCexEstimateGaslessDeposit'
        // The SDK reserves a fifth more, rounded up to a whole token unit
        ? { status: 'available', amount: relayerFee, feeCap: (relayerFee * 120n + 99n) / 100n }
        : { explainedFee: { fullFee: { nativeSum: 5_000_000n }, realFee: { nativeSum: 5_000_000n } } });
    });
  }

  it('lets the relayer pay a Solana deposit fee in the token and leaves room for it under Max', async () => {
    setSolanaUsdcSwap(0n);

    const result = await estimateSwap(getGlobal(), () => false);

    // 1% of the 356.218776 USDC balance quoted, a fifth more reserved for the quote to move before the deposit is sent
    expect(result).toMatchObject({
      route: 'cex',
      networkFee: '0.005',
      dieselStatus: 'available',
      dieselFee: '4.274625',
      amountIn: '351.944151',
    });
  });

  it('prices the relayer fee of a Solana deposit on the amount being swapped', async () => {
    setSolanaUsdcSwap(0n);
    setGlobal(updateCurrentSwap(getGlobal(), { isMaxAmount: false, amountIn: '100' }));

    const result = await estimateSwap(getGlobal(), () => false);

    expect(callApi).toHaveBeenCalledWith('swapCexEstimateGaslessDeposit', 'solana', {
      accountId: ACCOUNT_ID,
      tokenAddress: SOLANA_USDC_MAINNET.tokenAddress,
      amount: 100_000_000n,
    });
    expect(result).toMatchObject({ dieselStatus: 'available', dieselFee: '1.2' });
  });

  it('keeps a Solana deposit on SOL when the wallet can pay the fee', async () => {
    setSolanaUsdcSwap(5_000_000n);

    const result = await estimateSwap(getGlobal(), () => false);

    expect(callApi).not.toHaveBeenCalledWith('swapCexEstimateGaslessDeposit', 'solana', expect.anything());
    expect(result).toMatchObject({ dieselStatus: 'not-available', amountIn: '356.218776' });
  });

  describe('when the developer prefers gasless', () => {
    afterEach(() => setGlobal(withGaslessPreferred(getGlobal(), undefined)));

    it('asks the relayer for a deposit even with SOL for its fee', async () => {
      setSolanaUsdcSwap(5_000_000n);
      setGlobal(withGaslessPreferred(getGlobal(), true));

      const result = await estimateSwap(getGlobal(), () => false);

      expect(callApi).toHaveBeenCalledWith('swapCexEstimateGaslessDeposit', 'solana', expect.objectContaining({
        isGaslessPreferred: true,
      }));
      // 1% of the 356.218776 USDC balance quoted, a fifth more reserved
      expect(result).toMatchObject({ dieselStatus: 'available', dieselFee: '4.274625' });
    });
  });

  function setDepositWithoutNativeToken(
    token: typeof TON_USDT_MAINNET | typeof BASE_USDC_MAINNET,
    nativeToken: typeof TONCOIN | typeof BASE,
    diesel: { status: string; amount: bigint; feeCap: bigint },
  ) {
    const base = getGlobal();
    setGlobal(updateCurrentSwap({
      ...base,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic',
            title: 'Test',
            byChain: { [token.chain]: { address: 'Address1' }, solana: { address: 'So1' } },
          },
        },
      },
      byAccountId: {
        [ACCOUNT_ID]: { balances: { byTokenId: { [token.tokenId]: 20_000_000n, [nativeToken.tokenId]: 0n } } },
      },
      swapTokenInfo: { ...base.swapTokenInfo, byTokenId: { [token.tokenId]: token, [SOLANA.tokenId]: SOLANA } },
    } as unknown as GlobalState, { tokenInId: token.tokenId, tokenOutId: SOLANA.tokenId, amountIn: '10' }));
    (callApi as jest.Mock).mockImplementation((method: string) => {
      if (method === 'swapEstimate') return Promise.resolve({ ...cexEstimate, from: token.tokenId });

      return Promise.resolve(method === 'swapCexEstimateGaslessDeposit'
        ? diesel
        : { explainedFee: { fullFee: { nativeSum: 50_000_000n }, realFee: { nativeSum: 50_000_000n } } });
    });
  }

  it.each([
    ['TON', TON_USDT_MAINNET, TONCOIN],
    ['Base', BASE_USDC_MAINNET, BASE],
  ] as const)('lets a diesel pay a %s deposit fee in the token', async (_, token, nativeToken) => {
    setDepositWithoutNativeToken(token, nativeToken, { status: 'available', amount: 150_000n, feeCap: 180_000n });

    const result = await estimateSwap(getGlobal(), () => false);

    expect(callApi).toHaveBeenCalledWith('swapCexEstimateGaslessDeposit', token.chain, expect.objectContaining({
      tokenAddress: token.tokenAddress,
    }));
    // 0.15 quoted, 0.18 reserved for the quote to move before the deposit is sent
    expect(result).toMatchObject({ route: 'cex', dieselStatus: 'available', dieselFee: '0.18' });
  });

  it('prices on-chain native Max via swapEstimate and ordinary swaps against their amount', async () => {
    const token = BASE;
    const balance = 300n * 10n ** BigInt(token.decimals);
    const base = getGlobal();
    setGlobal(updateCurrentSwap({
      ...base,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic', title: 'Test',
            byChain: { [token.chain]: { address: '0x1' } },
          },
        },
      },
      byAccountId: { [ACCOUNT_ID]: { balances: { byTokenId: { [token.tokenId]: balance } } } },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [token.tokenId]: token, [BASE_USDC_MAINNET.tokenId]: BASE_USDC_MAINNET },
      },
    } as unknown as GlobalState, {
      tokenInId: token.tokenId, tokenOutId: BASE_USDC_MAINNET.tokenId, amountIn: '299', isMaxAmount: true,
    }));
    mockDexApi();
    await estimateSwap(getGlobal(), () => false);
    expect(callApi).toHaveBeenCalledWith('swapEstimate', ACCOUNT_ID, expect.objectContaining({
      fromAmount: '300',
      isFromAmountMax: true,
    }));
    expect(callApi).not.toHaveBeenCalledWith('checkTransactionDraft', expect.anything(), expect.anything());
    (callApi as jest.Mock).mockClear();
    setGlobal(updateCurrentSwap(getGlobal(), { isMaxAmount: false, amountIn: '10' }));
    await estimateSwap(getGlobal(), () => false);
    expect(callApi).toHaveBeenCalledWith('swapEstimate', ACCOUNT_ID, expect.objectContaining({
      fromAmount: '10',
      isFromAmountMax: false,
    }));
  });

  it.each([
    { type: 'oneToOne', minimumAmount: '30' },
    { type: 'oneToOneOffer', title: '1:1', description: 'At par' },
    { type: 'oneToOneUnavailable', title: 'Market rate', description: 'Try again later' },
    { type: 'betterRate', additionalAmount: '0.01', symbol: 'ETH' },
    { type: 'betterRateMinimum', minimumAmount: '30', symbol: 'ETH' },
  ] as const)('keeps a $type hint on its selected quote and clears it on the next quote without one', async (hint) => {
    const selected = { ...dexEstimate, dexRouterLabel: 'lifi', toAmount: '9.5', networkFee: '0.0001' };
    (callApi as jest.Mock).mockResolvedValueOnce({ ...selected, hint }).mockResolvedValueOnce(dexEstimate);

    const result = await estimateSwap(getGlobal(), () => false);
    expect(result).toMatchObject({
      route: 'dex', dexRouterLabel: 'lifi', quotedAmountOut: '9.5', networkFee: '0.0001',
      errorType: undefined, swapQuoteHint: hint,
    });
    setGlobal(updateCurrentSwap(getGlobal(), { swapQuoteHint: hint }));
    expect(await estimateSwap(getGlobal(), () => false)).toMatchObject({ swapQuoteHint: undefined });
  });

  it('takes the diesel of an EVM quote when the wallet cannot pay the quoted native fee', async () => {
    const base = getGlobal();
    setGlobal(updateCurrentSwap({
      ...base,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic', title: 'Test',
            byChain: { base: { address: '0x1' } },
          },
        },
      },
      byAccountId: {
        [ACCOUNT_ID]: {
          balances: { byTokenId: { [BASE_USDC_MAINNET.tokenId]: 10_000_000n, [BASE.tokenId]: 0n } },
        },
      },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [BASE_USDC_MAINNET.tokenId]: BASE_USDC_MAINNET, [BASE.tokenId]: BASE },
      },
    } as unknown as GlobalState, {
      tokenInId: BASE_USDC_MAINNET.tokenId,
      tokenOutId: BASE.tokenId,
      amountIn: '1',
      networkFee: '0.001',
      inputSource: SwapInputSource.In,
    }));
    (callApi as jest.Mock).mockImplementation((method: string) => Promise.resolve(
      method === 'swapEstimate' ? { ...dexEstimate, dieselStatus: 'available', dieselFee: '0.015582' } : undefined,
    ));

    const result = await estimateSwap(getGlobal(), () => false);

    expect(callApi).toHaveBeenCalledWith('swapEstimate', ACCOUNT_ID, expect.objectContaining({
      shouldTryDiesel: true,
      nativeBalance: '0',
    }));
    expect(result).toMatchObject({ dieselStatus: 'available', dieselFee: '0.015582' });
  });

  it('leaves the gasless diesel of an EVM Max quote in the wallet', async () => {
    const balance = 10_000_000n;
    const base = getGlobal();
    setGlobal(updateCurrentSwap({
      ...base,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic', title: 'Test',
            byChain: { base: { address: '0x1' } },
          },
        },
      },
      byAccountId: {
        [ACCOUNT_ID]: {
          balances: { byTokenId: { [BASE_USDC_MAINNET.tokenId]: balance, [BASE.tokenId]: 0n } },
        },
      },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [BASE_USDC_MAINNET.tokenId]: BASE_USDC_MAINNET, [BASE.tokenId]: BASE },
      },
    } as unknown as GlobalState, {
      tokenInId: BASE_USDC_MAINNET.tokenId,
      tokenOutId: BASE.tokenId,
      amountIn: '10',
      networkFee: '0.001',
      inputSource: SwapInputSource.In,
      isMaxAmount: true,
    }));
    (callApi as jest.Mock).mockImplementation((method: string) => Promise.resolve(
      method === 'swapEstimate'
        ? {
          ...dexEstimate,
          fromAmount: '10',
          dieselStatus: 'available',
          dieselFee: '0.015582',
        }
        : undefined,
    ));

    const result = await estimateSwap(getGlobal(), () => false);

    expect(callApi).toHaveBeenCalledWith('swapEstimate', ACCOUNT_ID, expect.objectContaining({
      fromAmount: '10',
      isFromAmountMax: true,
      shouldTryDiesel: true,
    }));
    expect(result).toMatchObject({
      amountIn: '9.984418',
      maxAmountFromBackend: '10',
      dieselFee: '0.015582',
    });
  });

  it('keeps an EVM swap gasfull when the native balance covers the quoted fee', async () => {
    const base = getGlobal();
    setGlobal(updateCurrentSwap({
      ...base,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic', title: 'Test',
            byChain: { base: { address: '0x1' } },
          },
        },
      },
      byAccountId: {
        [ACCOUNT_ID]: {
          balances: { byTokenId: { [BASE_USDC_MAINNET.tokenId]: 10_000_000n, [BASE.tokenId]: 10n ** 18n } },
        },
      },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [BASE_USDC_MAINNET.tokenId]: BASE_USDC_MAINNET, [BASE.tokenId]: BASE },
      },
    } as unknown as GlobalState, {
      tokenInId: BASE_USDC_MAINNET.tokenId,
      tokenOutId: BASE.tokenId,
      amountIn: '1',
      networkFee: '0.001',
      inputSource: SwapInputSource.In,
    }));
    mockDexApi();

    const result = await estimateSwap(getGlobal(), () => false);

    expect(callApi).toHaveBeenCalledWith('swapEstimate', ACCOUNT_ID, expect.objectContaining({
      shouldTryDiesel: false,
      nativeBalance: '1',
    }));
    expect(result).toMatchObject({ dieselStatus: 'not-available' });
  });

  it('accepts a CEX quote for a same-chain pair', async () => {
    const tokenIn = BASE;
    const tokenOut = BASE_USDC_MAINNET;
    const address = '0x1';
    const base = getGlobal();
    setGlobal(updateCurrentSwap({
      ...base,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic', title: 'Test',
            byChain: { [tokenIn.chain]: { address } },
          },
        },
      },
      byAccountId: {
        [ACCOUNT_ID]: { balances: { byTokenId: { [tokenIn.tokenId]: 300n * 10n ** BigInt(tokenIn.decimals) } } },
      },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [tokenIn.tokenId]: tokenIn, [tokenOut.tokenId]: tokenOut },
      },
    } as unknown as GlobalState, {
      tokenInId: tokenIn.tokenId,
      tokenOutId: tokenOut.tokenId,
      amountIn: '10',
      inputSource: SwapInputSource.In,
    }));
    (callApi as jest.Mock).mockImplementation((method: string) => Promise.resolve(
      method === 'swapEstimate'
        ? {
          ...cexEstimate,
          hint: { type: 'oneToOneUnavailable', title: 'Market rate', description: 'Try again later' },
          from: tokenIn.tokenId,
          to: tokenOut.tokenAddress,
          fromAmount: '10',
          toAmount: '9',
        }
        : {
          explainedFee: {
            fullFee: { nativeSum: 500_000_000_000_000n },
            realFee: { nativeSum: 400_000_000_000_000n },
          },
        },
    ));

    const result = await estimateSwap(getGlobal(), () => false);

    expect(result).toMatchObject({ swapQuoteHint: { type: 'oneToOneUnavailable', title: 'Market rate' } });
    expect(callApi).toHaveBeenCalledWith('swapEstimate', ACCOUNT_ID, expect.objectContaining({
      fromAddress: address,
      toAddress: address,
    }));
    expect(result).toMatchObject({
      route: 'cex',
      currentCexLabel: 'near-intents',
      errorType: undefined,
      amountOut: '9',
      dexRouterLabel: undefined,
      priceImpact: 0,
    });
  });

  it('accepts a LI.FI DEX estimate for an internal EVM cross-chain route', async () => {
    const base = getGlobal();
    setGlobal(updateCurrentSwap({
      ...base,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic',
            title: 'Test',
            byChain: {
              ethereum: { address: '0xSource' },
              arbitrum: { address: '0xDestination' },
              ton: { address: 'ton-history' },
            },
          },
        },
      },
      byAccountId: {
        [ACCOUNT_ID]: { balances: { byTokenId: { [ETH_USDC_MAINNET.tokenId]: 20_000_000n } } },
      },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: {
          [ETH_USDC_MAINNET.tokenId]: ETH_USDC_MAINNET,
          [ARBITRUM_USDC_MAINNET.tokenId]: ARBITRUM_USDC_MAINNET,
        },
      },
    } as unknown as GlobalState, {
      tokenInId: ETH_USDC_MAINNET.tokenId,
      tokenOutId: ARBITRUM_USDC_MAINNET.tokenId,
      amountIn: '10',
      inputSource: SwapInputSource.In,
    }));
    (callApi as jest.Mock).mockImplementation((method: string) => Promise.resolve(
      method === 'swapEstimate'
        ? {
          ...dexEstimate,
          from: ETH_USDC_MAINNET.tokenId,
          to: ARBITRUM_USDC_MAINNET.tokenId,
          fromAmount: '10',
          toAmount: '9.9',
          toMinAmount: '9.4',
          dexRouterLabel: 'lifi',
          needsBatch: false,
        }
        : undefined,
    ));

    const result = await estimateSwap(getGlobal(), () => false);

    expect(callApi).toHaveBeenCalledWith('swapEstimate', ACCOUNT_ID, expect.objectContaining({
      from: ETH_USDC_MAINNET.tokenId,
      to: ARBITRUM_USDC_MAINNET.tokenId,
      fromAddress: '0xSource',
      toAddress: '0xDestination',
    }));
    expect((callApi as jest.Mock).mock.calls[0][2]).not.toHaveProperty('nativeBalance');
    expect(result).toMatchObject({
      route: 'dex',
      amountOut: '9.9',
      dexRouterLabel: 'lifi',
      needsBatch: false,
      errorType: undefined,
    });
  });

  it('keeps the external deposit estimate on Changelly without a wallet balance', async () => {
    const global = getGlobal();
    const account = global.accounts?.byId[ACCOUNT_ID];
    if (!account) throw new Error('Expected a test account');
    const { solana } = account.byChain;
    mockApi(undefined);
    await estimateSwap({
      ...global, accounts: { ...global.accounts, byId: { [ACCOUNT_ID]: { ...account, byChain: { solana } } } },
    }, () => false);

    expect(callApi).toHaveBeenCalledWith('swapEstimate', ACCOUNT_ID, expect.objectContaining({
      fromAddress: undefined, toAddress: 'So1', cexLabel: 'changelly',
    }));
    expect((callApi as jest.Mock).mock.calls[0][2]).not.toHaveProperty('nativeBalance');
  });

  it.each([2.41, -1])('keeps a price impact of %p as reported', async (impact) => {
    const base = getGlobal();
    setGlobal(updateCurrentSwap({
      ...base,
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [BASE.tokenId]: BASE, [BASE_USDC_MAINNET.tokenId]: BASE_USDC_MAINNET },
      },
    } as unknown as GlobalState, { tokenInId: BASE.tokenId, tokenOutId: BASE_USDC_MAINNET.tokenId }));
    (callApi as jest.Mock).mockImplementation((method: string) => Promise.resolve(
      method === 'swapEstimate' ? { ...dexEstimate, impact } : undefined,
    ));

    const result = await estimateSwap(getGlobal(), () => false);

    expect(result).toMatchObject({ priceImpact: impact });
  });

  it('blocks the swap when the source chain cannot price the transfer', async () => {
    mockApi(undefined);

    const result = await estimateSwap(getGlobal(), () => false);

    expect(result).toMatchObject({ errorType: SwapErrorType.UnexpectedError, amountOut: '0.05' });
  });

  it('keeps the swap submittable with the fee once the source chain prices the transfer', async () => {
    mockApi({
      explainedFee: {
        fullFee: { nativeSum: 500_000_000_000_000n },
        realFee: { nativeSum: 400_000_000_000_000n },
      },
    });

    const result = await estimateSwap(getGlobal(), () => false);

    expect(result).toMatchObject({ errorType: undefined, networkFee: '0.0005', realNetworkFee: '0.0004' });
  });
});

describe('submitSwap Uranus price drift', () => {
  const accountId = '0-mainnet';
  const master = 'EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT';
  const outputToken = { ...TON_USDT_MAINNET, tokenId: `ton:${master}`, tokenAddress: master };
  const releaseEnclaveSession = jest.fn();
  const showError = jest.fn();
  addActionHandler('releaseEnclaveSession', releaseEnclaveSession);
  addActionHandler('showError', showError);

  beforeEach(() => {
    jest.clearAllMocks();
    const base = clearCurrentSwap(getGlobal());
    setGlobal(updateCurrentSwap({
      ...base,
      currentAccountId: accountId,
      accounts: {
        ...base.accounts,
        byId: {
          [accountId]: { type: 'mnemonic', title: 'Test', byChain: { ton: { address: 'UQowner' } } },
        },
      },
      byAccountId: { [accountId]: { balances: { byTokenId: { [TONCOIN.tokenId]: 5_000_000_000n } } } },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [TONCOIN.tokenId]: TONCOIN, [outputToken.tokenId]: outputToken },
      },
    } as unknown as GlobalState, {
      state: SwapState.Password,
      swapId: 'confirmed-swap',
      tokenInId: TONCOIN.tokenId,
      tokenOutId: outputToken.tokenId,
      inputSource: SwapInputSource.In,
      amountIn: '1', amountOut: '100', quotedAmountOut: '100', amountOutMin: '99',
      slippage: 1, route: 'dex', dexLabel: 'dedust',
      networkFee: '0.05', realNetworkFee: '0.04', swapFee: '0', ourFee: '0',
    }, true));
  });

  function mockCalls(options: {
    quoteFrom?: string;
    quoteTo?: string;
    quoteMin?: string;
    quoteOut?: string;
    quoteInput?: string;
    fee?: string;
    ourFee?: string;
    secondBuild?: 'drift' | 'error';
    firstBuild?: 'success';
    onSecondBuild?: () => void;
  } = {}) {
    const builds: ApiSwapBuildTransactionRequest[] = [];
    let submits = 0;
    (callApi as jest.Mock).mockImplementation((method: string, ...args: unknown[]) => {
      if (method === 'swapBuildTransfer') {
        builds.push(args[2] as ApiSwapBuildTransactionRequest);
        if ((builds.length === 1 && options.firstBuild !== 'success') || options.secondBuild === 'drift') {
          return { error: URANUS_PRICE_DRIFT_ERROR };
        }
        options.onSecondBuild?.();
        return options.secondBuild === 'error'
          ? { error: 'validation failed' }
          : { id: 'built-once', chain: 'ton', transfers: [{ toAddress: master }] };
      }
      if (method === 'swapEstimate') {
        return {
          route: 'dex', from: options.quoteFrom ?? 'TON', to: options.quoteTo ?? master,
          fromAmount: options.quoteInput ?? getGlobal().currentSwap.amountIn,
          toAmount: options.quoteOut ?? '110', toMinAmount: options.quoteMin ?? '108',
          impact: 0, dexLabel: 'dedust', dieselStatus: 'not-available',
          networkFee: options.fee ?? '0.05', realNetworkFee: '0.04',
          swapFee: '0', swapFeePercent: 0, ourFee: options.ourFee ?? '0', ourFeePercent: 0,
        };
      }
      if (method === 'swapSubmit') {
        submits++;
        return { swapId: 'built-once', activityId: 'signed-boc' };
      }
      return undefined;
    });
    return {
      builds,
      get submits() {
        return submits;
      },
    };
  }

  async function submit() {
    await (getActions().submitSwap({ enclaveToken: 'test-session' }) as unknown as Promise<void>);
  }

  it('requotes once after a favorable move and submits only the fully rebuilt transfer', async () => {
    const calls = mockCalls();
    await submit();
    expect(calls.builds).toHaveLength(2);
    expect(calls.builds[1]).toMatchObject({
      to: `ton:${master}`, fromAmount: '1', fromAddress: 'UQowner', toAmount: '110', toMinAmount: '108',
      networkFee: '0.04',
    });
    expect(calls.submits).toBe(1);
    expect(getGlobal().currentSwap.state).toBe(SwapState.Complete);
  });

  it('keeps a zero fee across the retry and accepts a fee discount to zero', async () => {
    const zeroFee = mockCalls();
    await submit();
    expect(zeroFee.builds.map(({ ourFee }) => ourFee)).toEqual(['0', '0']);
    expect(zeroFee.submits).toBe(1);

    setGlobal(updateCurrentSwap(getGlobal(), {
      state: SwapState.Password, swapId: 'confirmed-swap', ourFee: '0.00875',
    }, true));
    const discounted = mockCalls({ ourFee: '0' });
    await submit();
    expect(discounted.builds.map(({ ourFee }) => ourFee)).toEqual(['0.00875', '0']);
    expect(discounted.submits).toBe(1);
  });

  it('returns a newly positive fee to confirmation after a zero-fee quote', async () => {
    const calls = mockCalls({ ourFee: '0.004375' });
    await submit();
    expect(calls.builds).toHaveLength(1);
    expect(calls.submits).toBe(0);
    expect(getGlobal().currentSwap.state).toBe(SwapState.Initial);
  });

  it('stops after a second price-bound mismatch without submitting or charging twice', async () => {
    const calls = mockCalls({ secondBuild: 'drift' });
    await submit();
    expect(calls.builds).toHaveLength(2);
    expect(calls.submits).toBe(0);
    expect(getGlobal().currentSwap.state).toBe(SwapState.Initial);
  });

  it('does not submit a rejected rebuilt transfer', async () => {
    const calls = mockCalls({ secondBuild: 'error' });
    await submit();
    expect(calls.builds).toHaveLength(2);
    expect(calls.submits).toBe(0);
  });

  it('does not auto-submit a worsened or poisoned quote', async () => {
    const calls = mockCalls({ quoteOut: '10', quoteMin: '1' });
    await submit();
    expect(calls.builds).toHaveLength(1);
    expect(calls.submits).toBe(0);
    expect(getGlobal().currentSwap.state).toBe(SwapState.Initial);
  });

  it('returns changed fee or input to confirmation before rebuilding', async () => {
    const calls = mockCalls({ fee: '0.06', quoteInput: '0.9' });
    await submit();
    expect(calls.builds).toHaveLength(1);
    expect(calls.submits).toBe(0);
    expect(getGlobal().currentSwap.state).toBe(SwapState.Initial);
  });

  it('preserves the resolved MAX input through one retry', async () => {
    setGlobal(updateCurrentSwap(getGlobal(), {
      amountIn: '4.17', isMaxAmount: true,
    }, true));
    const calls = mockCalls({ quoteInput: '4.17' });
    await submit();
    expect(calls.builds.map(({ fromAmount }) => fromAmount)).toEqual(['4.17', '4.17']);
    expect(calls.submits).toBe(1);
  });

  it('requotes a direct Uranus sell once without changing the selected master or gross input', async () => {
    setGlobal(updateCurrentSwap(getGlobal(), {
      tokenInId: outputToken.tokenId, tokenOutId: TONCOIN.tokenId,
      amountIn: '1', amountOut: '0.0074', quotedAmountOut: '0.0074', amountOutMin: '0.0073',
      ourFee: '0.00875', networkFee: '0.1', realNetworkFee: '0.09',
    }, true));
    const calls = mockCalls({
      quoteFrom: master, quoteTo: 'TON', quoteOut: '0.008', quoteMin: '0.0078',
      ourFee: '0.00875', fee: '0.1',
    });
    await submit();
    expect(calls.builds).toHaveLength(2);
    expect(calls.builds.map(({ from, to, fromAmount, ourFee }) => ({ from, to, fromAmount, ourFee })))
      .toEqual([
        { from: `ton:${master}`, to: 'ton:native', fromAmount: '1', ourFee: '0.00875' },
        { from: `ton:${master}`, to: 'ton:native', fromAmount: '1', ourFee: '0.00875' },
      ]);
    expect(calls.submits).toBe(1);
  });

  it('does not submit when the selected swap changes while rebuilding', async () => {
    const calls = mockCalls({ onSecondBuild: () => {
      setGlobal(updateCurrentSwap(getGlobal(), { state: SwapState.Initial }, true));
    } });
    await submit();
    expect(calls.builds).toHaveLength(2);
    expect(calls.submits).toBe(0);
  });

  it('keeps an ordinary successful DEX build on the single-build path', async () => {
    const calls = mockCalls({ firstBuild: 'success' });
    await submit();
    expect(calls.builds).toHaveLength(1);
    expect(calls.submits).toBe(1);
    expect((callApi as jest.Mock).mock.calls.map(([method]) => method)).not.toContain('swapEstimate');
  });
});

describe('submitSwap native fee shortage', () => {
  type SwapToken = { tokenId: string; chain: string };
  const accountId = '0-mainnet';
  const showError = jest.fn();
  const showDialog = jest.fn();
  addActionHandler('releaseEnclaveSession', jest.fn());
  addActionHandler('showError', showError);
  addActionHandler('showDialog', showDialog);

  function setUp(tokenIn: SwapToken, tokenOut: SwapToken, swap: Partial<GlobalState['currentSwap']> = {}) {
    jest.clearAllMocks();
    const base = clearCurrentSwap(getGlobal());
    setGlobal(updateCurrentSwap({
      ...base,
      currentAccountId: accountId,
      accounts: {
        ...base.accounts,
        byId: {
          [accountId]: {
            type: 'mnemonic', title: 'Test', byChain: { base: { address: '0x1' }, ton: { address: 'UQowner' } },
          },
        },
      },
      byAccountId: { [accountId]: { balances: { byTokenId: { [BASE.tokenId]: 11_490_000_000_000n } } } },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [tokenIn.tokenId]: tokenIn, [tokenOut.tokenId]: tokenOut },
      },
    } as unknown as GlobalState, {
      state: SwapState.Password,
      swapId: 'confirmed-swap',
      tokenInId: tokenIn.tokenId,
      tokenOutId: tokenOut.tokenId,
      inputSource: SwapInputSource.In,
      amountIn: '1', amountOut: '100', quotedAmountOut: '100', amountOutMin: '99',
      slippage: 1, route: 'dex', dexRouterLabel: 'uniswap',
      networkFee: '0.0000072', realNetworkFee: '0.0000072', swapFee: '0', ourFee: '0',
      dieselStatus: 'not-available',
      ...swap,
    }, true));
    (callApi as jest.Mock).mockImplementation((method: string) => (
      method === 'swapBuildTransfer' ? { error: ApiTransactionError.InsufficientBalance } : undefined
    ));
  }

  async function submit() {
    await (getActions().submitSwap({ enclaveToken: 'test-session' }) as unknown as Promise<void>);
  }

  it('names the native coin when an EVM swap is refused for the fee of its batch', async () => {
    setUp(BASE_USDC_MAINNET, BASE);
    await submit();

    expect(showDialog).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      message: '$dapp_insufficient_network_fee_warning',
      entities: { token: 'ETH' },
    });
    expect(showError).not.toHaveBeenCalled();
    expect(getGlobal().currentSwap).toMatchObject({ state: SwapState.Password, isLoading: undefined });
    expect((callApi as jest.Mock).mock.calls.map(([method]) => method)).not.toContain('swapSubmit');
  });

  it('names the native coin when the batch is refused for its fee at sending', async () => {
    setUp(BASE_USDC_MAINNET, BASE);
    (callApi as jest.Mock).mockImplementation((method: string) => {
      if (method === 'swapBuildTransfer') return { id: 'built', chain: 'base', transfers: [], needsBatch: true };
      if (method === 'swapSubmit') return { error: ApiTransactionError.InsufficientBalance };
      return undefined;
    });
    await submit();

    expect((callApi as jest.Mock).mock.calls.map(([method]) => method)).toContain('swapSubmit');
    expect(showDialog).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      message: '$dapp_insufficient_network_fee_warning',
      entities: { token: 'ETH' },
    });
    expect(showError).not.toHaveBeenCalled();
  });

  it('keeps the plain message when the fee of an EVM swap is paid in the sold token', async () => {
    setUp(BASE_USDC_MAINNET, BASE, {
      networkFee: '0.0000516', dieselStatus: 'available', dieselFee: '0.1',
    });
    await submit();

    expect(showDialog).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), { error: ApiTransactionError.InsufficientBalance },
    );
  });

  it('keeps the plain message outside EVM chains', async () => {
    setUp(TON_USDT_MAINNET, TONCOIN, { dexLabel: 'dedust', dexRouterLabel: undefined });
    await submit();

    expect(showDialog).not.toHaveBeenCalled();
    expect(showError).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), { error: ApiTransactionError.InsufficientBalance },
    );
  });
});

describe('submitSwapCex', () => {
  const ACCOUNT_ID = '0-mainnet';
  const SWAP_ID = 'cex-swap';
  const MFA_REQUEST_HASH = 'mfa-request';
  const ENCLAVE_TOKEN = 'enclave-token';

  // The real handlers live in action modules this test does not load
  const releaseEnclaveSession = jest.fn();
  const showError = jest.fn();
  addActionHandler('releaseEnclaveSession', releaseEnclaveSession);
  addActionHandler('showError', showError);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(schedulers, 'pause').mockResolvedValue(undefined);
    const base = clearCurrentSwap(getGlobal());

    setGlobal(updateCurrentSwap({
      ...base,
      currentAccountId: ACCOUNT_ID,
      accounts: {
        ...base.accounts,
        byId: {
          [ACCOUNT_ID]: {
            type: 'mnemonic',
            title: 'Test',
            byChain: { ton: { address: 'UQ1', mfa: { address: 'UQmfa' } } },
          },
        },
      },
      byAccountId: { [ACCOUNT_ID]: { balances: { byTokenId: {} } } },
      swapTokenInfo: {
        ...base.swapTokenInfo,
        byTokenId: { [TON_USDT_MAINNET.tokenId]: TON_USDT_MAINNET, [BASE.tokenId]: BASE },
      },
    } as unknown as GlobalState, {
      state: SwapState.Password,
      tokenInId: TON_USDT_MAINNET.tokenId,
      tokenOutId: BASE.tokenId,
      amountIn: '10',
      amountOut: '0.0036',
      inputSource: SwapInputSource.In,
      toAddress: '0xdestination',
      networkFee: '0.05',
    }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('asks an MFA account for Telegram confirmation without showing the swap as complete first', async () => {
    const swapsBeforeDeposit = mockCexSubmitResult({ swapId: SWAP_ID, mfaRequestHash: MFA_REQUEST_HASH });

    await submitSwapCex();

    expect(swapsBeforeDeposit).toEqual([{ state: SwapState.Password, isLoading: true }]);
    expect(getGlobal().currentSwap).toMatchObject({
      state: SwapState.ConfirmMfa,
      isLoading: undefined,
      swapId: SWAP_ID,
      mfaRequestHash: MFA_REQUEST_HASH,
    });
    expect(releaseEnclaveSession).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { enclaveToken: ENCLAVE_TOKEN },
    );
  });

  it('completes an MFA account swap whose deposit needs no Telegram confirmation', async () => {
    mockCexSubmitResult({ swapId: SWAP_ID });

    await submitSwapCex();

    expect(getGlobal().currentSwap).toMatchObject({ state: SwapState.Complete, isLoading: undefined });
  });

  it('keeps an MFA account on the password screen when the deposit fails', async () => {
    mockCexSubmitResult(undefined);

    await submitSwapCex();

    expect(getGlobal().currentSwap).toMatchObject({ state: SwapState.Password, isLoading: undefined });
    expect(showError).toHaveBeenCalled();
  });

  it('builds an exchange order with the slippage its quote was priced with', async () => {
    setGlobal(updateCurrentSwap(getGlobal(), { slippage: 5, currentCexQuoteSlippage: 3.5 }));
    mockCexSubmitResult({ swapId: SWAP_ID });

    await submitSwapCex();

    expect(callApi).toHaveBeenCalledWith(
      'swapCexCreateTransaction',
      ACCOUNT_ID,
      ENCLAVE_TOKEN,
      expect.objectContaining({ slippage: 3.5 }),
    );
  });

  it('builds an exchange order without slippage when its quote was priced without one', async () => {
    setGlobal(updateCurrentSwap(getGlobal(), { slippage: 3.5, currentCexQuoteSlippage: undefined }));
    mockCexSubmitResult({ swapId: SWAP_ID });

    await submitSwapCex();

    const request = (callApi as jest.Mock).mock.calls.find(([method]) => method === 'swapCexCreateTransaction')![3];
    expect(request).toMatchObject({ from: TON_USDT_MAINNET.tokenId, to: BASE.tokenId });
    expect(request).not.toHaveProperty('slippage');
  });

  it('sends the deposit of a swap the user closed while it waited, leaving the closed swap as it is', async () => {
    setGlobal(updateCurrentSwap(getGlobal(), { swapId: 'shown-swap' }));
    mockCexSubmitResult({ swapId: SWAP_ID });
    closeSwapWhileWaiting();

    await submitSwapCex();

    expect(callApi).toHaveBeenCalledWith('swapCexSubmit', 'ton', expect.anything(), SWAP_ID, undefined);
    expect(getGlobal().currentSwap).toMatchObject({ state: SwapState.None, swapId: undefined });
  });

  it('tells that the deposit of a swap the user closed failed', async () => {
    setGlobal(updateCurrentSwap(getGlobal(), { swapId: 'shown-swap' }));
    mockCexSubmitResult({ error: 'Deposit failed' });
    closeSwapWhileWaiting();

    await submitSwapCex();

    expect(showError).toHaveBeenCalledWith(expect.anything(), expect.anything(), { error: 'Deposit failed' });
    expect(getGlobal().currentSwap).toMatchObject({ state: SwapState.None, error: undefined });
  });

  function closeSwapWhileWaiting() {
    jest.spyOn(schedulers, 'pause').mockImplementation(() => {
      setGlobal(updateCurrentSwap(getGlobal(), { state: SwapState.None, swapId: undefined }));
      return Promise.resolve();
    });
  }

  it('sends the deposit gasless when the developer prefers it, whatever the native balance', async () => {
    const global = updateCurrentSwap(getGlobal(), { dieselStatus: 'available', dieselFee: '0.18' });
    setGlobal(withGaslessPreferred({
      ...global,
      byAccountId: { [ACCOUNT_ID]: { balances: { byTokenId: { [TONCOIN.tokenId]: 1_000_000_000n } } } },
    } as unknown as GlobalState, true));
    mockCexSubmitResult({ swapId: SWAP_ID });

    try {
      await submitSwapCex();
    } finally {
      setGlobal(withGaslessPreferred(getGlobal(), undefined));
    }

    expect(callApi).toHaveBeenCalledWith(
      'swapCexCheckGaslessDeposit',
      'ton',
      expect.objectContaining({ isGaslessPreferred: true }),
      180_000n,
    );
    expect(callApi).toHaveBeenCalledWith('swapCexSubmit', 'ton', expect.anything(), SWAP_ID, 180_000n, true);
  });

  describe('of a Solana token without SOL', () => {
    beforeEach(() => {
      const global = getGlobal();

      setGlobal(updateCurrentSwap({
        ...global,
        accounts: {
          ...global.accounts,
          byId: {
            [ACCOUNT_ID]: {
              type: 'mnemonic',
              title: 'Test',
              byChain: { ton: { address: 'UQ1' }, solana: { address: 'So1' } },
            },
          },
        },
        byAccountId: {
          [ACCOUNT_ID]: {
            balances: { byTokenId: { [SOLANA_USDT_MAINNET.tokenId]: 50_000_000n, [SOLANA.tokenId]: 0n } },
          },
        },
        swapTokenInfo: {
          ...global.swapTokenInfo,
          byTokenId: { [SOLANA_USDT_MAINNET.tokenId]: SOLANA_USDT_MAINNET, [BASE.tokenId]: BASE },
        },
      } as unknown as GlobalState, {
        tokenInId: SOLANA_USDT_MAINNET.tokenId,
        amountIn: '40',
        networkFee: '0.005',
        route: 'cex',
        dieselStatus: 'available',
        dieselFee: '0.49',
      }));
    });

    it('prices the relayed deposit for the order amount before asking the exchange for an order', async () => {
      const calls = mockGaslessCheck({});

      await submitSwapCex();

      expect(calls).toEqual(['swapCexCheckGaslessDeposit', 'swapCexCreateTransaction', 'swapCexSubmit']);
      expect(callApi).toHaveBeenCalledWith(
        'swapCexCheckGaslessDeposit',
        'solana',
        { accountId: ACCOUNT_ID, amount: 40_000_000n, tokenAddress: SOLANA_USDT_MAINNET.tokenAddress },
        490_000n,
      );
      expect(callApi).toHaveBeenCalledWith('swapCexSubmit', 'solana', expect.anything(), SWAP_ID, 490_000n);
    });

    it.each([
      ['asks more than the form showed', { error: 'EvmGaslessFeeAboveLimit' }],
      ['has no quote for a wallet that cannot pay in SOL', { error: ApiTransactionDraftError.InsufficientBalance }],
      ['cannot be reached', undefined],
    ])('creates no exchange order when the relayer %s', async (_, checkResult) => {
      const calls = mockGaslessCheck(checkResult);

      await submitSwapCex();

      expect(calls).toEqual(['swapCexCheckGaslessDeposit']);
      expect(getGlobal().currentSwap).toMatchObject({ state: SwapState.Password, isLoading: undefined });
      expect(getGlobal().currentSwap.activityId).toBeUndefined();
      expect(showError).toHaveBeenCalled();
    });

    it('asks the relayer nothing when the wallet pays the deposit fee in SOL', async () => {
      const global = getGlobal();
      setGlobal(updateCurrentSwap({
        ...global,
        byAccountId: {
          [ACCOUNT_ID]: {
            balances: { byTokenId: { [SOLANA_USDT_MAINNET.tokenId]: 50_000_000n, [SOLANA.tokenId]: 5_000_000n } },
          },
        },
      } as unknown as GlobalState, { dieselStatus: 'not-available', dieselFee: undefined }));
      const calls = mockGaslessCheck({});

      await submitSwapCex();

      expect(calls).toEqual(['swapCexCreateTransaction', 'swapCexSubmit']);
      expect(callApi).toHaveBeenCalledWith('swapCexSubmit', 'solana', expect.anything(), SWAP_ID, undefined);
    });

    function mockGaslessCheck(checkResult: unknown) {
      const calls: string[] = [];

      (callApi as jest.Mock).mockImplementation((method: string) => {
        calls.push(method);

        switch (method) {
          case 'swapCexCheckGaslessDeposit':
            return Promise.resolve(checkResult);
          case 'swapCexCreateTransaction':
            return Promise.resolve({
              swap: { id: SWAP_ID, fromAmount: '40', networkFee: '0.005', cex: { payinAddress: 'SoPayin' } },
              activity: { id: 'activity' },
            });
          default:
            return Promise.resolve({ txId: 'relayed-sig' });
        }
      });

      return calls;
    }
  });

  function mockCexSubmitResult(submitResult: unknown) {
    const swapsBeforeDeposit: Pick<GlobalState['currentSwap'], 'state' | 'isLoading'>[] = [];

    (callApi as jest.Mock).mockImplementation((method: string) => {
      switch (method) {
        case 'swapCexCreateTransaction':
          return Promise.resolve({
            swap: { id: SWAP_ID, fromAmount: '10', networkFee: '0.05', cex: { payinAddress: 'UQpayin' } },
            activity: { id: 'activity' },
          });
        case 'swapCexCheckGaslessDeposit':
          return Promise.resolve({ isGasless: true });
        case 'swapCexSubmit': {
          const { state, isLoading } = getGlobal().currentSwap;
          swapsBeforeDeposit.push({ state, isLoading });
          return Promise.resolve(submitResult);
        }
        default:
          return Promise.resolve(undefined);
      }
    });

    return swapsBeforeDeposit;
  }

  function submitSwapCex() {
    return getActions().submitSwapCex({ enclaveToken: ENCLAVE_TOKEN }) as unknown as Promise<void>;
  }
});

describe('a top-up swap opened from the mint', () => {
  const NOW = 1_800_000_000_000;
  const TOP_UP_PAIR = { tokenInId: TONCOIN.tokenId, tokenOutId: TON_USDT_MAINNET.tokenId };

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    setGlobal({ ...clearCurrentSwap(getGlobal()), currentMintCard: undefined });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('opens the mint on the same tier when the user leaves it unsent', async () => {
    await getPromiseActions().startSwap({ ...TOP_UP_PAIR, mintCardType: 'gold' });
    await getPromiseActions().cancelSwap();

    expect(getGlobal().currentMintCard).toEqual({
      state: MintCardState.Initial,
      initialType: 'gold',
      awaitedSwapUntil: undefined,
    });
  });

  it('makes the mint wait a minute for the tokens of a sent swap', async () => {
    await getPromiseActions().startSwap({ ...TOP_UP_PAIR, mintCardType: 'black' });
    setGlobal(updateCurrentSwap(getGlobal(), { state: SwapState.Complete, activityId: 'swap-1' }));
    await getPromiseActions().cancelSwap({ shouldReset: true });
    // The close animation resets the swap once more
    await getPromiseActions().cancelSwap({ shouldReset: true });

    expect(getGlobal().currentMintCard).toEqual({
      state: MintCardState.Initial,
      initialType: 'black',
      awaitedSwapUntil: NOW + 60_000,
    });
  });

  it('does not make the mint wait for a swap the second factor may still decline', async () => {
    await getPromiseActions().startSwap({ ...TOP_UP_PAIR, mintCardType: 'gold' });
    setGlobal(updateCurrentSwap(getGlobal(), { state: SwapState.ConfirmMfa, mfaRequestHash: 'mfa-request' }));
    await getPromiseActions().cancelSwap({ shouldReset: true });

    expect(getGlobal().currentMintCard).toEqual({
      state: MintCardState.Initial,
      initialType: 'gold',
      awaitedSwapUntil: undefined,
    });
  });

  it('leaves the mint closed after an ordinary swap', async () => {
    await getPromiseActions().startSwap({ ...TOP_UP_PAIR, mintCardType: 'gold' });
    await getPromiseActions().cancelSwap();
    setGlobal({ ...getGlobal(), currentMintCard: undefined });

    await getPromiseActions().startSwap(TOP_UP_PAIR);
    await getPromiseActions().cancelSwap();

    expect(getGlobal().currentMintCard).toBeUndefined();
  });
});

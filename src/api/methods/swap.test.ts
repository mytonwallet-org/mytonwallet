import type {
  ApiChain, ApiSentTransferOutcome, ApiSubmitGasfullTransferOptions, ApiSwapHistoryItem,
} from '../types';

import { ARBITRUM_USDC_MAINNET, BASE_USDC_MAINNET, ETH_USDT_MAINNET, TON_USDT_MAINNET } from '../../config';
import { buildLocalTxId } from '../../util/activities';
import { getChainConfig } from '../../util/chain';
import {
  activitiesFromBackendRows,
  activitiesFromSocketMessage,
  backendRowsOf,
  fixtures,
  socketMessage,
  visible,
  wallet2,
} from '../../../tests/helpers/swapReconcilerFixtures';
import { projectSwapActivities } from '../common/activities/swapReconciler';
import { getTokensCache } from '../common/tokens';
import { setEnvironment } from '../environment';
import { ApiServerError } from '../errors';
import {
  fetchSwaps, initSwap, swapBuildTransfer, swapCexCheckGaslessDeposit, swapCexCreateTransaction,
  swapCexEstimateGaslessDeposit, swapCexSubmit, swapEstimate, swapSubmit,
} from './swap';

jest.mock('../chains', () => ({
  __esModule: true,
  default: {
    base: {
      buildOnchainSwapTransfer: jest.fn().mockResolvedValue({ id: 'vt-swap', chain: 'base' }),
      submitGasfullTransfer: jest.fn().mockResolvedValue({ txId: '0xbase-deposit' }),
      resolveSwapNeedsBatch: jest.fn((_accountId: string, needsApprove?: boolean) => !!needsApprove),
      estimateSwapDiesel: jest.fn(),
      estimateSwapNativeFee: jest.fn(),
      checkTransactionDraft: jest.fn(),
      submitGaslessTransfer: jest.fn(),
    },
    solana: {
      checkTransactionDraft: jest.fn(),
      submitGasfullTransfer: jest.fn(),
      submitGaslessTransfer: jest.fn(),
    },
    ton: {
      checkTransactionDraft: jest.fn(),
      resolveSwapNeedsBatch: jest.fn((_accountId: string, needsApprove?: boolean) => !!needsApprove),
      submitGasfullTransfer: jest.fn(),
      submitGaslessTransfer: jest.fn(),
      submitOnchainSwapTransfer: jest.fn().mockResolvedValue({
        activityId: 'swap-id::local',
        submittedHashes: ['raw-boc-hash', 'normalized-external-hash'],
      }),
    },
  },
}));

jest.mock('../common/accounts', () => ({
  fetchStoredAccount: jest.fn(),
  fetchStoredWallet: jest.fn(),
}));

jest.mock('../common/backend', () => ({
  callBackendGet: jest.fn(),
  callBackendPost: jest.fn(),
}));

jest.mock('../common/cache', () => ({
  getBackendConfigCache: jest.fn(),
}));

jest.mock('../common/swap', () => ({
  ...jest.requireActual('../common/swap'),
  getSwapItemTokenId: jest.fn(),
  patchSwapItem: jest.fn(),
  swapGetHistoryItem: jest.fn(),
}));

jest.mock('../hooks', () => ({
  callHook: jest.fn(),
}));

jest.mock('./mfa', () => ({
  publishSignedMfaRequest: jest.fn(),
  registerMfaConfirmationHandler: jest.fn(),
}));

jest.mock('./other', () => ({
  getBackendAuthToken: jest.fn().mockResolvedValue('backend-auth-token'),
  getStoredBackendAuthToken: jest.fn(),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const chains = require('../chains').default as {
  base: {
    buildOnchainSwapTransfer: jest.Mock;
    submitGasfullTransfer: jest.Mock;
    resolveSwapNeedsBatch: jest.Mock;
    estimateSwapDiesel: jest.Mock;
    estimateSwapNativeFee: jest.Mock;
    checkTransactionDraft: jest.Mock;
    submitGaslessTransfer: jest.Mock;
  };
  solana: { checkTransactionDraft: jest.Mock; submitGasfullTransfer: jest.Mock; submitGaslessTransfer: jest.Mock };
  ton: {
    checkTransactionDraft: jest.Mock;
    resolveSwapNeedsBatch: jest.Mock;
    submitGasfullTransfer: jest.Mock;
    submitGaslessTransfer: jest.Mock;
    submitOnchainSwapTransfer: jest.Mock;
  };
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fetchStoredAccount, fetchStoredWallet } = require('../common/accounts') as {
  fetchStoredAccount: jest.Mock;
  fetchStoredWallet: jest.Mock;
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getStoredBackendAuthToken } = require('./other') as { getStoredBackendAuthToken: jest.Mock };

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getSwapItemTokenId, patchSwapItem, swapGetHistoryItem } = require('../common/swap') as {
  getSwapItemTokenId: jest.Mock;
  patchSwapItem: jest.Mock;
  swapGetHistoryItem: jest.Mock;
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { callBackendPost } = require('../common/backend') as {
  callBackendPost: jest.Mock;
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getBackendConfigCache } = require('../common/cache') as { getBackendConfigCache: jest.Mock };

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { publishSignedMfaRequest, registerMfaConfirmationHandler } = require('./mfa') as {
  publishSignedMfaRequest: jest.Mock;
  registerMfaConfirmationHandler: jest.Mock;
};

describe('swap estimate hints', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchStoredAccount.mockResolvedValue({ byChain: { ethereum: { address: '0xwallet' } } });
    getBackendConfigCache.mockResolvedValue({ swapVersion: 2 });
    getSwapItemTokenId.mockReturnValue('solana:native');
  });

  it.each([
    'Swap routers are unavailable',
    'Exchange providers are unavailable',
  ])('returns an expected outage for clients to display: %s', async (message) => {
    callBackendPost.mockRejectedValueOnce(new ApiServerError(message, 503));

    await expect(swapEstimate('account', { from: 'ethereum:native', to: 'wct', fromAmount: '3' }))
      .resolves.toEqual({ error: 'Swap routers are unavailable' });
  });

  it('hands a request the backend validator rejected to clients as a refusal', async () => {
    callBackendPost.mockResolvedValueOnce({
      errors: [{ value: '0', msg: 'Invalid value', param: 'fromAmount', location: 'body' }],
    });

    await expect(swapEstimate('account', { from: 'solana:native', to: 'usdc', fromAmount: '0' }))
      .resolves.toEqual({ error: 'Invalid value' });
  });

  it.each([
    new ApiServerError('Unexpected error', 500),
    new ApiServerError('Unknown service failure', 503),
    new Error('Invalid quote payload'),
  ])('does not disguise an unknown failure as an unavailable quote: %s', async (error) => {
    callBackendPost.mockRejectedValueOnce(error);

    await expect(swapEstimate('account', { from: 'ethereum:native', to: 'wct', fromAmount: '3' })).rejects.toBe(error);
  });

  it.each([
    { type: 'external', providerName: '1inch', url: 'https://example.com/swap?from=eth&to=usdc' },
  ])('passes through error hints without requiring a TON wallet: $type', async (hint) => {
    const response = { error: 'Pair not found', hint };
    const request = { from: 'ethereum:native', to: 'ethereum-usdc', fromAmount: '0.1', langCode: 'ru' };
    callBackendPost.mockResolvedValue(response);

    expect(await swapEstimate('account-mainnet', request)).toBe(response);
    expect(callBackendPost).toHaveBeenCalledWith('/swap/estimate', {
      ...request, swapVersion: 2, walletVersion: undefined,
    }, { isAllowBadRequest: true, onHeaders: expect.any(Function) });
    expect(fetchStoredWallet).not.toHaveBeenCalled();
  });

  it.each([
    { error: 'Pair not found' },
    { route: 'dex', from: 'ton:native', to: TON_USDT_MAINNET.tokenId, fromAmount: '1', toAmount: '5' },
    { route: 'cex', from: 'ethereum:native', to: 'solana:native', fromAmount: '1', toAmount: '5', fromMin: '0.1' },
  ])('normalizes intermediate hints in SDK responses for every client: %p', async (estimate) => {
    const response = { ...estimate, hint: { type: 'intermediate', token: 'solana:native' } };
    callBackendPost.mockResolvedValue(response);

    const result = await swapEstimate(
      'account-mainnet',
      { from: 'ethereum:native', to: 'solana:native', fromAmount: '1' },
    );
    expect(result).toEqual({
      ...estimate,
      hint: { type: 'intermediate', token: 'solana:native' },
      ...('route' in estimate && estimate.route === 'dex' ? { needsBatch: false } : undefined),
    });
    expect(response.hint.token).toBe('solana:native');
    expect(fetchStoredWallet).not.toHaveBeenCalled();
  });

  it('preserves the TON wallet version and an ordinary estimate response', async () => {
    fetchStoredAccount.mockResolvedValue({ byChain: { ton: { version: 'W5' } } });
    const response = { route: 'dex', from: 'ton:native', to: TON_USDT_MAINNET.tokenId, fromAmount: '1', toAmount: '5' };
    callBackendPost.mockResolvedValue(response);

    expect(await swapEstimate('account-mainnet', {
      from: 'ton:native', to: TON_USDT_MAINNET.tokenId, fromAmount: '1',
    })).toEqual({
      ...response,
      needsBatch: false,
    });
    expect(callBackendPost).toHaveBeenCalledWith('/swap/estimate', expect.objectContaining({
      walletVersion: 'W5',
    }), { isAllowBadRequest: true, onHeaders: expect.any(Function) });
  });

  it('sets dex needsBatch from the chain sdk', async () => {
    const resolveSwapNeedsBatch = chains.base.resolveSwapNeedsBatch;
    resolveSwapNeedsBatch.mockResolvedValueOnce(true);
    const response = {
      route: 'dex' as const,
      chain: 'base' as const,
      from: 'ethereum:native',
      to: 'usdc',
      fromAmount: '1',
      toAmount: '5',
      needsApprove: false,
    };
    callBackendPost.mockResolvedValue(response);

    expect(await swapEstimate('account-mainnet', { from: 'ethereum:native', to: 'usdc', fromAmount: '1' })).toEqual({
      ...response,
      needsBatch: true,
    });
    expect(resolveSwapNeedsBatch).toHaveBeenCalledWith('account-mainnet', false);
  });

  describe('diesel', () => {
    const response = {
      route: 'dex' as const,
      chain: 'base' as const,
      from: `base:${BASE_USDC_MAINNET.tokenAddress}`,
      to: 'base:native',
      fromAmount: '1',
      toAmount: '0.0003',
      dieselStatus: 'not-requested' as const,
      networkFee: '0.001',
    };

    beforeEach(() => {
      getSwapItemTokenId.mockReturnValue(BASE_USDC_MAINNET.tokenId);
    });

    it('fills the diesel of a quote whose native fee the wallet cannot pay', async () => {
      chains.base.estimateSwapDiesel.mockResolvedValueOnce({
        status: 'available', amount: 15_582n, nativeAmount: 0n, remainingFee: 0n, realFee: 10_388n,
      });
      callBackendPost.mockResolvedValue(response);

      expect(await swapEstimate('account-mainnet', { from: response.from, to: response.to, fromAmount: '1' }))
        .toEqual({ ...response, needsBatch: false, dieselStatus: 'available', dieselFee: '0.015582' });
      expect(getSwapItemTokenId).toHaveBeenCalledWith(response.from, 'base');
      expect(chains.base.estimateSwapDiesel).toHaveBeenCalledWith(
        'account-mainnet', BASE_USDC_MAINNET.tokenAddress, 10n ** 15n,
      );
    });

    it('keeps the quote gasfull when the chain has no diesel for it', async () => {
      chains.base.estimateSwapDiesel.mockResolvedValueOnce({
        status: 'not-available', nativeAmount: 0n, remainingFee: 0n, realFee: 0n,
      });
      callBackendPost.mockResolvedValue(response);

      expect(await swapEstimate('account-mainnet', { from: response.from, to: response.to, fromAmount: '1' }))
        .toEqual({ ...response, needsBatch: false, dieselStatus: 'not-available' });
    });

    it('keeps the quote gasfull when the diesel quote fails', async () => {
      chains.base.estimateSwapDiesel.mockRejectedValueOnce(new Error('RPC unavailable'));
      callBackendPost.mockResolvedValue(response);

      expect(await swapEstimate('account-mainnet', { from: response.from, to: response.to, fromAmount: '1' }))
        .toEqual({ ...response, needsBatch: false, dieselStatus: 'not-available' });
    });

    it('keeps the quote gasfull when the backend says no diesel can pay it', async () => {
      // A LI.FI bridge sending its message fee as transaction value, which a paymaster cannot pay
      const unpayable = { ...response, dieselStatus: 'not-available' as const, networkFee: '0.0105' };
      chains.base.estimateSwapDiesel.mockResolvedValueOnce({
        status: 'available', amount: 15_582n, nativeAmount: 0n, remainingFee: 0n, realFee: 10_388n,
      });
      callBackendPost.mockResolvedValue(unpayable);

      expect(await swapEstimate('account-mainnet', { from: response.from, to: response.to, fromAmount: '1' }))
        .toEqual({ ...unpayable, needsBatch: false });
    });

    it('keeps the diesel the backend quoted', async () => {
      const quoted = { ...response, dieselStatus: 'available' as const, dieselFee: '0.02' };
      callBackendPost.mockResolvedValue(quoted);

      expect(await swapEstimate('account-mainnet', { from: response.from, to: response.to, fromAmount: '1' }))
        .toEqual({ ...quoted, needsBatch: false });
      expect(chains.base.estimateSwapDiesel).not.toHaveBeenCalled();
    });
  });

  describe('native fee of the send path', () => {
    // Uniswap prices the swap call alone, and the wallet sends a batch
    const response = {
      route: 'dex' as const,
      chain: 'base' as const,
      dexRouterLabel: 'uniswap' as const,
      from: `base:${BASE_USDC_MAINNET.tokenAddress}`,
      to: 'base:native',
      fromAmount: '1',
      toAmount: '0.0003',
      dieselStatus: 'not-available' as const,
      networkFee: '0.0000072',
      realNetworkFee: '0.0000072',
      needsApprove: true,
    };
    const request = { from: response.from, to: response.to, fromAmount: '1' };

    beforeEach(() => {
      getSwapItemTokenId.mockReturnValue(BASE_USDC_MAINNET.tokenId);
      chains.base.estimateSwapNativeFee.mockReset();
      chains.base.estimateSwapDiesel.mockReset();
    });

    it('asks the form for what the batch needs and keeps the quoted fee as the expected one', async () => {
      chains.base.estimateSwapNativeFee.mockResolvedValueOnce(51_600_000_000_000n);
      callBackendPost.mockResolvedValue(response);

      expect(await swapEstimate('account-mainnet', request)).toEqual({
        ...response,
        needsBatch: true,
        networkFee: '0.0000516',
        realNetworkFee: '0.0000072',
      });
      expect(chains.base.estimateSwapNativeFee).toHaveBeenCalledWith('account-mainnet', {
        quotedFee: 7_200_000_000_000n,
        tokenAddress: BASE_USDC_MAINNET.tokenAddress,
        needsApprove: true,
        needsBatch: true,
      });
    });

    it('offers the diesel to a wallet that covers the quoted fee but not the batch', async () => {
      chains.base.estimateSwapNativeFee.mockResolvedValueOnce(51_600_000_000_000n);
      chains.base.estimateSwapDiesel.mockResolvedValueOnce({
        status: 'available', amount: 15_582n, nativeAmount: 0n, remainingFee: 0n, realFee: 10_388n,
      });
      callBackendPost.mockResolvedValue({ ...response, dieselStatus: 'not-requested' });

      expect(await swapEstimate('account-mainnet', request)).toMatchObject({
        networkFee: '0.0000516', dieselStatus: 'available', dieselFee: '0.015582',
      });
      expect(chains.base.estimateSwapDiesel).toHaveBeenCalledWith(
        'account-mainnet', BASE_USDC_MAINNET.tokenAddress, 51_600_000_000_000n,
      );
    });

    it('prices an unwrap of the wrapped native coin as the plain call it is sent as', async () => {
      const { nativeToken } = getChainConfig('base');
      const wethAddress = '0x4200000000000000000000000000000000000006';
      const weth = { ...BASE_USDC_MAINNET, symbol: 'WETH', tokenAddress: wethAddress, tokenId: `base:${wethAddress}` };
      getTokensCache().byTokenId[weth.tokenId] = weth as never;
      getSwapItemTokenId.mockImplementation((id: string) => (
        id === response.from ? weth.tokenId : nativeToken.tokenId
      ));
      chains.base.estimateSwapNativeFee.mockResolvedValueOnce(10_800_000_000_000n);
      callBackendPost.mockResolvedValue({ ...response, needsApprove: false });

      await swapEstimate('account-mainnet', request);

      expect(chains.base.estimateSwapNativeFee).toHaveBeenCalledWith('account-mainnet', expect.objectContaining({
        tokenAddress: undefined,
      }));
      delete getTokensCache().byTokenId[weth.tokenId];
    });

    it('never asks less than the backend quoted', async () => {
      chains.base.estimateSwapNativeFee.mockResolvedValueOnce(1n);
      callBackendPost.mockResolvedValue(response);

      expect(await swapEstimate('account-mainnet', request)).toMatchObject({ networkFee: '0.0000072' });
    });

    it('keeps the quoted fee when the send path cannot be priced', async () => {
      chains.base.estimateSwapNativeFee.mockRejectedValueOnce(new Error('RPC unavailable'));
      callBackendPost.mockResolvedValue(response);

      expect(await swapEstimate('account-mainnet', request)).toMatchObject({ networkFee: '0.0000072' });
    });

    it.each(['lifi', 'layerzero'] as const)('keeps the fee a %s quote carries', async (dexRouterLabel) => {
      callBackendPost.mockResolvedValue({ ...response, dexRouterLabel, vtNativeFeeBudget: '0.001' });
      getSwapItemTokenId.mockImplementation((id: string) => (
        id === response.from ? BASE_USDC_MAINNET.tokenId : ARBITRUM_USDC_MAINNET.tokenId
      ));

      expect(await swapEstimate('account-mainnet', request)).toMatchObject({ networkFee: '0.0000072' });
      expect(chains.base.estimateSwapNativeFee).not.toHaveBeenCalled();
    });
  });

  it('returns below-minimum Changelly limits without retrying or switching to exact out', async () => {
    const response = {
      route: 'cex', cexLabel: 'changelly', from: 'usdt20', to: 'bitcoin:native',
      fromAmount: '29.786803', toAmount: '0', fromMin: '30.03',
    };
    callBackendPost.mockImplementationOnce((_path, _request, { onHeaders }) => {
      onHeaders(200);
      return Promise.resolve(response);
    });
    const request = { from: 'usdt20', to: 'bitcoin:native', fromAmount: '29.786803' };

    expect(await swapEstimate('account-mainnet', request)).toBe(response);
    expect(callBackendPost).toHaveBeenCalledTimes(1);
    expect(callBackendPost).toHaveBeenCalledWith('/swap/estimate', expect.objectContaining(request), {
      isAllowBadRequest: true, onHeaders: expect.any(Function),
    });
    expect(callBackendPost.mock.calls[0][1]).not.toHaveProperty('toAmount');
  });

  it.each([false, true])('uses LI.FI approval state for needsBatch (%s)', async (needsApprove) => {
    const resolveSwapNeedsBatch = chains.base.resolveSwapNeedsBatch;
    resolveSwapNeedsBatch.mockResolvedValueOnce(true);
    const response = {
      route: 'dex' as const,
      chain: 'base' as const,
      dexRouterLabel: 'lifi' as const,
      from: 'base:native',
      to: 'base:usdc',
      fromAmount: '1',
      toAmount: '5',
      needsApprove,
    };
    callBackendPost.mockResolvedValue(response);

    expect(await swapEstimate('account-mainnet', { from: 'base:native', to: 'base:usdc', fromAmount: '1' }))
      .toEqual({ ...response, needsBatch: needsApprove });
    expect(resolveSwapNeedsBatch).not.toHaveBeenCalled();
  });
});

describe('swapCexCreateTransaction', () => {
  const request = {
    from: ETH_USDT_MAINNET.tokenId,
    to: ARBITRUM_USDC_MAINNET.tokenId,
    fromAmount: '500.45',
    toAddress: '0x0000000000000000000000000000000000000002',
  };
  const historyAddress = 'EQ-ton-history-owner';
  const ethereumAddress = '0x0000000000000000000000000000000000000001';

  beforeEach(() => {
    jest.clearAllMocks();
    initSwap(jest.fn());
    getBackendConfigCache.mockResolvedValue({ swapVersion: 2 });
    callBackendPost.mockResolvedValue({ route: 'cex', swap: fixtures.nearIntentsBackend.swapRowVersions[0] });
  });

  it.each(['changelly', 'near-intents'] as const)(
    'uses the selected account for both addresses on %s',
    async (cexLabel) => {
      fetchStoredAccount.mockImplementation((accountId) => Promise.resolve(accountId === 'selected-mainnet'
        ? { byChain: { ton: { address: historyAddress }, ethereum: { address: ethereumAddress } } }
        : { byChain: {} }));

      await swapCexCreateTransaction('selected-mainnet', 'enclave-token', { ...request, cexLabel });

      expect(callBackendPost).toHaveBeenCalledWith('/swap/buildTransaction', expect.objectContaining({
        fromAddress: ethereumAddress,
        historyAddress,
        toAddress: request.toAddress,
        cexLabel,
      }), { authToken: 'backend-auth-token' });
    },
  );

  it('returns a manual deposit address without sending a source address when the account has none', async () => {
    fetchStoredAccount.mockResolvedValue({
      byChain: { ton: { address: historyAddress }, arbitrum: { address: request.toAddress } },
    });
    const swap = fixtures.nearIntentsBackend.swapRowVersions[0];
    callBackendPost.mockResolvedValue({ route: 'cex', swap: { ...swap, cexLabel: 'changelly' } });

    const order = await swapCexCreateTransaction('selected-mainnet', 'enclave-token', {
      ...request, cexLabel: 'changelly',
    });

    expect(callBackendPost).toHaveBeenCalledWith('/swap/buildTransaction', expect.objectContaining({
      historyAddress,
      toAddress: request.toAddress,
      cexLabel: 'changelly',
    }), { authToken: 'backend-auth-token' });
    expect(callBackendPost.mock.calls[0][1]).not.toHaveProperty('fromAddress');
    expect(order.swap.cex?.payinAddress).toBe(swap.cex!.payinAddress);
  });
});

describe('swapCexSubmit', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    initSwap(jest.fn());
    patchSwapItem.mockReset();
    chains.base.submitGasfullTransfer.mockResolvedValue({ txId: '0xbase-deposit' });
    fetchStoredWallet.mockResolvedValue({ address: 'EQ-ton-history-owner' });
    fetchStoredAccount.mockResolvedValue({
      byChain: { ton: { address: 'EQ-ton-history-owner' }, base: { address: '0xbase-sender' } },
    });
    publishSignedMfaRequest.mockResolvedValue({ mfaRequestHash: 'mfa-request-hash' });
  });

  it('patches CEX history by TON owner address after a non-TON deposit transfer', async () => {
    const transferOptions = {
      accountId: '0-mainnet',
      enclaveToken: 'enclave-token',
      toAddress: '0xdeposit',
      amount: 1n,
      fee: 1n,
    } as unknown as ApiSubmitGasfullTransferOptions;

    await swapCexSubmit('base' as ApiChain, transferOptions, 'swap-id');

    expect(chains.base.submitGasfullTransfer).toHaveBeenCalledWith({
      ...transferOptions,
    });
    expect(fetchStoredWallet).toHaveBeenCalledWith('0-mainnet', 'ton');
    expect(patchSwapItem).toHaveBeenCalledWith({
      address: 'EQ-ton-history-owner',
      authToken: 'backend-auth-token',
      msgHash: '0xbase-deposit',
      msgHashNormalized: '0xbase-deposit',
      swapId: 'swap-id',
    });
  });

  it('prefers msgHashForCexSwap over txId when patching CEX history', async () => {
    chains.base.submitGasfullTransfer.mockResolvedValue({
      txId: '0xbase-deposit',
      msgHashForCexSwap: '0xbase-cex-hash',
    });
    const transferOptions = {
      accountId: '0-mainnet',
      enclaveToken: 'enclave-token',
      toAddress: '0xdeposit',
      amount: 1n,
      fee: 1n,
    } as unknown as ApiSubmitGasfullTransferOptions;

    await swapCexSubmit('base' as ApiChain, transferOptions, 'swap-id');

    expect(patchSwapItem).toHaveBeenCalledWith(expect.objectContaining({
      msgHash: '0xbase-cex-hash',
      msgHashNormalized: '0xbase-deposit',
    }));
  });

  it('patches CEX history with frontend error when the deposit transfer returns an error', async () => {
    chains.base.submitGasfullTransfer.mockResolvedValue({ error: 'InsufficientBalance' });
    const transferOptions = {
      accountId: '0-mainnet',
      enclaveToken: 'enclave-token',
      toAddress: '0xdeposit',
      amount: 1n,
      fee: 1n,
    } as unknown as ApiSubmitGasfullTransferOptions;

    const result = await swapCexSubmit('base' as ApiChain, transferOptions, 'swap-id');

    expect(result).toEqual({ error: 'InsufficientBalance' });
    expect(patchSwapItem).toHaveBeenCalledWith({
      address: 'EQ-ton-history-owner',
      authToken: 'backend-auth-token',
      error: 'InsufficientBalance',
      swapId: 'swap-id',
    });
  });

  it('patches CEX history with frontend error when the deposit transfer throws', async () => {
    const submitError = new Error('submit failed');
    chains.base.submitGasfullTransfer.mockRejectedValue(submitError);
    const transferOptions = {
      accountId: '0-mainnet',
      enclaveToken: 'enclave-token',
      toAddress: '0xdeposit',
      amount: 1n,
      fee: 1n,
    } as unknown as ApiSubmitGasfullTransferOptions;

    await expect(swapCexSubmit('base' as ApiChain, transferOptions, 'swap-id')).rejects.toThrow('submit failed');

    expect(patchSwapItem).toHaveBeenCalledWith({
      address: 'EQ-ton-history-owner',
      authToken: 'backend-auth-token',
      error: expect.stringContaining('submit failed'),
      swapId: 'swap-id',
    });
  });

  it.each(['returned error', 'thrown error', 'unpublished MFA request'])(
    'replaces the created activity immediately on %s even when the backend patch fails',
    async (failure) => {
      const onUpdate = jest.fn();
      initSwap(onUpdate);
      const row = fixtures.nearIntentsBackend.swapRowVersions[0];
      callBackendPost.mockResolvedValue({ route: 'cex', swap: row });
      const created = await swapCexCreateTransaction('0-mainnet', 'enclave-token', {
        from: BASE_USDC_MAINNET.tokenId, to: row.to, fromAmount: row.fromAmount, toAddress: row.cex!.payoutAddress,
      });
      expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
        activities: [expect.objectContaining({ id: created.activity.id, status: 'pendingTrusted' })],
      }));
      onUpdate.mockClear();
      patchSwapItem.mockRejectedValue(new Error('backend unavailable'));
      if (failure === 'returned error') {
        chains.base.submitGasfullTransfer.mockResolvedValue({ error: 'InsufficientBalance' });
      } else if (failure === 'thrown error') {
        chains.base.submitGasfullTransfer.mockRejectedValue(new Error('submit failed'));
      } else {
        chains.base.submitGasfullTransfer.mockResolvedValue({ mfaRequest: { payload: 'payload' } });
        publishSignedMfaRequest.mockRejectedValue(new Error('submit failed'));
      }
      const submission = swapCexSubmit('base', {
        accountId: '0-mainnet', enclaveToken: 'enclave-token', toAddress: '0xdeposit', amount: 1n, fee: 1n,
      }, row.id);
      if (failure === 'returned error') {
        await expect(submission).resolves.toEqual({ error: 'InsufficientBalance' });
      } else {
        await expect(submission).rejects.toThrow('submit failed');
      }
      expect(onUpdate).toHaveBeenCalledTimes(1);
      expect(onUpdate).toHaveBeenCalledWith({
        type: 'newActivities',
        accountId: '0-mainnet',
        activities: [expect.objectContaining({
          id: created.activity.id,
          status: 'failed',
          cex: expect.objectContaining({ status: 'failed' }),
        })],
      });
      expect(onUpdate.mock.invocationCallOrder[0]).toBeLessThan(patchSwapItem.mock.invocationCallOrder[0]);
    },
  );

  it('publishes MFA requests instead of patching CEX history immediately', async () => {
    const mfaRequest = {
      payload: 'payload',
      signature: 'signature',
      transaction: 'transaction',
    };
    chains.base.submitGasfullTransfer.mockResolvedValue({ mfaRequest });
    const transferOptions = {
      accountId: '0-mainnet',
      enclaveToken: 'enclave-token',
      toAddress: '0xdeposit',
      amount: 1n,
      fee: 1n,
    } as unknown as ApiSubmitGasfullTransferOptions;

    const result = await swapCexSubmit('base' as ApiChain, transferOptions, 'swap-id');

    expect(publishSignedMfaRequest).toHaveBeenCalledWith('0-mainnet', 'base', mfaRequest);
    expect(patchSwapItem).not.toHaveBeenCalled();
    expect(result).toEqual({ swapId: 'swap-id', mfaRequestHash: 'mfa-request-hash' });
  });

  it('shows the swap row with the submitted hash as soon as the deposit is sent', async () => {
    const onUpdate = jest.fn();
    initSwap(onUpdate);
    const row = fixtures.nearIntentsBackend.swapRowVersions[0];
    patchSwapItem.mockResolvedValue(row);

    await swapCexSubmit('base' as ApiChain, {
      accountId: '0-mainnet', enclaveToken: 'enclave-token', toAddress: '0xdeposit', amount: 1n, fee: 1n,
    } as unknown as ApiSubmitGasfullTransferOptions, row.id);

    expect(onUpdate).toHaveBeenCalledWith({
      type: 'newActivities',
      accountId: '0-mainnet',
      activities: [expect.objectContaining({
        id: `${row.id}::backend-swap`,
        status: 'pendingTrusted',
        hashes: ['0xbase-deposit'],
      })],
    });
  });
});

describe('swapCexSubmit without the native token', () => {
  const usdcAddress = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  const transferOptions = {
    accountId: '0-mainnet',
    enclaveToken: 'enclave-token',
    toAddress: 'ChangellyDepositAddress',
    amount: 355_868_776n,
    fee: 5_000_000n,
    tokenAddress: usdcAddress,
  } as unknown as ApiSubmitGasfullTransferOptions;

  beforeEach(() => {
    jest.clearAllMocks();
    initSwap(jest.fn());
    patchSwapItem.mockReset();
    fetchStoredWallet.mockResolvedValue({ address: 'EQ-ton-history-owner' });
    chains.solana.submitGaslessTransfer.mockResolvedValue({ txId: 'relayed-sig', msgHashForCexSwap: 'relayed-sig' });
    chains.solana.submitGasfullTransfer.mockResolvedValue({ txId: 'gasfull-sig' });
  });

  it('relays a deposit priced for the exchange address and pays its fee in the token', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'available', amount: 350_000n, transaction: 'tx-with-fee-payment' },
    });

    await swapCexSubmit('solana', transferOptions, 'swap-id', 420_000n);

    expect(chains.solana.checkTransactionDraft).toHaveBeenCalledWith({
      accountId: '0-mainnet',
      toAddress: 'ChangellyDepositAddress',
      amount: 355_868_776n,
      tokenAddress: usdcAddress,
      payload: undefined,
      allowGasless: true,
    });
    expect(chains.solana.submitGaslessTransfer).toHaveBeenCalledWith(expect.objectContaining({
      toAddress: 'ChangellyDepositAddress',
      dieselAmount: 350_000n,
      gaslessTransaction: 'tx-with-fee-payment',
    }));
    expect(chains.solana.submitGasfullTransfer).not.toHaveBeenCalled();
    expect(patchSwapItem).toHaveBeenCalledWith(expect.objectContaining({ msgHash: 'relayed-sig', swapId: 'swap-id' }));
  });

  describe('the fee of the swap row', () => {
    const backendRow = {
      id: 'swap-id',
      timestamp: 1,
      status: 'pending',
      from: `solana:${usdcAddress}`,
      fromAmount: '355.868776',
      fromAddress: 'solana-sender',
      to: 'ton:native',
      toAmount: '100',
      networkFee: '0.005',
      swapFee: '0',
      hashes: [],
      transactionIds: {},
      cex: {
        payinAddress: 'ChangellyDepositAddress', payoutAddress: 'UQ-payout', status: 'waiting', transactionId: 'id',
      },
    };

    function submitAndGetRow(dieselFeeCap?: bigint) {
      const onUpdate = jest.fn();
      initSwap(onUpdate);
      patchSwapItem.mockResolvedValue(backendRow);

      return swapCexSubmit('solana', transferOptions, 'swap-id', dieselFeeCap)
        .then(() => onUpdate.mock.calls.find(([update]) => update.type === 'newActivities')![0].activities[0]);
    }

    it('is the token the relayer takes, known without reading the chain', async () => {
      chains.solana.checkTransactionDraft.mockResolvedValue({
        diesel: { status: 'available', amount: 350_000n, transaction: 'tx-with-fee-payment' },
      });

      expect(await submitAndGetRow(420_000n)).toMatchObject({
        networkFee: '0.35',
        extra: { isGasless: true },
        shouldLoadDetails: undefined,
        hashes: ['relayed-sig'],
      });
    });

    it('stays the native fee when the wallet pays it', async () => {
      expect(await submitAndGetRow()).toMatchObject({
        networkFee: '0.005',
        extra: { isGasless: false },
        shouldLoadDetails: undefined,
        hashes: ['gasfull-sig'],
      });
    });
  });

  it('sends nothing when the deposit and its fee no longer fit the balance', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      error: 'InsufficientBalance',
      diesel: { status: 'available', amount: 400_000n, transaction: 'tx-with-fee-payment' },
    });

    const result = await swapCexSubmit('solana', transferOptions, 'swap-id', 420_000n);

    expect(result).toEqual({ error: 'InsufficientBalance' });
    expect(chains.solana.submitGaslessTransfer).not.toHaveBeenCalled();
    expect(chains.solana.submitGasfullTransfer).not.toHaveBeenCalled();
  });

  it('refuses a relayer fee above the one the form showed', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'available', amount: 420_001n, transaction: 'tx-with-fee-payment' },
    });

    const result = await swapCexSubmit('solana', transferOptions, 'swap-id', 420_000n);

    expect(result).toEqual({ error: 'EvmGaslessFeeAboveLimit' });
    expect(chains.solana.submitGaslessTransfer).not.toHaveBeenCalled();
  });

  it('asks for the gasless quote whatever the native balance when the developer prefers gasless', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'available', amount: 350_000n, transaction: 'tx-with-fee-payment' },
    });

    await swapCexSubmit('solana', transferOptions, 'swap-id', 420_000n, true);

    expect(chains.solana.checkTransactionDraft).toHaveBeenCalledWith(expect.objectContaining({
      allowGasless: true, isGaslessPreferred: true,
    }));
    expect(chains.solana.submitGaslessTransfer).toHaveBeenCalled();
  });

  it('pays the native fee when the relayer has no quote for the deposit', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({ diesel: { status: 'not-available' } });

    await swapCexSubmit('solana', transferOptions, 'swap-id', 420_000n);

    expect(chains.solana.submitGasfullTransfer).toHaveBeenCalledWith(transferOptions);
    expect(chains.solana.submitGaslessTransfer).not.toHaveBeenCalled();
  });

  describe('on EVM, before the paymaster puts the operation in a block', () => {
    const evmTransferOptions = {
      accountId: '0-mainnet',
      enclaveToken: 'enclave-token',
      toAddress: '0xdeposit',
      amount: 10_000_000n,
      fee: 1n,
      tokenAddress: '0xusdc',
    } as unknown as ApiSubmitGasfullTransferOptions;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    function submitBeforeTheBlock(outcome: Promise<ApiSentTransferOutcome | undefined>) {
      chains.base.checkTransactionDraft.mockResolvedValue({
        diesel: { status: 'available', amount: 30_000n, nativeAmount: 0n, remainingFee: 0n, realFee: 25_000n },
      });
      // The transfer is reported under the operation hash, and its transaction follows
      chains.base.submitGaslessTransfer.mockResolvedValue({
        txId: '0xuser-operation',
        localActivityParams: { extra: { isHashPending: true } },
        outcome,
      });

      return swapCexSubmit('base' as ApiChain, evmTransferOptions, 'swap-id', 36_000n);
    }

    it('answers with what the app can receive and tells CEX history the transaction once it exists', async () => {
      let resolveOutcome!: (outcome: ApiSentTransferOutcome) => void;

      const result = await submitBeforeTheBlock(new Promise((resolve) => {
        resolveOutcome = resolve;
      }));
      await settle();

      expect(result).not.toHaveProperty('outcome');
      expect(patchSwapItem).not.toHaveBeenCalled();

      resolveOutcome({ txHash: '0xdeposit-tx' });
      await settle();

      expect(patchSwapItem).toHaveBeenCalledWith(expect.objectContaining({
        msgHash: '0xdeposit-tx', msgHashNormalized: '0xdeposit-tx', swapId: 'swap-id',
      }));
    });

    it('has the paymaster refuse to sign an operation priced above the fee the form showed', async () => {
      await submitBeforeTheBlock(Promise.resolve({ txHash: '0xdeposit-tx' }));

      expect(chains.base.submitGaslessTransfer).toHaveBeenCalledWith(expect.objectContaining({
        dieselAmount: 30_000n,
        dieselFeeCap: 36_000n,
      }));
    });

    it('closes the CEX history row when the operation never runs', async () => {
      await submitBeforeTheBlock(Promise.resolve({ isFailed: true }));
      await settle();

      expect(patchSwapItem).toHaveBeenCalledWith(expect.objectContaining({
        error: 'EvmUserOperationFailed', swapId: 'swap-id',
      }));
    });
  });

  describe('on TON', () => {
    const tonTransferOptions = {
      accountId: '0-mainnet',
      enclaveToken: 'enclave-token',
      toAddress: 'UQdeposit',
      amount: 10_000_000n,
      fee: 50_000_000n,
      tokenAddress: 'EQusdt',
    } as unknown as ApiSubmitGasfullTransferOptions;
    // A TON diesel is a transfer of the token the wallet signs itself, so the relayer builds no transaction for it
    const tonDiesel = {
      status: 'available', amount: 150_000n, nativeAmount: 50_000_000n, remainingFee: 0n, realFee: 0n,
    };

    it('relays a W5 deposit and tells CEX history its hash is the one of the signed request', async () => {
      const onUpdate = jest.fn();
      initSwap(onUpdate);
      const row = fixtures.nearIntentsBackend.swapRowVersions[0];
      patchSwapItem.mockResolvedValue(row);
      chains.ton.checkTransactionDraft.mockResolvedValue({ diesel: tonDiesel });
      chains.ton.submitGaslessTransfer.mockResolvedValue({
        txId: 'external-that-is-never-sent',
        msgHashForCexSwap: 'signed-request-body-hash',
        localActivityParams: { externalMsgHashNorm: 'external-that-is-never-sent', extra: { withW5Gasless: true } },
      });

      await swapCexSubmit('ton', tonTransferOptions, row.id, 180_000n);

      expect(chains.ton.submitGaslessTransfer).toHaveBeenCalledWith(expect.objectContaining({
        toAddress: 'UQdeposit', dieselAmount: 150_000n,
      }));
      expect(patchSwapItem).toHaveBeenCalledWith({
        address: 'EQ-ton-history-owner',
        authToken: 'backend-auth-token',
        msgHash: 'signed-request-body-hash',
        withW5Gasless: true,
        swapId: row.id,
      });
      expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
        activities: [expect.objectContaining({ hashes: [] })],
      }));
    });

    it('pays the native fee when the diesel would be paid in stars', async () => {
      chains.ton.checkTransactionDraft.mockResolvedValue({
        diesel: { ...tonDiesel, status: 'stars-fee', amount: 50n },
      });
      chains.ton.submitGasfullTransfer.mockResolvedValue({ txId: 'gasfull-hash' });

      await swapCexSubmit('ton', tonTransferOptions, 'swap-id', 180_000n);

      expect(chains.ton.submitGasfullTransfer).toHaveBeenCalledWith(tonTransferOptions);
      expect(chains.ton.submitGaslessTransfer).not.toHaveBeenCalled();
    });
  });
});

describe('pricing a relayed exchange deposit before its order exists', () => {
  const usdtAddress = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
  const options = { accountId: '0-mainnet', amount: 40_000_000n, tokenAddress: usdtAddress };
  const feeCheckDraft = {
    accountId: '0-mainnet',
    toAddress: getChainConfig('solana').feeCheckAddress,
    amount: 40_000_000n,
    tokenAddress: usdtAddress,
    payload: undefined,
    allowGasless: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('quotes the form the relayer fee of the swapped amount sent to the fee-check address', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'available', amount: 407_945n, transaction: 'tx-with-fee-payment' },
    });

    const estimate = await swapCexEstimateGaslessDeposit('solana', options);

    expect(chains.solana.checkTransactionDraft).toHaveBeenCalledWith(feeCheckDraft);
    // A fifth more is reserved for the quote to move before the deposit is sent
    expect(estimate).toEqual({ status: 'available', amount: 407_945n, feeCap: 489_534n });
  });

  it('rounds the reserved relayer fee up to a whole token unit', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'available', amount: 333_333n, transaction: 'tx-with-fee-payment' },
    });

    // 120% of 333333 units is 399999.6 units
    await expect(swapCexEstimateGaslessDeposit('solana', { ...options, amount: 33_333_300n }))
      .resolves.toEqual({ status: 'available', amount: 333_333n, feeCap: 400_000n });
  });

  it('quotes the form nothing when the relayer has no price', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      error: 'InsufficientBalance', diesel: { status: 'not-available' },
    });

    await expect(swapCexEstimateGaslessDeposit('solana', { ...options, amount: 1n })).resolves.toBeUndefined();
  });

  it('lets an order be created when the relayer fee fits under the shown one', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'available', amount: 407_945n, transaction: 'tx-with-fee-payment' },
    });

    await expect(swapCexCheckGaslessDeposit('solana', options, 489_534n)).resolves.toEqual({ isGasless: true });
    expect(chains.solana.checkTransactionDraft).toHaveBeenCalledWith(feeCheckDraft);
  });

  it('asks the relayer anew for every check instead of trusting a recent answer', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'available', amount: 407_945n, transaction: 'tx-with-fee-payment' },
    });

    await swapCexCheckGaslessDeposit('solana', options, 489_534n);
    await swapCexCheckGaslessDeposit('solana', options, 489_534n);

    expect(chains.solana.checkTransactionDraft).toHaveBeenCalledTimes(2);
  });

  it('refuses a relayer fee above the one the form showed', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'available', amount: 489_535n, transaction: 'tx-with-fee-payment' },
    });

    await expect(swapCexCheckGaslessDeposit('solana', options, 489_534n))
      .resolves.toEqual({ error: 'EvmGaslessFeeAboveLimit' });
  });

  it('refuses when neither the relayer nor the SOL balance can pay for the deposit', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      error: 'InsufficientBalance', diesel: { status: 'not-available' },
    });

    await expect(swapCexCheckGaslessDeposit('solana', options, 489_534n))
      .resolves.toEqual({ error: 'InsufficientBalance' });
  });

  it('lets an order be created when SOL arrived and the deposit no longer needs the relayer', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({ diesel: { status: 'not-available' } });

    await expect(swapCexCheckGaslessDeposit('solana', options, 489_534n)).resolves.toEqual({ isGasless: false });
  });

  it('quotes no diesel paid in stars, as the order can expire before the invoice is paid', async () => {
    chains.ton.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'stars-fee', amount: 50n, nativeAmount: 50_000_000n, remainingFee: 0n, realFee: 0n },
    });

    await expect(swapCexEstimateGaslessDeposit('ton', { ...options, tokenAddress: 'EQTonUsdt' }))
      .resolves.toBeUndefined();
  });

  it('asks the relayer whatever the native balance when the developer prefers gasless', async () => {
    chains.solana.checkTransactionDraft.mockResolvedValue({
      diesel: { status: 'available', amount: 407_945n, transaction: 'tx-with-fee-payment' },
    });

    await swapCexCheckGaslessDeposit('solana', { ...options, isGaslessPreferred: true }, 489_534n);

    expect(chains.solana.checkTransactionDraft).toHaveBeenCalledWith({ ...feeCheckDraft, isGaslessPreferred: true });
  });
});

describe('swapSubmit', () => {
  const historyItem = {
    id: 'swap-id',
    timestamp: 1,
    status: 'pendingTrusted',
    from: 'TON',
    fromAmount: '1',
    to: 'USDT',
    toAmount: '3',
  } as ApiSwapHistoryItem;

  beforeEach(() => {
    jest.clearAllMocks();
    patchSwapItem.mockReset();
    fetchStoredWallet.mockResolvedValue({ address: 'UQ-ton-wallet' });
    publishSignedMfaRequest.mockResolvedValue({ mfaRequestHash: 'mfa-request-hash' });
    chains.ton.submitOnchainSwapTransfer.mockResolvedValueOnce({ mfaRequest: { payload: 'payload' } });
  });

  it('shows an MFA swap in the history once the request is confirmed in Telegram', async () => {
    const onUpdate = jest.fn();
    initSwap(onUpdate);

    const result = await swapSubmit('ton', '0-mainnet', 'enclave-token', [], historyItem);

    const localActivityId = buildLocalTxId('swap-id');
    expect(result).toEqual({ activityId: localActivityId, swapId: 'swap-id', mfaRequestHash: 'mfa-request-hash' });
    expect(onUpdate).not.toHaveBeenCalled();

    const [[mfaRequestHash, handleConfirmation]] = registerMfaConfirmationHandler.mock.calls;
    expect(mfaRequestHash).toBe('mfa-request-hash');

    handleConfirmation('confirmed-tx-hash');

    expect(onUpdate).toHaveBeenCalledWith({
      type: 'newLocalActivities',
      accountId: '0-mainnet',
      activities: [expect.objectContaining({
        id: localActivityId,
        kind: 'swap',
        externalMsgHashNorm: 'confirmed-tx-hash',
      })],
    });
  });

  it('closes the backend swap row when the MFA request cannot be published', async () => {
    publishSignedMfaRequest.mockRejectedValue(new Error('publish failed'));

    await expect(swapSubmit('ton', '0-mainnet', 'enclave-token', [], historyItem)).rejects.toThrow('publish failed');

    expect(patchSwapItem).toHaveBeenCalledWith({
      address: 'UQ-ton-wallet',
      swapId: 'swap-id',
      authToken: 'backend-auth-token',
      error: expect.stringContaining('publish failed'),
    });
    expect(registerMfaConfirmationHandler).not.toHaveBeenCalled();
  });
});

describe('fetchSwaps', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchStoredWallet.mockResolvedValue({ address: wallet2.wallet });
    fetchStoredAccount.mockResolvedValue({ type: 'bip39', byChain: { ton: { address: wallet2.wallet } } });
    getStoredBackendAuthToken.mockResolvedValue('backend-auth-token');
  });

  it('hides the sources of the refreshed row and leaves rows hidden under other swaps untouched', async () => {
    const [pending, completed] = ['pending', 'completed'].map((status) => {
      return fixtures.nearIntentsBackend.swapRowVersions.find((row) => row.status === status)!;
    });
    swapGetHistoryItem.mockResolvedValue(completed);
    const [pendingRow] = activitiesFromBackendRows([pending]);
    const [deposit] = activitiesFromSocketMessage(socketMessage(fixtures.nearIntentsWsActions, 'finalized'), wallet2);
    const [foreignRow] = activitiesFromBackendRows(backendRowsOf(fixtures.case2Backend.history));
    const foreignChainRows = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const foreignHiddenLeg = projectSwapActivities(foreignChainRows, [foreignRow], { fromTime: 0, toTime: Infinity })
      .find(({ shouldHide }) => shouldHide)!;

    const result = await fetchSwaps(
      '0-mainnet',
      [{ id: '2545651', chain: 'ton' }],
      [pendingRow, deposit, foreignHiddenLeg],
      { forceProviderRefresh: true },
    );

    expect(swapGetHistoryItem).toHaveBeenCalledWith(wallet2.wallet, '2545651', expect.objectContaining({
      forceProviderRefresh: true,
      authToken: 'backend-auth-token',
    }));
    expect(result.patch.upsert.map(({ id, status, shouldHide }) => [id, status, shouldHide]).sort()).toEqual([
      ['2545651::backend-swap', 'completed', undefined],
      [deposit.id, 'completed', true],
    ].sort());
    expect(visible(result.patch.upsert).map(({ id }) => id)).toEqual(['2545651::backend-swap']);
  });

  describe('of a Futures deposit', () => {
    const hash = `0x${'ab'.repeat(32)}`;
    const cex = {
      payinAddress: '0xDepositAddress', payoutAddress: '0xPerpsWallet', status: 'confirming', transactionId: 'a16d2003',
    };
    const swapItem = {
      id: '4242',
      timestamp: 1_800_000_000_000,
      status: 'pending',
      from: 'ethereum:native',
      fromAmount: '0.0138',
      fromAddress: '0xPerpsWallet',
      to: 'hypercore:0x6d1e7cde53ba9467b783cb7c530ce054',
      toAmount: '20',
      networkFee: '0',
      hashes: [hash],
      transactionIds: {},
      cexLabel: 'near-intents',
      cex,
      perpsDeposit: { activityId: '22222222-2222-4222-8222-222222222222' },
    };
    const creditedItem = { ...swapItem, status: 'completed', cex: { ...cex, status: 'finished' } };
    const deposit = {
      kind: 'transaction',
      id: hash,
      timestamp: 1_800_000_000_500,
      amount: -13_800_000_000_000_000n,
      fee: 0n,
      tokenId: 'ethereum:native',
      fromAddress: '0xPerpsWallet',
      toAddress: '0xDepositAddress',
      isIncoming: false,
      normalizedAddress: '0xdepositaddress',
      status: 'completed',
      type: 'perps_deposit',
      extra: {
        perpsDeposit: {
          backendSwapId: '4242', swapId: 'a16d2003', depositAddress: '0xDepositAddress', status: 'pending',
        },
      },
    };
    const credited = { ...deposit, extra: { perpsDeposit: { ...deposit.extra.perpsDeposit, status: 'completed' } } };

    beforeEach(() => {
      getSwapItemTokenId.mockImplementation((asset: string) => asset);
    });

    it('ends the deposit once the swap kept for it is credited, and never shows that swap', async () => {
      const heldSwap = {
        ...swapItem, id: '4242::backend-swap', kind: 'swap', status: 'pendingTrusted', shouldHide: true,
      };
      swapGetHistoryItem.mockResolvedValue(creditedItem);

      const result = await fetchSwaps(
        '0-mainnet', [{ id: '4242', chain: 'ton' }], [heldSwap, deposit] as never,
      );

      expect(visible(result.patch.upsert)).toEqual([credited]);
      expect(result.patch.upsert.filter(({ shouldHide }) => shouldHide).map(({ id, status }) => [id, status]))
        .toEqual([['4242::backend-swap', 'completed']]);
    });

    it('ends the deposit by the swap its transfer names, when the backend never learned of that transfer', async () => {
      swapGetHistoryItem.mockResolvedValue({ ...creditedItem, hashes: [] });

      const result = await fetchSwaps('0-mainnet', [{ id: '4242', chain: 'ton' }], [deposit] as never);

      expect(visible(result.patch.upsert)).toEqual([credited]);
    });
  });
});

describe('SDK-owned execution quote boundary', () => {
  const owner = '0x1111111111111111111111111111111111111111';
  const recipient = '0x2222222222222222222222222222222222222222';
  const request = {
    from: BASE_USDC_MAINNET.tokenAddress, to: ARBITRUM_USDC_MAINNET.tokenAddress,
    fromAddress: owner, toAddress: recipient, fromAmount: '100', slippage: 1,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    getSwapItemTokenId.mockImplementation(jest.requireActual('../common/swap').getSwapItemTokenId);
    fetchStoredAccount.mockResolvedValue({
      byChain: { base: { address: owner }, arbitrum: { address: recipient } },
    });
    fetchStoredWallet.mockResolvedValue({ version: 'W5' });
    getBackendConfigCache.mockResolvedValue({ swapVersion: 3 });
    callBackendPost.mockImplementation((path: string) => Promise.resolve(path === '/swap/estimate' ? {
      route: 'dex', chain: 'base', dexRouterLabel: 'layerzero',
      from: `base:${BASE_USDC_MAINNET.tokenAddress}`, to: `arbitrum:${ARBITRUM_USDC_MAINNET.tokenAddress}`,
      fromAmount: '100', toAmount: '99', toMinAmount: '98', slippage: 1,
      ourFee: '0', ourFeeMode: 'included', networkFee: '0.001', realNetworkFee: '0.001',
      vtNativeFeeBudget: '0.004', swapFee: '0', swapFeePercent: 0, impact: 0,
    } : { route: 'dex', chain: 'base', id: 'vt-swap', transaction: '{}' }));
  });

  it('uses the existing app contract without selected-tokenId fields or an estimate handle', async () => {
    const estimate = await swapEstimate('account', { ...request, nativeBalance: '9.007199254740993123' });
    if (!('route' in estimate) || estimate.route !== 'dex') throw new Error('Expected DEX quote');
    expect(estimate).not.toHaveProperty('vtNativeFeeBudget');
    expect(estimate).not.toHaveProperty('estimateId');
    expect(estimate).not.toHaveProperty('ourFeeMode');
    expect(estimate).toMatchObject({
      ourFee: '0',
    });
    await swapBuildTransfer('account', 'enclave', {
      ...request, dexRouterLabel: estimate.dexRouterLabel,
      networkFee: estimate.realNetworkFee, ourFee: estimate.ourFee, toMinAmount: estimate.toMinAmount,
    });
    expect(callBackendPost).toHaveBeenCalledWith('/swap/estimate', {
      from: `base:${BASE_USDC_MAINNET.tokenAddress}`, to: `arbitrum:${ARBITRUM_USDC_MAINNET.tokenAddress}`,
      fromAddress: owner, toAddress: recipient, fromAmount: '100', slippage: 1, swapVersion: 3,
      walletVersion: undefined, historyAddress: undefined, nativeBalance: '9.007199254740993123',
    }, expect.any(Object));
    expect(callBackendPost).toHaveBeenCalledWith('/swap/buildTransaction', {
      from: `base:${BASE_USDC_MAINNET.tokenAddress}`, to: `arbitrum:${ARBITRUM_USDC_MAINNET.tokenAddress}`,
      fromAddress: owner, toAddress: recipient, fromAmount: '100', slippage: 1,
      dexRouterLabel: 'layerzero', networkFee: '0.001', ourFee: '0', toMinAmount: '98',
      vtNativeFeeBudget: '0.004', walletVersion: 'W5', swapVersion: 3, isMsgHashMode: true,
    }, { authToken: 'backend-auth-token' });
    expect(chains.base.buildOnchainSwapTransfer).toHaveBeenCalledWith(expect.objectContaining({
      accountId: 'account', request: expect.objectContaining({
        from: request.from, to: request.to, ourFee: '0',
      }),
    }));
  });

  it('preserves precise client balances, zero and omitted fields in the HTTP body', async () => {
    setEnvironment({});
    const originalFetch = globalThis.fetch;
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true, status: 200, json: () => Promise.resolve({ error: 'Pair not found' }),
    });
    globalThis.fetch = fetchMock;
    try {
      const backend = jest.requireActual<typeof import('../common/backend')>('../common/backend');
      const ton = { from: TON_USDT_MAINNET.tokenAddress, to: 'TON', fromAddress: 'ton-wallet', toAmount: '1.25' };
      const base = { ...request, from: `base:${BASE_USDC_MAINNET.tokenAddress}`, to: 'arbitrum:native' };
      const cases = [
        [{ ...ton, nativeBalance: '0.262988684', toncoinBalance: '0.262988684', shouldTryDiesel: true }],
        [{ ...base, nativeBalance: '9.007199254740993123' }],
        [{ ...base, nativeBalance: '0' }],
        [base],
        // eslint-disable-next-line no-null/no-null
        [{ ...base, nativeBalance: null }, base],
        [{ ...base, fromAddress: undefined, cexLabel: 'changelly' }],
        [{ ...ton, toncoinBalance: '0.262988684', shouldTryDiesel: true }],
      ] as const;

      for (const [input, expected = input] of cases) {
        callBackendPost.mockImplementationOnce(backend.callBackendPost);
        await swapEstimate('account', input as Parameters<typeof swapEstimate>[1]);

        const [url, init] = fetchMock.mock.lastCall!;
        expect(new URL(url).pathname).toBe('/swap/estimate');
        expect(init.method).toBe('POST');
        expect(JSON.parse(init.body)).toEqual({ ...JSON.parse(JSON.stringify(expected)), swapVersion: 3 });
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

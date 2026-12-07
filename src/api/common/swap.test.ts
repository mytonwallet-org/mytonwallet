import type { ApiActivity } from '../types';

import {
  ARC,
  BASE_USDC_MAINNET,
  ETH,
  ETH_USDT_MAINNET,
  HYPERLIQUID,
  MONAD,
  OPTIMISM,
  ROBINHOOD,
  SOLANA,
  SOLANA_USDC_MAINNET,
  TONCOIN,
} from '../../config';
import { getChainByTokenId } from '../../util/tokens';
import { getPerpsWallet } from '../methods/perps';
import { fetchStoredAccount } from './accounts';
import { callBackendPost } from './backend';
import { getBackendConfigCache } from './cache';
import {
  canHaveBackendDexSwap,
  getBackendDexHistoryAssetFilter,
  getSwapHistoryTokenFilter,
  getSwapItemTokenId,
  isBackendDexTokenId,
  swapItemToActivity,
  swapReplaceActivities,
} from './swap';

jest.mock('./accounts', () => ({
  ...jest.requireActual('./accounts'),
  fetchStoredAccount: jest.fn(),
}));
jest.mock('./backend', () => ({
  ...jest.requireActual('./backend'),
  callBackendPost: jest.fn(),
}));
jest.mock('./cache', () => ({
  ...jest.requireActual('./cache'),
  getBackendConfigCache: jest.fn(),
}));
// The perps module loads every chain and the dapp protocols, whose start-up reads are not mocked here
jest.mock('../methods/perps', () => ({ getPerpsWallet: jest.fn(), perpsGetActivities: jest.fn() }));

const SOLANA_EXAMPLE_MINT = 'AymATz4TCL9sWNEEV9Kvyz45CHVhDZ6kUgjTJPzLpU9P';

describe('swapItemToActivity fee details', () => {
  const cexItem = {
    id: 'swap-id',
    from: SOLANA_USDC_MAINNET.tokenId,
    to: TONCOIN.tokenId,
    hashes: ['deposit-signature'],
    transactionIds: {},
    cex: { payinAddress: 'deposit', payoutAddress: 'destination', transactionId: 'provider-id', status: 'waiting' },
  };

  it('asks the chain who paid the fee of a sent Solana token deposit', () => {
    expect(swapItemToActivity(cexItem as any).shouldLoadDetails).toBe(true);
  });

  it('asks nothing while the deposit is not sent, or where no relayer serves it', () => {
    expect(swapItemToActivity({ ...cexItem, hashes: [] } as any).shouldLoadDetails).toBe(false);
    expect(swapItemToActivity({ ...cexItem, from: SOLANA.tokenId } as any).shouldLoadDetails).toBe(false);
    expect(swapItemToActivity({ ...cexItem, from: TONCOIN.tokenId, to: SOLANA.tokenId } as any).shouldLoadDetails)
      .toBe(false);
  });
});

describe('getSwapItemTokenId', () => {
  it('passes legacy backend asset ids through unchanged', () => {
    expect(getSwapItemTokenId('solana-usdc')).toBe('solana-usdc');
    expect(getSwapItemTokenId('usdctrx', 'tron')).toBe('usdctrx');
    expect(getSwapItemTokenId('btc', 'bitcoin')).toBe('btc');
  });

  it('maps legacy TON symbol to the frontend TON tokenId', () => {
    expect(getSwapItemTokenId('TON')).toBe(TONCOIN.tokenId);
  });

  it('uses chain context for legacy raw token addresses in locally-created swap items', () => {
    expect(getSwapItemTokenId(SOLANA_USDC_MAINNET.tokenAddress, 'solana')).toBe(SOLANA_USDC_MAINNET.tokenId);
  });

  it('maps canonical token ID native assets to frontend native token tokenIds', () => {
    expect(getSwapItemTokenId('ton:native')).toBe(TONCOIN.tokenId);
    expect(getSwapItemTokenId('solana:native')).toBe('solana:native');
  });

  it('maps known canonical token ID token addresses to frontend token tokenIds', () => {
    expect(getSwapItemTokenId(`solana:${SOLANA_USDC_MAINNET.tokenAddress}`)).toBe(SOLANA_USDC_MAINNET.tokenId);
    expect(getSwapItemTokenId(`ethereum:${ETH_USDT_MAINNET.tokenAddress}`)).toBe(ETH_USDT_MAINNET.tokenId);
  });

  it('builds a frontend token tokenId for unknown canonical token ID token addresses', () => {
    expect(getSwapItemTokenId(`solana:${SOLANA_EXAMPLE_MINT}`)).toBe(
      'solana:AymATz4TCL9sWNEEV9Kvyz45CHVhDZ6kUgjTJPzLpU9P',
    );
  });

  it('does not require chain context for CEX cross-chain asset ids', () => {
    const activity = swapItemToActivity({
      id: '42',
      timestamp: 1,
      from: `solana:${SOLANA_EXAMPLE_MINT}`,
      fromAmount: '1',
      fromAddress: 'EQ-address',
      to: 'ton:native',
      toAmount: '2',
      status: 'pending',
      hashes: [],
      transactionIds: {},
      exchanger: 'near-intents',
      cexLabel: 'near-intents',
      cex: { status: 'waiting', transactionId: 'correlation-id' },
    } as any);

    expect(activity.from).toBe('solana:AymATz4TCL9sWNEEV9Kvyz45CHVhDZ6kUgjTJPzLpU9P');
    expect(activity.to).toBe(TONCOIN.tokenId);
  });
});

describe('the swap the backend keeps for a Futures deposit', () => {
  it('is hidden from the moment it becomes an activity, whatever projects it later', () => {
    const item = {
      id: '4242', timestamp: 1,
      from: 'ethereum:native', fromAmount: '0.0138', fromAddress: '0x123',
      to: 'hypercore:0x6d1e7cde53ba9467b783cb7c530ce054', toAmount: '20',
      status: 'pending', hashes: [], transactionIds: {}, cexLabel: 'near-intents',
      cex: { status: 'waiting', transactionId: 'a16d2003' },
    };

    expect(swapItemToActivity({ ...item, perpsDeposit: { activityId: 'activity-1' } } as any).shouldHide).toBe(true);
    expect(swapItemToActivity(item as any).shouldHide).toBeUndefined();
  });
});

describe('LI.FI history mapping', () => {
  it('keeps the actual alternate token and amount distinct from the original quote', () => {
    const activity = swapItemToActivity({
      id: '42', timestamp: 1,
      from: 'ethereum:native', fromAmount: '1', fromAddress: '0x123',
      to: 'arbitrum:0x3333333333333333333333333333333333333333', toAmount: '0.975',
      status: 'completed', hashes: [], transactionIds: {}, exchanger: 'lifi',
      lifi: {
        outcome: 'partial', quotedTo: 'arbitrum:0x1111111111111111111111111111111111111111',
        quotedToAmount: '1',
        received: {
          chain: 'arbitrum', tokenAddress: '0x3333333333333333333333333333333333333333',
          symbol: 'USDT', decimals: 6, amount: '0.975',
        },
      },
    } as any);

    expect(activity.to).toBe('arbitrum:0x3333333333333333333333333333333333333333');
    expect(activity.toAmount).toBe('0.975');
    expect(activity.lifi?.outcome).toBe('partial');
    expect(activity.lifi?.quotedToAmount).toBe('1');
  });

  it('preserves terminal refund as a failed swap with refunded funds shown separately', () => {
    const activity = swapItemToActivity({
      id: '43', timestamp: 1,
      from: 'ethereum:native', fromAmount: '1', fromAddress: '0x123',
      to: 'ethereum:native', toAmount: '0.99',
      status: 'failed', hashes: [], transactionIds: {}, exchanger: 'lifi',
      lifi: { outcome: 'refunded', quotedTo: 'arbitrum:native', quotedToAmount: '1' },
    } as any);

    expect(activity.status).toBe('failed');
    expect(activity.lifi?.outcome).toBe('refunded');
    expect(activity.lifi?.quotedTo).toBe('arbitrum:native');
  });
});

describe('getSwapHistoryTokenFilter', () => {
  it('keeps the existing DB-id wire for CEX history filters', () => {
    expect(getSwapHistoryTokenFilter(TONCOIN.tokenId)).toBe('TON');
    expect(getSwapHistoryTokenFilter(SOLANA.tokenId)).toBe('sol');
    expect(getSwapHistoryTokenFilter(ETH.tokenId)).toBe('eth');
    expect(getSwapHistoryTokenFilter('tron:native')).toBe('trx');
    expect(getSwapHistoryTokenFilter(ETH_USDT_MAINNET.tokenId)).toBe(ETH_USDT_MAINNET.tokenAddress);
  });
});

describe('backend DEX history reconciliation helpers', () => {
  it('recognizes TON and backend-supported EVM tokenIds as backend DEX candidates', () => {
    expect(isBackendDexTokenId(TONCOIN.tokenId)).toBe(true);
    expect(isBackendDexTokenId(ETH.tokenId)).toBe(true);
    expect(isBackendDexTokenId(BASE_USDC_MAINNET.tokenId)).toBe(true);
    expect(isBackendDexTokenId(OPTIMISM.tokenId)).toBe(true);
    expect(isBackendDexTokenId(MONAD.tokenId)).toBe(true);
    expect(isBackendDexTokenId(HYPERLIQUID.tokenId)).toBe(true);
    expect(isBackendDexTokenId(ROBINHOOD.tokenId)).toBe(true);
    expect(isBackendDexTokenId(ARC.tokenId)).toBe(true);
    expect(canHaveBackendDexSwap(TONCOIN.tokenId, [])).toBe(true);
    expect(canHaveBackendDexSwap(ETH.tokenId, [])).toBe(true);
  });

  it.each([
    [ROBINHOOD.tokenId, 'robinhood', ROBINHOOD.symbol],
    [ARC.tokenId, 'arc', ARC.symbol],
  ])('loads backend DEX history for %s activities', async (tokenId, chain, asset) => {
    expect(getChainByTokenId(tokenId)).toBe(chain);
    jest.mocked(fetchStoredAccount).mockResolvedValue({
      byChain: { ton: { address: 'EQ-history' }, [chain]: { address: '0xwallet' } },
    } as never);
    jest.mocked(getBackendConfigCache).mockResolvedValue({ swapVersion: 2 } as never);
    jest.mocked(callBackendPost).mockResolvedValue([]);
    jest.mocked(callBackendPost).mockClear();

    const chainActivities = [activity({ tokenId })];
    expect(await swapReplaceActivities('0-mainnet', chainActivities, tokenId)).toEqual(chainActivities);
    expect(callBackendPost).toHaveBeenCalledWith('/swap/history/EQ-history', expect.objectContaining({
      asset,
      isCex: false,
    }), expect.any(Object));
  });

  it('labels a Near Intents deposit from the journal window', async () => {
    const hash = 'r88RK47qBJ8W2wtnyP8nOa0jNVLUfmr+Lax4yaLepZw=';
    jest.mocked(fetchStoredAccount).mockResolvedValue({ byChain: {} } as never);
    jest.mocked(getPerpsWallet).mockResolvedValue({ address: '0xabc' } as never);
    jest.mocked(callBackendPost).mockResolvedValue({
      contexts: [{
        context: {
          fundingSource: 'nearIntents',
          depositTxHash: hash,
          depositAddress: 'deposit.near',
        },
      }],
    });

    const [labeled] = await swapReplaceActivities('0-mainnet', [{
      id: 'other-tx',
      kind: 'transaction',
      timestamp: 1_000_000,
      isIncoming: false,
      externalMsgHashNorm: hash,
    } as ApiActivity]);

    expect(labeled).toMatchObject({ id: 'other-tx', type: 'perps_deposit' });
    expect(callBackendPost).toHaveBeenCalledWith('/perps/enrichActivities', {
      chain: 'hyperliquid',
      address: '0xabc',
      startTime: 1_000_000 - 10 * 60 * 1000,
      endTime: 1_000_000 + 10 * 60 * 1000,
    });
    expect(getPerpsWallet).toHaveBeenCalledWith('0-mainnet');
  });

  it('names the NEAR Intents swap of a deposit the journal knows', async () => {
    const hash = 'r88RK47qBJ8W2wtnyP8nOa0jNVLUfmr+Lax4yaLepZw=';
    jest.mocked(fetchStoredAccount).mockResolvedValue({ byChain: {} } as never);
    jest.mocked(getPerpsWallet).mockResolvedValue({ address: '0xabc' } as never);
    jest.mocked(callBackendPost).mockResolvedValue({
      contexts: [{
        context: {
          fundingSource: 'nearIntents',
          depositTxHash: hash,
          correlationId: 'swap-1',
          depositAddress: 'UQDeposit',
          depositMemo: 'memo-1',
        },
      }],
    });

    const [labeled] = await swapReplaceActivities('0-mainnet', [{
      id: 'other-tx',
      kind: 'transaction',
      timestamp: 1_000_000,
      isIncoming: false,
      externalMsgHashNorm: hash,
      extra: { queryId: '7' },
    } as ApiActivity]);

    expect(labeled.extra).toEqual({
      queryId: '7',
      perpsDeposit: { swapId: 'swap-1', depositAddress: 'UQDeposit', depositMemo: 'memo-1' },
    });
  });

  it('leaves out the memo of a deposit the journal reports without one', async () => {
    const hash = `0x${'ab'.repeat(32)}`;
    jest.mocked(fetchStoredAccount).mockResolvedValue({ byChain: {} } as never);
    jest.mocked(getPerpsWallet).mockResolvedValue({ address: '0xabc' } as never);
    jest.mocked(callBackendPost).mockResolvedValue({
      contexts: [{
        context: {
          fundingSource: 'nearIntents',
          depositTxHash: hash,
          correlationId: 'swap-1',
          depositAddress: '0xDeposit',
          // eslint-disable-next-line no-null/no-null
          depositMemo: null,
        },
      }],
    });

    const [labeled] = await swapReplaceActivities('0-mainnet', [{
      id: hash,
      kind: 'transaction',
      timestamp: 1_000_000,
      isIncoming: false,
    } as ApiActivity]);

    expect(labeled.extra?.perpsDeposit).toStrictEqual({ swapId: 'swap-1', depositAddress: '0xDeposit' });
  });

  it('follows a Futures deposit by its swap, whatever token paid for it', async () => {
    const hash = `0x${'ab'.repeat(32)}`;
    // A token no cross-chain swap of the wallet takes, so nothing but the deposit asks for the swap history
    const tokenId = 'ethereum:0x1111111111111111111111111111111111111111';
    const cex = {
      payinAddress: '0xDepositAddress', payoutAddress: '0xabc', status: 'exchanging', transactionId: 'a16d2003',
    };
    jest.mocked(fetchStoredAccount).mockResolvedValue({
      byChain: { ton: { address: 'UQ-history' }, ethereum: { address: '0xabc' } },
    } as never);
    jest.mocked(getPerpsWallet).mockResolvedValue({ address: '0xabc' } as never);
    jest.mocked(getBackendConfigCache).mockResolvedValue({ swapVersion: 3 } as never);
    jest.mocked(callBackendPost).mockClear();
    jest.mocked(callBackendPost).mockImplementation((url) => Promise.resolve(
      url === '/perps/enrichActivities'
        ? { contexts: [{ context: { fundingSource: 'nearIntents', depositTxHash: hash, swapId: '4242' } }] }
        : url === '/swap/history/by-addresses'
          ? [{
            id: '4242', timestamp: 1_000_000, status: 'pending', from: tokenId, fromAmount: '5', fromAddress: '0xabc',
            to: 'hypercore:0x6d1e7cde53ba9467b783cb7c530ce054', toAmount: '20', networkFee: '0', hashes: [hash],
            transactionIds: {}, cexLabel: 'near-intents', cex, perpsDeposit: { activityId: 'activity-1' },
          }]
          : [],
    ) as never);

    const result = await swapReplaceActivities('0-mainnet', [{
      id: hash, kind: 'transaction', tokenId, timestamp: 1_000_000, isIncoming: false, status: 'completed',
    } as ApiActivity]);

    expect(callBackendPost).toHaveBeenCalledWith(
      '/swap/history/by-addresses', expect.objectContaining({ isCex: true, hashes: [hash] }), expect.any(Object),
    );
    expect(result.filter(({ shouldHide }) => !shouldHide)).toEqual([expect.objectContaining({
      id: hash,
      kind: 'transaction',
      type: 'perps_deposit',
      status: 'completed',
      extra: {
        perpsDeposit: {
          backendSwapId: '4242', swapId: 'a16d2003', depositAddress: '0xDepositAddress', status: 'pending',
        },
      },
    })]);
    expect(result.filter(({ shouldHide }) => shouldHide).map(({ id }) => id)).toEqual(['4242::backend-swap']);
  });

  it('names a Futures deposit the journal knows when the swap history is unavailable', async () => {
    const hash = `0x${'ab'.repeat(32)}`;
    jest.mocked(fetchStoredAccount).mockResolvedValue({
      byChain: { ton: { address: 'UQ-history' }, ethereum: { address: '0xabc' } },
    } as never);
    jest.mocked(getPerpsWallet).mockResolvedValue({ address: '0xabc' } as never);
    jest.mocked(getBackendConfigCache).mockResolvedValue({ swapVersion: 3 } as never);
    jest.mocked(callBackendPost).mockImplementation((url) => (
      url === '/perps/enrichActivities'
        ? Promise.resolve({
          contexts: [{
            context: {
              fundingSource: 'nearIntents', depositTxHash: hash, correlationId: 'a16d2003',
              depositAddress: '0xDepositAddress', swapId: '4242',
            },
          }],
        })
        : Promise.reject(new Error('Unavailable'))
    ) as never);

    const [deposit] = await swapReplaceActivities('0-mainnet', [{
      id: hash, kind: 'transaction', tokenId: 'ethereum:native', timestamp: 1_000_000, isIncoming: false,
      status: 'completed',
    } as ApiActivity]);

    expect(deposit).toMatchObject({ id: hash, type: 'perps_deposit', status: 'completed' });
    expect(deposit.extra?.perpsDeposit).toStrictEqual({ swapId: 'a16d2003', depositAddress: '0xDepositAddress' });
  });

  it('keeps unsupported non-backend-DEX chains out of backend DEX history', () => {
    expect(isBackendDexTokenId(SOLANA.tokenId)).toBe(false);
    expect(canHaveBackendDexSwap(SOLANA.tokenId, [])).toBe(false);
    expect(canHaveBackendDexSwap(undefined, [activity({ tokenId: SOLANA.tokenId })])).toBe(false);
  });

  it('detects backend DEX candidates from activity token tokenIds when no tokenId filter is selected', () => {
    expect(canHaveBackendDexSwap(undefined, [activity({ tokenId: ETH.tokenId })])).toBe(true);
    expect(canHaveBackendDexSwap(undefined, [swapActivity({
      from: ETH.tokenId,
      to: BASE_USDC_MAINNET.tokenId,
    })])).toBe(true);
  });

  it('uses backend asset ids for backend DEX history filters', () => {
    expect(getBackendDexHistoryAssetFilter(TONCOIN.tokenId)).toBe('TON');
    expect(getBackendDexHistoryAssetFilter(ETH.tokenId)).toBe(ETH.symbol);
    expect(getBackendDexHistoryAssetFilter(BASE_USDC_MAINNET.tokenId)).toBe(BASE_USDC_MAINNET.tokenAddress);
  });
});

function activity({ tokenId }: { tokenId: string }): ApiActivity {
  return {
    id: 'tx-id',
    kind: 'transaction',
    timestamp: 1,
    tokenId,
  } as ApiActivity;
}

function swapActivity({ from, to }: { from: string; to: string }): ApiActivity {
  return {
    id: 'swap-id',
    kind: 'swap',
    timestamp: 1,
    from,
    to,
  } as ApiActivity;
}

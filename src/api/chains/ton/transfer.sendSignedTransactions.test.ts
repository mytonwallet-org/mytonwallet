import { beginCell } from '@ton/core';

import { ApiCommonError, ApiTransactionError } from '../../types';

import { TonBroadcastRefusedError, TonBroadcastUnknownError } from './util/broadcastOutcome';
import { sendExternal } from './util/sendExternal';
import { getTonClient } from './util/tonCore';
import { fetchStoredChainAccount, fetchStoredWallet } from '../../common/accounts';
import { withoutTransferConcurrency } from '../../common/preventTransferConcurrency';
import { ApiServerError } from '../../errors';
import { resolveTransactionError, sendSignedTransactions, submitMultiTransferWithMfa } from './transfer';
import { getTonWallet, getWalletInfo } from './wallet';

jest.mock('../../common/accounts', () => ({
  fetchStoredWallet: jest.fn(),
  fetchStoredChainAccount: jest.fn(),
}));

jest.mock('./util/sendExternal', () => ({
  sendExternal: jest.fn(),
}));

jest.mock('./util/tonCore', () => ({
  getTonClient: jest.fn(),
}));

jest.mock('./wallet', () => ({
  getTonWallet: jest.fn(),
  getWalletInfo: jest.fn(),
}));

describe('sendSignedTransactions', () => {
  let walletSeqno: number;
  let walletAddress: string;

  beforeEach(() => {
    jest.useFakeTimers();
    walletSeqno = 5;
    walletAddress = `wallet-address-${Math.random()}`;
    jest.mocked(fetchStoredWallet).mockImplementation(() => Promise.resolve({
      address: walletAddress,
      isInitialized: true,
    } as Awaited<ReturnType<typeof fetchStoredWallet>>));
    jest.mocked(getTonClient).mockReturnValue({} as ReturnType<typeof getTonClient>);
    jest.mocked(getTonWallet).mockReturnValue({} as ReturnType<typeof getTonWallet>);
    jest.mocked(getWalletInfo).mockImplementation(() => Promise.resolve({
      seqno: walletSeqno,
    } as Awaited<ReturnType<typeof getWalletInfo>>));
    jest.mocked(sendExternal).mockResolvedValue({
      boc: 'first-boc',
      msgHash: 'first-hash',
      msgHashNormalized: 'first-normalized-hash',
    } as Awaited<ReturnType<typeof sendExternal>>);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  it('does not send the next pre-signed BOC when the previous seqno does not advance before timeout', async () => {
    const base64 = beginCell().endCell().toBoc().toString('base64');
    const resultPromise = sendSignedTransactions('1-mainnet', [
      { chain: 'ton', payload: { base64, seqno: 5 } },
      { chain: 'ton', payload: { base64, seqno: 6 } },
    ]);

    await jest.advanceTimersByTimeAsync(60_000);

    await expect(resultPromise).resolves.toEqual([{ boc: 'first-boc', msgHashNormalized: 'first-normalized-hash' }]);
    expect(sendExternal).toHaveBeenCalledTimes(1);
  });

  it('keeps the queue occupied after a final accepted BOC until wallet seqno advances', async () => {
    const base64 = beginCell().endCell().toBoc().toString('base64');
    const sentPromise = sendSignedTransactions('1-mainnet', [
      { chain: 'ton', payload: { base64, seqno: 5 } },
    ]);

    await expect(sentPromise).resolves.toEqual([{ boc: 'first-boc', msgHashNormalized: 'first-normalized-hash' }]);

    const order: string[] = [];
    const queuedAfterTonConnect = withoutTransferConcurrency('mainnet', walletAddress, () => {
      order.push('next');
    });

    await jest.advanceTimersByTimeAsync(999);
    expect(order).toEqual([]);

    walletSeqno = 6;
    await jest.advanceTimersByTimeAsync(1);
    await queuedAfterTonConnect;

    expect(order).toEqual(['next']);
    expect(sendExternal).toHaveBeenCalledTimes(1);
  });

  it('still maps immediate seqno mismatch errors to ConcurrentTransaction', async () => {
    jest.mocked(sendExternal).mockRejectedValueOnce(new TonBroadcastRefusedError('seqnoTaken', new ApiServerError('')));
    const base64 = beginCell().endCell().toBoc().toString('base64');

    await expect(sendSignedTransactions('1-mainnet', [
      { chain: 'ton', payload: { base64, seqno: 5 } },
    ])).resolves.toEqual({ error: ApiTransactionError.ConcurrentTransaction });
  });

  it('does not sign or broadcast a new batch while the preceding seqno is unconsumed', async () => {
    jest.mocked(fetchStoredChainAccount).mockResolvedValue({
      type: 'ton', byChain: { ton: { address: walletAddress, version: 'v4R2', index: 0 } },
    } as Awaited<ReturnType<typeof fetchStoredChainAccount>>);
    const signTransactions = jest.fn();
    const signer = { signTransactions } as unknown as Parameters<typeof submitMultiTransferWithMfa>[0]['signer'];

    const result = await submitMultiTransferWithMfa({
      accountId: '1-mainnet', signer, messages: [], previousSeqno: walletSeqno,
    });

    expect(result).toEqual({ error: ApiTransactionError.ConcurrentTransaction });
    expect(signTransactions).not.toHaveBeenCalled();
    expect(sendExternal).not.toHaveBeenCalled();
  });
});

it.each([
  ['an expired message', new TonBroadcastRefusedError('expired', new ApiServerError('', 400)),
    ApiTransactionError.IncorrectDeviceTime],
  ['a taken seqno', new TonBroadcastRefusedError('seqnoTaken', new ApiServerError('', 400)),
    ApiTransactionError.ConcurrentTransaction],
  ['a rejected request', new TonBroadcastRefusedError('rejected', new ApiServerError('rejected request', 400)),
    'rejected request'],
  ['a failed server', new ApiServerError('server failed', 500), ApiCommonError.ServerError],
  ['an unknown outcome', new TonBroadcastUnknownError(new ApiServerError('server failed', 500)),
    ApiTransactionError.UnsuccesfulTransfer],
])('maps %s to its display error', (_, error, expected) => {
  expect(resolveTransactionError(error)).toBe(expected);
});

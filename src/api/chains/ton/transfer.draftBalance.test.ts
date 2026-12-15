import '../../../util/bigintPatch';

import { Address, beginCell } from '@ton/core';

import { ApiCommonError, ApiTransactionDraftError, ApiTransactionError } from '../../types';

import { DEFAULT_RETRIES } from '../../../config';
import { resetFetchStateForTests } from '../../../util/fetch';
import { sendExternal } from './util/sendExternal';
import { getSigner } from './util/signer';
import { TonClient } from './util/TonClient';
import * as tonCore from './util/tonCore';
import * as contractsUtil from './contracts/util';
import { fetchStoredChainAccount } from '../../common/accounts';
import { ApiServerError } from '../../errors';
import { emulateTransaction } from './emulation';
import * as mfaRefill from './mfaRefill';
import { buildReserveKeyBinding, rememberPreparedReserveKeyBinding } from './reserveKeyBinding';
import { checkMultiTransactionDraft, submitGasfullTransfer } from './transfer';
import { getContractInfo, getWalletInfo } from './wallet';

const mockRunMethod = jest.fn();

jest.mock('../../common/accounts', () => ({ fetchStoredChainAccount: jest.fn() }));
jest.mock('./util/signer', () => ({ ...jest.requireActual('./util/signer'), getSigner: jest.fn() }));
jest.mock('./util/sendExternal', () => ({
  ...jest.requireActual('./util/sendExternal'),
  sendExternal: jest.fn().mockResolvedValue({ msgHash: 'hash', msgHashNormalized: 'normalized' }),
}));
jest.mock('./util/sendBocRetry', () => ({
  ...jest.requireActual('./util/sendBocRetry'),
  waitUntilWalletSeqnoChanges: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./wallet', () => ({
  ...jest.requireActual('./wallet'),
  getWalletInfo: jest.fn(),
  getContractInfo: jest.fn(),
}));
jest.mock('./address', () => ({ resolveAddress: (_network: string, address: string) => Promise.resolve({ address }) }));
jest.mock('./emulation', () => ({ emulateTransaction: jest.fn() }));
jest.mock('../../../util/abortSignal', () => ({
  ...jest.requireActual('../../../util/abortSignal'),
  pauseWithAbortSignal: jest.fn(() => Promise.resolve()),
}));

describe('multi-transaction draft affordability', () => {
  const address = new Address(0, Buffer.alloc(32, 1)).toString();
  const messages = [{ toAddress: address, amount: 100_000_000n }];

  beforeEach(() => {
    jest.spyOn(tonCore, 'getTonClient').mockReturnValue({
      runMethodWithError: mockRunMethod,
    } as unknown as ReturnType<typeof tonCore.getTonClient>);
    jest.mocked(getContractInfo).mockResolvedValue({
      isInitialized: true,
    } as Awaited<ReturnType<typeof getContractInfo>>);
    jest.mocked(fetchStoredChainAccount).mockResolvedValue({
      type: 'ton',
      byChain: { ton: { address, version: 'v4R2', publicKey: '00'.repeat(32), index: 0 } },
    });
    jest.mocked(getSigner).mockReturnValue({
      isMock: true,
      signTransactions: jest.fn().mockResolvedValue([beginCell().endCell()]),
    } as unknown as ReturnType<typeof getSigner>);
    jest.mocked(getWalletInfo).mockResolvedValue({
      address, balance: 500_000_000n, seqno: 5, isInitialized: true,
    });
    jest.mocked(emulateTransaction).mockResolvedValue({
      networkFee: 1_000_000n,
    } as Awaited<ReturnType<typeof emulateTransaction>>);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('broadcast outcome', () => {
    function submitPlain() {
      return submitGasfullTransfer({
        accountId: '0-mainnet', toAddress: address, amount: 1_000_000n, fee: 5_000_000n, enclaveToken: 'token',
      });
    }

    it('reports a lost answer of the node as an unknown outcome', async () => {
      jest.mocked(sendExternal).mockRejectedValueOnce(new ApiServerError('Request timed out', 504));

      await expect(submitPlain()).resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
    });

    it('reports a retry that meets the used sequence number as an unknown outcome', async () => {
      jest.mocked(sendExternal).mockRejectedValueOnce(
        new ApiServerError('LITE_SERVER_UNKNOWN: cannot apply external message: exitcode=33, steps=12'),
      );

      await expect(submitPlain()).resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
    });

    it('keeps the message of a node that answered with a bad request', async () => {
      jest.mocked(sendExternal).mockRejectedValueOnce(new ApiServerError('Message is too large', 400));

      await expect(submitPlain()).resolves.toEqual({ error: 'Message is too large' });
    });

    it.each([
      'duplicate message',
      'Too old seqno',
      'cannot apply external message to current state: exitcode=33',
      'cannot apply external message to current state: exitcode=136, steps=27',
    ])('reports "%s" from an attempt of an unknown number as an unknown outcome', async (message) => {
      jest.mocked(sendExternal).mockRejectedValueOnce(new ApiServerError(message, 400));

      await expect(submitPlain()).resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
    });

    describe('by the attempt that received the answer', () => {
      const { sendExternal: sendExternalToNode } = jest.requireActual<typeof import('./util/sendExternal')>(
        './util/sendExternal',
      );
      const originalFetch = global.fetch;
      let fetchMock: jest.Mock;

      beforeEach(() => {
        resetFetchStateForTests();
        fetchMock = jest.fn();
        (global as unknown as { fetch: jest.Mock }).fetch = fetchMock;
        jest.mocked(tonCore.getTonClient).mockReturnValue(
          new TonClient({ endpoint: 'https://toncenter.test/api/v2/jsonRPC' }),
        );
      });

      afterEach(() => {
        global.fetch = originalFetch;
      });

      function answer(status: number, error: string) {
        return {
          status, ok: false, json: () => Promise.resolve({ error }), headers: { get: () => undefined },
        } as unknown as Response;
      }

      function rejection(exitCode: number) {
        return answer(500, 'LITE_SERVER_UNKNOWN: cannot apply external message to current state : External message '
          + 'was not accepted\nCannot run message on account: inbound external message rejected by transaction:\n'
          + `exitcode=${exitCode}, steps=27, gas_used=0`);
      }

      function lostAnswers() {
        return [
          ['a dropped connection', new TypeError('Failed to fetch')],
          ['an HTTP 503', answer(503, 'Service Unavailable')],
        ] as const;
      }

      async function submitWithAnswers(...answers: (Response | Error)[]) {
        answers.forEach((nodeAnswer) => {
          if (nodeAnswer instanceof Error) {
            fetchMock.mockRejectedValueOnce(nodeAnswer);
          } else {
            fetchMock.mockResolvedValueOnce(nodeAnswer);
          }
        });
        jest.mocked(sendExternal).mockImplementationOnce(sendExternalToNode);

        const result = await submitPlain();
        expect(fetchMock).toHaveBeenCalledTimes(answers.length);

        return result;
      }

      it('reports an HTTP 422 on the first attempt as a server error', async () => {
        await expect(submitWithAnswers(answer(422, 'Unprocessable Entity')))
          .resolves.toEqual({ error: ApiCommonError.ServerError });
      });

      it.each([33, 133])('reports the taken sequence number (exitcode=%d) on the first attempt as a concurrent '
        + 'transaction', async (exitCode) => {
        await expect(submitWithAnswers(rejection(exitCode)))
          .resolves.toEqual({ error: ApiTransactionError.ConcurrentTransaction });
      });

      it.each(lostAnswers())('reports the taken sequence number after %s as an unknown outcome', async (_, lost) => {
        await expect(submitWithAnswers(lost, rejection(33)))
          .resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
      });

      it.each([35, 36, 136])('reports an expired message (exitcode=%d) on the first attempt as a wrong device '
        + 'time', async (exitCode) => {
        await expect(submitWithAnswers(rejection(exitCode)))
          .resolves.toEqual({ error: ApiTransactionError.IncorrectDeviceTime });
      });

      // The v3 and v4 wallets check `valid_until` before the seqno, so an accepted attempt can precede this answer
      it.each(lostAnswers())('reports an expired message after %s as an unknown outcome', async (_, lost) => {
        await expect(submitWithAnswers(lost, rejection(36)))
          .resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
      });

      it('reports an HTTP 503 on every attempt as an unknown outcome', async () => {
        const answers = Array.from({ length: DEFAULT_RETRIES }, () => answer(503, 'Service Unavailable'));

        await expect(submitWithAnswers(...answers))
          .resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
      });

      it('reports a duplicate message on the first attempt as an unknown outcome', async () => {
        await expect(submitWithAnswers(answer(500, 'duplicate message')))
          .resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
      });

      it.each([37, -14])('reports a refusal no accepted attempt can cause (exitcode=%d) after a lost attempt as '
        + 'a server error', async (exitCode) => {
        await expect(submitWithAnswers(new TypeError('Failed to fetch'), rejection(exitCode)))
          .resolves.toEqual({ error: ApiCommonError.ServerError });
      });
    });
  });

  it('rejects combined costs that exceed the balance even when the current batch fits', async () => {
    const single = await checkMultiTransactionDraft('0-mainnet', messages);
    expect(single).not.toHaveProperty('error');

    const combined = await checkMultiTransactionDraft('0-mainnet', messages, undefined, undefined, 400_000_000n);
    expect(combined).toHaveProperty('error', ApiTransactionDraftError.InsufficientBalance);
    expect(combined.emulation?.networkFee).toBe(single.emulation?.networkFee);
  });

  it('accepts the exact total balance including prior batch network fees', async () => {
    const single = await checkMultiTransactionDraft('0-mainnet', messages);
    const previousCost = 400_000_000n - single.emulation!.networkFee;
    const combined = await checkMultiTransactionDraft('0-mainnet', messages, undefined, undefined, previousCost);
    expect(combined).not.toHaveProperty('error');
  });

  describe('reserve key record', () => {
    const hashes = { ml: Buffer.alloc(64, 3), slh: Buffer.alloc(64, 4) };

    function submitRecord(binding: ReturnType<typeof buildReserveKeyBinding>) {
      return submitGasfullTransfer({
        accountId: '0-mainnet',
        toAddress: address,
        amount: 1_000_000n,
        fee: 5_000_000n,
        enclaveToken: 'token',
        payload: { type: 'base64', data: binding.toBoc().toString('base64') },
      });
    }

    it('marks the pending row of the record this wallet prepared', async () => {
      const binding = buildReserveKeyBinding('mainnet', address, hashes);
      rememberPreparedReserveKeyBinding('mainnet', address, binding);

      await expect(submitRecord(binding)).resolves.toMatchObject({
        localActivityParams: {
          externalMsgHashNorm: 'normalized',
          reserveKeyRegistration: { mlHash: '03'.repeat(64), slhHash: '04'.repeat(64) },
        },
      });
    });

    it('marks the row of a record that waits for the second device', async () => {
      const extension = new Address(0, Buffer.alloc(32, 2)).toString();
      jest.mocked(fetchStoredChainAccount).mockResolvedValue({
        type: 'ton',
        byChain: { ton: { address, version: 'W5', publicKey: '00'.repeat(32), index: 0, mfa: { address: extension } } },
      });
      jest.spyOn(contractsUtil, 'getMfaExtensionSeqno').mockResolvedValue(7);
      jest.spyOn(contractsUtil, 'getMfaFees').mockResolvedValue(10n);
      jest.spyOn(mfaRefill, 'prepareMfaRefillBundle').mockImplementation((_network, _wallet, _mfa, transactions) => (
        Promise.resolve({ transactions, refills: [0n], finalNetworkFees: [1_000_000n] })
      ));
      jest.mocked(getSigner).mockReturnValue({
        isMock: false,
        signMfaTransactions: jest.fn().mockResolvedValue([{ transaction: beginCell().endCell() }]),
      } as unknown as ReturnType<typeof getSigner>);
      const binding = buildReserveKeyBinding('mainnet', address, hashes);
      rememberPreparedReserveKeyBinding('mainnet', address, binding);

      const result = await submitRecord(binding);

      expect(result).toHaveProperty('mfaRequest');
      expect(result).toMatchObject({
        localActivityParams: { reserveKeyRegistration: { mlHash: '03'.repeat(64), slhHash: '04'.repeat(64) } },
      });
    });

    it('leaves a binding this wallet did not prepare as a plain transfer', async () => {
      const foreign = buildReserveKeyBinding('mainnet', address, { ml: Buffer.alloc(64, 5), slh: hashes.slh });

      const result = await submitRecord(foreign);

      expect(result).toMatchObject({ localActivityParams: { externalMsgHashNorm: 'normalized' } });
      expect(result).not.toHaveProperty('localActivityParams.reserveKeyRegistration');
    });
  });
});

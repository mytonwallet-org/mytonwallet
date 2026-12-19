import '../../../util/bigintPatch';

import { Address, beginCell } from '@ton/core';

import { ApiTransactionDraftError, ApiTransactionError } from '../../types';

import { getSigner } from './util/signer';
import * as tonCore from './util/tonCore';
import * as contractsUtil from './contracts/util';
import { fetchStoredChainAccount } from '../../common/accounts';
import { emulateTransaction } from './emulation';
import * as mfaRefill from './mfaRefill';
import { buildReserveKeyBinding, rememberPreparedReserveKeyBinding } from './reserveKeyBinding';
import { checkMultiTransactionDraft, checkTransactionDraft, submitGasfullTransfer } from './transfer';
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

  it('requires a separate fee balance for an exact native payment at review and submit', async () => {
    jest.mocked(getContractInfo).mockResolvedValue({
      isInitialized: true,
    } as Awaited<ReturnType<typeof getContractInfo>>);
    const exact = { accountId: '0-mainnet', toAddress: address, amount: 500_000_000n, isAmountExact: true };
    await expect(checkTransactionDraft(exact))
      .resolves.toMatchObject({ error: ApiTransactionDraftError.InsufficientBalance });
    await expect(submitGasfullTransfer({ ...exact, enclaveToken: 'token', fee: 1_000_000n }))
      .resolves.toMatchObject({ error: ApiTransactionError.InsufficientBalance });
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

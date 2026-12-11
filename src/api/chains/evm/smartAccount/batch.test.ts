import { ApiTransactionError, EvmSmartAccountError } from '../../../types';

import { getEvmProvider } from '../util/client';
import { getEvmDelegationAddress } from '../approvals';
import { getErc20Balance } from '../wallet';
import {
  estimateMaxCostFromPrepareResult,
  getAlchemyCallsStatus,
  prepareAlchemyCalls,
  sendAlchemyPreparedCalls,
  signAlchemyPreparedCalls,
  waitForAlchemyCallsConfirmation,
} from './alchemyWallet';
import {
  estimateBatchUserOpFee, getBatchUserOpOutcome, sendGaslessBatchUserOp, submitBatchUserOp,
} from './batch';
import { ALCHEMY_7702_REQUESTED_DELEGATE_ADDRESS } from './constants';
import { estimateEvmGaslessBatch } from './evmDieselBackend';
import { isPimlicoUserOperationBound, signPimlicoUserOperation } from './pimlicoBatch';
import { sendPimlicoUserOp, waitForPimlicoUserOpOutcome } from './pimlicoOutcome';

jest.mock('../approvals', () => ({ getEvmDelegationAddress: jest.fn() }));
jest.mock('../util/client', () => ({ getEvmProvider: jest.fn() }));
jest.mock('./alchemyWallet', () => ({
  estimateMaxCostFromPrepareResult: jest.fn(),
  getAlchemyCallsStatus: jest.fn(),
  prepareAlchemyCalls: jest.fn(),
  signAlchemyPreparedCalls: jest.fn(),
  sendAlchemyPreparedCalls: jest.fn(),
  waitForAlchemyCallsConfirmation: jest.fn(),
}));
jest.mock('./constants', () => ({
  ...jest.requireActual<typeof import('./constants')>('./constants'),
  isPimlicoGasToken: () => true,
  getEvmChainId: () => 1n,
}));
jest.mock('./evmDieselBackend', () => ({ estimateEvmGaslessBatch: jest.fn() }));
jest.mock('./pimlicoOutcome', () => ({ sendPimlicoUserOp: jest.fn(), waitForPimlicoUserOpOutcome: jest.fn() }));
jest.mock('./userOperation', () => ({
  ...jest.requireActual<typeof import('./userOperation')>('./userOperation'),
  hashUserOperationV07: () => '0xop',
}));
jest.mock('../wallet', () => ({
  ...jest.requireActual<typeof import('../wallet')>('../wallet'),
  getErc20Balance: jest.fn(),
}));
jest.mock('./pimlicoBatch', () => ({
  ...jest.requireActual<typeof import('./pimlicoBatch')>('./pimlicoBatch'),
  isPimlicoUserOperationBound: jest.fn(),
  signPimlicoUserOperation: jest.fn(),
}));

const ADDRESS = '0x1111111111111111111111111111111111111111';
const ROUTER = '0x2222222222222222222222222222222222222222';
const GAS = 60_000_000_000_000n;
const VALUE = 520_545_380_000_000_000n;
const USDC = '0x3333333333333333333333333333333333333333';
const provider = { getBalance: jest.fn(), getTransactionCount: jest.fn() };

beforeEach(() => {
  jest.mocked(getEvmProvider).mockReturnValue(provider as never);
  jest.mocked(getEvmDelegationAddress).mockResolvedValue(undefined);
  jest.mocked(prepareAlchemyCalls).mockResolvedValue({} as never);
  jest.mocked(estimateMaxCostFromPrepareResult).mockReturnValue(GAS);
});

describe('estimateBatchUserOpFee', () => {
  const estimate = () => estimateBatchUserOpFee('ethereum', 'mainnet', ADDRESS, [{ to: ROUTER, value: VALUE }]);

  it('refuses a batch whose native value leaves less than its gas', async () => {
    provider.getBalance.mockResolvedValue(VALUE + GAS - 1n);

    await expect(estimate()).resolves.toEqual({ error: ApiTransactionError.InsufficientBalance });
  });

  it('prices a batch the balance covers with its value and gas', async () => {
    provider.getBalance.mockResolvedValue(VALUE + GAS);

    await expect(estimate()).resolves.toEqual({ maxCost: GAS });
  });
});

describe('submitBatchUserOp', () => {
  const submit = (maxCostLimit: bigint) => submitBatchUserOp(
    'ethereum', 'mainnet', ADDRESS, '0x01', [{ to: ROUTER, value: VALUE }], { needsGasless: false, maxCostLimit },
  );

  it('refuses to sign an operation prepared above the cost limit', async () => {
    provider.getBalance.mockResolvedValue(VALUE + GAS);

    await expect(submit(GAS - 1n)).resolves.toEqual({ error: EvmSmartAccountError.UserOperationMismatch });
    expect(signAlchemyPreparedCalls).not.toHaveBeenCalled();
  });

  describe('a gasless operation estimated at 1000', () => {
    const submitGasless = (maxCostLimit: bigint) => submitBatchUserOp(
      'ethereum', 'mainnet', ADDRESS, `0x${'01'.padStart(64, '0')}`, [{ to: ROUTER, value: 0n }],
      { needsGasless: true, gasToken: USDC, maxCostLimit },
    );

    beforeEach(() => {
      jest.clearAllMocks();
      provider.getTransactionCount.mockResolvedValue(0);
      jest.mocked(estimateEvmGaslessBatch).mockResolvedValue({ maxCost: '1000', userOperation: {} } as never);
      jest.mocked(getErc20Balance).mockResolvedValue(10_000n);
      jest.mocked(isPimlicoUserOperationBound).mockReturnValue(true);
      jest.mocked(signPimlicoUserOperation).mockResolvedValue('0xsig' as never);
      jest.mocked(sendPimlicoUserOp).mockResolvedValue({ userOpHash: '0xop' });
      jest.mocked(waitForPimlicoUserOpOutcome).mockResolvedValue({ status: 'executed', txHash: '0xtx' });
    });

    it('is signed within a cost limit of 1000', async () => {
      await expect(submitGasless(1000n)).resolves.toEqual(expect.objectContaining({ success: true }));
      expect(signPimlicoUserOperation).toHaveBeenCalled();
    });

    it('re-delegates an account delegated elsewhere with only the calls the user asked for', async () => {
      jest.mocked(getEvmDelegationAddress).mockResolvedValue('0x63c0c19a282a1B52b07dD5a65b58948A07DAE32B');
      const reDelegation = expect.objectContaining({ address: ALCHEMY_7702_REQUESTED_DELEGATE_ADDRESS });

      await expect(estimateBatchUserOpFee(
        'ethereum', 'mainnet', ADDRESS, [{ to: ROUTER, value: 0n }], { needsGasless: true, gasToken: USDC },
      )).resolves.toEqual({ maxCost: 1000n });
      expect(estimateEvmGaslessBatch).toHaveBeenLastCalledWith(
        'ethereum', 'mainnet', ADDRESS, [{ to: ROUTER, value: 0n }], USDC, reDelegation,
      );

      await submitGasless(1000n);

      expect(estimateEvmGaslessBatch).toHaveBeenLastCalledWith(
        'ethereum', 'mainnet', ADDRESS, [{ to: ROUTER, value: 0n }], USDC, reDelegation,
      );
      expect(sendPimlicoUserOp).toHaveBeenCalledWith('ethereum', 'mainnet', expect.objectContaining({
        eip7702Auth: reDelegation,
      }), '0xop');
    });

    it('is refused unsigned under a cost limit of 999', async () => {
      await expect(submitGasless(999n)).resolves.toEqual({ error: EvmSmartAccountError.GaslessFeeAboveLimit });
      expect(signPimlicoUserOperation).not.toHaveBeenCalled();
      expect(sendPimlicoUserOp).not.toHaveBeenCalled();
    });

    it('reports the transaction of an operation the bundler put in a block', async () => {
      await expect(submitGasless(1000n)).resolves.toEqual({ userOpHash: '0xop', txHash: '0xtx', success: true });
      expect(waitForPimlicoUserOpOutcome).toHaveBeenCalledWith('ethereum', 'mainnet', '0xop');
    });

    it('never reports a sent operation whose outcome is unknown as a failed transfer', async () => {
      jest.mocked(waitForPimlicoUserOpOutcome).mockResolvedValue({ status: 'unknown' });

      await expect(submitGasless(1000n)).resolves.toEqual({ error: EvmSmartAccountError.UserOperationPending });
    });

    it.each(['reverted', 'notExecuted'] as const)('reports a %s operation as failed', async (status) => {
      jest.mocked(waitForPimlicoUserOpOutcome).mockResolvedValue({ status });

      await expect(submitGasless(1000n)).resolves.toEqual({ error: EvmSmartAccountError.UserOperationFailed });
    });

    it('takes the outcome a send already carries without waiting again', async () => {
      jest.mocked(sendPimlicoUserOp)
        .mockResolvedValue({ userOpHash: '0xop', outcome: { status: 'executed', txHash: '0xsent' } });

      await expect(submitGasless(1000n)).resolves.toEqual({ userOpHash: '0xop', txHash: '0xsent', success: true });
      expect(waitForPimlicoUserOpOutcome).not.toHaveBeenCalled();
    });

    it('reports an operation the bundler does not have as a transfer that can be tried again', async () => {
      jest.mocked(sendPimlicoUserOp).mockResolvedValue(undefined);

      await expect(submitGasless(1000n)).resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
      expect(waitForPimlicoUserOpOutcome).not.toHaveBeenCalled();
    });

    it('is refused unsigned when sent under a fee cap of 999', async () => {
      await expect(sendGaslessBatchUserOp(
        'ethereum', 'mainnet', ADDRESS, `0x${'01'.padStart(64, '0')}`, [{ to: ROUTER, value: 0n }], USDC, 999n,
      )).resolves.toEqual({ error: EvmSmartAccountError.GaslessFeeAboveLimit });
      expect(signPimlicoUserOperation).not.toHaveBeenCalled();
      expect(sendPimlicoUserOp).not.toHaveBeenCalled();
    });

    it('can be sent without waiting for its block', async () => {
      await expect(sendGaslessBatchUserOp(
        'ethereum', 'mainnet', ADDRESS, `0x${'01'.padStart(64, '0')}`, [{ to: ROUTER, value: 0n }], USDC,
      )).resolves.toEqual({ userOpHash: '0xop' });
      expect(waitForPimlicoUserOpOutcome).not.toHaveBeenCalled();
    });

    describe('once its quote rises above the Ethereum paymaster debit tolerance', () => {
      const estimateGasless = () => estimateBatchUserOpFee(
        'ethereum', 'mainnet', ADDRESS, [{ to: ROUTER, value: 0n }], { needsGasless: true, gasToken: USDC },
      );

      beforeEach(() => {
        jest.mocked(getErc20Balance).mockResolvedValue(10_000_000n);
      });

      it('is priced at the tolerance and refused by the estimate one unit above it', async () => {
        jest.mocked(estimateEvmGaslessBatch).mockResolvedValue({ maxCost: '800000', userOperation: {} } as never);
        await expect(estimateGasless()).resolves.toEqual({ maxCost: 800_000n });

        jest.mocked(estimateEvmGaslessBatch).mockResolvedValue({ maxCost: '800001', userOperation: {} } as never);
        await expect(estimateGasless()).resolves.toEqual({ error: EvmSmartAccountError.GaslessFeeAboveLimit });
      });

      it('is refused unsigned with the same error as the estimate', async () => {
        jest.mocked(estimateEvmGaslessBatch).mockResolvedValue({ maxCost: '800001', userOperation: {} } as never);

        await expect(submitGasless(10_000_000n)).resolves.toEqual({
          error: EvmSmartAccountError.GaslessFeeAboveLimit,
        });
        expect(signPimlicoUserOperation).not.toHaveBeenCalled();
        expect(sendPimlicoUserOp).not.toHaveBeenCalled();
      });
    });
  });
});

describe('a signed Alchemy operation whose confirmation times out', () => {
  it('reports its cost before the send and its call id after it', async () => {
    provider.getBalance.mockResolvedValue(VALUE + GAS);
    jest.mocked(signAlchemyPreparedCalls).mockResolvedValue({} as never);
    jest.mocked(sendAlchemyPreparedCalls).mockResolvedValue({ id: 'call-1' } as never);
    jest.mocked(waitForAlchemyCallsConfirmation).mockRejectedValue(new Error('timeout'));
    const onSigned = jest.fn(() => Promise.resolve());
    const onSent = jest.fn(() => Promise.resolve());

    await expect(submitBatchUserOp(
      'ethereum', 'mainnet', ADDRESS, '0x01', [{ to: ROUTER, value: VALUE }],
      { needsGasless: false, maxCostLimit: GAS, onSigned, onSent },
    )).resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
    expect(onSigned).toHaveBeenCalledWith(GAS);
    expect(onSigned.mock.invocationCallOrder[0])
      .toBeLessThan(jest.mocked(sendAlchemyPreparedCalls).mock.invocationCallOrder[0]);
    expect(onSent).toHaveBeenCalledWith('call-1');
  });
});

describe('getBatchUserOpOutcome', () => {
  const outcomeOf = (status: number, receiptStatus?: string) => {
    jest.mocked(getAlchemyCallsStatus).mockResolvedValue({
      id: 'call-1', status, receipts: receiptStatus ? [{ status: receiptStatus, transactionHash: '0xtx' }] : [],
    } as never);
    return getBatchUserOpOutcome('mainnet', 'call-1');
  };

  it('tells a pending, dropped, reverted and confirmed operation apart', async () => {
    await expect(outcomeOf(100)).resolves.toBe('pending');
    await expect(outcomeOf(400)).resolves.toBe('dropped');
    await expect(outcomeOf(500, '0x0')).resolves.toBe('reverted');
    await expect(outcomeOf(500, '0x1')).resolves.toBe('reverted');
    await expect(outcomeOf(200, '0x1')).resolves.toEqual({ txHash: '0xtx' });
  });

  it('reads a status not known to be final as pending', async () => {
    await expect(outcomeOf(200)).resolves.toBe('pending');
    await expect(outcomeOf(200, '0x0')).resolves.toBe('pending');
    await expect(outcomeOf(500)).resolves.toBe('pending');
    await expect(outcomeOf(600, '0x0')).resolves.toBe('pending');
    await expect(outcomeOf(499)).resolves.toBe('pending');
    await expect(outcomeOf(999, '0x1')).resolves.toBe('pending');
  });
});

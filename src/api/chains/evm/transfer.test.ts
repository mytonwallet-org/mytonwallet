import { Interface } from 'ethers';

import { ApiTransactionDraftError, ApiTransactionError, EvmSmartAccountError } from '../../types';

import { fetchEvmWallet } from './util/account';
import { getEvmProvider } from './util/client';
import { fetchStoredChainAccount } from '../../common/accounts';
import { getTokenByAddress } from '../../common/tokens';
import { estimateBatchUserOpFee, sendGaslessBatchUserOp } from './smartAccount/batch';
import { waitForPimlicoUserOpOutcome } from './smartAccount/pimlicoOutcome';
import { fetchPrivateKeyString, getSignerFromPrivateKey } from './auth';
import {
  checkTransactionDraft,
  estimateEvmSwapDiesel,
  fetchEstimateDiesel,
  submitGasfullTransfer,
  submitGaslessTransfer,
} from './transfer';
import { getErc20Balance, getWalletBalance } from './wallet';

jest.mock('./util/client', () => ({ getEvmProvider: jest.fn() }));
jest.mock('./util/account', () => ({ fetchEvmWallet: jest.fn() }));
jest.mock('./wallet', () => ({ getWalletBalance: jest.fn(), getErc20Balance: jest.fn() }));
jest.mock('../../common/accounts', () => ({ fetchStoredChainAccount: jest.fn() }));
jest.mock('../../common/tokens', () => ({ getTokenByAddress: jest.fn() }));
jest.mock('./auth', () => ({ fetchPrivateKeyString: jest.fn(), getSignerFromPrivateKey: jest.fn() }));
jest.mock('./smartAccount/batch', () => ({ estimateBatchUserOpFee: jest.fn(), sendGaslessBatchUserOp: jest.fn() }));
jest.mock('./smartAccount/pimlicoOutcome', () => ({ waitForPimlicoUserOpOutcome: jest.fn() }));
jest.mock('../../../util/logs', () => ({ logDebugError: jest.fn() }));

const ACCOUNT_ID = '0-mainnet';
const CHAIN = 'base';
const WALLET = '0x11a43b91414b2c7083888d8f4e963988ddee12a3';
const RECIPIENT = '0x93fa28647b06ab40554d6905e4e9d8e8bb24380c';
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const ARBITRUM = 'arbitrum';
const ARBITRUM_USDC = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const DIESEL_FEE = 40_000n;
const DIESEL_RESERVE = DIESEL_FEE * 120n / 100n;
const GAS_LIMIT = 50_000n;
const MAX_FEE_PER_GAS = 10n;
const FEE = GAS_LIMIT * MAX_FEE_PER_GAS;

const erc20 = new Interface(['function transfer(address to, uint256 amount) returns (bool)']);
const estimateGas = jest.fn();
const getFeeData = jest.fn();
const sendTransaction = jest.fn();

// The fee cache is keyed by the probe, so every draft here passes a signal to bypass it and see a fresh estimate.
const signal = new AbortController().signal;

function lastEstimatedRequest() {
  return estimateGas.mock.calls.at(-1)![0];
}

function decodeTokenProbe() {
  const request = lastEstimatedRequest();
  const [to, amount] = erc20.decodeFunctionData('transfer', request.data);

  return { contract: request.to, to: String(to).toLowerCase(), amount };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getEvmProvider).mockReturnValue({ estimateGas, getFeeData } as never);
  jest.mocked(fetchEvmWallet).mockResolvedValue({ address: WALLET } as never);
  jest.mocked(getWalletBalance).mockResolvedValue(10n * FEE);
  jest.mocked(getErc20Balance).mockResolvedValue(1_000_000n);
  estimateGas.mockResolvedValue(GAS_LIMIT);
  getFeeData.mockResolvedValue({ maxFeePerGas: MAX_FEE_PER_GAS, gasPrice: MAX_FEE_PER_GAS });
  jest.mocked(fetchStoredChainAccount).mockResolvedValue({
    type: 'bip39', byChain: { [CHAIN]: { address: WALLET } },
  } as never);
  jest.mocked(fetchPrivateKeyString).mockResolvedValue('0x01');
  jest.mocked(getSignerFromPrivateKey).mockReturnValue({ connect: () => ({ sendTransaction }) } as never);
  sendTransaction.mockResolvedValue({ hash: '0xtx' });
});

describe('checkTransactionDraft', () => {
  it('probes a token transfer with one unit when no amount is given', async () => {
    await checkTransactionDraft(CHAIN, { accountId: ACCOUNT_ID, toAddress: RECIPIENT, tokenAddress: USDC }, signal);

    expect(decodeTokenProbe()).toEqual({ contract: USDC, to: RECIPIENT, amount: 1n });
  });

  it('caps a token probe at the wallet balance and reports the shortfall with a fee', async () => {
    jest.mocked(getErc20Balance).mockResolvedValue(700n);

    const result = await checkTransactionDraft(CHAIN, {
      accountId: ACCOUNT_ID, toAddress: RECIPIENT, tokenAddress: USDC, amount: 1_000n,
    }, signal);

    expect(decodeTokenProbe().amount).toBe(700n);
    expect(result.error).toBe(ApiTransactionDraftError.InsufficientBalance);
    expect(result.explainedFee?.fullFee?.nativeSum).toBe(FEE);
  });

  it('probes with zero when the wallet holds none of the token', async () => {
    jest.mocked(getErc20Balance).mockResolvedValue(0n);

    await checkTransactionDraft(CHAIN, { accountId: ACCOUNT_ID, toAddress: RECIPIENT, tokenAddress: USDC }, signal);

    expect(decodeTokenProbe().amount).toBe(0n);
  });

  it('probes a native transfer with zero value whatever the amount', async () => {
    await checkTransactionDraft(CHAIN, { accountId: ACCOUNT_ID, toAddress: RECIPIENT, amount: 123n }, signal);

    expect(lastEstimatedRequest()).toMatchObject({ to: RECIPIENT, value: 0n });
  });
});

describe('submitGasfullTransfer', () => {
  const tokenTransfer = { accountId: ACCOUNT_ID, toAddress: RECIPIENT, tokenAddress: USDC, amount: 1_000n };

  it('refuses a token transfer the wallet cannot pay gas for, whatever fee the caller claims', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(FEE - 1n);

    const result = await submitGasfullTransfer(CHAIN, { ...tokenTransfer, fee: 1n });

    expect(result).toEqual({ error: ApiTransactionError.InsufficientBalance });
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it('sends a token transfer with the gas it priced once the wallet covers it', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(FEE);

    const result = await submitGasfullTransfer(CHAIN, tokenTransfer);

    expect(result).toEqual({ txId: '0xtx', msgHashForCexSwap: '0xtx' });
    expect(sendTransaction).toHaveBeenCalledWith(expect.objectContaining({ to: USDC, gasLimit: GAS_LIMIT }));
  });

  it('requires the amount on top of the gas for a native transfer', async () => {
    const nativeTransfer = { accountId: ACCOUNT_ID, toAddress: RECIPIENT, amount: 1_000n };
    jest.mocked(getWalletBalance).mockResolvedValue(FEE + 999n);

    expect(await submitGasfullTransfer(CHAIN, nativeTransfer)).toEqual({
      error: ApiTransactionError.InsufficientBalance,
    });

    jest.mocked(getWalletBalance).mockResolvedValue(FEE + 1_000n);

    expect(await submitGasfullTransfer(CHAIN, nativeTransfer)).toEqual({ txId: '0xtx', msgHashForCexSwap: '0xtx' });
  });

  it('refuses before signing when the gas it prices may cost more than maxFee', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(FEE);

    const result = await submitGasfullTransfer(CHAIN, { ...tokenTransfer, maxFee: FEE - 1n });

    expect(result).toEqual({ error: ApiTransactionError.FeeTooHigh });
    expect(sendTransaction).not.toHaveBeenCalled();
  });

  it.each([
    {
      feeData: { maxFeePerGas: MAX_FEE_PER_GAS, maxPriorityFeePerGas: 1n, gasPrice: 7n },
      signed: { maxFeePerGas: MAX_FEE_PER_GAS, maxPriorityFeePerGas: 1n },
    },
    {
      feeData: { gasPrice: MAX_FEE_PER_GAS },
      signed: { type: 0, gasPrice: MAX_FEE_PER_GAS },
    },
  ])('signs the fee prices it checked against maxFee: $signed', async ({ feeData, signed }) => {
    jest.mocked(getWalletBalance).mockResolvedValue(FEE);
    getFeeData.mockResolvedValue(feeData);

    const result = await submitGasfullTransfer(CHAIN, { ...tokenTransfer, maxFee: FEE, noFeeCheck: true });

    expect(result).toEqual({ txId: '0xtx', msgHashForCexSwap: '0xtx' });
    expect(sendTransaction).toHaveBeenCalledWith(expect.objectContaining({ gasLimit: GAS_LIMIT, ...signed }));
  });

  it('leaves the fee prices to the signer without maxFee', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(FEE);

    await submitGasfullTransfer(CHAIN, tokenTransfer);

    const [transaction] = sendTransaction.mock.calls[0];
    expect(transaction).not.toHaveProperty('maxFeePerGas');
    expect(transaction).not.toHaveProperty('gasPrice');
  });
});

describe('gasless transfer', () => {
  const transfer = {
    accountId: ACCOUNT_ID,
    toAddress: RECIPIENT,
    tokenAddress: ARBITRUM_USDC,
    amount: 1_000n,
    allowGasless: true,
  };

  beforeEach(() => {
    jest.mocked(getWalletBalance).mockResolvedValue(0n);
    jest.mocked(getErc20Balance).mockResolvedValue(1_000_000n);
    jest.mocked(getTokenByAddress).mockReturnValue({ isGaslessEnabled: true } as never);
    jest.mocked(estimateBatchUserOpFee).mockResolvedValue({ maxCost: DIESEL_FEE });
    jest.mocked(sendGaslessBatchUserOp).mockResolvedValue({ userOpHash: '0xop' });
    jest.mocked(waitForPimlicoUserOpOutcome).mockResolvedValue({ status: 'executed', txHash: '0xtx' });
  });

  it('prices a token transfer in the token when ETH cannot cover gas', async () => {
    const result = await checkTransactionDraft(ARBITRUM, transfer, signal);

    expect(result.error).toBeUndefined();
    expect(result.diesel).toMatchObject({
      status: 'available', amount: DIESEL_RESERVE, nativeAmount: 0n, remainingFee: 0n, realFee: DIESEL_FEE,
    });
    expect(result.explainedFee).toMatchObject({
      isGasless: true,
      canTransferFullBalance: false,
      realFee: { terms: { token: DIESEL_FEE, native: 0n }, nativeSum: 0n },
      fullFee: { terms: { token: DIESEL_RESERVE, native: 0n }, nativeSum: 0n },
    });
    expect(estimateBatchUserOpFee).toHaveBeenCalledWith(
      ARBITRUM,
      'mainnet',
      WALLET,
      [expect.objectContaining({ to: ARBITRUM_USDC, value: 0n })],
      { needsGasless: true, gasToken: ARBITRUM_USDC },
    );
  });

  it('quotes diesel for a max send with a one-unit probe so postOp can still take the fee', async () => {
    jest.mocked(getErc20Balance).mockResolvedValue(1_000_000n);

    const result = await checkTransactionDraft(ARBITRUM, { ...transfer, amount: 1_000_000n }, signal);

    expect(result.diesel).toMatchObject({ status: 'available', amount: DIESEL_RESERVE, realFee: DIESEL_FEE });
    expect(result.error).toBe(ApiTransactionDraftError.InsufficientBalance);
    expect(estimateBatchUserOpFee).toHaveBeenCalledWith(
      ARBITRUM,
      'mainnet',
      WALLET,
      [expect.objectContaining({
        to: ARBITRUM_USDC,
        data: erc20.encodeFunctionData('transfer', [RECIPIENT, 1n]),
      })],
      { needsGasless: true, gasToken: ARBITRUM_USDC },
    );
  });

  it('reuses the diesel quote when Max trims the amount so the form does not chase a new fee', async () => {
    jest.mocked(getErc20Balance).mockResolvedValue(1_000_000n);

    const fullBalance = await checkTransactionDraft(ARBITRUM, { ...transfer, amount: 1_000_000n });
    const afterTrim = await checkTransactionDraft(
      ARBITRUM,
      { ...transfer, amount: 1_000_000n - DIESEL_RESERVE },
    );

    expect(fullBalance.diesel).toMatchObject({ status: 'available', amount: DIESEL_RESERVE, realFee: DIESEL_FEE });
    expect(afterTrim.diesel).toMatchObject({ status: 'available', amount: DIESEL_RESERVE, realFee: DIESEL_FEE });
    expect(afterTrim.error).toBeUndefined();
    expect(estimateBatchUserOpFee).toHaveBeenCalledTimes(1);
  });

  it('keeps the native fee when the wallet can pay gas', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(FEE);

    const result = await checkTransactionDraft(ARBITRUM, transfer, signal);

    expect(estimateBatchUserOpFee).not.toHaveBeenCalled();
    expect(result.explainedFee?.isGasless).toBe(false);
    expect(result.explainedFee?.fullFee?.nativeSum).toBe(FEE);
  });

  it('keeps the native fee when the token is not gasless', async () => {
    jest.mocked(getTokenByAddress).mockReturnValue({ isGaslessEnabled: false } as never);

    const result = await checkTransactionDraft(ARBITRUM, transfer, signal);

    expect(estimateBatchUserOpFee).not.toHaveBeenCalled();
    expect(result.error).toBe(ApiTransactionDraftError.InsufficientBalance);
    expect(result.explainedFee?.isGasless).toBe(false);
  });

  it('keeps the native fee when the wallet already holds a meaningful ETH balance', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(10n ** 18n);
    estimateGas.mockResolvedValue(2n * 10n ** 17n);

    const result = await checkTransactionDraft(ARBITRUM, transfer, signal);

    expect(estimateBatchUserOpFee).not.toHaveBeenCalled();
    expect(result.error).toBe(ApiTransactionDraftError.InsufficientBalance);
    expect(result.explainedFee?.isGasless).toBe(false);
  });

  it('reports the token shortfall and still prices the diesel fee', async () => {
    jest.mocked(getErc20Balance).mockResolvedValue(1_000n);
    jest.mocked(estimateBatchUserOpFee).mockResolvedValue({ maxCost: 200n });

    const result = await checkTransactionDraft(ARBITRUM, { ...transfer, amount: 900n }, signal);

    expect(result.error).toBe(ApiTransactionDraftError.InsufficientBalance);
    expect(result.explainedFee?.isGasless).toBe(true);
    expect(result.explainedFee?.fullFee?.terms.token).toBe(240n);
    expect(result.explainedFee?.realFee?.terms.token).toBe(200n);
  });

  it('quotes diesel after the node rejects the gas estimate for an empty wallet', async () => {
    const insufficientFunds = Object.assign(new Error('insufficient funds'), { code: 'INSUFFICIENT_FUNDS' });
    estimateGas.mockRejectedValue(insufficientFunds);

    const result = await checkTransactionDraft(ARBITRUM, transfer, signal);

    expect(result.explainedFee?.isGasless).toBe(true);
    expect(estimateBatchUserOpFee).toHaveBeenCalledTimes(1);
  });

  it('does not offer diesel to a view-only wallet', async () => {
    jest.mocked(fetchStoredChainAccount).mockResolvedValue({
      type: 'view', byChain: { [ARBITRUM]: { address: WALLET } },
    } as never);

    const result = await checkTransactionDraft(ARBITRUM, transfer, signal);

    expect(estimateBatchUserOpFee).not.toHaveBeenCalled();
    expect(result.explainedFee?.isGasless).toBe(false);
  });

  it('returns the same diesel quote without a recipient', async () => {
    const diesel = await fetchEstimateDiesel(ARBITRUM, ACCOUNT_ID, ARBITRUM_USDC);

    expect(diesel).toMatchObject({ status: 'available', amount: DIESEL_RESERVE, realFee: DIESEL_FEE });
    expect(estimateBatchUserOpFee).toHaveBeenCalledWith(
      ARBITRUM,
      'mainnet',
      WALLET,
      [expect.objectContaining({ to: ARBITRUM_USDC })],
      { needsGasless: true, gasToken: ARBITRUM_USDC },
    );
  });

  it('submits the token transfer as a gasless user operation', async () => {
    const result = await submitGaslessTransfer(ARBITRUM, { ...transfer, dieselAmount: DIESEL_FEE });

    expect(result).toMatchObject({ txId: '0xop', localActivityParams: { extra: { isHashPending: true } } });
    expect(sendGaslessBatchUserOp).toHaveBeenCalledWith(
      ARBITRUM,
      'mainnet',
      WALLET,
      '0x01',
      [expect.objectContaining({
        to: ARBITRUM_USDC,
        data: erc20.encodeFunctionData('transfer', [RECIPIENT, 1_000n]),
      })],
      ARBITRUM_USDC,
      // A transfer without a fee cap is bound only by the paymaster's debit tolerance
      undefined,
    );
  });

  it('caps the paymaster fee of the operation it signs at the fee the user reviewed', async () => {
    await submitGaslessTransfer(ARBITRUM, { ...transfer, dieselAmount: DIESEL_FEE, dieselFeeCap: DIESEL_RESERVE });

    expect(sendGaslessBatchUserOp).toHaveBeenCalledWith(
      ARBITRUM,
      'mainnet',
      WALLET,
      '0x01',
      [expect.objectContaining({ to: ARBITRUM_USDC })],
      ARBITRUM_USDC,
      DIESEL_RESERVE,
    );
  });

  it.each([
    [{ status: 'executed', txHash: '0xtx' }, { txHash: '0xtx' }],
    [{ status: 'reverted', txHash: '0xtx' }, { txHash: '0xtx', isFailed: true }],
    [{ status: 'notExecuted' }, { isFailed: true }],
    [{ status: 'unknown' }, undefined],
  ] as const)('reports a sent transfer before its block and its %j outcome after', async (outcome, expected) => {
    let settle!: (value: typeof outcome) => void;
    jest.mocked(waitForPimlicoUserOpOutcome).mockReturnValue(new Promise((resolve) => {
      settle = resolve;
    }));

    // The block is still ahead when this resolves: nothing has settled the outcome yet
    const result = await submitGaslessTransfer(ARBITRUM, { ...transfer, dieselAmount: DIESEL_FEE });

    expect(result).toMatchObject({ txId: '0xop' });
    expect(waitForPimlicoUserOpOutcome).toHaveBeenCalledWith(ARBITRUM, 'mainnet', '0xop', expect.any(Number));
    // Past the hour the bundler remembers an operation for, so a follow that can read the status ends in a verdict
    expect(jest.mocked(waitForPimlicoUserOpOutcome).mock.calls[0][3]).toBeGreaterThan(60 * 60_000);
    settle(outcome);
    await expect('outcome' in result ? result.outcome : undefined).resolves.toEqual(expected);
  });

  it('reports the transaction when the send already carries it', async () => {
    jest.mocked(sendGaslessBatchUserOp)
      .mockResolvedValue({ userOpHash: '0xop', outcome: { status: 'executed', txHash: '0xtx' } });

    const result = await submitGaslessTransfer(ARBITRUM, { ...transfer, dieselAmount: DIESEL_FEE });

    expect(result).toEqual({ txId: '0xtx', msgHashForCexSwap: '0xtx' });
    expect(waitForPimlicoUserOpOutcome).not.toHaveBeenCalled();
  });

  it('reports a send that already carries a revert as failed', async () => {
    jest.mocked(sendGaslessBatchUserOp)
      .mockResolvedValue({ userOpHash: '0xop', outcome: { status: 'reverted', txHash: '0xtx' } });

    await expect(submitGaslessTransfer(ARBITRUM, { ...transfer, dieselAmount: DIESEL_FEE }))
      .resolves.toEqual({ error: EvmSmartAccountError.UserOperationFailed });
  });

  it('quotes diesel for a swap whose native fee exceeds a balance above the transfer ceiling', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(10n ** 18n);

    const diesel = await estimateEvmSwapDiesel(ARBITRUM, ACCOUNT_ID, ARBITRUM_USDC, 2n * 10n ** 18n);

    expect(diesel).toMatchObject({ status: 'available', amount: 80_000n, realFee: DIESEL_FEE });
  });

  it('offers no swap diesel whose shown fee would exceed the Arbitrum paymaster debit tolerance', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(0n);
    // The diesel quote is cached per sender, so each quote here gets a sender of its own
    jest.mocked(fetchEvmWallet).mockResolvedValue({ address: `0x${'a1'.repeat(20)}` } as never);
    jest.mocked(estimateBatchUserOpFee).mockResolvedValue({ maxCost: 50_000n });
    await expect(estimateEvmSwapDiesel(ARBITRUM, ACCOUNT_ID, ARBITRUM_USDC, FEE))
      .resolves.toMatchObject({ status: 'available', amount: 100_000n });

    jest.mocked(fetchEvmWallet).mockResolvedValue({ address: `0x${'a2'.repeat(20)}` } as never);
    jest.mocked(estimateBatchUserOpFee).mockResolvedValue({ maxCost: 50_001n });
    await expect(estimateEvmSwapDiesel(ARBITRUM, ACCOUNT_ID, ARBITRUM_USDC, FEE))
      .resolves.toMatchObject({ status: 'not-available' });
  });

  it('offers no swap diesel when the token balance covers the transfer probe but not the swap margin', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(0n);
    jest.mocked(getErc20Balance).mockResolvedValue(DIESEL_FEE * 5n / 4n);

    const diesel = await estimateEvmSwapDiesel(ARBITRUM, ACCOUNT_ID, ARBITRUM_USDC, FEE);

    expect(diesel).toMatchObject({ status: 'not-available' });
  });

  it('skips the token balance and paymaster quote of a swap whose native fee the wallet covers', async () => {
    jest.mocked(getWalletBalance).mockResolvedValue(FEE);

    const diesel = await estimateEvmSwapDiesel(ARBITRUM, ACCOUNT_ID, ARBITRUM_USDC, FEE);

    expect(diesel).toMatchObject({ status: 'not-available' });
    expect(getErc20Balance).not.toHaveBeenCalled();
    expect(estimateBatchUserOpFee).not.toHaveBeenCalled();
  });

  it('reads no balance for a swap selling a token that is not gasless', async () => {
    jest.mocked(getTokenByAddress).mockReturnValue({ isGaslessEnabled: false } as never);

    const diesel = await estimateEvmSwapDiesel(ARBITRUM, ACCOUNT_ID, ARBITRUM_USDC, FEE);

    expect(diesel).toMatchObject({ status: 'not-available' });
    expect(getWalletBalance).not.toHaveBeenCalled();
    expect(getErc20Balance).not.toHaveBeenCalled();
  });

  it('refuses a gasless send the token balance cannot cover with the paymaster fee', async () => {
    jest.mocked(getErc20Balance).mockResolvedValue(1_000n);

    const result = await submitGaslessTransfer(ARBITRUM, { ...transfer, amount: 900n, dieselAmount: DIESEL_FEE });

    expect(result).toEqual({ error: ApiTransactionError.InsufficientBalance });
    expect(sendGaslessBatchUserOp).not.toHaveBeenCalled();
  });
});

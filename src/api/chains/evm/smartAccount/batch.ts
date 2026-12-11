import { Wallet } from 'ethers';

import type { ApiNetwork, EVMChain } from '../../../types';
import type { ApiAnyDisplayError } from '../../../types/errors';
import type { PimlicoEip7702Auth } from './pimlico';
import type { SentPimlicoUserOp } from './pimlicoOutcome';
import type { EvmBatchSubmitResult, EvmMetaTransaction } from './types';
import { ApiTransactionError, EvmSmartAccountError } from '../../../types';

import { logDebugError } from '../../../../util/logs';
import { getEvmProvider } from '../util/client';
import { getEvmDelegationAddress } from '../approvals';
import { canPayEvmTransactions, getErc20Balance } from '../wallet';
import {
  estimateMaxCostFromPrepareResult,
  getAlchemyCallsStatus,
  prepareAlchemyCalls,
  sendAlchemyPreparedCalls,
  signAlchemyPreparedCalls,
  waitForAlchemyCallsConfirmation,
} from './alchemyWallet';
import {
  ALCHEMY_7702_REQUESTED_DELEGATE_ADDRESS,
  getAlchemyWalletApiUrl,
  getEvmChainId,
  isPimlicoGasToken,
} from './constants';
import {
  resolveBatchDelegation,
  signEip7702Authorization,
} from './delegation';
import { estimateEvmGaslessBatch } from './evmDieselBackend';
import { buildPimlicoEip7702AuthStub } from './pimlico';
import {
  isPaymasterDebitWithinTolerance,
  isPimlicoUserOperationBound,
  signPimlicoUserOperation,
} from './pimlicoBatch';
import { sendPimlicoUserOp, waitForPimlicoUserOpOutcome } from './pimlicoOutcome';
import { hashUserOperationV07 } from './userOperation';

export type EvmBatchUserOpOptions = {
  needsGasless: boolean;
  /** ERC-20 that pays the Pimlico paymaster; required when `needsGasless` is true */
  gasToken?: string;
  /** The highest maximum cost, in the currency that pays the fee, of an operation that may be signed */
  maxCostLimit?: bigint;
  /** Alchemy path: runs after signing and before the send, which may execute the operation even when it errors */
  onSigned?: (maxCost: bigint) => Promise<void>;
  /** Alchemy path: the id that `getBatchUserOpOutcome` resolves once the operation was accepted */
  onSent?: (callId: string) => Promise<void>;
};

export type EvmBatchUserOpOutcome = 'pending' | 'dropped' | 'reverted' | { txHash: string };

type AlchemyBatchPreconditions = {
  apiUrl: string;
  chainId: bigint;
  shouldDelegate: boolean;
};

type PimlicoBatchPreconditions = {
  gasTokenAddress: string;
  shouldDelegate: boolean;
};

async function resolveAlchemyBatchPreconditions(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
): Promise<AlchemyBatchPreconditions | { error: ApiAnyDisplayError }> {
  const apiUrl = getAlchemyWalletApiUrl(network);

  if (!apiUrl) {
    return { error: EvmSmartAccountError.BundlerNotConfigured };
  }

  const chainId = getEvmChainId(network, chain);

  if (chainId === undefined) {
    return { error: ApiTransactionError.WrongNetwork };
  }

  const { shouldDelegate } = resolveBatchDelegation(
    await getEvmDelegationAddress(chain, network, address),
  );

  return { apiUrl, chainId, shouldDelegate };
}

async function resolvePimlicoBatchPreconditions(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  gasToken: string,
): Promise<PimlicoBatchPreconditions | { error: ApiAnyDisplayError }> {
  if (!isPimlicoGasToken(network, chain, gasToken)) {
    return { error: EvmSmartAccountError.BundlerNotConfigured };
  }

  const { shouldDelegate } = resolveBatchDelegation(
    await getEvmDelegationAddress(chain, network, address),
  );

  return { gasTokenAddress: gasToken, shouldDelegate };
}

async function ensureGasTokenBalance(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  gasTokenAddress: string,
  maxCost: bigint,
): Promise<ApiAnyDisplayError | undefined> {
  const tokenBalance = await getErc20Balance(network, chain, address, gasTokenAddress);

  if (tokenBalance < maxCost) {
    return ApiTransactionError.InsufficientBalance;
  }

  return undefined;
}

async function resolvePimlicoAuthorizationNonce(
  network: ApiNetwork,
  chain: EVMChain,
  address: string,
): Promise<bigint> {
  const provider = getEvmProvider(network, chain);

  return BigInt(await provider.getTransactionCount(address, 'pending'));
}

async function resolveEip7702AuthStubForEstimate(
  network: ApiNetwork,
  chain: EVMChain,
  address: string,
  chainId: bigint,
  shouldDelegate: boolean,
): Promise<PimlicoEip7702Auth | undefined> {
  if (!shouldDelegate) {
    return undefined;
  }

  const authorizationNonce = await resolvePimlicoAuthorizationNonce(network, chain, address);

  return buildPimlicoEip7702AuthStub(
    ALCHEMY_7702_REQUESTED_DELEGATE_ADDRESS,
    chainId,
    authorizationNonce,
  );
}

async function resolveEip7702AuthForSend(
  network: ApiNetwork,
  chain: EVMChain,
  address: string,
  privateKey: string,
  chainId: bigint,
  shouldDelegate: boolean,
): Promise<PimlicoEip7702Auth | undefined> {
  if (!shouldDelegate) {
    return undefined;
  }

  const authorizationNonce = await resolvePimlicoAuthorizationNonce(network, chain, address);
  const wallet = new Wallet(privateKey.startsWith('0x') ? privateKey : `0x${privateKey}`);

  return signEip7702Authorization(
    wallet,
    chainId,
    authorizationNonce,
    ALCHEMY_7702_REQUESTED_DELEGATE_ADDRESS,
  );
}

/** The most the batch can cost in the native coin, whether or not the wallet can pay it. Throws when Alchemy fails */
export async function quoteBatchUserOpMaxCost(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  calls: EvmMetaTransaction[],
): Promise<{ maxCost: bigint } | { error: ApiAnyDisplayError }> {
  const preconditions = await resolveAlchemyBatchPreconditions(chain, network, address);

  if ('error' in preconditions) {
    return preconditions;
  }

  const { apiUrl, chainId, shouldDelegate } = preconditions;
  const prepareResult = await prepareAlchemyCalls(apiUrl, address, chainId, calls, shouldDelegate);

  return { maxCost: estimateMaxCostFromPrepareResult(prepareResult) };
}

async function estimateAlchemyBatchUserOpFee(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  calls: EvmMetaTransaction[],
): Promise<{ maxCost: bigint } | { error: ApiAnyDisplayError }> {
  try {
    const quote = await quoteBatchUserOpMaxCost(chain, network, address, calls);

    if ('error' in quote) {
      return quote;
    }

    if (!await canPayEvmTransactions(chain, network, address, calls, quote.maxCost)) {
      return { error: ApiTransactionError.InsufficientBalance };
    }

    return quote;
  } catch (err) {
    logDebugError(`evm:${chain}:estimateAlchemyBatchUserOpFee`, err);

    return { error: ApiTransactionError.UnsuccesfulTransfer };
  }
}

async function submitAlchemyBatchUserOp(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  privateKey: string,
  calls: EvmMetaTransaction[],
  { maxCostLimit, onSigned, onSent }: Pick<EvmBatchUserOpOptions, 'maxCostLimit' | 'onSigned' | 'onSent'> = {},
): Promise<EvmBatchSubmitResult | { error: ApiAnyDisplayError }> {
  const preconditions = await resolveAlchemyBatchPreconditions(chain, network, address);

  if ('error' in preconditions) {
    return preconditions;
  }

  const { apiUrl, chainId, shouldDelegate } = preconditions;

  try {
    const prepareResult = await prepareAlchemyCalls(apiUrl, address, chainId, calls, shouldDelegate);
    const maxCost = estimateMaxCostFromPrepareResult(prepareResult);

    if (maxCostLimit !== undefined && maxCost > maxCostLimit) {
      return { error: EvmSmartAccountError.UserOperationMismatch };
    }

    if (!await canPayEvmTransactions(chain, network, address, calls, maxCost)) {
      return { error: ApiTransactionError.InsufficientBalance };
    }

    const signedCalls = await signAlchemyPreparedCalls(prepareResult, privateKey, {
      chainId,
      sender: address,
      calls,
      delegate: shouldDelegate ? ALCHEMY_7702_REQUESTED_DELEGATE_ADDRESS : undefined,
    });
    await onSigned?.(maxCost);
    const sendResult = await sendAlchemyPreparedCalls(apiUrl, signedCalls);
    await onSent?.(sendResult.id);
    const confirmation = await waitForAlchemyCallsConfirmation(apiUrl, sendResult.id);

    if (!confirmation.success || !confirmation.txHash) {
      return { error: EvmSmartAccountError.UserOperationFailed };
    }

    return {
      userOpHash: confirmation.userOpHash,
      txHash: confirmation.txHash,
      success: true,
    };
  } catch (err) {
    logDebugError(`evm:${chain}:submitAlchemyBatchUserOp`, err);

    return { error: ApiTransactionError.UnsuccesfulTransfer };
  }
}

async function estimatePimlicoBatchUserOpFee(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  calls: EvmMetaTransaction[],
  gasToken: string,
): Promise<{ maxCost: bigint } | { error: ApiAnyDisplayError }> {
  const preconditions = await resolvePimlicoBatchPreconditions(chain, network, address, gasToken);

  if ('error' in preconditions) {
    return preconditions;
  }

  const { gasTokenAddress, shouldDelegate } = preconditions;
  const chainId = getEvmChainId(network, chain);

  if (chainId === undefined) {
    return { error: ApiTransactionError.WrongNetwork };
  }

  try {
    const eip7702Auth = await resolveEip7702AuthStubForEstimate(
      network, chain, address, chainId, shouldDelegate,
    );

    const estimate = await estimateEvmGaslessBatch(
      chain, network, address, calls, gasTokenAddress, eip7702Auth,
    );
    const maxCost = BigInt(estimate.maxCost);

    if (!isPaymasterDebitWithinTolerance(chainId, maxCost)) {
      return { error: EvmSmartAccountError.GaslessFeeAboveLimit };
    }

    const balanceError = await ensureGasTokenBalance(
      chain,
      network,
      address,
      gasTokenAddress,
      maxCost,
    );

    if (balanceError) {
      return { error: balanceError };
    }

    return { maxCost };
  } catch (err) {
    logDebugError(`evm:${chain}:estimatePimlicoBatchUserOpFee`, err);

    return { error: ApiTransactionError.UnsuccesfulTransfer };
  }
}

async function sendPimlicoBatchUserOp(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  privateKey: string,
  calls: EvmMetaTransaction[],
  gasToken: string,
  maxCostLimit?: bigint,
): Promise<SentPimlicoUserOp | { error: ApiAnyDisplayError }> {
  const preconditions = await resolvePimlicoBatchPreconditions(chain, network, address, gasToken);

  if ('error' in preconditions) {
    return preconditions;
  }

  const { gasTokenAddress, shouldDelegate } = preconditions;
  const chainId = getEvmChainId(network, chain);

  if (chainId === undefined) {
    return { error: ApiTransactionError.WrongNetwork };
  }

  try {
    const estimateEip7702Auth = await resolveEip7702AuthStubForEstimate(
      network, chain, address, chainId, shouldDelegate,
    );

    const estimate = await estimateEvmGaslessBatch(
      chain, network, address, calls, gasTokenAddress, estimateEip7702Auth,
    );

    const maxCost = BigInt(estimate.maxCost);

    if ((maxCostLimit !== undefined && maxCost > maxCostLimit) || !isPaymasterDebitWithinTolerance(chainId, maxCost)) {
      return { error: EvmSmartAccountError.GaslessFeeAboveLimit };
    }

    const balanceError = await ensureGasTokenBalance(
      chain,
      network,
      address,
      gasTokenAddress,
      maxCost,
    );

    if (balanceError) {
      return { error: balanceError };
    }

    // The debit is bound to this fresh quote and to the chain's paymaster ceiling. The fee shown at confirmation
    // is an earlier quote and may be lower.
    if (!isPimlicoUserOperationBound(estimate, {
      chainId,
      sender: address,
      calls,
      gasTokenAddress,
      maxTokenCost: maxCost,
    })) {
      return { error: EvmSmartAccountError.UserOperationMismatch };
    }

    const eip7702Auth = await resolveEip7702AuthForSend(
      network,
      chain,
      address,
      privateKey,
      chainId,
      shouldDelegate,
    );

    const signature = await signPimlicoUserOperation(estimate.userOperation, privateKey, chainId);

    // Nothing past the send may read as a failed transfer: the bundler may hold the operation by then
    const sent = await sendPimlicoUserOp(chain, network, {
      ...estimate.userOperation,
      signature,
      eip7702Auth: eip7702Auth ?? undefined,
    }, hashUserOperationV07(estimate.userOperation, chainId));

    return sent ?? { error: ApiTransactionError.UnsuccesfulTransfer };
  } catch (err) {
    logDebugError(`evm:${chain}:sendPimlicoBatchUserOp`, err);

    return { error: ApiTransactionError.UnsuccesfulTransfer };
  }
}

async function submitPimlicoBatchUserOp(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  privateKey: string,
  calls: EvmMetaTransaction[],
  gasToken: string,
  maxCostLimit?: bigint,
): Promise<EvmBatchSubmitResult | { error: ApiAnyDisplayError }> {
  const sent = await sendPimlicoBatchUserOp(chain, network, address, privateKey, calls, gasToken, maxCostLimit);

  if ('error' in sent) {
    return sent;
  }

  const outcome = sent.outcome ?? await waitForPimlicoUserOpOutcome(chain, network, sent.userOpHash);

  if (outcome.status === 'executed') {
    return { userOpHash: sent.userOpHash, txHash: outcome.txHash, success: true };
  }

  return {
    error: outcome.status === 'unknown'
      ? EvmSmartAccountError.UserOperationPending
      : EvmSmartAccountError.UserOperationFailed,
  };
}

export async function estimateBatchUserOpFee(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  transactions: EvmMetaTransaction[],
  options?: EvmBatchUserOpOptions,
): Promise<{ maxCost: bigint } | { error: ApiAnyDisplayError }> {
  if (options?.needsGasless) {
    if (!options.gasToken) {
      return { error: EvmSmartAccountError.BundlerNotConfigured };
    }

    return estimatePimlicoBatchUserOpFee(chain, network, address, transactions, options.gasToken);
  }

  return estimateAlchemyBatchUserOpFee(chain, network, address, transactions);
}

export async function submitBatchUserOp(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  privateKey: string,
  transactions: EvmMetaTransaction[],
  options?: EvmBatchUserOpOptions,
): Promise<EvmBatchSubmitResult | { error: ApiAnyDisplayError }> {
  if (options?.needsGasless) {
    if (!options.gasToken) {
      return { error: EvmSmartAccountError.BundlerNotConfigured };
    }

    return submitPimlicoBatchUserOp(
      chain, network, address, privateKey, transactions, options.gasToken, options.maxCostLimit,
    );
  }

  return submitAlchemyBatchUserOp(chain, network, address, privateKey, transactions, options);
}

/**
 * Does not wait for a block, so the caller can show the operation as sent while its outcome is still open.
 * An operation priced above `maxCostLimit` in the gas token is refused before it is signed.
 */
export function sendGaslessBatchUserOp(
  chain: EVMChain,
  network: ApiNetwork,
  address: string,
  privateKey: string,
  transactions: EvmMetaTransaction[],
  gasToken: string,
  maxCostLimit?: bigint,
): Promise<SentPimlicoUserOp | { error: ApiAnyDisplayError }> {
  return sendPimlicoBatchUserOp(chain, network, address, privateKey, transactions, gasToken, maxCostLimit);
}

/** Reads what became of an Alchemy operation `onSent` reported. Only an included revert consumed the signed
 * operation; a dropped one stays signed and executable, and any status not known to be final reads as pending.
 * A revert reports 500 with the bundle's receipt, which succeeds when only the user operation reverted */
export async function getBatchUserOpOutcome(network: ApiNetwork, callId: string): Promise<EvmBatchUserOpOutcome> {
  const apiUrl = getAlchemyWalletApiUrl(network);
  if (!apiUrl) return 'pending';
  const { status, receipts } = await getAlchemyCallsStatus(apiUrl, callId);
  const receipt = receipts?.[0];
  if (status === 200 && receipt?.status === '0x1' && receipt.transactionHash) {
    return { txHash: receipt.transactionHash };
  }
  if (status === 500 && receipt?.transactionHash) return 'reverted';
  if (status === 400) return 'dropped';

  return 'pending';
}

export function validateEvmSwapCalls(
  calls: EvmMetaTransaction[],
  allowedTargets: Set<string>,
): ApiAnyDisplayError | undefined {
  if (!calls.length) {
    return ApiTransactionError.UnsuccesfulTransfer;
  }

  for (const call of calls) {
    const normalizedTo = call.to.toLowerCase();
    if (!allowedTargets.has(normalizedTo)) {
      return ApiTransactionError.UnsuccesfulTransfer;
    }

    if (!call.data || call.data === '0x') {
      return ApiTransactionError.UnsuccesfulTransfer;
    }
  }

  return undefined;
}

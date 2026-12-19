import { Address, beginCell, Cell, internal, SendMode, storeMessageRelaxed } from '@ton/core';
import { WalletContractV5R1 } from '@ton/ton/dist/wallets/WalletContractV5R1';

import type { DieselStatus } from '../../../global/types';
import type { FetchDemand } from '../../../util/fetchDemand';
import type { DappProtocolType } from '../../dappProtocols';
import type {
  ApiAccountWithChain,
  ApiAnyDisplayError,
  ApiCheckTransactionDraftOptions,
  ApiCheckTransactionDraftResult,
  ApiFetchEstimateDieselResult,
  ApiMfa,
  ApiNetwork,
  ApiParsedPayload,
  ApiSignedTransfer,
  ApiSubmitGasfullTransferOptions,
  ApiSubmitGasfullTransferResult,
  ApiSubmitGaslessTransferOptions,
  ApiSubmitGaslessTransferResult,
  ApiToken,
  ApiWalletInfo,
} from '../../types';
import type { EmulationResponse } from './toncenter/emulation';
import type {
  AnyTonTransferPayload,
  ApiCheckMultiTransactionDraftResult,
  ApiEmulationWithFallbackResult,
  ApiSubmitMultiTransferResult,
  ApiSubmitSingleFATransferResult,
  PreparedTransactionToSign,
  TonTransferParams,
} from './types';
import type { SignedMfaRequest, Signer } from './util/signer';
import type { TonWallet } from './util/tonCore';
import { ApiTransactionDraftError, ApiTransactionError } from '../../types';
import { ApiCommonError } from '../../types';

import { DEFAULT_FEE, DIESEL_ADDRESS, STON_PTON_ADDRESS } from '../../../config';
import { raceWithAbortSignal, throwIfAborted } from '../../../util/abortSignal';
import { parseAccountId } from '../../../util/account';
import { bigintMultiplyToNumber } from '../../../util/bigint';
import { CircuitOpenError } from '../../../util/circuitBreaker';
import { fromDecimal, toDecimal } from '../../../util/decimals';
import { getToncoinAmountForTransfer } from '../../../util/fee/getTonOperationFees';
import { explainApiTransferFee, getDieselTokenAmount, isDieselAvailable } from '../../../util/fee/transferFee';
import { omit, pick, split } from '../../../util/iteratees';
import { logDebug, logDebugError } from '../../../util/logs';
import { getNativeToken } from '../../../util/tokens';
import { getMaxMessagesInTransaction, isTokenTransferPayload } from '../../../util/ton/transfer';
import { getTonRefusalReason, TonBroadcastRefusedError, TonBroadcastUnknownError } from './util/broadcastOutcome';
import { logDeploymentStateDrift } from './util/deploymentStateDrift';
import { parsePayloadSlice } from './util/metadata';
import { waitUntilWalletSeqnoChanges } from './util/sendBocRetry';
import { sendExternal } from './util/sendExternal';
import { createMfaWalletActions, getSigner } from './util/signer';
import {
  commentToBytes,
  getOurFeePayload,
  getTonClient,
  getWalletPublicKey,
  packBytesAsSnakeCell,
  packBytesAsSnakeForEncryptedData,
  parseAddress,
  parseBase64,
  parseStateInitCell,
} from './util/tonCore';
import { getMfaExtensionSeqno, getMfaFees, resolveMfaExtensionAddress } from './contracts/util';
import { fetchStoredChainAccount, fetchStoredWallet, updateStoredAccount } from '../../common/accounts';
import { callBackendGet } from '../../common/backend';
import { DIESEL_NOT_AVAILABLE } from '../../common/other';
import { withoutTransferConcurrency } from '../../common/preventTransferConcurrency';
import { getTokenByAddress } from '../../common/tokens';
import { MINUTE, SEC } from '../../constants';
import { ApiServerError, getPreSendError, handleServerError } from '../../errors';
import { checkHasTransaction, fetchHasTransaction } from './activities';
import { resolveAddress } from './address';
import {
  ATTEMPTS,
  FEE_FACTOR,
  GASLESS_ROUTE_BY_WALLET_VERSION,
  JettonOpCode,
  LEDGER_VESTING_SUBWALLET_ID,
  TRANSFER_TIMEOUT_SEC,
} from './constants';
import { emulateTransaction } from './emulation';
import { prepareMfaRefillBundle } from './mfaRefill';
import { decodeReserveKeyBinding } from './reserveKeyPreview';
import {
  buildTokenTransfer,
  calculateTokenBalanceWithMintless,
  getTokenBalanceWithMintless,
} from './tokens';
import { getContractInfo, getTonWallet, getWalletBalance, getWalletInfo, getWalletSeqno } from './wallet';

/** Transaction options only available in TON */
type CustomTransactionOptions<T> = Omit<T, 'payload'> & {
  payload?: AnyTonTransferPayload;
  forwardAmount?: bigint;
};

const WAIT_TRANSFER_TIMEOUT = MINUTE;
const WAIT_PAUSE = SEC;

const WALLET_INFO_CACHE_TTL = 5 * SEC;

async function getMfaExtensionSeqnoWithFallback(
  network: ApiNetwork,
  walletAddress: Address,
  storedExtensionAddress: string,
  signal?: AbortSignal,
  demand?: FetchDemand,
) {
  try {
    return await getMfaExtensionSeqno(network, storedExtensionAddress, signal, demand);
  } catch (err) {
    throwIfAborted(signal);
    const resolved = await resolveMfaExtensionAddress(network, walletAddress, signal);
    if (!resolved) throw err;

    try {
      if (!Address.parse(storedExtensionAddress).equals(Address.parse(resolved))) {
        return await getMfaExtensionSeqno(network, resolved, signal);
      }
    } catch {
      // Ignore parsing issues and try resolved address anyway.
    }

    return await getMfaExtensionSeqno(network, resolved);
  }
}

async function getRequiredMfaExtensionSeqno(
  network: ApiNetwork,
  wallet: TonWallet,
  mfa: ApiMfa | undefined,
  logPrefix: string,
  signal?: AbortSignal,
  demand?: FetchDemand,
) {
  if (!mfa) return undefined;

  try {
    return await getMfaExtensionSeqnoWithFallback(network, wallet.address, mfa.address, signal, demand);
  } catch (err) {
    throwIfAborted(signal);
    logDebugError(logPrefix, 'Failed to get MFA extension seqno', err);
    throw err;
  }
}

const MAX_BALANCE_WITH_CHECK_DIESEL = 100000000n; // 0.1 TON
const PENDING_DIESEL_TIMEOUT_SEC = 15 * 60; // 15 min

type WalletInfoCacheEntry = {
  info: ApiWalletInfo;
  fetchedAt: number;
};

const walletInfoCache = new Map<string, WalletInfoCacheEntry>();
const inFlightTransfers = new Set<string>();

function getWalletInfoCacheKey(network: ApiNetwork, address: string) {
  return `${network}:${address}`;
}

/** Blocks caching of wallet info during an active send to avoid using stale seqno */
function markTransferInFlight(network: ApiNetwork, address: string) {
  inFlightTransfers.add(getWalletInfoCacheKey(network, address));
}

function clearTransferInFlight(network: ApiNetwork, address: string) {
  inFlightTransfers.delete(getWalletInfoCacheKey(network, address));
}

function isTransferInFlight(network: ApiNetwork, address: string) {
  return inFlightTransfers.has(getWalletInfoCacheKey(network, address));
}

function readCachedWalletInfo(network: ApiNetwork, address: string) {
  const cacheKey = getWalletInfoCacheKey(network, address);
  const entry = walletInfoCache.get(cacheKey);
  if (!entry) return undefined;

  if (Date.now() - entry.fetchedAt > WALLET_INFO_CACHE_TTL) {
    walletInfoCache.delete(cacheKey);
    return undefined;
  }

  return entry.info;
}

function rememberWalletInfo(network: ApiNetwork, address: string, info: ApiWalletInfo) {
  if (isTransferInFlight(network, address)) {
    return;
  }

  walletInfoCache.set(getWalletInfoCacheKey(network, address), {
    info,
    fetchedAt: Date.now(),
  });
}

function consumeCachedWalletInfo(network: ApiNetwork, address: string, allowInFlight = false) {
  if (!allowInFlight && isTransferInFlight(network, address)) {
    return undefined;
  }

  const cacheKey = getWalletInfoCacheKey(network, address);
  const info = readCachedWalletInfo(network, address);
  if (info) {
    walletInfoCache.delete(cacheKey);
  }

  return info;
}

export async function checkTransactionDraft(
  options: CustomTransactionOptions<ApiCheckTransactionDraftOptions>,
  signal?: AbortSignal,
): Promise<ApiCheckTransactionDraftResult> {
  const {
    accountId,
    amount = 0n,
    tokenAddress,
    payload: rawPayload,
    stateInit: stateInitString,
    forwardAmount,
    allowGasless,
    isGaslessPreferred,
  } = options;
  let { toAddress } = options;

  const { network } = parseAccountId(accountId);

  let result: ApiCheckTransactionDraftResult = {};

  try {
    result = await checkToAddress(network, toAddress, signal);
    if ('error' in result) {
      return result;
    }

    toAddress = result.resolvedAddress!;

    const { isInitialized } = await getContractInfo(network, toAddress, signal);

    let stateInit: Cell | undefined;

    if (stateInitString) {
      try {
        stateInit = Cell.fromBase64(stateInitString);
      } catch {
        return {
          ...result,
          error: ApiTransactionDraftError.InvalidStateInit,
        };
      }
    }

    if (result.isBounceable && !isInitialized && !stateInit) {
      result.isToAddressNew = !(await (signal
        ? fetchHasTransaction(network, toAddress, signal)
        : checkHasTransaction(network, toAddress)));
      return {
        ...result,
        error: ApiTransactionDraftError.InactiveContract,
      };
    }

    result.resolvedAddress = toAddress;

    if (amount < 0n) {
      return {
        ...result,
        error: ApiTransactionDraftError.InvalidAmount,
      };
    }

    const account = await fetchStoredChainAccount(accountId, 'ton');
    const wallet = getTonWallet(account.byChain.ton);
    const { address } = account.byChain.ton;
    const signer = getSigner(accountId, account, undefined, true);
    const walletInfo = await getWalletInfo(network, wallet, signal);
    if (!signal) {
      rememberWalletInfo(network, address, walletInfo);
    }
    logDeploymentStateDrift(address, account.byChain.ton.isInitialized, walletInfo.isInitialized);
    const { seqno, balance: toncoinBalance } = walletInfo;

    let toncoinAmount: bigint;
    let balance: bigint;
    let fee: bigint;
    let realFee: bigint;
    let payload: Cell | undefined;

    const payloadResult = await convertPayloadToCell(rawPayload, network, toAddress, signer);
    if ('error' in payloadResult) {
      return { ...result, error: payloadResult.error };
    }
    payload = payloadResult.cell;

    if (!tokenAddress) {
      balance = toncoinBalance;
      toncoinAmount = amount;
      fee = 0n;
      realFee = 0n;
    } else {
      const tokenTransfer = await buildTokenTransfer({
        network,
        tokenAddress,
        fromAddress: address,
        toAddress,
        amount,
        payload,
        forwardAmount,
        isLedger: account.type === 'ledger',
        ...(signal && { signal }),
      });
      ({ amount: toncoinAmount, toAddress, payload } = tokenTransfer);
      const { realAmount: realToncoinAmount, isTokenWalletDeployed, mintlessTokenBalance } = tokenTransfer;

      // When the token is transferred, actually some TON is transferred, and the token sits inside the payload.
      // From the user perspective, this TON amount is a fee.
      fee = toncoinAmount;
      realFee = realToncoinAmount;

      const tokenWalletAddress = toAddress;
      balance = await calculateTokenBalanceWithMintless(
        network, tokenWalletAddress, isTokenWalletDeployed, mintlessTokenBalance, signal,
      );
    }

    const isFullTonTransfer = !options.isAmountExact && !tokenAddress && toncoinBalance === amount;

    const mfaExtensionSeqno = await getRequiredMfaExtensionSeqno(
      network,
      wallet,
      account.byChain.ton.mfa,
      'checkTransactionDraft',
      signal,
    );

    // A plain native Max draft prices the refill without spending its reserve; affordability still uses `amount`
    const shouldEstimateMfaMaxFee = isFullTonTransfer && mfaExtensionSeqno !== undefined && !payload && !stateInit;

    const signingOptions = {
      account,
      accountId,
      messages: [{
        toAddress,
        amount: shouldEstimateMfaMaxFee ? 0n : toncoinAmount,
        payload,
        stateInit,
        hints: {
          tokenAddress,
        },
      }],
      seqno,
      signer,
      doPayFeeFromAmount: isFullTonTransfer,
    };

    const signingResult = await signTransaction({ ...signingOptions, mfaExtensionSeqno });
    if ('error' in signingResult) {
      return {
        ...result,
        error: signingResult.error,
      };
    }

    const mfaFee = mfaExtensionSeqno !== undefined ? signingResult.mfaFee ?? 0n : 0n;

    const emulation = applyFeeFactorToEmulationResult(
      mfaExtensionSeqno !== undefined
        ? getMfaTraceEmulation(signingResult.mfaNetworkFee ?? 0n)
        : await emulateTransactionWithFallback(
          network, wallet, signingResult.transaction, walletInfo.isInitialized, signal,
        ),
    );

    // todo: Use `received` from the emulation to calculate the real fee. Check what happens when the receiver is the same wallet.
    const { networkFee } = emulation;
    // The refill is a native wallet debit, so fold it into the existing displayed MFA fee (phi).
    const refillAmount = signingResult.mfaRefill ?? 0n;
    fee += networkFee + refillAmount;
    realFee += networkFee + refillAmount;
    result.diesel = DIESEL_NOT_AVAILABLE;

    const effectiveToncoinBalance = toncoinBalance + mfaFee;
    const shouldAllowGasless = allowGasless && !account.byChain.ton.mfa;

    let isEnoughBalance: boolean;

    if (!tokenAddress) {
      isEnoughBalance = effectiveToncoinBalance >= fee + (isFullTonTransfer && !refillAmount ? 0n : amount);
    } else {
      const canTransferGasfully = effectiveToncoinBalance >= fee;

      if (shouldAllowGasless) {
        result.diesel = await getDiesel({
          accountId,
          tokenAddress,
          // A developer who prefers gasless has the diesel priced as if the wallet held no TON
          canTransferGasfully: canTransferGasfully && !isGaslessPreferred,
          toncoinBalance: isGaslessPreferred ? 0n : effectiveToncoinBalance,
          tokenBalance: balance,
          transferAmount: toncoinAmount,
          signal,
        });
      }

      if (isDieselAvailable(result.diesel)) {
        isEnoughBalance = amount + getDieselTokenAmount(result.diesel) <= balance;
      } else {
        isEnoughBalance = canTransferGasfully && amount <= balance;
      }
    }

    const tokenId = tokenAddress
      ? getTokenByAddress(tokenAddress)!.tokenId
      : getNativeToken('ton').tokenId;

    result.explainedFee = explainApiTransferFee({
      fee,
      realFee,
      diesel: result.diesel,
      tokenId,
    });
    if (mfaExtensionSeqno !== undefined) {
      result.explainedFee.canTransferFullBalance = false;
    }

    return isEnoughBalance ? result : {
      ...result,
      error: ApiTransactionDraftError.InsufficientBalance,
    };
  } catch (err: any) {
    throwIfAborted(signal);
    return {
      ...handleServerError(err),
      ...result,
    };
  }
}

function estimateDiesel(
  address: string,
  tokenAddress: string,
  toncoinAmount: string,
  isW5?: boolean,
  isStars?: boolean,
  signal?: AbortSignal,
) {
  return callBackendGet<{
    status: DieselStatus;
    // The amount is defined only when the status is "available" or "stars-fee": https://github.com/mytonwallet-org/mytonwallet-backend/blob/44c1bf43fb776286152db8901b45fe8341752e35/src/endpoints/diesel.ts#L163
    amount?: string;
    pendingCreatedAt?: string;
  }>('/diesel/estimate', {
    address, tokenAddress, toncoinAmount, isW5, isStars,
  }, undefined, signal);
}

export async function checkToAddress(network: ApiNetwork, toAddress: string, signal?: AbortSignal) {
  const resolved = await resolveAddress(network, toAddress, undefined, signal);
  if ('error' in resolved) return resolved;
  toAddress = resolved.address;

  const { isUserFriendly, isTestOnly, isBounceable } = parseAddress(toAddress);

  const result = {
    addressName: resolved.name,
    resolvedAddress: resolved.address,
    isMemoRequired: resolved.isMemoRequired,
    isScam: resolved.isScam,
    isKnownAddressListMissing: resolved.isKnownAddressListMissing,
    isBounceable,
  };

  const regex = /[+=/]/;
  const isUrlSafe = !regex.test(toAddress);

  if (!isUserFriendly || !isUrlSafe || (network === 'mainnet' && isTestOnly)) {
    return {
      ...result,
      error: ApiTransactionDraftError.InvalidAddressFormat,
    };
  }

  return result;
}

export async function submitGasfullTransfer(
  options: CustomTransactionOptions<ApiSubmitGasfullTransferOptions>,
): Promise<ApiSubmitGasfullTransferResult | { error: string }> {
  const {
    accountId,
    enclaveToken,
    amount,
    stateInit: stateInitBase64,
    tokenAddress,
    payload: rawPayload,
    forwardAmount,
    fee,
    noFeeCheck,
  } = options;
  let { toAddress } = options;

  const { network } = parseAccountId(accountId);

  try {
    const account = await fetchStoredChainAccount(accountId, 'ton');
    const { address: fromAddress } = account.byChain.ton;
    const wallet = getTonWallet(account.byChain.ton);
    const signer = getSigner(accountId, account, enclaveToken);

    const payloadResult = await convertPayloadToCell(rawPayload, network, toAddress, signer);
    if ('error' in payloadResult) return payloadResult;
    let payload = payloadResult.cell;
    const { encryptedComment } = payloadResult;
    // The pending row reads as the record, never as a spend, until the indexed one replaces it
    const reserveKeyRegistration = !tokenAddress && rawPayload && !(rawPayload instanceof Cell)
      && rawPayload.type === 'base64'
      ? decodeReserveKeyBinding(network, fromAddress, rawPayload.data)
      : undefined;

    let stateInit = stateInitBase64 ? Cell.fromBase64(stateInitBase64) : undefined;
    let toncoinAmount: bigint;

    if (!tokenAddress) {
      toncoinAmount = amount;
    } else {
      ({
        amount: toncoinAmount,
        toAddress,
        payload,
        stateInit,
      } = await buildTokenTransfer({
        network,
        tokenAddress,
        fromAddress,
        toAddress,
        amount,
        payload,
        forwardAmount,
        isLedger: account.type === 'ledger',
      }));
    }

    return await withoutTransferConcurrency(network, fromAddress, async (finalizeInBackground) => {
      markTransferInFlight(network, fromAddress);
      let clearInBackground = false;

      try {
        const cachedWalletInfo = consumeCachedWalletInfo(network, fromAddress, true);
        const walletInfo = cachedWalletInfo ?? await getWalletInfo(network, wallet);

        const { seqno, balance: toncoinBalance, isInitialized } = walletInfo;
        logDeploymentStateDrift(fromAddress, account.byChain.ton.isInitialized, isInitialized);
        const isFullTonTransfer = !options.isAmountExact && !tokenAddress && toncoinBalance === amount;

        const mfaExtensionSeqno = await getRequiredMfaExtensionSeqno(
          network,
          wallet,
          account.byChain.ton.mfa,
          'submitTransfer',
        );

        const messages = [{
          toAddress,
          amount: toncoinAmount,
          payload,
          stateInit,
          hints: {
            tokenAddress,
          },
        }];
        const signingResult = await signTransaction({
          account,
          accountId,
          messages,
          seqno,
          signer,
          doPayFeeFromAmount: isFullTonTransfer,
          mfaExtensionSeqno,
        });
        if ('error' in signingResult) return signingResult;
        const { transaction, mfaRequest } = signingResult;

        if (mfaRequest) {
          const refillAmount = signingResult.mfaRefill ?? 0n;
          const networkFee = getMfaFinalNetworkFee(signingResult);
          const effectiveBalance = toncoinBalance + (signingResult.mfaFee ?? 0n);
          if (effectiveBalance < toncoinAmount + refillAmount + networkFee) {
            return { error: ApiTransactionError.InsufficientBalance };
          }
          return { mfaRequest, ...(reserveKeyRegistration && { localActivityParams: { reserveKeyRegistration } }) };
        }

        if (!noFeeCheck) {
          if (fee !== undefined) {
            const isEnoughBalance = tokenAddress
              ? toncoinBalance >= fee
              : isFullTonTransfer
                ? toncoinBalance > fee
                : toncoinBalance >= toncoinAmount + fee;

            if (!isEnoughBalance) {
              return { error: ApiTransactionError.InsufficientBalance };
            }
          } else {
            const { networkFee } = await emulateTransactionWithFallback(network, wallet, transaction, isInitialized);

            const isEnoughBalance = isFullTonTransfer
              ? toncoinBalance > networkFee
              : toncoinBalance >= toncoinAmount + networkFee;

            if (!isEnoughBalance) {
              return { error: ApiTransactionError.InsufficientBalance };
            }
          }
        }

        const client = getTonClient(network);
        const { msgHash, msgHashNormalized } = await sendExternal(
          client,
          wallet,
          transaction,
          undefined,
          isInitialized,
        );

        finalizeInBackground(async () => {
          try {
            await waitForWalletSeqnoChange(network, fromAddress, seqno);
          } finally {
            clearTransferInFlight(network, fromAddress);
          }
        });
        clearInBackground = true;

        return {
          txId: msgHashNormalized,
          msgHashForCexSwap: msgHash,
          localActivityParams: {
            externalMsgHashNorm: msgHashNormalized,
            encryptedComment,
            ...(reserveKeyRegistration && { reserveKeyRegistration }),
          },
        };
      } finally {
        if (!clearInBackground) {
          clearTransferInFlight(network, fromAddress);
        }
      }
    });
  } catch (err: any) {
    logDebugError('submitTransfer', err);

    return { error: resolveTransactionError(err) };
  }
}

export async function submitGaslessTransfer(
  options: CustomTransactionOptions<ApiSubmitGaslessTransferOptions>,
): Promise<ApiSubmitGaslessTransferResult | { error: string }> {
  try {
    const {
      toAddress,
      amount,
      accountId,
      enclaveToken,
      tokenAddress,
      payload: rawPayload,
      forwardAmount,
      noFeeCheck,
      dieselAmount,
      isGaslessWithStars,
    } = options;

    const { network } = parseAccountId(accountId);

    const account = await fetchStoredChainAccount(accountId, 'ton');
    const { address: fromAddress, version } = account.byChain.ton;
    const signer = getSigner(accountId, account, enclaveToken);

    const payloadResult = await convertPayloadToCell(rawPayload, network, toAddress, signer);
    if ('error' in payloadResult) return payloadResult;
    const { cell: payload, encryptedComment } = payloadResult;

    const messages: TonTransferParams[] = [
      await buildTokenTransfer({
        network,
        tokenAddress,
        fromAddress,
        toAddress,
        amount,
        payload,
        forwardAmount,
        isLedger: account.type === 'ledger',
      }),
    ];

    if (!isGaslessWithStars) {
      messages.push(
        await buildTokenTransfer({
          network,
          tokenAddress,
          fromAddress,
          toAddress: DIESEL_ADDRESS,
          amount: dieselAmount,
          shouldSkipMintless: true,
          payload: getOurFeePayload(),
          isLedger: account.type === 'ledger',
        }),
      );
    }

    const result = await submitMultiTransfer({
      accountId,
      signer,
      messages,
      isGasless: true,
      noFeeCheck,
    });
    if ('error' in result) return result;
    if ('mfaRequest' in result) return { error: ApiCommonError.Unexpected };

    return {
      txId: result.msgHashNormalized,
      msgHashForCexSwap: result.msgHash,
      paymentLink: result.paymentLink,
      localActivityParams: {
        externalMsgHashNorm: result.msgHashNormalized,
        encryptedComment,
        extra: {
          withW5Gasless: (version && GASLESS_ROUTE_BY_WALLET_VERSION[version]) === 'w5',
        },
      },
    };
  } catch (err) {
    logDebugError('submitTransferWithDiesel', err);

    return { error: resolveTransactionError(err) };
  }
}

async function convertPayloadToCell(
  payload: AnyTonTransferPayload | undefined,
  network: ApiNetwork,
  toAddress: string,
  signer: Signer,
): Promise<{ cell?: Cell; encryptedComment?: string } | { error: ApiAnyDisplayError }> {
  if (!payload || payload instanceof Cell) {
    return { cell: payload };
  }

  if (payload.type === 'comment') {
    if (payload.shouldEncrypt) {
      return makeEncryptedCommentPayload(payload.text, network, toAddress, signer);
    }

    // This is what @ton/core does under the hood when a string payload is passed to `internal()`
    return { cell: packBytesAsSnakeCell(commentToBytes(payload.text)) };
  }

  if (payload.type === 'base64') {
    return { cell: parseBase64(payload.data) };
  }

  if (payload.type === 'binary') {
    return payload.data.length ? { cell: packBytesAsSnakeCell(payload.data) } : {};
  }

  throw new TypeError(`Unexpected payload type ${(payload as AnyTonTransferPayload).type}`);
}

async function makeEncryptedCommentPayload(
  comment: string,
  network: ApiNetwork,
  toAddress: string,
  signer: Signer,
) {
  const toPublicKey = await getWalletPublicKey(network, toAddress);
  if (!toPublicKey) {
    return { error: ApiTransactionDraftError.WalletNotInitialized };
  }

  const result = await signer.encryptComment(comment, toPublicKey);
  if ('error' in result) {
    return result;
  }

  return {
    cell: packBytesAsSnakeForEncryptedData(result),
    encryptedComment: result.subarray(4).toString('base64'),
  };
}

export function resolveTransactionError(error: any): ApiAnyDisplayError | string {
  if (error instanceof CircuitOpenError) {
    return ApiCommonError.ServerError;
  }
  if (error instanceof TonBroadcastUnknownError) {
    return ApiTransactionError.UnsuccesfulTransfer;
  }
  // An answer to an estimate or another request before the broadcast names a cause that no earlier try can explain
  const reason = error instanceof TonBroadcastRefusedError
    ? error.reason
    : error instanceof ApiServerError ? getTonRefusalReason(error.message) : undefined;
  if (reason === 'expired') {
    return ApiTransactionError.IncorrectDeviceTime;
  }
  if (reason === 'seqnoTaken') {
    return ApiTransactionError.ConcurrentTransaction;
  }
  if (error instanceof ApiServerError && error.statusCode === 400) {
    return error.message;
  }
  return getPreSendError(error);
}

export async function checkMultiTransactionDraft(
  accountId: string,
  messages: TonTransferParams[],
  isGasless?: boolean,
  onRawTrace?: (trace: EmulationResponse) => void,
  // Attached TON and network fees reserved for earlier batches
  previousCost = 0n,
  demand?: FetchDemand,
  isTonConnect = false,
): Promise<ApiCheckMultiTransactionDraftResult> {
  let totalAmount: bigint = 0n;

  const { network } = parseAccountId(accountId);
  const account = await fetchStoredChainAccount(accountId, 'ton');

  try {
    for (const { toAddress, amount } of messages) {
      if (amount < 0n) {
        return { error: ApiTransactionDraftError.InvalidAmount };
      }

      const isMainnet = network === 'mainnet';
      const { isValid, isTestOnly } = parseAddress(toAddress);

      if (!isValid || (isMainnet && isTestOnly)) {
        return { error: ApiTransactionDraftError.InvalidToAddress };
      }

      totalAmount += amount;
    }

    // Check individual token balances
    const { hasInsufficientTokenBalance, parsedPayloads } = await isTokenBalanceInsufficient(
      network,
      account.byChain.ton.address,
      messages,
      demand,
    );

    const wallet = getTonWallet(account.byChain.ton);
    const walletInfo = await getWalletInfo(network, wallet, undefined, demand);
    rememberWalletInfo(network, account.byChain.ton.address, walletInfo);
    const { seqno, balance } = walletInfo;

    const signer = getSigner(accountId, account, undefined, true);
    const mfaExtensionSeqno = await getRequiredMfaExtensionSeqno(
      network,
      wallet,
      account.byChain.ton.mfa,
      'checkMultiTransactionDraft',
      undefined,
      demand,
    );

    const signingOptions = {
      accountId, account, messages, seqno, signer, isTonConnect, onRawTrace,
    };

    const signingResult = await signTransaction({ ...signingOptions, mfaExtensionSeqno });
    if ('error' in signingResult) return signingResult;

    const mfaFee = mfaExtensionSeqno !== undefined ? signingResult.mfaFee ?? 0n : 0n;

    const emulation = applyFeeFactorToEmulationResult(
      mfaExtensionSeqno !== undefined
        ? getMfaTraceEmulation(signingResult.mfaNetworkFee ?? 0n)
        : await emulateTransactionWithFallback(
          network,
          wallet,
          signingResult.transaction,
          walletInfo.isInitialized,
          undefined,
          onRawTrace,
          demand,
        ),
    );
    if (mfaExtensionSeqno !== undefined) {
      // The trace fee gets the normal safety factor; the refill is an exact wallet debit and must not be multiplied.
      emulation.networkFee += signingResult.mfaRefill ?? 0n;
    }
    const result = {
      emulation,
      parsedPayloads,
      mfaRefill: signingResult.mfaRefill === undefined ? undefined : {
        toAddress: account.byChain.ton.mfa!.address,
        amount: signingResult.mfaRefill,
      },
    };

    // TODO Should `totalAmount` be `0` for `isGasless`?
    // Check for insufficient balance (both tokens and TON) and return error
    const effectiveBalance = balance + mfaFee;
    const hasInsufficientTonBalance = (!isGasless || mfaExtensionSeqno !== undefined)
      && effectiveBalance < previousCost + totalAmount + result.emulation.networkFee;

    if (hasInsufficientTokenBalance || hasInsufficientTonBalance) {
      return { ...result, error: ApiTransactionDraftError.InsufficientBalance };
    }

    return result;
  } catch (err: any) {
    return handleServerError(err);
  }
}

export async function isTokenBalanceInsufficient(
  network: ApiNetwork,
  walletAddress: string,
  messages: TonTransferParams[],
  demand?: FetchDemand,
): Promise<{
    hasInsufficientTokenBalance: boolean;
    parsedPayloads: (ApiParsedPayload | undefined)[];
  }> {
  const payloadParsingResults = await Promise.all(
    messages.map(async ({ payload, toAddress }) => {
      if (!payload) return { tokenResult: undefined, parsedPayload: undefined };

      try {
        const parsedPayload = await parsePayloadSlice(network, toAddress, payload.beginParse(), {
          expectedOwnerAddress: walletAddress,
          demand,
        });

        if (parsedPayload?.type === 'tokens:transfer') {
          return {
            tokenResult: {
              tokenAddress: parsedPayload.tokenAddress,
              amount: parsedPayload.amount,
            },
            parsedPayload,
          };
        }

        return {
          tokenResult: undefined,
          parsedPayload: isTokenTransferPayload(parsedPayload) ? parsedPayload : undefined,
          isUnverifiedTokenTransfer: !parsedPayload && isJettonTransferBody(payload),
        };
      } catch (e) {
        // If payload parsing fails, treat as regular TON transfer
        logDebugError('isTokenBalanceInsufficient', 'Error parsing payload', e);
      }

      return { tokenResult: undefined, parsedPayload: undefined };
    }),
  );

  // Accumulate token amounts by address
  const tokenAmountsByAddress: Record<string, bigint> = {};
  const parsedPayloads = payloadParsingResults.map((result) => result?.parsedPayload);

  for (const result of payloadParsingResults) {
    if (result?.tokenResult) {
      const { tokenAddress, amount } = result.tokenResult;

      if (!tokenAmountsByAddress[tokenAddress]) {
        tokenAmountsByAddress[tokenAddress] = 0n;
      }
      tokenAmountsByAddress[tokenAddress] += amount;
    }
  }

  // The balance of a sender jetton wallet that can't be verified (e.g. it's not deployed) is assumed to be 0
  if (payloadParsingResults.some((result) => result.isUnverifiedTokenTransfer)) {
    return { hasInsufficientTokenBalance: true, parsedPayloads };
  }

  const tokenAddresses = Object.keys(tokenAmountsByAddress);
  if (tokenAddresses.length === 0) {
    return { hasInsufficientTokenBalance: false, parsedPayloads }; // No token transfers
  }

  const tokenBalances = await Promise.all(
    tokenAddresses.map((tokenAddress) =>
      tokenAddress !== STON_PTON_ADDRESS
        ? getTokenBalanceWithMintless(network, walletAddress, tokenAddress, demand)
        : Promise.resolve(0n),
    ),
  );

  // Check if any token has insufficient balance
  for (let i = 0; i < tokenAddresses.length; i++) {
    const tokenAddress = tokenAddresses[i];
    const requiredAmount = tokenAmountsByAddress[tokenAddress];
    const availableBalance = tokenBalances[i];

    if (tokenAddress === STON_PTON_ADDRESS) {
      continue; // PTON can be here from the built-in swaps
    }

    if (availableBalance < requiredAmount) {
      return { hasInsufficientTokenBalance: true, parsedPayloads };
    }
  }

  return { hasInsufficientTokenBalance: false, parsedPayloads };
}

function isJettonTransferBody(body: Cell) {
  const slice = body.beginParse();
  return slice.remainingBits >= 32 && (slice.loadUint(32) as JettonOpCode) === JettonOpCode.Transfer;
}

export type GaslessType = 'diesel' | 'w5';

interface SubmitMultiTransferOptions {
  accountId: string;
  /**
   * Built by the caller, not here: constructing a signer reads the secret, and one Enclave session
   * usage covers one read. Taking the signer instead of the token makes a second read unrepresentable
   * for a caller that already holds one.
   */
  signer: Signer;
  messages: TonTransferParams[];
  expireAt?: number;
  isGasless?: boolean;
  noFeeCheck?: boolean;
  /** A preceding batch must be consumed before another transaction can be sent */
  previousSeqno?: number;
}

type ApiSubmitMultiTransferWithMfaResult = ApiSubmitMultiTransferResult | {
  mfaRequest: SignedMfaRequest;
};

async function submitMultiTransferInternal(
  {
    accountId, signer, messages, expireAt, isGasless, noFeeCheck, previousSeqno,
  }: SubmitMultiTransferOptions,
  options?: { allowMfaRequest?: boolean },
): Promise<ApiSubmitMultiTransferWithMfaResult> {
  const { network } = parseAccountId(accountId);

  const account = await fetchStoredChainAccount(accountId, 'ton');
  const { address: fromAddress, version } = account.byChain.ton;

  try {
    const wallet = getTonWallet(account.byChain.ton);

    let totalAmount = 0n;
    messages.forEach((message) => {
      totalAmount += BigInt(message.amount);
    });

    return await withoutTransferConcurrency(network, fromAddress, async (finalizeInBackground) => {
      markTransferInFlight(network, fromAddress);
      let clearInBackground = false;

      try {
        const cachedWalletInfo = consumeCachedWalletInfo(network, fromAddress, true);
        const walletInfo = cachedWalletInfo ?? await getWalletInfo(network, wallet);
        const { seqno, balance, isInitialized: walletIsInitialized } = walletInfo;
        logDeploymentStateDrift(fromAddress, account.byChain.ton.isInitialized, walletIsInitialized);

        if (previousSeqno !== undefined && seqno <= previousSeqno) {
          return { error: ApiTransactionError.ConcurrentTransaction };
        }

        const mfaExtensionSeqno = await getRequiredMfaExtensionSeqno(
          network,
          wallet,
          account.byChain.ton.mfa,
          'submitMultiTransfer',
        );

        const gaslessType = isGasless && version ? GASLESS_ROUTE_BY_WALLET_VERSION[version] : undefined;
        if (isGasless && !gaslessType) return { error: ApiCommonError.Unexpected };
        const withW5Gasless = gaslessType === 'w5';

        const signingResult = await signTransaction({
          account,
          accountId,
          messages,
          expireAt: withW5Gasless
            ? Math.round(Date.now() / 1000) + PENDING_DIESEL_TIMEOUT_SEC
            : expireAt,
          seqno,
          signer,
          shouldBeInternal: withW5Gasless,
          mfaExtensionSeqno,
        });
        if ('error' in signingResult) return signingResult;
        const { transaction, mfaRequest } = signingResult;

        if (mfaRequest) {
          const refillAmount = signingResult.mfaRefill ?? 0n;
          const networkFee = getMfaFinalNetworkFee(signingResult);
          const effectiveBalance = balance + (signingResult.mfaFee ?? 0n);
          if (effectiveBalance < totalAmount + refillAmount + networkFee) {
            return { error: ApiTransactionError.InsufficientBalance };
          }
          logDebug('submitMultiTransfer', 'MFA confirmation is required for multi-transfer', {
            accountId,
            fromAddress,
            messagesCount: messages.length,
            mfaAddress: account.byChain.ton.mfa?.address,
          });

          if (options?.allowMfaRequest) {
            return { mfaRequest };
          }

          // eslint-disable-next-line no-console
          console.error(
            '[submitMultiTransfer] MFA confirmation is required, but multi-transfer flow has no MFA handoff',
            {
              accountId,
              fromAddress,
              messagesCount: messages.length,
              mfaAddress: account.byChain.ton.mfa?.address,
            },
          );
          return { error: ApiCommonError.Unexpected };
        }

        if (!noFeeCheck && !isGasless) {
          const { networkFee } = await emulateTransactionWithFallback(
            network,
            wallet,
            transaction,
            walletIsInitialized,
          );
          if (balance < totalAmount + networkFee) {
            return { error: ApiTransactionError.InsufficientBalance };
          }
        }

        const client = getTonClient(network);
        const { msgHash, boc, paymentLink, msgHashNormalized } = await sendExternal(
          client,
          wallet,
          transaction,
          gaslessType,
          walletIsInitialized,
        );

        if (!isGasless) {
          finalizeInBackground(async () => {
            try {
              await waitForWalletSeqnoChange(network, fromAddress, seqno);
            } finally {
              clearTransferInFlight(network, fromAddress);
            }
          });
          clearInBackground = true;
        } else {
          // TODO: Wait for gasless transfer
        }

        const clearedMessages = messages.map((message) => {
          if (typeof message.payload !== 'string' && typeof message.payload !== 'undefined') {
            return omit(message, ['payload']);
          }
          return message;
        });

        return {
          seqno,
          amount: totalAmount.toString(),
          messages: clearedMessages,
          boc,
          msgHash,
          msgHashNormalized,
          paymentLink,
          withW5Gasless,
        };
      } finally {
        if (!clearInBackground) {
          clearTransferInFlight(network, fromAddress);
        }
      }
    });
  } catch (err) {
    logDebugError('submitMultiTransfer', err);
    return { error: resolveTransactionError(err) };
  }
}

// todo: Support submitting multiple transactions (not only multiple messages). The signing already supports that. It will allow to:
//  1) send multiple NFTs with a single API call,
//  2) renew multiple domains in a single function call,
//  3) simplify the implementation of swapping with Ledger
export async function submitMultiTransfer({
  accountId, signer, messages, expireAt, isGasless, noFeeCheck,
}: SubmitMultiTransferOptions): Promise<ApiSubmitSingleFATransferResult | { error: ApiAnyDisplayError }> {
  const result = await submitMultiTransferInternal({
    accountId, signer, messages, expireAt, isGasless, noFeeCheck,
  });

  return 'mfaRequest' in result ? { error: ApiCommonError.Unexpected } : result as ApiSubmitSingleFATransferResult;
}

export async function submitMultiTransferWithMfa({
  accountId, signer, messages, expireAt, isGasless, noFeeCheck, previousSeqno,
}: SubmitMultiTransferOptions): Promise<ApiSubmitMultiTransferWithMfaResult> {
  return submitMultiTransferInternal(
    {
      accountId, signer, messages, expireAt, isGasless, noFeeCheck, previousSeqno,
    },
    { allowMfaRequest: true },
  );
}

export async function signTransfers(
  accountId: string,
  messages: TonTransferParams[],
  enclaveToken?: string,
  expireAt?: number,
  /** Used for specific transactions on vesting.ton.org */
  ledgerVestingAddress?: string,
  isTonConnect?: boolean,
  expectedMfaRefill?: bigint,
): Promise<
  | ApiSignedTransfer<DappProtocolType.TonConnect>[]
  | { mfaRequest: SignedMfaRequest }
  | { error: ApiAnyDisplayError }
  > {
  const account = await fetchStoredChainAccount(accountId, 'ton');
  const { network } = parseAccountId(accountId);

  // If there is an outgoing transfer in progress, this expression waits for it to finish. This helps to avoid seqno
  // mismatches. This is not fully reliable, because the signed transactions are sent by a separate API method, but it
  // works in most cases.
  await withoutTransferConcurrency(network, account.byChain.ton.address, () => {});

  const wallet = getTonWallet(account.byChain.ton);
  const mfaExtensionSeqno = await getRequiredMfaExtensionSeqno(
    network,
    wallet,
    account.byChain.ton.mfa,
    'signTransfers',
  );

  const seqno = await getWalletSeqno(
    network,
    ledgerVestingAddress ?? account.byChain.ton.address,
  );
  const signer = getSigner(
    accountId,
    account,
    enclaveToken,
    false,
    ledgerVestingAddress ? LEDGER_VESTING_SUBWALLET_ID : undefined,
  );
  const signedTransactions = await signTransactions({
    account, accountId, expireAt, messages, seqno, signer, isTonConnect, mfaExtensionSeqno, expectedMfaRefill,
  });
  if ('error' in signedTransactions) return signedTransactions;

  const mfaRequest = signedTransactions[0]?.mfaRequest;
  if (mfaRequest) {
    if (signedTransactions.length !== 1) {
      return { error: ApiCommonError.Unexpected };
    }

    return { mfaRequest };
  }

  return signedTransactions.map(({ seqno, transaction }) => ({
    chain: 'ton',
    payload: {
      seqno,
      base64: transaction.toBoc().toString('base64'),
    },
  }));
}

interface SignTransactionOptions {
  accountId: string;
  account: ApiAccountWithChain<'ton'>;
  doPayFeeFromAmount?: boolean;
  messages: TonTransferParams[];
  seqno: number;
  signer: Signer;
  /** Unix seconds */
  expireAt?: number;
  /** If true, will sign the transaction as an internal message instead of external. Not supported by Ledger. */
  shouldBeInternal?: boolean;
  isTonConnect?: boolean;
  expectedMfaRefill?: bigint;
  onRawTrace?: (trace: EmulationResponse) => void;
  /** If value given, will sign the transactions for MFA Extension instead of Wallet. Not supported by Ledger. */
  mfaExtensionSeqno?: number;
}

async function signTransaction(options: SignTransactionOptions) {
  const result = await signTransactions({ ...options, allowOnlyOneTransaction: true });
  if ('error' in result) return result;
  return result[0];
}

/**
 * A universal function for signing any number of transactions in any account type.
 *
 * If the account doesn't support signing all the given messages in a single transaction, will produce multiple signed
 * transactions. If you need exactly 1 signed transaction, use `allowOnlyOneTransaction` or `signTransaction` (the
 * function will throw an error in case of multiple transactions).
 *
 * The reason for signing multiple transactions (not messages) in a single function call is improving the UX. Each
 * transaction requires a manual user action to sign with Ledger. So, all the transactions should be checked before
 * actually signing any of them.
 */

type SignedTransactions = {
  seqno: number;
  transaction: Cell;
  mfaRequest?: SignedMfaRequest;
  mfaFee?: bigint;
  mfaRefill?: bigint;
  /** Exact full unsigned MFA trace fee, before the normal fee safety factor. */
  mfaNetworkFee?: bigint;
};

function getMfaFinalNetworkFee(transaction: SignedTransactions) {
  return applyFeeFactorToEmulationResult(getMfaTraceEmulation(transaction.mfaNetworkFee ?? 0n)).networkFee;
}

function getMfaTraceEmulation(networkFee: bigint): ApiEmulationWithFallbackResult {
  return {
    isFallback: false,
    networkFee,
    realFee: networkFee,
    received: 0n,
    traceOutputs: [],
    activities: [],
  };
}

async function signTransactions(
  {
    account,
    accountId,
    messages,
    doPayFeeFromAmount,
    seqno,
    signer,
    expireAt = Math.round(Date.now() / 1000) + TRANSFER_TIMEOUT_SEC,
    shouldBeInternal,
    allowOnlyOneTransaction,
    isTonConnect,
    expectedMfaRefill,
    mfaExtensionSeqno,
    onRawTrace,
  }: SignTransactionOptions & { allowOnlyOneTransaction?: boolean },
): Promise<SignedTransactions[] | { error: any }> {
  const maxMessagesPerTransaction = getMaxMessagesInTransaction(account);
  const needsMfaRefillSlot = mfaExtensionSeqno !== undefined;
  if (needsMfaRefillSlot && maxMessagesPerTransaction < 2) {
    return { error: ApiTransactionError.InsufficientBalance };
  }
  const messagesPerTransaction = maxMessagesPerTransaction - Number(needsMfaRefillSlot);
  const messagesByTransaction = split(messages, messagesPerTransaction);

  if (needsMfaRefillSlot && messagesByTransaction.length !== 1) {
    return { error: ApiCommonError.Unexpected };
  }
  if (allowOnlyOneTransaction && messagesByTransaction.length !== 1) {
    throw new Error(
      messagesByTransaction.length === 0
        ? 'No messages to sign'
        : `Too many messages for 1 transaction (${messages.length} messages given)`,
    );
  }

  let transactionsToSign = messagesByTransaction.map((transactionMessages, index) => {
    if (!signer.isMock) {
      logDebug('Signing transaction', {
        seqno,
        messages: transactionMessages.map((msg) => pick(msg, ['toAddress', 'amount'])),
      });
    }

    return makePreparedTransactionToSign({
      messages: transactionMessages,
      seqno: seqno + index,
      // Carry-all cannot fund a second explicit refill action.
      doPayFeeFromAmount: needsMfaRefillSlot ? false : doPayFeeFromAmount,
      expireAt,
      shouldBeInternal,
    });
  });

  // All the transactions are passed to a single `signer.signTransactions` call, because it checks the transactions
  // before signing. See the `signTransactions` description for more details.

  if (mfaExtensionSeqno !== undefined) {
    const wallet = getTonWallet(account.byChain.ton);
    const fees = await getMfaFeesFromTransactions(parseAccountId(accountId).network, transactionsToSign, wallet);
    const bundle = await prepareMfaRefillBundle(
      parseAccountId(accountId).network,
      wallet,
      account.byChain.ton.mfa,
      transactionsToSign,
      fees,
      mfaExtensionSeqno,
      onRawTrace,
      isTonConnect ? expectedMfaRefill : undefined,
    );
    if (!bundle) return { error: ApiTransactionError.InsufficientBalance };
    transactionsToSign = bundle.transactions;
    const { refills, finalNetworkFees: networkFees } = bundle;
    // Drafts consume the same exact unsigned final trace as submission. They must not construct a mock signed MFA
    // request solely for emulation; the real MFA request is signed exactly once at submission.
    if (signer.isMock) {
      return transactionsToSign.map((transaction, index) => ({
        seqno: transaction.seqno,
        transaction: beginCell().endCell(),
        mfaFee: fees[index],
        mfaRefill: refills[index],
        mfaNetworkFee: networkFees[index],
      }));
    }
    if (isTonConnect) {
      // The confirmation already showed the extra transfer. Never sign a different refill after approval.
      if (expectedMfaRefill === undefined || refills[0] !== expectedMfaRefill) {
        return { error: ApiTransactionError.ConcurrentTransaction };
      }
      const { balance } = await getWalletInfo(parseAccountId(accountId).network, wallet);
      const amount = messages.reduce((sum, message) => sum + message.amount, 0n);
      const networkFee = applyFeeFactorToEmulationResult(getMfaTraceEmulation(networkFees[0])).networkFee;
      if (balance + fees[0] < amount + expectedMfaRefill + networkFee) {
        return { error: ApiTransactionError.InsufficientBalance };
      }
    }
    const signedRequest = await signer.signMfaTransactions(transactionsToSign, mfaExtensionSeqno, fees);
    if ('error' in signedRequest) return signedRequest;

    return signedRequest.map((opts, index) => ({
      seqno: transactionsToSign[index].seqno,
      mfaRequest: { ...opts, mfaRefillAmount: refills[index] },
      transaction: opts.transaction,
      mfaFee: fees[index],
      mfaRefill: refills[index],
      mfaNetworkFee: networkFees[index],
    }));
  }

  if (account.byChain.ton.mfa) {
    throw new Error('MFA extension seqno is required');
  }

  const signedTransactions = await signer.signTransactions(transactionsToSign, isTonConnect);
  if ('error' in signedTransactions) {
    await degradeTelegramWalletToViewOnlyOnSignerMismatch(accountId, account, signedTransactions);
    return signedTransactions;
  }

  return signedTransactions.map((transaction, index) => ({
    seqno: transactionsToSign[index].seqno,
    transaction,
  }));
}

async function degradeTelegramWalletToViewOnlyOnSignerMismatch(
  accountId: string,
  account: ApiAccountWithChain<'ton'>,
  result: { error: ApiAnyDisplayError },
) {
  if (
    result.error !== ApiTransactionError.TelegramWalletPublicKeyMismatch
    || account.type === 'view'
    || account.byChain.ton.version !== 'telegram'
  ) {
    return;
  }

  await updateStoredAccount(accountId, { type: 'view' });
}

async function waitForWalletSeqnoChange(network: ApiNetwork, address: string, seqno: number, demand?: FetchDemand) {
  return waitUntilWalletSeqnoChanges({
    getWalletSeqno: async () => (await getWalletInfo(network, address, undefined, demand)).seqno,
    seqno,
    waitMs: WAIT_TRANSFER_TIMEOUT,
    pauseMs: WAIT_PAUSE,
  });
}

async function emulateTransactionWithFallback(
  network: ApiNetwork,
  wallet: TonWallet,
  transaction: Cell,
  isInitialized?: boolean,
  signal?: AbortSignal,
  onRawTrace?: (trace: EmulationResponse) => void,
  demand?: FetchDemand,
): Promise<ApiEmulationWithFallbackResult> {
  try {
    const emulation = await emulateTransaction(
      network, wallet, transaction, isInitialized, signal, onRawTrace, demand,
    );
    return { isFallback: false, ...emulation };
  } catch (err) {
    throwIfAborted(signal);
    logDebugError('Failed to emulate a transaction', err);
  }

  // Falling back to the legacy fee estimation method just in case.
  // It doesn't support estimating more than 20 messages (inside the transaction) at once.
  // eslint-disable-next-line no-null/no-null
  const { code = null, data = null } = !isInitialized ? wallet.init : {};
  const { source_fees: fees } = await raceWithAbortSignal(
    () => getTonClient(network, demand).estimateExternalMessageFee(wallet.address, {
      body: transaction,
      initCode: code,
      initData: data,
      ignoreSignature: true,
    }),
    signal,
  );
  const networkFee = BigInt(fees.in_fwd_fee + fees.storage_fee + fees.gas_fee + fees.fwd_fee);
  return { isFallback: true, networkFee };
}

export async function sendSignedTransactions(
  accountId: string,
  transactions: ApiSignedTransfer<DappProtocolType.TonConnect>[],
  demand?: FetchDemand,
) {
  const { network } = parseAccountId(accountId);
  const storedWallet = await fetchStoredWallet(accountId, 'ton');
  const { address: fromAddress } = storedWallet;
  const client = getTonClient(network, demand);
  const wallet = getTonWallet(storedWallet);

  const attempts = ATTEMPTS + transactions.length;
  let index = 0;
  let attempt = 0;
  let mayHaveDelivered = false;

  const sentTransactions: { boc: string; msgHashNormalized: string }[] = [];

  return withoutTransferConcurrency(network, fromAddress, async (finalizeInBackground) => {
    markTransferInFlight(network, fromAddress);
    let clearInBackground = false;

    try {
      while (index < transactions.length && attempt < attempts) {
        const { payload: { base64, seqno } } = transactions[index];
        try {
          const { boc, msgHashNormalized } = await sendExternal(client, wallet, Cell.fromBase64(base64));
          sentTransactions.push({ boc, msgHashNormalized });

          if (index < transactions.length - 1) {
            const hasSeqnoAdvanced = await waitForWalletSeqnoChange(network, fromAddress, seqno, demand);
            if (!hasSeqnoAdvanced) {
              return sentTransactions;
            }
          } else {
            finalizeInBackground(async () => {
              try {
                await waitForWalletSeqnoChange(network, fromAddress, seqno);
              } finally {
                clearTransferInFlight(network, fromAddress);
              }
            });
            clearInBackground = true;
          }

          index++;
          mayHaveDelivered = false;
        } catch (err) {
          logDebugError('sendSignedMessages', err);
          // The breaker stays open longer than this loop runs, and refused this try before it was sent
          if (err instanceof CircuitOpenError) {
            if (mayHaveDelivered || sentTransactions.length) break;
            return { error: ApiCommonError.ServerError };
          }
          if (err instanceof TonBroadcastRefusedError) {
            // After a try that may be on chain, a refusal only says this message cannot run again
            if (mayHaveDelivered) break;
            if (err.reason === 'seqnoTaken') return { error: ApiTransactionError.ConcurrentTransaction };
          }
          mayHaveDelivered ||= err instanceof TonBroadcastUnknownError;
        }
        attempt++;
      }

      // An empty list reads as a failure, while the message the loop stopped on may be on chain
      if (mayHaveDelivered && !sentTransactions.length) {
        return { error: ApiTransactionError.UnsuccesfulTransfer };
      }

      return sentTransactions;
    } finally {
      if (!clearInBackground) {
        clearTransferInFlight(network, fromAddress);
      }
    }
  });
}

export function fetchEstimateDiesel(
  accountId: string, tokenAddress: string,
): Promise<ApiFetchEstimateDieselResult> {
  return getDiesel({
    accountId,
    tokenAddress,
    // We pass `false` because `fetchEstimateDiesel` assumes that the transfer is gasless anyway
    canTransferGasfully: false,
  });
}

/**
 * Decides whether the transfer must be gasless and fetches the diesel estimate from the backend.
 */
async function getDiesel({
  accountId,
  tokenAddress,
  canTransferGasfully,
  toncoinBalance,
  tokenBalance,
  transferAmount,
  signal,
}: {
  accountId: string;
  tokenAddress: string;
  canTransferGasfully: boolean;
  // The below fields allow to avoid network requests if you already have these data
  toncoinBalance?: bigint;
  tokenBalance?: bigint;
  transferAmount?: bigint;
  signal?: AbortSignal;
}): Promise<ApiFetchEstimateDieselResult> {
  const { network } = parseAccountId(accountId);
  if (network !== 'mainnet') return DIESEL_NOT_AVAILABLE;

  const storedTonWallet = await fetchStoredWallet(accountId, 'ton');
  const wallet = getTonWallet(storedTonWallet);

  const token = getTokenByAddress(tokenAddress)!;
  if (!token.isGaslessEnabled && !token.isStarsEnabled) return DIESEL_NOT_AVAILABLE;

  const { address, version } = storedTonWallet;
  const gaslessRoute = version && GASLESS_ROUTE_BY_WALLET_VERSION[version];
  if (!gaslessRoute) return DIESEL_NOT_AVAILABLE;

  toncoinBalance ??= await getWalletBalance(network, wallet, signal);
  if (toncoinBalance >= MAX_BALANCE_WITH_CHECK_DIESEL) return DIESEL_NOT_AVAILABLE;

  const fee = await getDieselToncoinFee(token, address, transferAmount, signal);
  const toncoinNeeded = fee.amount - toncoinBalance;

  if (toncoinNeeded <= 0n) return DIESEL_NOT_AVAILABLE;

  const rawDiesel = await estimateDiesel(
    address,
    tokenAddress,
    toDecimal(toncoinNeeded),
    gaslessRoute === 'w5',
    fee.isStars,
    signal,
  );
  const diesel: ApiFetchEstimateDieselResult = {
    status: rawDiesel.status,
    amount: rawDiesel.amount === undefined
      ? undefined
      : fromDecimal(rawDiesel.amount, rawDiesel.status === 'stars-fee' ? 0 : token.decimals),
    nativeAmount: toncoinNeeded,
    remainingFee: toncoinBalance,
    realFee: fee.realFee,
  };

  const tokenAmount = getDieselTokenAmount(diesel);
  if (tokenAmount === 0n) {
    return diesel;
  }

  tokenBalance ??= await raceWithAbortSignal(
    () => getTokenBalanceWithMintless(network, address, tokenAddress),
    signal,
  );
  const canPayDiesel = tokenBalance >= tokenAmount;
  const isAwaitingNotExpiredPrevious = Boolean(
    rawDiesel.pendingCreatedAt
    && Date.now() - new Date(rawDiesel.pendingCreatedAt).getTime() < PENDING_DIESEL_TIMEOUT_SEC * SEC,
  );

  // When both TON and diesel are insufficient, we want to show the TON fee
  const shouldBeGasless = (!canTransferGasfully && canPayDiesel) || isAwaitingNotExpiredPrevious;
  return shouldBeGasless ? diesel : DIESEL_NOT_AVAILABLE;
}

/**
 * Guesses the total TON fee (including the gas attached to the transaction) that will be spent on a diesel transfer.
 *
 * `amount` is what will be taken from the wallet;
 * `realFee` is approximately what will be actually spent (the rest will return in the excess);
 * `isStars` tells whether the fee is estimated considering that the diesel will be paid in stars.
 */
async function getDieselToncoinFee(
  token: ApiToken, fromAddress: string, transferAmount?: bigint, signal?: AbortSignal,
) {
  const isStars = !token.isGaslessEnabled && token.isStarsEnabled;
  let { amount, realAmount: realFee } = getToncoinAmountForTransfer(token, false);

  if (!isStars || transferAmount === undefined) {
    try {
      ({ amount, realAmount: realFee } = await buildTokenTransfer({
        network: 'mainnet',
        tokenAddress: token.tokenAddress!,
        fromAddress,
        toAddress: DIESEL_ADDRESS,
        amount: 1n,
        payload: getOurFeePayload(),
        shouldSkipMintless: true,
        signal,
      }));
    } catch (err) {
      throwIfAborted(signal);
      logDebugError('Failed to estimate diesel transfer attachment', err);
    }
  }

  // The draft supplies its actual recipient budget, including larger payloads and mintless claims
  const recipientAmount = transferAmount ?? amount;
  const recipientRealFee = realFee > recipientAmount ? recipientAmount : realFee;
  if (isStars) {
    amount = recipientAmount;
    realFee = recipientRealFee;
  } else {
    amount += recipientAmount;
    realFee += recipientRealFee;
  }

  amount += DEFAULT_FEE;
  realFee += DEFAULT_FEE;

  return { amount, realFee, isStars };
}

export function applyFeeFactorToEmulationResult(
  estimation: ApiEmulationWithFallbackResult,
): ApiEmulationWithFallbackResult {
  estimation = {
    ...estimation,
    networkFee: bigintMultiplyToNumber(estimation.networkFee, FEE_FACTOR),
  };

  if ('traceOutputs' in estimation) {
    estimation.traceOutputs = estimation.traceOutputs.map((transaction) => ({
      ...transaction,
      networkFee: bigintMultiplyToNumber(transaction.networkFee, FEE_FACTOR),
    }));
  }

  return estimation;
}

function makePreparedTransactionToSign(
  options: Pick<SignTransactionOptions, 'messages' | 'doPayFeeFromAmount' | 'expireAt' | 'shouldBeInternal' | 'seqno'>,
): PreparedTransactionToSign {
  const { messages, seqno, doPayFeeFromAmount, expireAt, shouldBeInternal } = options;

  return {
    authType: shouldBeInternal ? 'internal' : undefined,
    seqno,
    messages: messages.map((message) => {
      const { amount, payload, toAddress, stateInit } = message;
      return internal({
        value: amount,
        to: toAddress,
        body: payload,
        bounce: parseAddress(toAddress).isBounceable,
        init: parseStateInitCell(stateInit),
      });
    }),
    sendMode: (doPayFeeFromAmount ? SendMode.CARRY_ALL_REMAINING_BALANCE : SendMode.PAY_GAS_SEPARATELY)
      // It's important to add IGNORE_ERRORS to every transaction. Otherwise, failed transactions may repeat and drain
      // the wallet balance: https://docs.ton.org/v3/documentation/smart-contracts/message-management/sending-messages#behavior-without-2-flag
      + SendMode.IGNORE_ERRORS,
    timeout: expireAt,
    hints: messages[0].hints, // Currently hints are used only by Ledger, which has only 1 message per transaction
  };
}

function prepareMfaMessages(transactions: PreparedTransactionToSign[], wallet: TonWallet) {
  if (!(wallet instanceof WalletContractV5R1)) throw new Error('Unsupported');

  return transactions.map((transaction, index) => {
    const message = internal(
      {
        to: wallet.address,
        value: 0n,
        body: wallet.createRequest({
          authType: 'extension',
          seqno: transaction.seqno,
          actions: createMfaWalletActions(transaction.messages, transaction.sendMode),
        }),
      },
    );

    return beginCell().store(storeMessageRelaxed(message)).endCell();
  });
}

async function getMfaFeesFromTransactions(
  network: ApiNetwork,
  transactions: PreparedTransactionToSign[],
  wallet: TonWallet,
) {
  const preparedMessages = prepareMfaMessages(transactions, wallet);
  return await Promise.all(
    preparedMessages.map((msg, idx) => getMfaFees(network, msg, transactions[idx].messages.length, 0)),
  );
}

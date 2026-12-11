import type {
  ApiActivity,
  ApiChain,
  ApiEvmSwapCall,
  ApiEvmSwapTransactionRequest,
  ApiSentTransferOutcome,
  ApiSubmitGasfullTransferOptions,
  ApiSubmitGasfullTransferResult,
  ApiSubmitGaslessTransferResult,
  ApiSwapActivity,
  ApiSwapBuildTransactionRequest,
  ApiSwapBuildTransactionResponse,
  ApiSwapCexBuildRequest,
  ApiSwapCexLabel,
  ApiSwapDexEstimateResponse,
  ApiSwapEstimateDieselStatus,
  ApiSwapEstimateRequest,
  ApiSwapEstimateRequestErrors,
  ApiSwapEstimateResponse,
  ApiSwapExecuteTransactionResult,
  ApiSwapHistoryItem,
  ApiSwapTransfer,
  ApiWalletByChain,
  OnApiUpdate,
} from '../types';
import type { ChainSdk } from '../types/chains';
import { EvmSmartAccountError } from '../types';
import { SWAP_ROUTERS_UNAVAILABLE_ERROR } from '../types/swap';

import { SWAP_API_VERSION } from '../../config';
import { buildLocalTxId, isSwapRow } from '../../util/activities';
import { getChainConfig, getIsSupportedChain } from '../../util/chain';
import { fromDecimal, toDecimal } from '../../util/decimals';
import { getDieselTokenAmount, isDieselAvailable } from '../../util/fee/transferFee';
import { omit, unique } from '../../util/iteratees';
import { logDebugError } from '../../util/logs';
import { getRelayableCexDepositHash } from '../../util/swap/cexDepositFee';
import { getChainByTokenId } from '../../util/tokens';
import chains from '../chains';
import { fetchStoredAccount, fetchStoredWallet } from '../common/accounts';
import {
  getSwapRowBackendId,
  projectSwapActivities,
  uniqueSwapRows,
} from '../common/activities/swapReconciler';
import { callBackendGet, callBackendPost } from '../common/backend';
import { getBackendConfigCache } from '../common/cache';
import {
  convertSwapItemToTrusted,
  getSwapItemTokenId,
  patchSwapItem,
  swapGetHistoryItem,
  swapItemToActivity,
} from '../common/swap';
import {
  normalizeSwapAssetSelection,
  prepareSwapBuildRequest,
  rememberSwapExecutionQuote,
} from '../common/swapExecutionQuote';
import { traceSwapQuote } from '../common/swapQuoteTrace';
import { getTokenById } from '../common/tokens';
import { ApiServerError } from '../errors';
import { callHook } from '../hooks';
import { publishSignedMfaRequest, registerMfaConfirmationHandler } from './mfa';
import { getBackendAuthToken, getStoredBackendAuthToken } from './other';
import { checkTransactionDraft } from './transfer';

export { resolveSwapDefaults } from '../common/swapDefaults';

let onUpdate: OnApiUpdate;

// Keep recent creations available for an immediate failure update even if the backend is unreachable.
const createdCexSwaps = new Map<string, ApiSwapHistoryItem>();
const MAX_CREATED_CEX_SWAPS = 100;
/** 503 answers in which no DEX router or CEX provider responded in time. Clients know them under one message. */
const SWAP_ESTIMATE_OUTAGES = new Set([SWAP_ROUTERS_UNAVAILABLE_ERROR, 'Exchange providers are unavailable']);
// The relayer prices a deposit again at submit, after the exchange order has fixed its amount
const CEX_DEPOSIT_DIESEL_RESERVE_PERCENT = 120n;

export function initSwap(_onUpdate: OnApiUpdate) {
  onUpdate = _onUpdate;
}

export async function swapBuildTransfer(
  accountId: string,
  enclaveToken: string,
  request: ApiSwapBuildTransactionRequest,
) {
  const authToken = await getBackendAuthToken(accountId, enclaveToken);

  // Provide version anyway to avoid unnecessary complexity of multichain method
  // it will be used for TON only.
  const { version } = await fetchStoredWallet(accountId, 'ton');
  request.walletVersion = version;

  const buildResponse = await swapBuild(authToken, prepareSwapBuildRequest(accountId, request));

  if (buildResponse.route !== 'dex' || !buildResponse.chain) {
    throw new Error('Unexpected non-DEX response for swapBuildTransfer');
  }

  const { id, transfers, chain, transaction, transactionRequest } = buildResponse;

  const result = await chains[chain].buildOnchainSwapTransfer({
    accountId,
    request,
    transfers,
    transaction,
    transactionRequest,
    swapId: id,
    authToken,
    enclaveToken,
  });

  return result;
}

export async function swapSubmit(
  chain: ApiChain,
  accountId: string,
  enclaveToken: string,
  transfers: ApiSwapTransfer[] | undefined,
  historyItem: ApiSwapHistoryItem,
  isGasless?: boolean,
  transaction?: string,
  calls?: ApiEvmSwapCall[],
  transactionRequest?: ApiEvmSwapTransactionRequest,
  needsBatch?: boolean,
): Promise<{ activityId?: string; mfaRequestHash?: string; swapId: string } | { error: string }> {
  const swapId = historyItem.id;

  const authToken = await getBackendAuthToken(accountId, enclaveToken);

  const from = getSwapItemTokenId(historyItem.from, chain);
  const to = getSwapItemTokenId(historyItem.to, chain);

  const localActivityId = buildLocalTxId(swapId);
  const localSwap: ApiSwapActivity = {
    ...historyItem,
    id: localActivityId,
    from,
    to,
    kind: 'swap',
    extra: {
      reconciliation: {
        operationId: `swap:${swapId}`,
        sourceActionIds: [localActivityId],
        hiddenSourceActionIds: [],
        reason: 'local-intent',
      },
    },
  };

  const result = await chains[chain].submitOnchainSwapTransfer({
    accountId,
    enclaveToken,
    transfers,
    transaction,
    transactionRequest,
    calls,
    needsBatch,
    historyItem,
    isGasless,
    authToken,
    localSwap,
    swapId,
    executeSwap: (signedTransaction) => swapExecute(authToken, swapId, signedTransaction),
  }, onUpdate);

  if ('error' in result) {
    return result;
  }

  if ('mfaRequest' in result) {
    let mfaRequestHash: string;
    try {
      ({ mfaRequestHash } = await publishSignedMfaRequest(accountId, chain, result.mfaRequest));
    } catch (err) {
      await patchMfaPublishError(accountId, swapId, authToken, errorToString(err));
      throw err;
    }

    // Nothing is sent until the request is confirmed in Telegram, so the local activity appears only then
    registerMfaConfirmationHandler(mfaRequestHash, (txHash) => {
      onUpdate({
        type: 'newLocalActivities',
        accountId,
        activities: [{ ...localSwap, externalMsgHashNorm: txHash }],
      });
    });

    return { activityId: localActivityId, swapId, mfaRequestHash };
  }

  return { activityId: result.activityId, swapId };
}

export async function confirmSwapMfaRequest(accountId: string, swapId: string, txHash: string) {
  const { address } = await fetchStoredWallet(accountId, 'ton');
  const authToken = await getStoredBackendAuthToken(accountId);

  if (!authToken) {
    throw new Error('Missing backend auth token for swap MFA confirmation');
  }

  await patchSwapItem({
    address,
    swapId,
    authToken,
    msgHash: txHash,
  });
}

export async function fetchSwaps(
  accountId: string,
  items: Array<{ id: string; chain?: ApiChain }>,
  existingActivities: ApiActivity[] = [],
  options: { forceProviderRefresh?: boolean } = {},
) {
  const account = await fetchStoredAccount(accountId);
  const walletByChain = account.byChain as Partial<Record<ApiChain, ApiWalletByChain[ApiChain]>>;
  const authToken = options.forceProviderRefresh ? await getStoredBackendAuthToken(accountId) : undefined;
  const historyOptions = options.forceProviderRefresh
    ? { ...options, forceProviderRefresh: Boolean(authToken), authToken }
    : options;

  const perIdResults = await Promise.all(items.map(async ({ id, chain: chainHint }) => {
    const backendId = id.replace('swap:', '');

    // Fast path: caller knows the originating chain. Solana swap history is stored under the TON owner address.
    if (chainHint) {
      const historyChain = chainHint === 'solana' ? 'ton' : chainHint;
      const address = walletByChain[historyChain]?.address;
      if (!address) {
        return { id };
      }

      try {
        const swap = await swapGetHistoryItem(address, backendId, historyOptions);
        return { id, found: { chain: chainHint, swap } };
      } catch (err) {
        const is404 = err instanceof ApiServerError && err.statusCode === 404;
        return { id, isNonExistent: is404 };
      }
    }

    // Slow path: probe every chain — only mark non-existent if every chain confirms 404
    const chainEntries = Object.entries(walletByChain)
      .filter(([, wallet]) => !!wallet?.address) as [ApiChain, ApiWalletByChain[ApiChain]][];
    if (!chainEntries.length) {
      return { id };
    }

    const attempts = await Promise.allSettled(
      chainEntries.map(async ([chain, wallet]) => ({
        chain,
        swap: await swapGetHistoryItem(wallet.address, backendId, historyOptions),
      })),
    );

    const fulfilled = attempts.find((r) => r.status === 'fulfilled');
    if (fulfilled) {
      return { id, found: fulfilled.value };
    }

    const isAllNotFound = attempts.every((r) => (
      r.status === 'rejected'
      && r.reason instanceof ApiServerError
      && r.reason.statusCode === 404
    ));

    return { id, isNonExistent: isAllNotFound };
  }));

  const nonExistentIds: string[] = [];
  const swapRows: ApiSwapActivity[] = [];

  for (const result of perIdResults) {
    if (result.found) {
      const swap = swapItemToActivity(result.found.swap, result.found.chain);
      swapRows.push(swap.isCanceled ? { ...swap, status: 'expired' } : swap);
    } else if (result.isNonExistent) {
      nonExistentIds.push(result.id);
    }
  }

  // A row the backend no longer knows is a canceled provider order: its swap keeps its identity but is expired
  for (const id of nonExistentIds) {
    const backendId = id.replace('swap:', '');
    const existing = existingActivities.find((activity) => {
      return isSwapRow(activity) && Boolean(activity.cex) && getSwapRowBackendId(activity) === backendId;
    }) as ApiSwapActivity | undefined;
    if (existing) swapRows.push({ ...existing, status: 'expired' });
  }

  // The refreshed rows are projected next to every swap row the caller holds, so a source of another swap keeps its
  // owner. Only the refreshed rows, the sources they claim and the transfers of the Futures deposits they say
  // something new about reach the patch.
  const refreshedIds = new Set(swapRows.map(({ id }) => id));
  const refreshedOperationIds = new Set(swapRows.map((swap) => `swap:${getSwapRowBackendId(swap)}`));
  const existingById = new Map(existingActivities.map((activity) => [activity.id, activity]));
  const projected = projectSwapActivities(
    existingActivities,
    uniqueSwapRows([...swapRows, ...existingActivities.filter(isSwapRow)]),
    { fromTime: 0, toTime: Infinity },
  );
  const upsert = projected.filter((activity) => {
    if (refreshedIds.has(activity.id)) return true;
    if (activity === existingById.get(activity.id)) return false;
    if (activity.extra?.perpsDeposit) return true;
    return activity.shouldHide === true
      && refreshedOperationIds.has(activity.extra?.reconciliation?.operationId ?? '');
  });

  return {
    nonExistentIds,
    swaps: upsert.filter((activity): activity is ApiSwapActivity => activity.kind === 'swap'),
    patch: { accountId, upsert, removeIds: [] as string[], replacedIds: {} as Record<string, string> },
  };
}

export async function swapEstimate(
  accountId: string,
  request: ApiSwapEstimateRequest,
): Promise<ApiSwapEstimateResponse> {
  return traceSwapQuote(request.fromAmount ? 'exactIn' : 'exactOut', async (stage) => {
    const account = await fetchStoredAccount(accountId);
    const walletVersion = account.byChain.ton?.version;
    const historyAddress = account.byChain.ton?.address;
    stage('config');
    const { swapVersion } = await getBackendConfigCache();

    stage('http');
    const answer = await callBackendPost<ApiSwapEstimateResponse | ApiSwapEstimateRequestErrors>('/swap/estimate', {
      ...normalizeSwapAssetSelection(request),
      nativeBalance: request.nativeBalance ?? undefined,
      swapVersion: swapVersion ?? SWAP_API_VERSION,
      walletVersion,
      historyAddress,
    }, {
      isAllowBadRequest: true,
      onHeaders: (status) => stage('body', status),
    }).catch((error: unknown): ApiSwapEstimateResponse => {
      // Keep expected quote outages available to every client instead of losing them at the SDK boundary.
      if (error instanceof ApiServerError && error.statusCode === 503
        && SWAP_ESTIMATE_OUTAGES.has(error.message)) {
        return { error: SWAP_ROUTERS_UNAVAILABLE_ERROR };
      }
      throw error;
    });

    // Clients read every refusal from `error`; the backend's request validator lists its reasons in `errors` instead.
    let estimate: ApiSwapEstimateResponse = 'errors' in answer
      ? { error: answer.errors.map(({ msg }) => msg).join(', ') }
      : answer;

    if (estimate.hint?.type === 'intermediate') {
      estimate = { ...estimate, hint: { ...estimate.hint, token: getSwapItemTokenId(estimate.hint.token) } };
    }

    if (!('route' in estimate) || estimate.route !== 'dex') {
      return estimate;
    }

    const chain = getIsSupportedChain(estimate.chain) ? estimate.chain : getChainByTokenId(estimate.from);
    const sdk = getIsSupportedChain(chain) ? chains[chain] : undefined;
    // The backend status is wider than the one the app gets, see `ApiSwapEstimateDieselStatus`
    const isDieselRequested = (estimate.dieselStatus as ApiSwapEstimateDieselStatus) === 'not-requested';
    stage('chain');
    // LI.FI and LayerZero send a direct source-chain transaction unless an approval is required, which they batch.
    // Uniswap's delegate/batch rule does not apply to that transaction request.
    const needsBatch = estimate.dexRouterLabel === 'layerzero' || estimate.dexRouterLabel === 'lifi'
      ? !!estimate.needsApprove
      : sdk
        ? await sdk.resolveSwapNeedsBatch(accountId, estimate.needsApprove)
        : !!estimate.needsApprove;
    const sendableEstimate = sdk
      ? await withSendPathNativeFee(accountId, chain, sdk, { ...estimate, needsBatch })
      : estimate;
    const diesel = sdk && isDieselRequested
      ? await quoteSwapDiesel(accountId, chain, sdk, sendableEstimate)
      : undefined;

    return rememberSwapExecutionQuote(accountId, request, {
      ...sendableEstimate,
      // A diesel that was left to the SDK and that it could not quote is not available
      ...(isDieselRequested && { dieselStatus: 'not-available' as const }),
      needsBatch,
      ...diesel,
    });
  });
}

/** Uniswap quotes the expected fee of the swap call alone. The form checks the balance against `networkFee`, so it
 * becomes what the wallet's own send path needs, and the quoted fee stays the expected one in `realNetworkFee`. */
async function withSendPathNativeFee<T extends ApiSwapDexEstimateResponse>(
  accountId: string,
  chain: ApiChain,
  sdk: ChainSdk<ApiChain>,
  estimate: T,
): Promise<T> {
  if (estimate.dexRouterLabel !== 'uniswap' || !sdk.estimateSwapNativeFee || !estimate.networkFee) {
    return estimate;
  }

  try {
    const { nativeToken } = getChainConfig(chain);
    const quotedFee = fromDecimal(estimate.networkFee, nativeToken.decimals);
    const token = getTokenById(getSwapItemTokenId(estimate.from, chain));
    // Uniswap unwraps the wrapped native coin with a plain call, which signs no permit and needs no batch
    const isUnwrap = token?.symbol === `W${nativeToken.symbol}`
      && getSwapItemTokenId(estimate.to, chain) === nativeToken.tokenId;
    const nativeFee = await sdk.estimateSwapNativeFee(accountId, {
      quotedFee,
      tokenAddress: isUnwrap ? undefined : token?.tokenAddress,
      needsApprove: estimate.needsApprove,
      needsBatch: estimate.needsBatch,
    });

    if (nativeFee <= quotedFee) return estimate;

    return {
      ...estimate,
      networkFee: toDecimal(nativeFee, nativeToken.decimals),
      realNetworkFee: estimate.realNetworkFee ?? estimate.networkFee,
    };
  } catch (err) {
    logDebugError('withSendPathNativeFee', err);

    return estimate;
  }
}

/** The diesel of a DEX quote whose native fee the wallet cannot pay, when the backend left it to the chain SDK */
async function quoteSwapDiesel(
  accountId: string,
  chain: ApiChain,
  sdk: ChainSdk<ApiChain>,
  estimate: ApiSwapDexEstimateResponse,
) {
  const token = getTokenById(getSwapItemTokenId(estimate.from, chain));
  if (!token?.tokenAddress) return undefined;

  try {
    const { nativeToken } = getChainConfig(chain);
    const diesel = await sdk.estimateSwapDiesel(
      accountId,
      token.tokenAddress,
      fromDecimal(estimate.networkFee, nativeToken.decimals),
    );
    if (!isDieselAvailable(diesel)) return undefined;

    return {
      dieselStatus: diesel.status,
      dieselFee: toDecimal(getDieselTokenAmount(diesel), token.decimals),
    };
  } catch (err) {
    // The diesel is optional, so its failure keeps the backend quote
    logDebugError('quoteSwapDiesel', err);

    return undefined;
  }
}

export async function swapBuild(
  authToken: string,
  request: Omit<ApiSwapBuildTransactionRequest, 'fromAddress'> & { fromAddress?: string },
): Promise<ApiSwapBuildTransactionResponse> {
  const { swapVersion } = await getBackendConfigCache();

  return callBackendPost('/swap/buildTransaction', {
    ...omit(normalizeSwapAssetSelection(request), ['needsBatch']),
    swapVersion: swapVersion ?? SWAP_API_VERSION,
    isMsgHashMode: true,
  }, {
    authToken,
  });
}

export function swapExecute(
  authToken: string,
  swapId: string,
  signedTransaction: string,
): Promise<ApiSwapExecuteTransactionResult> {
  return callBackendPost('/swap/execute', {
    swapId,
    signedTransaction,
  }, {
    authToken,
  });
}

/** Legacy text body for polling when `swapPolicyVersion` is absent; catalog drives swap tokens otherwise. */
export function swapGetAssetsText(): Promise<string> {
  return callBackendGet('/swap/assets', undefined, undefined, undefined, { shouldReturnText: true });
}

export function swapCexValidateAddress(params: {
  tokenId: string; address: string; cexLabel?: ApiSwapCexLabel;
}): Promise<{
    result: boolean;
    message?: string;
  }> {
  return callBackendGet('/swap/cex/validate-address', params);
}

export async function swapCexCreateTransaction(
  accountId: string,
  enclaveToken: string,
  request: ApiSwapCexBuildRequest,
): Promise<{
    swap: ApiSwapHistoryItem;
    activity: ApiSwapActivity;
  }> {
  const { byChain } = await fetchStoredAccount(accountId);
  const sourceChain = getChainByTokenId(request.from);
  const fromAddress = getIsSupportedChain(sourceChain) ? byChain[sourceChain]?.address : undefined;
  const historyAddress = byChain.ton?.address;
  if (!historyAddress) {
    throw new Error('Missing TON history address for swap');
  }

  const authToken = await getBackendAuthToken(accountId, enclaveToken);
  const buildResponse = await swapBuild(authToken, { ...request, historyAddress, ...(fromAddress && { fromAddress }) });

  if (buildResponse.route !== 'cex') {
    throw new Error('Unexpected non-CEX response for swapCexCreateTransaction');
  }

  const swap = convertSwapItemToTrusted(buildResponse.swap);
  createdCexSwaps.set(`${accountId}:${swap.id}`, swap);
  if (createdCexSwaps.size > MAX_CREATED_CEX_SWAPS) {
    createdCexSwaps.delete(createdCexSwaps.keys().next().value!);
  }

  // TODO: use actual chain!!!
  const activity = swapItemToActivity(swap, 'ton');

  onUpdate({
    type: 'newActivities',
    accountId,
    activities: [activity],
  });

  void callHook('onSwapCreated', accountId, swap.timestamp - 1);

  return { swap, activity };
}

export async function swapCexSubmit(
  chain: ApiChain,
  transferOptions: ApiSubmitGasfullTransferOptions,
  swapId: string,
  /** Sends the deposit through the gasless relayer, refusing a relayer fee in the token above this */
  dieselFeeCap?: bigint,
  /** A developer setting: the relayer is asked whatever the native balance (`isGaslessPreferred` of the draft) */
  isGaslessPreferred?: boolean,
) {
  let result: CexDepositSubmission['result'];
  let relayerFee: bigint | undefined;
  try {
    if (dieselFeeCap !== undefined) {
      ({ result, relayerFee } = await submitGaslessCexDeposit(
        chain,
        transferOptions,
        dieselFeeCap,
        isGaslessPreferred,
      ));
    } else {
      result = await chains[chain].submitGasfullTransfer(transferOptions);
    }
  } catch (err) {
    await patchSwapSubmitError(transferOptions, swapId, errorToString(err));
    throw err;
  }

  if ('error' in result) {
    await patchSwapSubmitError(transferOptions, swapId, result.error);
    return result;
  }

  let mfaRequestHash: string | undefined;
  if (result.mfaRequest) {
    try {
      ({ mfaRequestHash } = await publishSignedMfaRequest(transferOptions.accountId, chain, result.mfaRequest));
    } catch (err) {
      await patchSwapSubmitError(transferOptions, swapId, errorToString(err));
      throw err;
    }
  }

  createdCexSwaps.delete(`${transferOptions.accountId}:${swapId}`);

  if (mfaRequestHash) {
    return { swapId, mfaRequestHash };
  }

  // A paymaster operation reported before its block has no transaction yet: CEX history learns its hash once the
  // operation runs, and the promise of that is never sent to the app, which can receive no promise
  if ('outcome' in result && result.outcome) {
    const { outcome, ...submitted } = result;
    void outcome
      .then((sent) => reportCexDepositOutcome(transferOptions, swapId, submitted, sent, relayerFee))
      .catch((err) => logDebugError('swapCexSubmit: failed to follow the deposit', err));

    return submitted;
  }

  await reportCexDeposit(transferOptions, swapId, result, relayerFee);

  return result;
}

/** Tells CEX history the transaction of a sent deposit, so that the swap row claims it */
async function reportCexDeposit(
  transferOptions: ApiSubmitGasfullTransferOptions,
  swapId: string,
  result: ApiSubmitGasfullTransferResult | ApiSubmitGaslessTransferResult,
  relayerFee: bigint | undefined,
) {
  // The provider tracks the deposit by the raw message hash; the chain reports it by the hash of the transaction
  // (on TON the normalized external message hash), which is what `txId` carries for every chain.
  const backendMsgHash = result.msgHashForCexSwap ?? result.txId;
  // A W5 request our relay delivers has no external message: its hash is the body's, and the backend links it to its
  // transaction itself, so the normalized hash of an external that is never sent names nothing
  const withW5Gasless = Boolean(result.localActivityParams?.extra?.withW5Gasless);
  const chainHash = withW5Gasless ? undefined : result.txId;
  if (backendMsgHash) {
    const { accountId, enclaveToken } = transferOptions;
    // The transfer already went through - if we can't tell the backend, just log it and move on
    try {
      // CEX swap history rows are owned by the TON history address even when the
      // actual deposit transfer is submitted from another source chain.
      const { address: historyAddress } = await fetchStoredWallet(accountId, 'ton');
      const authToken = await getBackendAuthToken(accountId, enclaveToken ?? '');
      const swap = await patchSwapItem({
        address: historyAddress,
        authToken,
        msgHash: backendMsgHash,
        ...(withW5Gasless ? { withW5Gasless } : { msgHashNormalized: chainHash }),
        swapId,
      });

      // The deposit reaches the socket before the backend echoes its hash, so the row learns it here
      if (swap) {
        const activity = swapItemToActivity(convertSwapItemToTrusted(swap));
        onUpdate({
          type: 'newActivities',
          accountId,
          activities: [withSubmittedDepositFee({
            ...activity,
            hashes: unique([...activity.hashes, chainHash].filter((hash): hash is string => Boolean(hash))),
          }, relayerFee)],
        });
      }
    } catch (err) {
      logDebugError('swapCexSubmit: failed to patch swap item', err);
    }
  }
}

/**
 * The deposit ran or never did. An outcome still unknown at the end of the wait says nothing, and the provider's own
 * answer settles the swap then.
 */
async function reportCexDepositOutcome(
  transferOptions: ApiSubmitGasfullTransferOptions,
  swapId: string,
  submitted: ApiSubmitGaslessTransferResult,
  sent: ApiSentTransferOutcome | undefined,
  relayerFee: bigint | undefined,
) {
  if (!sent) return;

  if (sent.isFailed || !sent.txHash) {
    await patchSwapSubmitError(transferOptions, swapId, EvmSmartAccountError.UserOperationFailed);
    return;
  }

  await reportCexDeposit(
    transferOptions,
    swapId,
    { ...submitted, txId: sent.txHash, msgHashForCexSwap: sent.txHash },
    relayerFee,
  );
}

/** The submit knows who pays the fee of the deposit, so the row does not wait for the chain to index it */
function withSubmittedDepositFee(activity: ApiSwapActivity, relayerFee: bigint | undefined): ApiSwapActivity {
  if (!getRelayableCexDepositHash(activity)) {
    return activity;
  }

  if (relayerFee === undefined) {
    return { ...activity, extra: { ...activity.extra, isGasless: false }, shouldLoadDetails: undefined };
  }

  const token = getTokenById(activity.from);
  if (!token) {
    return activity;
  }

  return {
    ...activity,
    networkFee: toDecimal(relayerFee, token.decimals),
    extra: { ...activity.extra, isGasless: true },
    shouldLoadDetails: undefined,
  };
}

type CexDepositSubmission = {
  result: ApiSubmitGasfullTransferResult | ApiSubmitGaslessTransferResult | { error: string };
  /** What the relayer takes in the token. Undefined when the wallet pays the native fee itself. */
  relayerFee?: bigint;
};

export type ApiGaslessCexDepositOptions = Pick<
  ApiSubmitGasfullTransferOptions, 'accountId' | 'amount' | 'tokenAddress' | 'payload'
> & {
  /** Known only once the exchange order exists; until then the fee-check address stands in for it */
  toAddress?: string;
  /** A developer setting: the relayer is asked whatever the native balance (`isGaslessPreferred` of the draft) */
  isGaslessPreferred?: boolean;
};

/**
 * What the relayer would take in the token for the deposit. `feeCap`, rounded up to a whole token unit, is the fee
 * for the form to show and to reserve under Max, and the `dieselFeeCap` the check and the submit of the deposit take.
 */
export async function swapCexEstimateGaslessDeposit(chain: ApiChain, options: ApiGaslessCexDepositOptions) {
  const { diesel } = await quoteGaslessCexDeposit(chain, options, true);
  if (!diesel) {
    return undefined;
  }

  const amount = getDieselTokenAmount(diesel);

  return {
    status: diesel.status,
    amount,
    feeCap: (amount * CEX_DEPOSIT_DIESEL_RESERVE_PERCENT + 99n) / 100n,
  };
}

/**
 * Tells whether the relayed deposit can be sent, before an exchange order that it would leave unpaid is created.
 * Priced for the fee-check address as the form does; the sending prices the deposit address and may still refuse.
 */
export async function swapCexCheckGaslessDeposit(
  chain: ApiChain,
  options: ApiGaslessCexDepositOptions,
  dieselFeeCap: bigint,
): Promise<{ error: string } | { isGasless: boolean }> {
  const quote = await quoteGaslessCexDeposit(chain, options);
  const error = getGaslessCexDepositError(quote, dieselFeeCap);

  return error ? { error } : { isGasless: Boolean(quote.diesel) };
}

/**
 * The diesel is priced for the deposit address, which exists only once the exchange order does. A Solana relayer builds
 * the transaction it pays for; a TON diesel and an EVM paymaster pay for the transfer the wallet signs.
 */
async function submitGaslessCexDeposit(
  chain: ApiChain,
  transferOptions: ApiSubmitGasfullTransferOptions,
  dieselFeeCap: bigint,
  isGaslessPreferred?: boolean,
): Promise<CexDepositSubmission> {
  const sdk = chains[chain];
  const quote = await quoteGaslessCexDeposit(chain, { ...transferOptions, isGaslessPreferred });
  const error = getGaslessCexDepositError(quote, dieselFeeCap);

  if (error) {
    return { result: { error } };
  }

  const { diesel } = quote;
  if (!diesel) {
    return { result: await sdk.submitGasfullTransfer(transferOptions) };
  }

  const dieselAmount = getDieselTokenAmount(diesel);
  const result = await sdk.submitGaslessTransfer({
    ...transferOptions,
    tokenAddress: transferOptions.tokenAddress!,
    dieselAmount,
    dieselFeeCap,
    gaslessTransaction: diesel.transaction,
  });

  return { result, relayerFee: dieselAmount };
}

/** The one place a relayed exchange deposit is priced, so the form, the check before the order and the sending agree */
async function quoteGaslessCexDeposit(
  chain: ApiChain,
  {
    accountId, toAddress, amount, tokenAddress, payload, isGaslessPreferred,
  }: ApiGaslessCexDepositOptions,
  canBeCached?: boolean,
) {
  if (!tokenAddress) {
    throw new Error('A gasless deposit needs a token');
  }

  const draftOptions = {
    accountId,
    toAddress: toAddress ?? getChainConfig(chain).feeCheckAddress,
    amount,
    tokenAddress,
    payload,
    allowGasless: true,
    ...(isGaslessPreferred && { isGaslessPreferred }),
  };
  // The form asks on every estimate and the relayer limits requests; a decision to send needs the price of the moment
  const draft = canBeCached
    ? await checkTransactionDraft(chain, draftOptions)
    : await chains[chain].checkTransactionDraft(draftOptions);
  const { diesel } = draft;

  return {
    error: draft.error,
    // A deposit paid in stars would wait for the invoice, and the order can expire meanwhile
    diesel: diesel && isDieselAvailable(diesel) && diesel.status !== 'stars-fee' ? diesel : undefined,
  };
}

function getGaslessCexDepositError(
  { error, diesel }: Awaited<ReturnType<typeof quoteGaslessCexDeposit>>,
  dieselFeeCap: bigint,
) {
  if (error) {
    return error;
  }

  if (diesel && getDieselTokenAmount(diesel) > dieselFeeCap) {
    // The paymaster's error carries the one translated message for a gasless fee that rose past the shown one
    return EvmSmartAccountError.GaslessFeeAboveLimit;
  }

  return undefined;
}

async function patchSwapSubmitError(
  transferOptions: ApiSubmitGasfullTransferOptions,
  swapId: string,
  error: string | undefined,
) {
  const { accountId, enclaveToken } = transferOptions;
  const key = `${accountId}:${swapId}`;
  const createdSwap = createdCexSwaps.get(key);
  createdCexSwaps.delete(key);
  if (createdSwap) {
    publishFailedCexSwap(accountId, createdSwap);
  }
  // We already know why the transfer failed - if the backend call also fails, keep the real reason
  try {
    // CEX swap history rows are owned by the TON history address even when the
    // actual deposit transfer is submitted from another source chain.
    const { address: historyAddress } = await fetchStoredWallet(accountId, 'ton');
    const authToken = await getBackendAuthToken(accountId, enclaveToken ?? '');
    const swap = await patchSwapItem({ address: historyAddress, authToken, error: error || 'Unknown', swapId });
    if (!createdSwap && swap) {
      publishFailedCexSwap(accountId, swap);
    }
  } catch (err) {
    logDebugError('patchSwapSubmitError: failed to patch swap item', err);
  }
}

/** Without a published MFA request the swap is never sent, so its backend row is closed with the error */
async function patchMfaPublishError(accountId: string, swapId: string, authToken: string, error: string) {
  // We already know why the swap failed - if the backend call also fails, keep the real reason
  try {
    const { address } = await fetchStoredWallet(accountId, 'ton');
    await patchSwapItem({ address, swapId, authToken, error });
  } catch (err) {
    logDebugError('patchMfaPublishError: failed to patch swap item', err);
  }
}

function publishFailedCexSwap(accountId: string, swap: ApiSwapHistoryItem) {
  onUpdate({
    type: 'newActivities',
    accountId,
    activities: [swapItemToActivity({
      ...swap,
      status: 'failed',
      ...(swap.cex && { cex: { ...swap.cex, status: 'failed' } }),
    })],
  });
}

function errorToString(err: unknown) {
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.stack ?? err.message;
  return String(err);
}

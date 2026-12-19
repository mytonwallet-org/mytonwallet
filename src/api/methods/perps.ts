import type { LangCode } from '../../global/types';
import type { HyperliquidExchangeSignOptions } from '../chains/evm/hyperliquidPayloadValidation';
import type { PerpsSigner } from '../chains/evm/perps';
import type { EvmMetaTransaction } from '../chains/evm/smartAccount/types';
import type {
  ApiChain,
  ApiHistoryList,
  ApiPerpsAssetActivity,
  ApiPerpsAssetDetail,
  ApiPerpsAttachTxRequest,
  ApiPerpsAttachTxResult,
  ApiPerpsBuildBalanceWithdrawRequest,
  ApiPerpsBuildBalanceWithdrawResult,
  ApiPerpsBuildClosePositionRequest,
  ApiPerpsBuildClosePositionResult,
  ApiPerpsBuildDepositRequest,
  ApiPerpsBuildDepositResult,
  ApiPerpsBuildModifyPositionRequest,
  ApiPerpsBuildModifyPositionResult,
  ApiPerpsBuildNearModifyPositionRequest,
  ApiPerpsBuildNearPositionRequest,
  ApiPerpsBuildPositionRequest,
  ApiPerpsBuildPositionResult,
  ApiPerpsBuildWithdrawalRequest,
  ApiPerpsBuildWithdrawalResult,
  ApiPerpsCctpDeposit,
  ApiPerpsChain,
  ApiPerpsCheckActivityStatusResult,
  ApiPerpsDepositAsset,
  ApiPerpsEnrichActivitiesResult,
  ApiPerpsEstimateModifyPositionRequest,
  ApiPerpsEstimateModifyPositionResult,
  ApiPerpsEstimatePositionRequest,
  ApiPerpsEstimatePositionResult,
  ApiPerpsExchangeActionPayload,
  ApiPerpsExchangeBuild,
  ApiPerpsExchangeSignature,
  ApiPerpsExecuteClosePositionRequest,
  ApiPerpsExecuteClosePositionResult,
  ApiPerpsExecutePositionRequest,
  ApiPerpsExecutePositionResult,
  ApiPerpsFundingSource,
  ApiPerpsGetActivitiesRequest,
  ApiPerpsGetActivitiesResult,
  ApiPerpsGetAssetChartRequest,
  ApiPerpsGetAssetRequest,
  ApiPerpsGetAssetsResult,
  ApiPerpsGetPositionsRequest,
  ApiPerpsGetPositionsResult,
  ApiPerpsModifyPositionResult,
  ApiPerpsOpenOrder,
  ApiPerpsOpenPositionRequest,
  ApiPerpsOpenPositionResult,
  ApiPerpsSignedExchangeAction,
  ApiPerpsTradingAvailability,
  ApiPerpsWithdrawPermit,
  OnApiUpdate,
} from '../types';
import { ApiCommonError, ApiTransactionError, EvmSmartAccountError } from '../types';

import { Big } from '../../lib/big.js';
import { parseAccountId } from '../../util/account';
import { parseTxId } from '../../util/activities';
import { DAY, MINUTE, SECOND } from '../../util/dateFormat';
import { fromDecimal } from '../../util/decimals';
import { classifyFetchFailure, computeRetryBackoffMs } from '../../util/fetch';
import { omitUndefined, unique } from '../../util/iteratees';
import { logDebugError } from '../../util/logs';
import { pause } from '../../util/schedulers';
import { chains } from '../chains';
import {
  buildPerpsCctpDepositTransfer,
  estimatePerpsCctpDepositGasUsdc,
  signHyperliquidExchangeBuild,
  signHyperliquidExchangePayload,
  signHyperliquidWithdrawPermit,
  signPerpsDepositCancel,
  submitPerpsCctpDepositTransfer,
} from '../chains/evm/perps';
import { fetchMaybeStoredAccount, fetchStoredAccount, fetchStoredChainAccount } from '../common/accounts';
import { callBackendGet, callBackendPost } from '../common/backend';
import { formatBackendAuthToken } from '../common/backendAuth';
import { fetchHyperliquidActivities } from '../common/hyperliquidActivities';
import { postHyperliquidInfo, readHyperliquidRecords, readPerpsLiveMid } from '../common/hyperliquidInfo';
import { fetchHyperliquidPositions, loadHyperliquidDexBooks } from '../common/hyperliquidPositions';
import {
  isPerpsVenueRejection,
  PERPS_ACTIVITY_STATUS_POLL_INTERVAL_MS,
  PERPS_BUILD_PRICE_TOLERANCE,
  PERPS_BUILD_REQUEST_TIMEOUT_MS,
  PERPS_CCTP_DEPOSIT_CHAIN,
  PERPS_CCTP_FORWARD_FEE_USDC,
  PERPS_CLOSE_EXECUTE_TIMEOUT_MS,
  PERPS_EXECUTE_DEPOSIT_WAIT_TIMEOUT_MS,
  PERPS_GASLESS_GAS_FALLBACK_USDC,
  PERPS_NEAR_INTENTS_EXECUTE_TIMEOUT_MS,
  PERPS_REVIEW_PRICE_TOLERANCE,
  PERPS_WITHDRAW_EXECUTE_TIMEOUT_MS,
} from '../common/perps';
import { getPerpsAssets, refreshPerpsAssets } from '../common/perpsAssets';
import { mergeJournalActivities } from '../common/perpsJournalActivities';
import { getPerpsWireAssetIndex, readPerpsMarketOrder, readPositiveDecimal } from '../common/perpsPresentation';
import { ApiServerError } from '../errors';
import { isBackendTransportEnabled } from '../transport';

// A journal row is written at build, and a bridged deposit can hold the order until the funds arrive
const JOURNAL_LOOKBACK_MS = DAY;
const JOURNAL_CLOCK_DRIFT_MS = 10 * MINUTE;

// Signing repeats these refusals, so a fallback reserve would only carry the deposit past its review
const PERPS_GASLESS_REFUSALS: readonly string[] = [
  EvmSmartAccountError.UserOperationMismatch,
  EvmSmartAccountError.GaslessFeeAboveLimit,
];
// A deposit operation the bundler still holds may yet land, so its attempt keeps waiting for the credit
const PERPS_DEPOSIT_OUTCOME_UNKNOWN: readonly string[] = [EvmSmartAccountError.UserOperationPending];
// The credit of a later attempt lands no sooner: it is built, signed and sent first, and a burn takes longer to arrive
const PERPS_DEPOSIT_CANCEL_WAIT_MS = 10 * SECOND;

let onUpdate: OnApiUpdate | undefined;

export function initPerps(_onUpdate: OnApiUpdate) {
  onUpdate = _onUpdate;
}

/** Pimlico paymaster reserve for a gasless CCTP deposit of the given gross USDC amount. */
export async function estimatePerpsDepositFundingGasUsdc(
  accountId: string,
  address: string,
  paymentUsdc: string,
): Promise<string> {
  if (!readPositiveDecimal(paymentUsdc)) {
    return '0';
  }

  try {
    const build = await perpsBuildDeposit({
      chain: 'hyperliquid',
      address,
      amount: paymentUsdc,
    });

    if (!build.deposit || build.address?.toLowerCase() !== address.toLowerCase()) {
      return PERPS_GASLESS_GAS_FALLBACK_USDC;
    }

    const estimate = await estimatePerpsCctpDepositGasUsdc(accountId, address, build.deposit);

    if ('error' in estimate) {
      if (PERPS_GASLESS_REFUSALS.includes(estimate.error)) {
        throw new Error(estimate.error);
      }

      return PERPS_GASLESS_GAS_FALLBACK_USDC;
    }

    return estimate.gasUsdc;
  } catch (err) {
    if (err instanceof Error && PERPS_GASLESS_REFUSALS.includes(err.message)) {
      throw err;
    }

    return PERPS_GASLESS_GAS_FALLBACK_USDC;
  }
}

function isPerpsExecuteSuccess(result: ApiPerpsExecutePositionResult): boolean {
  return !result.status.startsWith('error');
}

export type PerpsExecutionHooks = {
  validateBuild?: (build: Partial<ApiPerpsExchangeBuild> & {
    /** The backend journal row of the build, by which its row in the wallet feed is named */
    activityId?: string;
    positionId?: string;
    deposit?: ApiPerpsCctpDeposit;
    spotToPerp?: ApiPerpsExchangeActionPayload;
    setAbstraction?: ApiPerpsExchangeActionPayload;
    updateLeverage?: ApiPerpsExchangeActionPayload;
    updateIsolatedMargin?: ApiPerpsExchangeActionPayload;
  }) => void;
  onSubmitting?: () => void;
  onDeposit?: (hash: string) => void;
  onTrade?: (result: ApiPerpsExecutePositionResult) => void;
  onWithdrawal?: (amount: string) => void;
  /**
   * How the withdrawal that `onWithdrawal` announced ended. `isSubmitted` tells whether its signed permit was sent;
   * `isRejected` that the venue answered it with an error, so it moved nothing.
   */
  onWithdrawalResult?: (result: { error?: string; isSubmitted: boolean; isRejected: boolean }) => void;
};

function isPerpsCloseOrderSuccess(
  close?: ApiPerpsExecutePositionResult,
): close is ApiPerpsExecutePositionResult & { status: 'filled' } {
  return close?.status === 'filled';
}

function perpsAmountsMatch(left: number | string, right: number | string): boolean {
  try {
    return Big(left).eq(right);
  } catch {
    return false;
  }
}

type PerpsWallet = {
  address: string;
  /** Account signing support, independent of balances and market availability. */
  tradingAvailability: ApiPerpsTradingAvailability;
  /** Reads the signing key with the user's enclave token. */
  unlock: (enclaveToken: string) => Promise<PerpsSigner | { error: string }>;
};

/** The account's Arbitrum wallet, which signs for Hyperliquid, and whether it may trade. */
export async function getPerpsWallet(accountId: string, forTrading = false): Promise<PerpsWallet> {
  const { network } = parseAccountId(accountId);

  if (network !== 'mainnet') throw new Error('PerpsUnsupportedAccount');

  const account = await fetchStoredChainAccount(accountId, PERPS_CCTP_DEPOSIT_CHAIN);

  const tradingAvailability: ApiPerpsTradingAvailability = account.type === 'view' || account.type === 'ledger'
    ? { isAvailable: false, reason: 'PerpsUnsupportedAccount' }
    : { isAvailable: true };

  if (forTrading && !tradingAvailability.isAvailable) throw new Error(tradingAvailability.reason);

  const { address } = account.byChain[PERPS_CCTP_DEPOSIT_CHAIN];

  return {
    address,
    tradingAvailability,
    unlock: async (enclaveToken) => {
      const privateKey = await chains[PERPS_CCTP_DEPOSIT_CHAIN].fetchPrivateKeyString(accountId, enclaveToken);
      return privateKey ? { network, address, privateKey } : { error: ApiCommonError.InvalidPassword };
    },
  };
}

/**
 * The wallet of one trading flow, resolved before any build request. View-only and Ledger accounts cannot sign, and a
 * request for another wallet is refused.
 */
async function resolvePerpsWallet(
  accountId: string,
  requestAddress?: string,
): Promise<PerpsWallet | { error: string }> {
  const wallet = await getPerpsWallet(accountId);

  return !wallet.tradingAvailability.isAvailable
    || (requestAddress !== undefined && (
      typeof requestAddress !== 'string'
      || chains.arbitrum.normalizeAddress(requestAddress) !== chains.arbitrum.normalizeAddress(wallet.address)
    ))
    ? { error: ApiTransactionError.UnsuccesfulTransfer }
    : wallet;
}

function assertPerpsBuildWallet(build: { address?: string }, walletAddress: string) {
  if (typeof build.address !== 'string'
    || chains.arbitrum.normalizeAddress(build.address) !== chains.arbitrum.normalizeAddress(walletAddress)) {
    throw new Error('PerpsReviewChanged');
  }
}

type PerpsSidePayload = 'approveBuilderFee' | 'spotToPerp' | 'setAbstraction'
  | 'updateLeverage' | 'updateIsolatedMargin';

/** Validation goes by the action's own type, so a payload in another's slot would pass it and skip what reviews that slot. */
const PERPS_SIDE_PAYLOAD_ACTION_TYPES: Record<PerpsSidePayload, string> = {
  approveBuilderFee: 'approveBuilderFee',
  spotToPerp: 'usdClassTransfer',
  setAbstraction: 'userSetAbstraction',
  updateLeverage: 'updateLeverage',
  updateIsolatedMargin: 'updateIsolatedMargin',
};

type PerpsSignedBuild = Partial<Record<PerpsSidePayload, ApiPerpsSignedExchangeAction>> & {
  /** Signature of the build's own action. */
  signature?: ApiPerpsExchangeSignature;
};

/**
 * Signs the build's own action when `action` is set, and the listed side payloads: `true` requires the payload,
 * `false` signs it when the build carries it. Every payload must carry its slot's action type, and is validated
 * before it is signed.
 */
async function signPerpsBuild(
  signer: PerpsSigner,
  build: Partial<ApiPerpsExchangeBuild> & Partial<Record<PerpsSidePayload, ApiPerpsExchangeActionPayload>>,
  { action, payloads, options }: {
    action: boolean;
    payloads: Partial<Record<PerpsSidePayload, boolean>>;
    options?: HyperliquidExchangeSignOptions;
  },
): Promise<PerpsSignedBuild> {
  const names = Object.keys(payloads) as PerpsSidePayload[];
  if (
    (action && (build.action === undefined || build.nonce === undefined
      || build.hash === undefined || build.typedData === undefined))
    || names.some((name) => payloads[name] && !build[name])
  ) {
    throw new Error('Invalid build: missing exchange fields');
  }
  if (
    (action && build.action?.type !== 'order')
    || names.some((name) => build[name] && build[name].action.type !== PERPS_SIDE_PAYLOAD_ACTION_TYPES[name])
  ) {
    throw new Error('Invalid build: exchange action of the wrong type');
  }

  const [signature, signedPayloads] = await Promise.all([
    action ? signHyperliquidExchangeBuild(signer, build as ApiPerpsExchangeBuild, options) : undefined,
    Promise.all(names.map((name) => {
      const payload = build[name];
      return payload ? signHyperliquidExchangePayload(signer, payload, options) : Promise.resolve(undefined);
    })),
  ]);
  const signed: PerpsSignedBuild = { signature };
  names.forEach((name, index) => {
    signed[name] = signedPayloads[index];
  });
  return signed;
}

/**
 * `/perps/position/execute` body: the build's signed action, its signed side payloads, its bridged deposit and the
 * funding source of an order paid from the balance.
 */
function buildPerpsExecuteRequest(
  chain: ApiPerpsChain,
  build: {
    address: string;
    positionId?: string;
    activityId?: string;
    action?: Record<string, unknown>;
    nonce?: number;
    deposit?: ApiPerpsCctpDeposit;
  },
  { signature, ...payloads }: PerpsSignedBuild,
  fundingSource?: ApiPerpsFundingSource,
): ApiPerpsExecutePositionRequest {
  return omitUndefined({
    chain,
    address: build.address,
    positionId: build.positionId,
    activityId: build.activityId,
    ...(signature && { action: build.action, nonce: build.nonce, signature }),
    ...payloads,
    depositAmount: build.deposit?.amountUsdc,
    fundingSource,
  });
}

/**
 * `/perps/position/open` market order for the requested side and leverage, with the leverage change of the same asset
 * and nothing bridged. Returns the order's size and limit price.
 */
function assertPerpsOpenFromBalanceBuild(
  request: ApiPerpsOpenPositionRequest,
  build: ApiPerpsOpenPositionResult,
) {
  if ('deposit' in build || 'spotToPerp' in build || 'setAbstraction' in build) throw new Error('PerpsReviewChanged');
  const { order, size, price } = readPerpsMarketOrder(build.action, request.side === 'long', false);
  const leverage = build.updateLeverage.action;
  if (
    build.action.type !== 'order'
    || build.action.grouping !== 'na'
    || leverage.type !== 'updateLeverage'
    || leverage.leverage !== request.leverage
    || leverage.isCross !== request.isCross
    || leverage.asset !== order.a
  ) {
    throw new Error('PerpsReviewChanged');
  }
  return { size, price, assetIndex: order.a };
}

/**
 * An unreviewed open from the balance must carry the backend's captured mid, and its order's limit and size must stay
 * within slippage of it.
 */
function assertPerpsOpenFromBalanceMargin(
  request: ApiPerpsOpenPositionRequest,
  build: ApiPerpsOpenPositionResult,
  { size, price }: { size: Big; price: Big },
  szDecimals: number,
) {
  const requested = readPositiveDecimal(String(request.amount));
  if (!requested) throw new Error('PerpsReviewChanged');
  const slippage = Big(request.slippage ?? Number(PERPS_BUILD_PRICE_TOLERANCE));
  if (build.marketReferencePrice !== undefined) {
    let reference: Big;
    try {
      reference = Big(build.marketReferencePrice);
    } catch {
      throw new Error('PerpsReviewChanged');
    }
    if (!reference.gt(0)) throw new Error('PerpsReviewChanged');
    const buying = request.side === 'long';
    const limit = reference.mul(Big(1).plus(slippage.mul(buying ? 1 : -1)));
    if (buying ? price.gt(limit) : price.lt(limit)) throw new Error('PerpsReviewChanged');
    const referenceSize = requested.mul(request.leverage).div(reference);
    // The backend rounds the size down to the market's lot.
    if (size.lt(referenceSize.div(Big(1).plus(slippage)).round(szDecimals, Big.roundDown))
      || size.gt(referenceSize.div(Big(1).minus(slippage)))) {
      throw new Error('PerpsReviewChanged');
    }
    return;
  }
  // Without the backend's captured mid nothing bounds the order's price.
  throw new Error('PerpsReviewChanged');
}

/**
 * The build's captured mid and its order's limit stay within the larger of the requested and the reviewed slippage of
 * an independent live mid, so a stale or false captured mid cannot move the order.
 */
function assertPerpsOpenFromBalanceMid(request: ApiPerpsOpenPositionRequest, build: ApiPerpsOpenPositionResult,
  price: Big, liveMid: string) {
  const buying = request.side === 'long';
  const live = Big(liveMid);
  const tolerance = Big(Math.max(request.slippage ?? 0, Number(PERPS_REVIEW_PRICE_TOLERANCE)));
  const worst = live.mul(Big(1).plus(tolerance.mul(buying ? 1 : -1)));
  if (Big(build.marketReferencePrice!).div(live).minus(1).abs().gt(tolerance)
    || (buying ? price.gt(worst) : price.lt(worst))) {
    throw new Error('PerpsReviewChanged');
  }
}

/** Open orders on one book, including untriggered take-profit and stop-loss orders. */
export async function perpsGetOpenOrders(accountId: string, dex?: string): Promise<ApiPerpsOpenOrder[]> {
  const { address } = await getPerpsWallet(accountId);
  const rows = readHyperliquidRecords(await postHyperliquidInfo({ type: 'frontendOpenOrders', user: address, dex }));
  return rows.flatMap(({ oid, coin, side, limitPx, sz, orderType, isTrigger, triggerPx, reduceOnly }) => {
    // The native book also includes spot orders, identified by their pair name or @index.
    if (!dex && typeof coin === 'string' && (coin.startsWith('@') || coin.includes('/'))) return [];
    if (typeof oid !== 'bigint' || oid < 0n || typeof coin !== 'string' || (side !== 'A' && side !== 'B')
      || typeof limitPx !== 'string' || typeof sz !== 'string' || typeof orderType !== 'string'
      || typeof isTrigger !== 'boolean' || typeof triggerPx !== 'string' || typeof reduceOnly !== 'boolean') {
      throw new Error('PerpsIncompleteData');
    }
    return { oid: oid.toString(), coin, side, limitPx, sz, orderType, isTrigger, triggerPx, reduceOnly };
  });
}

/** Open positions and margin, read from Hyperliquid and returned in the `/perps/positions` shape. */
export async function perpsGetPositions(
  request: ApiPerpsGetPositionsRequest,
  source?: 'public',
): Promise<ApiPerpsGetPositionsResult> {
  const positionsByChain: ApiPerpsGetPositionsResult['positionsByChain'] = {};

  await Promise.all(Object.entries(request.addressByChain).map(async ([chain, address]) => {
    if (chain !== 'hyperliquid' || !address) return;
    positionsByChain.hyperliquid = await fetchHyperliquidPositions(
      address,
      await loadHyperliquidDexBooks(address, source),
      source,
    );
  }));

  return { positionsByChain };
}

/**
 * Trade history from Hyperliquid, in the `/perps/activities` shape.
 * Journal rows for those activity ids are merged with `applyJournalContextToActivity`.
 */
export async function perpsGetActivities(
  request: ApiPerpsGetActivitiesRequest,
  source?: 'public',
): Promise<ApiPerpsGetActivitiesResult> {
  const activitiesByChain: ApiPerpsGetActivitiesResult['activitiesByChain'] = {};
  const { addressByChain, ...page } = request;

  await Promise.all(Object.entries(addressByChain).map(async ([chain, address]) => {
    if (chain !== 'hyperliquid' || !address) return;
    const snapshot = await fetchHyperliquidActivities(address, page, source);
    activitiesByChain.hyperliquid = await mergeSnapshotWithJournal(address, snapshot);
  }));

  return { activitiesByChain };
}

async function mergeSnapshotWithJournal<T extends { activities: ApiPerpsAssetActivity[] }>(
  address: string,
  snapshot: T,
): Promise<T> {
  const orderTimestamps = snapshot.activities.flatMap((activity) => (
    activity.orderId !== undefined ? [activity.timestamp] : []
  ));
  if (orderTimestamps.length === 0) return snapshot;

  try {
    const journal = await callBackendPost<ApiPerpsEnrichActivitiesResult>('/perps/enrichActivities', {
      chain: 'hyperliquid',
      address,
      startTime: Math.max(0, Math.min(...orderTimestamps) - JOURNAL_LOOKBACK_MS),
      endTime: Math.max(...orderTimestamps) + JOURNAL_CLOCK_DRIFT_MS,
    });
    if (!journal?.contexts?.length) return snapshot;

    return { ...snapshot, activities: mergeJournalActivities(snapshot.activities, journal.contexts) };
  } catch (err) {
    logDebugError('mergeSnapshotWithJournal', err);
    return snapshot;
  }
}

/**
 * Attaches the Arbitrum CCTP burn (or withdraw mint) hash on the journal activity created at build.
 * Call after the wallet broadcast succeeds, while the monitor is still waiting for the credit.
 */
export function perpsAttachTx(
  request: ApiPerpsAttachTxRequest,
): Promise<ApiPerpsAttachTxResult> {
  return callBackendPost('/perps/position/attachTx', request);
}

/**
 * Reports the deposit transfer on its journal row until the backend records it, within the session. The backend's row
 * of the operation claims no transfer without the hash, so the feed would show the deposit twice: as the operation and
 * as the transfer.
 */
function reportPerpsDepositTx(request: ApiPerpsAttachTxRequest) {
  return sendPerpsJournalReport('perpsAttachTx', () => perpsAttachTx(request));
}

/**
 * Tells the backend that the wallet did not send the deposit of an attempt that execute may already have queued. The
 * backend then drops the signed order, which would otherwise wait for a credit that the next deposit of the same
 * amount could provide. Resolves once the backend took the report, so the error reaches the user, who may try again,
 * only after the order is gone; past `PERPS_DEPOSIT_CANCEL_WAIT_MS` the report goes on in the background.
 */
async function reportPerpsDepositNotSent(
  signer: PerpsSigner,
  attempt: { chain: ApiPerpsChain; address: string; positionId: string; activityId: string },
  error: string,
) {
  if (PERPS_DEPOSIT_OUTCOME_UNKNOWN.includes(error)) return;

  const report = signPerpsDepositCancel(signer, attempt.activityId)
    .then((signature) => sendPerpsJournalReport('perpsCancel', () => (
      callBackendPost('/perps/position/cancel', { ...attempt, error, signature })
    )))
    .catch((err: unknown) => {
      logDebugError('perpsCancel', err);
    });

  await Promise.race([report, pause(PERPS_DEPOSIT_CANCEL_WAIT_MS)]);
}

/**
 * Sends a report on the journal row of an attempt until the backend records it, within the session. A refusal of the
 * request itself is final.
 */
async function sendPerpsJournalReport<T>(label: string, send: () => Promise<T>): Promise<T> {
  for (let failures = 1; ; failures++) {
    try {
      return await send();
    } catch (err) {
      if (err instanceof ApiServerError && classifyFetchFailure(err.statusCode) === 'terminal') throw err;

      logDebugError(label, err);
      await pause(computeRetryBackoffMs(failures));
    }
  }
}

/**
 * Catalogue from the cache. `force` is the explicit refresh; polling in the iOS app also replaces the cache.
 * A language the cache was not stored for is fetched before it is returned.
 */
export function perpsGetAssets(langCode?: LangCode, options?: { force?: boolean }): Promise<ApiPerpsGetAssetsResult> {
  return options?.force ? refreshPerpsAssets(langCode) : getPerpsAssets(langCode);
}

/** Origin tokens a Near Intents swap can deposit into the perps balance. `GET /perps/depositAssets`. */
export async function perpsGetDepositAssets(): Promise<ApiPerpsDepositAsset[]> {
  const response = await callBackendGet<{ assets?: unknown }>('/perps/depositAssets');

  if (!Array.isArray(response?.assets)) throw new Error('PerpsIncompleteData');

  return response.assets.flatMap((asset) => {
    const parsed = readPerpsDepositAsset(asset);
    return parsed ? [parsed] : [];
  });
}

function readPerpsDepositAsset(value: unknown): ApiPerpsDepositAsset | undefined {
  if (!value || typeof value !== 'object') return undefined;

  const asset = value as Record<string, unknown>;
  const {
    tokenId, symbol, name, decimals, blockchain, image, priceUsd, contract,
  } = asset;

  if (typeof tokenId !== 'string') return undefined;

  const separator = tokenId.indexOf(':');
  if (separator <= 0 || tokenId.lastIndexOf(':') !== separator || !tokenId.slice(separator + 1)) return undefined;
  if (typeof symbol !== 'string' || !symbol || typeof name !== 'string') return undefined;
  if (typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 36) return undefined;
  if (typeof blockchain !== 'string' || !blockchain || typeof image !== 'string') return undefined;
  if (contract !== undefined && typeof contract !== 'string') return undefined;

  return {
    tokenId,
    symbol,
    name,
    decimals,
    blockchain,
    image,
    priceUsd: typeof priceUsd === 'number' && Number.isFinite(priceUsd) ? priceUsd : 0,
    ...(typeof contract === 'string' && contract ? { contract } : undefined),
  };
}

export function perpsGetAsset(request: ApiPerpsGetAssetRequest): Promise<ApiPerpsAssetDetail> {
  return callBackendPost('/perps/asset', request);
}

/** Close series for one catalogue asset. Points are `[seconds, price]`, oldest first. */
export function perpsGetAssetChart(request: ApiPerpsGetAssetChartRequest): Promise<ApiHistoryList> {
  return callBackendPost('/perps/asset/chart', request);
}

/** An estimate, or the backend's refusal: a validation `errors` list or a single `error`. */
async function callPerpsEstimate<T extends object>(
  path: string, request: object, authToken?: string,
): Promise<T | { error: string }> {
  const answer = await callBackendPost<T | { error: string } | { errors: { msg: string }[] }>(
    path,
    request,
    { isAllowBadRequest: true, ...(authToken && { authToken }) },
  );

  if ('errors' in answer) {
    const message = answer.errors.map(({ msg }) => msg).filter(Boolean).join(', ');
    return { error: message || 'Estimate failed.' };
  }

  if ('error' in answer) {
    return { error: answer.error || 'Estimate failed.' };
  }

  return answer;
}

export type PerpsEstimatePositionRequest = ApiPerpsEstimatePositionRequest & { feeDiscountAuthToken?: string };

export function perpsEstimatePosition(
  { feeDiscountAuthToken, ...request }: PerpsEstimatePositionRequest,
): Promise<ApiPerpsEstimatePositionResult | { error: string }> {
  return callPerpsEstimate('/perps/position/estimate', request, feeDiscountAuthToken);
}

export function perpsEstimateModifyPosition(
  request: ApiPerpsEstimateModifyPositionRequest,
): Promise<ApiPerpsEstimateModifyPositionResult | { error: string }> {
  return callPerpsEstimate('/perps/position/modify/estimate', request);
}

function perpsBuildPosition(
  request: ApiPerpsBuildPositionRequest | ApiPerpsBuildNearPositionRequest,
  tonWallet: PerpsTonWallet | undefined,
  isSwapDeposit = false,
): Promise<ApiPerpsBuildPositionResult> {
  return callBackendPost('/perps/position/build', {
    ...request,
    slippage: request.slippage ?? Number(PERPS_BUILD_PRICE_TOLERANCE),
    ...perpsTonWalletFields(tonWallet, isSwapDeposit),
  }, {
    timeout: PERPS_BUILD_REQUEST_TIMEOUT_MS,
    ...(tonWallet && { authToken: tonWallet.authToken }),
  });
}

/**
 * Re-reads `/perps/position/modify/estimate` before a leverage change is built. What the change needs moves with the
 * price, so it pays the reviewed amount as long as that covers the need: a wallet-funded change as `depositAmount`,
 * a balance-funded one as `marginAmount`.
 */
async function resolveLeverageChange(
  request: ApiPerpsBuildModifyPositionRequest,
  leverage: number,
  reviewedMarginAmount?: string,
): Promise<{ request: ApiPerpsBuildModifyPositionRequest } | { error: string }> {
  const fromBalance = request.fundingSource === 'balance';
  const estimate = await perpsEstimateModifyPosition({
    chain: request.chain,
    address: request.address,
    asset: request.asset,
    leverage,
    ...(fromBalance ? { fundingSource: 'balance' as const } : undefined),
  });

  if ('error' in estimate || typeof estimate.depositAmount !== 'string') {
    return { error: 'error' in estimate ? estimate.error : 'Estimate failed.' };
  }

  if (fromBalance) {
    const isCovered = estimate.marginAmount !== undefined && reviewedMarginAmount !== undefined
      && isPerpsLeverageChangeCovered(reviewedMarginAmount, estimate.marginAmount);
    return isCovered
      ? { request: { ...request, depositAmount: undefined, marginAmount: reviewedMarginAmount } }
      : { error: 'PerpsQuoteExpired' };
  }

  const confirmed = request.depositAmount;
  if (confirmed === undefined || String(confirmed) === '') {
    return { request: { ...request, depositAmount: estimate.depositAmount } };
  }
  return isPerpsLeverageChangeCovered(confirmed, estimate.depositAmount) ? { request } : { error: 'PerpsQuoteExpired' };
}

/** A change that stopped needing margin builds without a top-up, which is not what was reviewed. */
function isPerpsLeverageChangeCovered(reviewed: number | string, needed: string): boolean {
  try {
    return Big(needed).eq(0) ? Big(reviewed).eq(0) : Big(reviewed).gte(needed);
  } catch {
    return false;
  }
}

function perpsBuildModifyPosition(
  request: ApiPerpsBuildModifyPositionRequest | ApiPerpsBuildNearModifyPositionRequest,
  tonWallet: PerpsTonWallet | undefined,
  isSwapDeposit = false,
): Promise<ApiPerpsBuildModifyPositionResult> {
  return callBackendPost('/perps/position/modify/build', {
    ...request,
    slippage: request.slippage ?? Number(PERPS_BUILD_PRICE_TOLERANCE),
    ...perpsTonWalletFields(tonWallet, isSwapDeposit),
  }, {
    timeout: PERPS_BUILD_REQUEST_TIMEOUT_MS,
    ...(tonWallet && { authToken: tonWallet.authToken }),
  });
}

export function perpsBuildWithdrawal(request: ApiPerpsBuildWithdrawalRequest): Promise<ApiPerpsBuildWithdrawalResult> {
  return callBackendPost('/perps/position/withdraw/build', request);
}

function perpsBuildClosePosition(
  request: ApiPerpsBuildClosePositionRequest,
  tonWallet: PerpsTonWallet | undefined,
): Promise<ApiPerpsBuildClosePositionResult> {
  return callBackendPost('/perps/position/close/build', {
    ...request, slippage: request.slippage ?? Number(PERPS_BUILD_PRICE_TOLERANCE), ...perpsTonWalletFields(tonWallet),
  }, {
    timeout: PERPS_BUILD_REQUEST_TIMEOUT_MS,
    ...(tonWallet && { authToken: tonWallet.authToken }),
  });
}

function perpsBuildDeposit(request: ApiPerpsBuildDepositRequest): Promise<ApiPerpsBuildDepositResult> {
  return callBackendPost('/perps/deposit/build', request, {
    timeout: PERPS_BUILD_REQUEST_TIMEOUT_MS,
  });
}

/** `/perps/withdraw/build`, refused unless it withdraws the requested amount for the account's wallet. */
export async function perpsBuildBalanceWithdraw(
  request: ApiPerpsBuildBalanceWithdrawRequest,
  walletAddress: string,
): Promise<ApiPerpsBuildBalanceWithdrawResult> {
  const build = await callBackendPost<ApiPerpsBuildBalanceWithdrawResult>('/perps/withdraw/build', request);
  assertPerpsBuildWallet(build, walletAddress);
  // Signing accepts any supported action and checks the recipient; this flow only signs its withdrawal.
  if (build.action.type !== 'sendToEvmWithData' || typeof build.action.amount !== 'string'
    || !perpsAmountsMatch(build.action.amount, request.amount)) {
    throw new Error('PerpsReviewChanged');
  }
  return build;
}

function perpsBuildOpenPosition(
  request: ApiPerpsOpenPositionRequest,
  tonWallet: PerpsTonWallet | undefined,
): Promise<ApiPerpsOpenPositionResult> {
  return callBackendPost('/perps/position/open', {
    ...request,
    slippage: request.slippage ?? Number(PERPS_BUILD_PRICE_TOLERANCE),
    ...perpsTonWalletFields(tonWallet),
  }, {
    timeout: PERPS_BUILD_REQUEST_TIMEOUT_MS,
    ...(tonWallet && { authToken: tonWallet.authToken }),
  });
}

function perpsExecutePosition(request: ApiPerpsExecutePositionRequest): Promise<ApiPerpsExecutePositionResult> {
  const timeout = request.fundingSource === 'nearIntents'
    ? PERPS_NEAR_INTENTS_EXECUTE_TIMEOUT_MS
    : request.depositAmount !== undefined
      ? PERPS_EXECUTE_DEPOSIT_WAIT_TIMEOUT_MS
      : undefined;

  return callBackendPost<ApiPerpsExecutePositionResult>('/perps/position/execute', request, { timeout })
    .then((result) => (
      result.status === 'accepted' && result.activityId
        ? waitForPerpsActivity(request, result as ApiPerpsExecutePositionResult & { activityId: string })
        : result
    ));
}

export function perpsCheckActivityStatus(address: string, activityId: string) {
  return callBackendPost<ApiPerpsCheckActivityStatusResult>('/perps/checkActivityStatus', { address, activityId });
}

/**
 * Execute has stored the signed order and returned. The monitor submits it when the deposit is credited.
 * Poll until that activity leaves `pending`, then hand the order result to the same trade flow.
 */
async function waitForPerpsActivity(
  request: ApiPerpsExecutePositionRequest,
  accepted: ApiPerpsExecutePositionResult & { activityId: string },
): Promise<ApiPerpsExecutePositionResult> {
  const timeoutMs = request.fundingSource === 'nearIntents'
    ? PERPS_NEAR_INTENTS_EXECUTE_TIMEOUT_MS
    : PERPS_EXECUTE_DEPOSIT_WAIT_TIMEOUT_MS;
  // One extra interval so a failure the monitor records at the deadline is still observed.
  const deadline = Date.now() + timeoutMs + PERPS_ACTIVITY_STATUS_POLL_INTERVAL_MS;

  while (Date.now() < deadline) {
    const snapshot = await perpsCheckActivityStatus(request.address, accepted.activityId);

    if (snapshot.activityStatus === 'completed' || snapshot.activityStatus === 'failed') {
      const status = snapshot.status ?? (snapshot.activityStatus === 'failed' ? 'error: failed' : 'ok');

      return {
        address: accepted.address,
        activityId: accepted.activityId,
        ...(snapshot.oid !== undefined ? { oid: snapshot.oid } : {}),
        status,
        ...(snapshot.filledSize !== undefined ? { filledSize: snapshot.filledSize } : {}),
        ...(snapshot.avgPrice !== undefined ? { avgPrice: snapshot.avgPrice } : {}),
        ...(accepted.approveBuilderFee ? { approveBuilderFee: accepted.approveBuilderFee } : {}),
        ...(accepted.updateLeverage ? { updateLeverage: accepted.updateLeverage } : {}),
        ...(accepted.updateIsolatedMargin ? { updateIsolatedMargin: accepted.updateIsolatedMargin } : {}),
        ...(accepted.depositWait ? { depositWait: accepted.depositWait } : {}),
        rawResponse: accepted.rawResponse,
      };
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;

    await pause(Math.min(PERPS_ACTIVITY_STATUS_POLL_INTERVAL_MS, remaining));
  }

  throw new Error('PerpsUnavailable');
}

function perpsExecuteClosePosition(
  request: ApiPerpsExecuteClosePositionRequest,
  options?: { timeout?: number },
): Promise<ApiPerpsExecuteClosePositionResult> {
  const isCloseOrderPhase = request.action?.type === 'order';
  const timeout = options?.timeout ?? (
    isCloseOrderPhase ? PERPS_CLOSE_EXECUTE_TIMEOUT_MS : PERPS_WITHDRAW_EXECUTE_TIMEOUT_MS
  );

  return callBackendPost('/perps/position/close/execute', request, { timeout });
}

/**
 * Starts `/perps/position/execute` before the deposit is broadcast, so the backend takes its balance baseline
 * before the funds land. Execute returns `accepted`; the monitor submits the order when the credit lands, and this
 * waits on `/perps/checkActivityStatus`. After the burn is broadcast, `/perps/position/attachTx` records its hash.
 */
async function executeWithPerpsDeposit(
  signer: PerpsSigner,
  executeRequest: ApiPerpsExecutePositionRequest,
  calls: EvmMetaTransaction[],
  hooks: Pick<PerpsExecutionHooks, 'onSubmitting' | 'onDeposit' | 'onTrade'>,
): Promise<(ApiPerpsExecutePositionResult & { depositTxHash: string }) | { error: string }> {
  hooks.onSubmitting?.();
  const execution = perpsExecutePosition(executeRequest);
  // Execution can reject while the deposit is still awaiting submission; it is awaited below.
  void execution.catch(() => undefined);

  const deposited = await submitPerpsCctpDepositTransfer(signer, calls);
  if ('error' in deposited) {
    if (executeRequest.positionId && executeRequest.activityId) {
      const { chain, address, positionId, activityId } = executeRequest;
      await reportPerpsDepositNotSent(signer, { chain, address, positionId, activityId }, deposited.error);
    }
    return deposited;
  }
  hooks.onDeposit?.(deposited.txHash);

  if (executeRequest.positionId && executeRequest.activityId) {
    void reportPerpsDepositTx({
      chain: executeRequest.chain,
      address: executeRequest.address,
      positionId: executeRequest.positionId,
      activityId: executeRequest.activityId,
      depositTxHash: deposited.txHash,
    }).catch((err: unknown) => {
      logDebugError('perpsAttachTx', err);
    });
  }

  const result = await execution.catch((err: unknown) => {
    logDebugError('perpsExecutePosition', err);
    throw err;
  });
  hooks.onTrade?.(result);

  return { ...result, depositTxHash: deposited.txHash };
}

/** Signs a withdrawal of released margin to the signer's wallet and submits it on `/perps/position/close/execute`. */
async function submitPerpsWithdrawal(
  signer: PerpsSigner,
  chain: ApiPerpsChain,
  withdraw: ApiPerpsWithdrawPermit,
  onSubmitting?: NoneToVoidFunction,
  journal?: Pick<ApiPerpsExecuteClosePositionRequest, 'positionId' | 'activityId'>,
): Promise<ApiPerpsExecuteClosePositionResult> {
  const signature = await signHyperliquidWithdrawPermit(signer, withdraw);
  onSubmitting?.();
  return perpsExecuteClosePosition({
    chain,
    address: signer.address,
    action: withdraw.action,
    nonce: withdraw.nonce,
    signature,
    positionId: journal?.positionId,
    activityId: journal?.activityId,
  });
}

type CloseOrderReport = {
  accountId: string;
  assetId: string;
  /** A full close reports `positionClosed`. A reduce only reports the withdrawal. */
  closesPosition: boolean;
};

/**
 * Submits a signed close or reduce order on `/perps/position/close/execute`, then signs and submits the withdrawal
 * of the released margin when the backend offers one. A withdrawal that does not finish leaves the filled order in
 * place and reports the error. The funds stay on the perps balance, and the order is not kept as a lock.
 */
async function executePerpsCloseOrder(
  signer: PerpsSigner,
  request: ApiPerpsExecuteClosePositionRequest,
  hooks: PerpsExecutionHooks,
  report: CloseOrderReport,
): Promise<{ close: ApiPerpsExecutePositionResult } | { error: string }> {
  hooks.onSubmitting?.();
  const closePhase = await perpsExecuteClosePosition(request, { timeout: PERPS_CLOSE_EXECUTE_TIMEOUT_MS });

  if (closePhase.close) hooks.onTrade?.(closePhase.close);

  if (!isPerpsCloseOrderSuccess(closePhase.close)) {
    const error = closePhase.close?.status.startsWith('error:')
      ? closePhase.close.status
      : ApiTransactionError.UnsuccesfulTransfer;

    reportPositionClosed(report, error);

    return { error };
  }

  reportPositionClosed(report);

  if (closePhase.phase !== 'awaiting_withdraw_signature' || !closePhase.withdraw) {
    return { close: closePhase.close };
  }

  const amount = closePhase.withdraw.amountUsdc;
  hooks.onWithdrawal?.(amount);
  let isSubmitted = false;
  try {
    const withdrawPhase = await submitPerpsWithdrawal(
      signer,
      request.chain,
      closePhase.withdraw,
      () => {
        isSubmitted = true;
      },
      { positionId: request.positionId, activityId: request.activityId },
    );

    if (withdrawPhase.phase === 'completed'
      && withdrawPhase.withdrawResult
      && !withdrawPhase.withdrawResult.status.startsWith('error')
    ) {
      onUpdate?.({ type: 'walletWithdraw', accountId: report.accountId, amount });
      hooks.onWithdrawalResult?.({ isSubmitted, isRejected: false });

      return { close: closePhase.close };
    }

    const isRejected = withdrawPhase.withdrawResult?.status.startsWith('error') === true;
    const error = isRejected ? withdrawPhase.withdrawResult!.status : ApiTransactionError.UnsuccesfulTransfer;

    onUpdate?.({ type: 'walletWithdraw', accountId: report.accountId, error });
    hooks.onWithdrawalResult?.({ error, isSubmitted, isRejected });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    onUpdate?.({ type: 'walletWithdraw', accountId: report.accountId, error });
    hooks.onWithdrawalResult?.({ error, isSubmitted, isRejected: isPerpsVenueRejection(err) });
  }

  return { close: closePhase.close };
}

function reportPositionClosed(report: CloseOrderReport, error?: string) {
  if (!report.closesPosition) return;

  onUpdate?.({
    type: 'positionClosed',
    accountId: report.accountId,
    assetId: report.assetId,
    ...(error ? { error } : undefined),
  });
}

/** Internal reviewed-order path; do not expose callbacks through the API dispatch table. */
export async function executePerpsOpenPosition(
  accountId: string,
  enclaveToken: string,
  request: ApiPerpsBuildPositionRequest,
  hooks: PerpsExecutionHooks,
): Promise<(ApiPerpsExecutePositionResult & { depositTxHash: string }) | { error: string }> {
  const wallet = await resolvePerpsWallet(accountId, request.address);
  if ('error' in wallet) return wallet;

  const build = await perpsBuildPosition(request, await fetchPerpsFeeDiscountWallet(accountId));
  assertPerpsBuildWallet(build, wallet.address);
  hooks.validateBuild?.(build);

  const signer = await wallet.unlock(enclaveToken);
  if ('error' in signer) return signer;

  if (!build.deposit) throw new Error('PerpsReviewChanged');

  const signed = await signPerpsBuild(signer, build, {
    action: true,
    payloads: { approveBuilderFee: false, spotToPerp: false, setAbstraction: false, updateLeverage: true },
    options: { expectedSpotToPerpAmountUsdc: build.deposit.creditedAmountUsdc, expectedAccount: signer.address },
  });
  const transfer = await buildPerpsCctpDepositTransfer(signer, build.deposit);
  if ('error' in transfer) return transfer;

  return executeWithPerpsDeposit(signer, buildPerpsExecuteRequest(request.chain, build, signed), transfer.calls, hooks);
}

const NEAR_INTENTS_MEMO_CHAINS = new Set<ApiChain>(['ton', 'solana']);

/**
 * Open funded by a Near Intents swap. Builds the live quote, signs the order and the leverage change, then starts
 * execute so the backend records the perps balance before the origin token is sent. Execute waits for `amountOut`
 * and only then submits the order. A memo is sent only on chains that can attach one.
 */
export async function executePerpsOpenFromNearIntents(
  accountId: string,
  enclaveToken: string,
  request: ApiPerpsBuildNearPositionRequest,
  origin: { chain: ApiChain; decimals: number; contract?: string; reviewedAmountIn: string },
  hooks: PerpsExecutionHooks,
): Promise<(ApiPerpsExecutePositionResult & { depositTxHash?: string }) | { error: string }> {
  const wallet = await resolveNearIntentsWallet(accountId, request, origin);
  if ('error' in wallet) return wallet;

  const tonWallet = await resolvePerpsTonWallet(accountId, enclaveToken);
  const build = await perpsBuildPosition(request, tonWallet, true);

  assertPerpsBuildWallet(build, wallet.address);

  return completeNearIntentsDeposit(
    accountId,
    enclaveToken,
    wallet,
    request.chain,
    origin,
    hooks,
    build,
    true,
    tonWallet,
  );
}

/**
 * Increase funded by a Near Intents swap. Same deposit as an open: the live quote names the origin amount, execute
 * returns `accepted`, and the activity poll waits for the USDC credit. The signed order uses the position's leverage.
 * The build carries no leverage change.
 */
export async function executePerpsIncreaseFromNearIntents(
  accountId: string,
  enclaveToken: string,
  request: ApiPerpsBuildNearModifyPositionRequest,
  origin: { chain: ApiChain; decimals: number; contract?: string; reviewedAmountIn: string },
  hooks: PerpsExecutionHooks,
): Promise<(ApiPerpsExecutePositionResult & { depositTxHash?: string }) | { error: string }> {
  const wallet = await resolveNearIntentsWallet(accountId, request, origin);
  if ('error' in wallet) return wallet;

  const tonWallet = await resolvePerpsTonWallet(accountId, enclaveToken);
  const build = await perpsBuildModifyPosition(request, tonWallet, true);

  assertPerpsBuildWallet(build, wallet.address);

  if (build.updateLeverage || build.updateIsolatedMargin) throw new Error('PerpsReviewChanged');

  return completeNearIntentsDeposit(
    accountId,
    enclaveToken,
    wallet,
    request.chain,
    origin,
    hooks,
    build,
    false,
    tonWallet,
  );
}

type PerpsTonWallet = { address: string; authToken: string };

/**
 * The account's TON wallet with the backend auth token stored for it. The fee discount NFTs it holds lower the service
 * fee of an order, and the estimate names the wallet on the same terms, so the quoted fee is the one the order carries.
 * An order never signs a missing token: its password grants the one secret read that its signer takes. Without a
 * stored token the order carries the standard fee.
 */
export async function fetchPerpsFeeDiscountWallet(accountId: string): Promise<PerpsTonWallet | undefined> {
  const tonWallet = (await fetchMaybeStoredAccount(accountId))?.byChain.ton;
  const authToken = tonWallet && formatBackendAuthToken(tonWallet);
  if (!tonWallet || !authToken) return undefined;

  return { address: tonWallet.address, authToken };
}

/**
 * The account's TON wallet with the proof a swap deposit takes, signing the token when none is stored. The deposit
 * shows in that wallet's swap history: a cross-chain swap belongs to that wallet whatever chain pays for it, and so
 * does the swap the backend keeps for the deposit. Its fee discount NFTs lower the service fee of the order as well.
 * An account without a TON wallet, or one that can't sign the proof, deposits without that swap and at the standard
 * fee.
 */
async function resolvePerpsTonWallet(accountId: string, enclaveToken: string): Promise<PerpsTonWallet | undefined> {
  try {
    const address = (await fetchStoredAccount(accountId)).byChain.ton?.address;
    if (!address) return undefined;

    const { getBackendAuthToken } = await import('./other');

    return { address, authToken: await getBackendAuthToken(accountId, enclaveToken) };
  } catch (err) {
    logDebugError('resolvePerpsTonWallet', err);
    return undefined;
  }
}

/** The fields of an order build that name the account's TON wallet; a swap deposit also names it as its owner. */
function perpsTonWalletFields(tonWallet: PerpsTonWallet | undefined, isSwapDeposit = false) {
  return tonWallet && {
    feeDiscountAddress: tonWallet.address,
    ...(isSwapDeposit && { historyAddress: tonWallet.address }),
  };
}

async function resolveNearIntentsWallet(
  accountId: string,
  request: { fundingSource: 'nearIntents'; address: string; from?: string; depositAmount?: number | string;
    fromAddress?: string; },
  origin: { reviewedAmountIn: string },
) {
  if (
    request.fundingSource !== 'nearIntents' || !request.from || request.depositAmount === undefined
    || request.depositAmount === '' || !request.fromAddress || !readPositiveDecimal(origin.reviewedAmountIn)
  ) {
    throw new Error('PerpsIncompleteData');
  }

  return resolvePerpsWallet(accountId, request.address);
}

/**
 * Signs the order and sends the origin token. Execute returns at once; this waits until the activity settles.
 * An open also signs its leverage change.
 */
async function completeNearIntentsDeposit(
  accountId: string,
  enclaveToken: string,
  wallet: PerpsWallet,
  chain: ApiPerpsChain,
  origin: { chain: ApiChain; decimals: number; contract?: string; reviewedAmountIn: string },
  hooks: PerpsExecutionHooks,
  build: ApiPerpsBuildPositionResult | ApiPerpsBuildModifyPositionResult,
  signUpdateLeverage: boolean,
  tonWallet?: PerpsTonWallet,
): Promise<(ApiPerpsExecutePositionResult & { depositTxHash?: string }) | { error: string }> {
  const { checkTransactionDraft, submitTransfer } = await import('./transfer');
  const deposit = build.nearIntents;

  const quotedAmount = deposit && readPositiveDecimal(deposit.amountIn)
    ? fromDecimal(deposit.amountIn, origin.decimals)
    : undefined;
  // The reviewed origin amount carries `PERPS_NEAR_INTENTS_ORIGIN_TOLERANCE` above its dry quote. A live quote above
  // it means the same dollars now cost more of the token than the review allowed.
  if (
    build.deposit || build.spotToPerp
    || !deposit?.depositAddress
    || !readPositiveDecimal(deposit.amountOut) || quotedAmount === undefined
    || quotedAmount > fromDecimal(origin.reviewedAmountIn, origin.decimals)
  ) {
    throw new Error('PerpsReviewChanged');
  }

  if (deposit.depositMemo && !NEAR_INTENTS_MEMO_CHAINS.has(origin.chain)) {
    throw new Error('PerpsReviewChanged');
  }

  hooks.validateBuild?.(build);

  const signer = await wallet.unlock(enclaveToken);

  if ('error' in signer) return signer;

  const signed = await signPerpsBuild(signer, build, {
    action: true,
    payloads: {
      approveBuilderFee: false,
      setAbstraction: false,
      ...(signUpdateLeverage ? { updateLeverage: true } : undefined),
    },
    options: { expectedAccount: signer.address },
  });

  const payload = deposit.depositMemo ? { type: 'comment' as const, text: deposit.depositMemo } : undefined;
  const amount = quotedAmount;

  const transfer = {
    accountId,
    toAddress: deposit.depositAddress,
    amount,
    tokenAddress: origin.contract,
    payload,
  };

  const draft = await checkTransactionDraft(origin.chain, transfer);

  if (draft.error) return { error: draft.error };

  hooks.onSubmitting?.();

  const execution = perpsExecutePosition(omitUndefined({
    chain,
    address: build.address,
    positionId: build.positionId,
    activityId: build.activityId,
    action: build.action,
    nonce: build.nonce,
    signature: signed.signature,
    approveBuilderFee: signed.approveBuilderFee,
    setAbstraction: signed.setAbstraction,
    updateLeverage: signed.updateLeverage,
    depositAmount: deposit.amountOut,
    fundingSource: 'nearIntents' as const,
  }));

  void execution.catch(() => undefined);

  const followedSwapId = isBackendTransportEnabled() ? undefined : deposit.swapId;
  const submitted = await submitTransfer(origin.chain, {
    ...transfer,
    enclaveToken,
    fee: draft.explainedFee?.fullFee?.nativeSum,
    realFee: draft.explainedFee?.realFee?.nativeSum,
    noFeeCheck: true,
    activityType: 'perps_deposit',
    activityExtra: {
      perpsDeposit: omitUndefined({
        swapId: deposit.correlationId,
        depositAddress: deposit.depositAddress,
        depositMemo: deposit.depositMemo || undefined,
        // The deposit is followed by the swap the backend keeps, whether or not the report below reaches the backend.
        // The backend transport sends no such swap: the perps row of the deposit follows it there.
        ...(followedSwapId && { backendSwapId: followedSwapId, status: 'pending' as const }),
      }),
    },
  });
  // A transfer waiting for its second factor (`mfaRequestHash`) may still go out, like an operation the bundler holds,
  // so its attempt keeps waiting for the credit
  if ('error' in submitted) {
    if (build.positionId && build.activityId) {
      await reportPerpsDepositNotSent(signer, {
        chain, address: build.address, positionId: build.positionId, activityId: build.activityId,
      }, submitted.error);
    }
    return submitted;
  }

  const depositTxHash = submitted.activityId
    ? parseTxId(submitted.activityId).hash
    : undefined;

  if (depositTxHash) hooks.onDeposit?.(depositTxHash);

  if (depositTxHash && build.positionId && build.activityId) {
    void reportPerpsDepositTx({
      chain,
      address: build.address,
      positionId: build.positionId,
      activityId: build.activityId,
      depositTxHash,
    }).then(() => {
      if (!tonWallet || !followedSwapId) return undefined;
      return publishDepositSwap(accountId, tonWallet.address, followedSwapId, depositTxHash);
    }).catch((err: unknown) => {
      logDebugError('perpsAttachTx', err);
    });
  }

  const result = await execution.catch((err: unknown) => {
    logDebugError('perpsExecutePosition', err);
    throw err;
  });

  hooks.onTrade?.(result);

  return { ...result, depositTxHash };
}

/**
 * Hands the platform the swap the backend keeps for the deposit, which the backend lists once the transfer is
 * reported. The swap never shows: the reconciler hides it and writes what it says on the transfer, which names it
 * since it was sent, and the polling of pending swaps follows it until the exchange answers. The row handed over
 * also names the transfer's hash, the one `attachTx` wrote on the backend's row before this request.
 *
 * Only a wallet without the backend transport takes it: the transport never sends that swap, and shows the deposit as
 * its perps row.
 */
async function publishDepositSwap(accountId: string, historyAddress: string, swapId: string, depositTxHash: string) {
  const { convertSwapItemToTrusted, swapGetHistoryItem, swapItemToActivity } = await import('../common/swap');
  const activity = swapItemToActivity(convertSwapItemToTrusted(await swapGetHistoryItem(historyAddress, swapId)));

  onUpdate?.({
    type: 'newActivities',
    accountId,
    activities: [{ ...activity, hashes: unique([...activity.hashes, depositTxHash]) }],
  });
}

/**
 * Modify: build → sign → `/perps/position/execute`, waiting for the trade (and any withdrawal).
 * A leverage change re-reads `/perps/position/modify/estimate` and builds with that deposit.
 * An increase with a deposit starts execute before the CCTP transfer and polls the activity, same as an open.
 * A positive leverage deposit starts execute before the transfer and still waits in that request.
 * A leverage increase estimates `"0"` and signs `updateLeverage` only.
 * With `fundingSource: 'balance'` nothing is bridged: an increase signs its order, and a leverage change signs
 * `updateLeverage` with any `updateIsolatedMargin`, after the estimate confirms `reviewedMarginAmount`.
 * Reduce-only uses `/perps/position/close/execute`.
 */
export async function executePerpsModifyPosition(
  accountId: string,
  enclaveToken: string,
  request: ApiPerpsBuildModifyPositionRequest,
  hooks: PerpsExecutionHooks,
  reviewedMarginAmount?: string,
): Promise<ApiPerpsModifyPositionResult> {
  const wallet = await resolvePerpsWallet(accountId, request.address);
  if ('error' in wallet) return wallet;

  let buildRequest = request;
  if (!request.reduceOnly && request.leverage !== undefined) {
    const resolved = await resolveLeverageChange(request, request.leverage, reviewedMarginAmount);
    if ('error' in resolved) return resolved;
    buildRequest = resolved.request;
  }

  const build = await perpsBuildModifyPosition(buildRequest, await fetchPerpsFeeDiscountWallet(accountId));
  assertPerpsBuildWallet(build, wallet.address);
  const { fundingSource } = request;
  // A change paid from the balance never signs or submits a bridge transfer, whatever the build carries.
  if (fundingSource === 'balance' && (build.deposit || build.spotToPerp)) throw new Error('PerpsReviewChanged');
  hooks.validateBuild?.(build);

  const signer = await wallet.unlock(enclaveToken);
  if ('error' in signer) return signer;

  const isLeverageChange = Boolean(build.updateLeverage) && build.action === undefined;
  const signed = await signPerpsBuild(signer, build, {
    action: !isLeverageChange,
    payloads: isLeverageChange
      ? { updateLeverage: true, updateIsolatedMargin: false, spotToPerp: false, approveBuilderFee: false }
      : { approveBuilderFee: false, spotToPerp: false },
    options: build.deposit ? { expectedSpotToPerpAmountUsdc: build.deposit.creditedAmountUsdc } : undefined,
  });

  if (request.reduceOnly) {
    if (build.action === undefined || build.nonce === undefined || !signed.signature) {
      return { error: ApiTransactionError.UnsuccesfulTransfer };
    }

    const result = await executePerpsCloseOrder(signer, {
      chain: request.chain,
      address: build.address,
      positionId: build.positionId,
      activityId: build.activityId,
      asset: request.asset,
      action: build.action,
      nonce: build.nonce,
      signature: signed.signature,
      destination: request.address,
      skipPositionFlatWait: true,
      approveBuilderFee: signed.approveBuilderFee,
    }, hooks, { accountId, assetId: request.asset, closesPosition: false });
    if ('error' in result) return result;
    return result.close;
  }

  const executeRequest = buildPerpsExecuteRequest(request.chain, build, signed, fundingSource);
  if (!build.deposit) {
    hooks.onSubmitting?.();
    return perpsExecutePosition(executeRequest);
  }

  const transfer = await buildPerpsCctpDepositTransfer(signer, build.deposit);
  if ('error' in transfer) return transfer;

  return executeWithPerpsDeposit(signer, executeRequest, transfer.calls, hooks);
}

/**
 * Close: `/perps/position/close/build` -> sign order -> `/perps/position/close/execute` (order) ->
 * server polls settle -> sign `withdraw.permitData` -> `/perps/position/close/execute` (sendToEvmWithData).
 * Returns the failure of a close that did not go through; progress reaches the caller through `hooks`.
 */
export async function executePerpsClosePosition(
  accountId: string,
  enclaveToken: string,
  request: ApiPerpsBuildClosePositionRequest,
  hooks: PerpsExecutionHooks,
): Promise<{ error: string } | undefined> {
  const wallet = await resolvePerpsWallet(accountId, request.address);
  if ('error' in wallet) return wallet;
  const signer = await wallet.unlock(enclaveToken);
  if ('error' in signer) return signer;

  const build = await perpsBuildClosePosition(request, await fetchPerpsFeeDiscountWallet(accountId));
  assertPerpsBuildWallet(build, signer.address);
  hooks.validateBuild?.(build);

  if (!build.action || build.action.type !== 'order' || !Array.isArray(build.action.orders)
    || typeof build.action.grouping !== 'string' || build.nonce === undefined || !build.hash || !build.typedData) {
    return { error: ApiTransactionError.UnsuccesfulTransfer };
  }

  const signed = await signPerpsBuild(signer, build, { action: true, payloads: { approveBuilderFee: false } });
  const result = await executePerpsCloseOrder(signer, {
    chain: request.chain,
    address: build.address,
    positionId: build.positionId,
    activityId: build.activityId,
    asset: request.asset,
    action: build.action,
    nonce: build.nonce,
    signature: signed.signature!,
    destination: request.address,
    approveBuilderFee: signed.approveBuilderFee,
  }, hooks, { accountId, assetId: request.asset, closesPosition: true });

  return 'error' in result ? result : undefined;
}

/**
 * Credit the HyperCore balance from the wallet. No position.
 * `/perps/deposit/build` → sign → start `/perps/position/execute`, then submit the Arbitrum burn
 * without awaiting it. `completion` settles after the burn and the execute wait.
 */
export async function executePerpsDepositMargin(
  accountId: string,
  enclaveToken: string,
  request: ApiPerpsBuildDepositRequest,
): Promise<{ error: string } | { submitted: true; completion: Promise<void> }> {
  const amount = readPositiveDecimal(String(request.amount));
  if (!amount || !amount.gt(PERPS_CCTP_FORWARD_FEE_USDC)) return { error: 'PerpsAmountTooSmall' };

  const wallet = await resolvePerpsWallet(accountId, request.address);
  if ('error' in wallet) return wallet;

  const build = await perpsBuildDeposit(request);
  assertPerpsBuildWallet(build, wallet.address);
  if (!build.deposit || !perpsAmountsMatch(build.deposit.amountUsdc, request.amount)) {
    throw new Error('PerpsReviewChanged');
  }

  const signer = await wallet.unlock(enclaveToken);
  if ('error' in signer) return signer;
  const signed = await signPerpsBuild(signer, build, {
    action: false,
    payloads: { spotToPerp: false },
    options: { expectedSpotToPerpAmountUsdc: build.deposit.creditedAmountUsdc },
  });
  const transfer = await buildPerpsCctpDepositTransfer(signer, build.deposit);
  if ('error' in transfer) return transfer;

  const executeRequest = buildPerpsExecuteRequest(request.chain, build, signed);
  const completion = (async () => {
    let depositTxHash: string | undefined;
    const fail = (error: string) => onUpdate?.({
      type: 'perpsExecuteFailed',
      accountId,
      flow: 'deposit',
      ...(depositTxHash !== undefined ? { depositTxHash } : undefined),
      error,
    });

    try {
      const outcome = await executeWithPerpsDeposit(signer, executeRequest, transfer.calls, {
        onDeposit: (hash) => {
          depositTxHash = hash;
          onUpdate?.({ type: 'perpsDepositSubmitted', accountId, flow: 'deposit', depositTxHash: hash });
        },
      });
      if ('error' in outcome) {
        fail(outcome.error);
        return;
      }

      const { depositTxHash: hash, ...result } = outcome;
      if (!isPerpsExecuteSuccess(result)) {
        fail(result.status);
        return;
      }

      onUpdate?.({ type: 'perpsExecuteComplete', accountId, flow: 'deposit', depositTxHash: hash, result });
    } catch (err) {
      logDebugError('perpsDepositMargin', err);
      fail(err instanceof Error ? err.message : String(err));
    }
  })();

  void completion.catch((err) => {
    logDebugError('perpsDepositMargin', err);
  });

  return { submitted: true, completion };
}

/**
 * Send USDC from the HyperCore balance to the account wallet. No position.
 * `/perps/withdraw/build` → sign `sendToEvmWithData` → `/perps/position/execute`.
 */
export async function executePerpsWithdrawMargin(
  accountId: string,
  enclaveToken: string,
  request: ApiPerpsBuildBalanceWithdrawRequest,
  hooks: Pick<PerpsExecutionHooks, 'validateBuild' | 'onSubmitting'> = {},
): Promise<ApiPerpsExecutePositionResult | { error: string }> {
  const amount = readPositiveDecimal(String(request.amount));
  if (!amount || !amount.gt(PERPS_CCTP_FORWARD_FEE_USDC)) return { error: 'PerpsAmountTooSmall' };

  const wallet = await resolvePerpsWallet(accountId, request.address);
  if ('error' in wallet) return wallet;

  const build = await perpsBuildBalanceWithdraw(request, wallet.address);
  hooks.validateBuild?.(build);

  const signer = await wallet.unlock(enclaveToken);
  if ('error' in signer) return signer;
  const signature = await signHyperliquidExchangeBuild(signer, build, { expectedWalletRecipient: signer.address });
  hooks.onSubmitting?.();
  return perpsExecutePosition(buildPerpsExecuteRequest(request.chain, build, { signature }));
}

/**
 * Open a position from the free perps balance without a review. No wallet deposit.
 * `/perps/position/open` → sign leverage and the order → `/perps/position/execute`.
 */
export async function executePerpsOpenFromBalance(
  accountId: string,
  enclaveToken: string,
  request: ApiPerpsOpenPositionRequest,
): Promise<ApiPerpsExecutePositionResult | { error: string }> {
  if (!readPositiveDecimal(String(request.amount)) || !Number.isInteger(request.leverage) || request.leverage < 1) {
    return { error: 'PerpsInvalidAmount' };
  }

  const wallet = await resolvePerpsWallet(accountId, request.address);
  if ('error' in wallet) return wallet;

  const executeRequest = await signPerpsOpenFromBalance(accountId, wallet, enclaveToken, request);
  if ('error' in executeRequest) return executeRequest;
  return perpsExecutePosition(executeRequest);
}

/**
 * Internal reviewed-order path of an open paid from the HyperCore balance: `/perps/position/open` → sign leverage and
 * the order → `/perps/position/execute` with `fundingSource: 'balance'`. Nothing is bridged.
 */
export async function executePerpsOpenPositionFromBalance(
  accountId: string,
  enclaveToken: string,
  request: ApiPerpsOpenPositionRequest,
  hooks: PerpsExecutionHooks,
): Promise<ApiPerpsExecutePositionResult | { error: string }> {
  const wallet = await resolvePerpsWallet(accountId, request.address);
  if ('error' in wallet) return wallet;

  const executeRequest = await signPerpsOpenFromBalance(accountId, wallet, enclaveToken, request, hooks.validateBuild);
  if ('error' in executeRequest) return executeRequest;
  hooks.onSubmitting?.();
  return perpsExecutePosition({ ...executeRequest, fundingSource: 'balance' });
}

/**
 * Builds `/perps/position/open`, checks the build and signs its leverage change and order. A reviewed open checks the
 * order size against its review, which allows the market's lot rounding; otherwise it must match the margin.
 */
async function signPerpsOpenFromBalance(
  accountId: string,
  wallet: PerpsWallet,
  enclaveToken: string,
  request: ApiPerpsOpenPositionRequest,
  validateBuild?: PerpsExecutionHooks['validateBuild'],
): Promise<ApiPerpsExecutePositionRequest | { error: string }> {
  const build = await perpsBuildOpenPosition(request, await fetchPerpsFeeDiscountWallet(accountId));
  assertPerpsBuildWallet(build, wallet.address);
  const order = assertPerpsOpenFromBalanceBuild(request, build);
  if (validateBuild) validateBuild(build);
  else {
    const asset = (await getPerpsAssets()).assetsByChain.hyperliquid?.find(({ id }) => id === request.asset);
    if (!asset) return { error: 'PerpsMarketUnavailable' };
    if (order.assetIndex !== getPerpsWireAssetIndex(asset)) throw new Error('PerpsReviewChanged');
    assertPerpsOpenFromBalanceMargin(request, build, order, asset.szDecimals);
    const liveMid = await readPerpsLiveMid(asset.dex, asset.name);
    if (!liveMid) return { error: 'PerpsMarketUnavailable' };
    assertPerpsOpenFromBalanceMid(request, build, order.price, liveMid);
  }

  const signer = await wallet.unlock(enclaveToken);
  if ('error' in signer) return signer;
  const signed = await signPerpsBuild(signer, build, {
    action: true,
    payloads: { approveBuilderFee: false, updateLeverage: true },
  });
  return buildPerpsExecuteRequest(request.chain, build, signed);
}

/** Withdraw released collateral without placing another close order. */
export async function perpsWithdrawReleasedMargin(
  accountId: string,
  enclaveToken: string,
  withdraw: ApiPerpsWithdrawPermit,
  onSubmitting?: NoneToVoidFunction,
): Promise<ApiPerpsExecuteClosePositionResult> {
  const wallet = await resolvePerpsWallet(accountId);
  if ('error' in wallet) throw new Error('PerpsUnsupportedAccount');
  const signer = await wallet.unlock(enclaveToken);
  if ('error' in signer) throw new Error(signer.error);
  return submitPerpsWithdrawal(signer, 'hyperliquid', withdraw, onSubmitting);
}

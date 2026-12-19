import type { LangCode } from '../../global/types';
import type {
  ApiChain,
  ApiPerpsActivityPageRequest, ApiPerpsAssetWithdrawalStatus, ApiPerpsBuildWithdrawalRequest,
  ApiPerpsEstimatePositionRequest,
  ApiPerpsExecutePositionResult, ApiPerpsGetPositionsResult, ApiPerpsLimits, ApiPerpsListedAsset, ApiPerpsMarketAsset,
  ApiPerpsOpenPositionRequest, ApiPerpsOrderOperation, ApiPerpsPositionSide, ApiPerpsWithdrawPermit,
  ApiPriceHistoryPeriod, OnApiUpdate,
} from '../types';
import type {
  ApiPerpsAccountPosition,
  ApiPerpsActivityHistory,
  ApiPerpsBalanceWithdrawalQuote,
  ApiPerpsDraftRequest,
  ApiPerpsFundingRequirements,
  ApiPerpsLeverageEstimate,
  ApiPerpsMarketSnapshot,
  ApiPerpsOperation,
  ApiPerpsQuote,
  ApiPerpsSnapshot,
  ApiPerpsTradeIntent,
} from '../types/perpsTrading';
import type { PerpsExecutionHooks } from './perps';
import { ApiCommonError } from '../types';

import { ARBITRUM_USDC_MAINNET } from '../../config';
import { Big } from '../../lib/big.js';
import { parseAccountId } from '../../util/account';
import { getChainConfig, getIsSupportedChain } from '../../util/chain';
import { fromDecimal, toDecimal } from '../../util/decimals';
import Deferred from '../../util/Deferred';
import { focusAwareDelay } from '../../util/focusAwareDelay';
import { omitUndefined } from '../../util/iteratees';
import { logDebugError } from '../../util/logs';
import { findNearDepositBalance, resolveNearOriginContract } from '../../util/nearDeposit';
import { buildTokenId } from '../../util/tokenId';
import { getChainByTokenId } from '../../util/tokens';
import withCacheAsync from '../../util/withCacheAsync';
import { chains } from '../chains';
import {
  assertHyperliquidExchangeBuildIntegrity,
  assertHyperliquidWithdrawPermitIntegrity,
} from '../chains/evm/hyperliquidPayloadValidation';
import { fetchStoredAddress } from '../common/accounts';
import { getIsFuturesAvailable } from '../common/cache';
import { createLocalFuturesActivityTracker } from '../common/futuresLocalActivity';
import { readHyperliquidBookPrice, waitForHyperliquidBookPrice } from '../common/hyperliquidBook';
import { readPerpsLiveMid } from '../common/hyperliquidInfo';
import {
  destroyHyperliquidPrices, getPerpsPercentChange24h, initHyperliquidPrices, watchHyperliquidPrices,
  withHyperliquidPrice,
} from '../common/hyperliquidPrices';
import {
  emitOperations, forgetOperationAuthorization, getOperationAuthorization, getOperationStepState, isOperationRunning,
  readLatestOperation, readOperation, removeOperations, requestOperationAuthorization, resumeOperationRun,
  saveOperation, setOperationStep, startOperationRun, startOperationWaiting, stopOperation,
} from '../common/operations';
import {
  getPerpsOrderError,
  isPerpsVenueRejection,
  PERPS_ACTIVITY_STATUS_POLL_INTERVAL_MS,
  PERPS_BALANCE_WITHDRAWAL_ASSET_ID,
  PERPS_CCTP_DEPOSIT_CHAIN,
  PERPS_CCTP_FORWARD_FEE_USDC,
  PERPS_NEAR_INTENTS_EXECUTE_TIMEOUT_MS,
  PERPS_NEAR_INTENTS_ORIGIN_TOLERANCE,
} from '../common/perps';
import { normalizePerpsActivityPage } from '../common/perpsActivities';
import { getPerpsAssetsFetchedAt } from '../common/perpsAssets';
import { buildPerpsMarketCatalogue } from '../common/perpsMarket';
import {
  applyPerpsLeverageChangeDeposit,
  applyPerpsLeverageChangeMargin,
  applyPerpsWorstPrice,
  assertPerpsBalanceCovers,
  getPerpsBalanceDebit,
  getPerpsBalanceFundingRequirements,
  getPerpsBalanceWithdrawalPreview,
  getPerpsBuildSlippage,
  getPerpsFundingRequirements,
  getPerpsMarketTradingAvailability,
  getPerpsOpenInterestUsd,
  getPerpsReceiveEstimate,
  getPerpsWireAssetIndex,
  isPerpsQuoteBuying,
  limitPerpsLeverageChangeDeposit,
  minimumIncreaseCollateral,
  normalizePerpsPosition,
  PERPS_QUOTE_LIFETIME,
  readPerpsSpendableUsdc,
  readPositiveDecimal,
  resolvePerpsDraft,
  resolvePerpsTradeIntent,
  validatePerpsOrderSize,
  validatePerpsReviewedBuild,
} from '../common/perpsPresentation';
import { getPerpsReceiptDetails, getPerpsResultingPositionSize } from '../common/perpsReceipt';
import { balanceRefreshRequests } from '../common/polling/balanceRefresh';
import { periodToMs } from '../common/polling/utils';
import { getTokenById } from '../common/tokens';
import { MINUTE } from '../constants';
import { ApiServerError } from '../errors';
import { getWalletAssetsViaDataSource, isBackendTransportEnabled } from '../transport';
import {
  estimatePerpsDepositFundingGasUsdc,
  executePerpsClosePosition,
  executePerpsDepositMargin,
  executePerpsIncreaseFromNearIntents,
  executePerpsModifyPosition,
  executePerpsOpenFromBalance,
  executePerpsOpenFromNearIntents,
  executePerpsOpenPosition,
  executePerpsOpenPositionFromBalance,
  executePerpsWithdrawMargin,
  fetchPerpsFeeDiscountWallet,
  getPerpsWallet,
  perpsBuildBalanceWithdraw,
  perpsBuildWithdrawal,
  perpsCheckActivityStatus,
  perpsEstimateModifyPosition,
  perpsEstimatePosition,
  perpsGetActivities,
  perpsGetAsset,
  perpsGetAssetChart,
  perpsGetAssets,
  perpsGetPositions,
  perpsWithdrawReleasedMargin,
} from './perps';
import {
  getPerpsAccountSnapshot,
  getPerpsPositionsState,
  initPerpsPositions,
  requestPerpsPositionsRefresh,
} from './perpsPositions';

const quotes = new Map<string, ApiPerpsQuote>();
const balanceAccountIds = new Set<string>();
const operations = new Map<string, ApiPerpsOperation>();
const withdrawalReviews = new Map<string, {
  request: ApiPerpsBuildWithdrawalRequest; withdraw: ApiPerpsWithdrawPermit; expiresAt: number;
}>();
/** The latest balance withdrawal review of each account; preparing another one replaces it. */
const balanceWithdrawalReviews = new Map<string, { quote: ApiPerpsBalanceWithdrawalQuote; sourceDex: unknown }>();
type FundingBalances = { availableUsdc: string; availableEth: string };
const fundingBalances = new Map<string, {
  value?: FundingBalances; pending?: Promise<FundingBalances>; expiresAt: number;
}>();

const getPreviewPositions = withCacheAsync(
  (address: string) => perpsGetPositions({ addressByChain: { hyperliquid: address } }),
  'never',
);
let onUpdate: OnApiUpdate | undefined;

export function initPerpsTrading(update: OnApiUpdate) {
  onUpdate = update;
  initPerpsPositions(update);
  initHyperliquidPrices(update);
}

/** Stops what the SDK runs for no screen once its client is gone */
export function destroyPerpsTrading() {
  destroyHyperliquidPrices();
}

function publishOperation(operation: ApiPerpsOperation) {
  onUpdate?.({ type: 'perpsOperationUpdated', operation: { ...operation } });
}

/** A copy of the record an operation ID already belongs to. Another account's ID is refused. */
function readExistingOperation(accountId: string, operationId: string): ApiPerpsOperation | undefined {
  const operation = operations.get(operationId);

  if (operation && operation.accountId !== accountId) throw new Error('PerpsInvalidOperation');

  return operation && { ...operation };
}

/** Only an order this process is still sending blocks the next one. */
function hasUnresolvedOperation(accountId: string): boolean {
  if (balanceAccountIds.has(accountId)) return true;
  return [...operations.values()].some((operation) => (
    operation.accountId === accountId && operation.state === 'running'
  ));
}

function isRejectedExchangeSignature(operation: ApiPerpsOperation): boolean {
  return (operation.kind === 'close' || operation.kind === 'reduce')
    && operation.stage === 'trade'
    && operation.depositTxHash === undefined
    && operation.orderId === undefined && operation.orderStatus === undefined
    && operation.filledSize === undefined && operation.positionSize === undefined
    && operation.averagePrice === undefined
    && operation.withdrawalAmount === undefined
    && /^\[HL_EXCHANGE_ERROR\] (?:L1 error: )?User or API Wallet 0x[0-9a-fA-F]{40} does not exist\.$/u
      .test(operation.error ?? '');
}

/** The listed market for `assetId`, outside `unavailableDexs`. Throws unless it can be traded. */
function getTradablePerpsAsset<T extends ApiPerpsListedAsset>(
  assets: readonly T[] | undefined, assetId: string, unavailableDexs: readonly string[] = [],
): T {
  const asset = assets?.find((value) => value.id === assetId);
  if (!asset || unavailableDexs.includes(asset.dex)) throw new Error('PerpsMarketUnavailable');
  const availability = getPerpsMarketTradingAvailability(asset);
  if (!availability.isAvailable) throw new Error(availability.reason);
  return asset;
}

/** A quote and its estimate share the book's live mid or a recent catalogue price. */
async function getPerpsQuoteMarket(assetId: string, shouldWaitForBook = false) {
  let catalogue = await perpsGetAssets();
  let asset = getTradablePerpsAsset(catalogue.assetsByChain.hyperliquid, assetId);
  const liveAsset = await readPerpsLiveAsset(asset, shouldWaitForBook);

  // A restored catalogue can outlive the market's one-minute refresh interval.
  if (!liveAsset && Date.now() - getPerpsAssetsFetchedAt(catalogue) >= MINUTE) {
    catalogue = await perpsGetAssets(undefined, { force: true });
    asset = getTradablePerpsAsset(catalogue.assetsByChain.hyperliquid, assetId);
  }

  return { asset: liveAsset ?? asset, limits: catalogue.limitsByChain.hyperliquid };
}

async function readPerpsLiveAsset<T extends ApiPerpsListedAsset>(
  asset: T, shouldWaitForBook = false,
): Promise<T | undefined> {
  const midPx = (shouldWaitForBook
    ? await waitForHyperliquidBookPrice(asset.name, undefined, PERPS_BOOK_WAIT_MS)
    : readHyperliquidBookPrice(asset.name)) ?? await readPerpsLiveMid(asset.dex, asset.name);
  return midPx ? withPerpsMidPx(asset, midPx) : undefined;
}

/** The backend checks a market open against its mark, then against the live mid if the mark lags */
const PERPS_MAX_MARK_DEVIATION = '0.1';

/**
 * Returns the live mid when the price needs a second check. The same bounds apply at Review and execution.
 * A Review that the book cannot fill within them says so, since reviewing again would not help.
 */
async function checkPerpsOpenPrice(
  quote: ApiPerpsQuote, asset: ApiPerpsMarketAsset, errorCode = 'PerpsReviewChanged',
) {
  const price = Big(quote.referencePrice!);
  const mark = Big(asset.context.markPx);
  if (mark.gt(0) && price.div(mark).minus(1).abs().lte(PERPS_MAX_MARK_DEVIATION)) return undefined;

  const mid = await readPerpsLiveMid(asset.dex, asset.name);
  if (!mid || price.div(mid).minus(1).abs().gt(PERPS_MAX_MARK_DEVIATION)) throw new Error(errorCode);
  return mid;
}

async function getPerpsBuildAsset(quote: ApiPerpsQuote, asset: ApiPerpsMarketAsset) {
  if (!quote.worstPrice) return asset;
  if (quote.kind === 'open') {
    const mid = await checkPerpsOpenPrice(quote, asset);
    return mid ? withPerpsMidPx(asset, mid) : await readPerpsLiveAsset(asset) ?? asset;
  }

  // The backend sizes edits at `allMids`
  const mid = await readPerpsLiveMid(asset.dex, asset.name);
  return mid ? withPerpsMidPx(asset, mid) : asset;
}

function withPerpsMidPx<T extends ApiPerpsListedAsset>(asset: T, midPx: string): T {
  return { ...asset, context: { ...asset.context, midPx } };
}

/** The account's open position in `asset`, if any. */
function findPerpsPosition(
  accountId: string, asset: ApiPerpsListedAsset, result: ApiPerpsGetPositionsResult,
): ApiPerpsAccountPosition | undefined {
  const raw = getPerpsPositionsState(result).assetPositions
    .find(({ position }) => position.coin === asset.name)?.position;

  return raw && !Big(raw.szi).eq(0) ? normalizePerpsPosition(accountId, asset, raw) : undefined;
}

const PERPS_QUOTE_TTL_MS = 60_000;
/** How long a quote to sign waits for the first order book of its market before it takes `allMids` */
const PERPS_BOOK_WAIT_MS = 1_500;

/**
 * Quotes an open or an increase that swaps an origin token into a dollar deposit. An open's typed amount is that
 * USDC. An increase adds the typed collateral's growth, and the position keeps its leverage. The dry quote names how
 * much of the origin token buys the credit, which is the margin in full. A non-empty id is kept until confirm.
 */
async function quoteNearIntentsDeposit(
  accountId: string,
  draft: ApiPerpsDraftRequest,
  id: string,
): Promise<ApiPerpsQuote> {
  const deposit = draft.depositFrom;
  if (!deposit || draft.close || draft.leverageOnly) throw new Error('PerpsUnavailable');

  const depositAmount = readPositiveDecimal(draft.amount);

  if (!depositAmount) throw new Error('PerpsInvalidAmount');

  if (!getIsSupportedChain(deposit.blockchain)) throw new Error('PerpsRequiresMultichainWallet');

  if (!Number.isInteger(deposit.decimals) || deposit.decimals < 0 || deposit.decimals > 36) {
    throw new Error('PerpsIncompleteData');
  }

  const chain = deposit.blockchain;
  const contract = resolveNearOriginContract(deposit);

  const { address } = await getPerpsWallet(accountId, true);

  let fromAddress: string;

  try {
    fromAddress = await fetchStoredAddress(accountId, chain);
  } catch {
    throw new Error('PerpsRequiresMultichainWallet');
  }

  const { asset, limits } = await getPerpsQuoteMarket(draft.assetId, Boolean(id));

  const price = Big(asset.context.markPx);

  if (price.lte(0)) throw new Error('PerpsMarketUnavailable');

  // An increase keeps the position's leverage, which may now sit above the market maximum
  if (!Number.isInteger(draft.leverage) || draft.leverage < 1
    || (!draft.editing && draft.leverage > asset.maxLeverage)) {
    throw new Error('PerpsInvalidLeverage');
  }

  const now = Date.now();
  const nearToken = {
    tokenId: deposit.tokenId,
    symbol: deposit.symbol,
    decimals: deposit.decimals,
    blockchain: chain,
    contract,
    amountIn: '0',
    amountOut: '0',
  };

  if (draft.editing) {
    const positions = await perpsGetPositions({ addressByChain: { hyperliquid: address } });

    const position = findPerpsPosition(accountId, asset, positions);

    if (!position) throw new Error('PerpsPositionChanged');
    if (draft.leverage !== position.raw.leverage.value) throw new Error('PerpsChangeLeverageSeparately');

    const added = readNearIncrease(draft, position);

    assertNearIncreaseDeposit(added, position, limits, price, asset.szDecimals);

    const oldSize = Big(position.raw.szi).abs();
    const addedAmount = added.round(6, Big.roundUp);
    const target = Big(position.collateral).plus(added);

    const quote: ApiPerpsQuote = {
      id,
      accountId,
      assetId: asset.id,
      wireAssetIndex: getPerpsWireAssetIndex(asset),
      kind: 'increase',
      side: position.side,
      leverage: position.raw.leverage.value,
      previousLeverage: position.raw.leverage.value,
      isCross: position.raw.leverage.type === 'cross',
      inputAmount: target.round(6, Big.roundDown).toFixed(),
      collateral: position.collateral,
      previousCollateral: position.collateral,
      previousSize: oldSize.toFixed(),
      size: oldSize.toFixed(),
      notional: oldSize.mul(price).toFixed(),
      previousNotional: oldSize.mul(price).toFixed(),
      markPrice: price.toFixed(),
      entryPrice: position.raw.entryPx ?? undefined,
      liquidationPrice: position.raw.liquidationPx ?? undefined,
      paymentAmount: addedAmount.toFixed(),
      bridgeFee: '0',
      funding: 'nearIntents',
      createdAt: now,
      expiresAt: now + PERPS_QUOTE_TTL_MS,
      nearIntents: nearToken,
      increaseFromNearIntents: {
        chain: asset.chain,
        address,
        asset: asset.id,
        depositAmount: addedAmount.toFixed(),
        fundingSource: 'nearIntents',
        from: deposit.tokenId,
        fromAddress,
      },
    };

    applyPerpsWorstPrice(quote, asset, draft.slippage);
    return finishNearIntentsQuote(
      accountId, chain, address, fromAddress, deposit, contract, quote, asset, id, false,
    );
  }

  assertNearOpenDeposit(depositAmount, limits);

  const quote: ApiPerpsQuote = {
    id,
    accountId,
    assetId: asset.id,
    wireAssetIndex: getPerpsWireAssetIndex(asset),
    kind: 'open',
    side: draft.side,
    leverage: draft.leverage,
    isCross: false,
    inputAmount: '0',
    collateral: '0',
    size: '0',
    notional: '0',
    markPrice: price.toFixed(),
    paymentAmount: depositAmount.toFixed(),
    bridgeFee: '0',
    funding: 'nearIntents',
    createdAt: now,
    expiresAt: now + PERPS_QUOTE_TTL_MS,
    nearIntents: nearToken,
    openFromNearIntents: {
      chain: asset.chain,
      address,
      asset: asset.id,
      side: draft.side,
      leverage: draft.leverage,
      isCross: false,
      fundingSource: 'nearIntents',
      depositAmount: depositAmount.toFixed(),
      from: deposit.tokenId,
      fromAddress,
    },
  };

  applyPerpsWorstPrice(quote, asset, draft.slippage);
  return finishNearIntentsQuote(
    accountId, chain, address, fromAddress, deposit, contract, quote, asset, id, true,
  );
}

async function finishNearIntentsQuote(
  accountId: string,
  chain: ApiChain,
  address: string,
  fromAddress: string,
  deposit: NonNullable<ApiPerpsDraftRequest['depositFrom']>,
  contract: string | undefined,
  quote: ApiPerpsQuote,
  asset: ApiPerpsMarketAsset,
  id: string,
  rejectExistingPosition: boolean,
) {
  await estimatePerpsOrder(quote, asset);

  const quoted = quote.nearIntents?.amountIn;

  if (!quoted || !readPositiveDecimal(quoted)) throw new Error('PerpsIncompleteData');

  await assertNearDepositCovers(accountId, chain, fromAddress, deposit, contract, quoted);

  if (id) {
    if (rejectExistingPosition) {
      const positions = await perpsGetPositions({ addressByChain: { hyperliquid: address } });

      if (findPerpsPosition(accountId, asset, positions)) throw new Error('PerpsPositionExists');
    }

    rememberPerpsQuote(quote);
  }

  return quote;
}

/** The dollars an edit adds. A share is of the current collateral, as the bridge increase prices it. */
function readNearIncrease(draft: ApiPerpsDraftRequest, position: ApiPerpsAccountPosition) {
  let target = Big(draft.amount || '0');

  if (draft.fraction !== undefined) {
    if (![5, 25, 50, 100, -5, -25, -50, -100].includes(draft.fraction)) throw new Error('PerpsInvalidAmount');

    target = Big(position.collateral).mul(Big(100).plus(draft.fraction)).div(100);
  }

  const added = target.minus(position.collateral);

  if (!added.gt(0)) throw new Error('PerpsInvalidAmount');

  return added;
}

/**
 * A Near increase adds the typed dollars, so the addition must clear the collateral a bridge increase shows.
 * The bridge grosses that addition up by its forwarding fee before comparing it with `minIncreaseDepositUsdc`.
 * The order that addition buys has the same notional floor as an open.
 */
function assertNearIncreaseDeposit(
  added: Big,
  position: ApiPerpsAccountPosition,
  limits: ApiPerpsLimits,
  price: Big,
  szDecimals: number,
) {
  const collateral = Big(position.collateral);
  const depositMinimum = Big(limits.minIncreaseDepositUsdc).minus(PERPS_CCTP_FORWARD_FEE_USDC);
  const marginFloor = Big(limits.minPositionMarginUsdc);
  const leverage = position.raw.leverage.value;
  const orderNotional = added.mul(leverage).div(price).round(szDecimals, Big.roundDown).mul(price).round(2);
  const depositTooSmall = !added.gt(depositMinimum);
  const marginTooSmall = Big(position.raw.marginUsed).plus(added).lt(marginFloor);
  const orderTooSmall = orderNotional.lt(marginFloor);

  if (!depositTooSmall && !marginTooSmall && !orderTooSmall) return;

  let minimumAmount = collateral.plus(marginFloor).minus(position.raw.marginUsed);
  let isMinimumExclusive = false;
  const shownDeposit = collateral.plus(depositMinimum);

  if (shownDeposit.gte(minimumAmount)) {
    minimumAmount = shownDeposit;
    isMinimumExclusive = true;
  }

  if (orderTooSmall) {
    const orderMinimum = collateral.plus(minimumIncreaseCollateral(price, leverage, szDecimals, marginFloor));

    if (orderMinimum.gte(minimumAmount)) {
      minimumAmount = orderMinimum;
      isMinimumExclusive = false;
    }
  }

  throw Object.assign(new Error('PerpsAmountTooSmall'), {
    minimumAmount: minimumAmount.toFixed(),
    ...(isMinimumExclusive ? { isMinimumExclusive: true } : undefined),
  });
}

/**
 * A Near open posts the typed dollars in full, so it must reach the collateral a bridge open shows. The bridge grosses
 * that collateral up by its forwarding fee before comparing it with `minOpenDepositUsdc`.
 */
function assertNearOpenDeposit(amount: Big, limits: ApiPerpsLimits) {
  const margin = Big(limits.minPositionMarginUsdc);
  const deposit = Big(limits.minOpenDepositUsdc).minus(PERPS_CCTP_FORWARD_FEE_USDC);
  const minimum = deposit.gt(margin) ? deposit : margin;

  if (amount.lt(minimum)) {
    throw Object.assign(new Error('PerpsAmountTooSmall'), { minimumAmount: minimum.toFixed() });
  }
}

/** The wallet must hold the origin amount. The transfer itself still checks the balance when it is signed. */
async function assertNearDepositCovers(
  accountId: string,
  chain: ApiChain,
  fromAddress: string,
  deposit: { tokenId: string; symbol: string; decimals: number },
  contract: string | undefined,
  fromAmount: string,
) {
  const { network } = parseAccountId(accountId);

  const balances = await chains[chain].getWalletAssets(network, fromAddress, () => {});

  const available = findNearDepositBalance(balances, { tokenId: deposit.tokenId, blockchain: chain, contract });
  const required = fromDecimal(fromAmount, deposit.decimals);

  if (available >= required) return;

  throw Object.assign(new Error('PerpsInsufficientDeposit'), {
    requiredBalance: fromAmount,
    availableBalance: toDecimal(available, deposit.decimals),
    symbol: deposit.symbol,
  });
}

function rememberPerpsQuote(quote: ApiPerpsQuote) {
  for (const [storedId, stored] of quotes) {
    if (stored.expiresAt < Date.now()) quotes.delete(storedId);
  }
  while (quotes.size >= 128) quotes.delete(quotes.keys().next().value!);

  quotes.set(quote.id, quote);
}

function applyNearIntentsMargin(
  quote: ApiPerpsQuote,
  estimate: { nearIntents?: { amountIn: string; amountOut: string } },
) {
  if (quote.funding !== 'nearIntents') return;

  const margin = estimate.nearIntents && readPositiveDecimal(estimate.nearIntents.amountOut);
  const paid = estimate.nearIntents && readPositiveDecimal(estimate.nearIntents.amountIn);

  if (!margin || !paid || !quote.nearIntents) throw new Error('PerpsIncompleteData');

  const amountOut = margin.toFixed();
  const total = quote.kind === 'increase' && quote.previousCollateral
    ? Big(quote.previousCollateral).plus(amountOut).toFixed()
    : amountOut;
  quote.paymentAmount = amountOut;
  quote.collateral = total;
  quote.inputAmount = total;
  quote.bridgeFee = '0';
  quote.nearIntents.amountOut = amountOut;
  // The most of the token the order takes: the build's live quote may name more than this dry one
  quote.nearIntents.amountIn = paid.mul(Big(1).plus(PERPS_NEAR_INTENTS_ORIGIN_TOLERANCE))
    .round(quote.nearIntents.decimals, Big.roundDown).toFixed();
}

/** Fetch the selected leverage only; clients debounce selection changes. A draft without an amount prices nothing. */
export async function perpsGetLeverageEstimate(
  accountId: string, draft: ApiPerpsDraftRequest,
): Promise<ApiPerpsLeverageEstimate> {
  if (!draft.leverageOnly && (!draft.amount || !Big(draft.amount).gt(0))) {
    return { leverage: draft.leverage };
  }

  if (draft.depositFrom) {
    const quote = await quoteNearIntentsDeposit(accountId, draft, '');

    return { leverage: draft.leverage, liquidationPrice: quote.estimatedLiquidationPrice };
  }

  if (!draft.editing && draft.fraction === undefined && !draft.reset && !draft.close) {
    const { address } = await getPerpsWallet(accountId, true);
    const { asset } = await getPerpsQuoteMarket(draft.assetId);

    const fromBalance = draft.funding === 'balance';
    // A deposit's credit after the bridge fee is the margin; an open paid from the balance posts the whole amount.
    const estimate = await perpsEstimatePosition({
      chain: asset.chain, address, asset: asset.id, side: draft.side,
      price: asset.context.midPx ?? asset.context.markPx,
      depositAmount: Big(draft.amount).plus(fromBalance ? 0 : PERPS_CCTP_FORWARD_FEE_USDC).round(6, Big.roundUp)
        .toFixed(),
      leverage: draft.leverage, isCross: false,
      ...(fromBalance ? { fundingSource: 'balance' as const } : undefined),
    });

    if ('error' in estimate) throw new Error(estimate.error);

    return { leverage: draft.leverage, liquidationPrice: positiveLiquidationPrice(estimate.liquidationPrice) };
  }
  const quote = await perpsPreviewOrder(accountId, draft);

  return { leverage: quote.leverage,
    liquidationPrice: quote.kind === 'unchanged' ? quote.liquidationPrice : quote.estimatedLiquidationPrice };
}

function positiveLiquidationPrice(price?: string): string | undefined {
  return price !== undefined && Big(price).gt(0) ? price : undefined;
}

export function perpsGetReceiptDetails(input: Parameters<typeof getPerpsReceiptDetails>[0]) {
  return getPerpsReceiptDetails(input);
}

function enrichAsset(catalogueAsset: ApiPerpsMarketAsset): ApiPerpsMarketAsset {
  const asset = withHyperliquidPrice(catalogueAsset);
  return { ...asset, tradingAvailability: getPerpsMarketTradingAvailability(asset), context: {
    ...asset.context,
    percentChange24h: getPerpsPercentChange24h(asset.context),
    fundingPercent: asset.context.funding ? Big(asset.context.funding).mul(100).toFixed() : undefined,
    fundingIntervalHours: asset.context.funding !== undefined ? 1 : undefined,
    openInterestUsd: getPerpsOpenInterestUsd(asset),
  } };
}

/**
 * Streams the prices of every market while they are on screen. Each change arrives as `updatePerpsPrices`, and market
 * snapshots read meanwhile already have the streamed prices.
 */
export function perpsWatchPrices(isWatching: boolean) {
  return watchHyperliquidPrices(isWatching);
}

export async function perpsGetMarketSnapshot(
  langCode?: LangCode, options?: { force?: boolean },
): Promise<ApiPerpsMarketSnapshot> {
  const response = await perpsGetAssets(langCode, options);
  const catalogue = buildPerpsMarketCatalogue(response);
  const assets = catalogue.assets.map(enrichAsset);

  return {
    assets,
    limits: response.limitsByChain.hyperliquid,
    marketSections: catalogue.sections.map((section) => ({
      ...section,
      assets: section.assets.map((asset) => assets.find((value) => value.id === asset.id)!),
    })),
    assetsFetchedAt: getPerpsAssetsFetchedAt(response, langCode),
    onboarding: response.onboarding,
  };
}

/** The account snapshot with the market catalogue it was resolved against; the two are read in parallel. */
export async function perpsGetSnapshot(
  accountId: string, langCode?: LangCode, options?: { forceAssets?: boolean; positionSource?: 'public' },
): Promise<ApiPerpsSnapshot> {
  let market: ApiPerpsMarketSnapshot | undefined;
  const account = await getPerpsAccountSnapshot(accountId, async () => {
    market = await perpsGetMarketSnapshot(langCode, options?.forceAssets ? { force: true } : undefined);
    return market.assets;
  }, options?.positionSource);
  return { ...market!, ...account };
}

/** Orders use the freshly fetched catalogue as their fallback when the book and `allMids` are unavailable */
async function getPerpsOrderSnapshot(accountId: string, positionSource?: 'public') {
  const catalogue = perpsGetAssets(undefined, { force: true });
  const [response, account] = await Promise.all([
    catalogue,
    getPerpsAccountSnapshot(accountId, async () => (await catalogue).assetsByChain.hyperliquid ?? [], positionSource),
  ]);
  return { ...account, assets: response.assetsByChain.hyperliquid ?? [], limits: response.limitsByChain.hyperliquid };
}

export async function perpsGetCandles(assetId: string, period: ApiPriceHistoryPeriod): Promise<number[][]> {
  if (!['1D', '7D', '1M', '3M', '1Y', 'ALL'].includes(period)) throw new Error('PerpsMarketUnavailable');

  const points = await perpsGetAssetChart({ chain: 'hyperliquid', asset: assetId, period });

  if (!Array.isArray(points) || points.some((point) => !Array.isArray(point) || point.length !== 2
    || !point.every(Number.isFinite) || point[0] <= 0 || point[1] <= 0)
  ) {
    throw new Error('PerpsIncompleteData');
  }
  return points;
}

/** `source: 'public'` reads Hyperliquid's own API, for a fill that must be current: our stored history may lag it */
export async function perpsGetActivityHistory(
  accountId: string, page: ApiPerpsActivityPageRequest = {}, source?: 'public',
): Promise<ApiPerpsActivityHistory> {
  const { address } = await getPerpsWallet(accountId);
  const response = await perpsGetActivities({ ...page, addressByChain: { hyperliquid: address } }, source);

  const snapshot = response.activitiesByChain.hyperliquid;

  if (!snapshot) throw new Error('PerpsIncompleteData');

  return normalizePerpsActivityPage(snapshot, address);
}

export async function perpsGetAssetDetail(
  accountId: string, assetId: string, page: ApiPerpsActivityPageRequest = {}, langCode?: LangCode,
) {
  const { address } = await getPerpsWallet(accountId);
  const detail = await perpsGetAsset({ ...page, chain: 'hyperliquid', address, asset: assetId, langCode });
  if (detail.asset?.id !== assetId) throw new Error('PerpsIncompleteData');

  return { asset: enrichAsset(detail.asset), history: normalizePerpsActivityPage(detail, address) };
}

function estimateRequest(quote: ApiPerpsQuote): ApiPerpsEstimatePositionRequest {
  if (quote.increaseFromNearIntents) {
    const { chain, address, asset, from, depositAmount, fromAddress } = quote.increaseFromNearIntents;

    return {
      chain, address, asset, leverage: quote.leverage,
      fundingSource: 'nearIntents', from, depositAmount, fromAddress,
    };
  }

  if (quote.openFromNearIntents) {
    const {
      chain, address, asset, side, leverage, isCross, from, depositAmount, fromAddress,
    } = quote.openFromNearIntents;

    return {
      chain, address, asset, side, leverage, isCross,
      fundingSource: 'nearIntents', from, depositAmount, fromAddress,
    };
  }

  if (quote.openFromBalance) {
    const { chain, address, asset, side, amount, leverage, isCross } = quote.openFromBalance;
    return { chain, address, asset, side, depositAmount: amount, leverage, isCross, fundingSource: 'balance' };
  }

  if (quote.open) {
    const { chain, address, asset, side, depositAmount, leverage, isCross } = quote.open;
    return { chain, address, asset, side, depositAmount, leverage, isCross };
  }

  if (quote.modify) {
    const { chain, address, asset, depositAmount, leverage, reduceOnly, fundingSource } = quote.modify;
    return { chain, address, asset, depositAmount, leverage, reduceOnly, fundingSource };
  }

  const { chain, address, asset } = quote.close!;

  return { chain, address, asset, close: true };
}

async function readFundingBalances(accountId: string, address: string, allowCache = true): Promise<FundingBalances> {
  const key = `${accountId}/${address.toLowerCase()}`;
  const cached = fundingBalances.get(key);

  if (allowCache) {
    if (cached?.pending) return cached.pending;
    if (cached?.value && cached.expiresAt > Date.now()) return cached.value;
  }

  const entry: { value?: FundingBalances; pending?: Promise<FundingBalances>; expiresAt: number } = {
    expiresAt: Date.now() + 30_000,
  };
  const pending = getWalletAssetsViaDataSource('mainnet', 'arbitrum', address, () => {}).then((balances) => {
    const nativeToken = getChainConfig('arbitrum').nativeToken;
    const value = {
      availableUsdc: toDecimal(balances[ARBITRUM_USDC_MAINNET.tokenId] ?? 0n, ARBITRUM_USDC_MAINNET.decimals),
      availableEth: toDecimal(balances[nativeToken.tokenId] ?? 0n, nativeToken.decimals),
    };

    entry.value = value;
    entry.pending = undefined;

    return value;
  }, (error: unknown) => {
    if (fundingBalances.get(key) === entry) fundingBalances.delete(key);

    throw error;
  });
  entry.pending = pending;
  fundingBalances.set(key, entry);

  while (fundingBalances.size > 64) fundingBalances.delete(fundingBalances.keys().next().value!);

  return pending;
}

type PerpsNativeFee = { eth: string; usd?: string };

type PerpsDepositGas = {
  requiredGasUsdc?: string;
  nativeFee?: PerpsNativeFee;
};

async function readPerpsDepositGasUsdc(
  accountId: string,
  address: string,
  paymentUsdc: string,
): Promise<string> {
  if (!Big(paymentUsdc).gt(0)) {
    return '0';
  }

  return estimatePerpsDepositFundingGasUsdc(accountId, address, paymentUsdc);
}

/** ETH and USD estimates of a deposit's network fee, or nothing while fee data is unavailable. */
async function estimatePerpsNetworkFee(accountId: string, address: string): Promise<PerpsNativeFee | undefined> {
  try {
    const { network } = parseAccountId(accountId);
    const { nativeToken } = getChainConfig(PERPS_CCTP_DEPOSIT_CHAIN);

    const eth = toDecimal(
      await chains[PERPS_CCTP_DEPOSIT_CHAIN].estimatePerpsDepositNetworkFee(network, address),
      nativeToken.decimals,
    );
    const priceUsd = getTokenById(nativeToken.tokenId)?.priceUsd;
    return { eth, usd: priceUsd ? Big(eth).mul(priceUsd).round(6, Big.roundUp).toFixed() : undefined };
  } catch (err) {
    logDebugError('estimatePerpsNetworkFee', err);

    return undefined;
  }
}

/** Starts the network-fee estimate of a wallet open or increase, which always deposits, alongside its estimate. */
function startPerpsNetworkFee(quote: ApiPerpsQuote, address: string) {
  const isBridgeDepositOperation = quote.funding !== 'balance'
    && quote.funding !== 'nearIntents'
    && (quote.kind === 'open' || quote.kind === 'increase');

  return isBridgeDepositOperation
    ? estimatePerpsNetworkFee(quote.accountId, address)
    : undefined;
}

/**
 * ETH gas when the wallet covers the estimated userOp. Otherwise the paymaster cost in USDC.
 * `started` is an estimate already in flight; a settled `undefined` means that estimate failed.
 */
async function resolvePerpsDepositGas(
  accountId: string,
  address: string,
  availableEth: string,
  paymentUsdc: string,
  started?: Promise<PerpsNativeFee | undefined>,
): Promise<PerpsDepositGas> {
  if (!Big(paymentUsdc).gt(0)) return {};

  const nativeFee = await (started ?? estimatePerpsNetworkFee(accountId, address));

  if (nativeFee && Big(availableEth).gte(nativeFee.eth)) {
    return { nativeFee };
  }

  return { requiredGasUsdc: await readPerpsDepositGasUsdc(accountId, address, paymentUsdc) };
}

function applyPerpsDepositGas(quote: ApiPerpsQuote, gas: PerpsDepositGas) {
  if (gas.requiredGasUsdc !== undefined) {
    quote.estimatedNetworkFeeUsdc = gas.requiredGasUsdc;
    return;
  }
  if (!gas.nativeFee) return;

  quote.estimatedNetworkFeeEth = gas.nativeFee.eth;
  if (gas.nativeFee.usd !== undefined) quote.estimatedNetworkFeeUsd = gas.nativeFee.usd;
}

async function attachPerpsFundingRequirements(
  accountId: string,
  address: string,
  params: Parameters<typeof getPerpsFundingRequirements>[0],
  paymentUsdc: string,
): Promise<ApiPerpsFundingRequirements> {
  const gas = await resolvePerpsDepositGas(accountId, address, params.availableEth, paymentUsdc);

  return getPerpsFundingRequirements({ ...params, ...gas });
}

export async function perpsGetFundingRequirements(
  accountId: string, draft: ApiPerpsDraftRequest,
): Promise<ApiPerpsFundingRequirements> {
  if (draft.depositFrom) {
    return {
      requiredUsdc: '0',
      requiredBridgeFeeUsdc: '0',
      requiredGasUsdc: '0',
      requiredEth: '0',
      requiredEthUsd: '0',
      usdcBalance: '0',
      ethBalance: '0',
      needsUsdc: false,
      needsEth: false,
    };
  }

  const { address } = await getPerpsWallet(accountId, true);

  if (draft.funding === 'balance') {
    const [response, positions] = await Promise.all([
      perpsGetAssets(), perpsGetPositions({ addressByChain: { hyperliquid: address } }),
    ]);

    const asset = getTradablePerpsAsset(response.assetsByChain.hyperliquid, draft.assetId);

    if (draft.editing && !findPerpsPosition(accountId, asset, positions)) {
      throw new Error('PerpsPositionChanged');
    }

    const spendableUsdc = readPerpsSpendableUsdc(getPerpsPositionsState(positions).spendableUsdcByDex, asset.dex);

    return buildFundingRequirements({ asset, draft, depositLimits: response.limitsByChain.hyperliquid, spendableUsdc });
  }

  const [response, balances] = await Promise.all([
    perpsGetAssets(), readFundingBalances(accountId, address, false),
  ]);

  const asset = getTradablePerpsAsset(response.assetsByChain.hyperliquid, draft.assetId);

  const position = draft.editing
    ? findPerpsPosition(accountId, asset, await perpsGetPositions({ addressByChain: { hyperliquid: address } }))
    : undefined;

  const depositLimits = response.limitsByChain.hyperliquid;
  let leverageDepositAmount: string | undefined;

  if (position && draft.editing && draft.leverage !== position.raw.leverage.value
    && (draft.leverageOnly || Big(draft.amount || '0').eq(position.collateral))) {
    const estimate = await perpsEstimateModifyPosition({
      chain: asset.chain, address, asset: asset.id, leverage: draft.leverage,
    });

    if ('error' in estimate) throw new Error(estimate.error);

    leverageDepositAmount = estimate.depositAmount;
  }
  const paymentUsdc = getPerpsFundingRequirements({
    asset, draft, position, depositLimits, leverageDepositAmount,
    ...balances,
  }).requiredUsdc;

  return attachPerpsFundingRequirements(accountId, address, {
    asset, draft, position, depositLimits, leverageDepositAmount,
    ...balances,
  }, paymentUsdc);
}

/**
 * What a draft requires from its source: the book's `spendableUsdc` when given, otherwise the wallet's `balances`.
 */
function buildFundingRequirements({ spendableUsdc, balances, ...params }: {
  asset: ApiPerpsMarketAsset;
  draft: ApiPerpsDraftRequest;
  position?: ApiPerpsAccountPosition;
  depositLimits: ApiPerpsLimits;
  spendableUsdc?: string;
  balances?: FundingBalances;
  leverageDepositAmount?: string;
}): ApiPerpsFundingRequirements {
  if (spendableUsdc !== undefined) {
    return getPerpsBalanceFundingRequirements(params.asset, params.draft.leverage, spendableUsdc);
  }

  return getPerpsFundingRequirements({
    ...params,
    ...balances!,
  });
}

/**
 * Quotes a leverage change and returns what it needs before its review adds headroom. `availableUsdc` is what the
 * funding source holds. Without it (display previews), a deposit is not checked against it.
 * Not used for now.
 */
async function estimatePerpsLeverageChange(
  quote: ApiPerpsQuote, asset: ApiPerpsMarketAsset, availableUsdc?: string,
): Promise<string> {
  const fromBalance = quote.funding === 'balance';

  const modifyEstimate = await perpsEstimateModifyPosition({
    chain: asset.chain, address: quote.modify!.address, asset: asset.id, leverage: quote.leverage,
    ...(fromBalance ? { fundingSource: 'balance' as const } : undefined),
  });

  if ('error' in modifyEstimate) throw new Error(modifyEstimate.error);

  const needed = fromBalance ? modifyEstimate.marginAmount : modifyEstimate.depositAmount;

  if (typeof needed !== 'string') throw new Error('PerpsIncompleteData');

  if (fromBalance) {
    applyPerpsLeverageChangeMargin(quote, needed, availableUsdc);
  } else {
    applyPerpsLeverageChangeDeposit(quote, needed, availableUsdc);
  }
  quote.estimatedFees = modifyEstimate.estimatedFees;

  return needed;
}

async function estimatePerpsOrder(quote: ApiPerpsQuote, asset: ApiPerpsMarketAsset): Promise<void> {
  if (quote.kind === 'unchanged') return;

  const request = quote.kind === 'leverage'
    ? { ...estimateRequest(quote), depositAmount: undefined }
    : estimateRequest(quote);

  // All open paths reach the estimate with their final payment, including any gasless reserve
  const isBuying = isPerpsQuoteBuying(quote);
  let bookSize: Big | undefined;
  if (quote.kind === 'open') {
    const notional = Big(quote.paymentAmount).minus(quote.bridgeFee).mul(quote.leverage);
    const bookPrice = readHyperliquidBookPrice(asset.name, {
      isBuying, notional: notional.toFixed(), szDecimals: asset.szDecimals,
    });
    if (bookPrice) {
      applyPerpsWorstPrice(quote, withPerpsMidPx(asset, bookPrice), quote.slippage);
      bookSize = notional.div(bookPrice).round(asset.szDecimals, Big.roundDown);
    }
    await checkPerpsOpenPrice(quote, asset, 'Insufficient liquidity');
  } else if (quote.kind === 'close') {
    const price = readHyperliquidBookPrice(asset.name, { isBuying, size: quote.previousSize! });
    if (price) applyPerpsWorstPrice(quote, withPerpsMidPx(asset, price), quote.slippage);
  }

  request.price = quote.referencePrice ?? asset.context.midPx ?? asset.context.markPx;
  const feeDiscountWallet = await fetchPerpsFeeDiscountWallet(quote.accountId);
  const estimate = await perpsEstimatePosition({
    ...request,
    feeDiscountAddress: feeDiscountWallet?.address,
    feeDiscountAuthToken: feeDiscountWallet?.authToken,
  }).catch((error: unknown) => {
    if (quote.kind === 'close') return undefined;
    throw error;
  });

  // A full-close estimate is informational: an unavailable estimate does not prevent exiting a position.
  if (!estimate) return;

  if ('error' in estimate) {
    if (quote.kind === 'close') return;
    throw new Error(estimate.error);
  }

  applyNearIntentsMargin(quote, estimate);

  if (quote.kind !== 'leverage') {
    quote.estimatedFees = estimate.estimatedFees;
    quote.builderFee = estimate.builderFee;
  }
  if (quote.kind === 'open') quote.switchesToUnified = estimate.switchesToUnified;

  const size = Big(estimate.size);

  validatePerpsOrderSize(quote, asset, estimate.size);
  if (quote.kind === 'increase' || quote.kind === 'reduce') {
    const price = readHyperliquidBookPrice(asset.name, { isBuying, size: estimate.size });
    if (price) applyPerpsWorstPrice(quote, withPerpsMidPx(asset, price), quote.slippage);
  } else if (bookSize && !size.eq(bookSize)) {
    // The book may have moved during the estimate. Only a fill beyond the reviewed limit invalidates it.
    const price = readHyperliquidBookPrice(asset.name, { isBuying, size: estimate.size });
    if (price && (isBuying ? Big(price).gt(quote.worstPrice!) : Big(price).lt(quote.worstPrice!))) {
      throw new Error('PerpsReviewChanged');
    }
  }
  if (quote.kind === 'close') {
    quote.estimatedReceiveAmount = getPerpsReceiveEstimate(quote);
    return;
  }

  if (quote.kind === 'leverage') {
    if (!size.eq(quote.previousSize!)) throw new Error('PerpsPositionChanged');
  } else {
    quote.orderSize = size.toFixed();
    const previousSize = Big(quote.previousSize ?? 0);
    const totalSize = quote.kind === 'reduce' ? previousSize.minus(size) : previousSize.plus(size);

    if (totalSize.lte(0)) throw new Error('PerpsPositionChanged');

    quote.size = totalSize.toFixed();
    // The estimate prices the order where its build will; the catalogue mark can lag that price.
    const orderValue = Big(estimate.orderValue);
    const price = orderValue.gt(0) ? orderValue.div(size) : Big(quote.markPrice);
    quote.notional = quote.kind === 'open' ? estimate.orderValue : totalSize.mul(price).round(6).toFixed();
    applyPerpsMarginEstimate(quote, estimate.marginRequired);
    quote.estimatedReceiveAmount = getPerpsReceiveEstimate(quote);
  }
  quote.estimatedLiquidationPrice = positiveLiquidationPrice(estimate.liquidationPrice);
}

/**
 * An order that deposits posts `marginRequired` of the credited USDC as margin. The rest of the credit, less the
 * estimated trading fees, stays free on Hyperliquid. Unknown inputs leave the estimates unset, and an order paid from
 * the balance deposits nothing to leave free.
 */
function applyPerpsMarginEstimate(quote: ApiPerpsQuote, marginRequired: string) {
  if (quote.kind !== 'open' && quote.kind !== 'increase') return;

  const margin = Big(marginRequired);

  if (!margin.gt(0)) return;

  quote.estimatedCollateral = margin.plus(quote.previousCollateral ?? 0).toFixed();
  const trading = quote.estimatedFees?.trading;

  if (trading === undefined || quote.funding === 'balance' || quote.funding === 'nearIntents') return;

  const remaining = Big(quote.paymentAmount).minus(quote.bridgeFee).minus(margin).minus(trading);

  if (remaining.gte(0)) quote.estimatedRemainingCollateral = remaining.round(6, Big.roundDown).toFixed();
}

/**
 * Prices a resolved quote and sets what it requires from its source. A quote paid from the balance must fit the book's
 * spendable USDC. Any other quote reads `readBalances`, limits a leverage deposit to what the wallet holds, and pays
 * the deposit gas in ETH when that balance covers it, otherwise in USDC.
 */
async function applyPerpsQuoteFunding(
  quote: ApiPerpsQuote,
  { address, availableUsdc, spendableUsdc, ...params }: {
    address: string;
    asset: ApiPerpsMarketAsset;
    draft: ApiPerpsDraftRequest;
    position?: ApiPerpsAccountPosition;
    depositLimits: ApiPerpsLimits;
    availableUsdc?: string;
    spendableUsdc?: string;
  },
  readBalances: () => MaybePromise<FundingBalances>,
) {
  const nativeFeeEstimate = startPerpsNetworkFee(quote, address);

  const leverageNeed = quote.kind === 'leverage'
    ? await estimatePerpsLeverageChange(quote, params.asset, availableUsdc ?? spendableUsdc)
    : undefined;

  if (spendableUsdc !== undefined) {
    await estimatePerpsOrder(quote, params.asset);
    assertPerpsBalanceCovers(quote, params.asset, spendableUsdc);
    quote.estimatedBalanceCharge = getPerpsBalanceDebit(quote);

    quote.fundingRequirements = buildFundingRequirements({ ...params, spendableUsdc });

    return;
  }
  // A wallet fraction may shrink after the gasless reserve is known, so its order waits until then
  const isWalletFraction = params.draft.fraction !== undefined && !params.draft.editing;

  if (!isWalletFraction) {
    await estimatePerpsOrder(quote, params.asset);
  }
  const balances = await readBalances();

  if (leverageNeed !== undefined && availableUsdc === undefined) {
    limitPerpsLeverageChangeDeposit(quote, leverageNeed, balances.availableUsdc);
  }

  const gas = await resolvePerpsDepositGas(
    quote.accountId,
    address,
    balances.availableEth,
    // The whole wallet is the most a fraction can deposit; its paymaster quote sizes that upper bound
    isWalletFraction ? balances.availableUsdc : quote.paymentAmount,
    nativeFeeEstimate,
  );

  if (isWalletFraction && gas.requiredGasUsdc !== undefined && Big(gas.requiredGasUsdc).gt(0)) {
    Object.assign(quote, resolvePerpsDraft({
      accountId: quote.accountId,
      address,
      asset: params.asset,
      draft: params.draft,
      position: params.position,
      availableUsdc: balances.availableUsdc,
      reservedUsdc: gas.requiredGasUsdc,
      depositLimits: params.depositLimits,
      now: quote.createdAt,
      id: quote.id,
    }));
  }

  if (isWalletFraction) {
    await estimatePerpsOrder(quote, params.asset);
  }

  applyPerpsDepositGas(quote, gas);
  quote.fundingRequirements = getPerpsFundingRequirements({
    ...params,
    ...balances,
    ...gas,
    leverageDepositAmount: leverageNeed,
  });
}

/** Display estimate only. Review preparation refreshes funds and creates the executable quote. */
export async function perpsPreviewOrder(
  accountId: string, request: ApiPerpsDraftRequest | ApiPerpsTradeIntent,
): Promise<ApiPerpsQuote> {
  if (!('kind' in request) && request.depositFrom) {
    return quoteNearIntentsDeposit(accountId, request, '');
  }

  const { address } = await getPerpsWallet(accountId, true);
  const { asset, limits: depositLimits } = await getPerpsQuoteMarket(request.assetId);
  const isEditing = 'kind' in request ? request.kind !== 'open' : request.editing;
  const fromBalance = !('kind' in request) && request.funding === 'balance';

  // The positions read also carries the spendable USDC a balance draft is checked against.
  const positions = isEditing || fromBalance ? await getPreviewPositions(address) : undefined;
  const position = isEditing ? findPerpsPosition(accountId, asset, positions!) : undefined;

  const draft = resolvePerpsTradeIntent(request, position);

  const spendableUsdc = fromBalance
    ? readPerpsSpendableUsdc(getPerpsPositionsState(positions!).spendableUsdcByDex, asset.dex)
    : undefined;

  // A display preview checks the wallet balance only to size a wallet fraction; Review checks it in full.
  const walletFraction = !fromBalance && draft.fraction !== undefined && !draft.editing;

  const fractionBalances = walletFraction ? await readFundingBalances(accountId, address, false) : undefined;

  const availableUsdc = fractionBalances?.availableUsdc;
  const params = { address, asset, draft, position, depositLimits, availableUsdc, spendableUsdc };
  const quote = resolvePerpsDraft({
    ...params,
    accountId,
    requestedKind: 'kind' in request ? request.kind : undefined,
    now: Date.now(),
    id: '',
  });
  await applyPerpsQuoteFunding(quote, params, () => fractionBalances ?? (Big(quote.paymentAmount).gt(0)
    ? readFundingBalances(accountId, address) : { availableUsdc: '0', availableEth: '0' }));

  return quote;
}

export async function perpsPrepareOrder(
  accountId: string,
  request: ApiPerpsDraftRequest | ApiPerpsTradeIntent,
): Promise<ApiPerpsQuote> {
  if (!('kind' in request) && request.depositFrom) {
    return quoteNearIntentsDeposit(accountId, request, crypto.randomUUID());
  }

  const { address } = await getPerpsWallet(accountId, true);
  const snapshot = await getPerpsOrderSnapshot(accountId);

  const listedAsset = getTradablePerpsAsset(snapshot.assets, request.assetId, snapshot.unavailableDexs);
  const asset = await readPerpsLiveAsset(listedAsset, true) ?? listedAsset;
  // A balance draft takes its margin from the book's spendable USDC and reads no wallet balance.
  const spendableUsdc = !('kind' in request) && request.funding === 'balance'
    ? readPerpsSpendableUsdc(snapshot.spendableUsdcByDex, asset.dex)
    : undefined;

  const balances = spendableUsdc === undefined ? await readFundingBalances(accountId, address, false) : undefined;

  const position = snapshot.positions.find((p) => p.assetId === request.assetId);
  const draft = resolvePerpsTradeIntent(request, position);
  const depositLimits = snapshot.limits;
  const availableUsdc = balances?.availableUsdc;
  const params = { address, asset, draft, position, depositLimits, availableUsdc, spendableUsdc };

  const quote = resolvePerpsDraft({
    ...params,
    accountId,
    requestedKind: 'kind' in request ? request.kind : undefined,
    now: Date.now(),
    id: crypto.randomUUID(),
  });

  await applyPerpsQuoteFunding(quote, params, () => balances!);
  if (quote.fundingRequirements!.needsUsdc) throw new Error('PerpsInsufficientUsdc');

  for (const [id, q] of quotes) if (q.expiresAt < Date.now()) quotes.delete(id);

  while (quotes.size >= 128) quotes.delete(quotes.keys().next().value!);

  quotes.set(quote.id, quote);

  return quote;
}

export async function perpsExecuteReviewedOrder(
  accountId: string,
  enclaveToken: string,
  quoteId: string,
  operationId: string,
): Promise<ApiPerpsOperation> {
  const existing = readExistingOperation(accountId, operationId);

  if (existing) return existing;

  const quote = quotes.get(quoteId);

  if (!quote || quote.accountId !== accountId || quote.expiresAt < Date.now()) {
    throw new Error('PerpsQuoteExpired');
  }

  if (quote.kind === 'unchanged') throw new Error('PerpsUnchanged');
  if (hasUnresolvedOperation(accountId)) throw new Error('PerpsOperationPending');

  const { address } = await getPerpsWallet(accountId, true);
  // Recheck after wallet resolution: another account may have claimed this operation ID.
  const concurrent = readExistingOperation(accountId, operationId);

  if (concurrent) return concurrent;
  if (!getIsFuturesAvailable()) throw new Error('PerpsUnsupportedAccount');
  // Another confirmation can have started while resolving the wallet.
  if (hasUnresolvedOperation(accountId) || !quotes.has(quoteId)) throw new Error('PerpsOperationPending');

  const operation: ApiPerpsOperation = {
    id: operationId,
    accountId,
    assetId: quote.assetId,
    kind: quote.kind,
    state: 'running',
    stage: 'preparing',
    createdAt: Date.now(),
    withdrawalRequestedAmount: quote.kind === 'reduce' && quote.modify?.depositAmount !== undefined
      ? String(quote.modify.depositAmount)
      : undefined,
  };
  operations.set(operationId, operation);
  quotes.delete(quoteId);

  const depositsFromWallet = quote.funding === 'nearIntents'
    || (quote.funding !== 'balance' && Big(quote.paymentAmount).gt(0));
  let started = false;
  // The order sent nothing: the SDK refused its deposit or the venue rejected it
  let isRefused = false;
  let withdrawal: PerpsWithdrawalResult | undefined;
  const draftRecord = makePerpsOrderRecord(operation, quote, address, depositsFromWallet);
  // Set once stored, right before the order signs
  let record: PerpsOrderRecord | undefined;
  const settled = new Deferred<PerpsOrderRecord>();
  const updateRecord = (update: (current: PerpsOrderRecord) => PerpsOrderRecord) => {
    if (record) record = savePerpsOrderRecord(update(record));
  };

  // The row of the operation in the wallet feed, shown from the moment the wallet's money moves. The backend
  // transport pushes the journal row that replaces it; without that transport nothing would, so none is shown.
  const localActivity = createLocalFuturesActivityTracker({
    quote,
    getIsEnabled: isBackendTransportEnabled,
    show: (activity) => onUpdate?.({ type: 'newLocalActivities', accountId, activities: [activity] }),
  });

  try {
    const snapshot = await getPerpsOrderSnapshot(accountId, 'public');

    const asset = snapshot.assets.find((a) => a.id === quote.assetId);
    const position = snapshot.positions.find((p) => p.assetId === quote.assetId);

    if (
      !asset
      || snapshot.unavailableDexs.includes(asset.dex)
      || quote.expiresAt < Date.now()
      || (quote.kind === 'open'
        ? !!position
        : !position || Big(position.raw.szi).abs().toFixed() !== quote.previousSize)
      || (position && (position.side !== quote.side
        || (position.raw.leverage.type === 'cross') !== quote.isCross
        || position.raw.leverage.value !== quote.previousLeverage))
    ) {
      throw new Error('PerpsQuoteExpired');
    }
    const availability = getPerpsMarketTradingAvailability(asset);

    if (!availability.isAvailable) throw new Error(availability.reason);
    if (quote.wireAssetIndex !== getPerpsWireAssetIndex(asset)) throw new Error('PerpsReviewChanged');

    assertPerpsBalanceCovers(quote, asset, readPerpsSpendableUsdc(snapshot.spendableUsdcByDex, asset.dex));

    // Past the reviewed worst price the order would not fill; before it, the build's limit keeps to that price
    const buildAsset = await getPerpsBuildAsset(quote, asset);
    const buildSlippage = getPerpsBuildSlippage(quote, buildAsset);
    if (buildSlippage !== undefined) {
      // An open is built at the reviewed price, so the reviewed slippage puts its limit at the reviewed worst price
      for (const request of [quote.open, quote.openFromBalance, quote.openFromNearIntents]) {
        if (!request) continue;
        request.price = quote.referencePrice;
        request.slippage = quote.slippage;
      }
      // The others are built at the backend's own mid, so they keep to the room the market leaves
      for (const request of [quote.modify, quote.close, quote.increaseFromNearIntents]) {
        if (request) request.slippage = buildSlippage;
      }
    }

    if (draftRecord) record = await startPerpsOrderRecord(draftRecord, settled.promise);

    const hooks = {
      validateBuild: (
        build: Parameters<typeof validatePerpsReviewedBuild>[2] & {
          activityId?: string;
          positionId?: string;
          nearIntents?: { amountIn?: string; amountOut?: string };
        },
      ) => {
        validatePerpsReviewedBuild(quote, buildAsset, build);
        localActivity.setBuild(build);
        // The switch changes the whole account, so this read has to agree that nothing it holds could be affected.
        if (build.setAbstraction && (
          snapshot.abstractionMode !== 'default' || snapshot.positions.length || snapshot.unavailableDexs.length
        )) {
          throw new Error('PerpsReviewChanged');
        }

        const orders = build.action?.orders;
        if (Array.isArray(orders) && typeof orders[0]?.s === 'string') operation.submittedOrderSize = orders[0].s;

        const near = build.nearIntents;
        if (near?.correlationId && near.depositAddress) {
          operation.nearDeposit = {
            correlationId: near.correlationId,
            depositAddress: near.depositAddress,
            ...(near.depositMemo ? { depositMemo: near.depositMemo } : {}),
          };
        }

        const { activityId } = build;
        // The wallet sends the origin amount of the live quote, which the reviewed one only bounds
        const sentAmount = near?.amountIn;
        if (activityId || sentAmount) {
          updateRecord(({ order, ...current }) => ({
            ...current,
            order: {
              ...order,
              ...(activityId ? { activityId } : undefined),
              ...(sentAmount && order.deposit ? { deposit: { ...order.deposit, amount: sentAmount } } : undefined),
            },
          }));
        }
      },
      onSubmitting: () => {
        started = true;
        operation.stage = depositsFromWallet ? 'deposit' : 'trade';

        publishOperation(operation);
      },
      onDeposit: (hash: string) => {
        const refreshChain = quote.nearIntents && getIsSupportedChain(quote.nearIntents.blockchain)
          ? quote.nearIntents.blockchain
          : 'arbitrum';

        balanceRefreshRequests.runCallbacks(accountId, refreshChain);
        operation.depositTxHash = hash;
        operation.depositChain = refreshChain;
        operation.stage = 'trade';

        publishOperation(operation);
        localActivity.onDeposit(hash, operation.nearDeposit);
        updateRecord((current) => setOperationStep(setOperationStep({
          ...current,
          order: { ...current.order, deposit: current.order.deposit && { ...current.order.deposit, txHash: hash } },
        }, 'deposit', 'done'), 'trade', 'running'));
      },
      onTrade: (result: { oid?: number; status?: string; filledSize?: string; avgPrice?: string }) => {
        operation.orderId = result.oid ?? operation.orderId;
        operation.orderStatus = result.status ?? operation.orderStatus;
        operation.filledSize = result.filledSize ?? operation.filledSize;

        if (operation.filledSize && result.status === 'filled') {
          operation.positionSize = getPerpsResultingPositionSize(quote, operation.filledSize);
        }

        operation.averagePrice = result.avgPrice ?? operation.averagePrice;
        // The order has filled. A withdrawal that follows must not leave this record blocking the next order.
        const isFilledExit = (quote.kind === 'close' || quote.kind === 'reduce') && result.status === 'filled';
        if (isFilledExit) {
          operation.state = 'completed';
          operation.stage = 'finished';
        }

        publishOperation(operation);
        updateRecord((current) => {
          const updated = {
            ...current,
            order: { ...current.order, result: omitUndefined({
              orderId: operation.orderId, filledSize: operation.filledSize, averagePrice: operation.averagePrice,
            }) },
          };
          return isFilledExit ? setOperationStep(updated, 'trade', 'done') : updated;
        });
      },
      onWithdrawal: (amount: string) => {
        operation.stage = 'withdrawal';
        operation.withdrawalAmount = amount;

        publishOperation(operation);
        localActivity.onWithdrawal(amount, operation.orderId);
        updateRecord((current) => setOperationStep(setOperationStep(
          { ...current, order: { ...current.order, withdrawalAmount: amount } }, 'trade', 'done',
        ), 'withdrawal', 'running'));
      },
      onWithdrawalResult: (result: PerpsWithdrawalResult) => {
        withdrawal = result;
        localActivity.onWithdrawalSettled(result.error);
      },
    };
    if (quote.close) {
      const failure = await executePerpsClosePosition(accountId, enclaveToken, quote.close, hooks);

      if (failure) {
        isRefused = failure.error.startsWith('error:');
        throw new Error(failure.error);
      }
      // The close order filled. Proceeds the backend did not withdraw stay on the HyperCore balance, as for a reduce.
      operation.state = 'completed';
    } else {
      let result;
      if (quote.increaseFromNearIntents) {
        const origin = quote.nearIntents;

        if (!origin || !getIsSupportedChain(origin.blockchain)) throw new Error('PerpsIncompleteData');

        result = await executePerpsIncreaseFromNearIntents(
          accountId, enclaveToken, quote.increaseFromNearIntents, {
            chain: origin.blockchain,
            decimals: origin.decimals,
            contract: origin.contract,
            reviewedAmountIn: origin.amountIn,
          }, hooks,
        );
      } else if (quote.openFromNearIntents) {
        const origin = quote.nearIntents;

        if (!origin || !getIsSupportedChain(origin.blockchain)) throw new Error('PerpsIncompleteData');

        result = await executePerpsOpenFromNearIntents(accountId, enclaveToken, quote.openFromNearIntents, {
          chain: origin.blockchain,
          decimals: origin.decimals,
          contract: origin.contract,
          reviewedAmountIn: origin.amountIn,
        }, hooks);
      } else if (quote.openFromBalance) {
        result = await executePerpsOpenPositionFromBalance(accountId, enclaveToken, quote.openFromBalance, hooks);
      } else if (quote.open) {
        result = await executePerpsOpenPosition(accountId, enclaveToken, quote.open, hooks);
      } else {
        result = await executePerpsModifyPosition(accountId, enclaveToken, quote.modify!, hooks,
          quote.funding === 'balance' && quote.kind === 'leverage' ? quote.paymentAmount : undefined);
      }

      if ('error' in result) {
        // A reduce whose close order ended unfilled without the venue's error may still have filled
        isRefused = quote.kind !== 'reduce' || result.error.startsWith('error:');
        throw new Error(result.error === 'InsufficientBalance' && depositsFromWallet && quote.funding !== 'nearIntents'
          ? 'PerpsInsufficientUsdc' : result.error);
      }
      hooks.onTrade(result);

      if (result.status.startsWith('error:')) throw new Error(result.status);

      operation.state = result.status === 'filled' || (quote.kind === 'leverage' && result.status === 'ok')
        ? 'completed'
        : 'failed';
    }

    if (!operation.error && isPerpsPartialFill(operation, operation.filledSize)) {
      operation.error = 'PerpsPartialFill';
    }

    operation.stage = 'finished';
    localActivity.onFinished(operation.state === 'completed');
  } catch (error) {
    const rejected = operation.orderStatus?.startsWith('error:') === true;

    operation.error = rejected ? getPerpsOrderError(operation.orderStatus!)
      : error instanceof Error ? error.message : String(error);

    if (isRejectedExchangeSignature(operation)) {
      operation.error = `PerpsOrderRejected: ${operation.error}`;
      isRefused = true;
    }
    if (rejected) isRefused = true;
    operation.state = 'failed';
    if (started) operation.stage = 'finished';
    localActivity.onFailed();

    logDebugError('perpsExecuteReviewedOrder', operation.kind, operation.state, operation.error, operation.orderStatus);
  } finally {
    balanceRefreshRequests.runCallbacks(accountId, 'arbitrum');

    if (started) requestPerpsPositionsRefresh(accountId);

    const settledRecord = record && await settlePerpsOrderRecord(record, operation, {
      isStarted: started, isRefused, withdrawal,
    });

    // An order that goes on being followed reports as running, so the way this run ended is never reported for it
    if (settledRecord?.state !== 'waiting') publishOperation(operation);
    if (settledRecord) finishPerpsOrderRun(settled, settledRecord);
  }

  // A recorded order still followed reports as running
  return { ...operations.get(operation.id) ?? operation };
}

/**
 * Restores a saved operation into this process. An order recorded as a long operation takes the state of its record,
 * whose run continues it. Any other record left running or unknown by an earlier session is failed: the backend
 * journal is the outcome, and this record must not block a new order.
 */
export async function perpsReconcileOperation(
  accountId: string,
  saved: ApiPerpsOperation,
): Promise<ApiPerpsOperation> {
  if (saved.accountId !== accountId) throw new Error('PerpsInvalidOperation');

  await getPerpsWallet(accountId);

  const existing = operations.get(saved.id);
  if (existing?.state === 'running') {
    if (existing.accountId !== accountId || existing.assetId !== saved.assetId || existing.kind !== saved.kind) {
      throw new Error('PerpsInvalidOperation');
    }
    // A recorded order waiting on the backend is checked again; its mirror stays running to hold the next order
    if (!isOperationRunning(saved.id)) {
      const waiting = await readPerpsOrderRecord(saved.id);
      if (waiting?.state === 'waiting') {
        resumePerpsOrder(waiting).catch((error: unknown) => logDebugError('resumePerpsOrder', error));
      }
    }
    return { ...existing };
  }

  const record = await readPerpsOrderRecord(saved.id);
  if (record?.accountId === accountId && record.order.assetId === saved.assetId && record.order.kind === saved.kind) {
    // A client without the operations list still gets the order followed to its end
    if (record.state === 'running' || record.state === 'waiting') {
      resumePerpsOrder(record).catch((error: unknown) => logDebugError('resumePerpsOrder', error));
    }
    return mirrorPerpsOrder(record);
  }

  const operation = existing ?? { ...saved };
  if (operation.accountId !== accountId || operation.assetId !== saved.assetId || operation.kind !== saved.kind) {
    throw new Error('PerpsInvalidOperation');
  }
  if (operation.state === 'running' || operation.state === 'unknown') {
    operation.state = 'failed';
    operation.stage = 'finished';
  }
  operations.set(operation.id, operation);
  return { ...operation };
}

type PerpsOrderRecord = ApiPerpsOrderOperation;
type PerpsOrderStep = PerpsOrderRecord['steps'][number]['id'];
type PerpsWithdrawalResult = Parameters<NonNullable<PerpsExecutionHooks['onWithdrawalResult']>>[0];

// A signature fails with this once the authorization has expired
const INVALID_PASSWORD: string = ApiCommonError.InvalidPassword;
// A resumed order follows the backend this long before it waits; the next resume checks again
const PERPS_ORDER_FOLLOW_WAIT_MS = PERPS_NEAR_INTENTS_EXECUTE_TIMEOUT_MS;
// The backend gives up on a deposit well before this, so an activity it never took up by then never places the order
const PERPS_ORDER_ABANDON_MS = 3 * PERPS_NEAR_INTENTS_EXECUTE_TIMEOUT_MS;
// A hidden app checks a followed order rarely, and at once when it is shown again
const PERPS_ORDER_FOLLOW_INTERVAL = { focused: PERPS_ACTIVITY_STATUS_POLL_INTERVAL_MS, notFocused: MINUTE };
/** Records whose order this process is sending; the send goes on whatever the record says, so it can't be stopped */
const sendingOrderIds = new Set<string>();

/**
 * The long operation of an order that moves funds between the wallet and the Futures balance: one paid by a deposit
 * from the wallet, or a reduce or close whose proceeds go to the wallet. Undefined for any other order.
 */
function makePerpsOrderRecord(
  operation: ApiPerpsOperation, quote: ApiPerpsQuote, address: string, depositsFromWallet: boolean,
): PerpsOrderRecord | undefined {
  const isExit = quote.kind === 'close' || quote.kind === 'reduce';
  if (!depositsFromWallet && !isExit) return undefined;
  const near = quote.funding === 'nearIntents' ? quote.nearIntents : undefined;
  const amount = depositsFromWallet
    ? near?.amountOut ?? Big(quote.paymentAmount).minus(quote.bridgeFee || '0').toFixed()
    : quote.estimatedReceiveAmount ?? '0';
  const deposit = !depositsFromWallet ? undefined : near ? {
    tokenId: makeNearOriginTokenId(near), symbol: near.symbol, amount: near.amountIn,
  } : {
    tokenId: ARBITRUM_USDC_MAINNET.tokenId, symbol: ARBITRUM_USDC_MAINNET.symbol, amount: quote.paymentAmount,
  };
  const steps: PerpsOrderStep[] = depositsFromWallet ? ['deposit', 'trade'] : ['trade', 'withdrawal'];
  return {
    id: operation.id,
    kind: 'perpsOrder',
    accountId: operation.accountId,
    state: 'running',
    steps: steps.map((id, index) => ({ id, state: index === 0 ? 'running' : 'pending' })),
    createdAt: operation.createdAt,
    updatedAt: operation.createdAt,
    order: omitUndefined({
      kind: quote.kind as ApiPerpsOperation['kind'],
      assetId: quote.assetId,
      side: quote.side,
      leverage: quote.leverage,
      address,
      amount,
      deposit,
      withdrawalRequestedAmount: operation.withdrawalRequestedAmount,
    }),
  };
}

/** The wallet's ID of the origin token, as the wallet lists it */
function makeNearOriginTokenId(near: NonNullable<ApiPerpsQuote['nearIntents']>) {
  try {
    return buildTokenId(near.blockchain, near.contract);
  } catch {
    return near.tokenId;
  }
}

/**
 * Stores the record before the order signs, so a restart finds it, and holds it as running until `settled`, so a
 * resume waits for this run. Undefined when it can't be stored, as the order goes on regardless.
 */
async function startPerpsOrderRecord(record: PerpsOrderRecord, settled: Promise<PerpsOrderRecord>) {
  try {
    const stored = await saveOperation(record, true);
    void startOperationRun(stored, () => settled, (latest) => Promise.resolve(latest));
    sendingOrderIds.add(stored.id);
    return stored;
  } catch (error) {
    logDebugError('startPerpsOrderRecord', error);
    return undefined;
  }
}

/** Ends the run that sent the order, whose record stays as `settled` says; a deposit still out is followed from here */
function finishPerpsOrderRun(settled: Deferred<PerpsOrderRecord>, record: PerpsOrderRecord) {
  sendingOrderIds.delete(record.id);
  settled.resolve(record);
  if (record.state !== 'waiting') return;
  mirrorPerpsOrder(record, true);
  resumePerpsOrder(record).catch((error: unknown) => logDebugError('resumePerpsOrder', error));
}

/** The long operation of a withdrawal of the Futures balance to the wallet */
function makePerpsWithdrawalRecord(
  operation: ApiPerpsOperation, quote: ApiPerpsBalanceWithdrawalQuote, address: string,
): PerpsOrderRecord {
  return {
    id: operation.id,
    kind: 'perpsOrder',
    accountId: operation.accountId,
    state: 'running',
    steps: [{ id: 'withdrawal', state: 'running' }],
    createdAt: operation.createdAt,
    updatedAt: operation.createdAt,
    order: {
      kind: 'withdraw',
      assetId: operation.assetId,
      address,
      amount: quote.receiveAmount,
      withdrawalAmount: quote.amount,
    },
  };
}

/** Saves run in the order they are asked for; one that fails leaves the stored record a step behind */
function savePerpsOrderRecord(record: PerpsOrderRecord) {
  saveOperation(record).catch((error: unknown) => {
    logDebugError('savePerpsOrderRecord', error);
  });
  return record;
}

/** Where the order this process sent ended. One that sent nothing leaves no record. */
async function settlePerpsOrderRecord(
  record: PerpsOrderRecord,
  operation: ApiPerpsOperation,
  outcome: { isStarted: boolean; isRefused: boolean; withdrawal?: PerpsWithdrawalResult },
): Promise<PerpsOrderRecord> {
  try {
    if (!outcome.isStarted) return await forgetPerpsOrderRecord(record);
    const reason = operation.error ?? '';
    if (operation.state === 'completed') {
      const { withdrawal } = outcome;
      if (!withdrawal?.error) return await completePerpsOrderRecord(record);
      // A withdrawal that moved nothing can be signed again, once the user authorizes it
      if (!withdrawal.isSubmitted || withdrawal.isRejected) {
        return await requestOperationAuthorization(setOperationStep(record, 'trade', 'done'), 'withdrawal');
      }
      return await stopOperation(record, 'needsAttention', 'withdrawal_uncertain', withdrawal.error, 'withdrawal');
    }
    if (getOperationStepState(record, 'deposit')) {
      if (record.order.deposit?.txHash) {
        // Only the venue's answer ends an order whose deposit left. Without it, the backend may still place it.
        if (outcome.isRefused) return await stopOperation(record, 'needsAttention', 'order_failed', reason, 'trade');
        return await (record.order.activityId
          ? startOperationWaiting(record)
          : stopOperation(record, 'needsAttention', 'order_uncertain', reason, 'trade'));
      }
      return await (outcome.isRefused
        ? stopOperation(record, 'failed', 'not_sent', reason, 'deposit')
        : stopOperation(record, 'needsAttention', 'deposit_uncertain', reason, 'deposit'));
    }
    return await (outcome.isRefused
      ? stopOperation(record, 'failed', 'order_failed', reason, 'trade')
      : stopOperation(record, 'needsAttention', 'order_uncertain', reason, 'trade'));
  } catch (error) {
    logDebugError('settlePerpsOrderRecord', error);
    return record;
  }
}

/** Where the withdrawal this process sent ended. One that sent nothing leaves no record. */
async function settlePerpsWithdrawalRecord(
  record: PerpsOrderRecord, operation: ApiPerpsOperation, isStarted: boolean, isRejected: boolean,
): Promise<PerpsOrderRecord> {
  try {
    if (!isStarted) return await forgetPerpsOrderRecord(record);
    if (operation.state === 'completed') return await completePerpsOrderRecord(record);
    return await (isRejected
      ? stopOperation(record, 'failed', 'withdrawal_failed', operation.error ?? '', 'withdrawal')
      : stopOperation(record, 'needsAttention', 'withdrawal_uncertain', operation.error ?? '', 'withdrawal'));
  } catch (error) {
    logDebugError('settlePerpsWithdrawalRecord', error);
    return record;
  }
}

async function forgetPerpsOrderRecord(record: PerpsOrderRecord): Promise<PerpsOrderRecord> {
  await removeOperations((item) => item.id === record.id);
  await emitOperations(record.accountId);
  return { ...record, state: 'cancelled' };
}

function completePerpsOrderRecord(record: PerpsOrderRecord) {
  return saveOperation({
    ...record, state: 'completed', steps: record.steps.map((step) => ({ ...step, state: 'done' })),
  });
}

/**
 * Continues an order this or an earlier session recorded, from the step that stopped. A deposit-funded order follows
 * the backend, which places it once the deposit is credited. A withdrawal that moved nothing signs with
 * `enclaveToken`, or waits for one. A step the app stopped while sending is never sent again.
 */
export function resumePerpsOrder(record: PerpsOrderRecord, enclaveToken?: string): Promise<PerpsOrderRecord> {
  return resumeOperationRun(record, enclaveToken, continuePerpsOrder, recoverPerpsOrder);
}

/** A run that signs or sends can't be stopped; following the backend can */
export function isPerpsOrderSigning(record: PerpsOrderRecord) {
  const isFollowingBackend = getOperationStepState(record, 'deposit') === 'done'
    && getOperationStepState(record, 'trade') === 'running';
  if (isFollowingBackend) return false;
  return sendingOrderIds.has(record.id)
    || (isOperationRunning(record.id) && record.steps.some(({ state }) => state === 'running'));
}

/** A dismissed order stops holding the next one. A run still sending it settles its `ApiPerpsOperation` itself. */
export function releaseDismissedPerpsOrder(record: PerpsOrderRecord) {
  if (sendingOrderIds.has(record.id) || operations.get(record.id)?.state !== 'running') return;
  mirrorPerpsOrder(record, true);
}

async function continuePerpsOrder(record: PerpsOrderRecord): Promise<PerpsOrderRecord> {
  mirrorPerpsOrder(record, true);
  const result = await followPerpsOrder(record);
  settleResumedPerpsOrder(result);
  return result;
}

async function recoverPerpsOrder(record: PerpsOrderRecord, error: unknown) {
  const step = record.steps.find(({ state }) => state === 'running')?.id ?? 'trade';
  const code = step === 'deposit' ? 'deposit_uncertain' : step === 'withdrawal' ? 'withdrawal_uncertain'
    : getOperationStepState(record, 'deposit') ? 'order_failed' : 'order_uncertain';
  const result = await stopOperation(record, 'needsAttention', code, error, step);
  settleResumedPerpsOrder(result);
  return result;
}

function settleResumedPerpsOrder(record: PerpsOrderRecord) {
  mirrorPerpsOrder(record, true);
  if (record.state === 'running' || record.state === 'waiting') return;
  balanceRefreshRequests.runCallbacks(record.accountId, 'arbitrum');
  requestPerpsPositionsRefresh(record.accountId);
}

function followPerpsOrder(record: PerpsOrderRecord): Promise<PerpsOrderRecord> {
  if (getOperationStepState(record, 'deposit') && getOperationStepState(record, 'trade') !== 'done') {
    return followPerpsOrderActivity(record);
  }
  if (getOperationStepState(record, 'trade') === 'running') {
    return stopOperation(record, 'needsAttention', 'order_uncertain',
      'The app stopped while sending the order.', 'trade');
  }
  const withdrawal = getOperationStepState(record, 'withdrawal');
  if (withdrawal === 'running') {
    return stopOperation(record, 'needsAttention', 'withdrawal_uncertain',
      'The app stopped while sending the withdrawal.', 'withdrawal');
  }
  if (withdrawal && withdrawal !== 'done') {
    return record.order.kind === 'withdraw'
      ? stopOperation(record, 'needsAttention', 'withdrawal_failed', 'The withdrawal was not sent.', 'withdrawal')
      : withdrawPerpsOrderProceeds(record);
  }
  return completePerpsOrderRecord(record);
}

/**
 * Follows the backend activity, which places the order once the deposit is credited. Without it, or once the backend
 * gives up, a deposit that may have left is only found in wallet activity and the Futures balance.
 */
async function followPerpsOrderActivity(record: PerpsOrderRecord): Promise<PerpsOrderRecord> {
  const { order } = record;
  const isDeposited = getOperationStepState(record, 'deposit') === 'done';
  if (!order.activityId) {
    return stopOperation(record, 'needsAttention', 'deposit_uncertain', 'The deposit is not followed.', 'deposit');
  }
  const deadline = Date.now() + PERPS_ORDER_FOLLOW_WAIT_MS;
  for (;;) {
    const current = await readLatestOperation(record);
    // A record the user removed is as good as cancelled, and must not hold the next order
    if (!current) return { ...record, state: 'cancelled' };
    if (current.state === 'cancelled') return current;
    // A failed read is retried until the deadline
    const status = await perpsCheckActivityStatus(order.address, order.activityId).catch(() => undefined);
    if (status?.activityStatus === 'completed' || status?.activityStatus === 'failed') {
      const isFilled = status.status === 'filled' || (order.kind === 'leverage' && status.status === 'ok');
      if (status.activityStatus === 'completed' && isFilled) {
        return completePerpsOrderRecord({
          ...current,
          order: { ...current.order, result: omitUndefined({
            orderId: status.oid, filledSize: status.filledSize, averagePrice: status.avgPrice,
          }) },
        });
      }
      return stopFollowingPerpsOrder(current, isDeposited, status.status ?? 'The order did not go through.');
    }
    if (status?.activityStatus === 'inited' && Date.now() - record.createdAt >= PERPS_ORDER_ABANDON_MS) {
      return stopFollowingPerpsOrder(current, isDeposited, 'The backend did not take up the order.');
    }
    if (Date.now() >= deadline) return startOperationWaiting(current);
    await focusAwareDelay(...periodToMs(PERPS_ORDER_FOLLOW_INTERVAL));
  }
}

function stopFollowingPerpsOrder(record: PerpsOrderRecord, isDeposited: boolean, reason: string) {
  return isDeposited
    ? stopOperation(record, 'needsAttention', 'order_failed', reason, 'trade')
    : stopOperation(record, 'needsAttention', 'deposit_uncertain', reason, 'deposit');
}

/**
 * Sends the proceeds a filled reduce or close left in the Futures balance to the wallet: at most what the order
 * prepared or a reduce released, while a close without either sweeps what it released. A second failure leaves them
 * there, where a balance withdrawal can send them.
 */
async function withdrawPerpsOrderProceeds(record: PerpsOrderRecord): Promise<PerpsOrderRecord> {
  const { accountId, order } = record;
  const enclaveToken = getOperationAuthorization(record.id);
  if (!enclaveToken) return requestOperationAuthorization(record, 'withdrawal');
  // Another order or balance action may be spending the same balance. This record already holds the next one.
  if (hasRunningOperation(accountId, record.id)) return requestOperationAuthorization(record, 'withdrawal');
  if (!getIsFuturesAvailable()) {
    return stopOperation(record, 'needsAttention', 'withdrawal_failed', 'PerpsUnsupportedAccount', 'withdrawal');
  }
  const amountUsdc = order.withdrawalAmount ?? order.withdrawalRequestedAmount;
  if (order.kind === 'reduce' && !(amountUsdc && Big(amountUsdc).gt(PERPS_CCTP_FORWARD_FEE_USDC))) {
    return completePerpsOrderRecord({ ...record, order: { ...order, withdrawalAmount: undefined } });
  }
  let current = await saveOperation(setOperationStep(record, 'withdrawal', 'running'));
  if (current.state !== 'running') return current;
  const request: ApiPerpsBuildWithdrawalRequest = omitUndefined({
    chain: 'hyperliquid' as const,
    address: order.address,
    asset: order.assetId,
    amountUsdc,
  });
  let isSubmitted = false;
  try {
    const build = await perpsBuildWithdrawal(request);
    // With nothing to withdraw, the proceeds stay in the Futures balance
    if (!build.withdraw) {
      return await completePerpsOrderRecord({ ...current, order: { ...order, withdrawalAmount: undefined } });
    }
    const withdraw = validateWithdrawalReview(request, build);
    current = await saveOperation({ ...current, order: { ...current.order, withdrawalAmount: withdraw.amountUsdc } });
    if (current.state !== 'running') return current;
    const result = await perpsWithdrawReleasedMargin(accountId, enclaveToken, withdraw, () => {
      isSubmitted = true;
    });
    forgetOperationAuthorization(record.id);
    if (result.phase === 'completed' && result.withdrawResult && !result.withdrawResult.status.startsWith('error')) {
      return await completePerpsOrderRecord(current);
    }
    return await stopOperation(current, 'needsAttention', result.withdrawResult?.status.startsWith('error')
      ? 'withdrawal_failed' : 'withdrawal_uncertain', result.withdrawResult?.status ?? '', 'withdrawal');
  } catch (error) {
    if (error instanceof Error && error.message === INVALID_PASSWORD) {
      return requestOperationAuthorization(current, 'withdrawal');
    }
    return stopOperation(current, 'needsAttention', isSubmitted && !isPerpsVenueRejection(error)
      ? 'withdrawal_uncertain' : 'withdrawal_failed', error, 'withdrawal');
  }
}

/**
 * Keeps the `ApiPerpsOperation` of a recorded order that no run of this process sends in step with the record:
 * running while it is followed, so it holds the next order, and otherwise as the order itself ended.
 */
function mirrorPerpsOrder(record: PerpsOrderRecord, shouldPublish = false): ApiPerpsOperation {
  const previous = operations.get(record.id);
  const isActive = record.state === 'running' || record.state === 'waiting';
  const isTraded = record.state === 'completed' || getOperationStepState(record, 'trade') === 'done';
  const runningStep = record.steps.find(({ state }) => state === 'running')?.id;
  const { order } = record;
  const tokenChain = order.deposit && getChainByTokenId(order.deposit.tokenId);
  const depositChain = tokenChain && getIsSupportedChain(tokenChain) ? tokenChain : undefined;
  const operation: ApiPerpsOperation = omitUndefined({
    ...previous,
    id: record.id,
    accountId: record.accountId,
    assetId: order.assetId,
    kind: order.kind,
    createdAt: previous?.createdAt ?? record.createdAt,
    state: isActive ? 'running' : isTraded ? 'completed' : 'failed',
    stage: isActive ? runningStep ?? 'trade' : 'finished',
    depositTxHash: order.deposit?.txHash ?? previous?.depositTxHash,
    depositChain: previous?.depositChain ?? depositChain,
    orderId: order.result?.orderId ?? previous?.orderId,
    filledSize: order.result?.filledSize ?? previous?.filledSize,
    averagePrice: order.result?.averagePrice ?? previous?.averagePrice,
    withdrawalAmount: order.withdrawalAmount ?? previous?.withdrawalAmount,
    // An order still followed has not failed, whatever the run that sent it reported
    error: isActive ? undefined : record.error?.message ?? previous?.error,
  });
  operations.set(record.id, operation);
  if (shouldPublish) publishOperation(operation);
  return { ...operation };
}

/** Undefined when storage can't be read, so the order is reconciled as one without a record */
async function readPerpsOrderRecord(id: string) {
  try {
    const stored = await readOperation(id);
    return stored?.kind === 'perpsOrder' ? stored : undefined;
  } catch (error) {
    logDebugError('readPerpsOrderRecord', error);
    return undefined;
  }
}

function isPerpsPartialFill(operation: ApiPerpsOperation, filledSize?: string): boolean {
  return Boolean(filledSize && operation.submittedOrderSize && Big(filledSize).lt(operation.submittedOrderSize));
}

function hasRunningOperation(accountId: string, exceptId?: string): boolean {
  return balanceAccountIds.has(accountId) || [...operations.values()].some((operation) =>
    operation.id !== exceptId && operation.accountId === accountId && operation.state === 'running');
}

/** Runs a balance action while blocking reviewed trading, until `heldUntil` of its result settles when given. */
async function withPerpsBalanceLock<T>(
  accountId: string,
  run: (address: string) => Promise<T>,
  heldUntil?: (result: T) => Promise<void> | undefined,
): Promise<T> {
  const { address } = await getPerpsWallet(accountId, true);

  if (hasUnresolvedOperation(accountId)) throw new Error('PerpsOperationPending');

  balanceAccountIds.add(accountId);

  const release = () => {
    balanceAccountIds.delete(accountId);
  };

  let held: Promise<void> | undefined;
  try {
    const result = await run(address);

    held = heldUntil?.(result);

    return result;
  } finally {
    if (held) void held.then(release, release);

    else release();
  }
}

/**
 * Move USDC from the wallet onto the perps balance. Does not open or change a position.
 * Resolves once the burn is handed to the background, so the caller is not blocked on that transaction.
 * The account stays locked until the burn and `/perps/position/execute` settle.
 */
export async function perpsDepositMargin(
  accountId: string,
  enclaveToken: string,
  amount: string,
): Promise<{ submitted: true } | { error: string }> {
  const result = await withPerpsBalanceLock(
    accountId,
    (address) => executePerpsDepositMargin(accountId, enclaveToken, { chain: 'hyperliquid', address, amount }),
    (deposit) => ('completion' in deposit ? deposit.completion : undefined),
  );

  return 'completion' in result ? { submitted: true } : result;
}

/** Send USDC from the perps balance back to the account wallet. Does not change a position. */
export function perpsWithdrawMargin(
  accountId: string,
  enclaveToken: string,
  amount: string,
): Promise<ApiPerpsExecutePositionResult | { error: string }> {
  return withPerpsBalanceLock(accountId, (address) => executePerpsWithdrawMargin(
    accountId, enclaveToken, { chain: 'hyperliquid', address, amount },
  ));
}

/**
 * A fresh review of withdrawing all that one withdrawal can send from the HyperCore balance to the account's wallet.
 * The quote is valid for 60 seconds.
 */
export async function perpsPrepareBalanceWithdrawal(accountId: string): Promise<ApiPerpsBalanceWithdrawalQuote> {
  const { address } = await getPerpsWallet(accountId, true);

  if (hasUnresolvedOperation(accountId)) throw new Error('PerpsOperationPending');

  const preview = getPerpsBalanceWithdrawalPreview(
    getPerpsPositionsState(await perpsGetPositions({ addressByChain: { hyperliquid: address } })),
  );

  if (!preview) throw new Error('PerpsNothingToWithdraw');

  const build = await perpsBuildBalanceWithdraw({ chain: 'hyperliquid', address, amount: preview.amount }, address);

  assertHyperliquidExchangeBuildIntegrity(build, { expectedWalletRecipient: address });

  const quote: ApiPerpsBalanceWithdrawalQuote = {
    ...preview, id: crypto.randomUUID(), accountId, destination: address, expiresAt: Date.now() + PERPS_QUOTE_LIFETIME,
  };

  balanceWithdrawalReviews.set(accountId, { quote, sourceDex: build.action.sourceDex });

  return quote;
}

/**
 * Sends the reviewed withdrawal once, building it again and requiring the reviewed amount and source. A failure before
 * submission or any result that does not confirm it is `failed` and never retried.
 */
export async function perpsExecuteBalanceWithdrawal(
  accountId: string,
  enclaveToken: string,
  quoteId: string,
  operationId: string,
): Promise<ApiPerpsOperation> {
  const existing = readExistingOperation(accountId, operationId);

  if (existing) return existing;

  if (!readBalanceWithdrawalReview(accountId, quoteId)) throw new Error('PerpsQuoteExpired');

  return withPerpsBalanceLock(accountId, async (address) => {
    const concurrent = readExistingOperation(accountId, operationId);

    if (concurrent) return concurrent;
    if (!getIsFuturesAvailable()) throw new Error('PerpsUnsupportedAccount');
    const review = readBalanceWithdrawalReview(accountId, quoteId);

    if (!review || typeof review.quote.destination !== 'string'
      || chains.arbitrum.normalizeAddress(review.quote.destination) !== chains.arbitrum.normalizeAddress(address)) {
      throw new Error('PerpsQuoteExpired');
    }

    balanceWithdrawalReviews.delete(accountId);
    const operation: ApiPerpsOperation = {
      id: operationId,
      accountId,
      assetId: PERPS_BALANCE_WITHDRAWAL_ASSET_ID,
      kind: 'withdraw',
      state: 'running',
      stage: 'preparing',
      createdAt: Date.now(),
      withdrawalAmount: review.quote.amount,
      balanceWithdrawal: review.quote,
    };
    operations.set(operationId, operation);

    const settled = new Deferred<PerpsOrderRecord>();
    const record = await startPerpsOrderRecord(makePerpsWithdrawalRecord(operation, review.quote, address),
      settled.promise);
    let started = false;
    // The venue answered the withdrawal with an error, so it moved nothing
    let isRejected = false;
    try {
      const current = getPerpsBalanceWithdrawalPreview(
        getPerpsPositionsState(await perpsGetPositions({ addressByChain: { hyperliquid: address } }, 'public')),
      );
      const { balance, amount, firstTransferFee, receiveAmount } = review.quote;
      if (current?.balance !== balance || current.amount !== amount
        || current.firstTransferFee !== firstTransferFee || current.receiveAmount !== receiveAmount) {
        throw new Error('PerpsReviewChanged');
      }

      const result = await executePerpsWithdrawMargin(
        accountId,
        enclaveToken,
        { chain: 'hyperliquid', address, amount: review.quote.amount },
        {
          validateBuild: (build) => {
            if (build.action?.sourceDex !== review.sourceDex) throw new Error('PerpsReviewChanged');
          },
          onSubmitting: () => {
            started = true;
            operation.stage = 'withdrawal';
            publishOperation(operation);
          },
        },
      );
      if ('error' in result) throw new Error(result.error);

      operation.orderStatus = result.status;
      if (result.activityId) operation.bridgeActivityId = result.activityId;

      if (result.status.startsWith('error')) {
        isRejected = true;
        operation.state = 'failed';
        operation.error = `PerpsWithdrawalRejected: ${result.status}`;
      } else {
        operation.state = result.status === 'success' ? 'completed' : 'failed';
      }

      operation.stage = 'finished';
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (started && isPerpsVenueRejection(error)) {
        isRejected = true;
        operation.state = 'failed';
        operation.stage = 'finished';
        operation.error = `PerpsWithdrawalRejected: ${message}`;
      } else {
        operation.state = 'failed';
        // The build refuses an amount its source no longer covers.
        operation.error = !started && error instanceof ApiServerError && error.statusCode === 400
          ? 'PerpsReviewChanged'
          : message;
      }
    } finally {
      publishOperation(operation);
      balanceRefreshRequests.runCallbacks(accountId, 'arbitrum');

      if (started) requestPerpsPositionsRefresh(accountId);

      if (record) {
        finishPerpsOrderRun(settled, await settlePerpsWithdrawalRecord(record, operation, started, isRejected));
      }
    }
    return { ...operation };
  });
}

/**
 * Bridge delivery of a completed balance withdrawal to the wallet, read once. `undefined` while the backend does not
 * report it, in which case Hyperliquid accepting the withdrawal is the last known state.
 */
export async function perpsCheckBalanceWithdrawalBridge(
  accountId: string, activityId: string,
): Promise<ApiPerpsAssetWithdrawalStatus | undefined> {
  const { address } = await getPerpsWallet(accountId);

  const { withdrawStatus } = await perpsCheckActivityStatus(address, activityId);

  return withdrawStatus;
}

function readBalanceWithdrawalReview(accountId: string, quoteId: string) {
  const review = balanceWithdrawalReviews.get(accountId);
  return review?.quote.id === quoteId && review.quote.expiresAt >= Date.now() ? review : undefined;
}

/** Open a position using USDC already on the perps balance. Does not bridge a deposit. */
export function perpsOpenFromBalance(
  accountId: string,
  enclaveToken: string,
  order: {
    assetId: string;
    side: ApiPerpsPositionSide;
    amount: string;
    leverage: number;
    isCross: boolean;
  },
): Promise<ApiPerpsExecutePositionResult | { error: string }> {
  return withPerpsBalanceLock(accountId, (address) => {
    const request: ApiPerpsOpenPositionRequest = {
      chain: 'hyperliquid',
      address,
      asset: order.assetId,
      side: order.side,
      amount: order.amount,
      leverage: order.leverage,
      isCross: order.isCross,
    };

    return executePerpsOpenFromBalance(accountId, enclaveToken, request);
  });
}

async function buildWithdrawalReview(
  request: ApiPerpsBuildWithdrawalRequest,
): Promise<ApiPerpsWithdrawPermit> {
  return validateWithdrawalReview(request, await perpsBuildWithdrawal(request));
}

function validateWithdrawalReview(
  request: ApiPerpsBuildWithdrawalRequest,
  result: Awaited<ReturnType<typeof perpsBuildWithdrawal>>,
): ApiPerpsWithdrawPermit {
  const { withdraw } = result;

  if (!withdraw) throw new Error('PerpsWithdrawalPending');

  if (typeof result.address !== 'string'
    || chains.arbitrum.normalizeAddress(result.address) !== chains.arbitrum.normalizeAddress(request.address)) {
    throw new Error('PerpsInvalidOperation');
  }

  assertHyperliquidWithdrawPermitIntegrity(withdraw, request.address);

  if (!Big(withdraw.amountUsdc).gt(PERPS_CCTP_FORWARD_FEE_USDC)
    || !Big(withdraw.amountUsdc).eq(String(withdraw.action.amount))
    || (request.amountUsdc !== undefined && Big(withdraw.amountUsdc).gt(request.amountUsdc))) {
    throw new Error('PerpsReviewChanged');
  }

  return withdraw;
}

export async function perpsPrepareWithdrawal(accountId: string, operationId: string): Promise<string> {
  const operation = operations.get(operationId);

  if (operation?.accountId !== accountId
    || operation.state !== 'partial'
    || !['close', 'reduce'].includes(operation.kind)
  ) {
    throw new Error('PerpsInvalidOperation');
  }

  if (hasRunningOperation(accountId)) throw new Error('PerpsOperationPending');

  withdrawalReviews.delete(operationId);

  // Recovery withdraws at most what the order prepared or a reduce released. Only a close without either sweeps.
  const amountUsdc = operation.withdrawalAmount ?? operation.withdrawalRequestedAmount;

  const { address } = await getPerpsWallet(accountId, true);

  const request: ApiPerpsBuildWithdrawalRequest = {
    chain: 'hyperliquid', address, asset: operation.assetId, amountUsdc,
  };
  // With nothing to withdraw the funds stay on the HyperCore balance, and the filled order holds no lock.
  const hasAmount = operation.kind !== 'reduce' || (amountUsdc && Big(amountUsdc).gt(PERPS_CCTP_FORWARD_FEE_USDC));
  const result = hasAmount ? await perpsBuildWithdrawal(request) : undefined;

  if (!result?.withdraw) {
    operation.state = 'completed';
    operation.stage = 'finished';
    publishOperation(operation);
    throw new Error('PerpsWithdrawalPending');
  }
  const withdraw = validateWithdrawalReview(request, result);

  if (operation.state !== 'partial' || operations.get(operationId) !== operation || hasRunningOperation(accountId)) {
    throw new Error('PerpsOperationPending');
  }

  withdrawalReviews.set(operationId, { request, withdraw, expiresAt: Date.now() + 60_000 });

  return withdraw.amountUsdc;
}

export async function perpsRetryWithdrawal(
  accountId: string,
  enclaveToken: string,
  operationId: string,
): Promise<ApiPerpsOperation> {
  const operation = operations.get(operationId);
  const review = withdrawalReviews.get(operationId);
  if (
    operation?.accountId !== accountId
    || operation.state !== 'partial'
    || !review
    || review.expiresAt < Date.now()
  ) {
    throw new Error('PerpsQuoteExpired');
  }
  if (hasRunningOperation(accountId)) throw new Error('PerpsOperationPending');

  withdrawalReviews.delete(operationId);
  if (!getIsFuturesAvailable()) return { ...operation };
  operation.state = 'running';
  operation.stage = 'preparing';
  operation.withdrawalAmount = review.withdraw.amountUsdc;
  operation.error = undefined;
  publishOperation(operation);
  let submitted = false;
  try {
    const withdraw = await buildWithdrawalReview(review.request);

    const forwardingFee = withdraw.forwardFeeUsdc ?? PERPS_CCTP_FORWARD_FEE_USDC;
    const reviewedForwardingFee = review.withdraw.forwardFeeUsdc ?? PERPS_CCTP_FORWARD_FEE_USDC;

    if (!Big(withdraw.amountUsdc).eq(review.withdraw.amountUsdc)
      || !Big(forwardingFee).eq(reviewedForwardingFee)
      || withdraw.action.sourceDex !== review.withdraw.action.sourceDex) {
      throw new Error('PerpsReviewChanged');
    }

    const result = await perpsWithdrawReleasedMargin(accountId, enclaveToken, withdraw, () => {
      submitted = true;
      operation.stage = 'withdrawal';
      publishOperation(operation);
    });

    operation.state = result.phase === 'completed' && result.withdrawResult ? 'completed' : 'failed';
    operation.stage = 'finished';
  } catch (error) {
    operation.state = submitted && !isPerpsVenueRejection(error) ? 'failed' : 'partial';
    operation.stage = 'withdrawal';
    operation.error = error instanceof Error ? error.message : String(error);
  }
  balanceRefreshRequests.runCallbacks(accountId, 'arbitrum');

  if (submitted) requestPerpsPositionsRefresh(accountId);

  publishOperation(operation);

  return { ...operation };
}

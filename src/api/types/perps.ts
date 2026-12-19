import type { LangCode } from '../../global/types';
import type { ApiEvmSwapTransactionRequest, ApiPriceHistoryPeriod } from './backend';
import type { ApiMarketSection } from './market';
import type { ApiPerpsFees } from './perpsTrading';

export const API_PERPS_CHAINS = ['hyperliquid'] as const;

export type ApiPerpsChain = typeof API_PERPS_CHAINS[number];

/** Venue that lists and clears the perp (today equals `chain` for Hyperliquid). */
export const API_PERPS_PROVIDERS = ['hyperliquid'] as const;

export type ApiPerpsProvider = typeof API_PERPS_PROVIDERS[number];

/** Catalogue row id from `GET /perps/assets` (`hyperliquid:hl:BTC`, …). Used in all perps HTTP `asset` fields. */
export type ApiPerpsAssetId = string;

export type ApiPerpsOpenOrder = {
  oid: string;
  coin: string;
  side: 'A' | 'B';
  limitPx: string;
  sz: string;
  orderType: string;
  isTrigger: boolean;
  triggerPx: string;
  reduceOnly: boolean;
};

export type ApiPerpsPositionSide = 'long' | 'short';

/**
 * Where an open, increase or leverage change takes its margin from.
 * `bridge` (the default) bridges a CCTP deposit from Arbitrum. `balance` uses the book's `spendableUsdcByDex`.
 * `nearIntents` swaps an origin asset into Hyperliquid perps USDC through 1Click.
 */
export type ApiPerpsFundingSource = 'bridge' | 'balance' | 'nearIntents';

/** What a quote reports. A CCTP deposit is the default, so `bridge` is absent rather than a value. */
export type ApiPerpsQuoteFunding = Exclude<ApiPerpsFundingSource, 'bridge'>;

/**
 * An origin token from `GET /perps/depositAssets`. A Near Intents swap of this token credits the perps balance.
 * `tokenId` is the quote's `from` (`NewBackendId`), not a wallet slug.
 */
export type ApiPerpsDepositAsset = {
  tokenId: string;
  symbol: string;
  name: string;
  decimals: number;
  blockchain: string;
  contract?: string;
  image: string;
  priceUsd: number;
};

export type ApiPerpsNearIntentsQuote = {
  amountIn: string;
  amountOut: string;
  originAsset: string;
  destinationAsset: string;
};

export type ApiPerpsNearIntentsDeposit = ApiPerpsNearIntentsQuote & {
  correlationId: string;
  depositAddress: string;
  depositMemo?: string;
  deadline?: string;
  timeWhenInactive?: string;
  /** The swap the backend keeps for the deposit, in the swap history of the TON wallet the build named. */
  swapId?: string;
};

export type ApiPerpsExchangeSignature = {
  r: string;
  s: string;
  v: number;
};

export type ApiPerpsSignedExchangeAction = {
  action: Record<string, unknown>;
  nonce: number;
  signature: ApiPerpsExchangeSignature;
};

export type ApiPerpsExchangeTypedData = {
  domain: Record<string, unknown>;
  types: Record<string, Array<{ name: string; type: string }>>;
  primaryType: string;
  message: Record<string, unknown>;
};

export type ApiPerpsExchangeActionPayload = {
  hash: string;
  nonce: number;
  action: Record<string, unknown>;
  typedData: ApiPerpsExchangeTypedData;
};

export type ApiPerpsExchangeBuild = {
  /** Actual mid captured by the backend when constructing this market IOC order. */
  marketReferencePrice?: string;
  hash: string;
  nonce: number;
  action: Record<string, unknown>;
  typedData: ApiPerpsExchangeTypedData;
};

export type ApiPerpsPermitData = {
  domain: Record<string, unknown>;
  types: Record<string, unknown>;
  values: Record<string, unknown>;
};

export type ApiPerpsCctpBurnCall = {
  amount: string;
  destinationDomain: number;
  mintRecipient: string;
  destinationCaller: string;
  maxFee: string;
  minFinalityThreshold: number;
  hookData: string;
};

export type ApiPerpsCctpDeposit = {
  amountUsdc: string;
  feeUsdc: string;
  creditedAmountUsdc: string;
  burnCall: ApiPerpsCctpBurnCall;
  permitData: ApiPerpsPermitData;
  requiresPermitSignature: true;
  swap: ApiEvmSwapTransactionRequest;
};

export type ApiPerpsWithdrawPermit = {
  permitData: ApiPerpsPermitData;
  requiresPermitSignature: true;
  action: Record<string, unknown>;
  nonce: number;
  amountUsdc: string;
  forwardFeeUsdc?: string;
  destination: string;
};

export type ApiPerpsPosition = {
  coin: string;
  /** Venue-signed cumulative funding amounts, passed through unchanged; not normalized to positive income. */
  cumFunding?: { allTime: string; sinceChange: string; sinceOpen: string };
  entryPx: string | null;
  leverage: { type: string; value: number };
  liquidationPx: string | null;
  marginUsed: string;
  maxTradeSzs: [string, string];
  positionValue: string;
  returnOnEquity: string;
  szi: string;
  unrealizedPnl: string;
};

export type ApiPerpsSpotBalance = {
  coin: string;
  total?: string;
  hold?: string;
};

export type ApiPerpsSpotClearinghouseState = {
  balances?: ApiPerpsSpotBalance[];
};

export type ApiPerpsClearinghouseState = {
  address?: string;
  abstractionMode?: string;
  /** HyperCore spot USDC total (not in perps `marginSummary.accountValue`). */
  spotUsdcTotal?: string;
  spotUsdcAvailable?: string;
  /**
   * USDC an order in each book (`''` is the native book) can post as margin without a wallet deposit: free spot USDC
   * on unified and portfolio-margin accounts, the book's own `withdrawable` on standard accounts, `"0"` otherwise.
   */
  spendableUsdcByDex?: Record<string, string>;
  /** What Hyperliquid will charge on the account's first outbound transfer. `"0"` once paid. */
  firstTransferFeeUsdc?: string;
  spotClearinghouse?: ApiPerpsSpotClearinghouseState;
  assetPositions: Array<{ position: ApiPerpsPosition; type: string }>;
  crossMaintenanceMarginUsed: string;
  crossMarginSummary: {
    accountValue: string;
    totalMarginUsed: string;
    totalNtlPos: string;
    totalRawUsd: string;
  };
  marginSummary: {
    accountValue: string;
    totalMarginUsed: string;
    totalNtlPos: string;
    totalRawUsd: string;
  };
  time: number;
  withdrawable: string;
};

export type ApiPerpsGetPositionsRequest = {
  addressByChain: Partial<Record<ApiPerpsChain, string>>;
};

export type ApiPerpsGetPositionsResult = {
  positionsByChain: Partial<Record<ApiPerpsChain, ApiPerpsClearinghouseState>>;
};

export type ApiPerpsTradeActivity = ApiPerpsAssetActivity;

export type ApiPerpsActivityPageRequest = {
  startTime?: number;
  endTime?: number;
  cursor?: string;
  limit?: number;
};

export type ApiPerpsActivitiesSnapshot = {
  address: string;
  activities: ApiPerpsTradeActivity[];
  nextCursor?: string;
  /**
   * Near Intents origin hashes from the backend journal, including a deposit whose fill is not in `activities` yet.
   * A read of Hyperliquid `/info` leaves this unset.
   */
  nearDepositTxHashes?: string[];
};

export type ApiPerpsGetActivitiesRequest = ApiPerpsActivityPageRequest & {
  addressByChain: Partial<Record<ApiPerpsChain, string>>;
};

export type ApiPerpsGetActivitiesResult = {
  activitiesByChain: Partial<Record<ApiPerpsChain, ApiPerpsActivitiesSnapshot>>;
};

export type ApiPerpsAssetContext = {
  percentChange24h?: number;
  fundingPercent?: string;
  fundingIntervalHours?: number;
  funding: string;
  openInterest: string;
  openInterestUsd?: string;
  prevDayPx: string;
  dayNtlVlm: string;
  premium: string;
  oraclePx: string;
  markPx: string;
  midPx: string | null;
  impactPxs: [string, string] | null;
  dayBaseVlm: string;
};

export type ApiPerpsListedAsset = {
  id: ApiPerpsAssetId;
  index: number;
  /** Canonical exchange action index resolved by the backend for this market. */
  wireAssetIndex?: number;
  /** Hyperliquid wire `coin` (display only — position/build routes use `id`). */
  name: string;
  chain: ApiPerpsChain;
  provider: ApiPerpsProvider;
  /** HIP-3 book id; empty string is the default Hyperliquid perps book. */
  dex: string;
  /** Display ticker (`xyz:TSLA` → `TSLA`). */
  symbol: string;
  /** Verified Hyperliquid icon URL, or null when the coin has no SVG. */
  image: string | null;
  /** Market accent derived from the asset icon, independent of price direction. */
  tintColor?: string;
  szDecimals: number;
  maxLeverage: number;
  marginTableId?: number;
  onlyIsolated?: boolean;
  isDelisted?: boolean;
  marginMode?: string;
  context: ApiPerpsAssetContext;
};

/** Enabled perps markets for one chain (sorted by dex, then universe index). */
export type ApiPerpsAssetsSnapshot = ApiPerpsListedAsset[];

export type ApiPerpsTradingAvailability = {
  isAvailable: boolean;
  reason?: 'PerpsTradingUnavailable' | 'PerpsUnsupportedAccount';
};

export type ApiPerpsMarketAsset = ApiPerpsListedAsset & {
  /** SDK trading support. Absent cached values do not establish availability. */
  tradingAvailability?: ApiPerpsTradingAvailability;
  displayName?: string;
  description?: string;
  label?: string;
  keywords?: string[];
  /** 1M close series, oldest first. Present on mover cards in `GET /perps/assets`. */
  sparkline?: number[];
};

export type ApiPerpsMarketSection = ApiMarketSection<ApiPerpsMarketAsset>;

/** The streamed prices of a market, which replace the ones in its `context` */
export type ApiPerpsLivePrice = Pick<ApiPerpsAssetContext, 'markPx' | 'midPx' | 'percentChange24h' | 'openInterestUsd'>;

/** Venue floors from `GET /perps/assets`. */
export type ApiPerpsLimits = {
  /** Gross CCTP deposit to open. The credit after the 0.2 fee meets `minPositionMarginUsdc`. */
  minOpenDepositUsdc: string;
  /**
   * An increase must be strictly greater than this (the CCTP fee).
   * The order it buys must still be worth `minPositionMarginUsdc`, the same floor as an open.
   */
  minIncreaseDepositUsdc: string;
  /**
   * Margin an open position must still hold after a change. A partial reduce may not
   * leave less. Closing the position is the close flow.
   */
  minPositionMarginUsdc: string;
};

export type ApiPerpsOnboardingStory = {
  id: string;
  url: string;
  /** First frame of `url`, shown until the video has a frame of its own. */
  preview: string;
  /** Seconds. */
  duration: number;
  bytes: number;
};

export type ApiPerpsOnboarding = {
  stories: ApiPerpsOnboardingStory[];
};

export type ApiPerpsGetAssetsResult = {
  assetsByChain: Partial<Record<ApiPerpsChain, ApiPerpsAssetsSnapshot>>;
  /** An empty list means no market sections are shown. */
  sections: ApiPerpsMarketSection[];
  limitsByChain: Record<ApiPerpsChain, ApiPerpsLimits>;
  /** Absent from backends and cached catalogues that predate the onboarding stories. */
  onboarding?: ApiPerpsOnboarding;
};

/** Open perp on one catalogue asset. Omitted from `POST /perps/asset` when the leg is flat. */
export type ApiPerpsOpenPosition = {
  side: ApiPerpsPositionSide;
  size: string;
  leverage?: number;
  isCross: boolean;
  entryPrice?: string;
  markPrice?: string;
  liquidationPrice?: string;
  positionValue?: string;
  unrealizedPnl?: string;
  marginUsed?: string;
  returnOnEquity?: string;
};

export type ApiPerpsAssetActivityKind = 'open' | 'increase' | 'reduce' | 'close' | 'liquidation';

export type ApiPerpsAssetWithdrawalStatus = 'pending' | 'completed' | 'unavailable';

/**
 * Journal context from a matching build/execute, overlaid onto `/perps/activities` when `orderId` matches.
 * Known fields only — same controlled set as backend `PerpsActivityContext`.
 */
export type ApiPerpsActivityContext = {
  side?: ApiPerpsPositionSide;
  notional?: string;
  fundingSource?: ApiPerpsFundingSource;
  depositAmount?: string;
  creditedAmount?: string;
  depositTxHash?: string;
  /** 1Click swap id. A Near Intents swap shows the same value as its Swap ID. */
  correlationId?: string;
  /** Deposit address the Near Intents explorer link is built from. */
  depositAddress?: string;
  /** A deposit memo has no documented explorer link. */
  depositMemo?: string;
  /** The swap the backend keeps for a Near Intents deposit. A deposit made before it kept one has none. */
  swapId?: string;
  requestedSize?: string;
  marginAmount?: string;
  leverage?: number;
  isCross?: boolean;
  fees?: {
    trading?: string;
    builder?: string;
    bridge?: string;
  };
  filledSize?: string;
  avgPrice?: string;
  /** Chain of `depositTxHash`: `arbitrum` for a CCTP burn, the origin chain for Near Intents. */
  depositChain?: string;
  /**
   * Position margin before the change, as the Hyperliquid terminal shows it.
   * Isolated `marginUsed` already includes unrealized P&L; a cross position adds it.
   */
  collateralBefore?: string;
  /** Position margin after the change, on the same basis. A close is `0`. */
  collateralAfter?: string;
  /** Exchange order id from the execute response. */
  oid?: number;
  /** Execute `status` (`filled`, `resting`, `ok`, or `error: ...`), stored so a poll does not read Hyperliquid. */
  orderStatus?: string;
  /** Set once Hyperliquid accepts the action. A pending row with this flag is not failed by the timeout. */
  isSuccess?: boolean;
  leverageBefore?: number;
  leverageAfter?: number;
  fromLeverage?: number;
  toLeverage?: number;
  sizeBefore?: string;
  sizeAfter?: string;
  releasedMargin?: string;
  withdrawAmount?: string;
  withdrawTxHash?: string;
  withdrawStatus?: ApiPerpsAssetWithdrawalStatus;
  error?: string;
};

/** One journal row from `POST /perps/enrichActivities`. `context` is the stored record. */
export type ApiPerpsActivityJournalContext = {
  /** Journal id of the row. An activity is matched by `orderId`. */
  id: string;
  journalActivityId: string;
  positionId: string;
  orderId?: number;
  context: ApiPerpsActivityContext;
};

export type ApiPerpsEnrichActivitiesResult = {
  contexts: ApiPerpsActivityJournalContext[];
};

export type ApiPerpsAssetActivity = {
  id: string;
  orderId?: number;
  fillIds?: number[];
  /** Hyperliquid transaction of the trade. A TWAP trade has none. */
  txHash?: string;
  assetId?: ApiPerpsAssetId;
  /** Hyperliquid wire `coin` from the backend (catalogue `name`). */
  coin?: string;
  dex: string;
  kind: ApiPerpsAssetActivityKind;
  /**
   * Set on a `reduce` that a liquidation forced, so the rest of the position stays open.
   * The liquidation that ends the position has the kind `liquidation` instead.
   */
  isLiquidation?: boolean;
  side: ApiPerpsPositionSide;
  timestamp: number;
  leverage?: number;
  isCross?: boolean;
  collateralBefore?: string;
  collateralAfter?: string;
  /** Absolute position size before an increase or reduce. */
  positionSizeBefore?: string;
  /** Absolute position size after an increase or reduce. */
  positionSizeAfter?: string;
  /**
   * USDC added to the position on an increase, or withdrawn on a reduce.
   * Absent when no bridge ledger row sits on the matching side of the fill.
   */
  transferredAmount?: string;
  deposit?: {
    grossAmount: string;
    bridgeFee: string;
    creditedAmount: string;
    /** Chain `txHash` was broadcast on. `arbitrum` for a CCTP burn, the origin chain for Near Intents. */
    chain?: string;
    txHash?: string;
    /** 1Click swap id. A Near Intents swap shows the same value as its Swap ID. */
    correlationId?: string;
    /** Deposit address the Near Intents explorer link is built from. Absent for a CCTP burn. */
    depositAddress?: string;
    /** A deposit memo has no documented explorer link, as for a Near Intents swap. */
    depositMemo?: string;
  };
  withdrawal?: {
    amount: string;
    bridgeFee: string;
    receivedAmount: string;
    txHash?: string;
    status: ApiPerpsAssetWithdrawalStatus;
  };
  entryPrice?: string;
  exitPrice?: string;
  size?: string;
  notional?: string;
  realizedPnl?: string;
  fees?: {
    trading?: string;
    builder?: string;
    bridge?: string;
  };
  positionOpenedAt?: number;
  /** Journal row matched by `orderId`, when we built/executed this trade. */
  journalActivityId?: string;
  positionId?: string;
  /** Full journal context (leverage, deposit/withdraw, before/after snapshots). */
  context?: ApiPerpsActivityContext;
  /** A journal row that failed and has no Hyperliquid fill. A venue fill leaves this unset. */
  status?: 'failed';
};

export type ApiPerpsGetAssetRequest = {
  address: string;
  /** Catalogue row id from `GET /perps/assets`. */
  asset: ApiPerpsAssetId;
  chain: ApiPerpsChain;
  /** Language of `asset.description`; English when omitted or when no translation exists. */
  langCode?: LangCode;
  startTime?: number;
  endTime?: number;
  cursor?: string;
  limit?: number;
};

/** One catalogue asset, the caller's open leg on it, and that asset's activity. */
export type ApiPerpsAssetDetail = {
  address: string;
  asset: ApiPerpsMarketAsset;
  position?: ApiPerpsOpenPosition;
  activities: ApiPerpsAssetActivity[];
  nextCursor?: string;
};

export type ApiPerpsGetAssetChartRequest = {
  asset: ApiPerpsAssetId;
  chain: ApiPerpsChain;
  period: ApiPriceHistoryPeriod;
};

/**
 * Quote for the order ticket, before `/perps/position/build` or `/perps/position/modify/build`.
 * An open or increase sends `depositAmount`: the credit after the 0.2 fee is the margin, or the whole amount with
 * `fundingSource: 'balance'`, and the order notional is that margin times leverage. A reduce sends `depositAmount`
 * as the margin to release, which sizes its order; what the order frees is withdrawn to Arbitrum.
 */
export type ApiPerpsEstimatePositionRequest = {
  /** Quote the exact open size without partial-reduction minimums. */
  close?: boolean;
  /** Reference price used to size the preview and estimate liquidation. */
  price?: string;
  chain: ApiPerpsChain;
  address: string;
  /** Catalogue row id from `GET /perps/assets`. */
  asset: ApiPerpsAssetId;
  /** Required for a new position. An open position uses its own side when omitted. */
  side?: ApiPerpsPositionSide;
  /**
   * Gross USDC about to be bridged, which must exceed the CCTP fee, the margin taken from the balance, the USDC a
   * Near Intents quote must deliver, or the margin a reduce releases.
   */
  depositAmount?: number | string;
  reduceOnly?: boolean;
  leverage?: number;
  /** Required for a new position. An open position keeps its margin mode when omitted. */
  isCross?: boolean;
  /**
   * `balance`: an open or increase posts the whole `depositAmount` from the balance.
   * `nearIntents`: an open or an increase asks 1Click for exactly `depositAmount` of perps USDC and pays the
   * quote's `amountIn` of `from`. Neither is used with a reduce or close.
   */
  fundingSource?: ApiPerpsFundingSource;
  /** Origin token id (`NewBackendId`) when `fundingSource` is `nearIntents`. */
  from?: string;
  /** Refund address on the origin chain. */
  fromAddress?: string;
  /** Swap slippage in percent. The backend defaults to 1. */
  swapSlippage?: number;
  /** The account's TON wallet. Its fee discount NFTs lower the quoted service fee, as they lower the order's. */
  feeDiscountAddress?: string;
};

/**
 * Quote for `POST /perps/position/modify/estimate`, before a leverage change is signed.
 * `depositAmount` is the gross USDC to bridge. The credit after the 0.2 fee is added
 * to the isolated position as margin. `"0"` when the new leverage needs no extra margin.
 */
export type ApiPerpsEstimateModifyPositionRequest = {
  chain: ApiPerpsChain;
  address: string;
  /** Catalogue row id from `GET /perps/assets`. */
  asset: ApiPerpsAssetId;
  leverage: number;
  /** `balance`: the extra margin comes from the book's spendable balance and `marginAmount` reports it. */
  fundingSource?: ApiPerpsFundingSource;
};

export type ApiPerpsEstimateModifyPositionResult = {
  /** Estimated USDC execution/bridge fees; excludes unquoted Arbitrum ETH gas. */
  estimatedFees?: ApiPerpsFees;
  /**
   * Gross CCTP deposit. The credit after the fee is the margin added to the position.
   * `"0"` when increasing leverage needs no top-up, and always with `fundingSource: 'balance'`.
   */
  depositAmount: string;
  /** Only with `fundingSource: 'balance'`: the margin the new leverage takes from the balance, `"0"` when none. */
  marginAmount?: string;
};

/** Hyperliquid order-ticket figures for the position this order would produce. */
export type ApiPerpsEstimatePositionResult = {
  /** Estimated USDC execution/bridge fees; absent if rates are unavailable. Excludes Arbitrum ETH gas. */
  estimatedFees?: ApiPerpsFees;
  /**
   * The service fee `estimatedFees.service` is quoted at, as the order's `builder.f` in tenths of a basis point.
   * Absent from a backend without fee discounts, which quotes the standard fee.
   */
  builderFee?: number;
  /** Notional of this order at the reference price. `0` when only leverage changes. */
  orderValue: string;
  /**
   * Initial margin this order posts (`orderValue / leverage`).
   * `0` for a reduce. For a leverage-only change, the position's new initial margin.
   */
  marginRequired: string;
  /** Rounded order size, or the open size when only leverage changes. */
  size: string;
  /** Resulting position. Omitted when the order flattens it or the price cannot be resolved. */
  liquidationPrice?: string;
  /** The build of this order will carry `setAbstraction`, which the review has to show. */
  switchesToUnified?: boolean;
  /** Present when `fundingSource` is `nearIntents`. The dry quote has no deposit address. */
  nearIntents?: ApiPerpsNearIntentsQuote;
};

export type ApiPerpsBuildPositionRequest = {
  chain: ApiPerpsChain;
  address: string;
  asset: ApiPerpsAssetId;
  side: ApiPerpsPositionSide;
  /**
   * Gross USDC burned on Arbitrum via CCTP. The floor is `limitsByChain.minOpenDepositUsdc`.
   * The credit after the 0.2 fee is the margin; the order notional is that margin times `leverage`.
   */
  depositAmount: number | string;
  /**
   * The price the order is expected to fill at, which the backend sizes the order at and sets its limit `slippage`
   * from. Without it the backend builds at its own mid.
   */
  price?: string;
  slippage?: number;
  leverage: number;
  isCross: boolean;
};

/**
 * Open funded by a Near Intents swap. `depositAmount` is the USDC that must arrive, as a bridge deposit's dollars.
 * The build quotes how much of `from` to send.
 */
export type ApiPerpsBuildNearPositionRequest = {
  chain: ApiPerpsChain;
  address: string;
  asset: ApiPerpsAssetId;
  side: ApiPerpsPositionSide;
  /** USDC that must arrive on the perps balance. The quote names the origin amount to send. */
  depositAmount: number | string;
  /**
   * The price the order is expected to fill at, which the backend sizes the order at and sets its limit `slippage`
   * from. Without it the backend builds at its own mid.
   */
  price?: string;
  slippage?: number;
  leverage: number;
  isCross: boolean;
  fundingSource: 'nearIntents';
  /** Origin token id (`NewBackendId`). */
  from: string;
  /** Refund address on the origin chain. */
  fromAddress: string;
  /** Swap slippage in percent. The backend defaults to 1. */
  swapSlippage?: number;
};

export type ApiPerpsBuildPositionResult = ApiPerpsExchangeBuild & {
  address: string;
  /** Journal row created on build; pass to execute and `/perps/position/attachTx`. */
  positionId: string;
  activityId: string;
  /** Absent when the open is funded by a Near Intents swap. That build carries `nearIntents` instead. */
  deposit?: ApiPerpsCctpDeposit;
  /** Live 1Click deposit. The client sends `amountIn` here, then execute waits for `amountOut` on the perps balance. */
  nearIntents?: ApiPerpsNearIntentsDeposit;
  approveBuilderFee?: ApiPerpsExchangeActionPayload;
  /**
   * Sign when present: CCTP often credits HyperCore spot; execute relays `usdClassTransfer`
   * before the perps order when the bridge credit is detected on spot.
   */
  spotToPerp?: ApiPerpsExchangeActionPayload;
  /**
   * Present when the order switches the account to Unified first: it never chose a mode and holds nothing the switch
   * could affect. Signed for this account only, and only when the reviewed quote has `switchesToUnified`. Execute
   * submits it once the deposit lands; `spotToPerp` still moves a deposit credited on spot if the switch is refused.
   */
  setAbstraction?: ApiPerpsExchangeActionPayload;
  /** Sign and submit before the open order (pairs with `leverage` / `isCross` on build). */
  updateLeverage: ApiPerpsExchangeActionPayload;
};

/**
 * Increase funded by a Near Intents swap. `depositAmount` is the USDC added to the position, as a bridge increase's
 * credit. The build quotes how much of `from` to send and keeps the position's leverage.
 */
export type ApiPerpsBuildNearModifyPositionRequest = {
  chain: ApiPerpsChain;
  address: string;
  asset: ApiPerpsAssetId;
  /** USDC that must arrive on the perps balance. The quote names the origin amount to send. */
  depositAmount: number | string;
  slippage?: number;
  fundingSource: 'nearIntents';
  /** Origin token id (`NewBackendId`). */
  from: string;
  /** Refund address on the origin chain. */
  fromAddress: string;
  /** Swap slippage in percent. The backend defaults to 1. */
  swapSlippage?: number;
};

/**
 * USDC from the wallet onto the HyperCore balance. No position.
 * Sign `deposit` and broadcast the Arbitrum burn. When `spotToPerp` is present,
 * sign it and submit it through `/perps/position/execute` with this gross amount.
 */
export type ApiPerpsBuildDepositRequest = {
  chain: ApiPerpsChain;
  address: string;
  /** Gross USDC. Must exceed the 0.2 CCTP fee. The credit lands on HyperCore. */
  amount: number | string;
};

export type ApiPerpsBuildDepositResult = {
  address: string;
  deposit: ApiPerpsCctpDeposit;
  spotToPerp?: ApiPerpsExchangeActionPayload;
};

/**
 * USDC from the HyperCore balance back to the account wallet. No position.
 * Sign `typedData` and submit `action`, `nonce` and the signature through
 * `/perps/position/execute`.
 */
export type ApiPerpsBuildBalanceWithdrawRequest = {
  chain: ApiPerpsChain;
  address: string;
  /** Gross USDC to send. Must exceed the 0.2 CCTP fee and leave the gas reserve. */
  amount: number | string;
};

export type ApiPerpsBuildBalanceWithdrawResult = ApiPerpsExchangeActionPayload & {
  address: string;
};

/**
 * Open from USDC already on the perps balance. `/perps/position/build` is the open
 * that arrives together with a wallet deposit. This one has no `deposit` and no `spotToPerp`.
 */
export type ApiPerpsOpenPositionRequest = {
  chain: ApiPerpsChain;
  address: string;
  asset: ApiPerpsAssetId;
  side: ApiPerpsPositionSide;
  /** USDC margin taken from the free perps balance. Notional is this times `leverage`. */
  amount: number | string;
  /**
   * The price the order is expected to fill at, which the backend sizes the order at and sets its limit `slippage`
   * from. Without it the backend builds at its own mid.
   */
  price?: string;
  slippage?: number;
  leverage: number;
  isCross: boolean;
};

export type ApiPerpsOpenPositionResult = ApiPerpsExchangeBuild & {
  address: string;
  /** Journal row created on build; pass to execute. */
  positionId: string;
  activityId: string;
  approveBuilderFee?: ApiPerpsExchangeActionPayload;
  updateLeverage: ApiPerpsExchangeActionPayload;
};

export type ApiPerpsBuildModifyPositionRequest = {
  chain: ApiPerpsChain;
  address: string;
  asset: ApiPerpsAssetId;
  /**
   * Gross USDC. On an increase, a CCTP deposit strictly above `limitsByChain.minIncreaseDepositUsdc`:
   * the credit after the 0.2 fee is added margin, and the order is that margin times the position leverage.
   * The position must still hold `limitsByChain.minPositionMarginUsdc`.
   * On a reduce, the margin to release and the gross USDC withdrawn to Arbitrum (must exceed the
   * 0.2 fee). With `leverage`, the gross from `/perps/position/modify/estimate`: a positive amount
   * is bridged and added to the isolated position before `updateLeverage`. `"0"` needs no top-up.
   */
  depositAmount?: number | string;
  /** The USDC reviewed for a leverage change with `fundingSource: 'balance'`, added to an isolated position. */
  marginAmount?: string;
  reduceOnly?: boolean;
  slippage?: number;
  /** New leverage. Keeps the position's cross/isolated mode. Pair with the estimate `depositAmount`. */
  leverage?: number;
  /**
   * `balance`: nothing is bridged. An increase takes `depositAmount` from the book's spendable balance in full as
   * margin; a leverage change sends no `depositAmount`, and an isolated position's top-up is `updateIsolatedMargin`.
   * Not used with `reduceOnly`.
   */
  fundingSource?: ApiPerpsFundingSource;
};

export type ApiPerpsBuildModifyPositionResult = {
  address: string;
  /** Journal row created on build; pass to execute and `/perps/position/attachTx`. */
  positionId: string;
  activityId: string;
  /** Absent when the increase is funded by a Near Intents swap. That build carries `nearIntents` instead. */
  deposit?: ApiPerpsCctpDeposit;
  /** Live 1Click deposit of an increase. The client sends `amountIn`; the monitor waits for `amountOut`. */
  nearIntents?: ApiPerpsNearIntentsDeposit;
  approveBuilderFee?: ApiPerpsExchangeActionPayload;
  spotToPerp?: ApiPerpsExchangeActionPayload;
  /** Present when `leverage` is set on build. */
  updateLeverage?: ApiPerpsExchangeActionPayload;
  /**
   * Adds margin to the isolated position: the CCTP credit of a leverage decrease funded from the wallet, or the
   * top-up a balance-funded one takes from the balance. Sign and pass to execute with `updateLeverage`.
   */
  updateIsolatedMargin?: ApiPerpsExchangeActionPayload;
} & Partial<ApiPerpsExchangeBuild>;

export type ApiPerpsBuildClosePositionRequest = {
  chain: ApiPerpsChain;
  address: string;
  asset: ApiPerpsAssetId;
  slippage?: number;
};

export type ApiPerpsBuildWithdrawalRequest = {
  chain: ApiPerpsChain;
  address: string;
  asset: ApiPerpsAssetId;
  /** Original gross reduction amount. Omit only for recovery of a full close. */
  amountUsdc?: string;
};

export type ApiPerpsBuildWithdrawalResult = {
  address: string;
  withdraw?: ApiPerpsWithdrawPermit;
};

/** Signed HL wire action from close/build — `{ type: 'order', orders, grouping }`. */
export type ApiPerpsCloseOrderAction = {
  type: 'order';
  orders: unknown[];
  grouping: string;
};

export type ApiPerpsCloseWithdrawAction = {
  type: 'sendToEvmWithData';
};

export type ApiPerpsBuildClosePositionResult = ApiPerpsExchangeBuild & {
  address: string;
  /** Journal row created on build; pass to close/execute. */
  positionId: string;
  activityId: string;
  action: ApiPerpsCloseOrderAction & Record<string, unknown>;
  /** Sign and send with `close/execute` while the account has not approved the builder fee. */
  approveBuilderFee?: ApiPerpsExchangeActionPayload;
};

/**
 * After the deposit broadcast succeeds, while the monitor is still waiting for the credit.
 * Writes `depositTxHash` (and optionally `withdrawTxHash`) onto the journal activity.
 */
export type ApiPerpsAttachTxRequest = {
  chain: ApiPerpsChain;
  address: string;
  positionId: string;
  activityId: string;
  /** Hash of the deposit broadcast: an Arbitrum burn, a TON message hash, or a Solana signature. */
  depositTxHash?: string;
  /** Optional client-supplied Arb mint hash; normally filled after CCTP credit lands. */
  withdrawTxHash?: string;
};

export type ApiPerpsAttachTxResult = {
  address: string;
  positionId: string;
  activityId: string;
  context: ApiPerpsActivityContext;
};

export type ApiPerpsExecutePositionRequest = {
  chain: ApiPerpsChain;
  address: string;
  /**
   * Journal ids from the matching build. Required for open/modify/leverage executes;
   * omitted for HyperCore balance withdraw (`sendToEvmWithData`) and a plain balance deposit.
   */
  positionId?: string;
  activityId?: string;
  /** Omitted when execute submits `updateLeverage` without an order. */
  action?: Record<string, unknown>;
  nonce?: number;
  signature?: ApiPerpsExchangeSignature;
  approveBuilderFee?: ApiPerpsSignedExchangeAction;
  /**
   * Gross Arb CCTP deposit from build, or the Near Intents USDC credit. An open or an increase
   * stores the signed order and returns `accepted`; the monitor waits for the credit, then submits it.
   * Omit when opening from the perps balance, when the leverage estimate is `"0"`, for
   * reduce-only, and for a HyperCore balance withdrawal.
   */
  depositAmount?: number | string;
  /** Signed `spotToPerp` from build — required on execute when CCTP credits spot USDC. */
  spotToPerp?: ApiPerpsSignedExchangeAction;
  /** Signed `setAbstraction` from build — submitted once the deposit lands, before anything else. */
  setAbstraction?: ApiPerpsSignedExchangeAction;
  /** Signed `updateLeverage` from build — submit before the open order when leverage was set on build. */
  updateLeverage?: ApiPerpsSignedExchangeAction;
  /**
   * Signed isolated-margin top-up from a leverage-decrease build. Execute submits it after
   * the CCTP credit is in perps margin and before `updateLeverage`.
   */
  updateIsolatedMargin?: ApiPerpsSignedExchangeAction;
  /**
   * `balance`: the build took its margin from the HyperCore balance. Nothing is bridged, so
   * `depositAmount` and `spotToPerp` are refused, and `updateIsolatedMargin` comes with the
   * `updateLeverage` of the same position instead of a deposit.
   * `nearIntents`: `depositAmount` is the quote's USDC credit. An open or an increase returns
   * `accepted` and a monitor waits for that credit. An open sends `setAbstraction` when the
   * build returned it. `spotToPerp` is refused.
   * `bridge` is the default when `depositAmount` is set: an open or an increase returns `accepted`
   * the same way.
   */
  fundingSource?: ApiPerpsFundingSource;
};

export type ApiPerpsCctpCreditSurface = 'perps_withdrawable' | 'spot_usdc';

export type ApiPerpsExecuteDepositWait = {
  status: 'credited';
  grossDepositAmountUsdc: string;
  creditedAmountUsdc: string;
  baselineWithdrawableUsdc: string;
  /** Snapshot at execute start; deposit wait compares `spotUsdcTotal` delta to this. */
  baselineSpotUsdc: string;
  /** Where the bridge credit was observed (`spot_usdc` is normal on unified accounts). */
  creditSurface: ApiPerpsCctpCreditSurface;
  waitedMs: number;
};

/**
 * `POST /perps/position/execute`. An open or an increase that still needs a bridge or Near Intents
 * credit returns `status: 'accepted'` and `activityId` at once. The fill fields are present when
 * execute itself finished the order.
 */
export type ApiPerpsExecutePositionResult = {
  address: string;
  /**
   * Journal activity this execute belongs to. Poll `POST /perps/checkActivityStatus` with it
   * while `status` is `accepted`. Absent for a HyperCore balance withdraw, which has no journal row.
   */
  activityId?: string;
  oid?: number;
  /**
   * `accepted`: a bridge or Near Intents open or increase whose credit is still arriving. The order is
   * submitted when the perps balance shows it; the activity status is how the client learns
   * the outcome. `ok` is an execute that already finished.
   */
  status: string;
  filledSize?: string;
  avgPrice?: string;
  approveBuilderFee?: Record<string, unknown>;
  updateLeverage?: Record<string, unknown>;
  updateIsolatedMargin?: Record<string, unknown>;
  /** Present when execute waited for CCTP before touching Hyperliquid. */
  depositWait?: ApiPerpsExecuteDepositWait;
  rawResponse: Record<string, unknown>;
};

/** `POST /perps/checkActivityStatus`. `activityStatus` says whether to keep polling. */
export type ApiPerpsCheckActivityStatusResult = {
  /** `pending` while the monitor is still working. Polling stops at `completed` or `failed`. */
  activityStatus: 'inited' | 'pending' | 'completed' | 'failed';
  oid?: number;
  /** Order result: `filled`, `resting`, `ok`, or `error: ...`. Absent until the monitor stores it. */
  status?: string;
  filledSize?: string;
  avgPrice?: string;
  /** Bridge delivery of a withdrawal's USDC to the wallet. Absent while the backend does not track it. */
  withdrawStatus?: ApiPerpsAssetWithdrawalStatus;
};

export type ApiPerpsExecuteClosePositionRequest = {
  chain: ApiPerpsChain;
  address: string;
  /** Journal ids from the matching close/reduce build. Required for the order phase. */
  positionId?: string;
  activityId?: string;
  /** Required for phase 1 (`action.type === 'order'` from close/build). Omit for CCTP withdraw. */
  asset?: ApiPerpsAssetId;
  action: Record<string, unknown>;
  nonce: number;
  signature: ApiPerpsExchangeSignature;
  /** Arb recipient for CCTP after close; defaults to `address` on the backend. */
  destination?: string;
  /** Partial reduce from modify/build — skip flat wait before optional CCTP withdraw. */
  skipPositionFlatWait?: boolean;
  approveBuilderFee?: ApiPerpsSignedExchangeAction;
};

export type ApiPerpsExecuteClosePhase = 'awaiting_withdraw_signature' | 'completed' | 'withdraw_unavailable';

export type ApiPerpsExecuteCloseSettleWait = {
  status: 'position_flat';
  asset: ApiPerpsAssetId;
  waitedMs: number;
};

export type ApiPerpsExecuteCloseWithdrawWait = {
  surface: ApiPerpsCctpCreditSurface;
  amountUsdc: string;
  waitedMs: number;
};

export type ApiPerpsExecuteClosePositionResult = {
  address: string;
  phase: ApiPerpsExecuteClosePhase;
  /** Phase 1: signed close or reduce order submitted to Hyperliquid. */
  close?: ApiPerpsExecutePositionResult;
  /** Phase 1: CCTP withdraw permit after the order settled on HyperCore. */
  withdraw?: ApiPerpsWithdrawPermit;
  /** Phase 1: full close only — wait until the perp leg is flat before withdraw. */
  closeSettleWait?: ApiPerpsExecuteCloseSettleWait;
  /** Phase 1: time to read HyperCore for the CCTP amount and source before answering. */
  closeWithdrawWait?: ApiPerpsExecuteCloseWithdrawWait;
  /** Phase 2: CCTP withdraw relay result. */
  withdrawResult?: ApiPerpsExecutePositionResult;
};

export type ApiPerpsModifyPositionResult =
  | (ApiPerpsExecutePositionResult & { depositTxHash?: string })
  | { error: string };

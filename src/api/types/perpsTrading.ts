import type { ApiChain } from './misc';
import type {
  ApiPerpsBuildClosePositionRequest,
  ApiPerpsBuildModifyPositionRequest,
  ApiPerpsBuildNearModifyPositionRequest,
  ApiPerpsBuildNearPositionRequest,
  ApiPerpsBuildPositionRequest,
  ApiPerpsFundingSource,
  ApiPerpsLimits,
  ApiPerpsMarketAsset,
  ApiPerpsMarketSection,
  ApiPerpsOnboarding,
  ApiPerpsOpenPositionRequest,
  ApiPerpsPosition,
  ApiPerpsPositionSide,
  ApiPerpsQuoteFunding,
  ApiPerpsTradeActivity,
  ApiPerpsTradingAvailability,
} from './perps';

export type ApiPerpsOperationKind = 'open' | 'increase' | 'reduce' | 'close' | 'leverage';

export type ApiPerpsFees = {
  exchange?: string;
  service?: string;
  trading: string;
  bridge?: string;
  /** Hyperliquid's fee on the account's first outbound transfer, when a withdrawal the order makes pays it. */
  firstTransfer?: string;
  total: string;
};

export type ApiPerpsLeverageEstimate = { leverage: number; liquidationPrice?: string };

/** A balance draft needs no wallet funds: its required amounts are `"0"` and no wallet balance is read. */
export type ApiPerpsFundingRequirements = {
  requiredUsdc: string;
  /** The CCTP bridge fee that `requiredUsdc` includes. `"0"` when nothing is bridged. */
  requiredBridgeFeeUsdc: string;
  /** Paymaster cost in USDC when the deposit is gasless. `"0"` when the wallet pays gas in ETH. */
  requiredGasUsdc: string;
  /** Deposit gas in ETH when the wallet pays it. `"0"` when the deposit is gasless or deposits nothing. */
  requiredEth: string;
  /** USD value of `requiredEth`. */
  requiredEthUsd: string;
  /** Arbitrum wallet USDC, or the book's spendable HyperCore USDC for a balance draft. */
  usdcBalance: string;
  /**
   * Maximum opening collateral: wallet USDC after the shared deposit bridge fee and any gasless paymaster reserve, or
   * for a balance draft the book's spendable USDC after trading-fee headroom at the draft's leverage.
   */
  availableCollateral?: string;
  /** Arbitrum wallet ETH; `"0"` for a balance draft. */
  ethBalance: string;
  needsUsdc: boolean;
  needsEth: boolean;
};

export type ApiPerpsReceiptDetails = {
  fees?: ApiPerpsFees;
  /** Net USDC delivered after the withdrawal bridge fee. */
  receiveAmount?: string;
  /** USDC deposited by this operation that was not allocated to the position or spent on fees. */
  remainingCollateral?: string;
  /**
   * How far the fill went from the reviewed price, as a signed fraction: negative is worse for the user.
   * Set from `PERPS_SLIPPAGE_SHOWN_FROM`.
   */
  slippage?: string;
  /** The reviewed price `slippage` is measured from. */
  reviewedPrice?: string;
};

/** Normalized account position with collateral and P&L separate from position notional. */
export type ApiPerpsAccountPosition = {
  id: string;
  assetId: string;
  dex: string;
  side: ApiPerpsPositionSide;
  size: string;
  collateral: string;
  equity: string;
  isNearLiquidation?: boolean;
  returnOnEquity?: string;
  /** Net funding since the position opened: positive was received, negative was paid. */
  funding?: string;
  raw: ApiPerpsPosition;
};

export type ApiPerpsMarketSnapshot = {
  assets: ApiPerpsMarketAsset[];
  marketSections: ApiPerpsMarketSection[];
  limits: ApiPerpsLimits;
  /** Original catalogue fetch time; zero when freshness cannot be established. */
  assetsFetchedAt: number;
  onboarding?: ApiPerpsOnboarding;
};

/**
 * What one withdrawal can send from the HyperCore balance to the wallet. The backend debits a single source, native
 * `withdrawable` or free spot USDC, and keeps its gas reserve and any first transfer fee there.
 */
export type ApiPerpsBalanceWithdrawalPreview = {
  /** The larger source. Money in the other one takes a second withdrawal. */
  balance: string;
  /** Gross USDC sent: `balance` less the gas reserve and `firstTransferFee`. */
  amount: string;
  /** CCTP forwarding fee taken from `amount`. */
  bridgeFee: string;
  /** Hyperliquid's fee on the account's first outbound transfer, debited on top of `amount`. Absent once it is paid. */
  firstTransferFee?: string;
  /** Net USDC delivered: `amount` less `bridgeFee`. */
  receiveAmount: string;
};

export type ApiPerpsBalanceWithdrawalQuote = ApiPerpsBalanceWithdrawalPreview & {
  id: string;
  accountId: string;
  /** The account's Arbitrum wallet, which receives the USDC. */
  destination: string;
  expiresAt: number;
};

/** The account's positions, totals and Hyperliquid balances. Monetary values are decimal strings in USD. */
export type ApiPerpsAccountSnapshot = {
  abstractionMode?: string;
  /** USDC each book (`''` is the native book) can post as margin from the HyperCore balance; missing means none. */
  spendableUsdcByDex?: Record<string, string>;
  /** Absent unless the balance exceeds the minimum a withdrawal is offered for. */
  balanceWithdrawal?: ApiPerpsBalanceWithdrawalPreview;
  /** Free USDC in the withdrawal source when it is below the minimum. */
  belowMinimumWithdrawalBalance?: string;
  /** Account signing support, independent of balances and market availability. */
  tradingAvailability?: ApiPerpsTradingAvailability;
  positions: ApiPerpsAccountPosition[];
  totalEquity: string;
  totalPnl: string;
  totalReturnOnEquity?: string;
  timestamp: number;
  unavailableDexs: string[];
};

/** Account snapshot shared by web, iOS, and Android, together with the market catalogue it was resolved against. */
export type ApiPerpsSnapshot = ApiPerpsMarketSnapshot & ApiPerpsAccountSnapshot;

export type ApiPerpsDraftRequest = {
  assetId: string;
  side: ApiPerpsPositionSide;
  amount: string;
  leverage: number;
  editing?: boolean;
  /** Change leverage while preserving the current position size. */
  leverageOnly?: boolean;
  close?: boolean;
  fraction?: number;
  reset?: boolean;
  /**
   * Margin source of an open, increase or leverage change. Absent and `bridge` are a CCTP deposit.
   * A Near Intents deposit is `depositFrom`, not this field. Reductions ignore it.
   */
  funding?: ApiPerpsFundingSource;
  /**
   * Origin token of an open funded by a Near Intents swap. `amount` is that token, not USDC collateral.
   * The estimate posts the quote's USDC out as the whole margin.
   */
  depositFrom?: ApiPerpsNearDepositDraft;
  /**
   * How far the order may fill from the reviewed price, as a fraction of it. Defaults to `PERPS_DEFAULT_SLIPPAGE`
   * and is capped at `PERPS_REVIEW_PRICE_TOLERANCE`.
   */
  slippage?: number;
};

/** The origin token a Near Intents open swaps. `tokenId` is `from` on the estimate and the build. */
export type ApiPerpsNearDepositDraft = {
  tokenId: string;
  symbol: string;
  decimals: number;
  blockchain: string;
  contract?: string;
};

/** Gross deposit or released-margin inputs, resolved against the latest account position by the SDK. */
export type ApiPerpsTradeIntent =
  | { kind: 'open'; assetId: string; side: ApiPerpsPositionSide; depositAmount: string; leverage: number }
  | { kind: 'increase' | 'reduce'; assetId: string; amount: string }
  | { kind: 'leverage'; assetId: string; leverage: number }
  | { kind: 'close'; assetId: string };

export type ApiPerpsQuote = {
  id: string;
  accountId: string;
  assetId: string;
  /** Canonical exchange index pinned from the catalogue used for this review. */
  wireAssetIndex?: number;
  kind: ApiPerpsOperationKind | 'unchanged';
  side: ApiPerpsPositionSide;
  leverage: number;
  previousLeverage?: number;
  isCross: boolean;
  inputAmount: string;
  collateral: string;
  previousCollateral?: string;
  /** Margin of the resulting position: the previous margin plus the backend estimate's `marginRequired`. */
  estimatedCollateral?: string;
  /**
   * Deposited USDC left free on Hyperliquid after the order's margin and estimated trading fees. Set only when the
   * margin and the fees are both estimated and the result is not negative, and never on a balance-funded quote.
   */
  estimatedRemainingCollateral?: string;
  /** USDC a reduce or close should deliver to the wallet after trading and bridge fees. */
  estimatedReceiveAmount?: string;
  estimatedFees?: ApiPerpsFees;
  /** Arbitrum gas of the deposit userOp, in ETH. Set when the wallet pays that gas. */
  estimatedNetworkFeeEth?: string;
  /** USD value of `estimatedNetworkFeeEth`; absent while the ETH price is unknown. */
  estimatedNetworkFeeUsd?: string;
  /** Paymaster cost of the deposit, in USDC. Set when the wallet pays gas in USDC. */
  estimatedNetworkFeeUsdc?: string;
  fundingRequirements?: ApiPerpsFundingRequirements;
  previousFunding?: string;
  equity?: string;
  /** Current unrealized P&L, before execution/withdrawal fees; never the position equity. */
  profitLoss?: string;
  returnOnEquity?: string;
  size: string;
  previousSize?: string;
  orderSize?: string;
  notional: string;
  previousNotional?: string;
  markPrice: string;
  /** Limit price of the market order at `slippage` from the reviewed mid; signing never exceeds it. */
  worstPrice?: string;
  /** Share of the mid that `worstPrice` is away from it. Set together with `worstPrice`. */
  slippage?: number;
  /** Mid of the market that `worstPrice` is measured from; the build's own mid is checked against it. */
  referencePrice?: string;
  entryPrice?: string;
  /** Current position's liquidation price, not the reviewed target position's price. */
  liquidationPrice?: string;
  /** Backend estimate of the liquidation price after the reviewed order. */
  estimatedLiquidationPrice?: string;
  /** Gross wallet deposit, or the margin a balance-funded quote takes from the HyperCore balance. */
  paymentAmount: string;
  /** What a balance-funded quote takes from the HyperCore balance: its margin and estimated trading fee. */
  estimatedBalanceCharge?: string;
  /** Released margin cannot be quoted until the reduce/close has settled. */
  receiveStatus?: 'pending' | 'available';
  /**
   * CCTP forwarding fee of the quote's bridge leg: a deposit, or the withdrawal of a reduce or close. `"0"` on a
   * balance-funded quote.
   */
  bridgeFee: string;
  /** `balance` posts margin already on HyperCore. `nearIntents` posts the USDC a 1Click swap credits. */
  funding?: ApiPerpsQuoteFunding;
  /**
   * Origin token and the amounts of a Near Intents deposit. `amountOut` is the USDC credited. `amountIn` is the most
   * of the token the order takes and the wallet must hold: the dry quote with `PERPS_NEAR_INTENTS_ORIGIN_TOLERANCE` on
   * top. The wallet sends what the live quote of the build names, which the order's operation records.
   */
  nearIntents?: {
    tokenId: string;
    symbol: string;
    decimals: number;
    blockchain: string;
    contract?: string;
    amountIn: string;
    amountOut: string;
  };
  /** Build body of a Near Intents open. `depositAmount` is the reviewed USDC; the live quote names the origin amount. */
  openFromNearIntents?: ApiPerpsBuildNearPositionRequest;
  /**
   * Build body of a Near Intents increase. `depositAmount` is the reviewed USDC added to the position.
   * The live quote names the origin amount, and the position keeps its leverage.
   */
  increaseFromNearIntents?: ApiPerpsBuildNearModifyPositionRequest;
  /** The order also switches the whole Hyperliquid account to Unified. A build must agree, and the review shows it. */
  switchesToUnified?: boolean;
  expiresAt: number;
  createdAt: number;
  open?: ApiPerpsBuildPositionRequest;
  /** A balance-funded open, built through `/perps/position/open`. */
  openFromBalance?: ApiPerpsOpenPositionRequest;
  modify?: ApiPerpsBuildModifyPositionRequest;
  close?: ApiPerpsBuildClosePositionRequest;
};

export type ApiPerpsOperation = {
  id: string;
  accountId: string;
  /** `PERPS_BALANCE_WITHDRAWAL_ASSET_ID` for a `withdraw`, which involves no market. */
  assetId: string;
  kind: ApiPerpsOperationKind | 'withdraw';
  state: 'running' | 'completed' | 'partial' | 'unknown' | 'failed';
  stage: 'preparing' | 'deposit' | 'trade' | 'withdrawal' | 'finished';
  createdAt: number;
  depositTxHash?: string;
  /** Chain of `depositTxHash`. A CCTP burn is Arbitrum; a Near Intents deposit is the origin chain. */
  depositChain?: ApiChain;
  /** 1Click deposit from the build. The receipt shows it before the history activity arrives. */
  nearDeposit?: {
    correlationId: string;
    depositAddress: string;
    depositMemo?: string;
  };
  /** Explicit user acknowledgement releases the trading lock without resolving or replaying this operation. */
  acknowledgedAt?: number;
  orderId?: number;
  /** Size of the order sent to Hyperliquid. A trade found by reconciliation is a partial fill when it is smaller. */
  submittedOrderSize?: string;
  /** Venue response retained for rejection diagnostics and read-only reconciliation. */
  orderStatus?: string;
  filledSize?: string;
  positionSize?: string;
  averagePrice?: string;
  withdrawalAmount?: string;
  /** Exact gross released by a reduction; retained for withdrawal-only recovery. */
  withdrawalRequestedAmount?: string;
  /** The figures the user reviewed for a `withdraw`. */
  balanceWithdrawal?: ApiPerpsBalanceWithdrawalQuote;
  /** Journal activity of a `withdraw`, which `perpsCheckBalanceWithdrawalBridge` reads the bridge status of. */
  bridgeActivityId?: string;
  error?: string;
};

export type ApiPerpsFill = {
  /** Backend grouped-trade id from `/perps/activities` (`trade.id`). */
  activityId: string;
  assetId?: string;
  leverage?: number;
  collateralBefore?: string;
  collateralAfter?: string;
  deposit?: ApiPerpsTradeActivity['deposit'];
  withdrawal?: ApiPerpsTradeActivity['withdrawal'];
  bridgeFee?: string;
  receiptFees?: ApiPerpsFees;
  coin: string;
  oid?: number;
  /** Hyperliquid transaction of the trade, which the explorer opens. A TWAP trade has none. */
  txHash?: string;
  time: number;
  px?: string;
  size?: string;
  closedPnl?: string;
  fee?: string;
  feeToken: string;
  eventKind: 'opened' | 'increased' | 'reduced' | 'closed' | 'liquidated';
  /** A `reduced` trade that a liquidation forced. The rest of the position stays open, unlike after `liquidated`. */
  isPartialLiquidation?: boolean;
  positionSide: 'long' | 'short';
  netPnl?: string;
  /** Executed quantity × fill price; this is trade notional, not collateral. */
  notional?: string;
  sizeBefore?: string;
  sizeAfter?: string;
  /** Before/after sizes valued at this execution's price, not historical margin. */
  notionalBefore?: string;
  notionalAfter?: string;
  /** Expected liquidation price after an open. */
  liquidationPrice?: string;
  /** Liquidation price before a size/leverage change. */
  liquidationPriceBefore?: string;
  /** Liquidation price after a size/leverage change. */
  liquidationPriceAfter?: string;
  entryPrice?: string;
  positionOpenedAt?: number;
  /** A journal row that failed and has no Hyperliquid fill. A venue fill leaves this unset. */
  status?: 'failed';
};

export type ApiPerpsActivityHistory = {
  fills: ApiPerpsFill[];
  nextCursor?: string;
  /** True when the page has any trade, rendered or not, or older pages. */
  hasActivity: boolean;
};

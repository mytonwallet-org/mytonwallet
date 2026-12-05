/** Arbitrum One: the chain of the USDC bridge and of Hyperliquid's user-signed actions. */
export const HYPERLIQUID_BRIDGE_CHAIN_ID = 42161;

/** Fee in bps / 10, so 88 = 0.088% */
export const HYPERLIQUID_BUILDER_ORDER_FEE = 88;

/** HL SDK + CCTP deposit assembly on perps position build routes (default fetch timeout is 10s). */
export const PERPS_BUILD_REQUEST_TIMEOUT_MS = 60_000;

/** Matches backend `HYPERLIQUID_DEPOSIT_WAIT_TIMEOUT_MS` plus HTTP margin. */
export const PERPS_EXECUTE_DEPOSIT_WAIT_TIMEOUT_MS = 200_000;

/** How often a client asks `POST /perps/checkActivityStatus` after execute returns `accepted`. */
export const PERPS_ACTIVITY_STATUS_POLL_INTERVAL_MS = 2_000;

/** Matches backend `HYPERLIQUID_WITHDRAW_ARB_WAIT_TIMEOUT_MS` plus HTTP margin. */
export const PERPS_WITHDRAW_EXECUTE_TIMEOUT_MS = 200_000;

/** Matches backend `NEAR_INTENTS_DEPOSIT_WAIT_TIMEOUT_MS` (10 min) plus the order and HTTP margin. */
export const PERPS_NEAR_INTENTS_EXECUTE_TIMEOUT_MS = 10 * 60 * 1000;

export const PERPS_TRADE_LOOKUP_INTERVAL_MS = 5_000;

/**
 * How long after an operation starts its trade can happen: the snapshot read and build, then the backend's wait of up
 * to 180 s for the deposit, then the order. The backend never places the order after its wait.
 */
export const PERPS_TRADE_WINDOW_MS = 5 * 60_000;

/** Phase-1 close/execute: backend polls until flat + withdrawable (see `HYPERLIQUID_CLOSE_SETTLE_EXECUTE_TIMEOUT_MS`). */
export const PERPS_CLOSE_EXECUTE_TIMEOUT_MS = 195_000;

/** Widest slippage of a market order from the reviewed mid, whatever the review asks for. */
export const PERPS_REVIEW_PRICE_TOLERANCE = '0.05';

/**
 * Slippage a reviewed build asks of the backend's own mid. It stays below the reviewed tolerance, so a mid that moves
 * by up to half a percent between review and build still yields a limit within the reviewed worst price.
 */
export const PERPS_BUILD_PRICE_TOLERANCE = '0.045';

/** How far a market order may fill from the reviewed mid unless the review sets another bound. */
export const PERPS_DEFAULT_SLIPPAGE = 0.05;

/** The bounds the review offers, as fractions of the reviewed mid. */
export const PERPS_SLIPPAGE_OPTIONS = [0.005, 0.01, 0.02, 0.05];

/**
 * Share of a Near Intents deposit's dry quote that the review adds to its origin amount. The live quote of the build
 * may name up to that much of the token, and the wallet must hold it.
 */
export const PERPS_NEAR_INTENTS_ORIGIN_TOLERANCE = '0.02';

/** Share of the position's value a leverage decrease reviews above the margin it needs when previewed. */
export const PERPS_LEVERAGE_MARGIN_HEADROOM = '0.005';

export const PERPS_CCTP_FORWARD_FEE_USDC = 0.2;

/** Matches backend `HYPERLIQUID_CCTP_WITHDRAW_GAS_RESERVE_USDC`, which a balance withdrawal leaves on its source. */
export const PERPS_CCTP_WITHDRAW_GAS_RESERVE_USDC = 0.03;

/** The backend submits a signed action once, so the venue's refusal of it means no funds moved. */
export function isPerpsVenueRejection(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith('[HL_EXCHANGE_ERROR]');
}

/** Operation `assetId` of a balance withdrawal. Catalogue asset IDs always start with `hyperliquid:`. */
export const PERPS_BALANCE_WITHDRAWAL_ASSET_ID = 'USDC';

/** CCTP bridge fee in Arbitrum USDC base units (6 decimals). */
export const PERPS_CCTP_FORWARD_FEE_USDC_BASE_UNITS = 200_000n;

/** Conservative USDC reserve when a Pimlico gas quote is unavailable during funding checks. */
export const PERPS_GASLESS_GAS_FALLBACK_USDC = '0.5';

export function getPerpsOrderError(status: string): string {
  if (status === 'minTradeNtlRejected' || status.includes('minimum value of $10')) return 'PerpsOrderTooSmall';
  if (status === 'iocCancelRejected' || status.includes('could not immediately match')
    || status.includes('No liquidity available')) return 'PerpsOrderNotFilled';
  if (status === 'perpMarginRejected' || status.includes('Insufficient margin')) return 'PerpsInsufficientMargin';
  if (status === 'reduceOnlyRejected' || status.includes('Reduce only order')) return 'PerpsPositionChanged';
  return 'PerpsOrderRejected';
}

export const PERPS_CCTP_EXTENSION_ADDRESS = '0xA95d9c1F655341597C94393fDdc30cf3c08E4fcE';

export const PERPS_HYPERCORE_BRIDGE_RELAYER = '0x8dF10E315A7a9B1A613df4D7791411B89E47f45F';

export const PERPS_CCTP_DEPOSIT_CHAIN = 'arbitrum' as const;

export function getPerpsCctpCreditedAmountUsdc(grossDepositAmountUsdc: number | string): number {
  const amount = Number(grossDepositAmountUsdc);
  if (!Number.isFinite(amount)) {
    throw new Error('Invalid deposit amount');
  }
  return amount - PERPS_CCTP_FORWARD_FEE_USDC;
}

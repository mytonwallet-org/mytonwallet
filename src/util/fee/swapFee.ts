import type { ApiSwapEstimateVariant, ApiSwapRouteType, ApiToken } from '../../api/types';
import type { GlobalState } from '../../global/types';
import type { FeePrecision, FeeTerms } from './types';
import { SwapType } from '../swap/types';

import { Big } from '../../lib/big.js';
import { bigintMax } from '../bigint';
import { bigMax, bigMin } from '../bigNumber';
import { getChainConfig, getEvmChains, getIsSupportedChain } from '../chain';
import { fromDecimal, toBig } from '../decimals';
import { findNativeToken, getChainByTokenId, getIsNativeToken } from '../tokens';

type ExplainSwapFeeInput = Pick<GlobalState['currentSwap'],
'tokenInId' | 'networkFee' | 'realNetworkFee' | 'dieselStatus' | 'dieselFee'
> & {
  swapType: SwapType;
  /** The venue that priced the swap. Diesel applies to a DEX quote and to a CEX deposit (`canCexDepositBeGasless`). */
  route: ApiSwapRouteType;
  /** The balance of the "in" token blockchain's native token. Undefined means that it's unknown. */
  nativeTokenInBalance: bigint | undefined;
  /** A developer setting: a CEX deposit takes the diesel its quote offers whatever the native balance */
  isGaslessPreferred?: boolean;
};

export type ExplainedSwapFee = {
  /** Whether the result implies paying the fee with a diesel */
  isGasless: boolean;
  /**
   * The fee that will be sent with the swap. The wallet must have it on the balance to conduct the swap.
   * Show this in the swap form when the input amount is ≤ the balance, but the remaining balance can't cover the
   * full fee; show `realFee` otherwise. Undefined means that it's unknown.
   */
  fullFee?: {
    precision: FeePrecision;
    terms: FeeTerms<string>;
    /** Only the network fee terms (like `terms` but excluding our fee) */
    networkTerms: FeeTerms<string>;
  };
  /**
   * The real fee (the full fee minus the excess). Undefined means that it's unknown. There is no need to fall back to
   * `fullFee` when `realFee` is undefined (because it's undefined too in this case).
   */
  realFee?: {
    precision: FeePrecision;
    terms: FeeTerms<string>;
    /** Only the network fee terms (like `terms` but excluding our fee) */
    networkTerms: FeeTerms<string>;
  };
  /** The excess fee. Measured in the native token. It's always approximate. Undefined means that it's unknown. */
  excessFee?: string;
};

type MaxSwapAmountInput = {
  swapType: SwapType;
  route: ApiSwapRouteType;
  /** The balance of the "in" token. Undefined means that it's unknown. */
  tokenInBalance: bigint | undefined;
  tokenIn: Pick<ApiToken, 'tokenId' | 'decimals'> | undefined;
  /** The full network fee terms calculated by `explainSwapFee`. Undefined means that they're unknown. */
  fullNetworkFee: FeeTerms<string> | undefined;
  /** The maximum amount available for swap, as calculated by the backend. Undefined means it's unknown. */
  maxAmountFromBackend: bigint | undefined;
};

type BalanceSufficientForSwapInput = MaxSwapAmountInput & {
  /** The wallet balance of the native token of the "in" token chain. Undefined means that it's unknown. */
  nativeTokenInBalance: bigint | undefined;
  /** The "in" amount to swap. Undefined means that it's unspecified. */
  amountIn: string | undefined;
  /** The maximum amount available for swap, as calculated by the backend. Undefined means it's unknown. */
  maxAmountFromBackend: bigint | undefined;
};

type CanAffordSwapVariant = {
  variant: ApiSwapEstimateVariant;
  tokenIn: Pick<ApiToken, 'tokenId' | 'decimals'> | undefined;
  /** The balance of the "in" token. Undefined means that it's unknown. */
  tokenInBalance: bigint | undefined;
  /** The wallet balance of the native token of the "in" token chain. Undefined means that it's unknown. */
  nativeTokenInBalance: bigint | undefined;
};

/**
 * Converts the swap fee data returned from API into data that is ready to be displayed in the swap form UI.
 */
export function explainSwapFee(input: ExplainSwapFeeInput): ExplainedSwapFee {
  if (!shouldSwapBeGasless(input)) {
    return explainGasfullSwapFee(input);
  }

  // A CEX deposit diesel is charged in the token on top of the deposit, and is shown as the whole network fee
  return isPaymasterSwapDiesel(input.tokenInId) || input.route === 'cex'
    ? explainPaymasterSwapFee(input)
    : explainGaslessSwapFee(input);
}

/**
 * Calculates the maximum amount available for the swap.
 * Returns undefined when it can't be calculated because of insufficient input data.
 *
 * TON diesel is taken from inside `fromAmount`, so a backend Max must not reserve it again.
 * EVM paymaster diesel is charged on top of `fromAmount`, so Max leaves that reserve.
 */
export function getMaxSwapAmount({
  swapType,
  route,
  tokenInBalance,
  tokenIn,
  fullNetworkFee,
  maxAmountFromBackend,
}: MaxSwapAmountInput): bigint | undefined {
  if (swapType === SwapType.CrosschainToWallet) {
    return undefined;
  }

  if (tokenInBalance === undefined && !maxAmountFromBackend) {
    return undefined;
  }

  const doesDieselReduceMax = isPaymasterSwapDiesel(tokenIn?.tokenId);

  // TON (and similar): backend Max is already the gross spendable input
  if (maxAmountFromBackend !== undefined && !doesDieselReduceMax) {
    return maxAmountFromBackend;
  }

  let maxAmount = maxAmountFromBackend ?? tokenInBalance!;

  // For a better UX, assuming the fee is 0 when it's unknown
  if (fullNetworkFee) {
    if (!tokenIn) {
      return undefined;
    }

    // CEX token fee, or EVM paymaster diesel charged outside fromAmount
    if (route === 'cex' || doesDieselReduceMax) {
      maxAmount -= fromDecimal(fullNetworkFee.token ?? '0', tokenIn.decimals);
    }

    // Backend max already reserved the native fee; only subtract it from a wallet-balance max
    if (!maxAmountFromBackend && getIsNativeToken(tokenIn.tokenId)) {
      // When the "in" token is native, both `token` and `native` refer to the same currency, so we consider them both
      maxAmount -= fromDecimal(fullNetworkFee.native ?? '0', tokenIn.decimals);
    }
  }

  return bigintMax(maxAmount, 0n);
}

/**
 * An EVM diesel is a paymaster: it takes the whole network fee in the sold token, on top of fromAmount, and none of
 * the native balance. A TON diesel is taken from inside fromAmount and pays only what the native balance lacks.
 */
export function isPaymasterSwapDiesel(tokenId: string | undefined) {
  return Boolean(tokenId && getEvmChains().includes(getChainByTokenId(tokenId)));
}

export function canCexDepositBeGasless(tokenId: string | undefined) {
  const chain = tokenId ? getChainByTokenId(tokenId) : undefined;

  return getIsSupportedChain(chain)
    && Boolean(getChainConfig(chain).isCexDepositGaslessSupported)
    && !getIsNativeToken(tokenId);
}

/**
 * Decides whether the balance is sufficient to swap the amount and pay the fees.
 * Returns undefined when it can't be calculated because of insufficient input data.
 */
export function isBalanceSufficientForSwap(input: BalanceSufficientForSwapInput) {
  const {
    swapType,
    amountIn,
    tokenInBalance,
    nativeTokenInBalance,
    tokenIn,
    fullNetworkFee,
  } = input;

  if (swapType === SwapType.CrosschainToWallet) {
    return true;
  }

  if (
    amountIn === undefined
    || !tokenIn
    || tokenInBalance === undefined
    || nativeTokenInBalance === undefined
    || !fullNetworkFee
  ) {
    return undefined;
  }

  const nativeTokenIn = findNativeToken(getChainByTokenId(tokenIn.tokenId));
  if (!nativeTokenIn) {
    return undefined;
  }

  const maxAmount = getMaxSwapAmount(input);
  if (maxAmount === undefined) {
    return undefined;
  }

  const swapAmountInBigint = fromDecimal(amountIn, tokenIn.decimals);
  const networkNativeFeeBigint = fromDecimal(fullNetworkFee.native ?? '0', nativeTokenIn.decimals);

  return swapAmountInBigint <= maxAmount && networkNativeFeeBigint <= nativeTokenInBalance;
}

/**
 * Decides whether the balance is sufficient for the given swap estimate variant (DEX).
 * Returns undefined when it can't be calculated because of insufficient input data.
 */
export function canAffordSwapEstimateVariant(input: CanAffordSwapVariant) {
  if (!input.tokenIn || input.nativeTokenInBalance === undefined) {
    return undefined;
  }

  const nativeTokenIn = findNativeToken(getChainByTokenId(input.tokenIn.tokenId));
  if (!nativeTokenIn) {
    return undefined;
  }

  // Try to pay with gas
  const networkFeeBigint = fromDecimal(input.variant.networkFee, nativeTokenIn.decimals);
  if (input.nativeTokenInBalance >= networkFeeBigint) {
    return true;
  }

  // Otherwise, try to pay with diesel
  if (input.variant.dieselFee) {
    if (input.tokenInBalance === undefined) {
      return undefined;
    }
    const dieselFeeBigint = fromDecimal(input.variant.dieselFee, input.tokenIn.decimals);
    if (input.tokenInBalance >= dieselFeeBigint) {
      return true;
    }
  }

  return false;
}

export function shouldSwapBeGasless(
  input: Pick<
    ExplainSwapFeeInput,
    'tokenInId' | 'nativeTokenInBalance' | 'networkFee' | 'dieselStatus' | 'swapType' | 'route' | 'isGaslessPreferred'
  >,
) {
  const isNativeIn = getIsNativeToken(input.tokenInId);
  const nativeTokenBalance = getBigNativeTokenInBalance(input);
  const isInsufficientNative = input.networkFee !== undefined && nativeTokenBalance !== undefined
    && nativeTokenBalance.lt(input.networkFee);

  return (
    (input.route === 'dex' || (input.route === 'cex' && canCexDepositBeGasless(input.tokenInId)))
    && (isInsufficientNative || (input.route === 'cex' && Boolean(input.isGaslessPreferred)))
    && !isNativeIn
    && Boolean(input.dieselStatus) && input.dieselStatus !== 'not-available'
  );
}

/**
 * Converts the data of a swap not involving diesel
 */
function explainGasfullSwapFee(input: ExplainSwapFeeInput) {
  const result: ExplainedSwapFee = {
    isGasless: false,
    excessFee: getExcessFee(input),
  };

  const isExact = result.excessFee === '0';

  if (input.networkFee !== undefined) {
    const networkTerms = { native: input.networkFee };
    result.fullFee = {
      precision: isExact ? 'exact' : 'lessThan',
      terms: networkTerms,
      networkTerms,
    };
    result.realFee = result.fullFee;
  }

  if (input.realNetworkFee !== undefined) {
    const networkTerms = { native: input.realNetworkFee };
    result.realFee = {
      precision: isExact ? 'exact' : 'approximate',
      terms: networkTerms,
      networkTerms,
    };
  }

  return result;
}

/**
 * Converts the diesel of an EVM paymaster swap. The diesel is quoted with a reserve, so the paymaster takes less.
 */
function explainPaymasterSwapFee(input: ExplainSwapFeeInput): ExplainedSwapFee {
  // The excess of the native estimate does not return as the native token: the paymaster charges the token it spent
  const result: ExplainedSwapFee = { isGasless: true };

  if (input.networkFee === undefined || input.dieselFee === undefined) {
    return result;
  }

  const networkTerms = { token: input.dieselFee };
  result.fullFee = { precision: 'lessThan', terms: networkTerms, networkTerms };
  result.realFee = result.fullFee;

  return result;
}

/**
 * Converts the diesel of semi-diesel swap data
 */
function explainGaslessSwapFee(input: ExplainSwapFeeInput): ExplainedSwapFee {
  const nativeTokenBalance = getBigNativeTokenInBalance(input);
  const result: ExplainedSwapFee = {
    isGasless: true,
    excessFee: getExcessFee(input),
  };

  if (input.networkFee === undefined || input.dieselFee === undefined || nativeTokenBalance === undefined) {
    return result;
  }

  const isExact = result.excessFee === '0';
  const isStarsDiesel = input.dieselStatus === 'stars-fee';
  const dieselKey = isStarsDiesel ? 'stars' : 'token';

  const networkTerms = {
    [dieselKey]: input.dieselFee,
    native: nativeTokenBalance.toString(),
  };
  result.fullFee = {
    precision: isExact ? 'exact' : 'lessThan',
    terms: networkTerms,
    networkTerms,
  };
  result.realFee = result.fullFee;

  if (input.realNetworkFee !== undefined) {
    // We are sure this amount is > 0 because `shouldBeGasless` would return `false` otherwise and this function
    // wouldn't be called.
    const networkFeeCoveredByDiesel = Big(input.networkFee).sub(nativeTokenBalance);
    const realFeeInDiesel = Big(input.dieselFee).div(networkFeeCoveredByDiesel).mul(input.realNetworkFee);
    // Cover as much displayed real fee as possible with diesel, because in the excess it will return as the native token.
    const dieselRealFee = bigMin(input.dieselFee, realFeeInDiesel);
    // Cover the remaining real fee with the native token.
    const nativeRealFee = bigMax(0, Big(input.realNetworkFee).sub(networkFeeCoveredByDiesel));

    const realNetworkTerms = {
      [dieselKey]: dieselRealFee.toString(),
      native: nativeRealFee.toString(),
    };
    result.realFee = {
      precision: isExact ? 'exact' : 'approximate',
      terms: realNetworkTerms,
      networkTerms: realNetworkTerms,
    };
  }

  return result;
}

function getBigNativeTokenInBalance(input: Pick<ExplainSwapFeeInput, 'tokenInId' | 'nativeTokenInBalance'>) {
  if (!input.tokenInId || input.nativeTokenInBalance === undefined) {
    return undefined;
  }

  const nativeToken = findNativeToken(getChainByTokenId(input.tokenInId));
  return nativeToken ? toBig(input.nativeTokenInBalance, nativeToken.decimals) : undefined;
}

function getExcessFee({ networkFee, realNetworkFee }: Pick<ExplainSwapFeeInput, 'networkFee' | 'realNetworkFee'>) {
  return networkFee !== undefined && realNetworkFee !== undefined
    ? Big(networkFee).sub(realNetworkFee).toString()
    : undefined;
}

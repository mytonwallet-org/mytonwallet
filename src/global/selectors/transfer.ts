import type { ApiBaseCurrency, ApiChain } from '../../api/types';
import type { Account, GlobalState } from '../types';

import { getChainConfig, getTrustedUsdtTokenIds } from '../../util/chain';
import { CHAIN_ORDER } from '../../util/chain';
import { getMaxTransferAmount } from '../../util/fee/transferFee';
import { getPreferredChainForAddress, isValidAddressOrDomain } from '../../util/isValidAddress';
import { orderByPattern } from '../../util/iteratees';
import memoize from '../../util/memoize';
import {
  getOffRampBaselineCurrencies,
  getOnRampBaselineCurrencies,
  hasEffectiveRampCurrency,
} from '../../util/rampCurrencies';
import { getChainByTokenId, getIsNativeToken } from '../../util/tokens';
import { selectCurrentAccount } from './accounts';
import {
  selectChainTokenWithMaxBalanceSlow,
  selectCurrentAccountTokenBalance,
  selectCurrentAccountTokens,
} from './tokens';

export function selectCurrentTransferMaxAmount(global: GlobalState) {
  const { currentTransfer } = global;
  const tokenBalance = selectCurrentAccountTokenBalance(global, currentTransfer.tokenId);

  const { explainedFee } = currentTransfer;

  const fullFeeTerms = explainedFee?.fullFee?.terms;

  const canTransferFullBalance = explainedFee?.canTransferFullBalance ?? (
    fullFeeTerms === undefined && getIsNativeToken(currentTransfer.tokenId)
      ? getChainConfig(getChainByTokenId(currentTransfer.tokenId)).canTransferFullNativeBalance
      : false
  );

  return getMaxTransferAmount({
    tokenBalance,
    tokenId: currentTransfer.tokenId,
    fullFee: fullFeeTerms,
    canTransferFullBalance,
  });
}

/**
 * Returns the token tokenId that should be set to current transfer form to keep the token in sync with the "to" address
 */
export function selectTokenMatchingCurrentTransferAddressSlow(global: GlobalState): string {
  const { tokenId: currentTokenId, toAddress } = global.currentTransfer;
  const currentChain = getChainByTokenId(currentTokenId);

  if (!toAddress) {
    return currentTokenId;
  }

  const availableChains = selectCurrentAccount(global)?.byChain;
  if (!availableChains) {
    return currentTokenId;
  }

  const orderedChains = orderByPattern(
    Object.keys(availableChains) as Array<keyof typeof availableChains>,
    (chain) => chain,
    CHAIN_ORDER,
  );

  const isCurrentChainAvailable = currentChain in availableChains;

  // First try to match a chain by the full address, then by the prefix.
  // Because a valid TRON address is a prefix of a valid TON address, and we want to match TRON in this case.
  for (const isCheckingPrefix of [false, true]) {
    // While the user is typing, keep the selected chain as long as the text can still become its address.
    // Otherwise the token jumps to another chain mid-typing: the start of an `0x…` address also fits the TON format.
    if (isCheckingPrefix && isCurrentChainAvailable && isValidAddressOrDomain(toAddress, currentChain, true)) {
      return currentTokenId;
    }

    for (const chain of orderedChains) {
      if (isValidAddressOrDomain(toAddress, chain, isCheckingPrefix)) {
        const matchingChain = isCurrentChainAvailable
          ? getPreferredChainForAddress(toAddress, chain, currentChain)
          : chain;
        if (matchingChain === currentChain) {
          return currentTokenId;
        }

        const token = selectBestChainTokenSlow(global, matchingChain, currentTokenId);
        if (token) return token.tokenId;
      }
    }
  }

  // If the address matches no available chain, don't change the selected token
  return currentTokenId;
}

/**
 * Returns the best token to use when switching to a new chain:
 * - If the current token is the native token of its chain, prefers the native token of the new chain.
 * - If the current token is USDT, prefers the USDT token of the new chain.
 * - Otherwise, falls back to the token with the highest USD balance.
 */
function selectBestChainTokenSlow(global: GlobalState, chain: ApiChain, currentTokenId: string) {
  const currentChain = getChainByTokenId(currentTokenId);
  const tokens = selectCurrentAccountTokens(global) ?? [];

  if (currentTokenId === getChainConfig(currentChain).nativeToken.tokenId) {
    const nativeTokenId = getChainConfig(chain).nativeToken.tokenId;
    const nativeToken = tokens.find((token) => token.tokenId === nativeTokenId);
    if (nativeToken) return nativeToken;
  }

  if (getTrustedUsdtTokenIds().has(currentTokenId)) {
    const { usdtTokenId } = getChainConfig(chain);
    const usdtToken = tokens.find(
      (token) => token.chain === chain
        && (token.tokenId === usdtTokenId.mainnet || token.tokenId === usdtTokenId.testnet),
    );
    if (usdtToken) return usdtToken;
  }

  return selectChainTokenWithMaxBalanceSlow(global, chain);
}

export function selectAllowedOnOffRampCurrencies(global: GlobalState) {
  return global.restrictions.allowedOnOffRampCurrencies;
}

/**
 * Both gates take the chain rather than defaulting to "any chain": an entry point that carries no chain of its own
 * still opens one, and a union answer is how a button ends up offered on an account whose click then declines.
 * Chainless callers ask `selectDefaultOnRampChain` first, which is that question asked about the actual account.
 */
export function selectIsOnRampAllowed(
  global: GlobalState, chain: ApiChain, provider?: 'moonpay' | 'avanchange',
) {
  const { settings: { isTestnet }, restrictions: { isOnRampDisabled, allowedOnOffRampCurrencies } } = global;

  return getIsOnRampAllowed(chain, isTestnet, isOnRampDisabled, allowedOnOffRampCurrencies, provider);
}

function getIsOnRampAllowed(
  chain: ApiChain,
  isTestnet: boolean | undefined,
  isOnRampDisabled: boolean,
  allowedOnOffRampCurrencies: ApiBaseCurrency[] | undefined,
  provider?: 'moonpay' | 'avanchange',
) {
  if (isTestnet || isOnRampDisabled) return false;
  if (!getChainConfig(chain).isOnRampSupported) return false;

  return hasEffectiveRampCurrency(getOnRampBaselineCurrencies(chain, provider), allowedOnOffRampCurrencies);
}

export function selectIsOffRampAllowed(global: GlobalState, chain: ApiChain) {
  const { settings: { isTestnet }, restrictions: { isOffRampDisabled, allowedOnOffRampCurrencies } } = global;

  if (isTestnet || isOffRampDisabled) return false;
  if (!getChainConfig(chain).isOffRampSupported) return false;

  return hasEffectiveRampCurrency(getOffRampBaselineCurrencies(chain), allowedOnOffRampCurrencies);
}

/**
 * The chain an entry point that carries no chain of its own ends up buying on: the account's first chain the ramp
 * actually serves. Answering with the first chain outright would hide the button on an account whose leading chain
 * is unserved while a servable one sits further down. Absent means the account has nothing to buy on, which is the
 * only thing such an entry point has to check - it cannot disagree with the click it opens.
 */
export function selectDefaultOnRampChain(global: GlobalState) {
  const { settings: { isTestnet }, restrictions: { isOnRampDisabled, allowedOnOffRampCurrencies } } = global;

  return selectDefaultOnRampChainMemoized(
    selectCurrentAccount(global)?.byChain, isTestnet, isOnRampDisabled, allowedOnOffRampCurrencies,
  );
}

// Several mappers ask on every global update, and the answer depends only on these arguments
const selectDefaultOnRampChainMemoized = memoize((
  byChain: Account['byChain'] | undefined,
  isTestnet: boolean | undefined,
  isOnRampDisabled: boolean,
  allowedOnOffRampCurrencies: ApiBaseCurrency[] | undefined,
) => byChain && CHAIN_ORDER.find((chain) => (
  byChain[chain] && getIsOnRampAllowed(chain, isTestnet, isOnRampDisabled, allowedOnOffRampCurrencies)
)));

/** Off-ramp counterpart of `selectDefaultOnRampChain`, which sells whatever the last transfer was denominated in */
export function selectDefaultOffRampChain(global: GlobalState): ApiChain {
  const { tokenId } = global.currentTransfer;

  return tokenId ? getChainByTokenId(tokenId) : 'ton';
}

import type {
  ApiBalanceByTokenId, ApiBaseCurrency, ApiChain, ApiCurrencyRates, ApiSwapAsset, ApiSwapRouteType,
} from '../../api/types';
import type { AccountSettings, GlobalState, TradeDirection, UserSwapToken } from '../types';
import { SwapType } from '../../util/swap/types';

import {
  DEFAULT_SWAP_FIRST_TOKEN_ID,
  DEFAULT_SWAP_SECOND_TOKEN_ID,
  TONCOIN,
} from '../../config';
import { calculateTokenPrice } from '../../util/calculatePrice';
import { toBig } from '../../util/decimals';
import { sortByLocaleKeys } from '../../util/iteratees';
import memoize from '../../util/memoize';
import {
  getEffectiveRampCurrencies, getOffRampBaselineCurrencies, getOnRampBaselineCurrencies,
} from '../../util/rampCurrencies';
import { getCexProviderName } from '../../util/swap/cex';
import { getSwapType } from '../../util/swap/getSwapType';
import { getChainByTokenId, getIsNativeToken } from '../../util/tokens';
import withCache from '../../util/withCache';
import {
  selectCurrentAccount,
  selectCurrentAccountId,
  selectCurrentAccountSettings,
  selectCurrentAccountState,
  selectIsHardwareAccount,
} from './accounts';
import { selectAccountTokensMemoizedFor } from './tokens';
import { selectIsOffRampAllowed, selectIsOnRampAllowed } from './transfer';

const EMPTY_CURRENCIES: ApiBaseCurrency[] = [];

function createTokenList(
  swapTokenInfo: GlobalState['swapTokenInfo'],
  tokenInfo: GlobalState['tokenInfo'],
  balancesByTokenId: ApiBalanceByTokenId,
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
  filterFn?: (token: ApiSwapAsset) => boolean,
): UserSwapToken[] {
  return Object.entries(swapTokenInfo.byTokenId)
    .filter(([, token]) => !filterFn || filterFn(token))
    .map(([tokenId, {
      symbol, name, image,
      decimals, keywords, chain,
      tokenAddress, isPopular, color, priceUsd = 0, priceUsdForTrade, label,
    }]): UserSwapToken => {
      const fallbackToken = tokenInfo.byTokenId[tokenId];
      const amount = balancesByTokenId[tokenId] ?? 0n;
      const price = calculateTokenPrice(priceUsd, baseCurrency, currencyRates);
      // Most of the catalog is not held, and its value is zero without any arithmetic
      const totalValue = amount > 0n && price ? toBig(amount, decimals).mul(price).toString() : '0';

      return {
        symbol,
        tokenId,
        amount,
        price,
        priceUsd,
        priceUsdForTrade,
        name,
        image: image || fallbackToken?.image,
        decimals,
        isDisabled: false,
        canSwap: true,
        isPopular,
        keywords,
        totalValue,
        color,
        chain,
        tokenAddress,
        label,
      };
    });
}

const selectPopularTokensMemoizedFor = withCache((accountId: string) => memoize((
  balancesByTokenId: ApiBalanceByTokenId,
  tokenInfo: GlobalState['tokenInfo'],
  swapTokenInfo: GlobalState['swapTokenInfo'],
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
) => {
  const popularTokenOrder = [
    'TON',
    'USD₮',
    'USDT',
    'BTC',
    'ETH',
    'SOL',
    'TRX',
    'XLM',
    'XMR',
    'USDC',
    'LTC',
  ];
  const orderMap = new Map(popularTokenOrder.map((item, index) => [item, index]));

  const filterFn = (token: ApiSwapAsset) => token.isPopular;
  const sortFn = (tokenA: ApiSwapAsset, tokenB: ApiSwapAsset) => {
    const orderIndexA = orderMap.has(tokenA.symbol) ? orderMap.get(tokenA.symbol)! : popularTokenOrder.length;
    const orderIndexB = orderMap.has(tokenB.symbol) ? orderMap.get(tokenB.symbol)! : popularTokenOrder.length;

    return orderIndexA - orderIndexB;
  };
  return createTokenList(swapTokenInfo, tokenInfo, balancesByTokenId, baseCurrency, currencyRates, filterFn)
    .sort(sortFn);
}));

const selectSwapTokensMemoizedFor = withCache((accountId: string) => memoize((
  balancesByTokenId: ApiBalanceByTokenId,
  tokenInfo: GlobalState['tokenInfo'],
  swapTokenInfo: GlobalState['swapTokenInfo'],
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
) => {
  return sortByLocaleKeys(
    createTokenList(swapTokenInfo, tokenInfo, balancesByTokenId, baseCurrency, currencyRates),
    ({ name }) => [name.trim().toLowerCase()],
  );
}));

const selectAccountTokensForSwapInMemoizedFor = withCache((accountId: string) => memoize((
  balancesByTokenId: ApiBalanceByTokenId,
  tokenInfo: GlobalState['tokenInfo'],
  swapTokenInfo: GlobalState['swapTokenInfo'],
  accountSettings: AccountSettings | undefined,
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
  areTokensWithNoCostHidden = false,
) => {
  return selectAccountTokensMemoizedFor(accountId)(
    balancesByTokenId,
    tokenInfo,
    accountSettings,
    areTokensWithNoCostHidden,
    baseCurrency,
    currencyRates,
  ).filter((token) => token.tokenId in swapTokenInfo.byTokenId && !token.isDisabled);
}));

const selectAccountTokensForSwapOutMemoizedFor = withCache((accountId: string) => memoize((
  balancesByTokenId: ApiBalanceByTokenId,
  tokenInfo: GlobalState['tokenInfo'],
  swapTokenInfo: GlobalState['swapTokenInfo'],
  accountSettings: AccountSettings | undefined,
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
  areTokensWithNoCostHidden = false,
) => {
  return selectAccountTokensMemoizedFor(accountId)(
    balancesByTokenId,
    tokenInfo,
    accountSettings,
    areTokensWithNoCostHidden,
    baseCurrency,
    currencyRates,
  ).filter((token) => (
    token.tokenId in swapTokenInfo.byTokenId
    && (!token.isDisabled || token.tokenId === TONCOIN.tokenId)
  ));
}));

export function selectAvailableUserForSwapTokens(global: GlobalState, isSwapOut = false) {
  const balancesByTokenId = selectCurrentAccountState(global)?.balances?.byTokenId;
  if (!balancesByTokenId || !global.tokenInfo || !global.swapTokenInfo) {
    return undefined;
  }

  const accountId = selectCurrentAccountId(global)!;
  const { areTokensWithNoCostHidden } = global.settings;

  const selectAccountTokens = isSwapOut
    ? selectAccountTokensForSwapOutMemoizedFor
    : selectAccountTokensForSwapInMemoizedFor;

  return selectAccountTokens(accountId)(
    balancesByTokenId,
    global.tokenInfo,
    global.swapTokenInfo,
    selectCurrentAccountSettings(global),
    global.settings.baseCurrency,
    global.currencyRates,
    areTokensWithNoCostHidden,
  );
}

export function selectPopularTokens(global: GlobalState) {
  const balancesByTokenId = selectCurrentAccountState(global)?.balances?.byTokenId;
  if (!balancesByTokenId || !global.swapTokenInfo) {
    return undefined;
  }

  const accountId = selectCurrentAccountId(global)!;

  return selectPopularTokensMemoizedFor(accountId)(
    balancesByTokenId,
    global.tokenInfo,
    global.swapTokenInfo,
    global.settings.baseCurrency,
    global.currencyRates,
  );
}

export function selectSwapTokens(global: GlobalState) {
  const balancesByTokenId = selectCurrentAccountState(global)?.balances?.byTokenId;
  if (!balancesByTokenId || !global.swapTokenInfo) {
    return undefined;
  }

  const accountId = selectCurrentAccountId(global)!;

  return selectSwapTokensMemoizedFor(accountId)(
    balancesByTokenId,
    global.tokenInfo,
    global.swapTokenInfo,
    global.settings.baseCurrency,
    global.currencyRates,
  );
}

export function selectCurrentSwapTokenIn(global: GlobalState) {
  const { tokenInId } = global.currentSwap;
  return tokenInId === undefined ? undefined : global.swapTokenInfo.byTokenId[tokenInId];
}

export function selectCurrentSwapTokenOut(global: GlobalState) {
  const { tokenOutId } = global.currentSwap;
  return tokenOutId === undefined ? undefined : global.swapTokenInfo.byTokenId[tokenOutId];
}

export function selectSwapType(global: GlobalState) {
  const {
    tokenInId = DEFAULT_SWAP_FIRST_TOKEN_ID,
    tokenOutId = DEFAULT_SWAP_SECOND_TOKEN_ID,
  } = global.currentSwap;
  const { byChain = {} } = selectCurrentAccount(global) ?? {};

  return getSwapType(tokenInId, tokenOutId, byChain);
}

/** The venue of the last estimate, or the topology default when none has answered yet. */
export function selectSwapRoute(global: GlobalState): ApiSwapRouteType {
  return global.currentSwap.route ?? (selectSwapType(global) === SwapType.OnChain ? 'dex' : 'cex');
}

/** The provider of the cross-chain route the last estimate chose, and none once that estimate is lost */
export function selectCurrentCexProviderName(global: GlobalState) {
  const { route, currentCexLabel, currentCexProviderName } = global.currentSwap;

  return route === 'cex'
    ? getCexProviderName(currentCexLabel, currentCexProviderName)
    : undefined;
}

export function selectIsSwapDisabled(global: GlobalState) {
  return global.restrictions.isSwapDisabled
    || global.settings.isTestnet
    || selectIsHardwareAccount(global);
}

const selectTradeCardCurrenciesMemoized = memoize((
  direction: TradeDirection,
  chain: ApiChain,
  allowedCurrencies?: ApiBaseCurrency[],
) => {
  const baseline = direction === 'buy' ? getOnRampBaselineCurrencies(chain) : getOffRampBaselineCurrencies(chain);

  return getEffectiveRampCurrencies(baseline, allowedCurrencies);
});

/**
 * The fiat currencies the Buy / Sell screen offers next to the counter tokens. Only the native coin of a
 * chain can be bought or sold for card money, so any other screen token gets an empty list.
 */
export function selectTradeCardCurrencies(global: GlobalState): ApiBaseCurrency[] {
  const { tradeDirection, tokenInId, tokenOutId } = global.currentSwap;
  const screenTokenId = tradeDirection === 'buy' ? tokenOutId : tokenInId;

  if (!tradeDirection || !screenTokenId || !getIsNativeToken(screenTokenId)) {
    return EMPTY_CURRENCIES;
  }

  const chain = getChainByTokenId(screenTokenId);
  const isAllowed = tradeDirection === 'buy'
    ? selectIsOnRampAllowed(global, chain)
    : selectIsOffRampAllowed(global, chain);

  if (!isAllowed) {
    return EMPTY_CURRENCIES;
  }

  return selectTradeCardCurrenciesMemoized(tradeDirection, chain, global.restrictions.allowedOnOffRampCurrencies);
}

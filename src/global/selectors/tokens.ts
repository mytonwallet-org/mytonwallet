import type {
  ApiBalanceByTokenId,
  ApiBaseCurrency,
  ApiChain,
  ApiCurrencyRates,
  ApiTokenWithPrice,
} from '../../api/types';
import type { AccountSettings, AccountState, GlobalState, UserToken } from '../types';

import { MYCOIN_MAINNET, MYCOIN_TESTNET, TONCOIN } from '../../config';
import { calculateTokenPrice } from '../../util/calculatePrice';
import { toBig } from '../../util/decimals';
import { sortByLocaleKeys } from '../../util/iteratees';
import memoize from '../../util/memoize';
import { round } from '../../util/round';
import { buildTokenVisibilityOptions, getIsTokenDisabled, sortTokens } from '../../util/tokens';
import withCache from '../../util/withCache';
import {
  selectAccountSettings,
  selectAccountState,
  selectCurrentAccountId,
  selectCurrentAccountState,
} from './accounts';

const EMPTY_BALANCES: ApiBalanceByTokenId = {};

// The order `selectSortedTokenInfo` produced last. It depends on names and symbols alone, and every price tick
// replaces the whole `tokenInfo`, so re-sorting thousands of tokens with `localeCompare` costs far more than
// checking that none was added, removed or renamed.
let lastSortedTokenInfo: ApiTokenWithPrice[] | undefined;

export function getHasConfirmedActivities(activities: AccountState['activities']) {
  const confirmedCount = (activities?.idsMain?.length ?? 0)
    - (activities?.localActivityIds?.length ?? 0)
    - Object.values(activities?.pendingActivityIds ?? {}).reduce<number>((sum, ids) => sum + (ids?.length ?? 0), 0);
  return confirmedCount > 0;
}

// A price tick replaces the whole `tokenInfo`, even when no token of this account changed. Only the entries of the
// tokens the account holds are compared here, and when they are the same, the previous `tokenInfo` is returned.
// The account selectors then get the same argument and reuse their cached result.
export const selectAccountTokenInfoMemoizedFor = withCache((_accountId: string) => {
  let lastBalancesByTokenId: ApiBalanceByTokenId | undefined;
  let lastTokenInfo: GlobalState['tokenInfo'] | undefined;

  return (balancesByTokenId: ApiBalanceByTokenId | undefined, tokenInfo: GlobalState['tokenInfo']) => {
    if (
      lastTokenInfo
      && lastBalancesByTokenId === balancesByTokenId
      && getIsTokenInfoSliceSame(balancesByTokenId, lastTokenInfo, tokenInfo)
    ) {
      return lastTokenInfo;
    }

    lastBalancesByTokenId = balancesByTokenId;
    lastTokenInfo = tokenInfo;
    return tokenInfo;
  };
});

export const selectAccountTokensMemoizedFor = withCache((accountId: string) => memoize((
  balancesByTokenId: ApiBalanceByTokenId,
  tokenInfo: GlobalState['tokenInfo'],
  accountSettings: AccountSettings = {},
  areTokensWithNoCostHidden: boolean = false,
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
  hasActivities: boolean = false,
) => {
  const tokensByTokenId = tokenInfo.byTokenId;
  const visibility = buildTokenVisibilityOptions(
    accountId, balancesByTokenId, tokensByTokenId, accountSettings, areTokensWithNoCostHidden, hasActivities,
  );
  const pinnedItemIds = accountSettings.pinnedItemIds ?? [];

  const tokens = Object
    .entries(balancesByTokenId)
    .filter(([tokenId]) => (tokenId in tokensByTokenId && !accountSettings.deletedTokenIds?.includes(tokenId)))
    .map(([tokenId, balance]): UserToken => {
      const token = tokensByTokenId[tokenId];
      const {
        symbol, name, localizedName, image, decimals, precision, cmcSlug, color, chain, tokenAddress, codeHash,
        type, label, keywords, percentChange24h = 0, priceUsd,
      } = token;

      // Most tokens carry no price, and `Big.js` on them would only yield zeros
      const price = priceUsd ? calculateTokenPrice(priceUsd, baseCurrency, currencyRates) : 0;
      const totalValue = priceUsd && balance > 0n
        ? toBig(balance, decimals).mul(price).round(decimals).toString()
        : '0';

      return {
        chain,
        symbol,
        tokenId,
        amount: balance,
        name,
        localizedName,
        image,
        price,
        priceUsd,
        decimals,
        precision,
        change24h: round(percentChange24h / 100, 4),
        percentChange24h,
        isDisabled: getIsTokenDisabled(tokenId, balance, token, visibility),
        cmcSlug,
        totalValue,
        color,
        tokenAddress,
        codeHash,
        type,
        label,
        keywords,
      };
    });

  return sortTokens(tokens, pinnedItemIds);
}));

export function selectCurrentAccountTokens(global: GlobalState) {
  const accountId = selectCurrentAccountId(global);
  return accountId ? selectAccountTokens(global, accountId) : undefined;
}

export function selectCurrentAccountTokenBalance(global: GlobalState, tokenId: string) {
  return selectCurrentAccountState(global)?.balances?.byTokenId[tokenId] ?? 0n;
}

export function selectCurrentToncoinBalance(global: GlobalState) {
  return selectCurrentAccountTokenBalance(global, TONCOIN.tokenId);
}

export function selectAccountTokens(global: GlobalState, accountId: string) {
  const accountState = selectAccountState(global, accountId);
  const balancesByTokenId = accountState?.balances?.byTokenId;
  if (!balancesByTokenId || !global.tokenInfo) {
    return undefined;
  }

  const accountSettings = selectAccountSettings(global, accountId);
  const { areTokensWithNoCostHidden, baseCurrency } = global.settings;
  return selectAccountTokensMemoizedFor(accountId)(
    balancesByTokenId,
    selectAccountTokenInfoMemoizedFor(accountId)(balancesByTokenId, global.tokenInfo),
    accountSettings,
    areTokensWithNoCostHidden,
    baseCurrency,
    global.currencyRates,
    getHasConfirmedActivities(accountState?.activities),
  );
}

export function selectAccountTokenByTokenId(global: GlobalState, tokenId: string) {
  const accountTokens = selectCurrentAccountTokens(global);
  return accountTokens?.find((token) => token.tokenId === tokenId);
}

export function selectToken(global: GlobalState, tokenId: string) {
  return global.tokenInfo.byTokenId[tokenId];
}

export function selectTokenDetails(global: GlobalState, tokenId: string) {
  const details = global.tokenDetails.byTokenId[tokenId];
  // The description comes localized, so the details in another language stay hidden until they load in the current one
  return details?.langCode === global.settings.langCode ? details : undefined;
}

const buildUserTokenMemoized = memoize(buildUserTokenFromTokenInfo);

export function selectUserTokenMemoized(global: GlobalState, tokenId: string): UserToken | undefined {
  const apiToken = selectToken(global, tokenId);
  if (!apiToken) return undefined;

  return buildUserTokenMemoized(
    apiToken,
    selectCurrentAccountTokenBalance(global, tokenId),
    global.settings.baseCurrency,
    global.currencyRates,
  );
}

const selectTokenInfoUserTokensMemoized = memoize((
  tokensByTokenId: GlobalState['tokenInfo']['byTokenId'],
  balancesByTokenId: ApiBalanceByTokenId,
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
): UserToken[] => {
  return selectSortedTokenInfo(tokensByTokenId)
    .map((token) => buildUserTokenFromTokenInfo(
      token,
      balancesByTokenId[token.tokenId] ?? 0n,
      baseCurrency,
      currencyRates,
    ));
});

function selectSortedTokenInfo(tokensByTokenId: GlobalState['tokenInfo']['byTokenId']) {
  const reused = lastSortedTokenInfo && reuseTokenInfoOrder(lastSortedTokenInfo, tokensByTokenId);
  lastSortedTokenInfo = reused ?? sortByLocaleKeys(Object.values(tokensByTokenId), getTokenInfoSortKeys);

  return lastSortedTokenInfo;
}

/** The previous order filled with the current token objects, or undefined once a token is added, removed or renamed */
function reuseTokenInfoOrder(sorted: ApiTokenWithPrice[], tokensByTokenId: GlobalState['tokenInfo']['byTokenId']) {
  if (sorted.length !== Object.keys(tokensByTokenId).length) return undefined;

  const result: ApiTokenWithPrice[] = new Array(sorted.length);

  for (let i = 0; i < sorted.length; i++) {
    const previous = sorted[i];
    const current = tokensByTokenId[previous.tokenId];
    if (!current || (current !== previous && (current.name !== previous.name || current.symbol !== previous.symbol))) {
      return undefined;
    }

    result[i] = current;
  }

  return result;
}

export function selectTokenInfoUserTokens(global: GlobalState) {
  const accountId = selectCurrentAccountId(global);
  if (!accountId || !global.tokenInfo) {
    return undefined;
  }

  return selectTokenInfoUserTokensMemoized(
    global.tokenInfo.byTokenId,
    selectCurrentAccountState(global)?.balances?.byTokenId ?? EMPTY_BALANCES,
    global.settings.baseCurrency,
    global.currencyRates,
  );
}

export function selectMycoin(global: GlobalState) {
  const { isTestnet } = global.settings;
  return selectToken(global, isTestnet ? MYCOIN_TESTNET.tokenId : MYCOIN_MAINNET.tokenId);
}

export function selectTokenByMinterAddress(global: GlobalState, minter: string) {
  return Object.values(global.tokenInfo.byTokenId).find((token) => token.tokenAddress === minter);
}

const selectHasLocalizedTokenNamesMemoized = memoize((tokensByTokenId: GlobalState['tokenInfo']['byTokenId']) => {
  for (const tokenId in tokensByTokenId) {
    if (tokensByTokenId[tokenId].localizedName) {
      return true;
    }
  }

  return false;
});

export function selectHasLocalizedTokenNames(global: GlobalState) {
  return selectHasLocalizedTokenNamesMemoized(global.tokenInfo.byTokenId);
}

export function selectChainTokenWithMaxBalanceSlow(global: GlobalState, chain: ApiChain): UserToken | undefined {
  return (selectCurrentAccountTokens(global) ?? [])
    .filter((token) => token.chain === chain)
    .reduce<UserToken | undefined>((maxToken, token) => (
      maxToken && Number(maxToken.totalValue) >= Number(token.totalValue) ? maxToken : token
    ), undefined);
}

/** A known token as the token lists show it, with an amount and its price and value in the base currency */
export function buildUserTokenFromTokenInfo(
  token: ApiTokenWithPrice,
  amount: bigint,
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
): UserToken {
  const priceUsd = token.priceUsd ?? 0;
  const percentChange24h = token.percentChange24h ?? 0;
  const price = priceUsd ? calculateTokenPrice(priceUsd, baseCurrency, currencyRates) : 0;

  return {
    ...token,
    amount,
    price,
    priceUsd,
    change24h: round(percentChange24h / 100, 4),
    percentChange24h,
    totalValue: amount > 0n && price ? toBig(amount, token.decimals).mul(price).toString() : '0',
  };
}

function getTokenInfoSortKeys({ name, symbol }: ApiTokenWithPrice) {
  return [name.trim().toLowerCase(), symbol.trim().toLowerCase()];
}

function getIsTokenInfoSliceSame(
  balancesByTokenId: ApiBalanceByTokenId | undefined,
  tokenInfo: GlobalState['tokenInfo'],
  otherTokenInfo: GlobalState['tokenInfo'],
) {
  if (tokenInfo === otherTokenInfo) return true;

  for (const tokenId in balancesByTokenId) {
    if (tokenInfo.byTokenId[tokenId] !== otherTokenInfo.byTokenId[tokenId]) return false;
  }

  return true;
}

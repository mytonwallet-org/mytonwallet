import type { ApiBaseCurrency, ApiHistoryList, ApiPriceHistory, ApiPriceHistoryPeriod, ApiToken } from '../types';

import { DEFAULT_PRICE_CURRENCY } from '../../config';
import { callBackendGet } from '../common/backend';
import { getTokenById, tokensPreload } from '../common/tokens';

export async function fetchPriceHistory(
  tokenId: string,
  period: ApiPriceHistoryPeriod,
  baseCurrency: ApiBaseCurrency = DEFAULT_PRICE_CURRENCY,
  fallbackToken?: Pick<ApiToken, 'chain' | 'tokenAddress' | 'symbol'>,
): Promise<ApiPriceHistory | undefined> {
  await tokensPreload.promise;
  const token = getTokenById(tokenId) ?? fallbackToken;

  if (!token) {
    throw new Error('Token not found');
  }

  const assetId = `${token.chain}:${token.tokenAddress ?? token.symbol}`;

  return callBackendGet<ApiPriceHistory>(`/prices/chart/${encodeURIComponent(assetId)}`, {
    base: baseCurrency,
    period,
    withSegments: true,
  });
}

export async function fetchTokenNetWorthHistory(
  accountAddress: string,
  assetId: string,
  period: ApiPriceHistoryPeriod,
  baseCurrency: ApiBaseCurrency = DEFAULT_PRICE_CURRENCY,
): Promise<ApiHistoryList | { error: string }> {
  return callBackendGet('/portfolio/net-worth-by-asset', {
    base: baseCurrency,
    period,
    walletAddress: accountAddress,
    assetAddress: assetId,
  });
}

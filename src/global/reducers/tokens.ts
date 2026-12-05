import type { ApiTokenWithPrice } from '../../api/types';
import type { GlobalState, PriceHistoryBackfillPeriods, PriceHistoryPeriods, TokenDetailsState } from '../types';

import { updateAccountState } from './misc';

export function updateTokenPriceHistory(
  global: GlobalState,
  tokenId: string,
  partial: PriceHistoryPeriods,
  backfillPartial?: PriceHistoryBackfillPeriods,
): GlobalState {
  const { byTokenId, backfillByTokenId } = global.tokenPriceHistory;

  return {
    ...global,
    tokenPriceHistory: {
      ...global.tokenPriceHistory,
      byTokenId: {
        ...byTokenId,
        [tokenId]: {
          ...byTokenId[tokenId],
          ...partial,
        },
      },
      ...(backfillPartial && {
        backfillByTokenId: {
          ...backfillByTokenId,
          [tokenId]: {
            ...backfillByTokenId?.[tokenId],
            ...backfillPartial,
          },
        },
      }),
    },
  };
}

export function clearTokenPriceHistory(global: GlobalState): GlobalState {
  return {
    ...global,
    tokenPriceHistory: {
      byTokenId: {},
      restoredByTokenId: {},
    },
  };
}

export function updateTokenDetails(
  global: GlobalState,
  partialByTokenId: Record<string, TokenDetailsState>,
): GlobalState {
  const byTokenId = { ...global.tokenDetails.byTokenId };
  for (const [tokenId, partial] of Object.entries(partialByTokenId)) {
    byTokenId[tokenId] = { ...byTokenId[tokenId], ...partial };
  }

  return {
    ...global,
    tokenDetails: { byTokenId },
  };
}

export function updateTokenNetWorthHistory(
  global: GlobalState,
  accountId: string,
  tokenId: string,
  partial: PriceHistoryPeriods,
): GlobalState {
  const { byAccountId } = global;
  const accountState = byAccountId[accountId];
  if (!accountState) {
    return global;
  }

  const byTokenId = accountState.tokenNetWorthHistory || {};

  return updateAccountState(global, accountId, {
    tokenNetWorthHistory: {
      ...byTokenId,
      [tokenId]: {
        ...byTokenId[tokenId],
        ...partial,
      },
    },
  });
}

export function updateTokenInfo(global: GlobalState, partial: Record<string, ApiTokenWithPrice>): GlobalState {
  return {
    ...global,
    tokenInfo: {
      ...global.tokenInfo,
      byTokenId: {
        ...global.tokenInfo.byTokenId,
        ...partial,
      },
    },
  };
}

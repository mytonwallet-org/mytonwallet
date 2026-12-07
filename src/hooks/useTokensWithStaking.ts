import { useMemo } from '../lib/teact/teact';

import type { ApiBaseCurrency, ApiCurrencyRates, ApiStakingState } from '../api/types';
import type { UserToken } from '../global/types';

import { STAKING_POSITION_ID_PREFIX } from '../config';
import { calculateTokenPrice } from '../util/calculatePrice';
import { toBig } from '../util/decimals';
import { buildCollectionByKey } from '../util/iteratees';
import { getFullStakingBalance, getIsActiveStakingState } from '../util/staking';
import { sortTokens } from '../util/tokens';

interface UseTokensWithStakingOptions {
  tokens?: UserToken[];
  states?: ApiStakingState[];
  baseCurrency: ApiBaseCurrency;
  currencyRates?: ApiCurrencyRates;
  pinnedItemIds?: string[];
  alwaysHiddenItemIds?: string[];
}

export default function useTokensWithStaking({
  tokens,
  states,
  baseCurrency,
  currencyRates,
  pinnedItemIds = [],
  alwaysHiddenItemIds = [],
}: UseTokensWithStakingOptions) {
  const activeStates = useMemo(() => states?.filter(getIsActiveStakingState) ?? [], [states]);

  return useMemo((): UserToken[] | undefined => {
    if (!tokens || !currencyRates) return tokens;

    const tokenByTokenId = buildCollectionByKey(tokens, 'tokenId');
    const result: UserToken[] = [...tokens];

    activeStates.forEach((state) => {
      const token = tokenByTokenId[state.tokenId];
      if (token) {
        const stakingTokenId = `${STAKING_POSITION_ID_PREFIX}${state.tokenId}`;
        const stakingAmount = getFullStakingBalance(state);

        // Calculate `totalValue` for staking clone based on staking amount and token price
        const price = calculateTokenPrice(token.priceUsd ?? 0, baseCurrency, currencyRates);
        const stakingTotalValue = toBig(stakingAmount, token.decimals)
          .mul(price)
          .toString();

        // Staking tokens have their own visibility state based on their tokenId
        const isStakingDisabled = alwaysHiddenItemIds.includes(stakingTokenId);

        result.push({
          ...token,
          positionId: stakingTokenId,
          amount: stakingAmount,
          totalValue: stakingTotalValue,
          isDisabled: isStakingDisabled,
          isStaking: true,
          stakingId: state.id,
        });
      }
    });

    return sortTokens(result, pinnedItemIds);
  }, [activeStates, alwaysHiddenItemIds, baseCurrency, currencyRates, pinnedItemIds, tokens]);
}

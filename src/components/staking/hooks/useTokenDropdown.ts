import { useMemo } from '../../../lib/teact/teact';

import type { ApiBaseCurrency, ApiCurrencyRates, ApiStakingState, ApiTokenWithPrice } from '../../../api/types';
import type { AmountInputToken } from '../../ui/AmountInput';

import { calculateTokenPrice } from '../../../util/calculatePrice';
import {
  filterStakingStatesByTonStrategy,
  getIsActiveStakingState,
  getIsNewStakeAllowed,
} from '../../../util/staking';

interface Options {
  tokenByTokenId?: Record<string, ApiTokenWithPrice>;
  states?: ApiStakingState[];
  shouldUseNominators?: boolean;
  selectedStakingId?: string;
  isViewMode?: boolean;
  // Keeps active positions of tokens closed for new stakes selectable (e.g. to navigate to them), even when not
  // selected. Only for the info view; the new-stake form must omit it so closed tokens can't start a new stake.
  shouldKeepActiveBlockedStates?: boolean;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
}

export function useTokenDropdown({
  tokenByTokenId, states, shouldUseNominators, selectedStakingId, isViewMode, shouldKeepActiveBlockedStates,
  baseCurrency, currencyRates,
}: Options) {
  const selectableTokens = useMemo<AmountInputToken[]>(() => {
    if (!tokenByTokenId || !states) {
      return [];
    }

    let stakingTokens = getStakingTokens(
      tokenByTokenId, states, shouldUseNominators, selectedStakingId, shouldKeepActiveBlockedStates,
    );

    if (isViewMode) {
      stakingTokens = stakingTokens.filter(({ id }) => id === selectedStakingId);
    }

    const result = stakingTokens.map((token) => ({
      ...token,
      price: calculateTokenPrice(token.priceUsd, baseCurrency, currencyRates),
    }));

    return result;
  }, [
    tokenByTokenId, states, shouldUseNominators, isViewMode, selectedStakingId, shouldKeepActiveBlockedStates,
    baseCurrency, currencyRates,
  ]);

  const selectedToken = useMemo(
    () => selectableTokens.find((token) => token.id === selectedStakingId),
    [selectableTokens, selectedStakingId],
  );

  return [selectedToken, selectableTokens] as const;
}

export function getStakingTokens(
  tokenByTokenId: Record<string, ApiTokenWithPrice>,
  states: ApiStakingState[],
  shouldUseNominators?: boolean,
  selectedStakingId?: string,
  shouldKeepActiveBlockedStates?: boolean,
) {
  return filterStakingStatesByTonStrategy(states, shouldUseNominators)
    .filter((state) => tokenByTokenId[state.tokenId]
      && (getIsNewStakeAllowed(state.tokenId)
        || state.id === selectedStakingId
        || (shouldKeepActiveBlockedStates && getIsActiveStakingState(state))))
    .map<ApiTokenWithPrice & { id: string }>((state) => ({
      ...tokenByTokenId[state.tokenId],
      id: state.id,
    }));
}

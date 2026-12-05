import type { ApiStakingState, ApiStakingType } from '../../api/types';

import {
  ETHENA_STAKING_MIN_AMOUNT,
  MIN_ACTIVE_STAKING_REWARDS,
  NEW_STAKE_DISABLED_TOKEN_IDS,
  NOMINATORS_STAKING_MIN_AMOUNT,
  STAKING_MIN_AMOUNT,
} from '../../config';

export function getIsNewStakeAllowed(tokenId?: string) {
  return !tokenId || !NEW_STAKE_DISABLED_TOKEN_IDS.has(tokenId);
}

export function filterStakingStatesByTonStrategy(
  states: ApiStakingState[],
  shouldUseNominators?: boolean,
) {
  const hasNominatorsStake = states.some((state) => (
    state.type === 'nominators' && getIsActiveStakingState(state)
  ));
  const hasLiquidStake = states.some((state) => (
    state.type === 'liquid' && getIsActiveStakingState(state)
  ));

  if (shouldUseNominators && !hasLiquidStake) {
    return states.filter((state) => state.type !== 'liquid');
  }
  if (!shouldUseNominators && !hasNominatorsStake) {
    return states.filter((state) => state.type !== 'nominators');
  }
  return states;
}

/**
 * Answers which position a token tokenId refers to. TON is the only tokenId two positions can share:
 * an account gets a nominators position only when the API builds one for it, so the position's own
 * presence answers whether this account stakes through nominators - a flag read separately could
 * contradict it. An active liquid stake still wins the tie, since nominators is the legacy pool.
 */
export function pickStakingStateForToken(states: ApiStakingState[], tokenId: string) {
  const matching = states.filter((state) => state.tokenId === tokenId);

  if (matching.length < 2) {
    return matching[0];
  }

  const liquid = matching.find((state) => state.type === 'liquid');
  if (liquid && getIsActiveStakingState(liquid)) {
    return liquid;
  }

  return matching.find((state) => state.type === 'nominators') ?? matching[0];
}

export function getStakingMinAmount(type?: ApiStakingType) {
  switch (type) {
    case 'nominators':
      return NOMINATORS_STAKING_MIN_AMOUNT;
    case 'ethena':
      return ETHENA_STAKING_MIN_AMOUNT;
    default:
      return STAKING_MIN_AMOUNT;
  }
}

export function getUnstakeTime(state?: ApiStakingState) {
  switch (state?.type) {
    case 'nominators':
    case 'liquid':
      return state.end;
    case 'ethena':
      return state.unlockTime;
    default:
      return undefined;
  }
}

export function getStakingTitle(stakingType?: ApiStakingState['type']) {
  return stakingType === 'ethena' ? 'How does it work?' : 'Why this is safe';
}

export type StakingStateStatus = 'inactive' | 'active' | 'unstakeRequested' | 'readyToClaim';

export function getStakingStateStatus(state: ApiStakingState): StakingStateStatus {
  if (state.unstakeRequestAmount) {
    if (state.type === 'ethena' && state.unlockTime && state.unlockTime <= Date.now()) {
      return 'readyToClaim';
    }

    return 'unstakeRequested';
  }
  if (getIsActiveStakingState(state)) {
    return 'active';
  }
  return 'inactive';
}

export function getIsActiveStakingState(state: ApiStakingState) {
  return Boolean(
    state.balance
    || state.unstakeRequestAmount
    || ('unclaimedRewards' in state && state.unclaimedRewards > MIN_ACTIVE_STAKING_REWARDS),
  );
}

export function getIsStakingClaimable(state: ApiStakingState) {
  if (state.type === 'jetton') {
    return state.unclaimedRewards > 0n;
  }

  return getStakingStateStatus(state) === 'readyToClaim';
}

export function getIsStakingUnstakeable(state: ApiStakingState) {
  return getUnstakeableBalance(state) > 0n;
}

/** Ethena and jetton balances never include a pending request */
export function getUnstakeableBalance(state: ApiStakingState): bigint {
  switch (state.type) {
    case 'nominators':
    case 'liquid':
      return state.balance - (state.unstakeRequestAmount ?? 0n);
  }

  return state.balance;
}

export function getIsLongUnstake(state: ApiStakingState, amount?: bigint): boolean | undefined {
  switch (state.type) {
    case 'nominators': {
      return true;
    }
    case 'liquid': {
      return amount === undefined ? false : amount > state.instantAvailable;
    }
    case 'jetton': {
      return false;
    }
    case 'ethena': {
      return true;
    }
  }

  return undefined;
}

export function getFullStakingBalance(state: ApiStakingState): bigint {
  switch (state.type) {
    case 'jetton': {
      return state.balance + state.unclaimedRewards;
    }
    case 'liquid': {
      // The loyalty bonus is not held in the STAKED jetton, so `balance` can't contain it - the unstake
      // limit (`getUnstakeableBalance`) derives from that number, and inflating it would build a burn
      // for more jettons than the wallet holds. It is the holder's money all the same, and arrives as
      // a separate transfer on unstake, so it belongs in the full balance.
      return state.balance + (state.loyaltyBalance ?? 0n);
    }
    case 'ethena': {
      return state.balance + state.unstakeRequestAmount;
    }
  }

  return state.balance;
}

import type { ApiChain } from '../../api/types';

import { getChainByTokenId } from '../tokens';

export function isSwapPairValid(
  tokenInId: string,
  tokenOutId: string,
  accountChains: Partial<Record<ApiChain, unknown>>,
): boolean {
  if (tokenInId === tokenOutId) {
    return false;
  }

  return isSwapPairInAccountScope(tokenInId, tokenOutId, accountChains);
}

/**
 * The app UI doesn't support cases where the "in" token is sent from an external source, and the "out" token is sent
 * to an external wallet. So, we forbid pairs where neither token's chain is in the user's account chains.
 */
export function isSwapPairInAccountScope(
  tokenInId: string,
  tokenOutId: string,
  accountChains: Partial<Record<ApiChain, unknown>>,
) {
  return getChainByTokenId(tokenInId) in accountChains || getChainByTokenId(tokenOutId) in accountChains;
}

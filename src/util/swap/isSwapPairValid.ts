import type { ApiChain, ApiSwapVersion } from '../../api/types';
import type { AssetPairs } from '../../global/types';

import { getChainByTokenId } from '../tokens';

export function isSwapPairValid(
  tokenInId: string,
  tokenOutId: string,
  pairsByTokenId: Record<string, AssetPairs> | undefined,
  swapVersion: ApiSwapVersion,
  accountChains: Partial<Record<ApiChain, unknown>>,
): boolean {
  if (!isSwapPairInAccountScope(tokenInId, tokenOutId, accountChains)) {
    return false;
  }

  return !!pairsByTokenId?.[tokenInId]?.[tokenOutId]
    || isWellKnownAllowedPair(getChainByTokenId(tokenInId), getChainByTokenId(tokenOutId), swapVersion);
}

/**
 * The app UI doesn't support cases where the "in" token is sent from an external source, and the "out" token is sent
 * to an external wallet. So, we forbid pairs where neither token's chain is in the user's account chains, even if
 * such swap is technically possible (i.e. occurs in `pairsByTokenId`).
 */
export function isSwapPairInAccountScope(
  tokenInId: string,
  tokenOutId: string,
  accountChains: Partial<Record<ApiChain, unknown>>,
) {
  return getChainByTokenId(tokenInId) in accountChains || getChainByTokenId(tokenOutId) in accountChains;
}

// TODO: implement chainAgnostic system
function isWellKnownAllowedPair(tokenInChain: ApiChain, tokenOutChain: ApiChain, swapVersion: ApiSwapVersion) {
  return swapVersion === 3 && tokenInChain === tokenOutChain && ['ton', 'solana'].includes(tokenInChain);
}

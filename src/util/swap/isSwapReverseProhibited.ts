import type { AssetPairs } from '../../global/types';
import { SwapType } from './types';

import { getChainConfig } from '../chain';
import { getChainByTokenId } from '../tokens';

/**
 * Whether the swap can be estimated only from the "in" amount. This happens with swaps between chains,
 * with chains that cannot estimate by the buy amount, and with pairs the backend marks as `isReverseProhibited`.
 */
export function isSwapReverseProhibited(
  tokenInId: string,
  tokenOutId: string,
  swapType: SwapType,
  pairsByTokenId?: Record<string, AssetPairs>,
) {
  const tokenInChain = getChainByTokenId(tokenInId);
  const tokenOutChain = getChainByTokenId(tokenOutId);
  const isOnchainBuyAmountUnsupported = Boolean(tokenInChain
    && tokenInChain === tokenOutChain
    && !getChainConfig(tokenInChain).canSwapByBuyAmount);

  return swapType !== SwapType.OnChain
    || isOnchainBuyAmountUnsupported
    || Boolean(pairsByTokenId?.[tokenInId]?.[tokenOutId]?.isReverseProhibited);
}

import { SwapType } from './types';

import { getChainConfig } from '../chain';
import { getChainByTokenId } from '../tokens';

/**
 * Whether the swap can be estimated only from the "in" amount. This happens with swaps between chains and with
 * chains that cannot estimate by the buy amount.
 */
export function isSwapReverseProhibited(
  tokenInId: string,
  tokenOutId: string,
  swapType: SwapType,
) {
  const tokenInChain = getChainByTokenId(tokenInId);
  const tokenOutChain = getChainByTokenId(tokenOutId);
  const isOnchainBuyAmountUnsupported = Boolean(tokenInChain
    && tokenInChain === tokenOutChain
    && !getChainConfig(tokenInChain).canSwapByBuyAmount);

  return swapType !== SwapType.OnChain || isOnchainBuyAmountUnsupported;
}

import type { ApiChain, ApiSwapAsset, ApiTokenWithPrice } from '../../api/types';
import type { Account, UserSwapToken } from '../../global/types';
import { SwapType } from './types';

import { getChainConfig } from '../chain';
import { getChainByTokenId } from '../tokens';

export function getSwapType(
  tokenInId: string,
  tokenOutId: string,
  accountChains: Partial<Record<ApiChain, unknown>>,
): SwapType {
  const tokenInChain = getChainByTokenId(tokenInId);
  const tokenOutChain = getChainByTokenId(tokenOutId);

  if (isOnChainSwap(tokenInChain, tokenOutChain)) {
    return SwapType.OnChain;
  }

  if (!(tokenInChain in accountChains)) {
    return SwapType.CrosschainToWallet;
  }

  return tokenOutChain in accountChains
    ? SwapType.CrosschainInsideWallet
    : SwapType.CrosschainFromWallet;
}

/** Returns `true` if the swap goes from and to the wallets inside the given account */
export function getIsInternalSwap({
  from,
  to,
  toAddress,
  accountChains,
}: {
  from?: UserSwapToken | ApiSwapAsset | ApiTokenWithPrice;
  to?: UserSwapToken | ApiSwapAsset | ApiTokenWithPrice;
  toAddress?: string;
  accountChains?: Account['byChain'];
}) {
  if (!from || !to) {
    return false;
  }

  const isOnchainSwap = isOnChainSwap(from.chain as ApiChain, to.chain as ApiChain);
  const isInternalCrosschainSwap = !isOnchainSwap
    && !!accountChains
    && !!toAddress
    && from.chain in accountChains
    && accountChains[to.chain as ApiChain]?.address === toAddress;

  return isOnchainSwap || isInternalCrosschainSwap;
}

// TODO: abstract cex/dex swap on client side to make same-chain cex swaps possible
function isOnChainSwap(tokenInChain: ApiChain, tokenOutChain: ApiChain) {
  return tokenInChain === tokenOutChain && getChainConfig(tokenInChain).isOnchainSwapSupported;
}

import type {
  ApiBalanceByTokenId, ApiChain, ApiPerpsDepositAsset, ApiTokenWithPrice,
} from '../../../api/types';

import { ARBITRUM_USDC_MAINNET } from '../../../config';
import { getIsSupportedChain } from '../../../util/chain';
import { toDecimal } from '../../../util/decimals';
import { findNearDepositBalance, getNearDepositTokenIds } from '../../../util/nearDeposit';

export function findDepositAssetWorthMore(
  depositAssets: ApiPerpsDepositAsset[],
  balancesByTokenId: ApiBalanceByTokenId = {},
  availableChains: Partial<Record<ApiChain, unknown>> = {},
  tokensByTokenId: Record<string, ApiTokenWithPrice> = {},
) {
  const usdcBalance = balancesByTokenId[ARBITRUM_USDC_MAINNET.tokenId] ?? 0n;
  let largest: { tokenId?: string; value: number } = {
    value: Number(toDecimal(usdcBalance, ARBITRUM_USDC_MAINNET.decimals)),
  };

  for (const asset of depositAssets) {
    if (getNearDepositTokenIds(asset).includes(ARBITRUM_USDC_MAINNET.tokenId)) continue;

    const known = tokensByTokenId[asset.tokenId];
    const chain = known?.chain ?? (getIsSupportedChain(asset.blockchain) ? asset.blockchain : undefined);
    if (!chain || !(chain in availableChains)) continue;

    const balance = findNearDepositBalance(balancesByTokenId, asset);
    if (balance <= 0n) continue;

    const value = Number(toDecimal(balance, known?.decimals ?? asset.decimals)) * asset.priceUsd;
    if (value > largest.value) {
      largest = { tokenId: asset.tokenId, value };
    }
  }

  return largest.tokenId;
}

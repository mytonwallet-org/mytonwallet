import type { ApiNetwork } from '../../../types';

import { buildTokenId } from '../../../../util/tokenId';
import { getTokenById, updateFetchedTokens } from '../../../common/tokens';
import { fetchAssetsByAddresses } from '../wallet';

export async function updateTokensMetadataByAddress(network: ApiNetwork, addresses: string[], signal?: AbortSignal) {
  const tokenIds = addresses.map((e) => ({ address: e, tokenId: buildTokenId('solana', e) }));

  const uncachedTokenAddresses: string[] = [];
  for (const asset of tokenIds) {
    const metadata = getTokenById(asset.tokenId);
    if (!metadata) {
      uncachedTokenAddresses.push(asset.address);
    }
  }

  if (uncachedTokenAddresses.length) {
    const fetched = await fetchAssetsByAddresses(network, uncachedTokenAddresses, signal);
    await updateFetchedTokens(fetched, { signal });
  }
}

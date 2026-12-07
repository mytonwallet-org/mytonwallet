import type { ApiNetwork, EVMChain } from '../../../types';

import { buildTokenId } from '../../../../util/tokenId';
import { getTokenById, updateFetchedTokens } from '../../../common/tokens';
import { fetchAssetsByAddresses } from '../wallet';

export async function updateTokensMetadataByAddress(
  network: ApiNetwork,
  chain: EVMChain,
  addresses: string[],
  signal?: AbortSignal,
) {
  const tokenIds = addresses.map((e) => ({ address: e, tokenId: buildTokenId(chain, e) }));

  const uncachedTokenAddresses: string[] = [];
  for (const asset of tokenIds) {
    const metadata = getTokenById(asset.tokenId);

    if (!metadata) {
      uncachedTokenAddresses.push(asset.address);
    }
  }

  if (uncachedTokenAddresses.length) {
    const fetched = await fetchAssetsByAddresses(network, chain, uncachedTokenAddresses, signal);
    await updateFetchedTokens(fetched, { signal });
  }
}

import type { LangCode } from '../../global/types';
import type {
  ApiChain,
  ApiMarketAsset,
  ApiMarketAssetsResponse,
  ApiMarketAssetsResponseWithTokenId,
} from '../types';

import { getIsSupportedChain } from '../../util/chain';
import { callBackendGet } from '../common/backend';
import { getSwapItemTokenId } from '../common/swap';
import { getBackendTransportSdk, isBackendTransportEnabled } from '../transport';

/**
 * The catalogue also covers chains only swaps and the CEX providers use, and a card for one of them
 * opens a token screen that cannot resolve. Dropping them here is what narrows `chain` to
 * `ApiChain`, and it covers every platform, since all three read the market through this method.
 */
function enrichMarketResponse(response: ApiMarketAssetsResponse): ApiMarketAssetsResponseWithTokenId {
  return {
    sections: response.sections
      .map((section) => ({
        ...section,
        assets: section.assets
          .filter((e): e is ApiMarketAsset & { chain: ApiChain } => getIsSupportedChain(e.chain))
          .map((e) => ({
            ...e,
            tokenId: getSwapItemTokenId(e.tokenId, e.chain),
          })),
      }))
      .filter((section) => section.assets.length > 0),
  };
}

export async function fetchMarketAssets(langCode?: LangCode): Promise<ApiMarketAssetsResponseWithTokenId | undefined> {
  const params = langCode ? { langCode } : undefined;
  const response = isBackendTransportEnabled()
    ? await getBackendTransportSdk('mainnet').getMarketData(params)
    : await callBackendGet<ApiMarketAssetsResponse>('/market/assets', params);

  return enrichMarketResponse(response);
}

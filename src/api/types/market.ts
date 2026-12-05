import type { ApiChain } from './misc';

export type ApiMarketSectionLayout = 'largeHorizontal' | 'grid' | 'rows';

export type ApiMarketAsset = {
  tokenId: string;
  name: string;
  symbol: string;
  /** Any chain the backend knows, including ones this app cannot open; narrowed by `fetchMarketAssets` */
  chain: string;
  image: string;
  tokenAddress?: string;
  label?: string;
  price: number;
  percentChange24h: number;
  sparkline?: number[];
  tintColor?: string;
};

export type ApiMarketSection<Asset = ApiMarketAsset> = {
  id: string;
  title: string;
  layout: ApiMarketSectionLayout;
  /** Mutually exclusive with `desktopLimit` / `mobileLimit`. */
  limit?: number;
  desktopLimit?: number;
  mobileLimit?: number;
  hasMore: boolean;
  assets: Asset[];
};

export type ApiMarketAssetsResponse = {
  sections: ApiMarketSection[];
};

export type ApiMarketAssetWithTokenId = Omit<ApiMarketAsset, 'chain'> & {
  chain: ApiChain;
  tokenId: string;
};

export type ApiMarketSectionWithTokenId = Omit<ApiMarketSection, 'assets'> & {
  assets: ApiMarketAssetWithTokenId[];
};

export type ApiMarketAssetsResponseWithTokenId = {
  sections: ApiMarketSectionWithTokenId[];
};

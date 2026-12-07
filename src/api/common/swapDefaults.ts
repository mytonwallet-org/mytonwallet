import type { ApiSwapDefaults, ApiSwapDefaultsRequest, ApiToken } from '../types';

import { getChainConfig } from '../../util/chain';

export function resolveSwapDefaults(request: ApiSwapDefaultsRequest): ApiSwapDefaults {
  const { tokenOut, accountChains, network, balancesUsdByTokenId } = request;
  let tokenIn = request.tokenIn;
  if (tokenIn && tokenOut) return { tokenIn, tokenOut };

  const defaultChain = tokenIn?.chain ?? tokenOut?.chain ?? accountChains[0];
  if (!defaultChain) return { tokenIn, tokenOut };

  const chains = [...new Set([...accountChains, defaultChain])];
  const configs = chains.map(getChainConfig);
  const stableTokenIds = new Set(configs.flatMap(
    (config) => [config.usdtTokenId[network], config.usdcTokenId?.[network]],
  )
    .filter(Boolean));
  const isNative = (token: ApiToken) => token.tokenId === getChainConfig(token.chain).nativeToken.tokenId;
  const isStable = (token: ApiToken) => stableTokenIds.has(token.tokenId);

  const ranked = configs.flatMap((config) => config.tokenInfo)
    .filter((token) => isNative(token) || isStable(token))
    .map((token) => ({
      token,
      balanceUsd: accountChains.includes(token.chain) ? balancesUsdByTokenId[token.tokenId] ?? 0 : 0,
    }))
    .sort((a, b) => b.balanceUsd - a.balanceUsd);

  if (!tokenIn && !tokenOut) {
    const funded = ranked.filter((item) => item.balanceUsd > 0);
    tokenIn = funded[0]?.token ?? getChainConfig(defaultChain).nativeToken;
    if (funded[1]) return { tokenIn, tokenOut: funded[1].token };
  }

  const fixedToken = (tokenIn ?? tokenOut)!;
  const candidates = [
    ...ranked.filter(({ token }) => token.chain === fixedToken.chain && isStable(token) && !isStable(fixedToken)),
    ...ranked.filter(({ token }) => token.chain === fixedToken.chain && isNative(token) && !isNative(fixedToken)),
    ...ranked.filter(({ token }) => token.chain !== fixedToken.chain && isStable(token)),
    ...ranked.filter(({ token }) => token.chain !== fixedToken.chain && isNative(token)),
  ];
  const opposite = (tokenIn ? candidates[0] : candidates.find((item) => item.balanceUsd > 0) ?? candidates[0])?.token;

  return { tokenIn: tokenIn ?? opposite, tokenOut: tokenOut ?? opposite };
}

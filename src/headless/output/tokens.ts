import type { ApiChain, ApiToken } from '../../api/types';

import { findChainConfig } from '../../util/chain';
import { toDecimal } from '../../util/decimals';
import { safeHumanDisplay, sanitizeText } from '../../util/untrustedText';

const MAX_SYMBOL_LENGTH = 16;
const MAX_NAME_LENGTH = 64;

export interface TokenIdentity {
  tokenId: string;
  symbol: string;
  name: string;
  /**
   * Whether the token is the chain's native one or one the wallet backend lists. Anyone can create a token with
   * any name, so the name and symbol of an unlisted token prove nothing.
   */
  isListed: boolean;
  tokenAddress?: string;
  /** Absent while the token's metadata is not known */
  decimals?: number;
}

/** The chain may be one the wallet does not support, such as the other side of a cross-chain swap */
export function describeToken(chain: ApiChain, tokenId: string, token: ApiToken | undefined): TokenIdentity {
  const nativeToken = findChainConfig(chain)?.nativeToken;

  if (nativeToken && tokenId === nativeToken.tokenId) {
    return {
      tokenId,
      symbol: nativeToken.symbol,
      name: nativeToken.name,
      isListed: true,
      decimals: nativeToken.decimals,
    };
  }

  if (!token) {
    return { tokenId, symbol: '?', name: 'Unknown token', isListed: false };
  }

  const isListed = Boolean(token.isFromBackend);
  const sensitiveIdentifiers = token.tokenAddress ? [token.tokenAddress] : [];

  return {
    tokenId,
    symbol: isListed
      ? sanitizeText(token.symbol, MAX_SYMBOL_LENGTH)
      : safeHumanDisplay(token.symbol, '?', MAX_SYMBOL_LENGTH, sensitiveIdentifiers),
    name: isListed
      ? sanitizeText(token.name, MAX_NAME_LENGTH)
      : safeHumanDisplay(token.name, 'Unknown token', MAX_NAME_LENGTH, sensitiveIdentifiers),
    isListed,
    tokenAddress: token.tokenAddress,
    decimals: token.decimals,
  };
}

/** The amount in whole units; absent when the token's decimals are not known */
export function formatTokenAmount(amount: bigint, decimals: number | undefined) {
  return decimals === undefined ? undefined : toDecimal(amount, decimals, true);
}

/** An amount of a chain's native token, given in base units, with the token's symbol */
export function formatNativeAmount(
  amountRaw: bigint | string,
  { nativeDecimals, nativeSymbol }: { nativeDecimals: number; nativeSymbol: string },
) {
  return `${toDecimal(BigInt(amountRaw), nativeDecimals, true)} ${nativeSymbol}`;
}

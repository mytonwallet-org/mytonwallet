import type { ApiCardInfo, ApiNetwork, ApiTokenWithPrice } from '../api/types';
import type { MintCardPayment } from '../global/types';

import { TON_USDT_MAINNET, TON_USDT_TESTNET, TONCOIN } from '../config';
import { Big } from '../lib/big.js';

const USDT_BY_NETWORK = {
  mainnet: TON_USDT_MAINNET,
  testnet: TON_USDT_TESTNET,
};

const TEN = Big(10);

/** What a tier costs, or `undefined` when it cannot be paid for */
export function buildMintCardPayment(
  cardInfo: ApiCardInfo,
  network: ApiNetwork,
  tokensById: Record<string, ApiTokenWithPrice>,
): MintCardPayment | undefined {
  const tokenId = getMintCardPaymentTokenId(cardInfo, network);
  if (!tokenId || !getIsValidPrice(cardInfo.price)) return undefined;

  const token = tokensById[tokenId];
  const isNative = tokenId === TONCOIN.tokenId;
  const usdt = USDT_BY_NETWORK[network];
  const tokenAddress = isNative ? undefined : usdt.tokenAddress;
  const decimals = isNative ? TONCOIN.decimals : usdt.decimals;
  if (!token || token.tokenId !== tokenId || token.chain !== TONCOIN.chain
    || token.decimals !== decimals || token.tokenAddress !== tokenAddress) return undefined;

  const amount = getMintCardPaymentAmount(cardInfo.price, decimals);
  if (amount <= 0n) return undefined;

  return { tokenId, ...(tokenAddress && { tokenAddress }), amount };
}

/** Neither a missing designation nor conflicting fields authorize a payment. */
export function getMintCardPaymentTokenId({ paymentTokenId, tokenAddress }: ApiCardInfo, network: ApiNetwork) {
  if (paymentTokenId !== undefined) {
    return supportsGramCardMint(network) && paymentTokenId === TONCOIN.tokenId && tokenAddress === undefined
      ? TONCOIN.tokenId
      : undefined;
  }

  // The backend names even the testnet jetton by its mainnet-format address.
  const usdt = USDT_BY_NETWORK[network];
  return typeof tokenAddress === 'string' && `ton:${tokenAddress}` === usdt.tokenId ? usdt.tokenId : undefined;
}

export function supportsGramCardMint(network: ApiNetwork) {
  return network === 'mainnet';
}

/**
 * The price in the token's smallest units, rounded half up from the shortest decimal form of the number, which is the
 * amount the backend expects: 19.99 USD₮ is 19_990_000
 */
export function getMintCardPaymentAmount(price: number, decimals: number) {
  return BigInt(Big(price).times(TEN.pow(decimals)).round(0, Big.roundHalfUp).toFixed());
}

function getIsValidPrice(price: unknown): price is number {
  return typeof price === 'number' && Number.isFinite(price) && price > 0;
}

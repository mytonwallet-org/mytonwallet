import type { ApiBalanceByTokenId } from '../api/types';

import { buildTokenId } from './tokenId';
import { findNativeToken } from './tokens';

/** A token id is `chain:native` or `chain:<address>`. The address is what the wallet sends when the catalogue omits it. */
export function resolveNearOriginContract(deposit: { tokenId: string; contract?: string }) {
  const separator = deposit.tokenId.indexOf(':');
  const suffix = separator >= 0 ? deposit.tokenId.slice(separator + 1) : '';

  if (!suffix || suffix === 'native') return undefined;

  return deposit.contract || suffix;
}

/** The wallet balance of a Near Intents origin token, under the catalogue's id or under the id the wallet uses */
export function findNearDepositBalance(
  balancesByTokenId: ApiBalanceByTokenId,
  deposit: { tokenId: string; blockchain: string; contract?: string },
) {
  const heldTokenId = getNearDepositTokenIds(deposit).find((item) => balancesByTokenId[item] !== undefined);

  return heldTokenId === undefined ? 0n : balancesByTokenId[heldTokenId];
}

/** The catalogue's id of a Near Intents origin token and the id the wallet uses for it */
export function getNearDepositTokenIds(deposit: { tokenId: string; blockchain: string; contract?: string }) {
  const { tokenId, blockchain: chain } = deposit;
  const contract = resolveNearOriginContract(deposit);
  const ids = [tokenId];

  if (contract) {
    try {
      ids.push(buildTokenId(chain, contract));
    } catch {
      // The origin contract is not a canonical address of this chain
    }
  } else {
    const nativeTokenId = findNativeToken(chain)?.tokenId;
    if (nativeTokenId) ids.push(nativeTokenId);
  }

  return [...new Set(ids)];
}

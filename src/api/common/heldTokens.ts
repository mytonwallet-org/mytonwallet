import type { ApiBalanceByTokenId, ApiNetwork } from '../types';

import { parseAccountId } from '../../util/account';

/**
 * Tracks which tokens the polled wallets hold, so that the backend is asked for the details of those tokens only. The
 * token cache is a poor substitute: it accumulates every token ever seen on the device and is cleared on sign-out
 * alone.
 *
 * The set only grows while an account is polled. Balances reach it both as full snapshots and as single-token socket
 * deltas, and the two are indistinguishable at this point, so replacing a wallet's set with an incoming map would let
 * a delta drop the tokens it says nothing about. The cost is that a token spent during the session keeps its slot
 * until the next launch.
 *
 * Zero balances are ignored: providers report the token accounts of everything a wallet ever touched (TON asks for
 * jetton wallets with `exclude_zero_balance: false`, Solana with `showZeroBalance: true`), and those carry no holding.
 */

const tokenIdsByAccount = new Map<string, Set<string>>();

/** Returns `true` when the balances contain a held tokenId that no polled wallet reported before. */
export function recordHeldTokens(accountId: string, balances: ApiBalanceByTokenId) {
  let hasNewTokenIds = false;
  let accountTokenIds = tokenIdsByAccount.get(accountId);

  for (const [tokenId, balance] of Object.entries(balances)) {
    if (balance <= 0n || accountTokenIds?.has(tokenId)) continue;

    if (!accountTokenIds) {
      accountTokenIds = new Set();
      tokenIdsByAccount.set(accountId, accountTokenIds);
    }

    // Every wallet holding the token gets its own record, otherwise removing one of them would drop the token from the
    // union while the others still hold it. The payload, in contrast, changes only when no wallet held the token before.
    hasNewTokenIds ||= !isHeld(tokenId);
    accountTokenIds.add(tokenId);
  }

  return hasNewTokenIds;
}

export function getHeldTokenIds() {
  const result = new Set<string>();

  for (const accountTokenIds of tokenIdsByAccount.values()) {
    for (const tokenId of accountTokenIds) {
      result.add(tokenId);
    }
  }

  return result;
}

export function forgetHeldTokens(accountId: string) {
  tokenIdsByAccount.delete(accountId);
}

export function forgetNetworkHeldTokens(network: ApiNetwork) {
  forgetByNetwork((accountNetwork) => accountNetwork === network);
}

/** Only one network is polled at a time, so the rest hold nothing worth asking the backend about */
export function forgetOtherNetworksHeldTokens(network: ApiNetwork) {
  forgetByNetwork((accountNetwork) => accountNetwork !== network);
}

export function forgetAllHeldTokens() {
  tokenIdsByAccount.clear();
}

function forgetByNetwork(shouldForget: (network: ApiNetwork) => boolean) {
  for (const accountId of tokenIdsByAccount.keys()) {
    if (shouldForget(parseAccountId(accountId).network)) {
      tokenIdsByAccount.delete(accountId);
    }
  }
}

function isHeld(tokenId: string) {
  for (const accountTokenIds of tokenIdsByAccount.values()) {
    if (accountTokenIds.has(tokenId)) return true;
  }

  return false;
}

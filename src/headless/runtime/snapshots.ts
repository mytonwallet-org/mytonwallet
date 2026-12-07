import type { ApiBalanceByTokenId, ApiChain, ApiTokenWithPrice } from '../../api/types';
import type { ProfilePaths } from './paths';
import type { UpdateCache } from './updateCache';

import { createNodeFileStorage } from '../../api/storages/nodeFile';

type SnapshotToken = Pick<
  ApiTokenWithPrice,
  'tokenId' | 'symbol' | 'name' | 'decimals' | 'chain' | 'tokenAddress' | 'isFromBackend'
>;

interface BalanceSnapshot {
  chains: Partial<Record<ApiChain, { balances: ApiBalanceByTokenId; observedAt: number }>>;
  tokens: Record<string, SnapshotToken>;
}

const SNAPSHOT_STORAGE_KEY = 'headlessBalanceSnapshots';

/**
 * The last known balances, kept for the next process: a command that runs while the network is slow or down reports
 * them as stale with their age instead of reporting nothing.
 */
export async function persistBalanceSnapshot(paths: ProfilePaths, accountId: string, cache: UpdateCache) {
  const chains: BalanceSnapshot['chains'] = {};
  const tokens: BalanceSnapshot['tokens'] = {};

  for (const [chain, { balances, observedAt }] of cache.getAllChainBalances()) {
    chains[chain] = { balances, observedAt };

    for (const tokenId of Object.keys(balances)) {
      const token = cache.getToken(tokenId)?.token;
      if (token) {
        const { symbol, name, decimals, tokenAddress, isFromBackend } = token;
        tokens[tokenId] = { tokenId, symbol, name, decimals, chain: token.chain, tokenAddress, isFromBackend };
      }
    }
  }

  if (!Object.keys(chains).length) return;

  await openSnapshotStorage(paths).mutateItem!(SNAPSHOT_STORAGE_KEY, (current?: Record<string, BalanceSnapshot>) => ({
    ...current,
    [accountId]: { chains, tokens },
  }));
}

export async function restoreBalanceSnapshot(paths: ProfilePaths, accountId: string, cache: UpdateCache) {
  const snapshots = await openSnapshotStorage(paths).getItem(SNAPSHOT_STORAGE_KEY) as
    Record<string, BalanceSnapshot> | undefined;
  const snapshot = snapshots?.[accountId];
  if (!snapshot) return;

  cache.restoreTokens(Object.values(snapshot.tokens).map((token) => ({ ...token, priceUsd: 0, percentChange24h: 0 })));

  for (const [chain, entry] of Object.entries(snapshot.chains) as [ApiChain, BalanceSnapshot['chains'][ApiChain]][]) {
    if (entry) {
      cache.setChainBalances(chain, entry.balances, 'snapshot', entry.observedAt);
    }
  }
}

/** A file of its own, in the format of the SDK storage, which keeps big integers as they are */
function openSnapshotStorage(paths: ProfilePaths) {
  return createNodeFileStorage({ type: 'nodeFile', path: paths.snapshotFile });
}

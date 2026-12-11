import type {
  ApiActivity,
  ApiChain,
  ApiNft,
  ApiTokenWithMaybePrice,
  ApiTransactionActivity,
  OnApiUpdate,
} from '../types';
import type { BackendTransportPushEventMap, TransportActivitySliceResult, TransportToken } from './types';

import { getSupportedChains } from '../../util/chain';
import { updateActivityMetadata } from '../common/helpers';
import { sendUpdateTokens, updateOffCatalogTokens } from '../common/tokens';

/**
 * Caches off-catalog token metadata from a transport sidecar (activity slice or wallet assets): the tokens missing from
 * the client cache, and the new price and image of those it holds (`updateOffCatalogTokens`)
 */
export async function ingestOffCatalogTokens(
  tokens: Record<string, TransportToken> | undefined,
  onUpdate?: OnApiUpdate,
) {
  if (!tokens) return;

  const walletTokens: ApiTokenWithMaybePrice[] = [];
  for (const token of Object.values(tokens)) {
    if (!isWalletChain(token.chain)) continue;
    walletTokens.push({
      name: token.name,
      symbol: token.symbol,
      tokenId: token.tokenId,
      decimals: token.decimals,
      chain: token.chain,
      ...(token.type !== undefined && { type: token.type }),
      ...(token.tokenAddress !== undefined && { tokenAddress: token.tokenAddress }),
      ...(token.image !== undefined && { image: token.image }),
      ...(token.codeHash !== undefined && { codeHash: token.codeHash }),
      priceUsd: token.priceUsd,
      percentChange24h: undefined,
    });
  }

  await updateOffCatalogTokens(walletTokens, onUpdate ? () => sendUpdateTokens(onUpdate) : undefined);
}

/**
 * A page that shows nothing although the history has more leaves no activity to ask for the next page before, so it
 * names where it ran out instead. The history goes on from there, for as long as each such page ran out further back.
 */
export async function readPastEmptyActivityPages(
  slice: TransportActivitySliceResult,
  toTimestamp: number | undefined,
  readPage: (toTimestamp: number) => Promise<TransportActivitySliceResult>,
) {
  let page = slice;
  let end = toTimestamp ?? Infinity;

  while (!page.activities.length && page.hasMore && page.nextToTimestamp !== undefined && page.nextToTimestamp < end) {
    end = page.nextToTimestamp;
    page = await readPage(end);
  }

  return page;
}

/**
 * Transport activities keep `nftAddress` and put NFT payloads in `nfts`. Classic still expects
 * `activity.nft` inline — restore it from the sidecar before the slice reaches the UI.
 */
export function applyActivitySidecars(
  slice: TransportActivitySliceResult,
): Pick<TransportActivitySliceResult, 'activities' | 'hasMore'> {
  return {
    activities: restoreActivities(slice.activities, slice.nfts),
    hasMore: slice.hasMore,
  };
}

/**
 * Gives the activities what the wallet adds to those it reads from the chains itself: the NFT inline, then the
 * metadata, which tells a scam by the NFT, the comment, the counterparty and the `isScam` of the backend
 */
function restoreActivities(
  activities: readonly ApiActivity[],
  nfts: Record<string, ApiNft> | undefined,
): ApiActivity[] {
  return activities.map((activity) => updateActivityMetadata(restoreActivityNft(activity, nfts)));
}

function restoreActivityNft(activity: ApiActivity, nfts: Record<string, ApiNft> | undefined): ApiActivity {
  if (activity.kind !== 'transaction' || activity.nft) return activity;
  const address = activity.nftAddress;
  if (!address) return activity;
  const nft = nfts?.[address];
  if (!nft) return activity;
  return { ...activity, nft } satisfies ApiTransactionActivity;
}

function isWalletChain(chain: string): chain is ApiChain {
  return getSupportedChains().includes(chain as ApiChain);
}

/**
 * Applies a `balances` push: its off-catalog tokens are cached first, so the balances never reference a token the
 * app has no metadata for. The sidecar does not reach the app update. The tokens are the whole app's, and the balances
 * are not applied once `getIsStopped` tells the subscription is gone.
 */
export async function applyBalancesPush(
  { tokens, ...update }: BackendTransportPushEventMap['balances'],
  onUpdate: OnApiUpdate,
  getIsStopped: () => boolean,
) {
  await ingestOffCatalogTokens(tokens, onUpdate);
  if (getIsStopped()) return;

  onUpdate(update);
}

/** Applies an `activities` push the way a slice is applied: tokens cached, activities restored */
export async function applyActivitiesPush(
  { tokens, nfts, ...update }: BackendTransportPushEventMap['activities'],
  onUpdate: OnApiUpdate,
  getIsStopped: () => boolean,
) {
  await ingestOffCatalogTokens(tokens, onUpdate);
  if (getIsStopped()) return;

  onUpdate({
    ...update,
    activities: restoreActivities(update.activities, nfts),
    ...(update.pendingActivities && {
      pendingActivities: restoreActivities(update.pendingActivities, nfts),
    }),
  });
}

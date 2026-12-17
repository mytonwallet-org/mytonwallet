import type { ApiChain, ApiNft, ApiNftCollection } from '../../api/types';
import type { AccountState } from '../types';

import { MW_CARDS_COLLECTION, TELEGRAM_GIFTS_SUPER_COLLECTION } from '../../config';

// The receipt belongs to these exact in-memory data structures. Rehydrated or edited data needs a fresh restore.
const appliedSnapshots = new WeakMap<Record<string, ApiNft>, { chain: ApiChain; order: string[]; version: string }>();

export function rememberAppliedNftSnapshot(
  chain: ApiChain, byAddress: Record<string, ApiNft>, order: string[], version: string,
) {
  appliedSnapshots.set(byAddress, { chain, order, version });
}

export function getAppliedNftSnapshotVersion(chain: ApiChain, nfts: AccountState['nfts']) {
  if (!nfts?.isFullLoadCompleteByChain?.[chain] || !nfts.byAddress) return undefined;
  const applied = appliedSnapshots.get(nfts.byAddress);
  return applied?.chain === chain && applied.order === nfts.orderedAddresses ? applied.version : undefined;
}

export interface VisibleNftCollection {
  chain: ApiChain;
  address: string;
  name?: string;
  count: number;
}

export interface NftCollectionIndex {
  byKey: Map<string, VisibleNftCollection>;
  totalVisibleCount: number;
}

export function getCollectionKey(chain: ApiChain, address: string) {
  return `${chain}_${address}`;
}

export function pinMwCardsFirst(
  orderedAddresses: string[],
  byAddress: Record<string, ApiNft>,
): string[] {
  const cards: string[] = [];
  const rest: string[] = [];
  let isCardAfterOtherNft = false;
  for (const address of orderedAddresses) {
    if (byAddress[address]?.collectionAddress === MW_CARDS_COLLECTION) {
      isCardAfterOtherNft ||= rest.length > 0;
      cards.push(address);
    } else {
      rest.push(address);
    }
  }
  // An order that already has the cards first is returned as it is, so that the lists built from it are kept
  return isCardAfterOtherNft ? cards.concat(rest) : orderedAddresses;
}

/** The caller builds the sets, so this function creates nothing when it runs over a list */
export function getIsNftVisible(
  nft: ApiNft,
  blacklistedSet: ReadonlySet<string>,
  whitelistedSet: ReadonlySet<string>,
  areUnverifiedNftsHidden?: boolean,
) {
  return getIsNftVisibleByFlags(
    nft,
    blacklistedSet.has(nft.address),
    whitelistedSet.has(nft.address),
    areUnverifiedNftsHidden,
  );
}

export function getIsNftVisibleByFlags(
  nft: ApiNft,
  isBlacklisted?: boolean,
  isWhitelisted?: boolean,
  areUnverifiedNftsHidden?: boolean,
) {
  if (isBlacklisted) return false;
  if (isWhitelisted) return true;

  return !nft.isHidden && !(areUnverifiedNftsHidden && nft.isUnverified);
}

export function getIsNftInCollection(nft: ApiNft, collection?: ApiNftCollection) {
  return !collection?.address
    || (nft.collectionAddress === collection.address && nft.chain === collection.chain)
    || (collection.address === TELEGRAM_GIFTS_SUPER_COLLECTION && nft.isTelegramGift);
}

export function getVisibleCollectionNfts(
  account: Pick<AccountState, 'nfts' | 'blacklistedNftAddresses' | 'whitelistedNftAddresses'> | undefined,
  areUnverifiedNftsHidden?: boolean,
  collection?: ApiNftCollection,
): ApiNft[] {
  const { byAddress, orderedAddresses } = account?.nfts ?? {};
  if (!byAddress || !orderedAddresses) return [];

  const blacklisted = new Set(account?.blacklistedNftAddresses);
  const whitelisted = new Set(account?.whitelistedNftAddresses);
  return orderedAddresses.flatMap((address) => {
    const nft = byAddress[address];
    return nft && getIsNftInCollection(nft, collection)
      && getIsNftVisible(nft, blacklisted, whitelisted, areUnverifiedNftsHidden) ? [nft] : [];
  });
}

/** Resolve the entire selection against the active wallet, or make the user choose again. */
export function resolveNftActionSelection(expected: readonly ApiNft[], eligible: readonly ApiNft[]) {
  if (!expected.length) return undefined;

  const byAddress = new Map(eligible.map((nft) => [nft.address, nft]));
  const result: ApiNft[] = [];
  const seen = new Set<string>();
  for (const nft of expected) {
    const current = byAddress.get(nft.address);
    if (!current || current.chain !== nft.chain) return undefined;
    if (!seen.has(current.address)) result.push(current);
    seen.add(current.address);
  }
  return result;
}

/** The NFT is listed in Hidden NFTs: blacklisted, hidden, or unverified while unverified NFTs are hidden */
export function getIsNftHideable(nft: ApiNft, blacklistedSet: ReadonlySet<string>, areUnverifiedNftsHidden?: boolean) {
  return blacklistedSet.has(nft.address)
    || Boolean(nft.isHidden)
    || Boolean(areUnverifiedNftsHidden && nft.isUnverified);
}

export function buildNftCollectionIndex(
  nftsByAddress: Record<string, ApiNft> | undefined,
  blacklistedNftAddresses: string[] | undefined,
  whitelistedNftAddresses: string[] | undefined,
  areUnverifiedNftsHidden?: boolean,
): NftCollectionIndex {
  const byKey = new Map<string, VisibleNftCollection>();
  let totalVisibleCount = 0;

  if (!nftsByAddress) return { byKey, totalVisibleCount };

  const blacklistedSet = new Set(blacklistedNftAddresses);
  const whitelistedSet = new Set(whitelistedNftAddresses);
  let telegramGiftsCount = 0;

  for (const nft of Object.values(nftsByAddress)) {
    if (!getIsNftVisible(nft, blacklistedSet, whitelistedSet, areUnverifiedNftsHidden)) continue;

    totalVisibleCount += 1;

    if (nft.isTelegramGift) telegramGiftsCount += 1;

    if (!nft.collectionAddress) continue;

    const key = getCollectionKey(nft.chain, nft.collectionAddress);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        chain: nft.chain,
        address: nft.collectionAddress,
        name: nft.collectionName,
        count: 1,
      });
    } else {
      existing.count += 1;
      if (!existing.name && nft.collectionName) {
        existing.name = nft.collectionName;
      }
    }
  }

  if (telegramGiftsCount > 0) {
    byKey.set(getCollectionKey('ton', TELEGRAM_GIFTS_SUPER_COLLECTION), {
      chain: 'ton',
      address: TELEGRAM_GIFTS_SUPER_COLLECTION,
      count: telegramGiftsCount,
    });
  }

  return { byKey, totalVisibleCount };
}

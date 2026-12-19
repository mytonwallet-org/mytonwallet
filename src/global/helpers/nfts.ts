import type { ApiActivity, ApiChain, ApiNft, ApiTransactionActivity } from '../../api/types';
import type { AccountState } from '../types';

import { MW_CARDS_COLLECTION, TELEGRAM_GIFTS_SUPER_COLLECTION } from '../../config';
import { DNS_TRANSACTION_TYPES, getIsTxIdLocal } from '../../util/activities';

export function isLaterNftTransfer(
  activity: ApiActivity, previous: ApiTransactionActivity,
): activity is ApiTransactionActivity {
  return activity.kind === 'transaction'
    && activity.nft !== undefined && activity.nft.address === previous.nft?.address
    && activity.id !== previous.id && activity.timestamp >= previous.timestamp
    && (activity.status === 'confirmed' || activity.status === 'completed')
    && !getIsTxIdLocal(activity.id) && !activity.shouldHide
    && !DNS_TRANSACTION_TYPES.has(activity.type)
    && activity.type !== 'nftAuctionStart' && activity.type !== 'nftAuctionCancel';
}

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

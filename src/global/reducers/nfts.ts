import type { ApiNft } from '../../api/types';
import type { GlobalState } from '../types';

import { MW_CARDS_COLLECTION } from '../../config';
import { areDeepEqual } from '../../util/areDeepEqual';
import isEmptyObject from '../../util/isEmptyObject';
import { pinMwCardsFirst } from '../helpers/nfts';
import { selectAccountState } from '../selectors';
import { updateAccountSettings, updateAccountState } from './misc';

export function addNft(global: GlobalState, accountId: string, nft: ApiNft, shouldAppendToEnd?: boolean) {
  const nftAddress = nft.address;
  const nfts = selectAccountState(global, accountId)?.nfts;
  const orderedAddresses = (nfts?.orderedAddresses ?? []).filter((address) => address !== nftAddress);
  const byAddress = { ...nfts?.byAddress, [nftAddress]: nft };

  return updateAccountState(global, accountId, {
    nfts: {
      ...nfts,
      byAddress,
      orderedAddresses: pinMwCardsFirst(
        shouldAppendToEnd
          ? orderedAddresses.concat(nftAddress)
          : [nftAddress, ...orderedAddresses],
        byAddress,
      ),
    },
  });
}

export function removeNft(global: GlobalState, accountId: string, nftAddress: string) {
  const nfts = selectAccountState(global, accountId)!.nfts;
  const orderedAddresses = (nfts?.orderedAddresses ?? []).filter((address) => address !== nftAddress);
  const selectedNfts = (nfts?.selectedNfts ?? []).filter((nft) => nft.address !== nftAddress);
  const { [nftAddress]: removedNft, ...byAddress } = nfts?.byAddress ?? {};

  return updateAccountState(global, accountId, {
    nfts: {
      ...nfts,
      byAddress,
      orderedAddresses,
      selectedNfts,
    },
  });
}

export function replaceNft(global: GlobalState, accountId: string, nft: ApiNft) {
  const nfts = selectAccountState(global, accountId)?.nfts;
  if (!nfts?.byAddress?.[nft.address]) return global;

  return updateAccountState(global, accountId, {
    nfts: {
      ...nfts,
      byAddress: {
        ...nfts.byAddress,
        [nft.address]: nft,
      },
    },
  });
}

export function updateNft(global: GlobalState, accountId: string, nftAddress: string, partial: Partial<ApiNft>) {
  const nfts = selectAccountState(global, accountId)!.nfts;
  const nft = nfts?.byAddress?.[nftAddress];
  if (!nfts || !nft) return global;

  return updateAccountState(global, accountId, {
    nfts: {
      ...nfts,
      byAddress: {
        ...nfts.byAddress,
        [nftAddress]: { ...nft, ...partial },
      },
    },
  });
}

export function addToSelectedNfts(
  global: GlobalState,
  accountId: string,
  nftsToAdd: ApiNft[],
) {
  const accountNfts = selectAccountState(global, accountId)!.nfts;
  const selectedNfts = [...(accountNfts?.selectedNfts ?? []), ...nftsToAdd];

  return updateAccountState(global, accountId, {
    nfts: {
      ...accountNfts!,
      selectedNfts,
    },
  });
}

export function removeFromSelectedNfts(global: GlobalState, accountId: string, nftAddress: string) {
  const nfts = selectAccountState(global, accountId)!.nfts;
  const selectedNfts = (nfts?.selectedNfts ?? []).filter((nft) => nft.address !== nftAddress);

  return updateAccountState(global, accountId, {
    nfts: {
      ...nfts!,
      selectedNfts: selectedNfts.length ? selectedNfts : undefined,
    },
  });
}

export function updateAccountOwnedMwCards(
  global: GlobalState,
  accountId: string,
  ownedMwCardAddresses: string[],
): GlobalState {
  const accountState = selectAccountState(global, accountId);
  if (!accountState?.nfts) return global;

  return updateAccountState(global, accountId, {
    nfts: {
      ...accountState.nfts,
      ownedMwCardAddresses,
    },
  });
}

// Mirrors the `nftReceived` socket update from the activities pipeline so a freshly received NFT
// (and the MW-card ownership snapshot) is applied immediately, without waiting for NFT polling
export function applyIncomingNftFromActivity(
  global: GlobalState,
  accountId: string,
  nft: ApiNft,
): GlobalState {
  const storedNft = selectAccountState(global, accountId)?.nfts?.byAddress?.[nft.address];
  if (storedNft && nft.spamInfo?.provider === 'zerion') {
    // Activity snapshots are sparse. Keep gallery metadata and any explicit spam verdict from either provider.
    nft = {
      ...nft,
      ...storedNft,
      isHidden: storedNft.isHidden || nft.isHidden,
      spamInfo: nft.spamInfo.isSpam === true && storedNft.spamInfo?.isSpam !== true
        ? nft.spamInfo
        : storedNft.spamInfo ?? nft.spamInfo,
    };
  }
  global = addNft(global, accountId, nft);

  if (nft.collectionAddress === MW_CARDS_COLLECTION) {
    const owned = selectAccountState(global, accountId)?.nfts?.ownedMwCardAddresses ?? [];
    if (!owned.includes(nft.address)) {
      global = updateAccountOwnedMwCards(global, accountId, [...owned, nft.address]);
    }
  }

  return global;
}

// Buying an NFT is an explicit intent to own it, so it stays visible even if its collection is untrusted
export function whitelistNft(global: GlobalState, accountId: string, nftAddress: string): GlobalState {
  const { blacklistedNftAddresses = [], whitelistedNftAddresses = [] } = selectAccountState(global, accountId) ?? {};
  if (whitelistedNftAddresses.includes(nftAddress)) return global;

  return updateAccountState(global, accountId, {
    blacklistedNftAddresses: blacklistedNftAddresses.filter((address) => address !== nftAddress),
    whitelistedNftAddresses: [...whitelistedNftAddresses, nftAddress],
  });
}

// Mirrors the `nftSent` socket update; `newOwnerAddress` may be `unknown` when applied from an outgoing
// activity - `updateAccountSettingsBackgroundNft` only rewrites the persisted owner field
export function applyOutgoingNftFromActivity(
  global: GlobalState,
  accountId: string,
  nft: ApiNft,
  newOwnerAddress?: string,
): GlobalState {
  global = removeNft(global, accountId, nft.address);

  if (nft.collectionAddress === MW_CARDS_COLLECTION) {
    // Sync owner snapshot in `settings.cardBackgroundNft`; final clear is done by `checkCardNftOwnership`
    const sentNft = { ...nft, ownerAddress: newOwnerAddress };
    global = updateAccountSettingsBackgroundNft(global, sentNft);

    const owned = selectAccountState(global, accountId)?.nfts?.ownedMwCardAddresses;
    if (owned?.includes(nft.address)) {
      global = updateAccountOwnedMwCards(global, accountId, owned.filter((a) => a !== nft.address));
    }
  }

  return global;
}

// Updates the account settings to ensure the specified NFT is up-to-date.
export function updateAccountSettingsBackgroundNft(global: GlobalState, nft: ApiNft) {
  Object.entries(global.settings.byAccountId).forEach(([accountId, settings]) => {
    if (settings.cardBackgroundNft?.address === nft.address && !areDeepEqual(settings.cardBackgroundNft, nft)) {
      global = updateAccountSettings(global, accountId, {
        ...settings,
        cardBackgroundNft: nft,
      });
    }
  });

  return global;
}

export function addUnorderedNfts(
  global: GlobalState,
  accountId: string,
  updatedNfts?: Record<string, ApiNft>,
): GlobalState {
  if (!updatedNfts || isEmptyObject(updatedNfts)) {
    return global;
  }

  const nfts = selectAccountState(global, accountId)?.nfts;
  const refreshedNfts: Record<string, ApiNft> = {};
  const newNfts: ApiNft[] = [];
  Object.values(updatedNfts).forEach((nft) => {
    if (nfts?.byAddress?.[nft.address]) {
      refreshedNfts[nft.address] = nft;
    } else {
      newNfts.push(nft);
    }
  });

  if (!isEmptyObject(refreshedNfts)) {
    // A refreshed NFT is complete, so it replaces the stored one - a field-by-field merge would keep
    // flags the new data has dropped, such as `isUnverified` of a collection that has become trusted.
    // All of them go in with one copy of the map, as an account may hold thousands of NFTs.
    global = updateAccountState(global, accountId, {
      nfts: {
        ...nfts!,
        byAddress: { ...nfts!.byAddress, ...refreshedNfts },
      },
    });
  }

  newNfts.forEach((nft) => {
    global = addNft(global, accountId, nft, true);
  });

  return global;
}

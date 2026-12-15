import { addCallback } from '../../../lib/teact/teactn';

import type {
  ApiActivity,
  ApiChain,
  ApiNft,
  ApiTransactionActivity,
} from '../../../api/types';
import type { GlobalState } from '../../types';

import {
  MINT_CARD_ADDRESS,
  MINT_CARD_REFUND_COMMENT,
  MW_CARDS_COLLECTION,
} from '../../../config';
import {
  DNS_TRANSACTION_TYPES,
  getBackendRowId,
  getIsActivityHiddenFromList,
  getIsActivityPending,
  getIsActivityPendingForUser,
  getIsHiddenNftActivity,
} from '../../../util/activities';
import { sortActivities } from '../../../util/activities/order';
import { getOrderedAccountChains } from '../../../util/chain';
import { playIncomingTransactionSound } from '../../../util/notificationSound';
import {
  clearPoisoningCache,
  getIsTransactionWithPoisoning,
  updatePoisoningCacheFromActivities,
  updatePoisoningCacheFromGlobalState,
} from '../../../util/poisoningHash';
import { waitFor } from '../../../util/schedulers';
import { getChainByTokenId } from '../../../util/tokens';
import { callApi } from '../../../api';
import { SEC } from '../../../api/constants';
import { getIsTinyOrScamTransaction } from '../../helpers';
import { runActivityUpdateInOrder } from '../../helpers/activityUpdateQueue';
import {
  selectCexSwapRefreshContextActivities,
  selectFuturesReconciliationActivities,
} from '../../helpers/cexSwapRefresh';
import { addActionHandler, getActions, getGlobal, setGlobal } from '../../index';
import {
  addInitialAccountActivities,
  addInitialActivities,
  addNewActivities,
  applyActivitiesPatch,
  applyIncomingNftFromActivity,
  applyOutgoingNftFromActivity,
  dropActivitiesBeyondPage,
  removeFuturesActivities,
  replaceCurrentActivityId,
  replaceCurrentDomainRenewalId,
  replaceCurrentSwapId,
  replaceCurrentTransferId,
  replacePendingActivities,
  updateAccountState,
  updateNft,
  whitelistNft,
} from '../../reducers';
import {
  selectAccountNftByAddress,
  selectAccountOrAuthAccount,
  selectAccountSettings,
  selectAccountState,
  selectAccountTokens,
  selectIsFuturesDisabled,
  selectIsTransportEnabled,
  selectLocalActivitiesSlow,
  selectPendingActivitiesSlow,
  selectRecentNonLocalActivitiesSlow,
} from '../../selectors';

const TX_AGE_TO_PLAY_SOUND = 60000; // 1 min
const PRELOAD_ACTIVITY_TOKEN_COUNT = 10;
/** How many activities one `refreshHeldActivities` request may name: the backend reads no more (`MAX_HELD_ACTIVITIES`) */
const MAX_HELD_ACTIVITIES = 100;

let poisoningCacheAccountId: string | undefined;

// The current account changes on a switch, an import, a removal or a network change, and an import opens an account
// whose history came while it was not open. The cache is built again from whichever account opens.
addCallback((global: GlobalState) => {
  const { currentAccountId } = global;
  if (currentAccountId === poisoningCacheAccountId) return;

  poisoningCacheAccountId = currentAccountId;
  clearPoisoningCache();
  updatePoisoningCacheFromGlobalState(global);
});

addActionHandler('apiUpdate', async (global, actions, update) => {
  switch (update.type) {
    case 'initialActivities': {
      const {
        accountId, mainActivities, mainHistoryHasMore, byTokenId, chain,
      } = update;

      updatePoisoningCacheOfAccount(global, accountId, mainActivities);

      global = addInitialActivities(global, accountId, mainActivities, byTokenId, chain, mainHistoryHasMore);
      setGlobal(global);

      void preloadTopTokenHistory(accountId, chain);
      break;
    }

    case 'initialAccountActivities': {
      const {
        accountId, activities, hasMore, chains: pageChains,
      } = update;

      // Queued with the live updates: a push of the previous connection that is still being reconciled is applied
      // before the snapshot that supersedes it, not on top of it
      await runActivityUpdateInOrder(accountId, async () => {
        global = getGlobal();
        const snapshotIds = new Set(activities.map(({ id }) => id));
        // The backend pushes nothing the snapshot carries, so only the snapshot can replace what the wallet predicted
        // or saw pending before it. A row the snapshot carries under the same id is updated in place.
        const previousActivities = [
          ...selectLocalActivitiesSlow(global, accountId),
          ...selectPendingActivitiesSlow(global, accountId),
        ].filter(({ id }) => !snapshotIds.has(id));
        const reconciliation = previousActivities.length
          ? await callApi('reconcileActivityUpdate', accountId, previousActivities, activities)
          : undefined;
        global = getGlobal();
        const confirmedActivities = reconciliation?.confirmedActivities ?? activities;
        const held = selectAccountState(global, accountId)?.activities;
        // What was confirmed while the subscription was away does what a push of it would. A first load of the history
        // brings nothing new: the account had no history to add it to.
        const newActivities = held?.idsMain
          ? confirmedActivities.filter((activity) => !getIsActivityPending(activity)
            && (!held.byId[activity.id] || getIsActivityPending(held.byId[activity.id])))
          : [];

        updatePoisoningCacheOfAccount(global, accountId, activities);

        // Fail closed on bridge errors: commit the raw page, but never infer replacements or visibility in app code.
        global = addInitialAccountActivities(global, accountId, confirmedActivities, hasMore, pageChains);
        if (reconciliation) {
          const { patch } = reconciliation;
          const replacedIds = patch.replacedIds ?? {};

          // The page is stored above as history rather than as new activities, which would add it to token histories
          // that are not loaded that far. The rest of the patch concerns the rows held before the snapshot.
          global = applyActivitiesPatch(global, accountId, {
            upsert: patch.upsert.filter(({ id }) => !snapshotIds.has(id)),
            removeIds: patch.removeIds,
          });
          global = replaceCurrentTransferId(global, replacedIds);
          global = replaceCurrentDomainRenewalId(global, replacedIds);
          global = replaceCurrentSwapId(global, replacedIds);
          global = replaceCurrentActivityId(global, accountId, replacedIds);
        }
        global = forgetFuturesActivitiesWithoutTransport(
          global,
          [...confirmedActivities, ...reconciliation?.patch.upsert ?? []],
        );

        // A snapshot carries one page, and a push comes for a change the backend sees while subscribed. A pending row
        // older than the page that settled meanwhile gets neither, so the backend is told which ones are still held.
        // More of them than it reads in one request is a cache gone stale, which reading the history again settles.
        const heldRows = getHeldBackendActivities(selectAccountState(global, accountId)?.activities?.byId, snapshotIds);
        if (heldRows.length > MAX_HELD_ACTIVITIES) {
          global = dropActivitiesBeyondPage(global, accountId, snapshotIds, pageChains);
        } else if (heldRows.length) {
          void callApi('refreshHeldActivities', accountId, heldRows);
        }

        const isFuturesDisabled = selectIsFuturesDisabled(global);
        notifyAboutNewActivities(
          global,
          accountId,
          newActivities.filter((activity) => !getIsActivityHiddenFromList(activity, isFuturesDisabled)),
        );
        const effects = applyNftEffectsOfNewActivities(global, accountId, newActivities, held?.byId);
        global = effects.global;

        setGlobal(global);

        if (effects.cardToInstall) installCard(accountId, effects.cardToInstall);
      });

      // The transport gives a snapshot to every account, and the user sees the token histories of the open one only
      global = getGlobal();
      if (accountId !== global.currentAccountId) break;

      const chains = getOrderedAccountChains(selectAccountOrAuthAccount(global, accountId)?.byChain ?? {});
      for (const chain of chains) {
        void preloadTopTokenHistory(accountId, chain);
      }
      break;
    }

    case 'newLocalActivities': {
      const {
        accountId,
        activities,
      } = update;

      await runActivityUpdateInOrder(accountId, async () => {
        global = getGlobal();

        const maxCheckDepth = activities.length + 20;
        const chainActivities = selectRecentNonLocalActivitiesSlow(global, accountId, maxCheckDepth);
        // The local row of a perps operation stands for the transfer the wallet has just predicted, which is a
        // local row as well: the reconciler has to see it to hide it under the operation, and to give it back.
        // It also has to see the backend row of the operation, however far down the history that row is, to drop
        // a local row the SDK reports after it.
        const hasFuturesRow = activities.some(({ kind }) => kind === 'perps');
        const accountActivities = hasFuturesRow ? selectAccountState(global, accountId)?.activities : undefined;
        const reconciliation = await callApi(
          'reconcileActivityUpdate',
          accountId,
          activities,
          chainActivities,
          undefined,
          hasFuturesRow ? {
            contextActivities: [
              ...(accountActivities ? selectFuturesReconciliationActivities(accountActivities) : []),
              ...selectLocalActivitiesSlow(global, accountId),
              ...activities,
            ],
          } : undefined,
        );
        global = getGlobal();

        let localActivities = activities;
        if (reconciliation) {
          const { patch } = reconciliation;
          const replacedIds = patch.replacedIds ?? {};
          const removeIds = new Set(patch.removeIds);
          const localIds = new Set(activities.map(({ id }) => id));
          const patchUpsertById = new Map(patch.upsert.map((activity) => [activity.id, activity]));

          localActivities = activities
            .filter(({ id }) => !removeIds.has(id))
            .map((activity) => patchUpsertById.get(activity.id) ?? activity);

          global = addNewActivities(
            global,
            accountId,
            patch.upsert.filter(({ id }) => !localIds.has(id)),
          );
          global = replaceCurrentTransferId(global, replacedIds);
          global = replaceCurrentDomainRenewalId(global, replacedIds);
          global = replaceCurrentSwapId(global, replacedIds);
          global = replaceCurrentActivityId(global, accountId, replacedIds);
        }

        // If the SDK bridge is unavailable, keep local and chain rows separate. Native/app code must not infer identity.
        global = addNewActivities(global, accountId, localActivities);
        if (reconciliation) {
          global = applyActivitiesPatch(global, accountId, reconciliation.patch);
        }
        global = forgetFuturesActivitiesWithoutTransport(global, activities);

        setGlobal(global);
      });
      break;
    }

    case 'newActivities': {
      const { accountId, activities: newConfirmedActivities, pendingActivities, chain } = update;
      if (newConfirmedActivities.some((activity) => (
        activity.kind === 'transaction' && activity.status === 'completed' && activity.reserveKeyRegistration
      ))) {
        actions.checkReserveKeyPublication({ accountId });
      }
      await runActivityUpdateInOrder(accountId, async () => {
        global = getGlobal();
        const { activities } = selectAccountState(global, accountId) ?? {};
        const prevActivitiesForReplacement = [
          ...selectLocalActivitiesSlow(global, accountId),
          ...(chain ? selectPendingActivitiesSlow(global, accountId, chain) : []),
        ];
        const reconciliation = await callApi(
          'reconcileActivityUpdate',
          accountId,
          prevActivitiesForReplacement,
          newConfirmedActivities,
          pendingActivities,
          {
            contextActivities: activities
              ? selectCexSwapRefreshContextActivities(activities, [], newConfirmedActivities)
              : newConfirmedActivities,
            chain,
          },
        );
        global = getGlobal();
        const replacedIds = reconciliation?.patch.replacedIds ?? {};
        const reconciledConfirmedActivities = reconciliation?.confirmedActivities ?? newConfirmedActivities;
        const reconciledPendingActivities = reconciliation?.pendingActivities ?? pendingActivities;

        if (chain && reconciledPendingActivities) {
          global = replacePendingActivities(global, accountId, chain, reconciledPendingActivities);
        }
        // Fail closed on bridge errors: commit raw rows, but never infer replacements or visibility in app code.
        global = addNewActivities(global, accountId, reconciledConfirmedActivities, chain);
        if (reconciliation) {
          global = applyActivitiesPatch(global, accountId, reconciliation.patch);
        }
        global = replaceCurrentTransferId(global, replacedIds);
        global = replaceCurrentDomainRenewalId(global, replacedIds);
        global = replaceCurrentSwapId(global, replacedIds);
        global = replaceCurrentActivityId(global, accountId, replacedIds);
        global = forgetFuturesActivitiesWithoutTransport(global, [
          ...reconciledConfirmedActivities,
          ...reconciledPendingActivities ?? [],
          ...reconciliation?.patch.upsert ?? [],
        ]);

        const isFuturesDisabled = selectIsFuturesDisabled(global);
        notifyAboutNewActivities(
          global,
          accountId,
          reconciledConfirmedActivities.filter((activity) => !getIsActivityHiddenFromList(activity, isFuturesDisabled)),
        );
        updatePoisoningCacheOfAccount(global, accountId, newConfirmedActivities);

        const effects = applyNftEffectsOfNewActivities(global, accountId, newConfirmedActivities, activities?.byId);
        global = effects.global;

        setGlobal(global);

        if (effects.cardToInstall) installCard(accountId, effects.cardToInstall);
      });

      break;
    }
  }
});

/**
 * The pending rows the backend owns among the activities held beyond a snapshot: the swaps and the perps operations,
 * and the local rows of this SDK that stand for them until their backend rows come, which only those replace. A
 * pending activity of a chain is no row of the backend's, and the snapshot handling has dropped it already. A Futures
 * deposit through Near Intents is followed by its perps row: the transport never sends the swap kept for it.
 */
function getHeldBackendActivities(byId: Record<string, ApiActivity> | undefined, snapshotIds: ReadonlySet<string>) {
  return Object.values(byId ?? {})
    .filter((activity) => !snapshotIds.has(activity.id)
      && getBackendRowId(activity) !== undefined
      && getIsActivityPendingForUser(activity));
}

/**
 * Forgets the perps rows of an update that came after the backend transport was switched off, and shows the transfers
 * they hid: the SDK sends them until it has switched, and nothing follows or removes them without the transport
 */
function forgetFuturesActivitiesWithoutTransport(global: GlobalState, activities: readonly ApiActivity[]) {
  if (selectIsTransportEnabled(global) || !activities.some(({ kind }) => kind === 'perps')) return global;

  return removeFuturesActivities(global);
}

/**
 * The poisoning check compares an address with those the open account has dealt with: the cache is built again from
 * the account that opens, and the transport sends the activities of every account
 */
function updatePoisoningCacheOfAccount(global: GlobalState, accountId: string, activities: readonly ApiActivity[]) {
  if (accountId === global.currentAccountId) updatePoisoningCacheFromActivities(activities);
}

/** The transport sends the activities of every account, and the user hears of those of the open one only */
function notifyAboutNewActivities(global: GlobalState, accountId: string, newActivities: ApiActivity[]) {
  if (!global.settings.canPlaySounds || accountId !== global.currentAccountId) {
    return;
  }

  const { areTinyTransfersHidden, areUnverifiedNftsHidden } = global.settings;
  const { blacklistedNftAddresses, whitelistedNftAddresses } = selectAccountState(global, accountId) || {};

  const shouldPlaySound = newActivities.some((activity) => {
    return activity.kind === 'transaction'
      && activity.isIncoming
      && activity.type !== 'approval'
      && activity.status === 'completed'
      && (Date.now() - activity.timestamp < TX_AGE_TO_PLAY_SOUND)
      && !getIsHiddenNftActivity(activity, blacklistedNftAddresses, whitelistedNftAddresses, areUnverifiedNftsHidden)
      && !(areTinyTransfersHidden && getIsTinyOrScamTransaction(
        activity,
        global.tokenInfo?.byTokenId[activity.tokenId],
      ))
      && !getIsTransactionWithPoisoning(activity);
  });

  if (shouldPlaySound) {
    playIncomingTransactionSound();
  }
}

/**
 * Applies what new activities change besides the histories: the ownership of their NFTs, the whitelist of a bought NFT
 * and the card minting they end. Returns the card to install once the global is set.
 */
function applyNftEffectsOfNewActivities(
  global: GlobalState,
  accountId: string,
  activities: ApiActivity[],
  heldById: Record<string, ApiActivity> | undefined,
) {
  const receivedCards: ApiNft[] = [];

  // NFT polling is executed at long intervals, so a transaction-event with an NFT can arrive
  // long before the next polling round. Apply the change to local NFT state immediately so the UI
  // reflects new ownership (incl. MW-card auto-install) without waiting for polling.
  // A subsequent `nftReceived`/`nftSent` socket update or polling round is idempotent here.
  // Ownership changes are applied from oldest to newest, so an NFT received and then sent within
  // one batch ends up not owned.
  //
  // The stream repeats already confirmed activities, for example after an account switch. Those have been
  // applied already, and applying an old transfer again would remove an NFT that has come back since.
  for (const activity of sortActivities(activities, true)) {
    if (activity.kind !== 'transaction' || !activity.nft || activity.status === 'failed') continue;

    const knownActivity = heldById?.[activity.id];
    if (knownActivity && !getIsActivityPending(knownActivity)) continue;

    // Renewing a domain or changing its records leaves the domain with the wallet
    if (DNS_TRANSACTION_TYPES.has(activity.type)) continue;

    // The wallet still owns an NFT on auction, so only its sale state changes
    if (activity.type === 'nftAuctionStart' || activity.type === 'nftAuctionCancel') {
      global = updateNft(global, accountId, activity.nft.address, {
        isOnSale: activity.type === 'nftAuctionStart',
      });
      continue;
    }

    // For `nftTrade` (marketplace buy/sell) `isIncoming` reflects the `TONCOIN` direction,
    // not the NFT direction - so it must be inverted here
    const isNftIncoming = activity.type === 'nftTrade' ? !activity.isIncoming : activity.isIncoming;

    if (isNftIncoming) {
      global = applyIncomingNftFromActivity(global, accountId, activity.nft);

      if (activity.type === 'nftTrade') {
        global = whitelistNft(global, accountId, activity.nft.address);
      }

      if (activity.nft.collectionAddress === MW_CARDS_COLLECTION) {
        const settings = selectAccountSettings(global, accountId);

        if (!settings?.cardBackgroundNft) {
          receivedCards.unshift(activity.nft);
        }
      }
    } else {
      // Only NFT polling tells a sale contract from a new owner, so a listing transfer looks like a send here.
      // An NFT that `nftPutUpForSale` has already marked stays, and a later `nftPutUpForSale` restores a
      // removed one. A sale (`nftTrade`) removes the NFT even while it is on sale.
      const isListedNft = activity.type !== 'nftTrade'
        && selectAccountNftByAddress(global, accountId, activity.nft.address)?.isOnSale;

      if (!isListedNft) {
        // `newOwnerAddress` is `unknown` from the sender's activity; `ownedSet` pruning is the meaningful effect
        global = applyOutgoingNftFromActivity(global, accountId, activity.nft);
      }
    }
  }

  // Clears `isCardMinting` once the minted card or the refund arrives
  const cardMinting = processCardMintingActivity(global, accountId, activities);
  global = cardMinting.global;

  // The minted card replaces the current card background. Received cards are collected only when
  // there is no background, and the newest of them wins.
  //
  // A card sent later in the same batch is no longer among the account NFTs, so the next candidate
  // is installed instead.
  const cardToInstall = [cardMinting.mintedCard, ...receivedCards]
    .find((card) => card && selectAccountNftByAddress(global, accountId, card.address));

  return { global, cardToInstall };
}

/**
 * Runs once the caller has set its global. After `await callApi(...)` the TeactN action queue is empty, so each action
 * runs immediately and writes its own global (see `handleAction` in `teactn.tsx`), which a later `setGlobal` of the
 * caller's older copy would overwrite.
 */
function installCard(accountId: string, card: ApiNft) {
  getActions().setCardBackgroundNft({ nft: card, accountId });
  getActions().installAccentColorFromNft({ nft: card, accountId });
}

function processCardMintingActivity(global: GlobalState, accountId: string, activities: ApiActivity[]) {
  const { isCardMinting } = selectAccountState(global, accountId) || {};

  if (!isCardMinting || !activities.length) {
    return { global };
  }

  const mintCardActivity = activities.find((activity) => {
    return activity.kind === 'transaction'
      && activity.isIncoming
      && activity?.nft?.collectionAddress === MW_CARDS_COLLECTION;
  });

  const refundActivity = activities.find((activity) => {
    return activity.kind === 'transaction'
      && activity.isIncoming
      && activity.fromAddress === MINT_CARD_ADDRESS
      && activity?.comment === MINT_CARD_REFUND_COMMENT;
  });

  if (mintCardActivity) {
    const nft = (mintCardActivity as ApiTransactionActivity).nft!;

    global = updateAccountState(global, accountId, { isCardMinting: undefined });

    return { global, mintedCard: nft };
  }

  if (refundActivity) {
    global = updateAccountState(global, accountId, { isCardMinting: undefined });
  }

  return { global };
}

async function preloadTopTokenHistory(accountId: string, chain: ApiChain) {
  const { fetchPastActivities } = getActions();

  await waitFor(() => !!selectAccountTokens(getGlobal(), accountId), SEC, 10);
  const global = getGlobal();

  const tokens = (selectAccountTokens(global, accountId) ?? [])
    .slice(0, PRELOAD_ACTIVITY_TOKEN_COUNT)
    .filter((token) => getChainByTokenId(token.tokenId) === chain);

  const { idsByTokenId } = selectAccountState(global, accountId)?.activities || {};

  for (const { tokenId } of tokens) {
    if (idsByTokenId?.[tokenId] === undefined) {
      fetchPastActivities({ accountId, tokenId });
    }
  }
}

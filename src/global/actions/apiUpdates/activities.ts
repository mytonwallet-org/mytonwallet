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
import { DNS_TRANSACTION_TYPES, getIsActivityPending, getIsHiddenNftActivity } from '../../../util/activities';
import { sortActivities } from '../../../util/activities/order';
import { playIncomingTransactionSound } from '../../../util/notificationSound';
import { getIsTransactionWithPoisoning, updatePoisoningCacheFromActivities } from '../../../util/poisoningHash';
import { waitFor } from '../../../util/schedulers';
import { getChainBySlug } from '../../../util/tokens';
import { callApi } from '../../../api';
import { SEC } from '../../../api/constants';
import { getIsTinyOrScamTransaction } from '../../helpers';
import { runActivityUpdateInOrder } from '../../helpers/activityUpdateQueue';
import {
  selectCexSwapRefreshContextActivities,
} from '../../helpers/cexSwapRefresh';
import { addActionHandler, getActions, getGlobal, setGlobal } from '../../index';
import {
  addInitialActivities,
  addNewActivities,
  applyActivitiesPatch,
  applyIncomingNftFromActivity,
  applyOutgoingNftFromActivity,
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
  selectAccountSettings,
  selectAccountState,
  selectAccountTokens,
  selectLocalActivitiesSlow,
  selectPendingActivitiesSlow,
  selectRecentNonLocalActivitiesSlow,
} from '../../selectors';

const TX_AGE_TO_PLAY_SOUND = 60000; // 1 min
const PRELOAD_ACTIVITY_TOKEN_COUNT = 10;

addActionHandler('apiUpdate', async (global, actions, update) => {
  switch (update.type) {
    case 'initialActivities': {
      const {
        accountId, mainActivities, mainHistoryHasMore, bySlug, chain,
      } = update;

      updatePoisoningCacheFromActivities(mainActivities);

      global = addInitialActivities(global, accountId, mainActivities, bySlug, chain, mainHistoryHasMore);
      setGlobal(global);

      void preloadTopTokenHistory(accountId, chain);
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
        const reconciliation = await callApi(
          'reconcileActivityUpdate',
          accountId,
          activities,
          chainActivities,
          undefined,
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

        setGlobal(global);
      });
      break;
    }

    case 'newActivities': {
      const { accountId, activities: newConfirmedActivities, pendingActivities, chain } = update;
      // Publication may happen in another client, or after the short post-preparation poll has ended.
      const saved = selectAccountSettings(global, accountId)?.reserveKeyRegistration;
      if (newConfirmedActivities.some((activity) => activity.kind === 'transaction' && activity.status === 'completed'
        && activity.reserveKeyRegistration && !(saved?.txHash && saved.address === activity.fromAddress))) {
        void callApi('findReserveKeyPublication', accountId).then((publication) => {
          if (publication) actions.rememberReserveKeyPublication({ accountId, ...publication });
        });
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

        notifyAboutNewActivities(
          global,
          accountId,
          reconciledConfirmedActivities.filter(({ shouldHide }) => shouldHide !== true),
        );
        updatePoisoningCacheFromActivities(newConfirmedActivities);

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
        for (const activity of sortActivities(newConfirmedActivities, true)) {
          if (activity.kind !== 'transaction' || !activity.nft || activity.status === 'failed') continue;

          const knownActivity = activities?.byId[activity.id];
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
        const cardMinting = processCardMintingActivity(global, accountId, newConfirmedActivities);
        global = cardMinting.global;

        // The minted card replaces the current card background. Received cards are collected only when
        // there is no background, and the newest of them wins.
        //
        // A card sent later in the same batch is no longer among the account NFTs, so the next candidate
        // is installed instead.
        const cardToInstall = [cardMinting.mintedCard, ...receivedCards]
          .find((card) => card && selectAccountNftByAddress(global, accountId, card.address));

        setGlobal(global);

        // This code runs after `await callApi(...)`, when the TeactN action queue is empty, so each action below
        // runs immediately and writes its own global (see `handleAction` in `teactn.tsx`). If it ran before
        // `setGlobal(global)`, that call would overwrite its changes with this handler's older copy.
        if (cardToInstall) {
          getActions().setCardBackgroundNft({ nft: cardToInstall, accountId });
          getActions().installAccentColorFromNft({ nft: cardToInstall, accountId });
        }
      });

      break;
    }
  }
});

function notifyAboutNewActivities(global: GlobalState, accountId: string, newActivities: ApiActivity[]) {
  if (!global.settings.canPlaySounds) {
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
      && !(areTinyTransfersHidden && getIsTinyOrScamTransaction(activity, global.tokenInfo?.bySlug[activity.slug]))
      && !getIsTransactionWithPoisoning(activity);
  });

  if (shouldPlaySound) {
    playIncomingTransactionSound();
  }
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
    .filter((token) => getChainBySlug(token.slug) === chain);

  const { idsBySlug } = selectAccountState(global, accountId)?.activities || {};

  for (const { slug } of tokens) {
    if (idsBySlug?.[slug] === undefined) {
      fetchPastActivities({ accountId, slug });
    }
  }
}

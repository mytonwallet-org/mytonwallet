import type {
  ApiActivity,
  ApiNft,
  ApiTransactionActivity,
} from '../../api/types';
import type { GlobalState } from '../types';

import {
  MINT_CARD_ADDRESS,
  MINT_CARD_CLOCK_TOLERANCE_MS,
  MINT_CARD_PENDING_TIMEOUT_MS,
  MINT_CARD_REFUND_COMMENT,
  MW_CARDS_COLLECTION,
} from '../../config';
import { getIsActivityPending } from '../../util/activities';
import { getActions } from '../index';
import { updateAccountState } from '../reducers';
import { selectAccountState } from '../selectors';
import { isLaterNftTransfer } from './nfts';

/** A card paid for at `submittedAt` may still be minted: past the timeout its card or refund is taken as lost */
export function getIsCardMintPending(submittedAt: number) {
  return Date.now() - submittedAt < MINT_CARD_PENDING_TIMEOUT_MS;
}

/**
 * The cards and refunds that the history holds before a payment is sent. They belong to earlier payments, whatever
 * their timestamps: a pending one may be confirmed with another.
 */
export function getCardMintPriorResultIds(global: GlobalState, accountId: string) {
  const activities = Object.values(selectAccountState(global, accountId)?.activities?.byId ?? {});

  // A pending one as well, which may be confirmed only after the payment and under another id, though in the same trace
  return activities
    .filter(getIsCardMintOutcome)
    .flatMap(({ id, externalMsgHashNorm }) => (externalMsgHashNorm ? [id, externalMsgHashNorm] : [id]));
}

/**
 * Runs once the caller has set its global. After `await callApi(...)` the TeactN action queue is empty, so each action
 * runs immediately and writes its own global (see `handleAction` in `teactn.tsx`), which a later `setGlobal` of the
 * caller's older copy would overwrite.
 */
export function installCard(accountId: string, card: ApiNft) {
  getActions().setCardBackgroundNft({ nft: card, accountId });
  getActions().installAccentColorFromNft({ nft: card, accountId });
}

/**
 * A mint restored after a restart may have ended while the app was closed, or one may have ended while its payment was
 * sent. Its card or refund is then already in the stored history, and no update brings it as new.
 */
export function resolveCardMintFromHistory(global: GlobalState, accountId: string) {
  const accountState = selectAccountState(global, accountId);
  if (accountState?.cardMintSubmittedAt === undefined) {
    return { global };
  }

  const activities = Object.values(accountState.activities?.byId ?? {})
    .filter((activity) => !getIsActivityPending(activity));
  const { global: newGlobal, delivery } = processCardMintingActivity(global, accountId, activities);
  const mintedCard = delivery?.nft;
  // For `nftTrade` `isIncoming` is the direction of the payment, not of the NFT.
  const isSentLater = mintedCard && activities.some((activity) => isLaterNftTransfer(activity, delivery)
    && (activity.type === 'nftTrade' ? activity.isIncoming : !activity.isIncoming));

  return { global: newGlobal, cardToInstall: isSentLater ? undefined : mintedCard };
}

export function processCardMintingActivity(global: GlobalState, accountId: string, activities: ApiActivity[]) {
  const { cardMintSubmittedAt, cardMintPriorResultIds } = selectAccountState(global, accountId) || {};

  if (cardMintSubmittedAt === undefined) {
    return { global };
  }

  if (!getIsCardMintPending(cardMintSubmittedAt)) {
    return { global: endCardMint(global, accountId) };
  }

  const results = activities.filter((activity): activity is ApiTransactionActivity => {
    return getIsCardMintResult(activity, cardMintSubmittedAt)
      && (activity.status === 'confirmed' || activity.status === 'completed')
      && !cardMintPriorResultIds?.includes(activity.id)
      && !(activity.externalMsgHashNorm && cardMintPriorResultIds?.includes(activity.externalMsgHashNorm));
  });

  const mintCardActivity = results.find(({ nft }) => nft?.collectionAddress === MW_CARDS_COLLECTION);

  if (mintCardActivity) {
    return { global: endCardMint(global, accountId), delivery: mintCardActivity };
  }

  if (results.length) {
    global = endCardMint(global, accountId);
  }

  return { global };
}

function endCardMint(global: GlobalState, accountId: string) {
  return updateAccountState(global, accountId, { cardMintSubmittedAt: undefined, cardMintPriorResultIds: undefined });
}

/** An incoming card or refund that may end a mint paid at `submittedAt`, whatever its status */
function getIsCardMintResult(activity: ApiActivity, submittedAt: number): activity is ApiTransactionActivity {
  // An earlier activity, such as a card received before the payment or one repeated after a restart, ends nothing.
  // The submission time comes from the device clock, which may run ahead of the chain's.
  return getIsCardMintOutcome(activity)
    && !activity.shouldHide
    && activity.timestamp >= submittedAt - MINT_CARD_CLOCK_TOLERANCE_MS;
}

/** An incoming card or refund of any mint */
function getIsCardMintOutcome(activity: ApiActivity): activity is ApiTransactionActivity {
  return activity.kind === 'transaction'
    && activity.isIncoming
    && activity.type !== 'nftTrade'
    && (
      activity.nft?.collectionAddress === MW_CARDS_COLLECTION
      || (activity.fromAddress === MINT_CARD_ADDRESS && activity.comment === MINT_CARD_REFUND_COMMENT)
    );
}

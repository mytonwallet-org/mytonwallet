import type { UiAddonTransferLabel } from '../../addons';
import type {
  ApiActivity,
  ApiActivityReconciliationReason,
  ApiChain,
  ApiFuturesActivity,
  ApiSwapActivity,
  ApiTransaction,
  ApiTransactionActivity,
  ApiTransactionType,
} from '../../api/types';
import type { LangFn } from '../langProvider';
import { SwapType } from '../swap/types';

import { ALL_STAKING_POOLS, BURN_ADDRESS } from '../../config';
import { unique } from '../iteratees';
import { getIsTransactionWithPoisoning } from '../poisoningHash';
import { getSwapType } from '../swap/getSwapType';
import { getChainByTokenId } from '../tokens';

type UnusualTxType = 'backend-swap' | 'backend-perps' | 'local' | 'additional';

type TranslationTenses = [past: string, present: string, future: string];

const PERPS_TRANSFER_REASON: ApiActivityReconciliationReason = 'perps-transfer';

const TRANSACTION_TYPE_TITLES: Partial<Record<ApiTransactionType & keyof any, TranslationTenses>> = {
  stake: ['Staked', 'Staking', '$stake_action'],
  unstake: ['Unstaked', 'Unstaking', '$unstake_action'],
  unstakeRequest: ['Requested Unstake', 'Requesting Unstake', '$request_unstake_action'],
  callContract: ['Called Contract', 'Calling Contract', '$call_contract_action'],
  approval: ['Token Approval', 'Token Approval', 'Token Approval'],
  excess: ['Excess', 'Excess', 'Excess'],
  contractDeploy: ['Deployed Contract', 'Deploying Contract', '$deploy_contract_action'],
  bounced: ['Bounced', 'Bouncing', '$bounce_action'],
  mint: ['Minted', 'Minting', '$mint_action'],
  burn: ['Burned', 'Burning', '$burn_action'],
  perps_deposit: ['Futures Deposit', 'Futures Deposit', '$futures_deposit_action'],
  perps_withdraw: ['Futures Withdrawal', 'Futures Withdrawal', '$futures_withdraw_action'],
  auctionBid: ['NFT Auction Bid', 'Bidding at NFT Auction', 'NFT Auction Bid '],
  nftAuctionStart: ['Started Auction', 'Starting Auction', '$start_nft_auction_action'],
  nftAuctionCancel: ['Cancelled Auction', 'Cancelling Auction', '$cancel_nft_auction_action'],
  dnsChangeAddress: ['Updated Address', 'Updating Address', '$update_address_action'],
  dnsChangeSite: ['Updated Site', 'Updating Site', '$update_site_action'],
  dnsChangeSubdomains: ['Updated Subdomains', 'Updating Subdomains', '$update_subdomains_action'],
  dnsChangeStorage: ['Updated Storage', 'Updating Storage', '$update_storage_action'],
  dnsDelete: ['Deleted Domain Record', 'Deleting Domain Record', '$delete_domain_record_action'],
  dnsRenew: ['Renewed Domain', 'Renewing Domain', '$renew_domain_action'],
  liquidityDeposit: ['Provided Liquidity', 'Providing Liquidity', '$provide_liquidity_action'],
  liquidityWithdraw: ['Withdrawn Liquidity', 'Withdrawing Liquidity', '$withdraw_liquidity_action'],
};

export const STAKING_TRANSACTION_TYPES = new Set<ApiTransactionType | undefined>([
  'stake', 'unstake', 'unstakeRequest',
]);

export const PERPS_TRANSACTION_TYPES = new Set<ApiTransactionType | undefined>([
  'perps_deposit', 'perps_withdraw',
]);

export const DNS_TRANSACTION_TYPES = new Set<ApiTransactionType | undefined>([
  'dnsChangeAddress', 'dnsChangeSite', 'dnsChangeStorage', 'dnsChangeSubdomains', 'dnsDelete', 'dnsRenew',
]);

/**
 * Both 'pendingTrusted' and 'pending' mean the activity is awaiting confirmation by the blockchain.
 * - 'pendingTrusted' — awaiting confirmation and trusted (initiated by our app).
 * - 'pending' — awaiting confirmation from an external/unauthenticated source.
 */
const PENDING_STATUSES = new Set(['pending', 'pendingTrusted']);

const SWAP_CEX_PENDING_STATUSES = new Set(['new', 'waiting', 'confirming', 'exchanging', 'sending', 'hold']);
const SWAP_CEX_ERROR_STATUSES = new Set(['failed', 'expired', 'refunded', 'overdue']);
const SWAP_ONCHAIN_ERROR_STATUSES = new Set(['expired', 'failed']);

export function parseTxId(txId: string): {
  hash: string;
  subId?: string;
  type?: UnusualTxType;
} {
  const [hash, subId, type] = txId.split(':') as [string, string | undefined, UnusualTxType | undefined];
  return { hash, type, subId };
}

export function parseNotificationTxId(txId: string): string {
  // Format `lt:hash`
  if (/^\d+:/u.test(txId)) {
    return txId.split(':')[1];
  }

  return txId;
}

export function getIsTxIdLocal(txId: string) {
  return txId.endsWith(':local');
}

export function getIsBackendSwapId(id: string) {
  return id.endsWith(':backend-swap');
}

export function buildBackendSwapId(backendId: string) {
  return buildTxId(backendId, undefined, 'backend-swap');
}

/** A perps row the backend built from its journal (`<journalId>::backend-perps`) */
export function getIsBackendPerpsId(id: string) {
  return id.endsWith(':backend-perps');
}

export function buildBackendPerpsId(journalId: string) {
  return buildTxId(journalId, undefined, 'backend-perps');
}

/**
 * The id of the backend row the activity is or stands for: the local swap or perps row of this SDK is replaced by the
 * backend row of its id once that comes. Undefined for an activity of a chain.
 */
export function getBackendRowId({ id, kind }: ApiActivity) {
  if (getIsBackendSwapId(id) || getIsBackendPerpsId(id)) return id;
  if (!getIsTxIdLocal(id) || (kind !== 'swap' && kind !== 'perps')) return undefined;

  const { hash } = parseTxId(id);
  return kind === 'swap' ? buildBackendSwapId(hash) : buildBackendPerpsId(hash);
}

/**
 * Whether the wallet's money moves, or may still move, with the perps activity. A deposit that failed is the
 * transfer the wallet made, which stands for it; a withdrawal that stopped at its order brought the wallet nothing.
 */
export function getHasFuturesWalletLeg(activity: ApiFuturesActivity) {
  if (activity.direction === 'deposit') return activity.status !== 'failed';
  return !(activity.status === 'completed' && activity.stage === 'executed');
}

/**
 * Whether the activity is the transfer a perps row stands for, hidden under that row. A perps row that is hidden
 * itself carries the same metadata and is not one.
 */
export function getIsHiddenUnderFutures(activity: ApiActivity) {
  return activity.kind === 'transaction'
    && activity.shouldHide === true
    && activity.extra?.reconciliation?.reason === PERPS_TRANSFER_REASON;
}

/**
 * Whether the lists leave the activity out. The backend sends a perps operation both ways, as its row and as the
 * transfer of the wallet hidden under that row, and the wallet lists the one it has a screen for: without Futures
 * there is no perps row, and the transfer is listed as the plain transfer it is.
 */
export function getIsActivityHiddenFromList(activity: ApiActivity, isFuturesDisabled = false) {
  if (!isFuturesDisabled) return activity.shouldHide === true;
  if (activity.kind === 'perps') return true;

  return activity.shouldHide === true && !getIsHiddenUnderFutures(activity);
}

/**
 * A swap row stands for a whole exchange made through the built-in swap: the backend history row, or the local row
 * `swapSubmit` creates for it. A local swap predicted for a dapp transaction is a chain action like any other.
 */
export function isSwapRow(activity: ApiActivity): activity is ApiSwapActivity {
  if (activity.kind !== 'swap') return false;
  if (getIsBackendSwapId(activity.id)) return true;
  return getIsTxIdLocal(activity.id) && activity.extra?.reconciliation?.reason === 'local-intent';
}

export function buildLocalTxId(hash: string, subId?: number) {
  return buildTxId(hash, subId, 'local');
}

export function buildTxId(hash: string, subId?: number | string, type?: UnusualTxType) {
  if (!type && subId === undefined) return hash;
  if (type === undefined) return `${hash}:${subId}`;
  return `${hash}:${subId ?? ''}:${type}`;
}

/** Returns the token tokenIds that the activity is a part of the history of */
export function getActivityTokenIds(activity: ApiActivity): string[] {
  switch (activity.kind) {
    case 'transaction': {
      if (activity.nft) return []; // We don't want NFT activities to get into any token activity list
      return [activity.tokenId];
    }
    case 'swap': {
      return getIsPerpsDepositSwap(activity) ? [activity.from] : unique([activity.from, activity.to]);
    }
    case 'perps': {
      // An order whose withdrawal never reached the wallet is no part of the token's history
      return getHasFuturesWalletLeg(activity) || activity.shouldHide ? [activity.tokenId] : [];
    }
  }
}

export function getActivityChains(activity: ApiActivity): ApiChain[] {
  switch (activity.kind) {
    case 'transaction': {
      return [getChainByTokenId(activity.tokenId)];
    }
    case 'swap': {
      return getIsPerpsDepositSwap(activity)
        ? [getChainByTokenId(activity.from)]
        : unique([
          getChainByTokenId(activity.from),
          getChainByTokenId(activity.to),
        ]);
    }
    case 'perps': {
      return [getChainByTokenId(activity.tokenId)];
    }
  }
}

/**
 * The swap the backend keeps for a Futures deposit. It is hidden, and the transfer of the deposit is what shows.
 * Only its paid side belongs to the wallet: the credit lands on HyperCore, which is neither a token nor a chain here.
 */
export function getIsPerpsDepositSwap(activity: ApiActivity) {
  return activity.kind === 'swap' && Boolean(activity.perpsDeposit);
}

export function getIsActivitySuitableForFetchingTimestamp(activity: ApiActivity | undefined) {
  return !!activity
    && !getIsTxIdLocal(activity.id)
    && !getIsBackendSwapId(activity.id)
    && !getIsBackendPerpsId(activity.id)
    && !getIsActivityPending(activity);
}

/**
 * Where the next history page should continue from, given the activities already in hand
 * (oldest last). Every caller that pages backwards must ask this, and only this: the question
 * "from which moment do I continue" has one answer, and two call sites answering it differently
 * is what let the history loop.
 *
 * A local, pending, backend-swap or backend-perps activity is preferred against because its timestamp need not
 * sit where the chain would put it, so paging from it can step over real history. But when a page
 * holds nothing else - a wallet whose whole slice is swaps merged from our backend - the choice is
 * between an approximate cursor and no cursor at all. No cursor means the caller re-requests the
 * first page forever, so the oldest activity is used instead: it can only overlap what is already
 * held, and overlap is deduplicated while a missing cursor is not recoverable.
 */
export function getActivityContinuationTimestamp<T>(
  items: readonly T[],
  getActivity: (item: T) => ApiActivity | undefined,
) {
  let oldest: ApiActivity | undefined;

  // Walk from the oldest end so the first suitable activity found is the one to continue from.
  // The scan reads through `getActivity` rather than over a materialized array, because the
  // caller holding ids would otherwise rebuild the whole history on every read.
  for (let i = items.length - 1; i >= 0; i--) {
    const activity = getActivity(items[i]);
    if (!activity) continue;

    if (getIsActivitySuitableForFetchingTimestamp(activity)) {
      return activity.timestamp;
    }

    oldest ??= activity;
  }

  return oldest?.timestamp;
}

export function getTransactionTitle(
  { type: transactionType, isIncoming, nft, reserveKeyRegistration }: ApiTransaction,
  tense: 'past' | 'present' | 'future',
  translate: LangFn,
  isFuturesEnabled = false,
  /** An addon names the transfer, the same in every tense */
  transferLabel?: UiAddonTransferLabel,
) {
  if (transferLabel) return translate(transferLabel.title);
  if (reserveKeyRegistration) return translate('Quantum Readiness');

  const tenseIndex = tense === 'past' ? 0 : tense === 'present' ? 1 : 2;
  let titles: TranslationTenses;

  const type = getTransactionDisplayType(transactionType, isFuturesEnabled);

  if (type === 'nftTrade') {
    titles = isIncoming
      ? ['Sold NFT', 'Selling NFT', '$sell_nft_action']
      : ['Bought NFT', 'Buying NFT', '$buy_nft_action'];
  } else if (type === 'mint' && nft) {
    titles = ['Minted NFT', 'Minting NFT', '$mint_nft_action'];
  } else if (type === 'burn' && nft) {
    titles = ['Burned NFT', 'Burning NFT', '$burn_nft_action'];
  } else if (type && TRANSACTION_TYPE_TITLES[type]) {
    titles = TRANSACTION_TYPE_TITLES[type];
  } else if (nft) {
    titles = isIncoming
      ? ['Received NFT', 'Receiving NFT', '$receive_nft_action']
      : ['Sent NFT', 'Sending NFT', '$send_nft_action'];
  } else {
    titles = isIncoming
      ? ['Received', 'Receiving', '$receive_action']
      : ['Sent', 'Sending', '$send_action'];
  }

  return translate(titles[tenseIndex]);
}

export function getTransactionDisplayType(
  transactionType: ApiTransaction['type'],
  isFuturesEnabled = false,
) {
  return PERPS_TRANSACTION_TYPES.has(transactionType) && !isFuturesEnabled ? undefined : transactionType;
}

export function isScamTransaction(transaction: ApiTransaction) {
  return Boolean(transaction.metadata?.isScam)
    || Boolean(transaction.nft?.isScam)
    || getIsTransactionWithPoisoning(transaction);
}

// A spam NFT is one the backend marked as hidden, one from an unverified collection (both unless the user
// whitelisted it), or one the user blacklisted. The scam case is covered by `isScamTransaction`.
// An unverified collection is only unknown, not a scam, so it hides what other people sent, not what the user did.
export function getIsHiddenNftActivity(
  transaction: ApiTransaction,
  blacklistedNftAddresses?: string[],
  whitelistedNftAddresses?: string[],
  areUnverifiedNftsHidden?: boolean,
) {
  const { nft, isIncoming, type } = transaction;

  if (!nft) return false;

  if (blacklistedNftAddresses?.includes(nft.address)) return true;

  if (whitelistedNftAddresses?.includes(nft.address)) return false;

  // The user buys and sells on a marketplace themselves, and `isIncoming` shows the TONCOIN direction there
  const isReceivedFromOthers = isIncoming && type !== 'nftTrade';

  return Boolean(nft.isHidden) || Boolean(areUnverifiedNftsHidden && nft.isUnverified && isReceivedFromOthers);
}

export function shouldShowTransactionComment(transaction: ApiTransaction) {
  return Boolean(transaction.comment || transaction.encryptedComment)
    && !STAKING_TRANSACTION_TYPES.has(transaction.type)
    && !isScamTransaction(transaction);
}

export function getTransactionAmountDisplayMode({ type, amount, nft, reserveKeyRegistration }: ApiTransaction) {
  if (type === 'approval') {
    return 'approval';
  }

  const isPlainTransfer = type === undefined && !nft;
  // The record travels in a transfer of the wallet to itself, which moves no money
  if ((!amount && !isPlainTransfer) || reserveKeyRegistration) {
    return 'hide';
  }
  return type === 'stake' || type === 'unstake'
    ? 'noSign'
    : 'normal';
}

/** Returns the UI sections where the address should be shown */
export function shouldShowTransactionAddress(transaction: ApiTransactionActivity): ('list' | 'modal')[] {
  const { type, isIncoming, nft, toAddress, fromAddress, extra } = transaction;

  if (type === 'nftTrade') {
    return extra?.marketplace ? ['list'] : [];
  }

  const shouldHide = isOurStakingTransaction(transaction)
    || Boolean(transaction.reserveKeyRegistration)
    || type === 'burn'
    || (!isIncoming && nft && toAddress === nft.address)
    || (isIncoming && type === 'excess' && fromAddress === BURN_ADDRESS);

  return shouldHide ? [] : ['list', 'modal'];
}

/** The staking pool a transaction talks to; the counterparty address is the pool for every staking type. */
export function getTransactionStakingPool({ isIncoming, toAddress, fromAddress }: ApiTransaction) {
  return isIncoming ? fromAddress : toAddress;
}

/** "Our" is staking that can be controlled with My Wallet app */
export function isOurStakingTransaction(transaction: ApiTransaction) {
  return STAKING_TRANSACTION_TYPES.has(transaction.type)
    && ALL_STAKING_POOLS.includes(getTransactionStakingPool(transaction));
}

export function shouldShowTransactionAnnualYield(transaction: ApiTransaction) {
  return transaction.type === 'stake' && isOurStakingTransaction(transaction);
}

export function getIsActivityWithHash(activity: ApiTransactionActivity) {
  return !getIsTxIdLocal(activity.id) || !(activity.extra?.withW5Gasless || activity.extra?.isHashPending);
}

export function getIsActivityPending(activity: ApiActivity) {
  // "Pending" is a blockchain term. The activities originated by our backend are never considered pending in this sense.
  return PENDING_STATUSES.has(activity.status)
    && !getIsBackendSwapId(activity.id)
    && !getIsBackendPerpsId(activity.id);
}

/**
 * Whether the user is still waiting for the activity. A Futures deposit paid through NEAR Intents is waited for
 * after the chain has confirmed its transfer, until the exchange credits the Futures balance or gives it up.
 */
export function getIsActivityPendingForUser(activity: ApiActivity) {
  return PENDING_STATUSES.has(activity.status) || activity.extra?.perpsDeposit?.status === 'pending';
}

export function getIsSwapPendingForUser(activity: ApiSwapActivity) {
  return getIsActivityPendingForUser(activity) || SWAP_CEX_PENDING_STATUSES.has(activity.cex?.status ?? '');
}

export function getIsSwapFailed({ status, cex }: ApiSwapActivity) {
  return SWAP_ONCHAIN_ERROR_STATUSES.has(status) || SWAP_CEX_ERROR_STATUSES.has(cex?.status ?? '');
}

export function getSwapTitle(activity: ApiSwapActivity, translate: LangFn, isFuture = false) {
  if (activity.lifi?.outcome === 'partial') return translate('Action Partially Completed');
  if (activity.cex?.status === 'hold' || getIsSwapFailed(activity) || isFuture) return translate('$swap_action');

  return translate(getIsSwapPendingForUser(activity) ? 'Swapping' : 'Swapped');
}

/**
 * If the account has the "from" token chain, the swap "in" transaction has been performed by the app automatically
 * (see the `submitSwapCex` action code). So, if the Сhangelly status is "waiting", the UI shouldn't tell the user that
 * the app is waiting for their payment.
 */
export function getShouldSkipSwapWaitingStatus(
  { from, to }: ApiSwapActivity,
  accountChains: Partial<Record<ApiChain, unknown>>,
) {
  return getSwapType(from, to, accountChains) !== SwapType.CrosschainToWallet;
}

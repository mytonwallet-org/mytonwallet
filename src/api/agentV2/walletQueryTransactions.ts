import type { ApiActivity, ApiChain } from '../types';
import type {
  AgentApiChain,
  AgentWalletDataQueryArgs,
  AgentWalletDataQueryResult,
  AgentWalletDataTransactionRowV3,
  AgentWalletFilterSetV1,
  AgentWalletResolvedScopeV1,
  AgentWalletTransactionAmountV1,
} from './protocol/types';
import type { AgentV2HostAccount } from './types';
/* eslint-disable no-null/no-null -- The public detail result uses null when no exact transaction is available. */
import type { WalletQueryMaterializationDependencies } from './walletQueryTypes';
import type { AgentV2WalletSessionSnapshot } from './walletSession';

import { getActivityChains, getHasFuturesWalletLeg, STAKING_TRANSACTION_TYPES } from '../../util/activities';
import { toDecimal } from '../../util/decimals';
import { findNativeToken, getChainByTokenId } from '../../util/tokens';
import { maskIdentifier, safeHumanDisplay, sanitizeText } from '../../util/untrustedText';
import { matchesSelector, resolveAsset } from './walletQueryAssets';
import { absoluteDecimal, canonicalDecimal, isCanonicalDecimal, isZeroDecimal } from './walletQueryDecimal';
import { unavailable } from './walletQueryErrors';
import { MAX_ACTIVITY_ACCOUNTS, MAX_ACTIVITY_CONCURRENCY, SOURCE_RETRY_ATTEMPTS } from './walletQueryLimits';
import {
  makeCoverage,
  nftSensitiveIdentifiers,
  projectAsset,
  requestedAccountCount,
  requireAccountRef,
  resolvedBase,
  safeWalletQueryAccountLabel,
  safeWalletQueryAssetSymbol,
  safeWalletQueryIdentifierDisplay,
  uniqueLimitations,
} from './walletQueryOutput';
import { matchesRisk } from './walletQueryPositions';
import { canonicalTransactionSourceRowId } from './walletQueryRowId';
import {
  activityHasTransactionHash,
  getTransactionHashes,
  loadTransactionDetail,
  mapWithConcurrency,
  scanTransactionAccount,
} from './walletQuerySources';

export async function buildTransactionList(
  dependencies: WalletQueryMaterializationDependencies,
  snapshot: AgentV2WalletSessionSnapshot,
  accounts: AgentV2HostAccount[],
  resolvedScope: AgentWalletResolvedScopeV1,
  args: Extract<AgentWalletDataQueryArgs, { operation: 'transactions.list' }>,
): Promise<Extract<AgentWalletDataQueryResult, { operation: 'transactions.list' }>> {
  if (!dependencies.fetchPastActivities || !dependencies.filterDigest) {
    throw unavailable('Wallet transactions are unavailable.');
  }
  const selectedAccounts = accounts.slice(0, MAX_ACTIVITY_ACCOUNTS);
  const tokenId = transactionTokenId(args.filters);
  const periodStart = getTransactionPeriodStart(args.filters);
  const scans = await mapWithConcurrency(selectedAccounts, MAX_ACTIVITY_CONCURRENCY, (account) => (
    scanTransactionAccount(dependencies, account, { tokenId, periodStart })
  ));
  const matching = dedupeRows(scans.flatMap(({ account, activities }) => activities.flatMap((activity) => {
    if (activity.shouldHide) return [];
    // A perps order that brought the wallet nothing is no transaction of the wallet
    if (activity.kind === 'perps' && !getHasFuturesWalletLeg(activity)) return [];
    const row = projectTransaction(dependencies, snapshot, account, activity);
    return (!args.chains.length || args.chains.includes(row.chain)) && matchesTransactionFilters(row, args.filters)
      ? [row]
      : [];
  })));
  const unique = matching
    .filter(({ riskVerdict }) => matchesRisk(riskVerdict, args.riskMode))
    .sort(compareTransactions);
  const transactions = unique.slice(0, args.pageSize);
  const sourceOmitted = scans.filter(({ hasMore, hasPassedPeriodStart }) => (
    hasMore && !hasPassedPeriodStart
  )).length;
  const omitted = Math.max(0, unique.length - transactions.length);
  const failed = scans.filter(({ failed }) => failed).length;
  const accountsRequested = requestedAccountCount(dependencies, accounts);
  const accountsIncluded = scans.length - failed;
  const hasHistoryLimit = sourceOmitted > 0 || accounts.length > MAX_ACTIVITY_ACCOUNTS;
  const limitations = uniqueLimitations([
    ...(omitted ? ['row_limit' as const] : []),
    ...(hasHistoryLimit ? ['history_limit' as const] : []),
    ...(failed ? ['source_partial' as const] : []),
  ]);
  const policyAccuracy = sourceOmitted || failed ? 'lower_bound' : 'exact';
  const spamCount = matching.filter(({ riskVerdict }) => riskVerdict === 'spam').length;
  return {
    ...resolvedBase(dependencies, resolvedScope, makeCoverage({
      domain: 'transactions',
      // Every scanned row was read, so a history cut by the scan limit is no reason to call the source unloaded
      ...(hasHistoryLimit && accountsIncluded === accountsRequested && !transactions.length
        ? { sourceStatus: 'complete_empty' as const } : {}),
      accountsRequested,
      accountsIncluded,
      rowsOmitted: omitted,
      limitations,
      rowCount: transactions.length,
      attempts: Math.min(SOURCE_RETRY_ATTEMPTS, Math.max(1, ...scans.map(({ attempts }) => attempts))),
    }), 'network'),
    operation: 'transactions.list',
    policySummary: {
      riskMode: args.riskMode,
      spamMatches: { count: spamCount, accuracy: policyAccuracy },
      hiddenMatches: { count: 0, accuracy: policyAccuracy },
    },
    appliedFilterDigest: dependencies.filterDigest,
    transactions,
  };
}

export async function buildTransactionDetail(
  dependencies: WalletQueryMaterializationDependencies,
  snapshot: AgentV2WalletSessionSnapshot,
  accounts: AgentV2HostAccount[],
  resolvedScope: AgentWalletResolvedScopeV1,
  args: Extract<AgentWalletDataQueryArgs, { operation: 'transactions.detail' }>,
): Promise<Extract<AgentWalletDataQueryResult, { operation: 'transactions.detail' }>> {
  if (!dependencies.fetchPastActivities) throw unavailable('Wallet transactions are unavailable.');
  const selectedAccounts = accounts.slice(0, MAX_ACTIVITY_ACCOUNTS);
  const scans = await mapWithConcurrency(selectedAccounts, MAX_ACTIVITY_CONCURRENCY, (account) => (
    scanTransactionAccount(dependencies, account, { targetHash: args.hash })
  ));
  const match = scans.flatMap(({ account, activities }) => activities.map((activity) => ({ account, activity })))
    .find(({ activity }) => activityHasTransactionHash(activity, args.hash));
  let transaction: AgentWalletDataTransactionRowV3 | null = null;
  let detailFailed = false;
  if (match) {
    let activity: ApiActivity | undefined = match.activity;
    if (dependencies.fetchActivityDetails) {
      activity = await loadTransactionDetail(dependencies, match.account, match.activity, args.hash);
      detailFailed = !activity;
    }
    if (activity) transaction = projectTransaction(dependencies, snapshot, match.account, activity);
  }
  const failed = scans.filter(({ failed }) => failed).length;
  const incomplete = scans.some(({ hasMore }) => hasMore) && !match;
  const limitations = uniqueLimitations([
    ...(failed || detailFailed ? ['source_partial' as const] : []),
    ...(incomplete || accounts.length > MAX_ACTIVITY_ACCOUNTS ? ['history_limit' as const] : []),
  ]);
  return {
    ...resolvedBase(dependencies, resolvedScope, makeCoverage({
      domain: 'transactions',
      accountsRequested: requestedAccountCount(dependencies, accounts),
      accountsIncluded: scans.filter(({ failed: didFail }) => !didFail).length,
      rowsOmitted: 0,
      limitations,
      rowCount: transaction ? 1 : 0,
      attempts: Math.min(SOURCE_RETRY_ATTEMPTS, Math.max(1, ...scans.map(({ attempts }) => attempts))),
    }), 'network'),
    operation: 'transactions.detail',
    transaction,
  };
}

function projectTransaction(
  dependencies: WalletQueryMaterializationDependencies,
  snapshot: AgentV2WalletSessionSnapshot,
  account: AgentV2HostAccount,
  activity: ApiActivity,
): AgentWalletDataTransactionRowV3 {
  const accountRef = requireAccountRef(snapshot, account);
  const transactionType = toAgentTransactionType(activity);
  const direction = activity.kind === 'transaction'
    ? activity.fromAddress === activity.toAddress ? 'self' : activity.isIncoming ? 'incoming' : 'outgoing'
    : activity.kind === 'perps'
      ? activity.direction === 'deposit' ? 'outgoing' : 'incoming'
      : 'self';
  const primaryHash = getTransactionHashes(activity)[0] ?? activity.id;
  const primaryAmount = transactionPrimaryAmount(dependencies, account, activity, direction);
  const fee = transactionFee(dependencies, account, activity);
  const counterparty = activity.kind === 'transaction'
    ? transactionCounterparty(dependencies, snapshot, account, activity, direction)
    : undefined;
  const swapDetails = activity.kind === 'swap' ? {
    from: transactionAmount(dependencies, account, activity.from, activity.fromAmount),
    to: transactionAmount(dependencies, account, activity.to, activity.toAmount),
  } : undefined;
  const stakingDetails = activity.kind === 'transaction' && STAKING_TRANSACTION_TYPES.has(activity.type)
    ? {
      action: activity.type === 'stake' ? 'stake' as const
        : activity.type === 'unstakeRequest' ? 'unstake_request' as const : 'unstake' as const,
      ...(primaryAmount ? { amount: { ...primaryAmount, quantity: absoluteDecimal(primaryAmount.quantity) } } : {}),
    }
    : undefined;
  const nftDetails = activity.kind === 'transaction' && activity.nft ? {
    action: nftAction(activity),
    displayName: safeHumanDisplay(
      activity.nft.name, 'NFT', 160, nftSensitiveIdentifiers(activity.nft),
    ),
    ...(activity.nft.collectionName ? {
      collectionName: safeHumanDisplay(
        activity.nft.collectionName, 'NFT collection', 160, nftSensitiveIdentifiers(activity.nft),
      ),
    } : {}),
  } : undefined;
  const contractDetails = activity.kind === 'transaction' && isContractTransaction(activity.type) ? {
    contractDisplay: safeWalletQueryIdentifierDisplay(
      activity.metadata?.name,
      direction === 'incoming' ? activity.fromAddress : activity.toAddress,
      160,
    ),
  } : undefined;
  return {
    rowId: canonicalTransactionSourceRowId(accountRef, activity.id),
    kind: 'transaction',
    accountRef,
    accountLabel: safeWalletQueryAccountLabel(account),
    chain: getPrimaryChain(activity),
    displayHash: maskIdentifier(primaryHash),
    transactionType,
    direction,
    status: activity.status,
    timestamp: new Date(activity.timestamp).toISOString(),
    ...(primaryAmount ? primaryAmount : {}),
    ...(fee ? { fee } : {}),
    ...(counterparty ? { counterparty } : {}),
    safeDescription: buildSafeDescription(dependencies, account, activity, direction),
    ...(swapDetails ? { swapDetails } : {}),
    ...(nftDetails ? { nftDetails } : {}),
    ...(contractDetails ? { contractDetails } : {}),
    ...(stakingDetails ? { stakingDetails } : {}),
    ...(activity.status === 'failed' ? { failureReason: 'Transaction failed' } : {}),
    ...(activity.isScam ? { riskVerdict: 'spam' as const } : {}),
  };
}

function transactionPrimaryAmount(
  dependencies: WalletQueryMaterializationDependencies,
  account: AgentV2HostAccount,
  activity: ApiActivity,
  direction: AgentWalletDataTransactionRowV3['direction'],
) {
  if (activity.kind === 'perps') {
    // The money a perps operation moves is the transfer between the wallet and the perps balance
    const amount = transactionAmount(dependencies, account, activity.tokenId, activity.amount);
    return { ...amount, quantity: direction === 'outgoing' ? `-${amount.quantity}` : amount.quantity };
  }
  if (
    activity.kind !== 'transaction'
    || activity.type === 'approval'
    || activity.nft
    || activity.amount === 0n
  ) return undefined;
  const asset = resolveAsset(dependencies, account, activity.tokenId);
  if (!asset) return undefined;
  const absolute = activity.amount < 0n ? -activity.amount : activity.amount;
  const quantity = toDecimal(absolute, asset.decimals, true);
  return {
    asset: projectAsset(asset),
    quantity: direction === 'outgoing' ? `-${quantity}` : quantity,
    decimals: asset.decimals,
  };
}

function transactionAmount(
  dependencies: WalletQueryMaterializationDependencies,
  account: AgentV2HostAccount,
  tokenId: string,
  quantity: string,
): AgentWalletTransactionAmountV1 {
  const asset = resolveAsset(dependencies, account, tokenId) ?? {
    tokenId,
    chain: getChainByTokenId(tokenId),
    symbol: tokenId.slice(0, 32) || 'TOKEN',
    decimals: 0,
  };
  return {
    asset: projectAsset(asset),
    quantity: isCanonicalDecimal(quantity) ? canonicalDecimal(quantity) : '0',
    decimals: asset.decimals,
  };
}

function transactionFee(
  dependencies: WalletQueryMaterializationDependencies,
  account: AgentV2HostAccount,
  activity: ApiActivity,
): AgentWalletTransactionAmountV1 | undefined {
  const chain = getPrimaryChain(activity);
  const native = findNativeToken(chain as ApiChain);
  if (!native) return undefined;
  const asset = resolveAsset(dependencies, account, native.tokenId);
  if (!asset) return undefined;
  if (activity.kind === 'transaction') {
    if (activity.fee === 0n) return undefined;
    const feeAsset = activity.extra?.isGasless
      ? resolveAsset(dependencies, account, activity.tokenId)
      : asset;
    if (!feeAsset) return undefined;
    return {
      asset: projectAsset(feeAsset),
      quantity: toDecimal(activity.fee < 0n ? -activity.fee : activity.fee, feeAsset.decimals, true),
      decimals: feeAsset.decimals,
    };
  }
  if (activity.kind === 'perps') return undefined;
  if (!activity.networkFee || !isCanonicalDecimal(activity.networkFee) || isZeroDecimal(activity.networkFee)) {
    return undefined;
  }
  const feeAsset = activity.extra?.isGasless
    ? resolveAsset(dependencies, account, activity.from)
    : asset;
  if (!feeAsset) return undefined;
  return {
    asset: projectAsset(feeAsset),
    quantity: canonicalDecimal(activity.networkFee),
    decimals: feeAsset.decimals,
  };
}

function transactionCounterparty(
  dependencies: WalletQueryMaterializationDependencies,
  snapshot: AgentV2WalletSessionSnapshot,
  account: AgentV2HostAccount,
  activity: Extract<ApiActivity, { kind: 'transaction' }>,
  direction: AgentWalletDataTransactionRowV3['direction'],
) {
  if (direction === 'self') return { kind: 'wallet' as const, display: 'Own wallet' };
  const address = direction === 'incoming' ? activity.fromAddress : activity.toAddress;
  const wallet = snapshot.host?.accounts.find((candidate) => (
    candidate.state === 'active' && Object.values(candidate.addresses).includes(address)
  ));
  if (wallet) return { kind: 'wallet' as const, display: safeWalletQueryAccountLabel(wallet, 160) };
  const saved = (account.savedAddresses ?? []).find((candidate) => candidate.address === address);
  const savedRefs = saved && dependencies.session.resolveSavedAddressRefs(account.accountId, saved.id);
  if (saved && savedRefs) {
    return {
      kind: 'contact' as const,
      display: safeWalletQueryIdentifierDisplay(saved.name, saved.address, 160),
      addressRef: savedRefs.addressRef,
    };
  }
  if (activity.metadata?.name) {
    return {
      kind: 'contract' as const,
      display: safeWalletQueryIdentifierDisplay(activity.metadata.name, address, 160),
    };
  }
  return { kind: 'external' as const, display: maskIdentifier(address) };
}

function buildSafeDescription(
  dependencies: WalletQueryMaterializationDependencies,
  account: AgentV2HostAccount,
  activity: ApiActivity,
  direction: AgentWalletDataTransactionRowV3['direction'],
) {
  if (activity.kind === 'swap') {
    const fromAsset = resolveAsset(dependencies, account, activity.from);
    const toAsset = resolveAsset(dependencies, account, activity.to);
    const from = fromAsset
      ? safeWalletQueryAssetSymbol(fromAsset)
      : safeHumanDisplay(activity.from, 'Asset', 32);
    const to = toAsset
      ? safeWalletQueryAssetSymbol(toAsset)
      : safeHumanDisplay(activity.to, 'Asset', 32);
    return sanitizeText(`Swap ${activity.fromAmount} ${from} for ${activity.toAmount} ${to}`, 512);
  }
  if (activity.kind === 'perps') {
    return activity.direction === 'deposit' ? 'Futures deposit' : 'Futures withdrawal';
  }
  if (activity.nft) {
    const name = safeHumanDisplay(
      activity.nft.name, 'transaction', 160, nftSensitiveIdentifiers(activity.nft),
    );
    return sanitizeText(`NFT ${name}`, 512);
  }
  if (activity.type === 'stake') return 'Stake transaction';
  if (activity.type === 'unstake') return 'Unstake transaction';
  if (activity.type === 'unstakeRequest') return 'Unstake request';
  if (activity.type === 'approval') return 'Token approval';
  if (isContractTransaction(activity.type)) return 'Contract interaction';
  const asset = resolveAsset(dependencies, account, activity.tokenId);
  const quantity = asset
    ? toDecimal(activity.amount < 0n ? -activity.amount : activity.amount, asset.decimals, true)
    : (activity.amount < 0n ? -activity.amount : activity.amount).toString();
  const verb = direction === 'incoming' ? 'Received' : direction === 'outgoing' ? 'Sent' : 'Transferred';
  const symbol = asset
    ? safeWalletQueryAssetSymbol(asset)
    : safeHumanDisplay(activity.tokenId, 'Asset', 32);
  return sanitizeText(`${verb} ${quantity} ${symbol}`, 512);
}

function matchesTransactionFilters(row: AgentWalletDataTransactionRowV3, filters: AgentWalletFilterSetV1) {
  return filters.clauses.every((clause) => {
    if (clause.field === 'transaction.status') return clause.values.includes(row.status);
    if (clause.field === 'transaction.direction') return clause.values.includes(row.direction);
    if (clause.field === 'transaction.chain') return clause.values.includes(row.chain);
    if (clause.field === 'transaction.timestamp') {
      const value = Date.parse(row.timestamp);
      return value >= Date.parse(clause.range.fromInclusive) && value < Date.parse(clause.range.toExclusive);
    }
    return Boolean(row.asset && clause.values.some((selector) => matchesSelector(row.asset!, selector)));
  });
}

function transactionTokenId(filters: AgentWalletFilterSetV1) {
  const assets = filters.clauses.find((clause) => clause.field === 'transaction.asset');
  return assets?.field === 'transaction.asset' && assets.values.length === 1 ? assets.values[0].tokenId : undefined;
}

function getTransactionPeriodStart(filters: AgentWalletFilterSetV1) {
  const starts = filters.clauses.flatMap((clause) => (
    clause.field === 'transaction.timestamp' ? [Date.parse(clause.range.fromInclusive)] : []
  ));
  return starts.length ? Math.max(...starts) : undefined;
}

function getPrimaryChain(activity: ApiActivity): AgentApiChain {
  if (activity.kind !== 'swap') return getChainByTokenId(activity.tokenId);
  return getActivityChains(activity)[0] ?? getChainByTokenId(activity.from);
}

function nftAction(activity: Extract<ApiActivity, { kind: 'transaction' }>) {
  if (activity.type === 'mint') return 'mint' as const;
  if (activity.type === 'burn') return 'burn' as const;
  if (activity.type === 'nftTrade') return activity.isIncoming ? 'purchase' as const : 'sale' as const;
  return 'transfer' as const;
}

function toAgentTransactionType(activity: ApiActivity): AgentWalletDataTransactionRowV3['transactionType'] {
  if (activity.kind === 'swap') return 'swap';
  // As the transfers to and from the perps bridge are named
  if (activity.kind === 'perps') return 'callContract';
  if (activity.type === 'approval') return 'callContract';
  if (activity.type === 'nftAuctionStart' || activity.type === 'nftAuctionCancel') return 'auctionBid';
  if (activity.type === 'perps_deposit' || activity.type === 'perps_withdraw') return 'callContract';
  return activity.type ?? 'transfer';
}

function isContractTransaction(type: Extract<ApiActivity, { kind: 'transaction' }>['type']) {
  return type === 'callContract' || type === 'approval' || type === 'contractDeploy'
    || type?.startsWith('dns') || type?.startsWith('liquidity');
}

function compareTransactions(left: AgentWalletDataTransactionRowV3, right: AgentWalletDataTransactionRowV3) {
  return Date.parse(right.timestamp) - Date.parse(left.timestamp) || left.rowId.localeCompare(right.rowId);
}

function dedupeRows(rows: AgentWalletDataTransactionRowV3[]) {
  const unique = new Map<string, AgentWalletDataTransactionRowV3>();
  rows.forEach((row) => unique.set(row.rowId, row));
  return [...unique.values()];
}

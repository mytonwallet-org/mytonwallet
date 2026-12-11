import type { UiAddonOperationBanner } from '../../addons';
import type { ApiActivity, ApiOperation, ApiPerpsOperation, ApiPerpsQuote } from '../../api/types';
import type { GlobalState, PerpsOperationReceipt } from '../types';

import { ARBITRUM_USDC_MAINNET } from '../../config';
import { parseTxId } from '../../util/activities';
import memoize from '../../util/memoize';
import { getUiAddon, selectIsAddonEnabled } from '../../addons';
import { PERPS_BALANCE_WITHDRAWAL_ASSET_ID } from '../../api/common/perps';
import { isOperationStopped, isOperationUnderWay } from '../helpers/operationState';
import { isPerpsOperationStopped, isPerpsOperationUnderWay, isPerpsOperationUnsent } from '../helpers/perps';
import { selectCurrentAccountState } from './accounts';
import { selectPerpsToastFeedback } from './perps';

export type ActivityOperationStatus = 'pending' | 'failed';

export type ActivityOperationStatuses = Record<string, ActivityOperationStatus>;

export interface OperationBannerScope {
  isFutures?: boolean;
  assetId?: string;
  tokenId?: string;
}

/** Keys are `perps:<id>`, or `addon:<id>` for an operation of the addon */
export interface OperationBannerKeys {
  inProgress?: string;
  /** The newest operation that stopped or waits for the user */
  stopped?: string;
}

interface OperationBanners {
  wallet: OperationBannerKeys;
  futures: OperationBannerKeys;
  byAssetId: Record<string, OperationBannerKeys>;
  byTokenId: Record<string, OperationBannerKeys>;
}

interface BannerCandidate {
  key: string;
  createdAt: number;
  slot: keyof OperationBannerKeys;
  isFutures: boolean;
  assetId?: string;
  tokenIds: string[];
  /** A toast tells of the operation now, or its confirmation sends it, so it holds its slot without a banner */
  isHidden?: boolean;
}

export const PERPS_BANNER_KEY_PREFIX = 'perps:';
export const ADDON_BANNER_KEY_PREFIX = 'addon:';

const EVM_HASH_PREFIX = '0x';

export function selectActivityOperationStatuses(global: GlobalState) {
  const accountState = selectCurrentAccountState(global);
  const addonOperations = selectIsAddonEnabled(global) ? getUiAddon()?.operations : undefined;

  return buildActivityOperationStatuses(
    accountState?.perpsOperations,
    global.perps.hiddenOperationStates,
    addonOperations && accountState?.operations,
    addonOperations?.getActivityId,
  );
}

/**
 * An operation may store the hash of a transfer that the app sent while the transfer was still local. The activity
 * keeps that hash in `externalMsgHashNorm`.
 */
export function getActivityOperationStatus(activity: ApiActivity, statuses: ActivityOperationStatuses) {
  if (activity.kind !== 'transaction' || activity.isIncoming) return undefined;

  return statuses[normalizeHash(parseTxId(activity.id).hash)]
    ?? (activity.externalMsgHashNorm ? statuses[normalizeHash(activity.externalMsgHashNorm)] : undefined);
}

/**
 * An operation has no banner while its confirmation sends it and while a toast tells of it, its start or its result.
 * The banner shows once the toast goes.
 */
export function selectOperationBannerKeys(global: GlobalState, { isFutures, assetId, tokenId }: OperationBannerScope) {
  const accountState = selectCurrentAccountState(global);
  const addonOperations = selectIsAddonEnabled(global) ? getUiAddon()?.operations : undefined;
  const { trade } = global.perps;
  const successToastTarget = global.successToast?.target;
  const banners = buildOperationBanners(
    accountState?.perpsOperations,
    accountState?.perpsReceipts,
    global.perps.hiddenOperationStates,
    trade?.step === 'progress' ? trade.operationId : undefined,
    successToastTarget?.type === 'perpsOperation' ? successToastTarget.operationId : undefined,
    selectPerpsToastFeedback(global)?.operationId,
    accountState?.operations && addonOperations?.selectBanners(global, accountState.operations),
  );

  if (assetId) return banners.byAssetId[assetId];
  if (tokenId) return banners.byTokenId[tokenId];

  return isFutures ? banners.futures : banners.wallet;
}

const buildOperationBanners = memoize((
  perpsOperations?: Record<string, ApiPerpsOperation>,
  perpsReceipts?: Record<string, PerpsOperationReceipt>,
  hiddenOperationStates?: Record<string, ApiPerpsOperation['state']>,
  sendingOperationId?: string,
  startToastOperationId?: string,
  resultToastOperationId?: string,
  addonBanners?: UiAddonOperationBanner[],
): OperationBanners => {
  const candidates = [
    ...buildPerpsBannerCandidates(
      perpsOperations,
      perpsReceipts,
      hiddenOperationStates,
      [sendingOperationId, startToastOperationId, resultToastOperationId],
    ),
    ...(addonBanners ?? []).map(({ id, ...banner }): BannerCandidate => ({
      ...banner, key: `${ADDON_BANNER_KEY_PREFIX}${id}`, isFutures: false,
    })),
  ].sort((a, b) => b.createdAt - a.createdAt);
  const banners: OperationBanners = { wallet: {}, futures: {}, byAssetId: {}, byTokenId: {} };

  candidates.forEach(({ key, slot, isFutures, assetId, tokenIds }) => {
    banners.wallet[slot] ??= key;
    if (isFutures) banners.futures[slot] ??= key;
    if (assetId) {
      banners.byAssetId[assetId] ??= {};
      banners.byAssetId[assetId][slot] ??= key;
    }
    tokenIds.forEach((tokenId) => {
      banners.byTokenId[tokenId] ??= {};
      banners.byTokenId[tokenId][slot] ??= key;
    });
  });

  // The slots are picked first, so a hidden banner leaves its slot empty rather than to an older operation
  const hiddenKeys = new Set(candidates.filter(({ isHidden }) => isHidden).map(({ key }) => key));
  if (hiddenKeys.size) {
    [banners.wallet, banners.futures, ...Object.values(banners.byAssetId), ...Object.values(banners.byTokenId)]
      .forEach((keys) => dropHiddenKeys(keys, hiddenKeys));
  }

  return banners;
});

function buildPerpsBannerCandidates(
  operations: Record<string, ApiPerpsOperation> | undefined,
  receipts: Record<string, PerpsOperationReceipt> | undefined,
  hiddenOperationStates: Record<string, ApiPerpsOperation['state']> | undefined,
  followedOperationIds: (string | undefined)[],
): BannerCandidate[] {
  const list = Object.values(operations ?? {})
    .filter((operation) => operation.kind !== 'leverage' && !isPerpsOperationUnsent(operation));

  return list.flatMap((operation) => {
    const { id, state, createdAt, assetId } = operation;
    if (hiddenOperationStates?.[id] === state) return [];

    let slot: BannerCandidate['slot'];
    if (isPerpsOperationUnderWay(operation)) {
      slot = 'inProgress';
    } else if (isPerpsOperationStopped(operation) && !list.some((other) => other.createdAt > createdAt)) {
      slot = 'stopped';
    } else {
      return [];
    }

    return [{
      key: `${PERPS_BANNER_KEY_PREFIX}${id}`,
      createdAt,
      slot,
      isFutures: true,
      assetId: assetId === PERPS_BALANCE_WITHDRAWAL_ASSET_ID ? undefined : assetId,
      tokenIds: getPerpsOperationTokenIds(operation, receipts?.[id]?.quote),
      isHidden: followedOperationIds.includes(id),
    }];
  });
}

function dropHiddenKeys(keys: OperationBannerKeys, hiddenKeys: Set<string>) {
  if (keys.inProgress && hiddenKeys.has(keys.inProgress)) delete keys.inProgress;
  if (keys.stopped && hiddenKeys.has(keys.stopped)) delete keys.stopped;
}

function getPerpsOperationTokenIds({ kind }: ApiPerpsOperation, quote?: ApiPerpsQuote) {
  if (kind !== 'open' && kind !== 'increase') return [ARBITRUM_USDC_MAINNET.tokenId];
  if (!quote || quote.funding === 'balance') return [];

  return [quote.nearIntents?.tokenId ?? ARBITRUM_USDC_MAINNET.tokenId];
}

const buildActivityOperationStatuses = memoize((
  perpsOperations?: Record<string, ApiPerpsOperation>,
  hiddenOperationStates?: Record<string, ApiPerpsOperation['state']>,
  operations?: ApiOperation[],
  getActivityId?: (operation: ApiOperation) => string | undefined,
): ActivityOperationStatuses | undefined => {
  const statuses: ActivityOperationStatuses = {};

  Object.values(perpsOperations ?? {}).forEach((operation) => {
    const { depositTxHash, id, state } = operation;
    if (!depositTxHash || hiddenOperationStates?.[id] === state) return;

    if (isPerpsOperationUnderWay(operation)) {
      statuses[normalizeHash(depositTxHash)] = 'pending';
    } else if (isPerpsOperationStopped(operation)) {
      statuses[normalizeHash(depositTxHash)] = 'failed';
    }
  });

  // Futures orders are also in `operations`, but their statuses come from `perpsOperations`
  operations?.forEach((operation) => {
    const activityId = getActivityId?.(operation);
    if (!activityId) return;

    const hash = normalizeHash(parseTxId(activityId).hash);
    if (isOperationUnderWay(operation)) {
      statuses[hash] = 'pending';
    } else if (isOperationStopped(operation)) {
      statuses[hash] = 'failed';
    }
  });

  return Object.keys(statuses).length ? statuses : undefined;
});

function normalizeHash(hash: string) {
  return hash.startsWith(EVM_HASH_PREFIX) ? hash.toLowerCase() : hash;
}

import type { TeactNode } from '../../../../lib/teact/teact';
import React, {
  memo, useEffect, useLayoutEffect, useMemo, useRef,
} from '../../../../lib/teact/teact';
import { setExtraStyles } from '../../../../lib/teact/teact-dom';
import { getActions, withGlobal } from '../../../../global';

import type {
  ApiActivity,
  ApiBaseCurrency,
  ApiChain,
  ApiCurrencyRates,
  ApiNft,
  ApiStakingState,
  ApiSwapAsset,
  ApiTokenWithPrice,
} from '../../../../api/types';
import type {
  Account, LoadMoreDirection, SavedAddress, Theme,
} from '../../../../global/types';
import { ContentTab } from '../../../../global/types';

import { ANIMATED_STICKER_BIG_SIZE_PX } from '../../../../config';
import { forceMeasure } from '../../../../lib/fasterdom/stricterdom';
import { getIsTinyOrScamTransaction } from '../../../../global/helpers';
import {
  selectAccount,
  selectAccounts,
  selectAccountStakingStatesByPool,
  selectActivityHistoryIds,
  selectCurrentAccountId,
  selectCurrentAccountSettings,
  selectCurrentAccountState,
  selectHasActivityHistoryError,
  selectIsHistoryEndReached,
} from '../../../../global/selectors';
import { getIsHiddenNftActivity } from '../../../../util/activities';
import buildClassName from '../../../../util/buildClassName';
import { formatHumanDay, getDayStartAt } from '../../../../util/dateFormat';
import generateUniqueId from '../../../../util/generateUniqueId';
import { isKeyCountGreater } from '../../../../util/isEmptyObject';
import { getIsTransactionWithPoisoning } from '../../../../util/poisoningHash';
import { REM } from '../../../../util/windowEnvironment';
import { getUiAddon } from '../../../../addons';
import { ANIMATED_STICKERS_PATHS } from '../../../ui/helpers/animatedAssets';
import {
  getScrollableContainer,
  getScrollContainerClosestSelector,
} from '../../helpers/scrollableContainer';

import useAppTheme from '../../../../hooks/useAppTheme';
import { useDeviceScreen } from '../../../../hooks/useDeviceScreen';
import useInfiniteScroll from '../../../../hooks/useInfiniteScroll';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';
import useLayoutEffectWithPrevDeps from '../../../../hooks/useLayoutEffectWithPrevDeps';
import usePrevious from '../../../../hooks/usePrevious';
import useSyncEffectWithPrevDeps from '../../../../hooks/useSyncEffectWithPrevDeps';
import useUpdateIndicator from '../../../../hooks/useUpdateIndicator';

import AnimatedIconWithPreview from '../../../ui/AnimatedIconWithPreview';
import Button from '../../../ui/Button';
import InfiniteScroll from '../../../ui/InfiniteScroll';
import LoadingDots from '../../../ui/LoadingDots';
import Transition from '../../../ui/Transition';
import { ActivitiesSkeleton } from '../../MainSkeleton';
import Activity, { getActivityHeight } from './Activity';
import ActivityListItem from './ActivityListItem';
import NewWalletGreeting from './NewWalletGreeting';

import styles from './Activities.module.scss';

interface OwnProps {
  isActive?: boolean;
  scrollContainerSelector?: string;
  isWidget?: boolean;
  limit?: number;
  onScroll?: (e: React.UIEvent<HTMLDivElement>) => void;
}

type StateProps = {
  currentAccountId: string;
  tokenId?: string;
  accountChains?: Partial<Record<ApiChain, unknown>>;
  areTinyTransfersHidden?: boolean;
  areUnverifiedNftsHidden?: boolean;
  byId?: Record<string, ApiActivity>;
  allActivityIds?: string[];
  tokensByTokenId: Record<string, ApiTokenWithPrice>;
  swapTokensByTokenId?: Record<string, ApiSwapAsset>;
  currentActivityId?: string;
  activityIdReplacements?: Record<string, string>;
  savedAddresses?: SavedAddress[];
  isHistoryEndReached: boolean;
  hasLoadError: boolean;
  alwaysShownItemIds?: string[];
  theme: Theme;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
  isSensitiveDataHidden?: true;
  isFuturesEnabled?: boolean;
  addonTransferData?: unknown;
  stakingStateByPool: Record<string, ApiStakingState>;
  nftsByAddress?: Record<string, ApiNft>;
  blacklistedNftAddresses?: string[];
  whitelistedNftAddresses?: string[];
  accounts?: Record<string, Account>;
};

interface ItemPosition {
  /** In rem */
  top: number;
  /** In rem */
  height: number;
}

const FURTHER_SLICE = 30;
const LOAD_RETRY_INTERVAL = 10000; // 10 sec

const LIST_TOP_PADDING = 0.5; // rem
const DATE_HEADER_HEIGHT = 2.125; // rem

// After this threshold, the animations of adding new activities (controlled by `useActivityOrderDiff`) won't be visible
// to the user, so the animation is disabled to improve the performance. An important part that makes the additions
// invisible is the `usePreventScrolledListShift` hook.
const SCROLL_THRESHOLD = (LIST_TOP_PADDING + DATE_HEADER_HEIGHT) * REM;

const DATE_ID_PREFIX = 'date:';

const EMPTY_ARRAY = Object.freeze([]);
const EMPTY_DICTIONARY = Object.freeze({});
const TOP_SPACE = 1;

function Activities({
  isActive,
  scrollContainerSelector,
  limit,
  currentAccountId,
  accountChains = EMPTY_DICTIONARY,
  tokenId,
  byId,
  allActivityIds,
  tokensByTokenId,
  swapTokensByTokenId,
  areTinyTransfersHidden,
  areUnverifiedNftsHidden,
  currentActivityId,
  activityIdReplacements,
  savedAddresses,
  isHistoryEndReached,
  hasLoadError,
  alwaysShownItemIds,
  theme,
  baseCurrency,
  currencyRates,
  isSensitiveDataHidden,
  isFuturesEnabled,
  addonTransferData,
  stakingStateByPool,
  nftsByAddress,
  blacklistedNftAddresses,
  whitelistedNftAddresses,
  accounts,
  onScroll,
}: OwnProps & StateProps) {
  const { fetchPastActivities, showActivityInfo } = getActions();

  const lang = useLang();
  const { isLandscape, isPortrait } = useDeviceScreen();

  const resolvedScrollSelector = scrollContainerSelector
    ?? getScrollContainerClosestSelector(isActive, isPortrait);

  const containerRef = useRef<HTMLDivElement>();
  const isUpdating = useUpdateIndicator('activities');

  const appTheme = useAppTheme(theme);
  const hasUserScrolledRef = useRef(false);

  // As with `allActivityIds`, `undefined` means "not loaded yet" and `[]` means "no activities"
  const listItemIds = useMemo(() => {
    const activityIds = filterActivityIds(
      allActivityIds ?? EMPTY_ARRAY,
      byId ?? EMPTY_DICTIONARY,
      tokenId,
      tokensByTokenId,
      areTinyTransfersHidden,
      alwaysShownItemIds,
      blacklistedNftAddresses,
      whitelistedNftAddresses,
      areUnverifiedNftsHidden,
    );

    if (!activityIds.length && !isHistoryEndReached) {
      // When all the activities are hidden, the further activities are being loaded, so the spinner should be shown.
      return undefined;
    }

    return addDatesToActivityIds(activityIds.slice(0, limit), byId);
  }, [
    areTinyTransfersHidden, byId, alwaysShownItemIds, allActivityIds, tokenId, tokensByTokenId, isHistoryEndReached,
    blacklistedNftAddresses, whitelistedNftAddresses, areUnverifiedNftsHidden, limit,
  ]);

  const firstListItemId = listItemIds?.[0];

  const loadMore = useLastCallback(() => {
    fetchPastActivities({ accountId: currentAccountId, tokenId, shouldLoadWithBudget: true });
  });

  const [viewportIds, getMore, resetScroll] = useInfiniteScroll({
    loadMoreBackwards: loadMore,
    listIds: listItemIds,
    listSlice: FURTHER_SLICE,
    tokenId,
    isActive,
  });

  const getListItemKey = useListItemKeys(viewportIds ?? EMPTY_ARRAY, activityIdReplacements);

  // The move animation should remain only for the case when new transactions appear in the feed.
  // At the same time, the smooth feed appearance animation should be kept when the loading is completed.
  const prevTokenId = usePrevious(tokenId);
  const prevIsLoading = usePrevious(listItemIds === undefined);
  const shouldUseAnimations = Boolean(
    isActive && !hasUserScrolledRef.current && (prevIsLoading || prevTokenId === tokenId),
  );

  const itemPositionById = useMemo(() => {
    const itemPositionById: Record<string, ItemPosition> = {};
    let top = 0;

    listItemIds?.forEach((itemId, index) => {
      const height = itemId.startsWith(DATE_ID_PREFIX)
        ? DATE_HEADER_HEIGHT + (index === 0 ? LIST_TOP_PADDING : 0)
        : getActivityHeight(byId![itemId]);

      itemPositionById[itemId] = { top, height };
      top += height;
    });

    return itemPositionById;
  }, [byId, listItemIds]);

  const currentContainerHeight = useMemo(
    () => {
      if (!viewportIds?.length) return 0;

      const lastViewportId = viewportIds[viewportIds.length - 1];
      const activityOffset = itemPositionById[lastViewportId];

      return activityOffset ? activityOffset.top + activityOffset.height : 0;
    },
    [itemPositionById, viewportIds],
  );

  usePreventScrolledListShift(
    viewportIds ?? EMPTY_ARRAY,
    itemPositionById,
    isPortrait,
    containerRef,
    hasUserScrolledRef,
    scrollContainerSelector,
  );

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const shouldSetExplicitHeight = !isLandscape || Boolean(scrollContainerSelector);
    setExtraStyles(container, { height: shouldSetExplicitHeight ? `${currentContainerHeight + TOP_SPACE}rem` : '' });
  }, [isLandscape, currentContainerHeight, scrollContainerSelector]);

  // Requests the history when the UI shows a spinner instead of the list, and keeps requesting it
  // on an interval while every loaded activity is hidden, since each page can turn out to be
  // entirely hidden. A failed request stops the interval: the list says so and offers a retry,
  // and requesting the same failing history every ten seconds would both cost the user traffic
  // and flip the message back to the spinner on every attempt. A list with `limit` has no infinite
  // scroll, so it keeps requesting the history the same way until it has `limit` activities.
  useEffect(() => {
    if (hasLoadError || isHistoryEndReached) {
      return undefined;
    }

    if (
      listItemIds
      && (limit === undefined || listItemIds.filter((id) => !id.startsWith(DATE_ID_PREFIX)).length >= limit)
    ) {
      return undefined;
    }

    loadMore();
    const intervalId = window.setInterval(loadMore, LOAD_RETRY_INTERVAL);

    return () => window.clearInterval(intervalId);
  }, [tokenId, allActivityIds, listItemIds, isHistoryEndReached, hasLoadError, limit, loadMore]);

  // Reset scroll and scroll tracking when the tab becomes inactive
  useEffect(() => {
    if (!isActive && !isLandscape) {
      resetScroll?.();
      hasUserScrolledRef.current = false;
    }
  }, [isActive, isLandscape, resetScroll]);

  const handleScroll = useLastCallback((e: React.UIEvent<HTMLDivElement>) => {
    const listScrollTop = getListScrollTop(e.target as HTMLDivElement, containerRef.current!);

    hasUserScrolledRef.current = listScrollTop >= SCROLL_THRESHOLD;

    onScroll?.(e);
  });

  // `getMore` anchors the next slice at the edge row of the rendered slice and keeps only `FURTHER_SLICE` rows
  // on the screen side of it. By the time `InfiniteScroll` asks for more, a tall screen can already span more rows
  // than that, and the rows at the far end of the screen stay blank. Anchoring the slice at the row in the middle
  // of the screen keeps the whole screen inside the slice.
  const handleLoadMore = useLastCallback(({ direction }: { direction: LoadMoreDirection }) => {
    const list = containerRef.current!;
    const scrollContainer = resolvedScrollSelector ? list.closest<HTMLElement>(resolvedScrollSelector)! : list;
    const screenMiddle = (getListScrollTop(scrollContainer, list) + scrollContainer.clientHeight / 2) / REM;

    getMore!({ direction, offsetId: findListItemIdAtOffset(listItemIds!, itemPositionById, screenMiddle) });
  });

  const handleActivityClick = useLastCallback((id: string) => {
    showActivityInfo({ id });
  });

  if (!currentAccountId) {
    return undefined;
  }

  function renderDate(dateValue: number, isFirst?: boolean) {
    const formattedDate = formatHumanDay(lang, dateValue);
    const date = <div className={styles.date}>{formattedDate}</div>;

    if (!isFirst) {
      return date;
    }

    const dateWithLoader = (
      <div className={buildClassName(styles.date, styles.date_withLoadingDots)}>
        {formattedDate}
        <LoadingDots isActive isDoubled className={styles.loadingDots} />
      </div>
    );

    return (
      <Transition
        name="semiFade"
        activeKey={isUpdating ? 1 : 0}
        className={styles.dateContainer}
        slideClassName={styles.dateSlide}
      >
        {isUpdating ? dateWithLoader : date}
      </Transition>
    );
  }

  function renderHistory() {
    if (!viewportIds) return undefined;

    const isMultichainAccount = isKeyCountGreater(accountChains, 1);

    return viewportIds.map((itemId, index) => {
      const topOffset = itemPositionById[itemId]?.top ?? 0;
      let itemContent: TeactNode;

      if (itemId.startsWith(DATE_ID_PREFIX)) {
        itemContent = renderDate(
          Number(itemId.slice(DATE_ID_PREFIX.length)),
          itemId === firstListItemId,
        );
      } else {
        const activity = byId?.[itemId];
        if (!activity) return undefined;

        const isActivityActive = activity.id === currentActivityId;
        const isLastInDay = index === viewportIds.length - 1 || viewportIds[index + 1].startsWith(DATE_ID_PREFIX);

        itemContent = (
          <Activity
            activity={activity}
            isLast={isLastInDay}
            isActive={isActivityActive}
            tokensByTokenId={tokensByTokenId}
            swapTokensByTokenId={swapTokensByTokenId}
            isFuturesEnabled={isFuturesEnabled}
            addonTransferData={addonTransferData}
            appTheme={appTheme}
            isSensitiveDataHidden={isSensitiveDataHidden}
            nftsByAddress={nftsByAddress}
            currentAccountId={currentAccountId}
            stakingStateByPool={stakingStateByPool}
            savedAddresses={savedAddresses}
            withChainIcon={isMultichainAccount}
            accounts={accounts}
            baseCurrency={baseCurrency}
            currencyRates={currencyRates}
            onClick={handleActivityClick}
          />
        );
      }

      return (
        <ActivityListItem key={getListItemKey(itemId)} topOffset={topOffset} withAnimation={shouldUseAnimations}>
          {itemContent}
        </ActivityListItem>
      );
    });
  }

  if (listItemIds === undefined) {
    // A request that failed is not one that is still running, and showing the spinner for both
    // leaves the pane loading forever whenever the history cannot be loaded at all
    if (hasLoadError) {
      return (
        <div className={styles.emptyList}>
          <AnimatedIconWithPreview
            play={isActive}
            tgsUrl={ANIMATED_STICKERS_PATHS.noData}
            previewUrl={ANIMATED_STICKERS_PATHS.noDataPreview}
            size={ANIMATED_STICKER_BIG_SIZE_PX}
            className={styles.sticker}
            noLoop={false}
            nonInteractive
          />
          <p className={styles.emptyListTitle}>{lang('Activity Failed to Load')}</p>
          <Button isSmall isText className={styles.emptyListButton} onClick={loadMore}>
            {lang('Try Again')}
          </Button>
        </div>
      );
    }

    return (
      <div className={styles.loadingGroup}>
        <ActivitiesSkeleton />
      </div>
    );
  }

  if (!listItemIds.length) {
    if (!tokenId) {
      return (
        <div className={buildClassName(isLandscape && styles.greeting)}>
          <NewWalletGreeting
            isActive={isActive}
            mode={isLandscape ? 'emptyList' : 'panel'}
          />
        </div>
      );
    } else {
      return (
        <div className={styles.emptyList}>
          <AnimatedIconWithPreview
            play={isActive}
            tgsUrl={ANIMATED_STICKERS_PATHS.noData}
            previewUrl={ANIMATED_STICKERS_PATHS.noDataPreview}
            size={ANIMATED_STICKER_BIG_SIZE_PX}
            className={styles.sticker}
            noLoop={false}
            nonInteractive
          />
          <p className={styles.emptyListTitle}>{lang('No Activity')}</p>
        </div>
      );
    }
  }

  return (
    <InfiniteScroll
      ref={containerRef}
      className={buildClassName(
        'custom-scroll',
        styles.listGroup,
        scrollContainerSelector && styles.listGroupExternalScroll,
      )}
      scrollContainerClosest={resolvedScrollSelector}
      items={viewportIds}
      preloadBackwards={FURTHER_SLICE}
      withAbsolutePositioning
      maxHeight={`${currentContainerHeight}rem`}
      onLoadMore={limit === undefined ? handleLoadMore : undefined}
      onScroll={handleScroll}
    >
      {renderHistory()}
    </InfiniteScroll>
  );
}

export default memo(
  withGlobal<OwnProps>(
    (global, { isWidget }): StateProps => {
      const currentAccountId = selectCurrentAccountId(global)!;
      const accountState = selectCurrentAccountState(global);
      const accountSettings = selectCurrentAccountSettings(global);
      const tokenId = isWidget ? undefined : accountState?.currentTokenId;
      const stakingStateByPool = selectAccountStakingStatesByPool(global, currentAccountId);
      const { activities } = accountState || {};
      const { byId } = activities || {};
      const { byAddress } = accountState?.nfts || {};
      const accounts = selectAccounts(global);
      const isHistoryEndReached = selectIsHistoryEndReached(global, currentAccountId, tokenId);
      const hasLoadError = selectHasActivityHistoryError(global, currentAccountId, tokenId);
      const allActivityIds = selectActivityHistoryIds(global, currentAccountId, tokenId);

      return {
        accountChains: selectAccount(global, currentAccountId)?.byChain,
        currentAccountId,
        tokenId,
        byId,
        allActivityIds,
        tokensByTokenId: global.tokenInfo.byTokenId,
        swapTokensByTokenId: global.swapTokenInfo?.byTokenId,
        areTinyTransfersHidden: global.settings.areTinyTransfersHidden,
        areUnverifiedNftsHidden: global.settings.areUnverifiedNftsHidden,
        savedAddresses: accountState?.savedAddresses,
        isHistoryEndReached,
        hasLoadError,
        currentActivityId: accountState?.currentActivityId,
        activityIdReplacements: activities?.activityIdReplacements,
        alwaysShownItemIds: accountSettings?.alwaysShownItemIds,
        theme: global.settings.theme,
        baseCurrency: global.settings.baseCurrency,
        currencyRates: global.currencyRates,
        stakingStateByPool,
        isFuturesEnabled: global.isFuturesEnabled,
        addonTransferData: getUiAddon()?.activity?.selectTransferData(global),
        isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
        nftsByAddress: byAddress,
        blacklistedNftAddresses: accountState?.blacklistedNftAddresses,
        whitelistedNftAddresses: accountState?.whitelistedNftAddresses,
        accounts,
      };
    },
    (global, { isWidget }, stickToFirst) => {
      const accountState = selectCurrentAccountState(global);

      return stickToFirst((
        isWidget
        // The token screen shows activities no matter which wallet tab is open
        || Boolean(accountState?.currentTokenId)
        || accountState?.activeContentTab === ContentTab.Activity
      ) && selectCurrentAccountId(global));
    },
  )(Activities),
);

function filterActivityIds(
  allActivityIds: readonly string[],
  byId: Record<string, ApiActivity>,
  tokenId: string | undefined,
  tokensByTokenId: Record<string, ApiTokenWithPrice>,
  areTinyTransfersHidden?: boolean,
  alwaysShownItemIds?: string[],
  blacklistedNftAddresses?: string[],
  whitelistedNftAddresses?: string[],
  areUnverifiedNftsHidden?: boolean,
) {
  return allActivityIds.filter((id) => {
    const activity = byId?.[id];
    if (!activity) return false;

    if (activity?.shouldHide) return false;

    if (activity?.kind === 'swap') {
      return !tokenId || activity.from === tokenId || activity.to === tokenId;
    } else {
      return activity?.tokenId
        && (!tokenId || activity.tokenId === tokenId)
        && (
          !areTinyTransfersHidden
          || (tokenId && tokensByTokenId[activity.tokenId]?.priceUsd === 0)
          || !getIsTinyOrScamTransaction(activity, tokensByTokenId[activity.tokenId])
          || alwaysShownItemIds?.includes(activity.tokenId)
        )
        && !getIsHiddenNftActivity(
          activity, blacklistedNftAddresses, whitelistedNftAddresses, areUnverifiedNftsHidden,
        )
        && !getIsTransactionWithPoisoning(activity);
    }
  });
}

function addDatesToActivityIds(activityIds: readonly string[], byId: Record<string, ApiActivity> = {}) {
  let lastActivityDayStart = Infinity;
  const listItemIds: string[] = [];

  // Mix-in the date headers to the list of activity ids
  for (const activityId of activityIds) {
    const activityDayStart = getDayStartAt(byId[activityId].timestamp);

    // The clause is not `activityDayStart !== lastActivityDayStart`, because the days can go backwards, which will
    // cause duplicated date Teact keys. The days can go backwards because the pending activities are on the top
    // regardless of their timestamp.
    const isNewDay = activityDayStart < lastActivityDayStart;

    if (isNewDay) {
      lastActivityDayStart = activityDayStart;
      listItemIds.push(`${DATE_ID_PREFIX}${activityDayStart}`);
    }
    listItemIds.push(activityId);
  }

  return listItemIds;
}

// The scroll container can hold content above the list (the token summary), so the scroll counts from the list top
function getListScrollTop(scrollContainer: HTMLElement, list: HTMLElement) {
  return scrollContainer === list
    ? scrollContainer.scrollTop
    : scrollContainer.getBoundingClientRect().top - list.getBoundingClientRect().top;
}

/** Returns the id of the row that covers `offset` (in rem), clamped to the first and the last row */
export function findListItemIdAtOffset(
  listItemIds: readonly string[],
  itemPositionById: Record<string, ItemPosition>,
  offset: number,
) {
  const nextIndex = listItemIds.findIndex((itemId) => itemPositionById[itemId].top > offset);

  return listItemIds[nextIndex === -1 ? listItemIds.length - 1 : Math.max(0, nextIndex - 1)];
}

/**
 * Pending activity ids may change. If the ids are used as the list keys, excessive blinking animations occur.
 * This hook creates stable keys for the list items, which prevents the excessive animations.
 */
function useListItemKeys(
  viewportIds: readonly string[],
  activityIdReplacements: Record<string, string> | undefined,
) {
  const keyByIdRef = useRef<Record<string, string>>();
  keyByIdRef.current ??= {};

  useSyncEffectWithPrevDeps(() => {
    const keyById = keyByIdRef.current!;
    const oldIdByNewId = new Map<string, string>();
    for (const [oldId, newId] of Object.entries(activityIdReplacements ?? {})) {
      oldIdByNewId.set(newId, oldId);
    }

    for (const itemId of viewportIds) {
      if (keyById[itemId]) continue;

      let oldId = oldIdByNewId.get(itemId);
      const visitedIds = new Set<string>();
      while (oldId && !visitedIds.has(oldId)) {
        if (keyById[oldId]) {
          keyById[itemId] = keyById[oldId];
          break;
        }
        visitedIds.add(oldId);
        oldId = oldIdByNewId.get(oldId);
      }

      keyById[itemId] ??= generateUniqueId();
    }

    // Clean the memory
    const newActivityIds = new Set(viewportIds);
    for (const itemId of Object.keys(keyById)) {
      if (!newActivityIds.has(itemId)) {
        delete keyById[itemId];
      }
    }
  }, [viewportIds, activityIdReplacements]);

  return useLastCallback((itemId: string) => keyByIdRef.current?.[itemId] ?? itemId);
}

/**
 * In order to make the list look stationary after it has been scrolled, this hook compensates the scroll position when
 * new items are added and user scrolled content.
 */
function usePreventScrolledListShift(
  viewportIds: readonly string[],
  itemPositionById: Record<string, ItemPosition>,
  isPortrait: boolean,
  containerRef: React.RefObject<HTMLDivElement | undefined>,
  hasUserScrolledRef: React.RefObject<boolean>,
  scrollContainerSelector: string | undefined,
) {
  useLayoutEffectWithPrevDeps(([prevItemPositionById]) => {
    const container = scrollContainerSelector
      ? containerRef.current?.closest<HTMLElement>(scrollContainerSelector)
      : getScrollableContainer(containerRef.current, isPortrait);
    if (!hasUserScrolledRef.current || !container || !prevItemPositionById || !viewportIds.length) return;

    const anchorId = viewportIds[Math.floor(viewportIds.length / 2)];
    const prevTop = prevItemPositionById[anchorId]?.top;
    const nextTop = itemPositionById[anchorId]?.top;

    if (prevTop === undefined || nextTop === undefined || prevTop === nextTop) return;

    forceMeasure(() => {
      container.scrollBy({
        top: (nextTop - prevTop) * REM,
        behavior: 'instant',
      });
    });
  }, [itemPositionById, viewportIds, containerRef, hasUserScrolledRef, isPortrait, scrollContainerSelector]);
}

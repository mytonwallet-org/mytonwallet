import React, { memo, useMemo, useRef } from '../../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../../global';

import type {
  ApiBaseCurrency, ApiCurrencyRates, ApiStakingState, ApiTokenWithPrice, ApiVestingInfo,
} from '../../../../api/types';
import type { GlobalState, LoadMoreDirection, Theme, UserToken } from '../../../../global/types';
import { SettingsState } from '../../../../global/types';

import { ANIMATED_STICKER_SMALL_SIZE_PX } from '../../../../config';
import {
  selectAccountStakingStates,
  selectCurrentAccountId,
  selectCurrentAccountSettings,
  selectCurrentAccountState,
  selectCurrentAccountTokens,
  selectHasAccountAddresses,
  selectIsCurrentAccountReadOnly,
  selectIsMultichainAccount,
  selectIsStakingDisabled,
  selectIsSwapDisabled,
  selectMycoin,
} from '../../../../global/selectors';
import { getIsAccountContentTransitionActive } from '../../../../util/accountContentTransition';
import buildStyle from '../../../../util/buildStyle';
import { toDecimal } from '../../../../util/decimals';
import { buildCollectionByKey } from '../../../../util/iteratees';
import { MEMO_EMPTY_ARRAY } from '../../../../util/memo';
import { getIsActiveStakingState, getIsNewStakeAllowed, getStakingStateStatus } from '../../../../util/staking';
import { getTokenItemId } from '../../../../util/tokens';
import { getIsChainBadgeShown } from '../../../../util/tokens';
import { REM } from '../../../../util/windowEnvironment';
import { ANIMATED_STICKERS_PATHS } from '../../../ui/helpers/animatedAssets';
import { getScrollContainerClosestSelector } from '../../helpers/scrollableContainer';

import useAppTheme from '../../../../hooks/useAppTheme';
import useCurrentOrPrev from '../../../../hooks/useCurrentOrPrev';
import { useDeviceScreen } from '../../../../hooks/useDeviceScreen';
import useInfiniteScroll from '../../../../hooks/useInfiniteScroll';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';
import usePrevious2 from '../../../../hooks/usePrevious2';
import useTokensWithStaking from '../../../../hooks/useTokensWithStaking';
import useVesting from '../../../../hooks/useVesting';

import InfiniteScroll from '../../../ui/InfiniteScroll';
import Spinner from '../../../ui/Spinner';
import { TokensSkeleton } from '../../MainSkeleton';
import EmptyListPlaceholder from './EmptyListPlaceholder';
import { OVERVIEW_CELL_BODY_CLASS } from './OverviewCell';
import Token from './Token';
import TokenListItem from './TokenListItem';

import styles from './Assets.module.scss';

type OwnProps = {
  isActive?: boolean;
  isWidget?: boolean;
  limit?: number;
  onTokenClick: (tokenId: string) => void;
  onStakedTokenClick: (stakingId?: string) => void;
  onScroll?: (e: React.UIEvent<HTMLDivElement>) => void;
};

interface StateProps {
  tokens?: UserToken[];
  swapTokenInfoById: GlobalState['swapTokenInfo']['byTokenId'];
  vesting?: ApiVestingInfo[];
  isInvestorViewEnabled?: boolean;
  tokenChangeThreshold: number;
  currentTokenId?: string;
  baseCurrency: ApiBaseCurrency;
  theme: Theme;
  mycoin?: ApiTokenWithPrice;
  isSensitiveDataHidden?: true;
  areTokenNamesLocalized?: boolean;
  states?: ApiStakingState[];
  isViewMode?: boolean;
  isSwapDisabled?: boolean;
  isMultichainAccount: boolean;
  hasAddresses: boolean;
  areChainBadgesShown?: boolean;
  isStakingDisabled?: boolean;
  pinnedItemIds?: string[];
  alwaysHiddenItemIds?: string[];
  currencyRates?: ApiCurrencyRates;
}

const TOKEN_HEIGHT_REM = 4;

function Assets({
  isActive,
  tokens,
  swapTokenInfoById,
  vesting,
  isInvestorViewEnabled,
  tokenChangeThreshold,
  isWidget,
  limit,
  currentTokenId,
  baseCurrency,
  mycoin,
  isSensitiveDataHidden,
  areTokenNamesLocalized,
  theme,
  states,
  isMultichainAccount,
  hasAddresses,
  areChainBadgesShown,
  isViewMode,
  isSwapDisabled,
  isStakingDisabled,
  pinnedItemIds = MEMO_EMPTY_ARRAY,
  alwaysHiddenItemIds = MEMO_EMPTY_ARRAY,
  currencyRates,
  onTokenClick,
  onStakedTokenClick,
  onScroll,
}: OwnProps & StateProps) {
  const lang = useLang();
  const { openSettingsWithState } = getActions();

  const renderedTokens = useCurrentOrPrev(tokens, true);
  const renderedMycoin = useCurrentOrPrev(mycoin, true);

  const userMycoin = useMemo(() => {
    if (!renderedTokens || !renderedMycoin) return undefined;

    return renderedTokens.find(({ tokenId }) => tokenId === renderedMycoin.tokenId);
  }, [renderedMycoin, renderedTokens]);

  const { isLandscape, isPortrait } = useDeviceScreen();
  const appTheme = useAppTheme(theme);

  const activeStates = useMemo(() => states?.filter(getIsActiveStakingState) ?? [], [states]);

  // Set of BASE token tokenIds that have active staking.
  // Used to prevent showing staking info (APY, etc.) on base tokens when a separate staking token exists.
  const stakedTokenIds = useMemo(() => {
    return new Set(activeStates.map((state) => state.tokenId));
  }, [activeStates]);

  const allTokensWithStaked = useTokensWithStaking({
    tokens: renderedTokens,
    states,
    baseCurrency,
    currencyRates,
    pinnedItemIds,
    alwaysHiddenItemIds,
  });

  const {
    ref: vestingTokenRef,
    shouldRender: shouldRenderVestingToken,
    amount: vestingAmount,
    vestingStatus,
    unfreezeEndDate,
    onVestingTokenClick,
  } = useVesting({ vesting, userMycoin });

  const tokenIds = useMemo(() => {
    const itemIds = allTokensWithStaked
      ?.filter(({ isDisabled }) => !isDisabled)
      .map(getTokenItemId);

    return limit === undefined ? itemIds : itemIds?.slice(0, limit - (shouldRenderVestingToken ? 1 : 0));
  }, [allTokensWithStaked, limit, shouldRenderVestingToken]);
  const [viewportTokenIds, getMore] = useInfiniteScroll({
    listIds: tokenIds,
    isActive,
    withResetOnInactive: isPortrait,
  });

  const viewportIndex = useMemo(() => {
    if (!viewportTokenIds) return -1;
    const baseIndex = tokenIds!.indexOf(viewportTokenIds[0]);
    return shouldRenderVestingToken ? baseIndex + 1 : baseIndex;
  }, [shouldRenderVestingToken, tokenIds, viewportTokenIds]);

  // Smart jump for widget mode: when `InfiniteScroll` asks to load more after a fast scroll
  // that left the viewport far outside the rendered window, recenter the slice around the
  // current scroll position in a single hop instead of shifting by `listSlice` per cycle
  const widgetContainerRef = useRef<HTMLDivElement>();
  const handleWidgetGetMore = useLastCallback((args: { direction: LoadMoreDirection }) => {
    if (!getMore || !tokenIds?.length) return;

    const scrollContainer = widgetContainerRef.current
      ?.closest<HTMLDivElement>(`.${OVERVIEW_CELL_BODY_CLASS}`);
    if (!scrollContainer) {
      getMore(args);
      return;
    }

    const itemHeightPx = TOKEN_HEIGHT_REM * REM;
    const vestingOffsetPx = shouldRenderVestingToken ? itemHeightPx : 0;
    const visibleCenterPx = scrollContainer.scrollTop + scrollContainer.offsetHeight / 2;
    const targetIndex = Math.max(
      0,
      Math.min(tokenIds.length - 1, Math.floor((visibleCenterPx - vestingOffsetPx) / itemHeightPx)),
    );
    getMore({ direction: args.direction, offsetId: tokenIds[targetIndex] });
  });
  const tokensByTokenId = useMemo(() => (
    allTokensWithStaked ? Object.fromEntries(
      allTokensWithStaked.map((token) => [getTokenItemId(token), token]),
    ) : undefined
  ), [allTokensWithStaked]);

  // The outgoing account already fades over this list. A second row-by-row fade
  // would expose an empty list underneath, producing a dip during the crossfade.
  const shouldUseAnimations = Boolean(isActive && allTokensWithStaked && !getIsAccountContentTransitionActive());

  // Size the container to the rendered window (viewportIndex already includes the vesting row),
  // not the full token list. Avoids a ~8000rem spacer for wallets with thousands of tokens that
  // wrecks scrollbar precision; the height grows progressively as `useInfiniteScroll` advances.
  const currentContainerHeight = useMemo(() => {
    const visibleCount = viewportTokenIds?.length ?? 0;
    const renderedRows = visibleCount > 0
      ? viewportIndex + visibleCount
      : (shouldRenderVestingToken ? 1 : 0);
    return renderedRows > 0 ? renderedRows * TOKEN_HEIGHT_REM : undefined;
  }, [viewportIndex, viewportTokenIds?.length, shouldRenderVestingToken]);

  const handleOpenTokenSettings = useLastCallback(() => {
    openSettingsWithState({ state: SettingsState.Assets });
  });

  const handleTokenClick = useLastCallback((tokenId: string) => {
    const token = tokensByTokenId?.[tokenId];
    if (token?.isStaking) {
      onStakedTokenClick(token.stakingId);
    } else {
      onTokenClick(tokenId);
    }
  });

  const stateByTokenId = useMemo(() => {
    return buildCollectionByKey(states ?? [], 'tokenId');
  }, [states]);

  const stakingStateById = useMemo(() => {
    return buildCollectionByKey(activeStates, 'id');
  }, [activeStates]);

  const pinnedItemIdsSet = useMemo(() => {
    return new Set(pinnedItemIds);
  }, [pinnedItemIds]);

  const prevPinnedItemIds = usePrevious2(pinnedItemIds);
  const prevTokenIds = usePrevious2(tokenIds);

  // Detect which token was just pinned/unpinned
  const pinToggledTokenId = useMemo(() => {
    if (!prevPinnedItemIds || prevPinnedItemIds === pinnedItemIds) return undefined;

    const prevSet = new Set(prevPinnedItemIds);
    const currentSet = new Set(pinnedItemIds);

    // Find added tokenId (pinned)
    for (const tokenId of currentSet) {
      if (!prevSet.has(tokenId)) return tokenId;
    }

    // Find removed tokenId (unpinned)
    for (const tokenId of prevSet) {
      if (!currentSet.has(tokenId)) return tokenId;
    }

    return undefined;
  }, [prevPinnedItemIds, pinnedItemIds]);

  // Check if pin-toggled token stayed in the same position. Positions are counted among the shown tokens,
  // since hidden ones sorted before the token take no place in the list.
  const isPinAnimatable = useMemo(() => {
    if (!pinToggledTokenId || !prevTokenIds || !tokenIds) return false;

    const prevIndex = prevTokenIds.indexOf(pinToggledTokenId);
    const currentIndex = tokenIds.indexOf(pinToggledTokenId);

    return prevIndex === currentIndex && prevIndex !== -1;
  }, [pinToggledTokenId, prevTokenIds, tokenIds]);

  function renderVestingToken() {
    return (
      <TokenListItem
        key="vesting"
        topOffset={0}
        withAnimation={shouldUseAnimations}
      >
        <Token
          ref={vestingTokenRef}
          token={userMycoin!}
          vestingStatus={vestingStatus}
          unfreezeEndDate={unfreezeEndDate}
          amount={vestingAmount}
          isInvestorView={isInvestorViewEnabled}
          changeThreshold={tokenChangeThreshold}
          baseCurrency={baseCurrency}
          appTheme={appTheme}
          isSensitiveDataHidden={isSensitiveDataHidden}
          areTokenNamesLocalized={areTokenNamesLocalized}
          tokenClassName={isWidget ? styles.tokenInWidget : undefined}
          onClick={onVestingTokenClick}
        />
      </TokenListItem>
    );
  }

  function renderToken(token: UserToken, indexInViewport: number) {
    const topOffset = (viewportIndex + indexInViewport) * TOKEN_HEIGHT_REM;

    const { stakingId, isStaking, tokenId, amount, decimals } = token;
    const stakingState = stakingId ? stakingStateById[stakingId] : undefined;

    // For staking tokens use their state, for base tokens use state only if not staked
    const baseTokenState = !isStaking && !stakedTokenIds.has(tokenId)
      ? stateByTokenId[tokenId]
      : undefined;

    const stakingStatus = stakingState ? getStakingStateStatus(stakingState) : undefined;
    const isStakingAvailable = Boolean(baseTokenState && !isStakingDisabled && getIsNewStakeAllowed(tokenId));
    const yieldSource = stakingState || (isStakingAvailable ? baseTokenState : undefined);
    const { annualYield, yieldType } = yieldSource || {};
    const withChainIcon = isMultichainAccount && getIsChainBadgeShown(token, areChainBadgesShown, Boolean(annualYield));
    const isSwapAvailable = Boolean(swapTokenInfoById[tokenId]);
    const isPinned = pinnedItemIdsSet.has(getTokenItemId(token));
    const amountDecimal = isStaking ? toDecimal(amount, decimals) : undefined;
    const isPinToggled = getTokenItemId(token) === pinToggledTokenId;
    const withPinTransition = isPinToggled && isPinAnimatable;

    return (
      <TokenListItem
        key={getTokenItemId(token)}
        topOffset={topOffset}
        withAnimation={shouldUseAnimations}
        shouldFadeInPlace={isPinToggled}
      >
        <Token
          token={token}
          stakingStatus={stakingStatus}
          stakingState={stakingState}
          annualYield={annualYield}
          yieldType={yieldType}
          amount={amountDecimal}
          isInvestorView={isInvestorViewEnabled}
          changeThreshold={tokenChangeThreshold}
          isActive={token.tokenId === currentTokenId}
          baseCurrency={baseCurrency}
          withChainIcon={withChainIcon}
          appTheme={appTheme}
          isSensitiveDataHidden={isSensitiveDataHidden}
          areTokenNamesLocalized={areTokenNamesLocalized}
          withContextMenu
          tokenClassName={isWidget ? styles.tokenInWidget : undefined}
          isViewMode={isViewMode}
          isStakingAvailable={isStakingAvailable}
          isSwapDisabled={isSwapDisabled || !isSwapAvailable}
          isPinned={isPinned}
          withPinTransition={withPinTransition}
          onClick={handleTokenClick}
        />
      </TokenListItem>
    );
  }

  const isEmpty = !shouldRenderVestingToken && !tokenIds?.length;

  if (isEmpty) {
    if (!renderedTokens) return <TokensSkeleton />;

    return (
      <EmptyListPlaceholder
        stickerTgsUrl={isWidget ? undefined : ANIMATED_STICKERS_PATHS.noData}
        stickerPreviewUrl={isWidget ? undefined : ANIMATED_STICKERS_PATHS.noDataPreview}
        stickerSize={isWidget ? undefined : ANIMATED_STICKER_SMALL_SIZE_PX}
        title={lang('No tokens yet')}
        description={lang('$no_tokens_description')}
        actionText={hasAddresses ? lang('Add Tokens') : undefined}
        className="content-centered"
        onActionClick={handleOpenTokenSettings}
      />
    );
  }

  if (isWidget) {
    const widgetStyle = currentContainerHeight ? `height: ${currentContainerHeight}rem` : undefined;

    return (
      <InfiniteScroll
        ref={widgetContainerRef}
        className={styles.compactWrapper}
        scrollContainerClosest={`.${OVERVIEW_CELL_BODY_CLASS}`}
        items={viewportTokenIds}
        itemSelector=".token-list-item"
        withAbsolutePositioning
        maxHeight={currentContainerHeight === undefined ? undefined : `${currentContainerHeight}rem`}
        style={widgetStyle}
        onLoadMore={handleWidgetGetMore}
      >
        {shouldRenderVestingToken && renderVestingToken()}
        {viewportTokenIds?.map((tokenId, i) => renderToken(tokensByTokenId![tokenId], i))}
      </InfiniteScroll>
    );
  }

  const style = buildStyle(
    Boolean(currentContainerHeight && !isLandscape) && `height: ${currentContainerHeight}rem`,
  );

  return (
    <InfiniteScroll
      className={styles.wrapper}
      scrollContainerClosest={getScrollContainerClosestSelector(isActive, isPortrait)}
      items={viewportTokenIds}
      itemSelector=".token-list-item"
      withAbsolutePositioning={Boolean(viewportTokenIds)}
      maxHeight={currentContainerHeight === undefined ? undefined : `${currentContainerHeight}rem`}
      style={style}
      onLoadMore={getMore}
      onScroll={onScroll}
    >
      {!renderedTokens && (
        <div key="loading" className={styles.emptyList}>
          <Spinner />
        </div>
      )}
      {shouldRenderVestingToken && renderVestingToken()}
      {viewportTokenIds?.map((tokenId, i) => renderToken(tokensByTokenId![tokenId], i))}
    </InfiniteScroll>
  );
}

export default memo(
  withGlobal<OwnProps>(
    (global): StateProps => {
      const currentAccountId = selectCurrentAccountId(global)!;
      const tokens = selectCurrentAccountTokens(global);
      const accountState = selectCurrentAccountState(global);
      const accountSettings = selectCurrentAccountSettings(global);
      const {
        isInvestorViewEnabled, tokenChangeThreshold, areTokenNamesLocalized, areChainBadgesShown,
      } = global.settings;

      const states = selectAccountStakingStates(global, currentAccountId);
      const isViewMode = selectIsCurrentAccountReadOnly(global);

      return {
        tokens,
        swapTokenInfoById: global.swapTokenInfo.byTokenId,
        vesting: accountState?.vesting?.info,
        isInvestorViewEnabled,
        tokenChangeThreshold,
        currentTokenId: accountState?.currentTokenId,
        baseCurrency: global.settings.baseCurrency,
        mycoin: selectMycoin(global),
        isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
        areTokenNamesLocalized,
        theme: global.settings.theme,
        states,
        isMultichainAccount: selectIsMultichainAccount(global, currentAccountId),
        hasAddresses: selectHasAccountAddresses(global, currentAccountId),
        areChainBadgesShown,
        isViewMode,
        isSwapDisabled: selectIsSwapDisabled(global),
        isStakingDisabled: selectIsStakingDisabled(global),
        pinnedItemIds: accountSettings?.pinnedItemIds,
        alwaysHiddenItemIds: accountSettings?.alwaysHiddenItemIds,
        currencyRates: global.currencyRates,
      };
    },
    (global, _, stickToFirst) => stickToFirst(selectCurrentAccountId(global)),
  )(Assets),
);

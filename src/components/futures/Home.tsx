import type { TeactNode } from '../../lib/teact/teact';
import React, {
  memo, useEffect, useLayoutEffect, useMemo, useRef,
} from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiPerpsMarketAsset, ApiPerpsMarketSection } from '../../api/types';
import type { PerpsAccountSnapshot, PerpsCurrency } from '../../global/types';
import type { StatusRowData } from '../common/StatusRow';

import { APP_NAME } from '../../config';
import { requestForcedReflow } from '../../lib/fasterdom/fasterdom';
import { PERPS_ONBOARDING_BANNER_ID } from '../../global/helpers/perps';
import {
  getIsPerpsWalletSwitchReason,
  isPerpsSnapshotStale,
  selectCurrentAccountId,
  selectCurrentAccountPerps,
  selectIsCurrentAccountViewMode,
  selectIsPerpsMarketStale,
  selectIsPerpsOnboardingExpected,
  selectPerpsCurrency,
  selectPerpsMarketAssetsById,
  selectPerpsRegionBlockReason,
  selectPerpsUnavailableReason,
  selectShouldShowPerpsOnboarding,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { animateContentShift, animateShift } from '../../util/layoutChangeAnimation';
import { buildPerpsSections, POSITIONS_PREVIEW_LIMIT, POSITIONS_SECTION_ID } from './helpers/buildPerpsSections';

import { useDeviceScreen } from '../../hooks/useDeviceScreen';
import useFlag from '../../hooks/useFlag';
import useHeightChange from '../../hooks/useHeightChange';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useShowTransition from '../../hooks/useShowTransition';
import useCataloguePositions from './hooks/useCataloguePositions';
import usePerpsDataOutdated from './hooks/usePerpsDataOutdated';
import usePerpsStaleness from './hooks/usePerpsStaleness';

import OperationBanners from '../common/OperationBanners';
import StatusRow from '../common/StatusRow';
import Section from '../market/Section';
import ShowcaseSkeleton from '../market/ShowcaseSkeleton';
import TradeNotice from '../swap/TradeNotice';
import Skeleton from '../ui/Skeleton';
import AccountActivity from './activity/AccountActivity';
import DataStatusRow from './DataStatusRow';
import LoadError from './LoadError';
import PerpsBalanceRow from './positions/PerpsBalanceRow';
import PositionList from './positions/PositionList';
import PositionListSummary from './positions/PositionListSummary';
import { WalletStatusCard } from './StatusCard';
import Stories from './stories/Stories';

import marketStyles from '../market/Market.module.scss';
import futuresStyles from './Futures.module.scss';
import styles from './Home.module.scss';

import onboardingIllustrationUrl from '../../assets/futures/onboardingIllustration.webp';

const SCROLL_CONTAINER_SELECTOR = '.custom-scroll';
// Matches the transition of `.statusRow` in `Home.module.scss`
const STATUS_ROW_TRANSITION_DURATION = 200;
const STATUS_ROW_ROOM_SHIFT_DURATION = 250;

interface StateProps {
  accountId?: string;
  unavailableReason?: string;
  isViewOnly: boolean;
  assetsById?: Record<string, ApiPerpsMarketAsset>;
  marketSections?: ApiPerpsMarketSection[];
  isMarketLoadFailed?: true;
  isMarketStale: boolean;
  currency: PerpsCurrency;
  snapshot?: PerpsAccountSnapshot;
  isSnapshotLoadFailed?: true;
  shouldShowOnboarding: boolean;
  isOnboardingExpected: boolean;
  regionBlockReason?: ReturnType<typeof selectPerpsRegionBlockReason>;
}

function Home({
  accountId,
  unavailableReason,
  isViewOnly,
  assetsById,
  marketSections,
  isMarketLoadFailed,
  isMarketStale,
  currency,
  snapshot,
  isSnapshotLoadFailed,
  shouldShowOnboarding,
  isOnboardingExpected,
  regionBlockReason,
}: StateProps) {
  const {
    loadPerpsMarket, openFuturesMarket, openFuturesSection, dismissHomeBanner,
  } = getActions();

  const lang = useLang();
  const { isPortrait } = useDeviceScreen();
  const [areStoriesOpen, openStories, closeStories] = useFlag();

  const canRead = !unavailableReason;
  const walletStatusCard = getIsPerpsWalletSwitchReason(unavailableReason) ? (
    <WalletStatusCard
      isViewOnly={unavailableReason === 'PerpsRequiresOwnWallet'}
      className={isPortrait ? styles.unavailable : undefined}
    />
  ) : undefined;
  const isSnapshotOutdated = usePerpsDataOutdated(canRead && isSnapshotLoadFailed, snapshot?.timestamp);
  const isPositionsStale = usePerpsStaleness(canRead && isPerpsSnapshotStale(snapshot), Boolean(snapshot))
    || isSnapshotOutdated;
  const amountsClassName = buildClassName(futuresStyles.dimmable, isPositionsStale && futuresStyles.stale);
  const isCatalogueStale = usePerpsStaleness(isMarketStale, Boolean(marketSections));
  // The totals count every position, while the card lists only those the catalogue can open
  const cataloguePositions = useCataloguePositions(snapshot?.positions, assetsById);

  // The onboarding appears once the history loads, so it fades in rather than pops up
  const { ref: onboardingRef, shouldRender: shouldRenderOnboarding } = useShowTransition<HTMLElement>({
    isOpen: shouldShowOnboarding,
    noMountTransition: true,
    withShouldRender: true,
    className: 'slow',
  });

  const hasBannerBelowSummary = canRead && snapshot && !isViewOnly && !shouldRenderOnboarding
    && (snapshot.positions.length > 0 || snapshot.unavailableDexs.length > 0);

  const regionStatus = useMemo((): StatusRowData | undefined => regionBlockReason && {
    icon: 'lock',
    title: lang(regionBlockReason === 'PerpsRegionCloseOnly' ? '$perps_status_close_only' : '$perps_status_restricted'),
    tip: lang(regionBlockReason),
    isWarning: true,
  }, [lang, regionBlockReason]);

  // The showcase trims every section to its limit, while the "See All" screen lists all its markets
  const sections = useMemo(
    () => marketSections && buildPerpsSections(lang, marketSections, currency, isPortrait).map((section) => ({
      ...section,
      tokens: section.tokens.slice(0, section.visibleLimit),
    })),
    [currency, isPortrait, lang, marketSections],
  );

  const handleMarketClick = useLastCallback((assetId: string) => {
    openFuturesMarket({ assetId });
  });

  const handleShowAllClick = useLastCallback((sectionId: string) => {
    openFuturesSection({ sectionId });
  });

  const handleShowAllPositionsClick = useLastCallback(() => {
    openFuturesSection({ sectionId: POSITIONS_SECTION_ID });
  });

  const handleMarketRetry = useLastCallback(() => {
    loadPerpsMarket({ force: true });
  });

  const handleOnboardingClose = useLastCallback(() => {
    dismissHomeBanner({ accountId: accountId!, id: PERPS_ONBOARDING_BANNER_ID });
  });

  function renderOnboarding() {
    return (
      <section ref={onboardingRef} className={styles.onboarding}>
        <img src={onboardingIllustrationUrl} alt="" className={styles.onboardingIllustration} />
        <div className={styles.onboardingText}>
          {/* A plain value keeps the line break as text, so the stylesheet applies it only to the narrow banner */}
          <h2 className={styles.onboardingTitle}>{lang('PerpsOnboardingTitle', APP_NAME)}</h2>
          <p className={styles.onboardingDescription}>{lang('PerpsOnboardingDescription')}</p>
        </div>
        <button type="button" className={styles.onboardingButton} onClick={openStories}>
          {lang('PerpsOnboardingOpen')}
        </button>
        <button
          type="button"
          className={styles.onboardingClose}
          aria-label={lang('Close')}
          onClick={handleOnboardingClose}
        >
          <i className="icon-close" aria-hidden />
        </button>
      </section>
    );
  }

  function renderMarketDivider() {
    if (sections ? !sections.length : isMarketLoadFailed) return undefined;

    return <h2 className={styles.marketDivider}>{lang('Futures Market')}</h2>;
  }

  function renderBalance() {
    const balance = snapshot?.balanceWithdrawal?.balance ?? snapshot?.belowMinimumWithdrawalBalance;
    return balance && (
      <div className={futuresStyles.card}>
        <PerpsBalanceRow
          balance={balance}
          hasWithdrawal={Boolean(snapshot?.balanceWithdrawal)}
          isStale={isPositionsStale}
        />
      </div>
    );
  }

  // Futures need a mainnet account with an Arbitrum address, while the markets stay open to everyone
  function renderUnavailableNotice() {
    return unavailableReason && !walletStatusCard && (
      <TradeNotice message={lang(unavailableReason)} isInformational className={styles.unavailable} />
    );
  }

  function renderPositions() {
    if (unavailableReason) return walletStatusCard ?? (isPortrait ? renderUnavailableNotice() : undefined);

    // As on Android, a viewed wallet shows its card in place of the summary, and its positions under it
    if (isViewOnly) {
      return (
        <>
          <WalletStatusCard isViewOnly />
          {renderPositionList()}
          {renderBalance()}
        </>
      );
    }

    if (!snapshot) {
      if (isSnapshotLoadFailed) return renderStatusRow();

      // The placeholder takes the shape of what the snapshot is likely to show, so the block keeps its height
      return (
        <>
          {isOnboardingExpected
            ? <Skeleton className={styles.onboardingSkeleton} />
            : <PositionListSummary isLoading />}
          {renderStatusRow()}
        </>
      );
    }

    if (shouldRenderOnboarding) {
      return (
        <>
          {renderOnboarding()}
          {renderStatusRow()}
          {renderBalance()}
        </>
      );
    }

    // Without positions the summary shows only zeros, so the balance or the markets come first. A book that failed
    // to load may hold positions, and the summary tells that the totals are incomplete.
    const isIncomplete = snapshot.unavailableDexs.length > 0;
    if (!snapshot.positions.length && !isIncomplete) {
      return (
        <>
          {renderStatusRow()}
          {renderBalance()}
        </>
      );
    }

    return (
      <>
        <div className={amountsClassName}>
          <PositionListSummary
            totalEquity={snapshot.totalEquity}
            totalPnl={snapshot.totalPnl}
            totalReturnOnEquity={snapshot.totalReturnOnEquity}
            currency={currency}
            areTotalsRounded
            isIncomplete={isIncomplete}
          />
        </div>
        {hasBannerBelowSummary && renderOperationBanner(true)}
        {renderStatusRow()}
        {renderPositionList()}
        {renderBalance()}
      </>
    );
  }

  function renderStatusRow() {
    return (
      <StatusRowTransition>
        {isSnapshotOutdated
          ? <DataStatusRow savedAt={snapshot?.timestamp} />
          : regionStatus && <StatusRow status={regionStatus} />}
      </StatusRowTransition>
    );
  }

  function renderPositionList() {
    return Boolean(cataloguePositions?.length) && (
      <div className={futuresStyles.card}>
        <PositionList
          limit={POSITIONS_PREVIEW_LIMIT}
          isStale={isPositionsStale}
          onShowAllClick={handleShowAllPositionsClick}
        />
      </div>
    );
  }

  function renderCatalogue() {
    if (!sections) {
      return isMarketLoadFailed
        ? <LoadError onRetry={handleMarketRetry} />
        : <ShowcaseSkeleton />;
    }

    return (
      <>
        {sections.map((section) => (
          <Section
            key={section.id}
            section={section}
            showAllLabel={lang('See All')}
            isStale={isCatalogueStale}
            onTokenClick={handleMarketClick}
            onShowAllClick={handleShowAllClick}
          />
        ))}
      </>
    );
  }

  function renderOperationBanner(isInPositions?: boolean) {
    return (
      <ResizingBlock
        className={buildClassName(styles.operationBannerBlock, isInPositions && styles.operationBannerBlockInPositions)}
      >
        <OperationBanners isFutures className={styles.operationBanner} />
      </ResizingBlock>
    );
  }

  if (!isPortrait) {
    return (
      <div className={buildClassName(marketStyles.slideWrapper, futuresStyles.screen)}>
        <div className={buildClassName(marketStyles.slide, 'custom-scroll')} data-landscape-scroll-tab="futures">
          {canRead && !hasBannerBelowSummary && renderOperationBanner()}
          <ResizingBlock className={styles.positions}>
            {renderPositions()}
          </ResizingBlock>
          {renderMarketDivider()}
          <div className={styles.panel}>
            {renderUnavailableNotice()}
            {renderCatalogue()}
          </div>
          {canRead && <AccountActivity />}
        </div>
        <Stories isOpen={areStoriesOpen} onClose={closeStories} />
      </div>
    );
  }

  return (
    <div className={futuresStyles.screen}>
      <div className={buildClassName(futuresStyles.body, styles.body, 'custom-scroll')}>
        {canRead && !hasBannerBelowSummary && renderOperationBanner()}
        <ResizingBlock className={styles.positions}>
          {renderPositions()}
        </ResizingBlock>
        {renderMarketDivider()}
        <div className={styles.catalogue}>{renderCatalogue()}</div>
        {canRead && <AccountActivity />}
        <Stories isOpen={areStoriesOpen} onClose={closeStories} />
      </div>
    </div>
  );
}

export default memo(withGlobal((global): StateProps => {
  const accountPerps = selectCurrentAccountPerps(global);
  const isViewOnly = selectIsCurrentAccountViewMode(global);

  return {
    accountId: selectCurrentAccountId(global),
    unavailableReason: selectPerpsUnavailableReason(global),
    isViewOnly,
    assetsById: selectPerpsMarketAssetsById(global),
    marketSections: global.perps.market?.marketSections,
    isMarketLoadFailed: global.perps.isMarketLoadFailed,
    isMarketStale: selectIsPerpsMarketStale(global),
    currency: selectPerpsCurrency(global),
    snapshot: accountPerps?.snapshot,
    isSnapshotLoadFailed: accountPerps?.isSnapshotLoadFailed,
    // As on Android, a viewed wallet gets its card instead of the onboarding
    shouldShowOnboarding: !isViewOnly && selectShouldShowPerpsOnboarding(global),
    isOnboardingExpected: !isViewOnly && selectIsPerpsOnboardingExpected(global),
    regionBlockReason: selectPerpsRegionBlockReason(global, 'open'),
  };
})(Home));

// A separate component gets a new element after a rotation, so `useHeightChange` observes the block of the current layout
function ResizingBlock({ className, children }: { className: string; children: TeactNode }) {
  const ref = useRef<HTMLDivElement>();

  // The content below jumps to its new place and slides there from the old one
  const handleHeightChange = useLastCallback((prevHeight: number, nextHeight: number) => {
    for (let element = ref.current!.nextElementSibling; element; element = element.nextElementSibling) {
      animateContentShift(element as HTMLElement, SCROLL_CONTAINER_SELECTOR, prevHeight - nextHeight);
    }
  });

  useHeightChange(ref, handleHeightChange);

  return <div ref={ref} className={className}>{children}</div>;
}

function StatusRowTransition({ children }: { children?: TeactNode }) {
  const ref = useRef<HTMLDivElement>();
  const isOpen = Boolean(children);
  const renderedChildrenRef = useRef(children);
  if (isOpen) renderedChildrenRef.current = children;
  // Read when the row starts to close, while it is still in the DOM
  const closingRoomRef = useRef<{ next?: Element; size: number }>();
  const hasRenderedRef = useRef(false);

  const { shouldRender } = useShowTransition({
    ref,
    isOpen,
    withShouldRender: true,
    className: false,
    noMountTransition: true,
    closeDuration: STATUS_ROW_TRANSITION_DURATION,
  });

  useEffect(() => {
    if (isOpen || !ref.current) return;

    closingRoomRef.current = { next: ref.current.nextElementSibling ?? undefined, size: measureRoom(ref.current) };
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!hasRenderedRef.current) {
      hasRenderedRef.current = true;
      return;
    }

    if (!shouldRender) {
      const room = closingRoomRef.current;
      closingRoomRef.current = undefined;
      if (room) shiftFrom(room.next, room.size);
      return;
    }

    requestForcedReflow(() => {
      const element = ref.current;
      if (!element) return undefined;

      const size = measureRoom(element);

      return () => shiftFrom(element.nextElementSibling ?? undefined, -size);
    });
  }, [shouldRender]);

  if (!shouldRender) return undefined;

  return <div ref={ref} className={styles.statusRow}>{renderedChildrenRef.current}</div>;
}

function measureRoom(element: HTMLElement) {
  return element.offsetHeight + (parseFloat(getComputedStyle(element.parentElement!).rowGap) || 0);
}

function shiftFrom(first: Element | undefined, offset: number) {
  for (let element = first; element; element = element.nextElementSibling ?? undefined) {
    animateShift(element as HTMLElement, 0, offset, STATUS_ROW_ROOM_SHIFT_DURATION);
  }
}

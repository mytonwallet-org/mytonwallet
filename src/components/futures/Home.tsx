import type { TeactNode } from '../../lib/teact/teact';
import React, { memo, useMemo, useRef } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiPerpsMarketAsset, ApiPerpsMarketSection } from '../../api/types';
import type { PerpsAccountSnapshot, PerpsCurrency } from '../../global/types';
import type { StatusRowData } from '../common/StatusRow';

import { APP_NAME } from '../../config';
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
import { animateContentShift } from '../../util/layoutChangeAnimation';
import { buildPerpsSections, POSITIONS_PREVIEW_LIMIT, POSITIONS_SECTION_ID } from './helpers/buildPerpsSections';

import { useDeviceScreen } from '../../hooks/useDeviceScreen';
import useFlag from '../../hooks/useFlag';
import useHeightChange from '../../hooks/useHeightChange';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useShowTransition from '../../hooks/useShowTransition';
import useCataloguePositions from './hooks/useCataloguePositions';
import usePerpsStaleness from './hooks/usePerpsStaleness';

import StatusRow from '../common/StatusRow';
import Section from '../market/Section';
import ShowcaseSkeleton from '../market/ShowcaseSkeleton';
import TradeNotice from '../swap/TradeNotice';
import Skeleton from '../ui/Skeleton';
import AccountActivity from './activity/AccountActivity';
import LoadError from './LoadError';
import OperationBanner from './OperationBanner';
import PerpsBalanceRow from './positions/PerpsBalanceRow';
import PositionList from './positions/PositionList';
import PositionListSummary from './positions/PositionListSummary';
import { DataStatusCard, WalletStatusCard } from './StatusCard';
import Stories from './stories/Stories';

import marketStyles from '../market/Market.module.scss';
import futuresStyles from './Futures.module.scss';
import styles from './Home.module.scss';

import onboardingIllustrationUrl from '../../assets/futures/onboardingIllustration.webp';

const SCROLL_CONTAINER_SELECTOR = '.custom-scroll';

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
  // An account without Futures waits for no snapshot, so its notice stays undimmed
  const isPositionsStale = usePerpsStaleness(canRead && isPerpsSnapshotStale(snapshot), Boolean(snapshot));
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

  // A viewed wallet has no summary, so its banners stay on top
  const hasBannerBelowSummary = canRead && snapshot && !isViewOnly && !shouldRenderOnboarding && !isPositionsStale
    && (snapshot.positions.length > 0 || snapshot.unavailableDexs.length > 0);

  const regionStatus = useMemo((): StatusRowData | undefined => regionBlockReason && {
    icon: 'globe',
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
        <PerpsBalanceRow balance={balance} hasWithdrawal={Boolean(snapshot?.balanceWithdrawal)} />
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
      if (isSnapshotLoadFailed) return renderRegionStatus();

      // The placeholder takes the shape of what the snapshot is likely to show, so the block keeps its height
      return (
        <>
          {isOnboardingExpected
            ? <Skeleton className={styles.onboardingSkeleton} />
            : <PositionListSummary isLoading />}
          {renderRegionStatus()}
        </>
      );
    }

    if (shouldRenderOnboarding) {
      return (
        <>
          {renderOnboarding()}
          {renderRegionStatus()}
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
          {renderRegionStatus()}
          {renderBalance()}
        </>
      );
    }

    return (
      <>
        <PositionListSummary
          totalEquity={snapshot.totalEquity}
          totalPnl={snapshot.totalPnl}
          totalReturnOnEquity={snapshot.totalReturnOnEquity}
          currency={currency}
          areTotalsRounded
          isIncomplete={isIncomplete}
        />
        {hasBannerBelowSummary && renderOperationBanner(true)}
        {renderRegionStatus()}
        {renderPositionList()}
        {renderBalance()}
      </>
    );
  }

  function renderRegionStatus() {
    return regionStatus && <StatusRow status={regionStatus} />;
  }

  function renderPositionList() {
    return Boolean(cataloguePositions?.length) && (
      <div className={futuresStyles.card}>
        <PositionList limit={POSITIONS_PREVIEW_LIMIT} onShowAllClick={handleShowAllPositionsClick} />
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
        {isSnapshotLoadFailed && <DataStatusCard className={styles.operationBanner} />}
        <OperationBanner className={styles.operationBanner} />
      </ResizingBlock>
    );
  }

  const positionsClassName = buildClassName(
    styles.positions, futuresStyles.dimmable, isPositionsStale && futuresStyles.stale,
  );
  const catalogueClassName = buildClassName(futuresStyles.dimmable, isCatalogueStale && futuresStyles.stale);

  if (!isPortrait) {
    return (
      <div className={buildClassName(marketStyles.slideWrapper, futuresStyles.screen)}>
        <div className={buildClassName(marketStyles.slide, 'custom-scroll')}>
          {canRead && !hasBannerBelowSummary && renderOperationBanner()}
          <ResizingBlock className={positionsClassName}>
            {renderPositions()}
          </ResizingBlock>
          {renderMarketDivider()}
          <div className={styles.panel}>
            {renderUnavailableNotice()}
            <div className={catalogueClassName}>{renderCatalogue()}</div>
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
        <ResizingBlock className={positionsClassName}>
          {renderPositions()}
        </ResizingBlock>
        {renderMarketDivider()}
        <div className={buildClassName(styles.catalogue, catalogueClassName)}>{renderCatalogue()}</div>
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

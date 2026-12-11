import React, { memo, useMemo, useRef } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiPerpsMarketAsset } from '../../api/types';
import type { PerpsCurrency } from '../../global/types';

import { requestMutation } from '../../lib/fasterdom/fasterdom';
import {
  getIsPerpsRegionReason,
  getIsPerpsWalletSwitchReason,
  isPerpsTradeDisabledBy,
  selectIsPerpsMarketStale,
  selectPerpsAssetDescription,
  selectPerpsCurrency,
  selectPerpsMarketAsset,
  selectPerpsTradeBlockReason,
} from '../../global/selectors';
import { buildPerpsToken } from './helpers/buildPerpsSections';
import { getPerpsAssetName, getPerpsErrorText } from './helpers/formatPerps';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import { useDeviceScreen } from '../../hooks/useDeviceScreen';
import useFlag from '../../hooks/useFlag';
import useHideBottomBar from '../../hooks/useHideBottomBar';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import usePerpsStaleness from './hooks/usePerpsStaleness';

import TradeNotice from '../swap/TradeNotice';
import ActionButton from './ActionButton';
import ActionTile from './ActionTile';
import MarketActivity from './activity/MarketActivity';
import Chart from './Chart';
import DataStatusRow from './DataStatusRow';
import PerpsInfo from './PerpsInfo';
import Screen from './Screen';
import { WalletStatusCard } from './StatusCard';
import Stories from './stories/Stories';

import styles from './Futures.module.scss';
import marketStyles from './MarketCard.module.scss';

interface OwnProps {
  assetId: string;
  isActive?: boolean;
  onBackClick: NoneToVoidFunction;
}

interface StateProps {
  asset?: ApiPerpsMarketAsset;
  description?: string;
  tradeBlockReason?: string;
  isMarketStale: boolean;
  currency: PerpsCurrency;
}

function MarketCard({
  assetId, isActive, asset, description, tradeBlockReason, isMarketStale, currency, onBackClick,
}: OwnProps & StateProps) {
  const { startPerpsTrade } = getActions();
  const lang = useLang();
  const { isPortrait } = useDeviceScreen();
  const onboardingRef = useRef<HTMLButtonElement>();
  const scrollTopRef = useRef(0);
  const [areStoriesOpen, openStories, closeStories] = useFlag();

  // A market that leaves the catalogue keeps its card until the user goes back
  const renderedAsset = useCurrentOrPrev(asset, true);
  const token = useMemo(() => renderedAsset && buildPerpsToken(renderedAsset), [renderedAsset]);
  const isTradingDisabled = !asset || isPerpsTradeDisabledBy(tradeBlockReason);
  const isWalletSwitchRequired = getIsPerpsWalletSwitchReason(tradeBlockReason);
  const regionLockReason = getIsPerpsRegionReason(tradeBlockReason)
    ? getPerpsErrorText(lang, tradeBlockReason)
    : undefined;
  const isStale = usePerpsStaleness(isMarketStale, Boolean(asset));
  const hasActions = Boolean(renderedAsset) && !isWalletSwitchRequired;

  useHideBottomBar(Boolean(isActive) && hasActions);

  const handleLongClick = useLastCallback(() => {
    startPerpsTrade({ kind: 'open', assetId, side: 'long' });
  });

  const handleShortClick = useLastCallback(() => {
    startPerpsTrade({ kind: 'open', assetId, side: 'short' });
  });

  const handleStoriesOpen = useLastCallback(() => {
    scrollTopRef.current = onboardingRef.current!.parentElement!.scrollTop;
    openStories();
  });

  const handleStoriesClose = useLastCallback(() => {
    closeStories();
    // Back can restore an older scroll position before the next frame
    requestMutation(() => {
      const button = onboardingRef.current;
      if (!button) return;

      button.parentElement!.scrollTo({ top: scrollTopRef.current, behavior: 'instant' });
      button.focus({ preventScroll: true });
    });
  });

  function renderTiles() {
    return (
      <div className={styles.tiles}>
        <ActionTile
          icon="iconLong"
          label={lang('Long')}
          isDisabled={isTradingDisabled}
          lockReason={regionLockReason}
          onClick={handleLongClick}
        />
        <ActionTile
          icon="iconShort"
          label={lang('Short')}
          isDisabled={isTradingDisabled}
          lockReason={regionLockReason}
          onClick={handleShortClick}
        />
      </div>
    );
  }

  function renderActions() {
    return (
      <>
        <ActionButton
          kind="long"
          label={lang('Long')}
          isDisabled={isTradingDisabled}
          lockReason={regionLockReason}
          onClick={handleLongClick}
        />
        <ActionButton
          kind="short"
          label={lang('Short')}
          isDisabled={isTradingDisabled}
          lockReason={regionLockReason}
          onClick={handleShortClick}
        />
      </>
    );
  }

  return (
    <Screen
      assetId={assetId}
      title={renderedAsset ? lang('$perps_market_title', { asset: getPerpsAssetName(renderedAsset) }) as string : ''}
      bodyClassName={styles.fullWidthBody}
      footer={hasActions && isPortrait ? renderActions() : undefined}
      top={hasActions && !isPortrait ? renderTiles() : undefined}
      onBackClick={onBackClick}
    >

      {renderedAsset && (
        <>
          {isWalletSwitchRequired ? (
            <WalletStatusCard
              isViewOnly={tradeBlockReason === 'PerpsRequiresOwnWallet'}
              className={styles.tradeBlockNotice}
            />
          ) : tradeBlockReason === 'PerpsDataOutdated' ? (
            <DataStatusRow className={styles.tradeBlockNotice} />
          ) : tradeBlockReason && tradeBlockReason !== 'PerpsOperationPending' && !regionLockReason && (
            <TradeNotice message={getPerpsErrorText(lang, tradeBlockReason)} className={styles.tradeBlockNotice} />
          )}

          <div className={styles.panels}>
            <Chart
              key={renderedAsset.id}
              assetId={renderedAsset.id}
              token={token}
              isActive={isActive}
              className={styles.panel}
            />
            <PerpsInfo
              key={renderedAsset.id}
              asset={renderedAsset}
              description={description}
              currency={currency}
              isStale={isStale}
              className={styles.panel}
            />
          </div>
        </>
      )}

      <MarketActivity assetId={assetId} isActive={isActive} />
      {asset && (
        <button
          ref={onboardingRef}
          type="button"
          className={marketStyles.onboarding}
          aria-haspopup="dialog"
          onClick={handleStoriesOpen}
        >
          <svg className={marketStyles.onboardingIcon} viewBox="0 0 9 10" aria-hidden>
            <path d="M0 .9v8.2a.8.8 0 0 0 1.2.7l7.4-4.1a.8.8 0 0 0 0-1.4L1.2.2A.8.8 0 0 0 0 .9z" />
          </svg>
          {lang('How Futures Work')}
        </button>
      )}
      <Stories isOpen={areStoriesOpen} onClose={handleStoriesClose} />
    </Screen>
  );
}

export default memo(withGlobal<OwnProps>((global, { assetId }): StateProps => {
  return {
    asset: selectPerpsMarketAsset(global, assetId),
    description: selectPerpsAssetDescription(global, assetId),
    tradeBlockReason: selectPerpsTradeBlockReason(global, assetId, 'open'),
    isMarketStale: selectIsPerpsMarketStale(global),
    currency: selectPerpsCurrency(global),
  };
})(MarketCard));

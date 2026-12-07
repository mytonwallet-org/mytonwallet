import React, { memo, useMemo, useRef } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiPerpsMarketAsset } from '../../api/types';
import type { PerpsCurrency } from '../../global/types';

import { requestMutation } from '../../lib/fasterdom/fasterdom';
import {
  getIsPerpsWalletSwitchReason,
  isPerpsTradeDisabledBy,
  selectIsPerpsMarketStale,
  selectPerpsAssetDescription,
  selectPerpsCurrency,
  selectPerpsMarketAsset,
  selectPerpsTradeBlockReason,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { buildPerpsToken } from './helpers/buildPerpsSections';
import { getPerpsAssetName, getPerpsErrorText } from './helpers/formatPerps';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useFlag from '../../hooks/useFlag';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import usePerpsStaleness from './hooks/usePerpsStaleness';

import TradeNotice from '../swap/TradeNotice';
import ActionTile from './ActionTile';
import MarketActivity from './activity/MarketActivity';
import Chart from './Chart';
import PerpsInfo from './PerpsInfo';
import Screen from './Screen';
import { DataStatusCard, WalletStatusCard } from './StatusCard';
import Stories from './stories/Stories';

import styles from './Futures.module.scss';
import marketStyles from './MarketCard.module.scss';

import onboardingIllustrationUrl from '../../assets/futures/onboardingIllustration.webp';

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
  const onboardingRef = useRef<HTMLButtonElement>();
  const scrollTopRef = useRef(0);
  const [areStoriesOpen, openStories, closeStories] = useFlag();

  // A market that leaves the catalogue keeps its card until the user goes back
  const renderedAsset = useCurrentOrPrev(asset, true);
  const token = useMemo(() => renderedAsset && buildPerpsToken(renderedAsset), [renderedAsset]);
  const isTradingDisabled = !asset || isPerpsTradeDisabledBy(tradeBlockReason);
  const isWalletSwitchRequired = getIsPerpsWalletSwitchReason(tradeBlockReason);
  const isStale = usePerpsStaleness(isMarketStale, Boolean(asset));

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

  return (
    <Screen
      screen="market"
      assetId={assetId}
      title={renderedAsset ? lang('$perps_market_title', { asset: getPerpsAssetName(renderedAsset) }) as string : ''}
      bodyClassName={styles.fullWidthBody}
      onBackClick={onBackClick}
    >
      {renderedAsset && (
        <>
          {isWalletSwitchRequired ? (
            <WalletStatusCard
              isViewOnly={tradeBlockReason === 'PerpsRequiresOwnWallet'}
              className={styles.tradeBlockNotice}
            />
          ) : (
            <>
              {tradeBlockReason === 'PerpsDataOutdated' ? (
                <DataStatusCard className={styles.tradeBlockNotice} />
              ) : tradeBlockReason && tradeBlockReason !== 'PerpsOperationPending' && (
                <TradeNotice message={getPerpsErrorText(lang, tradeBlockReason)} className={styles.tradeBlockNotice} />
              )}
              <div className={styles.tiles}>
                <ActionTile
                  icon="iconLong"
                  label={lang('Long')}
                  isDisabled={isTradingDisabled}
                  onClick={handleLongClick}
                />
                <ActionTile
                  icon="iconShort"
                  label={lang('Short')}
                  isDisabled={isTradingDisabled}
                  onClick={handleShortClick}
                />
              </div>
            </>
          )}

          <div className={buildClassName(styles.panels, styles.dimmable, isStale && styles.stale)}>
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
          <img src={onboardingIllustrationUrl} alt="" className={marketStyles.onboardingIllustration} />
          <span className={marketStyles.onboardingContent}>
            <span className={marketStyles.onboardingTitle}>{lang('New to Futures?')}</span>
            <span className={marketStyles.onboardingDescription}>
              {lang('See how it works in under 1 minute.')}
            </span>
          </span>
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

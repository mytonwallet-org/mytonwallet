import React, { memo, useMemo } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiPerpsAccountPosition, ApiPerpsFill, ApiPerpsMarketAsset } from '../../api/types';
import type { PerpsCurrency } from '../../global/types';

import { Big } from '../../lib/big.js';
import { getPerpsFillKey } from '../../global/helpers/perps';
import {
  getIsPerpsWalletSwitchReason,
  isPerpsSnapshotStale,
  isPerpsTradeDisabledBy,
  selectCurrentAccountPerps,
  selectCurrentAccountPerpsPosition,
  selectIsCurrentAccountViewMode,
  selectPerpsAssetDescription,
  selectPerpsCurrency,
  selectPerpsMarketAsset,
  selectPerpsRegionBlockReason,
  selectPerpsTradeBlockReason,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { formatPercent, MISSING_VALUE } from '../../util/formatNumber';
import { buildPerpsToken } from './helpers/buildPerpsSections';
import {
  convertPerpsMoney,
  formatLeverageDirection,
  formatPerpsMoney,
  formatPerpsMoneyRounded,
  formatPerpsQuantity,
  formatPerpsRoundedNumber,
  formatPerpsSignedMoneyRounded,
  getPerpsCoinSymbol,
  getPerpsCurrencySymbol,
  getPerpsErrorText,
  getPerpsRatioPercent,
  getPerpsValueTone,
} from './helpers/formatPerps';
import { buildPositionChartAnnotations, mergeAccountFills } from './helpers/perpsActivity';
import { PERPS_AMOUNT_MASK, PERPS_CHANGE_MASK, PERPS_ROW_AMOUNT_MASK } from './helpers/sensitiveDataMasks';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import usePerpsStaleness from './hooks/usePerpsStaleness';

import TokenIcon from '../common/TokenIcon';
import TradeNotice from '../swap/TradeNotice';
import SensitiveData from '../ui/SensitiveData';
import Skeleton from '../ui/Skeleton';
import ActionTile from './ActionTile';
import { CompactActivityList } from './activity/ActivityRow';
import MarketActivity from './activity/MarketActivity';
import Chart from './Chart';
import DetailRow from './DetailRow';
import PerpsInfo from './PerpsInfo';
import Screen from './Screen';
import { DataStatusCard, WalletStatusCard } from './StatusCard';

import futuresStyles from './Futures.module.scss';
import styles from './PositionCard.module.scss';

interface OwnProps {
  assetId: string;
  isActive?: boolean;
  onBackClick: NoneToVoidFunction;
}

interface StateProps {
  asset?: ApiPerpsMarketAsset;
  description?: string;
  position?: ApiPerpsAccountPosition;
  accountFills?: ApiPerpsFill[];
  marketFills?: ApiPerpsFill[];
  currency: PerpsCurrency;
  isSnapshotLoaded: boolean;
  isSnapshotStale: boolean;
  /** The close of this position prepares its quote, and its Review screen opens with it */
  isClosePreparing: boolean;
  closeBlockReason?: string;
  editBlockReason?: string;
  isViewMode: boolean;
  isSensitiveDataHidden?: true;
}

function PositionCard({
  assetId,
  isActive,
  asset,
  description,
  position,
  accountFills,
  marketFills,
  currency,
  isSnapshotLoaded,
  isSnapshotStale,
  isClosePreparing,
  closeBlockReason,
  editBlockReason,
  isViewMode,
  isSensitiveDataHidden,
  onBackClick,
}: OwnProps & StateProps) {
  const { startPerpsTrade } = getActions();
  const lang = useLang();

  // The header keeps naming the position after it closes or gets liquidated
  const renderedPosition = useCurrentOrPrev(position, true);
  const isClosed = isSnapshotLoaded && !position;
  const symbol = asset?.symbol ?? getPerpsCoinSymbol(renderedPosition?.raw.coin ?? '');
  const token = useMemo(() => asset && buildPerpsToken(asset), [asset]);
  const isEditDisabled = isClosed || isPerpsTradeDisabledBy(editBlockReason);
  const isCloseDisabled = isClosed || isPerpsTradeDisabledBy(closeBlockReason);
  const isWalletSwitchRequired = getIsPerpsWalletSwitchReason(closeBlockReason);
  const isStale = usePerpsStaleness(isSnapshotStale, isSnapshotLoaded);
  const fills = useMemo(
    () => mergeAccountFills(assetId, accountFills, marketFills),
    [assetId, accountFills, marketFills],
  );
  const chartAnnotations = useMemo(
    () => position && buildPositionChartAnnotations(lang, fills, position),
    [lang, fills, position],
  );

  const title = renderedPosition ? (
    <span className={styles.positionTitle}>
      <span className={styles.positionTicker}>{symbol}</span>
      <span
        className={buildClassName(
          styles.leverageBadge,
          renderedPosition.side === 'long' ? styles.leverageBadgeLong : styles.leverageBadgeShort,
        )}
      >
        {formatLeverageDirection(lang, renderedPosition.raw.leverage.value, renderedPosition.side)}
      </span>
    </span>
  ) : symbol;

  const handleEditClick = useLastCallback(() => {
    startPerpsTrade({ kind: 'edit', assetId });
  });

  const handleCloseClick = useLastCallback(() => {
    startPerpsTrade({ kind: 'close', assetId });
  });

  const renderChartTrades = useLastCallback((keys: string[]) => (
    <CompactActivityList
      fills={keys.map((key) => fills.find((fill) => getPerpsFillKey(fill) === key)!)}
      asset={asset}
      currency={currency}
      isSensitiveDataHidden={isSensitiveDataHidden}
    />
  ));

  // A closed position keeps its last metrics, while its value is gone
  function renderSummary(shownPosition: ApiPerpsAccountPosition) {
    const [wholePart, fractionPart] = isClosed
      ? [MISSING_VALUE]
      : formatPerpsRoundedNumber(convertPerpsMoney(shownPosition.equity, currency), currency).split('.');
    const currencySymbol = getPerpsCurrencySymbol(currency);
    const pnl = shownPosition.raw.unrealizedPnl;
    const pnlPercent = getPerpsRatioPercent(shownPosition.returnOnEquity);
    const pnlTone = getPerpsValueTone(pnl);

    return (
      <div className={buildClassName(styles.summary, futuresStyles.dimmable, isStale && futuresStyles.stale)}>
        {/* The market can arrive after the position, so a placeholder keeps the room of its icon */}
        {token
          ? <TokenIcon token={token} size="xx-large" className={styles.icon} />
          : <Skeleton className={buildClassName(styles.icon, styles.iconSkeleton)} />}

        <SensitiveData
          isActive={isSensitiveDataHidden}
          withDust
          align="center"
          {...PERPS_AMOUNT_MASK}
          className={buildClassName(styles.amount, 'rounded-font')}
        >
          {!isClosed && currencySymbol.length === 1 && <span className={styles.amountCurrency}>{currencySymbol}</span>}
          {wholePart}
          {fractionPart && <span className={styles.amountFraction}>.{fractionPart}</span>}
          {/* A symbol longer than one letter, such as "BTC", follows the amount, as on the wallet card */}
          {!isClosed && currencySymbol.length > 1 && (
            <span className={styles.amountFraction}>&nbsp;{currencySymbol}</span>
          )}
        </SensitiveData>

        {pnlTone && (
          <SensitiveData
            isActive={isSensitiveDataHidden}
            withDust
            align="center"
            {...PERPS_CHANGE_MASK}
            className={buildClassName(styles.change, styles[pnlTone])}
          >
            {pnlTone === 'positive' ? '↑' : '↓'}&thinsp;
            {pnlPercent !== undefined && `${formatPercent(Math.abs(pnlPercent))} · `}
            {formatPerpsMoneyRounded(Big(pnl).abs().toString(), currency)}
          </SensitiveData>
        )}
      </div>
    );
  }

  function renderDetails(shownPosition: ApiPerpsAccountPosition) {
    const { raw } = shownPosition;
    const fundingTone = getPerpsValueTone(shownPosition.funding);

    return (
      <div className={buildClassName(futuresStyles.card, futuresStyles.dimmable, isStale && futuresStyles.stale)}>
        <DetailRow
          label={lang('Invested')}
          hint={lang('$perps_invested_hint')}
          value={renderSensitiveValue('invested', formatPerpsMoneyRounded(shownPosition.collateral, currency))}
          className={styles.detailsRow}
          labelClassName={styles.detailsLabel}
        />
        <DetailRow
          label={lang('Entry Price')}
          hint={lang('$perps_entry_price_hint')}
          value={formatPerpsMoney(raw.entryPx ?? undefined, currency)}
          className={styles.detailsRow}
          labelClassName={styles.detailsLabel}
        />
        <DetailRow
          label={lang('Liquidation Price')}
          hint={lang('$perps_liquidation_price_hint')}
          value={formatPerpsMoney(raw.liquidationPx ?? undefined, currency)}
          className={styles.detailsRow}
          labelClassName={styles.detailsLabel}
        />
        <DetailRow
          label={lang('Position Size')}
          hint={lang('$perps_position_size_details_hint')}
          value={renderSensitiveValue('size', formatPositionSize(shownPosition))}
          className={styles.detailsRow}
          labelClassName={styles.detailsLabel}
        />
        {/* A positive value is funding the position received */}
        <DetailRow
          label={lang('Funding Payments')}
          hint={lang('$perps_funding_payments_hint')}
          value={renderSensitiveValue('funding', formatPerpsSignedMoneyRounded(shownPosition.funding, currency))}
          className={styles.detailsRow}
          labelClassName={styles.detailsLabel}
          valueClassName={fundingTone && styles[fundingTone]}
        />
      </div>
    );
  }

  // The value and the coins of the position, as in "₽2,345 · 0.00047 BTC". When the base currency is the coin of
  // the market, as BTC for the BTC market, both would read almost the same, so only the coins show.
  function formatPositionSize(shownPosition: ApiPerpsAccountPosition) {
    const quantity = formatPerpsQuantity(symbol, shownPosition.size);
    if (getPerpsCurrencySymbol(currency) === symbol) return quantity;

    return `${formatPerpsMoneyRounded(shownPosition.raw.positionValue, currency)} · ${quantity}`;
  }

  // Prices stay visible, since they do not tell how much the account holds
  function renderSensitiveValue(name: string, value: string) {
    return (
      <SensitiveData
        isActive={isSensitiveDataHidden}
        {...PERPS_ROW_AMOUNT_MASK}
        seed={`${assetId}:${name}`}
        align="right"
      >
        {value}
      </SensitiveData>
    );
  }

  return (
    <Screen screen="position" assetId={assetId} title={title} onBackClick={onBackClick}>
      {renderedPosition && renderSummary(renderedPosition)}

      {isWalletSwitchRequired ? (
        <WalletStatusCard
          isViewOnly={isViewMode}
          className={futuresStyles.tradeBlockNotice}
        />
      ) : (
        <>
          {editBlockReason && editBlockReason !== 'PerpsOperationPending' && asset && !isClosed && !isViewMode && (
            editBlockReason === 'PerpsDataOutdated' ? (
              <DataStatusCard className={futuresStyles.tradeBlockNotice} />
            ) : (
              <TradeNotice
                message={getPerpsErrorText(lang, editBlockReason)}
                className={futuresStyles.tradeBlockNotice}
              />
            )
          )}

          {/* The tiles wait for the snapshot, and a closed or liquidated position shows them disabled */}
          {(position || isClosed) && (
            <div className={futuresStyles.tiles}>
              <ActionTile
                icon="iconAdjust"
                label={lang('$perps_edit_action')}
                isDisabled={isEditDisabled || isClosePreparing}
                onClick={handleEditClick}
              />
              <ActionTile
                icon="iconClose"
                label={lang('Close')}
                isDisabled={isCloseDisabled}
                isLoading={isClosePreparing}
                onClick={handleCloseClick}
              />
            </div>
          )}
        </>
      )}

      {renderedPosition && renderDetails(renderedPosition)}

      <div className={futuresStyles.panels}>
        <Chart
          key={assetId}
          assetId={assetId}
          annotations={chartAnnotations}
          renderMarkerDetails={renderChartTrades}
          isActive={isActive}
          className={futuresStyles.panel}
        />
        <PerpsInfo
          key={assetId}
          asset={asset}
          description={description}
          currency={currency}
          className={futuresStyles.panel}
        />
      </div>

      <MarketActivity assetId={assetId} isActive={isActive} />
    </Screen>
  );
}

export default memo(withGlobal<OwnProps>((global, { assetId }): StateProps => {
  const accountPerps = selectCurrentAccountPerps(global);
  const { trade } = global.perps;
  // Both tiles check the block reason of a close, so a filled close or reduce of another market that waits for its
  // withdrawal does not disable them. Confirmation checks the kind of the actual quote, so an increase still waits
  // for that withdrawal.
  const closeBlockReason = selectPerpsTradeBlockReason(global, assetId, 'close');

  return {
    asset: selectPerpsMarketAsset(global, assetId),
    description: selectPerpsAssetDescription(global, assetId),
    position: selectCurrentAccountPerpsPosition(global, assetId),
    accountFills: accountPerps?.history?.fills,
    marketFills: accountPerps?.marketDetailById?.[assetId]?.history?.fills,
    currency: selectPerpsCurrency(global),
    isSnapshotLoaded: Boolean(accountPerps?.snapshot),
    isSnapshotStale: isPerpsSnapshotStale(accountPerps?.snapshot),
    isClosePreparing: trade?.kind === 'close' && trade.assetId === assetId && !trade.quote,
    closeBlockReason,
    editBlockReason: isPerpsTradeDisabledBy(closeBlockReason)
      ? closeBlockReason
      : selectPerpsRegionBlockReason(global, 'increase') ?? closeBlockReason,
    isViewMode: selectIsCurrentAccountViewMode(global),
    isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
  };
})(PositionCard));

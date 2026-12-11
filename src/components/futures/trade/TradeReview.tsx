import React, { memo, useRef } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import type { ApiPerpsMarketAsset, ApiPerpsQuote } from '../../../api/types';
import type { PerpsCurrency, PerpsTradeState } from '../../../global/types';
import type { DropdownItem } from '../../ui/Dropdown';

import {
  getDoesPerpsOperationNeedRiskDisclosure, getPerpsChargedAmount, isPerpsNumber,
} from '../../../global/helpers/perps';
import {
  isPerpsTradeDisabledBy, selectAreProviderTermsAccepted, selectPerpsCurrency, selectPerpsTradeBlockReason,
} from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { formatCurrency } from '../../../util/formatNumber';
import { vibrate } from '../../../util/haptics';
import { animateFadeIn, animateHeightReveal, animateShift } from '../../../util/layoutChangeAnimation';
import { PERPS_SLIPPAGE_OPTIONS } from '../../../api/common/perps';
import {
  formatPerpsMoney,
  formatPerpsMoneyRounded,
  formatPerpsSlippage,
  formatPerpsUsdc,
  formatPerpsUsdcRounded,
  getOperationTitle,
  getPerpsErrorText,
} from '../helpers/formatPerps';

import useEffectWithPrevDeps from '../../../hooks/useEffectWithPrevDeps';
import useFlag from '../../../hooks/useFlag';
import useHeightChange from '../../../hooks/useHeightChange';
import useHistoryBack from '../../../hooks/useHistoryBack';
import useIsInForeground from '../../../hooks/useIsInForeground';
import useIsMotionDisabled from '../../../hooks/useIsMotionDisabled';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import useTimeout from '../../../hooks/useTimeout';

import StatusRow from '../../common/StatusRow';
import Button from '../../ui/Button';
import Dropdown from '../../ui/Dropdown';
import ModalFooter from '../../ui/ModalFooter';
import ModalHeader from '../../ui/ModalHeader';
import Spinner from '../../ui/Spinner';
import WarningMessage from '../../ui/WarningMessage';
import DetailRow from '../DetailRow';
import RiskDisclosureSheet from '../RiskDisclosureSheet';
import ErrorText from './ErrorText';
import PositionSummary from './PositionSummary';
import RemainingCollateral from './RemainingCollateral';

import modalStyles from '../../ui/Modal.module.scss';
import styles from './TradeModal.module.scss';

import liquidationWarningUrl from '../../../assets/futures/liquidationWarning.svg';

// A timer may fire a moment before the quote expires, and the refresh accepts only an expired quote
const QUOTE_REFRESH_MARGIN = 250; // ms

const SLIPPAGE_ITEMS: DropdownItem[] = PERPS_SLIPPAGE_OPTIONS.map((slippage) => ({
  value: String(slippage),
  name: formatPerpsSlippage(slippage),
}));

interface OwnProps {
  isActive: boolean;
  trade: PerpsTradeState;
  asset?: ApiPerpsMarketAsset;
}

interface StateProps {
  tradeBlockReason?: string;
  animationLevel: number;
  areRisksAccepted: boolean;
  currency: PerpsCurrency;
  slippage?: number;
}

function TradeReview({
  isActive, trade, asset, tradeBlockReason, animationLevel, areRisksAccepted, currency, slippage,
}: OwnProps & StateProps) {
  const {
    setPerpsTradeStep, cancelPerpsTrade, confirmPerpsTrade, preparePerpsTrade, acceptProviderTerms, setPerpsSlippage,
  } = getActions();
  const lang = useLang();
  const [isRiskDisclosureOpen, openRiskDisclosure, closeRiskDisclosure] = useFlag();
  const headerRef = useRef<HTMLDivElement>();
  // The quote on screen when the risks opened, which their acceptance confirms
  const disclosedQuoteIdRef = useRef<string>();
  const detailsRef = useRef<HTMLDivElement>();
  const isInForeground = useIsInForeground();
  const isMotionDisabled = useIsMotionDisabled(animationLevel);

  const {
    kind, quote, isPreparing, reviewNotice, error, errorDetails,
  } = trade;
  const quoteId = quote?.id;
  const symbol = asset?.symbol ?? '';
  // A close starts on this screen, so it has nothing to go back to
  const isClose = kind === 'close';
  // A market that stops trading while the screen is open disables the button, so the screen names the reason
  const isBlocked = isPerpsTradeDisabledBy(tradeBlockReason);
  const shownError = error || (isBlocked ? tradeBlockReason : undefined);
  const hasPositionChanged = error === 'PerpsPositionChanged' || error === 'PerpsPositionExists';
  const hasReviewNotice = hasPositionChanged || Boolean(reviewNotice);
  // A failed refresh or order leaves the screen without a price to confirm, so the button asks for a new one
  const canRetry = Boolean(error) && !hasPositionChanged && !isBlocked;
  const canRefresh = isActive && isInForeground && trade.step === 'review' && Boolean(quote)
    && !isPreparing && !shownError && !isRiskDisclosureOpen;

  useTimeout(() => {
    if (canRefresh && quote) preparePerpsTrade({ tradeId: trade.id, quoteId: quote.id });
  }, canRefresh ? Math.max(0, quote.expiresAt - Date.now()) + QUOTE_REFRESH_MARGIN : undefined, [trade.id, quoteId]);

  useEffectWithPrevDeps(([previousQuoteId]) => {
    if (!isActive || isMotionDisabled || !previousQuoteId || !quoteId || quoteId === previousQuoteId) return;

    animateFadeIn(headerRef.current!);
    if (detailsRef.current) animateFadeIn(detailsRef.current);
  }, [quoteId, isActive, isMotionDisabled]);

  const handleHeaderHeightChange = useLastCallback((previousHeight: number, height: number) => {
    if (!isActive || trade.step !== 'review' || isMotionDisabled || !hasReviewNotice || !detailsRef.current) return;

    animateHeightReveal(headerRef.current!, previousHeight, height);
    animateShift(detailsRef.current, 0, previousHeight - height);
  });

  useHeightChange(headerRef, handleHeaderHeightChange);

  const handleBack = useLastCallback(() => {
    if (isClose) {
      cancelPerpsTrade();
    } else {
      setPerpsTradeStep({ step: 'form' });
    }
  });

  const handleConfirm = useLastCallback(() => {
    vibrate();
    if (!quote) return;
    if (getDoesPerpsOperationNeedRiskDisclosure(quote.kind) && !areRisksAccepted) {
      disclosedQuoteIdRef.current = quote.id;
      openRiskDisclosure();
      return;
    }

    confirmPerpsTrade({ quoteId: quote.id });
  });

  const handleRiskDisclosureConfirm = useLastCallback(() => {
    acceptProviderTerms({ terms: 'futures' });
    closeRiskDisclosure();
    // A quote that changed meanwhile is not confirmed, and the review shows it for another Confirm
    confirmPerpsTrade({ quoteId: disclosedQuoteIdRef.current! });
  });

  const handleRetry = useLastCallback(() => {
    preparePerpsTrade();
  });

  const handleSlippageChange = useLastCallback((value: string) => {
    setPerpsSlippage({ slippage: Number(value) });
  });

  useHistoryBack({ isActive, onBack: handleBack });

  // The released margin is known only after the reduce or the close settles, so "You Receive" shows the SDK estimate
  function renderPositionDetails(reviewed: ApiPerpsQuote) {
    const isReceiving = reviewed.kind === 'reduce';
    const hasPrevious = reviewed.kind !== 'open';
    const sizeHint = lang(hasPrevious ? '$perps_position_size_change_hint' : '$perps_position_size_details_hint');

    return (
      <>
        <div className={styles.card}>
          <DetailRow
            label={lang('Position Size')}
            hint={`${sizeHint}\n\n${lang('PerpsPositionSizeApproximation')}`}
            value={formatPerpsMoneyRounded(reviewed.notional, currency)}
            prevValue={hasPrevious && reviewed.previousNotional !== undefined
              ? formatPerpsMoneyRounded(reviewed.previousNotional, currency)
              : undefined}
          />
        </div>
        <div className={styles.card}>
          <DetailRow
            label={lang('$perps_asset_price', { asset: symbol })}
            value={formatPerpsMoney(reviewed.markPrice, currency)}
          />
          {renderSlippage(reviewed)}
          {/* The previous price alone would read as the new one, so it shows only next to an estimate */}
          <DetailRow
            label={lang('Liquidation Price')}
            hint={lang('$perps_liquidation_price_hint')}
            value={formatPerpsMoney(reviewed.estimatedLiquidationPrice, currency)}
            prevValue={reviewed.liquidationPrice !== undefined && reviewed.estimatedLiquidationPrice !== undefined
              ? formatPerpsMoney(reviewed.liquidationPrice, currency)
              : undefined}
          />
        </div>
        <div className={styles.card}>
          <DetailRow
            label={lang(isReceiving ? 'You Receive' : 'You Pay')}
            hint={isReceiving ? getReceiveHint(reviewed) : undefined}
            value={isReceiving
              ? formatPerpsUsdcRounded(reviewed.estimatedReceiveAmount)
              : formatPayment(reviewed, lang('PerpsBalance'))}
          />
        </div>

        <div className={styles.riskCard}>
          <img src={liquidationWarningUrl} alt="" className={styles.riskIcon} />
          <p className={styles.riskText}>{lang('$perps_liquidation_acknowledgment')}</p>
        </div>
      </>
    );
  }

  function renderCloseDetails(reviewed: ApiPerpsQuote) {
    return (
      <>
        <div className={styles.card}>
          <DetailRow
            label={lang('Invested')}
            hint={lang('$perps_invested_hint')}
            value={formatPerpsMoneyRounded(reviewed.previousCollateral, currency)}
          />
          <DetailRow
            label={lang('Current Value')}
            hint={lang('$perps_current_value_hint')}
            value={formatPerpsMoneyRounded(reviewed.equity, currency)}
          />
        </div>
        <div className={styles.card}>
          <DetailRow
            label={lang('$perps_price_when_opened', { asset: symbol })}
            value={formatPerpsMoney(reviewed.entryPrice, currency)}
          />
          <DetailRow
            label={lang('$perps_price_now', { asset: symbol })}
            value={formatPerpsMoney(reviewed.markPrice, currency)}
          />
          {renderSlippage(reviewed)}
        </div>
        <div className={styles.card}>
          <DetailRow
            label={lang('You Receive')}
            hint={getReceiveHint(reviewed)}
            value={formatPerpsUsdcRounded(reviewed.estimatedReceiveAmount)}
          />
        </div>
      </>
    );
  }

  function renderSlippage(reviewed: ApiPerpsQuote) {
    if (reviewed.slippage === undefined) return undefined;

    return (
      <DetailRow
        label={lang('Max. Slippage')}
        hint={lang('$perps_max_slippage_hint')}
        value={(
          <Dropdown
            items={SLIPPAGE_ITEMS}
            selectedValue={String(slippage ?? reviewed.slippage)}
            theme="inherit"
            arrow="expand"
            className={styles.slippageDropdown}
            disabled={isPreparing}
            withPortal
            onChange={handleSlippageChange}
          />
        )}
      />
    );
  }

  function getReceiveHint({ estimatedReceiveAmount }: ApiPerpsQuote) {
    if (!isPerpsNumber(estimatedReceiveAmount)) return undefined;

    return lang('$perps_receive_estimate_hint', { amount: formatPerpsUsdc(estimatedReceiveAmount) }) as string;
  }

  function renderContent() {
    const reviewed = quote?.kind !== 'unchanged' ? quote : undefined;

    return (
      <div
        className={buildClassName(
          modalStyles.transitionContent, styles.content, reviewed ? styles.reviewContent : styles.progress,
        )}
      >
        <div ref={headerRef} className={reviewed ? styles.reviewHeader : undefined}>
          {reviewed ? (
            <>
              <PositionSummary quote={reviewed} asset={asset} currency={currency} className={styles.reviewSummary} />

              {hasReviewNotice && (
                <div role="status">
                  {!hasPositionChanged && reviewNotice === 'PerpsReviewUpdated' ? (
                    <StatusRow
                      status={{
                        icon: 'updated',
                        title: lang('$perps_review_updated_title'),
                        detail: lang('$perps_review_updated_message'),
                        isWarning: true,
                      }}
                    />
                  ) : (
                    <WarningMessage className={styles.reviewNotice}>
                      {getPerpsErrorText(lang, hasPositionChanged ? 'PerpsPositionChanged' : reviewNotice)}
                    </WarningMessage>
                  )}
                </div>
              )}
            </>
          ) : error ? <ErrorText error={error} details={errorDetails} /> : <Spinner />}
        </div>

        {reviewed && (
          <>
            <div ref={detailsRef} className={styles.reviewBody}>
              {reviewed.kind === 'close' ? renderCloseDetails(reviewed) : renderPositionDetails(reviewed)}

              {reviewed.estimatedRemainingCollateral && (
                <RemainingCollateral amount={reviewed.estimatedRemainingCollateral} />
              )}

              {reviewed.switchesToUnified && <p className={styles.cardNote}>{lang('PerpsSwitchesToUnifiedAccount')}</p>}
              {shownError && !hasPositionChanged && (
                <ErrorText error={shownError} details={error ? errorDetails : undefined} />
              )}
            </div>

            <ModalFooter>
              <div className={styles.footer}>
                <Button
                  isPrimary
                  isLoading={isPreparing}
                  isDisabled={isPreparing || (Boolean(error) && !canRetry) || isBlocked}
                  className={modalStyles.buttonFullWidth}
                  onClick={canRetry ? handleRetry : handleConfirm}
                >
                  {lang(canRetry ? 'Refresh' : 'Confirm')}
                </Button>
              </div>
            </ModalFooter>

            <RiskDisclosureSheet
              isOpen={isActive && isRiskDisclosureOpen}
              onConfirm={handleRiskDisclosureConfirm}
              onClose={closeRiskDisclosure}
            />
          </>
        )}
      </div>
    );
  }

  const title = quote && quote.kind !== 'unchanged'
    ? getOperationTitle(lang, quote.kind)
    : lang(isClose ? 'Close Position' : 'Review');

  return (
    <>
      <ModalHeader
        title={title}
        onBackButtonClick={isClose ? undefined : handleBack}
        onClose={cancelPerpsTrade}
      />
      {renderContent()}
    </>
  );
}

export default memo(withGlobal<OwnProps>((global, { trade }): StateProps => {
  const kind = trade.quote?.kind;

  return {
    tradeBlockReason: selectPerpsTradeBlockReason(global, trade.assetId, kind === 'unchanged' ? undefined : kind),
    animationLevel: global.settings.animationLevel,
    areRisksAccepted: selectAreProviderTermsAccepted(global, 'futures'),
    currency: selectPerpsCurrency(global),
    slippage: global.perps.slippage,
  };
})(TradeReview));

// A payment from the Hyperliquid balance names its source, since a payment from the wallet is the usual one
function formatPayment(quote: ApiPerpsQuote, balanceLabel: string) {
  const { funding, nearIntents } = quote;
  if (funding === 'nearIntents' && nearIntents) {
    return formatCurrency(nearIntents.amountIn, nearIntents.symbol);
  }

  const payment = formatPerpsUsdc(getPerpsChargedAmount(quote));

  return funding === 'balance' ? `${payment} · ${balanceLabel}` : payment;
}

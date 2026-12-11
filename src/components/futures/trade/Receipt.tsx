import type { TeactNode } from '../../../lib/teact/teact';
import React, { memo, useMemo } from '../../../lib/teact/teact';

import type { ApiPerpsFees, ApiPerpsMarketAsset, ApiPerpsPositionSide } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { PerpsReceiptData, PerpsReceiptEvent, PerpsReceiptStatus } from '../helpers/perpsReceipt';

import { ARBITRUM_USDC_MAINNET } from '../../../config';
import { isPerpsNumber } from '../../../global/helpers/perps';
import {
  DAY, formatFullDay, formatTime, formatTimeUnit, HOUR, MINUTE,
} from '../../../util/dateFormat';
import { formatCurrencySimple, MISSING_VALUE } from '../../../util/formatNumber';
import { shareUrl } from '../../../util/share';
import { shortenAddress } from '../../../util/shortenAddress';
import { getPerpsExplorerTransactionUrl } from '../../../util/url';
import { buildPerpsToken } from '../helpers/buildPerpsSections';
import {
  convertPerpsMoney,
  formatLeverageDirection,
  formatPerpsFillSlippage,
  formatPerpsMoney,
  formatPerpsMoneyRounded,
  formatPerpsRoundedNumber,
  formatPerpsSignedMoneyRounded,
  formatPerpsUsdc,
  getPerpsCurrencySymbol,
  getPerpsErrorText,
  getPerpsValueTone,
  getSideLabel,
} from '../helpers/formatPerps';
import { buildPerpsWithdrawalFee } from '../helpers/perpsFees';
import { getPerpsReceiptStatus, getPerpsReceiptSummary } from '../helpers/perpsReceipt';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import Button from '../../ui/Button';
import ModalHeader from '../../ui/ModalHeader';
import WarningMessage from '../../ui/WarningMessage';
import DetailRow from '../DetailRow';
import RemainingCollateral from './RemainingCollateral';
import TradeSummary from './TradeSummary';
import TransferId, { NearSwapId } from './TransferId';

import styles from './TradeModal.module.scss';

interface OwnProps {
  data: PerpsReceiptData;
  /** Gives the compact receipt the market icon */
  asset?: ApiPerpsMarketAsset;
  currency: PerpsCurrency;
  onStatusClick?: NoneToVoidFunction;
  onClose: NoneToVoidFunction;
}

const TITLE_KEYS: Record<PerpsReceiptEvent, string> = {
  opened: 'Position Opened',
  increased: 'Position Increased',
  reduced: 'Position Reduced',
  closed: 'Position Closed',
  liquidated: 'Position Liquidated',
  leverage: 'Leverage',
  balanceWithdrawal: 'PerpsWithdrawalCompleted',
};

function Receipt({
  data, asset, currency, onStatusClick, onClose,
}: OwnProps) {
  const lang = useLang();

  const {
    event, side, leverage, withdrawal,
  } = data;
  const token = useMemo(
    () => (withdrawal ? ARBITRUM_USDC_MAINNET : asset && buildPerpsToken(asset)),
    [asset, withdrawal],
  );
  const { status, messageKey, errorCode } = getPerpsReceiptStatus(data);
  const message = messageKey
    ? lang(messageKey)
    : errorCode !== undefined ? getPerpsErrorText(lang, errorCode) : undefined;
  const hasStatusButton = Boolean(message && onStatusClick);
  const title = getReceiptTitle(lang, data, status);
  const badge = getPositionBadge(lang, side, leverage);
  const summary = getPerpsReceiptSummary(data);
  const isClosing = event === 'closed' || event === 'liquidated';
  const liquidationTitleKey = data.isPartialLiquidation
    ? '$perps_partially_liquidated_title'
    : event === 'liquidated' ? '$perps_liquidated_title' : undefined;

  const formatSummaryAmount = useLastCallback((amount: string) => formatPerpsRoundedNumber(amount, currency));

  const handleShareClick = useLastCallback(() => {
    void shareUrl(getPerpsExplorerTransactionUrl('hyperliquid', data.txHash!));
  });

  function renderDate() {
    return `${formatFullDay(lang.code!, data.time)}, ${formatTime(data.time)}`;
  }

  function renderHeldTime() {
    if (!isClosing || data.openedAt === undefined || data.openedAt > data.time) return undefined;

    return <DetailRow label={lang('Time in Position')} value={formatDuration(lang, data.time - data.openedAt)} />;
  }

  function renderPrice() {
    if (data.entryPrice !== undefined || data.exitPrice !== undefined) {
      // A closed position shows its prices only as a known pair, as on iOS
      if (!isPerpsNumber(data.entryPrice) || !isPerpsNumber(data.exitPrice)) return undefined;

      const key = liquidationTitleKey ? 'Entry / Liquidation Price' : 'Entry / Exit Price';
      const exitPrice = formatPerpsMoney(data.exitPrice, currency);

      return (
        <DetailRow
          label={lang(key)}
          value={`${formatPerpsMoney(data.entryPrice, currency)} / ${exitPrice}`}
        />
      );
    }

    return data.price !== undefined && (
      <DetailRow
        label={lang('$perps_asset_price', { asset: data.name })}
        value={formatPerpsMoney(data.price, currency)}
      />
    );
  }

  function renderSlippage() {
    if (data.slippage === undefined || data.reviewedPrice === undefined) return undefined;

    return (
      <DetailRow
        label={lang('Slippage')}
        hint={lang('$perps_slippage_receipt_hint', { price: formatPerpsMoney(data.reviewedPrice, currency) }) as string}
        value={formatPerpsFillSlippage(data.slippage)}
      />
    );
  }

  function renderSize() {
    const size = data.sizeAfter ?? data.sizeBefore;
    if (size === undefined) return undefined;

    const prevSize = data.sizeAfter !== undefined ? data.sizeBefore : undefined;
    const hint = prevSize !== undefined ? '$perps_position_size_change_hint' : '$perps_position_size_details_hint';

    return (
      <DetailRow
        label={lang(data.isTradeSize ? 'Trade Size' : 'Position Size')}
        hint={data.isTradeSize ? undefined : lang(hint)}
        value={formatPerpsMoneyRounded(size, currency)}
        prevValue={prevSize !== undefined ? formatPerpsMoneyRounded(prevSize, currency) : undefined}
      />
    );
  }

  function renderFee() {
    const total = data.fees ? data.fees.total : data.fee;
    if (!isPerpsNumber(total)) return undefined;

    const symbol = data.feeToken ?? ARBITRUM_USDC_MAINNET.symbol;
    const parts = data.fees && getFeeParts(lang, data.fees, symbol);
    const hint = [
      parts ?? lang('$perps_fees_hint'),
      data.areFeesEstimated ? lang('PerpsFeeEstimateHint') : undefined,
    ].filter(Boolean).join('\n\n');

    return (
      <DetailRow
        label={lang(isClosing && !parts ? 'Fees' : 'Fee')}
        hint={hint}
        value={formatReceiptFee(symbol, total)}
      />
    );
  }

  function renderWithdrawalDetails() {
    const { amount, destination } = withdrawal!;
    const fee = buildPerpsWithdrawalFee(lang, withdrawal!);
    const note = status === 'pending'
      ? lang('PerpsWithdrawalProcessing')
      : status === 'submitted' || status === 'completed' ? lang('PerpsWithdrawalOnItsWay') : undefined;

    return (
      <div className={styles.cardGroup}>
        <div className={styles.card}>
          {summary.amount && <DetailRow label={lang('You Receive')} value={formatPerpsUsdc(summary.amount)} />}
          <DetailRow label={lang('PerpsWithdrawalFromHyperliquid')} value={formatPerpsUsdc(amount)} />
          <DetailRow
            label={lang('Fee')}
            hint={fee.lines.map(({ label, value }) => `${label}: ${value}`).join('\n')}
            value={fee.total}
          />
          <DetailRow label={lang('PerpsWithdrawalToWallet')} value={shortenAddress(destination)} />
        </div>
        {note && <p className={styles.cardNote}>{note}</p>}
      </div>
    );
  }

  // The rows go in cards as on iOS: what the position brought, the position itself, and what moved through the wallet
  function renderDetails() {
    if (withdrawal) return renderWithdrawalDetails();

    // A change of the position keeps its size apart from the prices
    const isChange = event === 'opened' || event === 'increased' || event === 'leverage';
    const profitTone = getPerpsValueTone(data.profit);
    const isLoss = profitTone === 'negative';

    const investedRow = data.invested !== undefined && (
      <DetailRow
        label={lang('Invested')}
        hint={lang('$perps_invested_hint')}
        value={formatPerpsMoneyRounded(data.invested, currency)}
      />
    );
    const profitRow = event === 'reduced' && data.profit !== undefined && (
      <DetailRow
        label={lang(isLoss ? 'Loss' : 'Profit')}
        hint={lang(isLoss ? '$perps_loss_hint' : '$perps_profit_hint')}
        value={formatPerpsSignedMoneyRounded(data.profit, currency)}
        valueClassName={profitTone && styles[profitTone]}
      />
    );
    const closingValueRow = data.closingValue !== undefined && (
      <DetailRow
        label={lang('Closing Value')}
        hint={lang('$perps_closing_value_hint')}
        value={formatPerpsMoneyRounded(data.closingValue, currency)}
      />
    );
    const paidRow = isPerpsNumber(data.paid) && (
      <DetailRow
        label={lang(event === 'opened' ? 'You Pay' : 'You Paid')}
        value={formatPerpsUsdc(data.paid)}
      />
    );
    const receivedRow = isPerpsNumber(data.received) && (
      <DetailRow label={lang('You Received')} value={formatPerpsUsdc(data.received)} />
    );

    return (
      <>
        {liquidationTitleKey && (
          <WarningMessage>
            {lang(liquidationTitleKey)} {lang('$perps_liquidated_message')}
          </WarningMessage>
        )}
        {renderCard(investedRow, profitRow, closingValueRow)}
        {isChange ? (
          <>
            {renderCard(renderSize())}
            {renderCard(renderPrice(), renderSlippage())}
          </>
        ) : renderCard(renderSize(), renderPrice(), renderSlippage())}
        {renderCard(renderHeldTime())}
        {renderCard(paidRow, receivedRow, renderFee())}
        {data.remainingCollateral && (
          <RemainingCollateral amount={data.remainingCollateral} />
        )}
        {(data.transferId || data.nearSwapId) && (
          <div className={styles.card}>
            {data.transferId && <TransferId hash={data.transferId} chain={data.transferChain} />}
            {data.nearSwapId && <NearSwapId id={data.nearSwapId} url={data.nearSwapUrl} />}
          </div>
        )}
      </>
    );
  }

  function renderCard(first: TeactNode, second?: TeactNode, third?: TeactNode, fourth?: TeactNode) {
    if (!first && !second && !third && !fourth) return undefined;

    return (
      <div className={styles.card}>
        {first}
        {second}
        {third}
        {fourth}
      </div>
    );
  }

  return (
    <>
      <ModalHeader
        title={(
          <div className={styles.receiptTitle}>
            <span className={styles.receiptTitleText}>{title}</span>
            <span className={styles.receiptDate}>{renderDate()}</span>
          </div>
        )}
        onShareClick={data.txHash ? handleShareClick : undefined}
        onClose={onClose}
      />
      <div className={styles.receiptContent}>
        <TradeSummary
          amount={summary.amount && convertPerpsMoney(summary.amount, currency)}
          prevAmount={summary.prevAmount && convertPerpsMoney(summary.prevAmount, currency)}
          currency={getPerpsCurrencySymbol(currency)}
          formatAmount={formatSummaryAmount}
          token={token}
          caption={summary.captionKey && lang(summary.captionKey)}
          badge={badge}
          side={side}
          withSign={data.isAmountSigned}
          isToned={isClosing}
          shouldHideMissingAmount
        />
        {message && <WarningMessage>{message}</WarningMessage>}
        <div className={styles.receiptDetails}>
          {renderDetails()}
        </div>
        {hasStatusButton && (
          <div className={styles.resultButtons}>
            <Button className={styles.resultButton} onClick={onStatusClick}>
              {lang(withdrawal ? 'PerpsWithdrawalStatus' : 'PerpsOperationStatus')}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

export default memo(Receipt);

function getPositionBadge(lang: LangFn, side?: ApiPerpsPositionSide, leverage?: number) {
  if (!side) return undefined;

  return leverage ? formatLeverageDirection(lang, leverage, side) : getSideLabel(lang, side);
}

function getReceiptTitle(
  lang: LangFn, { event, isPartialLiquidation }: PerpsReceiptData, status: PerpsReceiptStatus,
) {
  switch (status) {
    case 'pending':
      return lang('In Progress');
    case 'failed':
      return lang('Failed');
    case 'attention':
      return lang(event === 'balanceWithdrawal' ? 'PerpsWithdrawalStatus' : 'PerpsOperationStatus');
    default:
      return lang(isPartialLiquidation ? 'Position Partially Liquidated' : TITLE_KEYS[event]);
  }
}

function formatReceiptFee(symbol: string, value?: string) {
  if (!isPerpsNumber(value)) return MISSING_VALUE;

  return formatCurrencySimple(formatPerpsRoundedNumber(value), symbol);
}

function getFeeParts(lang: LangFn, fees: ApiPerpsFees, symbol: string) {
  const parts: [string, string | undefined][] = fees.exchange !== undefined && fees.service !== undefined
    ? [['PerpsExchangeFee', fees.exchange], ['PerpsServiceFee', fees.service]]
    : [['Trading Fee', fees.trading]];
  parts.push(['PerpsBridgeFee', fees.bridge]);
  if (fees.firstTransfer !== undefined) parts.push(['PerpsFirstWithdrawalFee', fees.firstTransfer]);
  if (fees.bridge !== undefined) parts.push(['PerpsTotalFees', fees.total]);

  return parts
    .map(([key, value]) => `${lang(key)}: ${formatReceiptFee(symbol, value)}`)
    .join('\n');
}

/** The time a position was held, in at most two units, as on iOS */
function formatDuration(lang: LangFn, durationMs: number) {
  const days = Math.floor(durationMs / DAY);
  const hours = Math.floor((durationMs % DAY) / HOUR);
  const minutes = Math.floor((durationMs % HOUR) / MINUTE);

  const units: [number, 'day' | 'hour' | 'minute'][] = days
    ? [[days, 'day'], [hours, 'hour']]
    : [[hours, 'hour'], [minutes, 'minute']];

  return units
    .filter(([value], index) => value > 0 || index === units.length - 1)
    .map(([value, unit]) => formatTimeUnit(lang.code!, value, unit))
    .join(' ');
}

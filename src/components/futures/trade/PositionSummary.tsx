import React, { memo, useMemo } from '../../../lib/teact/teact';

import type { ApiPerpsMarketAsset, ApiPerpsQuote } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';

import { isPerpsNumber } from '../../../global/helpers/perps';
import { buildPerpsToken } from '../helpers/buildPerpsSections';
import {
  convertPerpsMoney, formatLeverageDirection, formatPerpsRoundedNumber, formatPositionLabel, getPerpsCurrencySymbol,
} from '../helpers/formatPerps';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import TradeSummary from './TradeSummary';

interface OwnProps {
  quote: ApiPerpsQuote;
  asset?: ApiPerpsMarketAsset;
  /** The market icon goes above the amount, which then goes without its gray box */
  currency: PerpsCurrency;
  hasIcon?: boolean;
  className?: string;
}

/**
 * The amount of a reviewed operation: the estimated collateral of a new position, the old and the new collateral of
 * an edited one, or the profit or loss of a closed one
 */
function PositionSummary({
  quote, asset, currency, hasIcon, className,
}: OwnProps) {
  const lang = useLang();

  const token = useMemo(() => (hasIcon && asset ? buildPerpsToken(asset) : undefined), [asset, hasIcon]);
  const isClose = quote.kind === 'close';

  const formatAmount = useLastCallback((amount: string) => formatPerpsRoundedNumber(amount, currency));

  function convert(value?: string) {
    return isPerpsNumber(value) ? convertPerpsMoney(value, currency) : value;
  }

  return (
    <TradeSummary
      amount={convert(isClose ? quote.profitLoss : quote.estimatedCollateral ?? quote.collateral)}
      prevAmount={quote.kind === 'open' || isClose ? undefined : convert(quote.previousCollateral)}
      currency={getPerpsCurrencySymbol(currency)}
      formatAmount={formatAmount}
      token={token}
      badge={token ? formatLeverageDirection(lang, quote.leverage, quote.side) : undefined}
      label={token ? undefined : formatPositionLabel(lang, asset?.symbol ?? '', quote.leverage, quote.side)}
      side={quote.side}
      withSign={isClose}
      isToned={isClose && Boolean(token)}
      className={className}
    />
  );
}

export default memo(PositionSummary);

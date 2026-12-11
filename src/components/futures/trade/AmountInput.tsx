import React, { memo } from '../../../lib/teact/teact';

import type { PerpsCurrency } from '../../../global/types';

import buildClassName from '../../../util/buildClassName';
import { getIsCurrencySymbolAtStart } from '../../../util/formatNumber';
import { getPerpsCurrencySymbol } from '../helpers/formatPerps';

import useCurrentOrPrev from '../../../hooks/useCurrentOrPrev';

import TradeAmountInput from '../../swap/TradeAmountInput';

import tradeStyles from '../../swap/TokenTrade.module.scss';

interface OwnProps {
  /** The amount as entered in the base currency */
  value?: string;
  currency: PerpsCurrency;
  decimals: number;
  /** The collateral converted to the coins of the market, as in "0.0012 BTC". Absent while the coins are unknown. */
  coinText?: string;
  /** Shows a button that restores the amount the form started with */
  canReset?: boolean;
  /**
   * Shows the clear button while the field has a value. The edit form keeps it off, since its reset button restores
   * the current amount.
   */
  canClear?: boolean;
  onChange: (value?: string) => void;
  onSubmit: (e: React.FormEvent | React.UIEvent) => void;
  onClear: NoneToVoidFunction;
  onReset?: NoneToVoidFunction;
}

/** The collateral field of the trade forms. The user types the amount in the base currency, and the form gets dollars. */
function AmountInput({
  value, currency, decimals, coinText, canReset, canClear, onChange, onSubmit, onClear, onReset,
}: OwnProps) {
  // The chip keeps its place and its last coins while it fades out, so the amount below does not move
  const renderedCoinText = useCurrentOrPrev(coinText, true);
  const symbol = getPerpsCurrencySymbol(currency);
  const isSymbolAtStart = getIsCurrencySymbolAtStart(symbol);

  return (
    <div className={tradeStyles.amountBlock}>
      <span
        className={buildClassName(tradeStyles.valueChip, !coinText && tradeStyles.valueChipHidden)}
        aria-hidden={!coinText || undefined}
      >
        {renderedCoinText}
      </span>
      <TradeAmountInput
        id="perps-trade-amount"
        value={value}
        prefix={isSymbolAtStart ? symbol : undefined}
        suffix={isSymbolAtStart ? undefined : symbol}
        decimals={decimals}
        canReset={canReset}
        noClear={!canClear}
        onChange={onChange}
        onPressEnter={onSubmit}
        onClear={onClear}
        onReset={onReset}
      />
    </div>
  );
}

export default memo(AmountInput);

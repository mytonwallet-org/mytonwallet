import React, { memo, useRef } from '../../../lib/teact/teact';

import type { PerpsCurrency } from '../../../global/types';

import { CURRENCIES } from '../../../config';
import { Big } from '../../../lib/big.js';
import { isPerpsNumber, PERPS_AMOUNT_DECIMALS } from '../../../global/helpers/perps';
import buildClassName from '../../../util/buildClassName';
import { getIsCurrencySymbolAtStart } from '../../../util/formatNumber';
import { getPerpsCurrencySymbol } from '../helpers/formatPerps';

import useCurrentOrPrev from '../../../hooks/useCurrentOrPrev';
import useLastCallback from '../../../hooks/useLastCallback';

import TradeAmountInput from '../../swap/TradeAmountInput';

import tradeStyles from '../../swap/TokenTrade.module.scss';

interface OwnProps {
  /** The collateral in dollars */
  value?: string;
  currency: PerpsCurrency;
  /** The collateral converted to the coins of the market, as in "0.0012 BTC". Absent while the coins are unknown. */
  coinText?: string;
  /** Shows a button that restores the amount the form started with */
  canReset?: boolean;
  /**
   * Shows the clear button while the field has a value. The edit form keeps it off, since its reset button restores
   * the current amount.
   */
  canClear?: boolean;
  /** Gets the typed amount converted to dollars */
  onChange: (value?: string) => void;
  onSubmit: (e: React.FormEvent | React.UIEvent) => void;
  onClear: NoneToVoidFunction;
  onReset?: NoneToVoidFunction;
}

/** The collateral field of the trade forms. The user types the amount in the base currency, and the form gets dollars. */
function AmountInput({
  value, currency, coinText, canReset, canClear, onChange, onSubmit, onClear, onReset,
}: OwnProps) {
  // The chip keeps its place and its last coins while it fades out, so the amount below does not move
  const renderedCoinText = useCurrentOrPrev(coinText, true);
  // A conversion back from dollars would rewrite what the user types, such as "1000" into "999.9". So the field keeps
  // the typed text while the form holds the dollars it gave, and converts the amount the form sets in another way,
  // such as with a percent button. A new base currency drops the text for good, so a return to the old currency at
  // another rate converts the amount again. A new rate keeps the text and the dollars it gave, since the payment row
  // shows what the order costs.
  const typedRef = useRef<{ text?: string; value?: string; code: PerpsCurrency['code'] }>();
  if (typedRef.current && typedRef.current.code !== currency.code) typedRef.current = undefined;
  const typed = typedRef.current;
  const text = typed && typed.value === value ? typed.text : convertToCurrency(value, currency);
  const symbol = getPerpsCurrencySymbol(currency);
  const isSymbolAtStart = getIsCurrencySymbolAtStart(symbol);

  const handleChange = useLastCallback((newText?: string) => {
    const newValue = convertToDollars(newText, currency);
    typedRef.current = { text: newText, value: newValue, code: currency.code };
    onChange(newValue);
  });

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
        value={text}
        prefix={isSymbolAtStart ? symbol : undefined}
        suffix={isSymbolAtStart ? undefined : symbol}
        decimals={getInputDecimals(currency)}
        canReset={canReset}
        noClear={!canClear}
        onChange={handleChange}
        onPressEnter={onSubmit}
        onClear={onClear}
        onReset={onReset}
      />
    </div>
  );
}

export default memo(AmountInput);

// The form holds whole cents, so more decimals would only add noise, as in "15.896908747 GRAM". The field keeps the
// fewest decimals that still tell one cent apart at the current rate, and never more than the currency has.
function getInputDecimals({ code, rate }: PerpsCurrency) {
  const maxDecimals = CURRENCIES[code].decimals;
  const cent = Big(rate).div(100);
  let decimals = 0;
  while (decimals < maxDecimals && cent.lt(Big('0.1').pow(decimals))) decimals++;

  return decimals;
}

// Rounds down, so the field never shows more than the form holds
function convertToCurrency(value: string | undefined, currency: PerpsCurrency) {
  if (!isPerpsNumber(value)) return value;

  return Big(value).mul(currency.rate).round(getInputDecimals(currency), Big.roundDown).toFixed();
}

// The field takes whole cents, and an amount rounded down never asks for more than the user typed
function convertToDollars(text: string | undefined, { rate }: PerpsCurrency) {
  if (!isPerpsNumber(text)) return text;

  return Big(text).div(rate).round(PERPS_AMOUNT_DECIMALS, Big.roundDown).toFixed();
}

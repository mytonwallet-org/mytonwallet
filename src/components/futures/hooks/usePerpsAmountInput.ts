import { useEffect, useState } from '../../../lib/teact/teact';

import type { PerpsCurrency } from '../../../global/types';

import { CURRENCIES } from '../../../config';
import { Big } from '../../../lib/big.js';
import { getPerpsFractionAmount, isPerpsNumber, PERPS_AMOUNT_DECIMALS } from '../../../global/helpers/perps';

import useLastCallback from '../../../hooks/useLastCallback';
import { useStateRef } from '../../../hooks/useStateRef';

export default function usePerpsAmountInput(
  value: string, currency: PerpsCurrency, onChange: (value?: string) => void,
) {
  // Keep the user's text across rate updates: converting their rounded dollars back can lose a digit.
  const [typed, setTyped] = useState<{ text?: string; value?: string; code: PerpsCurrency['code'] }>();
  const isSameCurrency = typed?.code === currency.code;
  const text = isSameCurrency && typed.value === value ? typed.text : convertToCurrency(value, currency);
  const textRef = useStateRef(text);
  useEffect(() => {
    if (!isSameCurrency) setTyped(undefined);
  }, [isSameCurrency]);

  const handleChange = useLastCallback((newText?: string) => {
    const newValue = convertToDollars(newText, currency);
    textRef.current = newText;
    setTyped({ text: newText, value: newValue, code: currency.code });
    onChange(newValue);
  });

  const decimals = getInputDecimals(currency);
  const adjustAmount = useLastCallback((percent: number) => {
    const adjusted = getPerpsFractionAmount(textRef.current, 100 + percent, decimals, Big.roundHalfUp);
    if (adjusted !== undefined) handleChange(adjusted);
  });

  return { value: text, decimals, onChange: handleChange, adjustAmount };
}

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

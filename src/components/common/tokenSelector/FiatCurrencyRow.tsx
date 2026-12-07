import React, { memo } from '../../../lib/teact/teact';

import type { ApiBaseCurrency, ApiCurrencyRates } from '../../../api/types';

import { CURRENCIES } from '../../../config';
import buildClassName from '../../../util/buildClassName';
import { calculateTokenPrice } from '../../../util/calculatePrice';
import { formatCurrency, getShortCurrencySymbol } from '../../../util/formatNumber';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import FiatCurrencyIcon from '../FiatCurrencyIcon';
import TokenTitle from '../TokenTitle';
import SelectableRow from './SelectableRow';

import styles from './SelectableRow.module.scss';

interface OwnProps {
  currency: ApiBaseCurrency;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
  isInactive?: boolean;
  onSelect: (currency: ApiBaseCurrency) => void;
}

function FiatCurrencyRow({
  currency,
  baseCurrency,
  currencyRates,
  isInactive,
  onSelect,
}: OwnProps) {
  const lang = useLang();

  // The rates are per US dollar, so one unit of the currency costs the inverse of its rate
  const rate = Number(currencyRates[currency]);
  const price = rate ? calculateTokenPrice(1 / rate, baseCurrency, currencyRates) : 0;
  const priceText = price
    ? lang('$token_price_value', {
      value: formatCurrency(price, getShortCurrencySymbol(baseCurrency), undefined, true),
    })
    : lang('No Price');

  const handleSelect = useLastCallback(() => onSelect(currency));

  return (
    <SelectableRow isTradeMode isDisabled={isInactive} onSelect={handleSelect}>
      <div className={styles.tokenLogoContainer}>
        <FiatCurrencyIcon currency={currency} size="large" />
        <div className={styles.nameContainer}>
          <TokenTitle tokenName={lang(CURRENCIES[currency].name)} />
        </div>
      </div>
      <div className={buildClassName(styles.tokenPriceContainer, styles.tokenPriceContainerTrade)}>
        <span className={styles.tokenAmount}>{formatCurrency(0, currency)}</span>
        <span className={styles.tokenValue}>{priceText}</span>
      </div>
    </SelectableRow>
  );
}

export default memo(FiatCurrencyRow);

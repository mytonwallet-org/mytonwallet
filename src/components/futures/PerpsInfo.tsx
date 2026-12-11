import React, { memo } from '../../lib/teact/teact';

import type { ApiPerpsMarketAsset } from '../../api/types';
import type { PerpsCurrency } from '../../global/types';

import { isPerpsNumber } from '../../global/helpers/perps';
import buildClassName from '../../util/buildClassName';
import { formatCompactCurrency, MISSING_VALUE } from '../../util/formatNumber';
import {
  convertPerpsMoney, formatLeverage, formatPerpsFundingRate, getPerpsCurrencySymbol,
} from './helpers/formatPerps';

import useLang from '../../hooks/useLang';

import InfoMetric from '../tokenInfo/sections/InfoMetric';
import Info from './Info';

import futuresStyles from './Futures.module.scss';

interface OwnProps {
  /** Absent until the catalogue loads, and skeletons then keep the places of the values */
  asset?: ApiPerpsMarketAsset;
  description?: string;
  currency: PerpsCurrency;
  isStale?: boolean;
  className?: string;
}

/** The Info card of a futures market with its funding, leverage, volume and open interest */
function PerpsInfo({
  asset, description, currency, isStale, className,
}: OwnProps) {
  const lang = useLang();
  const valueClassName = buildClassName(futuresStyles.dimmable, isStale && futuresStyles.stale);

  function formatVolume(value?: string) {
    if (!isPerpsNumber(value)) return MISSING_VALUE;

    return formatCompactCurrency(Number(convertPerpsMoney(value, currency)), getPerpsCurrencySymbol(currency));
  }

  return (
    <Info description={description} className={className}>
      <InfoMetric
        label={lang('Funding Rate')}
        hint={lang('$perps_funding_rate_hint')}
        value={asset && formatPerpsFundingRate(lang, asset)}
        valueClassName={valueClassName}
      />
      <InfoMetric
        label={lang('Max Leverage')}
        hint={lang('$perps_max_leverage_hint')}
        value={asset && formatLeverage(asset.maxLeverage)}
        valueClassName={valueClassName}
      />
      <InfoMetric
        label={lang('24h Volume')}
        hint={lang('$perps_volume_24h_hint')}
        value={asset && formatVolume(asset.context.dayNtlVlm)}
        valueClassName={valueClassName}
      />
      <InfoMetric
        label={lang('Open Interest')}
        hint={lang('$perps_open_interest_hint')}
        value={asset && formatVolume(asset.context.openInterestUsd)}
        valueClassName={valueClassName}
      />
    </Info>
  );
}

export default memo(PerpsInfo);

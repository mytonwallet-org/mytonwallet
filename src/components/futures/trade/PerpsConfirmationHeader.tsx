import React, { memo } from '../../../lib/teact/teact';

import type { ApiPerpsMarketAsset, ApiPerpsQuote } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';

import { getOperationTitle } from '../helpers/formatPerps';

import useLang from '../../../hooks/useLang';

import SuccessToastSource from '../../successToast/SuccessToastSource';
import PositionSummary from './PositionSummary';

import styles from './TradeModal.module.scss';

interface OwnProps {
  quote: ApiPerpsQuote & { kind: Exclude<ApiPerpsQuote['kind'], 'unchanged'> };
  asset?: ApiPerpsMarketAsset;
  currency: PerpsCurrency;
}

function PerpsConfirmationHeader({ quote, asset, currency }: OwnProps) {
  const lang = useLang();

  return (
    <SuccessToastSource>
      <div className={styles.authSummary}>
        <PositionSummary quote={quote} asset={asset} currency={currency} hasIcon />
        <p className={styles.operation}>{getOperationTitle(lang, quote.kind)}</p>
      </div>
    </SuccessToastSource>
  );
}

export default memo(PerpsConfirmationHeader);

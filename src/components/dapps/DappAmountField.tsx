import type { TeactNode } from '../../lib/teact/teact';
import React, { memo } from '../../lib/teact/teact';
import { withGlobal } from '../../global';

import type { ApiBaseCurrency, ApiCurrencyRates, ApiTokenWithPrice } from '../../api/types';

import { UNKNOWN_TOKEN } from '../../config';
import { getAssetAmountFractionDigits } from '../../util/assetPrecision';
import buildClassName from '../../util/buildClassName';
import { calculateTokenPrice } from '../../util/calculatePrice';
import { toBig, toDecimal } from '../../util/decimals';
import { formatCurrency, getShortCurrencySymbol } from '../../util/formatNumber';
import isEmptyObject from '../../util/isEmptyObject';

import styles from './Dapp.module.scss';

type OwnProps = {
  label: TeactNode;
  amountsByTokenId: Record<string, bigint>;
  nftCount?: number;
};

type StateProps = {
  tokensByTokenId: Record<string, ApiTokenWithPrice>;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
};

function DappAmountField({
  label,
  amountsByTokenId,
  nftCount,
  tokensByTokenId,
  baseCurrency,
  currencyRates,
}: OwnProps & StateProps) {
  const amountTerms: TeactNode[] = [];

  if (nftCount) {
    amountTerms.push(
      <span className={styles.payloadFieldTerm}>
        {`${nftCount} NFT${nftCount > 1 ? 's' : ''}`}
      </span>,
    );
  }

  for (const [tokenId, amount] of Object.entries(amountsByTokenId)) {
    if (amountTerms.length) {
      amountTerms.push(' + ');
    }

    const token = tokensByTokenId[tokenId] ?? UNKNOWN_TOKEN;

    amountTerms.push(
      <span className={styles.payloadFieldTerm}>
        {formatCurrency(
          toDecimal(amount, token.decimals),
          token.symbol,
          getAssetAmountFractionDigits(token, toDecimal(amount, token.decimals)),
        )}
      </span>,
    );
  }

  if (!isEmptyObject(amountsByTokenId)) {
    const totalCost = getTotalCost(amountsByTokenId, tokensByTokenId, baseCurrency, currencyRates);
    amountTerms.push(` (${formatCurrency(totalCost, getShortCurrencySymbol(baseCurrency))})`);
  }

  return (
    <>
      <span className={styles.label}>
        {label}
      </span>
      <div className={buildClassName(styles.payloadField, styles.payloadField_expanded)}>
        {amountTerms}
      </div>
    </>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  return {
    tokensByTokenId: global.tokenInfo.byTokenId,
    baseCurrency: global.settings.baseCurrency,
    currencyRates: global.currencyRates,
  };
})(DappAmountField));

function getTotalCost(
  amountsByTokenId: Record<string, bigint>,
  tokensByTokenId: Record<string, ApiTokenWithPrice>,
  baseCurrency: ApiBaseCurrency,
  currencyRates: ApiCurrencyRates,
) {
  return Object.entries(amountsByTokenId).reduce((sum, [tokenId, amount]) => {
    const token = tokensByTokenId[tokenId];
    if (!token) {
      return sum;
    }
    const price = calculateTokenPrice(token.priceUsd || 0, baseCurrency, currencyRates);
    return sum + toBig(amount, token.decimals).mul(price).toNumber();
  }, 0);
}
